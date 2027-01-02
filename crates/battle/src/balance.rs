//! How strong a skill is next to the ones games have now: its damage on one enemy and on crowds (a test range where
//! nobody hits back), how often it wins five-against-five fights, and a cooldown like theirs.
//! [`crate::publish`] balances a skill with these before it goes out.
use crate::api::{self, Pack};
use crate::arena::{Arena, HeroSpec, SkillPick};
use crate::data::Data;
use crate::game::SL_START;
use crate::json::Value as V;
use crate::stats::Points;
use crate::{rules, skill};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Enemies in the test range. The last three are averaged as "a group".
pub const CROWDS: [usize; 4] = [1, 5, 8, 10];
/// Runs of the test range for the skill being published, and for each live skill it is compared with.
pub const SEEDS: u64 = 6;
const LIVE_SEEDS: u64 = 2;
const NEVER: f64 = 1e12;
const RACES: [&str; 5] = ["nhan", "linh", "thu", "ma", "long"];
/// Attack skills of ordinary strength that everyone also holds in the five-against-five fights.
const ORDINARY: [&str; 3] = ["K014", "K001", "K012"];

/// What one level of a skill does alone on the test range.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Solo {
    /// Damage per second on one enemy.
    pub one: f64,
    /// Damage per second on a group, all enemies together.
    pub group: f64,
    /// Damage of one cast, one enemy and a group weighed alike.
    pub cast: f64,
}
impl Solo {
    pub fn hits(&self) -> bool {
        self.one > 0.0 || self.group > 0.0
    }
    /// Strength next to `usual`, one enemy and a group weighed alike. A skill made for one of the two is not weak
    /// for lacking the other, so neither counts as less than a tenth.
    pub fn strength(&self, usual: &Solo) -> f64 {
        if !self.hits() {
            return 0.0;
        }
        let part = |x: f64, u: f64| (x / u.max(1.0)).max(0.1);
        (part(self.one, usual.one) * part(self.group, usual.group)).sqrt()
    }
    /// How much more it does than `below`, on one enemy or on a group, whichever gained more.
    pub fn growth(&self, below: &Solo) -> f64 {
        let part = |x: f64, b: f64| if b > 0.0 { x / b } else { f64::INFINITY };
        part(self.one, below.one).max(part(self.group, below.group))
    }
}

/// One level-30 hero casts only this skill (no normal attacks, endless MP) at enemies that walk up like a mob wave but
/// never hit back and never fall. Returns (damage per second, damage per cast): over 8 casts once they run, or over the
/// first minute for skills that summon.
fn range(d: &Data, id: &str, tier: usize, n: usize, seed: u64) -> Option<(f64, f64)> {
    let spec = |race: &str, level: f64, p: f64, skills: Vec<SkillPick>| HeroSpec {
        race: race.into(),
        level,
        points: Some(Points {
            str_: p,
            int: p,
            agi: 0.0,
        }),
        skills,
        ..Default::default()
    };
    let mut a = Arena::new(d, seed);
    a.skill_power = true;
    a.queue = true;
    let pick = SkillPick {
        id: id.into(),
        tier: None,
        skill_level: Some(SL_START[tier]),
    };
    a.add_team('A', &[spec("nhan", 30.0, 15.0, vec![pick])]);
    let ranged = |i: usize| i % 3 == 2;
    let mobs: Vec<_> = (0..n)
        .map(|i| spec(if ranged(i) { "linh" } else { "nhan" }, 28.0, 0.0, vec![]))
        .collect();
    a.add_team('B', &mobs);
    let slot = a.units[0].skills.first()?;
    let summons = slot.k.tiers[slot.tier].iter().any(|l| l.summon.is_some());
    a.cd_x = vec![rules::CD_SCALE; n + 1];
    a.atk_reach = vec![0.0; n + 1];
    for (i, u) in a.units.iter_mut().enumerate() {
        u.hs.range *= rules::RANGE_SCALE;
        (u.x, u.y) = (770.0, 550.0);
        if let Some(j) = i.checked_sub(1) {
            // the same defence for everyone, so only the skill makes a difference
            (u.hs.pres, u.hs.mres, u.hs.hpr) = (12.5, 12.5, 0.0);
            let row = [0, 0, 1, 1, 2][j % 5] + j / 5 % 3;
            u.x = 1030.0 + row as f64 * 75.0;
            u.y = 380.0 + [2.0, 0.0, 4.0, 1.0, 3.0][j % 5] * 85.0;
        }
        a.atk_reach[i] = if i == 0 || ranged(i - 1) {
            u.hs.range
        } else {
            90.0
        };
    }
    for k in a.units[0].skills.iter_mut() {
        k.ready = 5000.0; // the crowd has gathered
        k.mp = 0.0;
    }
    let (warm, count) = if summons { (0, usize::MAX) } else { (2, 8) };
    let (mut starts, mut hits, mut from) = (vec![], vec![], 0);
    while a.t < 400_000.0 {
        let now = a.t;
        for (i, u) in a.units.iter_mut().enumerate() {
            u.mp = u.mp_max;
            if u.summon {
                continue;
            }
            if u.alive() {
                u.hp = NEVER;
            }
            if i > 0 {
                u.next = NEVER;
            } else {
                // no normal attack while it waits
                let ready = u.skills.iter().map(|k| k.ready).fold(NEVER, f64::min);
                if now + 50.0 < ready {
                    u.next = ready;
                }
            }
        }
        a.step(50.0);
        for e in &a.events[from..] {
            match e.kind {
                "cast" if e.from == 0 && e.what == id => starts.push(e.t),
                "dmg" if (1..=n).contains(&e.to) => hits.push((e.t, e.amt)),
                _ => {}
            }
        }
        from = a.events.len();
        let first = starts.first().copied();
        // a skill that is not cast in the first minute never will be
        if first.is_none() && a.t > 60_000.0 {
            return None;
        }
        let done = if summons {
            first.is_some_and(|s| a.t > s + 60_000.0)
        } else {
            starts.len() > warm + count
        };
        if done {
            break;
        }
    }
    let t0 = *starts.get(warm)?;
    let t1 = if summons {
        t0 + 60_000.0
    } else {
        *starts.get(warm + count)?
    };
    let within = |t: f64| t >= t0 && t < t1;
    let dmg: f64 = hits.iter().filter(|h| within(h.0)).map(|h| h.1).sum();
    let casts = starts.iter().filter(|t| within(**t)).count();
    Some((dmg / (t1 - t0) * 1000.0, dmg / casts.max(1) as f64))
}

/// A level of a skill alone on the test range, averaged over `seeds` runs of every crowd.
pub fn solo(d: &Data, id: &str, tier: usize, seeds: u64) -> Solo {
    let [one, group @ ..] = CROWDS.map(|n| {
        let rs: Vec<_> = (1..=seeds)
            .filter_map(|s| range(d, id, tier, n, s))
            .collect();
        let k = rs.len().max(1) as f64;
        let sum = |f: fn(&(f64, f64)) -> f64| rs.iter().map(f).sum::<f64>() / k;
        (sum(|r| r.0), sum(|r| r.1))
    });
    let mean = |f: fn(&(f64, f64)) -> f64| group.iter().map(f).sum::<f64>() / group.len() as f64;
    Solo {
        one: one.0,
        group: mean(|g| g.0),
        cast: (one.1.max(1.0) * mean(|g| g.1).max(1.0)).sqrt(),
    }
}

/// A five-against-five fight of level-30 heroes with Battle Mode's settings: 1 if the team with `id` beats the team
/// with `foe`, 0.5 for a draw. Everyone also holds the same ordinary attack skill, as in a real game, so healing and
/// buffs have someone to help. `turn` 0 and 1: each side of the field once.
fn duel(p: &Pack, id: &str, foe: &str, tier: usize, turn: usize, seed: usize) -> f64 {
    let with = (0..ORDINARY.len())
        .map(|n| ORDINARY[(seed / 2 + n) % ORDINARY.len()])
        .find(|k| *k != id && *k != foe)
        .unwrap_or(ORDINARY[0]);
    let lv = SL_START[tier];
    let team = |skill: &str| -> Vec<Value> {
        (0..5)
            .map(|h| {
                json!({ "name": format!("H{h}"), "race": RACES[(h + seed) % 5], "level": 30,
                    "points": { "str": 10, "int": 10, "agi": 10 },
                    "skills": [{ "id": skill, "skill_level": lv }, { "id": with, "skill_level": lv }],
                    "pos": { "row": h / 3, "col": (h * 2) % 5 }, "attack": if h % 2 == 0 { "melee" } else { "ranged" } })
            })
            .collect()
    };
    let (a, b, me) = if turn == 0 {
        (id, foe, "A")
    } else {
        (foe, id, "B")
    };
    let w = api::winner_with(
        p,
        &json!({ "seed": seed, "limit_s": 60, "queue": 1, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8,
            "team_a": team(a), "team_b": team(b) }),
    );
    match w.as_str() {
        w if w == me => 1.0,
        "A" | "B" => 0.0,
        _ => 0.5,
    }
}

/// Share of its fights a level wins: against every skill of `foes` at the same level, once from each side.
/// `None` when `stop` was set meanwhile.
pub fn win_at(p: &Pack, id: &str, tier: usize, foes: &[String], stop: &AtomicBool) -> Option<f64> {
    let (mut won, mut fights) = (0.0, 0.0);
    for (i, foe) in foes.iter().enumerate().filter(|f| f.1 != id) {
        for turn in 0..2 {
            if stop.load(Ordering::Relaxed) {
                return None;
            }
            won += duel(p, id, foe, tier, turn, i * 8 + tier * 2 + turn + 1);
            fights += 1.0;
        }
    }
    Some(if fights > 0.0 { won / fights } else { 0.5 })
}

/// A list of pieces has one that calls beasts.
pub fn summons(ls: &V) -> bool {
    let mut all = ls.arr().iter();
    all.any(|l| l.get("d").s() == "summon" || summons(l.get("hit")))
}
/// A skill that calls beasts is compared with others that do: their damage and cooldowns are of another kind.
fn of_beasts(k: &V) -> bool {
    k.get("tiers").arr().iter().any(summons)
}

/// The damage skills games have now, without the one being published, to compare it with.
pub struct Live {
    /// Everything published, as stored.
    skills: Vec<Value>,
    /// The skills it fights: every one meant to hurt.
    pub foes: Vec<String>,
    /// Per level, what each skill of the same kind does alone, and its cooldown.
    levels: [Vec<(Solo, f64)>; 4],
}
impl Live {
    /// `published`: the newest pack's skills; the built-in ones that none of them replaces are in games too.
    /// `k`: the skill being published. `None` when `stop` was set meanwhile.
    pub fn new(published: &[Value], k: &V, stop: &AtomicBool) -> Result<Option<Live>, String> {
        // a live skill's own numbers never change, so they are measured once per process
        type Known = BTreeMap<String, [Solo; 4]>;
        static KNOWN: Mutex<Known> = Mutex::new(BTreeMap::new());
        let id = k.get("id").s();
        let p = Pack::new(u32::MAX, published.to_vec())?;
        let d = &p.data;
        let mut foes = d.arena_skills();
        foes.retain(|f| f != id && matches!(d.skills[f].get("type").s(), "attack" | "debuff"));
        let mut all = vec![];
        for f in &foes {
            let s = &d.skills[f];
            let key = s.to_string();
            let known = || KNOWN.lock().unwrap_or_else(|e| e.into_inner());
            let hit = known().get(&key).copied();
            let m = match hit {
                Some(m) => m,
                None => {
                    if stop.load(Ordering::Relaxed) {
                        return Ok(None);
                    }
                    let m = [0, 1, 2, 3].map(|t| solo(d, f, t, LIVE_SEEDS));
                    known().insert(key, m);
                    m
                }
            };
            let filled = |t: usize| !s.get("tiers").idx(t).arr().is_empty();
            let rows = [0, 1, 2, 3]
                .map(|t| (m[t].hits() && filled(t)).then(|| (m[t], skill::cd_of(s, t))));
            all.push((of_beasts(s), rows));
        }
        let beasts = of_beasts(k);
        let levels = [0, 1, 2, 3].map(|t| {
            let of = |kind: bool| -> Vec<(Solo, f64)> {
                let same = all.iter().filter(|a| a.0 == kind);
                same.filter_map(|a| a.1[t]).collect()
            };
            let mine = of(beasts);
            if mine.len() >= 3 {
                mine
            } else {
                of(false)
            }
        });
        Ok(Some(Live {
            skills: published.to_vec(),
            foes,
            levels,
        }))
    }

    /// The live skills with `k` among them.
    pub fn pack_with(&self, k: &V) -> Result<Pack, String> {
        let v: Value = serde_json::from_str(&k.to_string()).map_err(|e| e.to_string())?;
        let others = self.skills.iter().filter(|s| s["id"] != v["id"]);
        Pack::new(u32::MAX, others.cloned().chain([v.clone()]).collect())
    }

    /// The median live skill at a level, on one enemy and on a group.
    pub fn usual(&self, tier: usize) -> Solo {
        let med = |f: fn(&Solo) -> f64| median(self.levels[tier].iter().map(|x| f(&x.0)).collect());
        Solo {
            one: med(|s| s.one),
            group: med(|s| s.group),
            cast: med(|s| s.cast),
        }
    }

    /// A cooldown like those of the live skills at a level: the harder a cast hits among theirs, the longer the wait
    /// among theirs, short of their extremes (the damage of a skill nobody has balanced yet says only so much). For
    /// beasts, which hit for as long as they live, the median.
    pub fn cooldown(&self, tier: usize, mine: &Solo, beasts: bool) -> Option<f64> {
        let all = &self.levels[tier];
        let mut cds: Vec<f64> = all.iter().map(|x| x.1).collect();
        if cds.is_empty() {
            return None;
        }
        if beasts {
            return Some(median(cds));
        }
        cds.sort_by(f64::total_cmp);
        let weaker = all.iter().filter(|x| x.0.cast < mine.cast).count();
        let rank = weaker as f64 / all.len() as f64;
        let at = (0.2 + 0.6 * rank) * (cds.len() - 1) as f64;
        Some(cds[at.round() as usize])
    }
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(f64::total_cmp);
    v.get(v.len() / 2).copied().unwrap_or(1.0)
}
