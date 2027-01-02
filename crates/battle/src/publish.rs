//! Publishing a skill from the workshop (`/skills`): turns the page's saved skill into one a game can use.
//!
//! [`prepare`] makes the skill stand on its own (combos, the catalogue's damage defaults and beast presets are
//! written into its pieces, so later edits to those do not change a published skill), refuses what the engine
//! cannot play or what would stall a game server, compares each tier with the skills games have now (alone on a test
//! range and in five-against-five fights, see [`crate::balance`]), balances its damage and cooldowns if asked, and
//! proposes the short texts phones show.
use crate::api::{self, Pack};
use crate::balance::{self, Live, Solo};
use crate::data::Data;
use crate::debuff;
use crate::json::{self, num, st, Value as V};
use crate::skill::{self, Aim, Debuffs, Fx, Layer};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::AtomicBool;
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

#[derive(Debug, Clone, Default, Serialize)]
pub struct TierReport {
    /// Has pieces of its own (else a hero plays the tier below).
    pub filled: bool,
    /// Damage per second on one enemy ÷ the live skills' median at this tier; `None`: does no damage.
    pub one: Option<f64>,
    /// The same on a group of enemies.
    pub group: Option<f64>,
    /// Share of its fights won against the live damage skills at this tier.
    pub win: Option<f64>,
    /// What the damage of its pieces was multiplied by.
    pub scale: f64,
    /// Cooldown in seconds as it would be published, as saved, and like those of the live skills (damage skills only).
    pub cd: f64,
    pub cd_saved: f64,
    pub cd_hint: Option<f64>,
}

/// How to prepare a skill.
pub struct Options<'a> {
    /// Bring each tier's damage near the live skills.
    pub balance: bool,
    /// With `balance`: also take the proposed cooldowns.
    pub cooldowns: bool,
    /// The skills published now.
    pub live: &'a [Value],
    /// Set it when nobody waits for the answer any more.
    pub stop: &'a AtomicBool,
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
    /// The workshop's skill with the balanced numbers, if balancing changed any: saved with the publish, so that
    /// publishing it again without balancing keeps them.
    #[serde(skip)]
    pub draft: Option<Value>,
}

/// Before the fights, damage outside this range (× the usual live skill) is scaled into it.
pub const LOW: f64 = 0.8;
pub const HIGH: f64 = 1.3;
/// Tiers that win less or more than this are balanced further, as long as their damage stays in `REACH` (× usual).
const EVEN: [f64; 2] = [0.4, 0.6];
const REACH: [f64; 2] = [0.6, 1.7];
/// The same two for skills that call beasts, whose damage says less about them: theirs differs 10 times at equal wins.
const BEASTS: [f64; 2] = [0.3, 2.0];
const BEASTS_REACH: [f64; 2] = [0.1, 3.0];
/// Win rates outside this range are worth a note.
const FAIR: [f64; 2] = [0.35, 0.65];
const TUNES: usize = 3;
/// Each tier does at least this × the one below, on one enemy or on a group.
const GROW: f64 = 1.05;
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

/// Multiplies the damage of a list of pieces (its sub-pieces too) by `f`, and the attack and HP of the beasts they call.
/// Works on saved pieces as on baked ones: what a piece leaves to its defaults is written into it first.
fn scale(d: &Data, ws: &Workshop, ls: &V, f: f64) -> V {
    let times = |v: f64| {
        let v = v * f;
        num(if v >= 10.0 { v.round() } else { round(v, 10.0) })
    };
    V::Arr(
        ls.arr()
            .iter()
            .map(|l| {
                let mut o = l.clone();
                let full = skill::with_defaults(d, l);
                if l.get("d").s() == "summon" {
                    if let Some(mut a) = beast(d, ws, l) {
                        for k in ["atk", "hp"] {
                            if let Some(v) = a.get(k).num() {
                                a.set(k, num((v * f).round().max(1.0)));
                            }
                        }
                        o.set("ally", a);
                    }
                } else if !matches!(full.get("dmg").s(), "heal" | "buff") {
                    o.set("share", times(full.get("share").num().unwrap_or(100.0)));
                }
                if !l.get("hit").arr().is_empty() {
                    o.set("hit", scale(d, ws, l.get("hit"), f));
                }
                o
            })
            .collect(),
    )
}

/// The beast a piece calls: its own, or the preset it names.
fn beast(d: &Data, ws: &Workshop, l: &V) -> Option<V> {
    if l.get("ally").is_set() {
        return Some(l.get("ally").clone());
    }
    let preset = l.get("beastId").s();
    let saved = ws.allies.get(preset).map(|a| json::parse(&a.to_string()));
    match saved {
        Some(Ok(a)) => Some(a),
        _ => d.ally(preset).cloned(),
    }
}

fn has_combo(ls: &V) -> bool {
    let mut all = ls.arr().iter();
    all.any(|l| l.get("combo").is_set() || has_combo(l.get("hit")))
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
            &json!({ "seed": seed, "limit_s": 20, "queue": 1, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8,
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

/// How often heroes holding this skill win against each built-in skill in turn, at T1–T4. 0.5 is an average skill; the
/// shop deals the winners less often ([`crate::rules::shop_weight`]). Always against the built-in skills, so publishing
/// one never moves another's; balancing compares with the live ones instead ([`balance::win_at`]).
pub fn win_rate(p: &Pack, id: &str) -> f64 {
    let foes = api::data().arena_skills();
    let never = AtomicBool::new(false);
    // counted in half wins, so the share is rounded from whole numbers
    let halves = 4.0 * foes.iter().filter(|f| *f != id).count() as f64;
    let wins = (0..4).filter_map(|t| balance::win_at(p, id, t, &foes, &never));
    let won: f64 = wins.map(|w| (w * halves).round() / 2.0).sum();
    round(won / f64::max(halves * 2.0, 1.0), 1000.0)
}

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
            &json!({ "seed": 9, "limit_s": 60, "queue": 1, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8, "turbo": turbo,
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

/// [`prepare_with`] the built-in skills as the live ones, taking the proposed cooldowns when it balances.
pub fn prepare(draft: &Value, ws: &Workshop, balance: bool) -> Result<Prepared, Vec<String>> {
    let opt = Options {
        balance,
        cooldowns: true,
        live: &[],
        stop: &AtomicBool::new(false),
    };
    prepare_with(draft, ws, &opt)
}

/// Checks a workshop skill and makes the version games use. `Err`: every problem found.
pub fn prepare_with(draft: &Value, ws: &Workshop, opt: &Options) -> Result<Prepared, Vec<String>> {
    catch_unwind(AssertUnwindSafe(|| run(draft, ws, opt)))
        .unwrap_or_else(|_| Err(vec!["the battle engine cannot play this skill".into()]))
}

/// One tier while it is balanced.
#[derive(Clone, Copy, Default)]
struct Tier {
    /// What its damage is multiplied by.
    f: f64,
    solo: Solo,
    win: f64,
}

/// The skill next to the live ones, tier by tier.
struct Bench<'a> {
    d: &'a Data,
    ws: &'a Workshop,
    opt: &'a Options<'a>,
    live: Live,
    id: &'a str,
    /// The pieces before balancing.
    tiers: &'a [V],
    k: V,
    now: [Tier; 4],
}
impl Bench<'_> {
    fn stopped() -> Vec<String> {
        vec!["the check was stopped".into()]
    }
    fn strength(&self, t: usize) -> f64 {
        self.now[t].solo.strength(&self.live.usual(t))
    }
    /// Writes the factors into the skill and measures these tiers again, in fights too if `fights`.
    fn measure(&mut self, ts: &[usize], fights: bool) -> Result<(), Vec<String>> {
        let ls = (0..4).map(|t| match self.now[t].f {
            1.0 => self.tiers[t].clone(),
            f => scale(self.d, self.ws, &self.tiers[t], f),
        });
        self.k.set("tiers", V::Arr(ls.collect()));
        let p = self.live.pack_with(&self.k).map_err(|e| vec![e])?;
        for &t in ts {
            self.now[t].solo = balance::solo(&p.data, self.id, t, balance::SEEDS);
            if fights {
                let w = balance::win_at(&p, self.id, t, &self.live.foes, self.opt.stop);
                self.now[t].win = w.ok_or_else(Self::stopped)?;
            }
        }
        Ok(())
    }

    /// Balances the damage of these tiers: first near the usual damage, then until they win about half of their fights.
    fn balance(&mut self, ts: &[usize], beasts: bool) -> Result<(), Vec<String>> {
        let ([lo, hi], [least, most]) = if beasts {
            (BEASTS, BEASTS_REACH)
        } else {
            ([LOW, HIGH], REACH)
        };
        // damage does not follow the numbers exactly (poison, beasts that fall), so look again after a change
        for _ in 0..3 {
            let mut off = vec![];
            for &t in ts {
                let s = self.strength(t);
                if s > 0.0 && !(lo * 0.97..=hi * 1.03).contains(&s) {
                    self.now[t].f = (self.now[t].f * s.clamp(lo, hi) / s).clamp(0.01, 100.0);
                    off.push(t);
                }
            }
            if off.is_empty() {
                break;
            }
            self.measure(&off, false)?;
        }
        self.measure(ts, true)?;

        let logit = |w: f64| {
            let w = w.clamp(0.03, 0.97);
            (w / (1.0 - w)).ln()
        };
        let uneven = |w: f64| (w - 0.5).abs();
        let mut best = self.now;
        let mut last: [Option<Tier>; 4] = [None; 4];
        for _ in 0..TUNES {
            let mut todo = vec![];
            for &t in ts {
                let now = self.now[t];
                if (EVEN[0]..=EVEN[1]).contains(&now.win) {
                    continue;
                }
                // how much the win rate follows the damage: as the last change showed, else as usual
                let slope = last[t].map_or(3.3, |l| {
                    (logit(now.win) - logit(l.win)) / (now.f / l.f).ln()
                });
                let slope = if slope.is_finite() { slope } else { 3.3 };
                let step = (-logit(now.win) / slope.clamp(1.5, 10.0)).clamp(-0.6, 0.6);
                let s = self.strength(t);
                let f = now.f * (s * step.exp()).clamp(least.min(s), most.max(s)) / s;
                if (f / now.f - 1.0).abs() < 0.03 {
                    continue;
                }
                last[t] = Some(now);
                self.now[t].f = f.clamp(0.01, 100.0);
                todo.push(t);
            }
            if todo.is_empty() {
                break;
            }
            self.measure(&todo, true)?;
            for &t in &todo {
                if uneven(self.now[t].win) < uneven(best[t].win) {
                    best[t] = self.now[t];
                }
            }
        }
        self.now = best;
        self.measure(&[], false)?;

        // a higher level must be worth it
        for w in ts.windows(2) {
            let g = self.now[w[1]].solo.growth(&self.now[w[0]].solo);
            if g < GROW {
                self.now[w[1]].f *= (GROW + 0.02) / g.max(0.05);
                self.measure(&w[1..], true)?;
            }
        }
        Ok(())
    }
}

fn run(draft: &Value, ws: &Workshop, opt: &Options) -> Result<Prepared, Vec<String>> {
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

    // each tier next to the skills games have now
    let filled: Vec<bool> = tiers.iter().map(|t| !t.arr().is_empty()).collect();
    let live = Live::new(opt.live, &k, opt.stop)
        .map_err(|e| vec![e])?
        .ok_or_else(Bench::stopped)?;
    let usual = [0, 1, 2, 3].map(|t| live.usual(t));
    let saved = [0, 1, 2, 3].map(|t| skill::cd_of(&k, t));
    let beasts = tiers.iter().any(balance::summons);
    let mut b = Bench {
        d: &d,
        ws,
        opt,
        live,
        id: &id,
        tiers: &tiers,
        k: k.clone(),
        now: [Tier {
            f: 1.0,
            ..Tier::default()
        }; 4],
    };
    let all: Vec<usize> = (0..4).filter(|t| filled[*t]).collect();
    // buffs and passives are not there for their damage, nor is a debuff that only grazes enemies
    let mut ts = vec![];
    if matches!(typ.as_str(), "attack" | "debuff") {
        b.measure(&all, false)?;
        ts = all.clone();
        ts.retain(|t| b.now[*t].solo.hits() && (typ == "attack" || b.strength(*t) >= 0.2));
    }
    let mut hint = [None; 4];
    let mut least = 0.0;
    for &t in &ts {
        // a higher level waits longer
        hint[t] = (b.live.cooldown(t, &b.now[t].solo, beasts)).map(|c| c.max(least));
        least = hint[t].map_or(0.0, |c| c + 0.5);
    }
    let mut cds = saved;
    if opt.balance && opt.cooldowns {
        for t in 0..4 {
            cds[t] = hint[t].unwrap_or(saved[t]);
        }
        if cds != saved {
            b.k.set("cd", V::Arr(cds.iter().map(|c| num(*c)).collect()));
            b.measure(&ts, false)?;
        }
    }
    if opt.balance && !ts.is_empty() {
        b.balance(&ts, beasts)?;
    }
    let rest: Vec<usize> = all
        .iter()
        .copied()
        .filter(|t| !(opt.balance && ts.contains(t)))
        .collect();
    // (their damage is known already)
    let pack = b.live.pack_with(&b.k).map_err(|e| vec![e])?;
    for t in rest {
        let w = balance::win_at(&pack, &id, t, &b.live.foes, opt.stop);
        b.now[t].win = w.ok_or_else(Bench::stopped)?;
    }
    let (now, k) = (b.now, &mut b.k);
    stress(&pack, &id);

    for &t in &ts {
        let w = now[t].win;
        if !(FAIR[0]..=FAIR[1]).contains(&w) {
            let (pct, strong) = (round(w * 100.0, 1.0), w > 0.5);
            notes.push(format!(
                "T{} wins {pct}% of its fights against skills of its level{}",
                t + 1,
                match (opt.balance, strong) {
                    (true, true) => ", even with its damage lowered as far as balancing goes. Its area, stuns or number of hits make it strong: change those, or give it a longer cooldown",
                    (true, false) => ", even with its damage raised as far as balancing goes. Change how it hits: for example faster or wider pieces, a longer casting distance or a shorter cooldown",
                    (false, true) => ": too strong. Balancing can lower its damage",
                    (false, false) => ": too weak. Balancing can raise its damage",
                }
            ));
        }
    }
    for w in ts.windows(2) {
        if now[w[1]].solo.growth(&now[w[0]].solo) < 1.0 {
            notes.push(format!(
                "T{} does less damage than T{}, both on one enemy and on groups",
                w[1] + 1,
                w[0] + 1
            ));
        }
    }
    if ts.len() < all.len() {
        notes.push(if typ == "attack" {
            "Levels without a damage number do no damage on the test range, so they are not balanced".into()
        } else {
            "Healing, buffs and weak debuffs are not balanced: their share of fights won is the best guide, then try the skill in a game".into()
        });
    }

    // the same numbers for the saved skill
    let changed: Vec<usize> = (0..4).filter(|t| now[*t].f != 1.0).collect();
    let own = (!changed.is_empty() || cds != saved).then(|| {
        let mut o = raw.clone();
        let mut ls: Vec<V> = (0..4).map(|t| raw.get("tiers").idx(t).clone()).collect();
        for &t in &changed {
            // a linked combo belongs to other skills too, so its pieces are written in
            if has_combo(&ls[t]) {
                ls[t] = V::Arr(skill::expand(&d, &ls[t], 0));
            }
            ls[t] = scale(&d, ws, &ls[t], now[t].f);
        }
        o.set("tiers", V::Arr(ls));
        if cds != saved {
            o.set("cd", V::Arr(cds.iter().map(|c| num(*c)).collect()));
        }
        serde_json::from_str(&o.to_string())
    });
    let own: Option<Value> = own.transpose().map_err(|e| vec![e.to_string()])?;

    let pack = one(&id, k).map_err(|e| vec![e])?;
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
            .map(|t| {
                let hurts = ts.contains(&t);
                TierReport {
                    filled: filled[t],
                    one: hurts.then(|| round(now[t].solo.one / usual[t].one, 100.0)),
                    group: hurts.then(|| round(now[t].solo.group / usual[t].group, 100.0)),
                    win: filled[t].then(|| round(now[t].win, 100.0)),
                    scale: round(now[t].f, 100.0),
                    cd: cds[t],
                    cd_saved: saved[t],
                    cd_hint: hint[t],
                }
            })
            .collect(),
        price: crate::team::PRICE,
        win,
        chance,
        notes,
        draft: own,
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
