//! Publishing a skill from the workshop (`/skills`): turns the page's saved skill into one a game can use.
//!
//! [`prepare`] makes the skill stand on its own (combos, the catalogue's damage defaults and beast presets are
//! written into its pieces, so later edits to those do not change a published skill), refuses what the engine
//! cannot play or what would stall a game server, measures each tier in simulated fights, scales its damage into
//! the range of the other skills if asked, and proposes the short texts phones show.
use crate::api::{self, Pack};
use crate::data::Data;
use crate::debuff;
use crate::json::{self, num, st, Value as V};
use crate::skill::{self, Aim, Debuffs, Fx, Layer};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Mutex;

/// What the skill draws on in the workshop's storage: all skill documents (for the combos), the piece edits
/// (`{P001: {dmg: {…}}}`) and the beast presets (`{A01: {…}}`).
#[derive(Debug, Clone, Default)]
pub struct Workshop {
    pub skills: Vec<Value>,
    pub pieces: serde_json::Map<String, Value>,
    pub allies: serde_json::Map<String, Value>,
}

/// The four short texts of a skill on phones.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Texts {
    pub effect: String,
    pub effect_vi: String,
    pub tiers_en: Vec<String>,
    pub tiers_vi: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TierReport {
    /// Has pieces of its own (else a hero plays the tier below).
    pub filled: bool,
    /// Skill damage per hero and second ÷ the usual for this tier; `None`: does no skill damage of its own.
    pub strength: Option<f64>,
    /// The same before balancing.
    pub before: Option<f64>,
    /// What the damage of its pieces was multiplied by.
    pub scale: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Prepared {
    pub skill: Value,
    pub tiers: Vec<TierReport>,
    pub price: f64,
    /// Share of its test fights won ([`win_rate`]).
    pub win: f64,
    /// How often a shop card shows it, from 0 to 1, next to the built-in skills and with no copy taken yet.
    pub chance: f64,
    /// Things worth knowing that do not stop the publish.
    pub notes: Vec<String>,
}

/// Damage per hero-second that is usual at T1–T4: the median of the built-in damage skills
/// (`cargo run --release --example balance`).
pub const USUAL: [f64; 4] = [23.7, 130.6, 292.0, 480.2];
/// Tiers outside this range (× usual) are scaled into it.
pub const LOW: f64 = 0.8;
pub const HIGH: f64 = 1.3;
const TYPES: [&str; 4] = ["attack", "buff", "debuff", "passive"];
/// Hits one cast may make at most, sub-pieces included (the built-in skills stay under a third of it).
const MAX_WORK: f64 = 3000.0;
const MAX_PIECES: usize = 120;
const DEFAULT_POWER: f64 = 150.0;

/// Fields of a workshop skill that a game uses.
const KEEP: [&str; 20] = [
    "id", "name", "han", "elements", "subs", "realm", "type", "mp", "power", "levels", "text",
    "cd", "tiers", "tn", "atk", "attack", "range", "dtype", "pose", "icon",
];

fn round(x: f64, k: f64) -> f64 {
    (x * k).round() / k
}

fn overlay(ws: &Workshop) -> Data {
    let mut d = api::data().clone();
    for k in &ws.skills {
        if k["type"] == "combo" {
            if let (Some(id), Ok(v)) = (k["id"].as_str(), json::parse(&k.to_string())) {
                d.combos.insert(id.into(), v);
            }
        }
    }
    for (id, e) in &ws.pieces {
        if let (Some(p), true) = (d.pieces.get_mut(id), e["dmg"].is_object()) {
            if let Ok(v) = json::parse(&e["dmg"].to_string()) {
                p.damage = v;
            }
        }
    }
    d
}

/// Writes what a piece takes from elsewhere into the piece itself.
fn bake(
    d: &Data,
    ws: &Workshop,
    l: &V,
    problems: &mut Vec<String>,
    tier: usize,
    n: &mut usize,
) -> V {
    *n += 1;
    let mut o = skill::with_defaults(d, l);
    // "Returns to the caster" was once a tick box of these moves; elsewhere it was a leftover without effect (the page's `oldBack`)
    if o.get("back").truthy() && matches!(l.get("d").s(), "fly" | "pierce" | "wall") {
        let own = matches!(l.get("from").s(), "" | "caster");
        o.set("next", st(if own { "caster" } else { "start" }));
    }
    if o.get("back").is_set() {
        o.set("back", V::Null);
    }
    // games play fans published before this mark the way they always did: every piece reaches the target
    if l.get("d").s() == "fan" && !l.get("converge").truthy() {
        o.set("even", num(1.0));
    }
    let p = l.get("p").s();
    if !p.is_empty() && !d.pieces.contains_key(p) {
        problems.push(format!("T{}: the game has no piece {p}", tier + 1));
    }
    let preset = l.get("beastId").s();
    if !preset.is_empty() && !l.get("ally").is_set() {
        if let Some(Ok(a)) = ws.allies.get(preset).map(|a| json::parse(&a.to_string())) {
            o.set("ally", a);
        } else if d.ally(preset).is_none() {
            problems.push(format!("T{}: no beast preset {preset}", tier + 1));
        }
    }
    if !l.get("hit").arr().is_empty() {
        let hs = l
            .get("hit")
            .arr()
            .iter()
            .map(|h| bake(d, ws, h, problems, tier, n))
            .collect();
        o.set("hit", V::Arr(hs));
    }
    o
}

/// Hits of one cast (copies × impacts, sub-pieces at each hit): what a fight has to work through.
fn work(ls: &[Layer]) -> f64 {
    ls.iter()
        .map(|l| {
            let kids: Vec<Layer> = l.hits.iter().map(|h| h.0.clone()).collect();
            let friend = l.friend.as_ref().map_or(0.0, |f| f.x as f64);
            let summons = l.summon.as_ref().map_or(0.0, |s| s.n as f64 * 20.0);
            let hits = (l.impacts as f64 + friend).max(1.0) * (1.0 + l.chain as f64);
            let dropped: f64 = l
                .dropped()
                .iter()
                .map(|(x, n)| n * (1.0 + work(std::slice::from_ref(*x))))
                .sum();
            l.copies as f64 * (hits * l.passes() * (1.0 + work(&kids)) + dropped) + summons
        })
        .sum()
}

/// Multiplies the damage of a list of pieces (its sub-pieces too) by `f`.
fn scale(ls: &V, f: f64) -> V {
    V::Arr(
        ls.arr()
            .iter()
            .map(|l| {
                let mut o = l.clone();
                if !matches!(l.get("dmg").s(), "heal" | "buff") {
                    let v = l.get("share").num().unwrap_or(100.0) * f;
                    o.set(
                        "share",
                        num(if v >= 10.0 { v.round() } else { round(v, 10.0) }),
                    );
                }
                if !l.get("hit").arr().is_empty() {
                    o.set("hit", scale(l.get("hit"), f));
                }
                o
            })
            .collect(),
    )
}

/// Skill damage per hero and second at a tier: five level-30 heroes holding only this skill against five with
/// none, 40 seeds, Battle Mode settings (the method of `examples/balance.rs`).
pub fn damage_rate(p: &Pack, id: &str, tier: usize) -> f64 {
    let races = ["nhan", "linh", "thu", "ma", "long"];
    let (mut dmg, mut secs) = (0.0, 0.0);
    for seed in 1..=40u64 {
        let team = |sk: bool| -> Vec<Value> {
            (0..5)
                .map(|i| {
                    let skills = if sk {
                        json!([{ "id": id, "skill_level": crate::game::SL_START[tier] }])
                    } else {
                        json!([])
                    };
                    json!({ "name": format!("H{i}"), "race": races[(i + seed as usize) % 5], "level": 30,
                        "points": { "str": 10, "int": 10, "agi": 10 }, "skills": skills,
                        "pos": { "row": i / 3, "col": (i * 2) % 5 }, "attack": if i % 2 == 0 { "melee" } else { "ranged" } })
                })
                .collect()
        };
        let r = api::battle_with(
            p,
            &json!({ "seed": seed, "limit_s": 20, "cd_min": 5, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8,
                "team_a": team(true), "team_b": team(false) }),
        );
        secs += r["secs"].as_f64().unwrap_or(20.0);
        for e in r["events"].as_array().into_iter().flatten() {
            // [t, kind, from, to, amt, what]: skill damage by team A (units 0..5)
            if e[1] == "dmg"
                && e[2].as_u64().unwrap_or(99) < 5
                && e[5].as_str().unwrap_or("").starts_with('K')
            {
                dmg += e[4].as_f64().unwrap_or(0.0);
            }
        }
    }
    dmg / secs.max(1.0) / 5.0
}

/// How often heroes holding this skill win: five level-30 heroes with it against five with each built-in skill in
/// turn, at T1–T4, Battle Mode settings. Everyone also holds the same ordinary attack skill, as in a real game, so
/// healing and buffs have someone to help. 0.5 is an average skill; the shop deals the winners less often
/// ([`crate::rules::shop_weight`]). Always against the built-in skills, so publishing one never moves another's.
pub fn win_rate(p: &Pack, id: &str) -> f64 {
    let races = ["nhan", "linh", "thu", "ma", "long"];
    let (mut won, mut fights) = (0.0, 0.0);
    for (i, foe) in api::data().arena_skills().iter().enumerate() {
        if foe == id {
            continue;
        }
        for tier in 0..4 {
            for turn in 0..2 {
                let seed = i * 8 + tier * 2 + turn + 1;
                let with = (0..ORDINARY.len())
                    .map(|n| ORDINARY[(seed / 2 + n) % ORDINARY.len()])
                    .find(|k| *k != id && k != foe)
                    .unwrap_or(ORDINARY[0]);
                let team = |skill: &str| -> Vec<Value> {
                    let lv = crate::game::SL_START[tier];
                    (0..5)
                        .map(|h| {
                            json!({ "name": format!("H{h}"), "race": races[(h + seed) % 5], "level": 30,
                                "points": { "str": 10, "int": 10, "agi": 10 },
                                "skills": [{ "id": skill, "skill_level": lv }, { "id": with, "skill_level": lv }],
                                "pos": { "row": h / 3, "col": (h * 2) % 5 }, "attack": if h % 2 == 0 { "melee" } else { "ranged" } })
                        })
                        .collect()
                };
                // each side of the field once
                let (a, b, me) = if turn == 0 {
                    (id, foe.as_str(), "A")
                } else {
                    (foe.as_str(), id, "B")
                };
                let r = api::battle_with(
                    p,
                    &json!({ "seed": seed, "limit_s": 60, "cd_min": 5, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8,
                        "team_a": team(a), "team_b": team(b) }),
                );
                won += match r["winner"].as_str() {
                    Some(w) if w == me => 1.0,
                    Some("A" | "B") => 0.0,
                    _ => 0.5,
                };
                fights += 1.0;
            }
        }
    }
    round(won / f64::max(fights, 1.0), 1000.0)
}
/// Attack skills of ordinary strength that everyone holds in [`win_rate`]'s fights.
const ORDINARY: [&str; 3] = ["K014", "K001", "K012"];

/// Gives a pack's skills their win rate where it is missing: those published before win rates existed. A few seconds
/// of fights for each, once per process.
pub fn add_win_rates(skills: &mut [Value]) -> Result<(), String> {
    static DONE: Mutex<BTreeMap<String, f64>> = Mutex::new(BTreeMap::new());
    for k in skills.iter_mut().filter(|k| !k["win"].is_number()) {
        // held during the fights, so games that start together do not all play them
        let mut done = DONE.lock().unwrap_or_else(|e| e.into_inner());
        let key = k.to_string();
        let w = match done.get(&key) {
            Some(w) => *w,
            None => {
                let p = Pack::new(u32::MAX, vec![k.clone()])?;
                win_rate(&p, k["id"].as_str().unwrap_or_default())
            }
        };
        done.insert(key, w);
        k["win"] = json!(w);
    }
    Ok(())
}

/// The largest fight a game can have, in turbo mode, with everyone holding the skill at T4.
fn stress(p: &Pack, id: &str) {
    let team = |side: usize| -> Vec<Value> {
        (0..15)
            .map(|i| json!({ "name": format!("S{side}{i}"), "race": "nhan", "level": 60, "points": { "str": 20, "int": 20, "agi": 20 },
                "skills": [{ "id": id, "skill_level": 1 + (i * 3) % 10 }], "pos": { "row": i / 5, "col": i % 5 }, "attack": "ranged" }))
            .collect()
    };
    for turbo in [1, 5] {
        api::battle_with(
            p,
            &json!({ "seed": 9, "limit_s": 60, "cd_min": 5, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8, "turbo": turbo,
                "team_a": team(0), "team_b": team(1) }),
        );
    }
}

fn one(id: &str, k: &V) -> Result<Pack, String> {
    let v = serde_json::from_str(&k.to_string()).map_err(|e| e.to_string())?;
    let p = Pack::new(u32::MAX, vec![v])?;
    debug_assert!(p.data.skills.contains_key(id));
    Ok(p)
}

/// Checks a workshop skill and makes the version games use. `Err`: every problem found.
pub fn prepare(draft: &Value, ws: &Workshop, balance: bool) -> Result<Prepared, Vec<String>> {
    catch_unwind(AssertUnwindSafe(|| run(draft, ws, balance)))
        .unwrap_or_else(|_| Err(vec!["the battle engine cannot play this skill".into()]))
}

fn run(draft: &Value, ws: &Workshop, balance: bool) -> Result<Prepared, Vec<String>> {
    let d = overlay(ws);
    let mut problems = vec![];
    let mut notes = vec![];
    let id = draft["id"].as_str().unwrap_or_default().to_string();
    if !(id.len() >= 4
        && id.len() <= 8
        && id.starts_with('K')
        && id[1..].bytes().all(|b| b.is_ascii_digit()))
    {
        problems.push("only skills (K001, K002, …) can be published, not combos or beasts".into());
    }
    let name = draft["name"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_string();
    if name.is_empty() || name.chars().count() > 80 {
        problems.push("the name must have 1 to 80 characters".into());
    }
    let typ = draft["type"].as_str().unwrap_or("attack").to_string();
    if !TYPES.contains(&typ.as_str()) {
        problems.push(format!("the type must be one of {}", TYPES.join(", ")));
    }
    for (key, max) in [
        ("mp", 1000.0),
        ("cd", 600.0),
        ("power", 5000.0),
        ("range", 5000.0),
    ] {
        let list = match &draft[key] {
            Value::Array(a) => a.clone(),
            v => vec![v.clone()],
        };
        let bad = |v: &Value| {
            let x = v
                .as_f64()
                .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()));
            x.is_some_and(|x: f64| !(0.0..=max).contains(&x))
        };
        if list.iter().any(bad) {
            problems.push(format!("{key} must be between 0 and {max}"));
        }
    }
    let raw = json::parse(&draft.to_string()).map_err(|e| vec![e])?;
    let mut tiers: Vec<V> = vec![];
    for t in 0..4 {
        let mut n = 0;
        let ls: Vec<V> = skill::tie(skill::expand(&d, raw.get("tiers").idx(t), 0))
            .iter()
            .filter(|l| l.get("p").is_set() && l.get("d").is_set())
            .map(|l| bake(&d, ws, l, &mut problems, t, &mut n))
            .collect();
        if n > MAX_PIECES {
            problems.push(format!("T{} has {n} pieces; at most {MAX_PIECES}", t + 1));
        }
        let ls = V::Arr(ls);
        let w = work(&skill::compile_layers(&d, &ls, false));
        if w > MAX_WORK {
            problems.push(format!(
                "T{} makes about {w:.0} hits per cast; at most {MAX_WORK}. Lower the counts, hits or repeats",
                t + 1
            ));
        }
        tiers.push(ls);
    }
    if tiers.iter().all(|t| t.arr().is_empty()) {
        problems.push("add pieces to at least one level first".into());
    }
    if !problems.is_empty() {
        problems.dedup();
        return Err(problems);
    }

    // the skill itself: the workshop's fields, and the power the game already uses when the workshop has none
    let mut k = json::obj(vec![]);
    for key in KEEP {
        if raw.get(key).is_set() {
            k.set(key, raw.get(key).clone());
        }
    }
    k.set("name", st(&name));
    k.set("type", st(&typ));
    k.set("subtypes", raw.get("subs").clone());
    if raw.get("power").f(0.0) <= 0.0 {
        let base = api::data()
            .skills
            .get(&id)
            .map_or(0.0, |b| b.get("power").f(0.0));
        let p = if base <= 0.0 && typ == "attack" {
            DEFAULT_POWER
        } else {
            base
        };
        if p > 0.0 {
            k.set("power", num(p));
            notes.push(format!("Power was 0 (no damage), so it is set to {p}"));
        }
    }
    for x in raw
        .get("subs")
        .arr()
        .iter()
        .chain(raw.get("elements").arr())
    {
        if !d.elements.contains_key(x.s()) {
            notes.push(format!(
                "The game does not know the element {}, so it counts as physical",
                x.s()
            ));
        }
    }
    k.set("tiers", V::Arr(tiers.clone()));

    // strength per tier, in fights
    let filled: Vec<bool> = tiers.iter().map(|t| !t.arr().is_empty()).collect();
    let mut pack = one(&id, &k).map_err(|e| vec![e])?;
    let mut rate: Vec<f64> = (0..4)
        .map(|t| {
            if filled[t] {
                damage_rate(&pack, &id, t)
            } else {
                0.0
            }
        })
        .collect();
    let before = rate.clone();
    let mut f = [1.0f64; 4];
    // a skill that only grazes enemies (a buff, a weak debuff) is not there for its damage
    let hits = |r: f64, t: usize| typ == "attack" || (typ == "debuff" && r >= 0.2 * USUAL[t]);
    if balance {
        for _ in 0..5 {
            let mut done = true;
            let mut below = 0.0;
            for t in 0..4 {
                if !filled[t] || rate[t] <= 0.0 || !hits(before[t], t) {
                    continue;
                }
                // into the usual range, and at least 1.2 × the tier below as long as that stays in reach
                let lo = (LOW * USUAL[t]).max((1.2f64 * below).min(HIGH * USUAL[t]));
                let hi = HIGH * USUAL[t];
                let want = rate[t].clamp(lo, hi);
                below = want;
                if (want / rate[t] - 1.0).abs() > 0.04 {
                    // aim a little inside the range, so rounding does not leave it just outside
                    let aim = if want > rate[t] {
                        (want * 1.03).min(hi)
                    } else {
                        want * 0.97
                    };
                    f[t] = (f[t] * aim / rate[t]).clamp(0.01, 100.0);
                    done = false;
                }
            }
            if done {
                break;
            }
            let ls = (0..4).map(|t| {
                if f[t] == 1.0 {
                    tiers[t].clone()
                } else {
                    scale(&tiers[t], f[t])
                }
            });
            k.set("tiers", V::Arr(ls.collect()));
            pack = one(&id, &k).map_err(|e| vec![e])?;
            for t in 0..4 {
                if f[t] != 1.0 {
                    rate[t] = damage_rate(&pack, &id, t);
                }
            }
        }
    }
    stress(&pack, &id);
    for t in 0..4 {
        let r = rate[t] / USUAL[t];
        if balance && hits(before[t], t) && r > 0.0 && !(0.7..=1.4).contains(&r) {
            notes.push(format!(
                "T{} is still {r:.1}× the usual strength after balancing: its damage does not follow the numbers of its pieces",
                t + 1
            ));
        }
    }
    if rate.iter().zip(&filled).any(|(r, f)| *f && *r <= 0.0) {
        notes.push(if typ == "attack" {
            "Levels without a strength number deal no skill damage in the test fights (for example, they only summon), so they are not balanced".into()
        } else {
            "Healing, buffs and debuffs have no strength number: try the skill in a game to judge them".into()
        });
    }
    let ratio = |r: f64, t: usize| (r > 0.0).then(|| round(r / USUAL[t], 100.0));
    let texts = texts(&pack.data, &id);
    let win = win_rate(&pack, &id);
    k.set("win", num(win));
    let mine = crate::rules::shop_weight(win);
    let others = api::pack(0).cat().iter().filter(|c| c.id != id);
    let chance = mine / (mine + others.map(|c| c.weight).sum::<f64>());
    let mut out: Value = serde_json::from_str(&k.to_string()).map_err(|e| vec![e.to_string()])?;
    for (a, b) in serde_json::to_value(&texts)
        .unwrap_or_default()
        .as_object()
        .into_iter()
        .flatten()
    {
        out[a] = b.clone();
    }
    Ok(Prepared {
        skill: out,
        tiers: (0..4)
            .map(|t| TierReport {
                filled: filled[t],
                strength: ratio(rate[t], t),
                before: ratio(before[t], t),
                scale: round(f[t], 100.0),
            })
            .collect(),
        price: crate::team::PRICE,
        win,
        chance,
        notes,
    })
}

// ---- texts ----

/// Damage of a cast on one target in % of a hit, its hits, whether it covers an area, and the enemies it jumps to.
fn sum(ls: &[Layer]) -> (f64, f64, bool, u32) {
    let mut o = (0.0, 0.0, false, 0);
    for l in ls {
        let own = l.copies as f64 * l.impacts as f64 * l.passes();
        let share = if l.no_dmg { 0.0 } else { l.share };
        if share > 0.0 && own > 0.0 {
            o.0 += own * share;
            o.1 += own;
            o.2 |= l.aoe;
            o.3 = o.3.max(l.chain);
        }
        for (h, p, g) in &l.hits {
            let s = sum(std::slice::from_ref(h));
            // a sub-piece plays at every hit of its parent (once if the parent does not hit)
            let n = l.copies as f64
                * l.impacts.max(1) as f64
                * l.passes()
                * skill::hit_prob(*p, g, &l.hits);
            o.0 += n * s.0;
            o.1 += n * s.1;
            o.2 |= s.2;
            o.3 = o.3.max(s.3);
        }
        for (x, n) in l.dropped() {
            let s = sum(std::slice::from_ref(x));
            o.0 += l.copies as f64 * n * s.0;
            o.1 += l.copies as f64 * n * s.1;
            o.2 |= s.2;
            o.3 = o.3.max(s.3);
        }
    }
    o
}

fn all<'a>(ls: &'a [Layer], out: &mut Vec<&'a Layer>) {
    for l in ls {
        out.push(l);
        for h in &l.hits {
            all(std::slice::from_ref(&h.0), out);
        }
        for (x, _) in l.dropped() {
            all(std::slice::from_ref(x), out);
        }
    }
}

/// One effect in English and Vietnamese ("slow 30% for 5s" / "làm chậm 30% trong 5 giây").
fn fx_text(x: &Fx) -> (String, String) {
    let v = round(x.val.abs(), 1.0);
    let s = round(x.secs, 10.0);
    let up = x.val >= 0.0;
    let (en, vi) = match x.stat.as_str() {
        "move" if !up => (format!("slow {v}%"), format!("làm chậm {v}%")),
        "move" => (format!("move +{v}%"), format!("tốc chạy +{v}%")),
        "flinch" => ("knock back".into(), "đẩy khựng".into()),
        "paralyze" => ("paralyze".into(), "tê liệt".into()),
        "root" => ("root".into(), "trói chân".into()),
        "frost" => (
            format!("frost (healing -{v}%)"),
            format!("đóng băng (hồi máu -{v}%)"),
        ),
        "poison" => (format!("poison {v}%"), format!("độc {v}%")),
        "pull" => ("pull in".into(), "hút lại".into()),
        stat => {
            let (en, vi) = match stat {
                "aspd" => ("attack speed", "tốc đánh"),
                "dmg" => ("damage", "sát thương"),
                "maxhp" => ("max HP", "HP tối đa"),
                "maxmp" => ("max MP", "MP tối đa"),
                "res" => ("resistance", "kháng"),
                "regen" => ("HP regen", "hồi HP"),
                "healin" => ("healing received", "hồi máu nhận"),
                "crit" => ("crit chance", "tỉ lệ chí mạng"),
                "critd" => ("crit damage", "sát thương chí mạng"),
                "reflect" => ("reflect", "phản đòn"),
                "mshield" => ("mana shield", "khiên nội lực"),
                other => (other, other),
            };
            let sign = if up { "+" } else { "-" };
            (format!("{en} {sign}{v}%"), format!("{vi} {sign}{v}%"))
        }
    };
    let (pe, pv) = if x.chance < 100.0 {
        (
            format!("{}% chance: ", round(x.chance, 1.0)),
            format!("{}%: ", round(x.chance, 1.0)),
        )
    } else {
        Default::default()
    };
    if s > 0.0 {
        (
            format!("{pe}{en} for {s}s"),
            format!("{pv}{vi} trong {s} giây"),
        )
    } else {
        (format!("{pe}{en}"), format!("{pv}{vi}"))
    }
}

/// What pieces of level `u` do when the skill is played at level `t` (an empty level plays the one below).
fn tier_text(k: &skill::Skill, u: usize, t: usize) -> (String, String) {
    let ls = &k.tiers[u];
    let (mut en, mut vi) = (vec![], vec![]);
    let (dmg, hits, aoe, chain) = sum(ls);
    let (te, tv) = match k.dtype.as_str() {
        "phys" => ("physical", "vật lý"),
        x => (x, x),
    };
    if dmg >= 1.0 {
        let n = hits.round().max(1.0);
        en.push(format!(
            "{:.0}% {te} damage{}{}{}",
            dmg.round(),
            if n > 1.0 {
                format!(" in {n} hits")
            } else {
                String::new()
            },
            if aoe { " in an area" } else { " on 1 enemy" },
            if chain > 0 {
                format!(", jumps to {chain} more")
            } else {
                String::new()
            }
        ));
        vi.push(format!(
            "{:.0}% sát thương {tv}{}{}{}",
            dmg.round(),
            if n > 1.0 {
                format!(" trong {n} đòn")
            } else {
                String::new()
            },
            if aoe {
                ", đánh lan"
            } else {
                " lên 1 địch"
            },
            if chain > 0 {
                format!(", nảy thêm {chain} địch")
            } else {
                String::new()
            }
        ));
    }
    let mut every = vec![];
    all(ls, &mut every);
    let mut add = |e: String, v: String| {
        if !en.contains(&e) && en.len() < 5 {
            en.push(e);
            vi.push(v);
        }
    };
    for l in &every {
        if let Some(f) = &l.friend {
            let (we, wv) = match l.aim {
                Aim::Caster if f.single => ("self", "bản thân"),
                _ => ("allies", "đồng đội"),
            };
            if f.share > 0.0 {
                add(
                    format!("heals {we} {:.0}%", f.share * f.x as f64),
                    format!("hồi máu {wv} {:.0}%", f.share * f.x as f64),
                );
            }
            for b in &f.buffs {
                let (e, v) = fx_text(b);
                add(format!("{we}: {e}"), format!("{wv}: {v}"));
            }
        }
        if let Some(s) = &l.summon {
            add(
                format!(
                    "summons {} {}",
                    s.n,
                    if s.n > 1 { "beasts" } else { "beast" }
                ),
                format!("triệu hồi {} linh thú", s.n),
            );
        }
        // the small chance every piece has by its kind counts too, except the short flinch nearly all of them share
        let list = match &l.debuffs {
            Debuffs::Own(list) => list.clone(),
            Debuffs::Default(kind) if l.impacts > 0 && !l.no_dmg => skill::dkind(kind)
                .into_iter()
                .filter(|x| x.stat != "flinch")
                .map(|x| Fx {
                    chance: debuff::table().piece_chance[t],
                    ..x
                })
                .collect(),
            _ => vec![],
        };
        for x in &list {
            let (e, v) = fx_text(&debuff::at(x, t));
            add(e, v);
        }
    }
    for b in &k.buffs {
        let (e, v) = if b.who == "enemy" {
            fx_text(&debuff::at(b, t))
        } else {
            fx_text(b)
        };
        add(e, v);
    }
    (en.join("; "), vi.join("; "))
}

/// Proposed texts, worked out from what the pieces do.
fn texts(d: &Data, id: &str) -> Texts {
    let Some(k) = skill::compile(d, id) else {
        return Texts::default();
    };
    let mut o = Texts::default();
    for t in 0..4 {
        let (en, vi) = k
            .level_for(t)
            .map(|u| tier_text(&k, u, t))
            .unwrap_or_default();
        if t == 0 {
            (o.effect, o.effect_vi) = (en.clone(), vi.clone());
        }
        o.tiers_en.push(format!("T{}: {en}", t + 1));
        o.tiers_vi.push(format!("T{}: {vi}", t + 1));
    }
    o
}

/// The texts to offer for a prepared skill: a level that does the same as in the version games have now (`live`) keeps
/// its text, which someone may have written by hand; the others get the proposed one.
pub fn suggest_texts(new: &Value, live: Option<&Value>) -> Texts {
    let mut o: Texts = serde_json::from_value(new.clone()).unwrap_or_default();
    let id = new["id"].as_str().unwrap_or_default();
    let Some((old, p)) = live.and_then(|l| {
        let t: Texts = serde_json::from_value(l.clone()).ok()?;
        Some((t, Pack::new(u32::MAX, vec![l.clone()]).ok()?))
    }) else {
        return o;
    };
    let was = texts(&p.data, id);
    for t in 0..4 {
        let same = o.tiers_en.get(t) == was.tiers_en.get(t);
        if let (true, Some(en), Some(vi)) = (same, old.tiers_en.get(t), old.tiers_vi.get(t)) {
            o.tiers_en[t] = en.clone();
            o.tiers_vi[t] = vi.clone();
        }
    }
    if o.effect == was.effect && !old.effect.is_empty() {
        o.effect = old.effect;
        if !old.effect_vi.is_empty() {
            o.effect_vi = old.effect_vi;
        }
    }
    o
}
