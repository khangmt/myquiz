//! The battle: two teams on the stage, fighting on their own (the auto battle the team game — the autochess — uses,
//! and the turns of a quiz match).
//!
//! Time runs in fixed steps (`Arena::step(ms)`). Each step, every living unit: takes poison ticks and regeneration;
//! skips its turn while stunned; casts the first skill in order (`Arena::queue`) that is ready, affordable and in reach (support
//! skills when a team mate needs them); else walks into reach of the next attack skill (or of a normal attack);
//! else makes a normal attack. Casting schedules the skill's impacts (see `skill`); they land later, on whoever is
//! there. The fight ends when one side has no hero left (beasts do not count) or at the time limit (more HP share wins).

use crate::combat;
use crate::data::Data;
use crate::debuff;
use crate::json::{num, obj, st, Value};
use crate::rng::Rng;
use crate::skill::{self, Aim, Debuffs, Fx, Layer, Skill};
use crate::stats::{self, HeroStats, Points};
use crate::unit::{gdist, Buff, Slot, State, Status, Unit, UnitStats};
use std::collections::HashMap;
use std::rc::Rc;

pub const MELEE_REACH: f64 = 80.0;
pub const ATTACK_REACH_MAX: f64 = 200.0;
pub const CAST_DELAY: f64 = 250.0;
/// An ally waits at least this long (s) between casts of one skill, and `cast_gap` ms after any cast.
pub const UNIT_MIN_CD: f64 = 3.0;
pub const BITE_CD: f64 = 6.0;
pub const BITE_RANGE: f64 = 240.0;
/// A beast that is only a piece (no ally) runs to its target before it bites: its speed in px/s unless the piece sets
/// `bspd`, how close it stops, and the ms from there to its first hit.
const BEAST_SPEED: f64 = 320.0;
const BEAST_REACH: f64 = 50.0;
const BEAST_WINDUP: f64 = 350.0;
pub const BASIC_RANGE: f64 = 200.0;
/// Turbo mode: ms between two plays of one cast.
pub const TURBO_GAP: f64 = 400.0;

/// Something that happened, for reports and replays.
#[derive(Clone, Debug)]
pub struct Event {
    pub t: f64,
    pub kind: &'static str,
    pub from: usize,
    pub to: usize,
    pub amt: f64,
    pub what: String,
}

/// A hero to put on the stage.
#[derive(Clone, Debug, Default)]
pub struct HeroSpec {
    pub name: String,
    pub race: String,
    pub level: f64,
    /// Attribute points; None = shared out at random.
    pub points: Option<Points>,
    /// Up to 3 skills (used in order): skill id and either a level index T (0–3) or a team-game skill level 1–10.
    pub skills: Vec<SkillPick>,
    pub look: String,
    pub tag: String,
}
#[derive(Clone, Debug)]
pub struct SkillPick {
    pub id: String,
    pub tier: Option<usize>,
    pub skill_level: Option<f64>,
}

/// The colour of a summoned ally: its own (the workshop's Beast box), else the one of the piece that summons it.
fn ally_tint(ally: &Value, piece: &Value) -> Value {
    let coloured = |v: &&Value| v.get("tint").is_set() || v.get("tintM").s() == "bw";
    let Some(from) = [ally, piece].into_iter().find(coloured) else {
        return Value::Null;
    };
    let keys = ["tint", "tintM", "tintS", "tintW", "tintT"];
    obj(keys.map(|k| (k, from.get(k).clone())).to_vec())
}

/// Information carried by one cast to its impacts.
#[derive(Clone)]
struct Cast {
    by: usize,
    k: Rc<Skill>,
    tier: usize,
    power: f64,
    lvm: f64,
    em: f64,
    dm: f64,
    /// the level of its debuffs (0-3 = T1-T4)
    lvl: usize,
    main: Option<usize>,
    key: String,
    basic: bool,
    nfx: Vec<Fx>,
    origin: (f64, f64),
    /// a hero's normal attack shown with a combo: the damage, worked out at the swing, lands once when the piece reaches the foe (-1 = none / done)
    hit: std::cell::Cell<f64>,
    /// turbo mode: this is a repeat of a cast, not its first play
    repeat: bool,
}

#[derive(Clone)]
enum Job {
    Impact {
        layer: Rc<Layer>,
        anchor: Anchor,
        k: u32,
        from: (f64, f64),
    },
    Friend {
        layer: Rc<Layer>,
        anchor: Anchor,
    },
    Summon {
        layer: Rc<Layer>,
        i: u32,
    },
    Layer {
        layer: Rc<Layer>,
        anchor: Anchor,
    },
    /// A piece flies back from where its move ended (`next` = caster / start).
    Return {
        layer: Rc<Layer>,
        /// Where its move ended: on a unit (which may walk on until the piece leaves) or at a spot.
        from: Anchor,
        start: (f64, f64),
        /// When it first started, when its move ended and when it leaves, in ms.
        began: f64,
        ended: f64,
        leaves: f64,
        copy: u32,
    },
    /// A piece on its way drops a sub-piece where it is now, `side` px beside its path.
    Drop {
        layer: Rc<Layer>,
        path: Rc<Path>,
        side: f64,
        chance: f64,
    },
    /// Turbo mode: play the whole skill again.
    Repeat,
}
/// One move of a piece over the ground, as the arena draws it: it waits `hold` ms, then goes from `from` to `to`.
#[derive(Clone, Copy, Debug)]
struct Path {
    from: (f64, f64),
    to: Anchor,
    t0: f64,
    t1: f64,
    hold: f64,
    /// How far it bends to the side at its middle, px.
    bend: f64,
    /// Around `to` instead: radius, angle at the start and turn in rad/s.
    round: Option<(f64, f64, f64)>,
}
#[derive(Clone, Copy, Debug)]
enum Anchor {
    Unit(usize),
    Spot(f64, f64),
}
/// One piece copy to draw: starts at `t` (ms), from `from`, towards `to` (a unit, or a spot when `unit` is None); `travel` ms to get there.
#[derive(Clone, Debug)]
pub struct Vis {
    pub t: f64,
    pub layer: usize,
    pub mv: String,
    pub by: usize,
    pub from: (f64, f64),
    pub unit: Option<usize>,
    pub to: (f64, f64),
    pub travel: f64,
    pub copy: u32,
    /// It moves along with this other piece (its place in the list).
    pub of: Option<usize>,
    /// Where a piece with a random start or end is, as two numbers from 0 to 1: set when it drops pieces, so they fall where it is drawn.
    pub spot: Option<(f64, f64)>,
    /// It goes on from where this other piece (its place in the list) is at `t`, which ends there: it turned to a new target.
    pub turns: Option<usize>,
    /// Planned, but its piece turned away before: not drawn.
    pub gone: bool,
}
/// A piece on its way to one enemy that turns to another one if that enemy falls first (the tick `sw`).
struct Flight {
    id: u32,
    cast: Rc<Cast>,
    layer: Rc<Layer>,
    path: Path,
    to: usize,
    /// When it hits, and how fast it flies (px/s).
    land: f64,
    speed: f64,
    /// Where and when the piece started: what "stop chasing after" and "give up when" count from.
    start: (f64, f64),
    began: f64,
    copy: u32,
    /// It and its companions in `vis`.
    vis: std::ops::Range<usize>,
    /// Its second move, planned from where the first one ends.
    then: Option<Then>,
}
/// The planned second move of a flight, to plan it again when the first move ends elsewhere.
struct Then {
    copies: u32,
    impacts: u32,
    from: (f64, f64),
    id: u32,
    vis: std::ops::Range<usize>,
}
struct Pending {
    /// The flight it belongs to (0 = none): it moves with the end of that flight.
    flight: u32,
    at: f64,
    cast: Rc<Cast>,
    job: Job,
}

pub struct Arena<'d> {
    pub data: &'d Data,
    /// Time in ms since the start.
    pub t: f64,
    pub units: Vec<Unit>,
    pub events: Vec<Event>,
    pending: Vec<Pending>,
    pub rng: Rng,
    /// "A", "B" or "draw" once decided.
    pub over: Option<String>,
    pub t_end: f64,
    /// Time limit in ms (0 = none).
    pub limit: f64,
    cache: HashMap<String, Rc<Skill>>,
    pub log_events: bool,
    /// What to draw: every piece copy as it starts (`Vis`), and the distinct piece settings they use.
    pub vis: Vec<Vis>,
    pub vis_layers: Vec<Value>,
    flights: Vec<Flight>,
    flight_ids: u32,
    vis_keys: HashMap<String, usize>,
    /// Opening march: each unit runs to its spot (unit index -> spot) before anyone acts; ends when all arrive or at `march_until` ms.
    pub march: Vec<Option<(f64, f64)>>,
    pub march_until: f64,
    /// Free-for-all between 3–4 hero teams (pvp): the last team standing wins.
    pub multi: bool,
    pub march_end: f64,
    /// Normal-attack reach per unit index (0 or missing = the default: hero range capped at ATTACK_REACH_MAX).
    pub atk_reach: Vec<f64>,
    /// per-unit heal power multiplier (themes: the chosen hero heals more); empty = 1 for all
    pub heal_x: Vec<f64>,
    /// damage share (themes): units with the same group >= 0 split every hit among the living members; empty / -1 = off
    pub share: Vec<i32>,
    /// race traits per unit: revive chance %, damage taken from far hits, resist-pierce chance %, cooldown multiplier
    pub revive: Vec<f64>,
    pub revived: Vec<bool>,
    pub ranged_taken: Vec<f64>,
    pub pierce: Vec<f64>,
    pub cd_x: Vec<f64>,
    /// Battle Mode: heroes and bosses choose among their ready skills by T (T4 first), then the one cast longest ago
    /// (slot order for those not cast yet), so every slot gets used. Off: always in slot order (the workshop's rule).
    pub queue: bool,
    /// Turbo mode: how many times each skill plays per cast (1 = off). MP and cooldown are paid once. Heroes and
    /// bosses only: normal attacks and beasts do not repeat.
    pub turbo: u32,
    /// Skills a hero fights with, from the start of its list (the workshop: 3; Battle Mode: every slot).
    pub skills_max: usize,
    /// Battle Mode: skills hit (and heal) with Skill Power = (physical + magic attack) / 2; only Kim (and pieces typed
    /// "phys") are physical, every other element is elemental and meets magic resist. Off: the workshop's rule.
    pub skill_power: bool,
    /// lifesteal % per unit (Huyết tộc): that share of the damage it deals comes back as HP
    pub lifesteal: Vec<f64>,
    /// target choice per unit (0 nearest, 1 farthest, 2 least HP, 3 most HP, 4 random, 5 lowest HP %, 6 healers / casters
    /// first, 7 element advantage, 8 focus with the team), its element (0 Kim, 1 Mộc, 2 Thủy, 3 Hỏa, 4 Thổ, -1 none), the
    /// target it holds (kept until it falls or for 3 s, so a hero does not run back and forth) and when it was picked
    pub tgt_mode: Vec<u8>,
    pub el: Vec<i8>,
    pub mob: Vec<bool>,
    tgt: Vec<Option<usize>>,
    tgt_at: Vec<f64>,
    /// the theme's jumper: at the end of the opening march it appears behind the enemy's back line
    pub jump: Vec<bool>,
}

/// What the battle ended with (the team game uses it to settle a turn).
#[derive(Clone, Debug)]
pub struct Outcome {
    pub winner: String,
    pub secs: f64,
    pub survivors_a: usize,
    pub survivors_b: usize,
    pub kills: Vec<(String, Vec<f64>)>,
}

impl<'d> Arena<'d> {
    pub fn new(data: &'d Data, seed: u64) -> Arena<'d> {
        Arena {
            data,
            t: 0.0,
            units: vec![],
            events: vec![],
            pending: vec![],
            rng: Rng::new(seed),
            over: None,
            t_end: 0.0,
            limit: 0.0,
            cache: HashMap::new(),
            log_events: true,
            vis: vec![],
            vis_layers: vec![],
            flights: vec![],
            flight_ids: 0,
            vis_keys: HashMap::new(),
            march: vec![],
            march_until: 0.0,
            multi: false,
            march_end: 0.0,
            atk_reach: vec![],
            heal_x: vec![],
            share: vec![],
            revive: vec![],
            revived: vec![],
            ranged_taken: vec![],
            pierce: vec![],
            cd_x: vec![],
            queue: false,
            turbo: 1,
            skills_max: 3,
            skill_power: false,
            lifesteal: vec![],
            tgt_mode: vec![],
            el: vec![],
            mob: vec![],
            tgt: vec![],
            tgt_at: vec![],
            jump: vec![],
        }
    }

    /// A compiled skill (cached).
    /// A hero's normal attack look: a combo (its first level) that carries the normal hit to the foe.
    pub fn set_basic(&mut self, i: usize, id: &str) -> bool {
        match self.skill(id) {
            Some(k) if !k.tiers.is_empty() && !k.tiers[0].is_empty() => {
                self.units[i].basic = Some(k);
                true
            }
            _ => false,
        }
    }
    pub fn skill(&mut self, id: &str) -> Option<Rc<Skill>> {
        if let Some(k) = self.cache.get(id) {
            return Some(k.clone());
        }
        let k = Rc::new(skill::compile(self.data, id)?);
        self.cache.insert(id.into(), k.clone());
        Some(k)
    }

    /// Puts a team on the stage (team 'A' starts left, 'B' right). Call once per team, before the fight.
    pub fn add_team(&mut self, team: char, heroes: &[HeroSpec]) {
        let n = heroes.len().max(1);
        for (i, h) in heroes.iter().enumerate() {
            let races = stats::races(self.data);
            let race = if h.race.is_empty() || !races.contains(&h.race) {
                races[self.rng.int(0, races.len() as i64 - 1) as usize].clone()
            } else {
                h.race.clone()
            };
            let lv = if h.level > 0.0 {
                h.level.clamp(1.0, 100.0)
            } else {
                1.0
            };
            let pt = h.points.unwrap_or_else(|| {
                let w = [
                    self.rng.next() + 0.15,
                    self.rng.next() + 0.15,
                    self.rng.next() + 0.15,
                ];
                let s: f64 = w.iter().sum();
                let a = (lv * w[0] / s).round();
                let b = (lv * w[1] / s).round();
                Points {
                    str_: a,
                    int: b,
                    agi: (lv - a - b).max(0.0),
                }
            });
            let hs = stats::hero_stats(self.data, &race, lv, pt);
            let mut slots = Vec::new();
            for p in h.skills.iter().take(self.skills_max) {
                let Some(k) = self.skill(&p.id) else { continue };
                let (want, m) = match p.skill_level {
                    Some(sl) => {
                        let t = combat_sl_tier(sl);
                        (t, sl_mults(sl))
                    }
                    None => (
                        p.tier.unwrap_or_else(|| stats::tier_for_level(lv)),
                        (1.0, 1.0, 1.0, 1.0, 1.0),
                    ),
                };
                let Some(tier) = k.level_for(want) else {
                    continue;
                };
                let dmg = m.0
                    * if p.skill_level.is_some() {
                        combat::level_mult(want as f64) / combat::level_mult(tier as f64)
                    } else {
                        1.0
                    };
                slots.push(Slot {
                    mp: (k.mp[tier] * m.2).round(),
                    k: k.clone(),
                    tier,
                    ready: 0.0,
                    m_dmg: dmg,
                    m_cd: m.1,
                    m_em: m.3,
                    m_dm: m.4,
                    lvl: want.min(3),
                    bite: false,
                    cd: None,
                    active_until: 0.0,
                    last_cast: 0.0,
                });
            }
            let x = if team == 'A' {
                self.rng.int(110, 250)
            } else {
                self.rng.int(650, 790)
            } as f64;
            let y = (175.0 + (i as f64 + 0.5) * 230.0 / n as f64 + self.rng.int(-12, 12) as f64)
                .round();
            let id = format!("{}{}", team, i + 1);
            self.units.push(Unit {
                id: id.clone(),
                name: if h.name.is_empty() {
                    id
                } else {
                    h.name.clone()
                },
                team,
                slot: i,
                race,
                lv,
                pt,
                hs: hs.clone(),
                look: h.look.clone(),
                x,
                y,
                face: if team == 'A' {
                    0.0
                } else {
                    std::f64::consts::PI
                },
                hp: hs.hp,
                max: hs.hp.round(),
                base_max: hs.hp.round(),
                mp: hs.mp,
                mp_max: hs.mp.round(),
                skills: slots,
                state: State::Stand,
                st: 0.0,
                st0: -1e9,
                next: self.rng.int(200, 700) as f64,
                fx: Status::default(),
                stat: UnitStats::default(),
                last_by: None,
                kill_counted: false,
                summon: false,
                owner: None,
                ally_key: String::new(),
                tint: Value::Null,
                born: 0.0,
                next_cast: 0.0,
                basic: None,
                nfx_debuffs: vec![],
                lvl: 0,
                nfx_buffs: vec![],
                melee_r: 60.0,
                tag: h.tag.clone(),
            });
        }
    }

    pub fn alive_heroes(&self, team: char) -> usize {
        self.units
            .iter()
            .filter(|u| u.team == team && !u.summon && u.alive())
            .count()
    }
    /// HP share of a side's heroes (0 … number of heroes).
    pub fn hp_share(&self, team: char) -> f64 {
        self.units
            .iter()
            .filter(|u| u.team == team && !u.summon && u.alive())
            .map(|u| u.hp / u.max)
            .sum()
    }

    fn ev(&mut self, kind: &'static str, from: usize, to: usize, amt: f64, what: &str) {
        if self.log_events {
            self.events.push(Event {
                t: self.t,
                kind,
                from,
                to,
                amt,
                what: what.into(),
            });
        }
    }

    /// Runs the battle for `ms` milliseconds (in 50 ms steps).
    pub fn step(&mut self, ms: f64) {
        let end = self.t + ms;
        while self.t < end - 1e-9 {
            let dt = (end - self.t).min(50.0);
            self.tick(dt);
        }
    }
    /// Runs until the fight is decided or `max_ms` passes; returns the outcome.
    pub fn run(&mut self, max_ms: f64) -> Outcome {
        if self.limit == 0.0 {
            self.limit = max_ms;
        }
        while self.over.is_none() && self.t < max_ms + 1.0 {
            self.tick(50.0);
        }
        self.outcome()
    }

    pub fn outcome(&self) -> Outcome {
        Outcome {
            winner: self.over.clone().unwrap_or_else(|| "none".into()),
            secs: (if self.over.is_some() {
                self.t_end
            } else {
                self.t
            }) / 1000.0,
            survivors_a: self.alive_heroes('A'),
            survivors_b: self.alive_heroes('B'),
            kills: self
                .units
                .iter()
                .filter(|u| !u.summon && !u.stat.kill_lv.is_empty())
                .map(|u| {
                    (
                        if u.tag.is_empty() {
                            u.id.clone()
                        } else {
                            u.tag.clone()
                        },
                        u.stat.kill_lv.clone(),
                    )
                })
                .collect(),
        }
    }

    fn nearest_foe(&self, i: usize) -> Option<usize> {
        let u = &self.units[i];
        self.units
            .iter()
            .enumerate()
            .filter(|(_, q)| q.team != u.team && q.alive())
            .min_by(|a, b| {
                gdist((u.x, u.y), (a.1.x, a.1.y))
                    .partial_cmp(&gdist((u.x, u.y), (b.1.x, b.1.y)))
                    .unwrap()
            })
            .map(|x| x.0)
    }
    /// The foe this unit goes for, by its target choice. Nearest (the default, and every mob) is worked out each tick as
    /// before; the others hold their pick until it falls or 3 s pass. Random uses the fight's seeded RNG.
    fn foe_for(&mut self, i: usize) -> Option<usize> {
        let mode = self.tgt_mode.get(i).copied().unwrap_or(0);
        if mode == 0 {
            return self.nearest_foe(i);
        }
        let now = self.t;
        if self.tgt.len() < self.units.len() {
            self.tgt.resize(self.units.len(), None);
            self.tgt_at.resize(self.units.len(), 0.0);
        }
        if let Some(j) = self.tgt[i] {
            if self.units[j].alive() && now - self.tgt_at[i] < 3000.0 {
                return Some(j);
            }
        }
        let team = self.units[i].team;
        let fs: Vec<usize> = self.foes(team);
        if fs.is_empty() {
            return None;
        }
        // heroes first: a beast or summon is only a target when no hero is left
        let main: Vec<usize> = {
            let h: Vec<usize> = fs
                .iter()
                .copied()
                .filter(|&j| !self.units[j].summon)
                .collect();
            if h.is_empty() {
                fs.clone()
            } else {
                h
            }
        };
        let near = |me: &Self, v: &[usize]| {
            v.iter()
                .copied()
                .min_by(|&a, &b| me.dist(i, a).partial_cmp(&me.dist(i, b)).unwrap())
        };
        let by = |me: &Self, v: &[usize], key: &dyn Fn(&Self, usize) -> f64| {
            v.iter().copied().min_by(|&a, &b| {
                key(me, a)
                    .partial_cmp(&key(me, b))
                    .unwrap()
                    .then(me.dist(i, a).partial_cmp(&me.dist(i, b)).unwrap())
            })
        };
        let pick = match mode {
            1 => by(self, &main, &|me, j| -me.dist(i, j)),
            2 => by(self, &main, &|me, j| me.units[j].hp),
            3 => by(self, &main, &|me, j| -me.units[j].hp),
            4 => {
                let k = self.rng.int(0, main.len() as i64 - 1) as usize;
                Some(main[k])
            }
            5 => by(self, &main, &|me, j| {
                me.units[j].hp / me.units[j].max.max(1.0)
            }),
            6 => {
                let heal: Vec<usize> = main
                    .iter()
                    .copied()
                    .filter(|&j| self.units[j].skills.iter().any(|s| s.k.heals(s.tier)))
                    .collect();
                let cast: Vec<usize> = main
                    .iter()
                    .copied()
                    .filter(|&j| self.atk_reach.get(j).copied().unwrap_or(0.0) > 150.0)
                    .collect();
                if !heal.is_empty() {
                    near(self, &heal)
                } else if !cast.is_empty() {
                    near(self, &cast)
                } else {
                    near(self, &main)
                }
            }
            7 => {
                let me = self.el.get(i).copied().unwrap_or(-1); // Kim > Mộc > Thổ > Thủy > Hỏa > Kim (ngũ hành tương khắc)
                let beats = |a: i8, b: i8| {
                    a >= 0 && b >= 0 && matches!((a, b), (0, 1) | (1, 4) | (4, 2) | (2, 3) | (3, 0))
                };
                let good: Vec<usize> = main
                    .iter()
                    .copied()
                    .filter(|&j| beats(me, self.el.get(j).copied().unwrap_or(-1)))
                    .collect();
                let bad: Vec<usize> = main
                    .iter()
                    .copied()
                    .filter(|&j| !beats(self.el.get(j).copied().unwrap_or(-1), me))
                    .collect();
                if !good.is_empty() {
                    near(self, &good)
                } else if !bad.is_empty() {
                    near(self, &bad)
                } else {
                    near(self, &main)
                }
            }
            8 => {
                // the foe most of the team is on (ties: the one with the lowest HP %), else the nearest
                let mut cnt: Vec<(usize, usize)> = vec![];
                for m in self.mates(team) {
                    if m == i {
                        continue;
                    }
                    if let Some(Some(t)) = self.tgt.get(m) {
                        if self.units[*t].alive() && self.units[*t].team != team {
                            match cnt.iter_mut().find(|c| c.0 == *t) {
                                Some(c) => c.1 += 1,
                                None => cnt.push((*t, 1)),
                            }
                        }
                    }
                }
                cnt.sort_by(|a, b| {
                    b.1.cmp(&a.1).then(
                        (self.units[a.0].hp / self.units[a.0].max)
                            .partial_cmp(&(self.units[b.0].hp / self.units[b.0].max))
                            .unwrap(),
                    )
                });
                cnt.first().map(|c| c.0).or_else(|| {
                    by(self, &main, &|me, j| {
                        me.units[j].hp / me.units[j].max.max(1.0)
                    })
                })
            }
            9 | 10 => {
                // boss / mobs first, or the other team's heroes first (else the nearest)
                let want_mob = mode == 9;
                let v: Vec<usize> = main
                    .iter()
                    .copied()
                    .filter(|&j| self.mob.get(j).copied().unwrap_or(false) == want_mob)
                    .collect();
                if v.is_empty() {
                    near(self, &main)
                } else {
                    near(self, &v)
                }
            }
            _ => near(self, &main),
        };
        self.tgt[i] = pick;
        self.tgt_at[i] = now;
        pick
    }
    /// Theme jump: each jumper appears just behind the foe that stands deepest on the enemy's side (its back line),
    /// facing back toward the fight.
    pub fn set_tactics(&mut self, tgt_mode: Vec<u8>, el: Vec<i8>, jump: Vec<bool>, mob: Vec<bool>) {
        let n = self.units.len();
        self.tgt_mode = tgt_mode;
        self.el = el;
        self.mob = mob;
        self.jump = jump;
        self.tgt = vec![None; n];
        self.tgt_at = vec![0.0; n];
    }
    fn do_jumps(&mut self) {
        let fw = 1800.0;
        for i in 0..self.units.len() {
            if !self.jump.get(i).copied().unwrap_or(false) || !self.units[i].alive() {
                continue;
            }
            let team = self.units[i].team;
            let fs: Vec<usize> = self
                .foes(team)
                .into_iter()
                .filter(|&j| !self.units[j].summon)
                .collect();
            if fs.is_empty() {
                continue;
            }
            let mx = fs.iter().map(|&j| self.units[j].x).sum::<f64>() / fs.len() as f64;
            let right = mx > self.units[i].x; // the enemy stands to the right
            let back = *fs
                .iter()
                .max_by(|&&a, &&b| {
                    let (xa, xb) = (self.units[a].x, self.units[b].x);
                    (if right { xa } else { -xa })
                        .partial_cmp(&(if right { xb } else { -xb }))
                        .unwrap()
                })
                .unwrap();
            let (bx, by) = (self.units[back].x, self.units[back].y);
            let jy = self.rng.int(-30, 30) as f64;
            let x = (bx + if right { 110.0 } else { -110.0 }).clamp(40.0, fw - 40.0);
            let y = (by + jy).clamp(60.0, 960.0);
            let (fx, fy) = (self.units[i].x, self.units[i].y);
            {
                let u = &mut self.units[i];
                u.x = x;
                u.y = y;
                u.face = if right { std::f64::consts::PI } else { 0.0 };
                u.state = State::Stand;
                u.st = self.t;
            }
            self.ev("jump", i, back, gdist((fx, fy), (x, y)), "");
        }
    }
    fn hurt_mate(&self, i: usize) -> Option<usize> {
        let u = &self.units[i];
        self.units
            .iter()
            .enumerate()
            .filter(|(_, q)| q.team == u.team && q.alive() && q.hp < q.max * 0.9)
            .min_by(|a, b| (a.1.hp / a.1.max).partial_cmp(&(b.1.hp / b.1.max)).unwrap())
            .map(|x| x.0)
    }
    fn dist(&self, a: usize, b: usize) -> f64 {
        gdist(
            (self.units[a].x, self.units[a].y),
            (self.units[b].x, self.units[b].y),
        )
    }
    fn foes(&self, team: char) -> Vec<usize> {
        (0..self.units.len())
            .filter(|&j| self.units[j].team != team && self.units[j].alive())
            .collect()
    }
    fn mates(&self, team: char) -> Vec<usize> {
        (0..self.units.len())
            .filter(|&j| self.units[j].team == team && self.units[j].alive())
            .collect()
    }

    /// How close the unit must be for a skill: melee 80 px; ranged = the hero's cast range, or the skill's own range
    /// scaled by the hero's range against its race's; a beast uses its own reach rules.
    fn reach_for(&self, i: usize, s: &Slot) -> f64 {
        let u = &self.units[i];
        if u.summon {
            if s.bite {
                return if s.k.melee {
                    u.melee_r
                } else if s.k.range > 0.0 {
                    s.k.range
                } else {
                    BITE_RANGE
                };
            }
            return if !s.k.melee && s.k.range > 0.0 {
                s.k.range
            } else {
                u.hs.range
            };
        }
        if s.k.melee {
            return MELEE_REACH;
        }
        if s.k.range > 0.0 {
            s.k.range * u.hs.range / stats::race_range(self.data, &u.race, u.lv)
        } else {
            u.hs.range
        }
    }
    fn cd_rate(&self, i: usize) -> f64 {
        let u = &self.units[i];
        if u.summon {
            return 1.0;
        }
        (u.aspd(self.t) / stats::race_aspd(self.data, &u.race, u.lv)).max(0.5)
    }
    fn wanted(&self, i: usize) -> Option<usize> {
        let u = &self.units[i];
        if u.summon && self.t < u.next_cast {
            return None;
        }
        self.order(u).into_iter().find(|&j| {
            let s = &u.skills[j];
            !s.k.support() && self.t >= s.ready && u.mp >= s.mp
        })
    }
    /// The order a unit tries its skill slots in (see [`Arena::queue`]).
    fn order(&self, u: &Unit) -> Vec<usize> {
        let mut o: Vec<usize> = (0..u.skills.len()).collect();
        if self.queue && !u.summon {
            // stable: skills not cast yet keep their slot order
            o.sort_by(|&a, &b| {
                let (a, b) = (&u.skills[a], &u.skills[b]);
                b.lvl.cmp(&a.lvl).then(a.last_cast.total_cmp(&b.last_cast))
            });
        }
        o
    }
    fn pick(&self, i: usize, foe: usize) -> Option<(usize, usize)> {
        let u = &self.units[i];
        let w = self.wanted(i);
        for j in self.order(u) {
            let s = &u.skills[j];
            if self.t < s.ready || u.mp < s.mp {
                continue;
            }
            if u.summon && self.t < u.next_cast {
                return None;
            }
            if !s.k.support() {
                if self.dist(i, foe) <= self.reach_for(i, s) {
                    return Some((j, foe));
                }
                if Some(j) == w {
                    return None;
                }
                continue;
            }
            if self.dist(i, foe) <= u.hs.range + 150.0 {
                let m = self.hurt_mate(i);
                let heals = s.k.heals(s.tier);
                if if heals {
                    m.is_some()
                } else {
                    self.t >= s.active_until
                } {
                    return Some((j, m.unwrap_or(i)));
                }
            }
        }
        None
    }

    fn tick(&mut self, dt: f64) {
        self.t += dt;
        let now = self.t;
        let dts = dt / 1000.0;
        // impacts that are due
        let mut due: Vec<Pending> = Vec::new();
        let mut i = 0;
        while i < self.pending.len() {
            if self.pending[i].at <= now {
                due.push(self.pending.swap_remove(i));
            } else {
                i += 1;
            }
        }
        due.sort_by(|a, b| a.at.partial_cmp(&b.at).unwrap());
        for p in due {
            self.run_job(p);
        }
        let n = self.units.len();
        if now <= self.march_until && self.march_end == 0.0 {
            // the opening march: run to the spot, nothing else; skill cooldowns start when the march ends
            let mut all = true;
            for i in 0..n {
                if !self.units[i].alive() {
                    continue;
                }
                // standing (arrived, or no march at all, like a boss): look at the nearest enemy, not a fixed side
                let look = |me: &Self| {
                    me.nearest_foe(i).map(|j| {
                        ((me.units[j].y - me.units[i].y) * 2.0).atan2(me.units[j].x - me.units[i].x)
                    })
                };
                let Some(Some(p)) = self.march.get(i).cloned() else {
                    if let Some(f) = look(self) {
                        self.units[i].face = f;
                    }
                    continue;
                };
                let (dx, dy) = (p.0 - self.units[i].x, (p.1 - self.units[i].y) * 2.0);
                let l = dx.hypot(dy);
                if l < 3.0 {
                    if self.units[i].state != State::Stand {
                        self.units[i].state = State::Stand;
                        self.units[i].st = now;
                    }
                    if let Some(f) = look(self) {
                        self.units[i].face = f;
                    }
                    continue;
                }
                all = false;
                self.units[i].face = dy.atan2(dx);
                let spd = (self.units[i].hs.mv * 1.9).max(120.0);
                self.move_to(i, p, spd, dts);
                if self.units[i].state != State::Run {
                    self.units[i].state = State::Run;
                    self.units[i].st = now;
                }
            }
            if all || now + dt > self.march_until {
                self.march_end = now;
                self.do_jumps();
                for u in self.units.iter_mut() {
                    u.next = u.next.max(now);
                    for k in u.skills.iter_mut() {
                        k.ready += now;
                    }
                }
            }
            return;
        }
        for i in 0..n {
            if !self.units[i].alive() {
                continue;
            }
            self.statuses(i, dt);
            if !self.units[i].alive() || self.units[i].stunned(now) {
                continue;
            }
            if self.over.is_some() {
                self.units[i].state = State::Stand;
                continue;
            }
            let Some(foe) = self.foe_for(i) else { continue };
            if self.tgt.len() > i && self.tgt_mode.get(i).copied().unwrap_or(0) == 0 {
                self.tgt[i] = Some(foe);
            } // so 'focus with the team' sees what everyone is on
            if self.units[i].state == State::Atk && now - self.units[i].st0 < 380.0 {
                continue;
            }
            {
                let (ux, uy, fx_, fy) = (
                    self.units[i].x,
                    self.units[i].y,
                    self.units[foe].x,
                    self.units[foe].y,
                );
                self.units[i].face = ((fy - uy) * 2.0).atan2(fx_ - ux);
            }
            let ready = now >= self.units[i].next;
            if ready {
                if let Some((j, tgt)) = self.pick(i, foe) {
                    self.cast(i, j, tgt);
                    continue;
                }
            }
            let w = self.wanted(i);
            let atk_reach = match self.atk_reach.get(i) {
                Some(&r) if r > 0.0 => r,
                _ => self.units[i].hs.range.min(ATTACK_REACH_MAX),
            };
            let reach = match w {
                Some(j) => {
                    let s = self.units[i].skills[j].clone();
                    self.reach_for(i, &s)
                }
                None => atk_reach,
            };
            let d = self.dist(i, foe);
            if d > reach {
                let k = (reach * 0.85 / d.max(1.0)).min(0.9);
                let (fx_, fy) = (self.units[foe].x, self.units[foe].y);
                let (ux, uy) = (self.units[i].x, self.units[i].y);
                let to = (fx_ + (ux - fx_) * k, fy + (uy - fy) * k);
                let spd = self.units[i].hs.mv * self.units[i].slow_mult(now);
                self.move_to(i, to, spd, dts);
                if self.units[i].state != State::Run {
                    self.units[i].state = State::Run;
                    self.units[i].st = now;
                }
                continue;
            }
            if self.units[i].state != State::Stand {
                self.units[i].state = State::Stand;
                self.units[i].st = now;
            }
            if ready && d <= atk_reach {
                self.attack(i, foe);
            }
        }
        self.turn_flights();
        // kills (a beast's kill counts for its summoner; killing a beast is not a kill)
        for i in 0..n {
            if !self.units[i].alive() && !self.units[i].kill_counted {
                self.units[i].kill_counted = true;
                if self.units[i].summon {
                    continue;
                }
                if let Some(k) = self.units[i].last_by {
                    let k = self.units[k].owner.unwrap_or(k);
                    if self.units[k].team != self.units[i].team {
                        let lv = self.units[i].lv;
                        self.units[k].stat.kills += 1;
                        self.units[k].stat.kill_lv.push(lv);
                        self.ev("kill", k, i, lv, "");
                    }
                }
            }
        }
        if self.multi {
            self.end_multi(now);
            return;
        }
        // boss free-for-all: the other hero teams are 'C', 'D', 'E'; heroes of any team count against the boss ('B')
        let ffa = self.units.iter().any(|u| u.team == 'C');
        let heroes = |a: &Self, f: &dyn Fn(&Self, char) -> f64| -> f64 {
            if ffa {
                ['A', 'C', 'D', 'E']
                    .iter()
                    .map(|t| f(a, *t))
                    .fold(0.0, f64::max)
            } else {
                f(a, 'A')
            }
        };
        if self.over.is_none() && self.limit > 0.0 && now >= self.limit {
            let (a, b) = (heroes(self, &|a, t| a.hp_share(t)), self.hp_share('B'));
            self.over = Some(
                if (a - b).abs() < 0.01 {
                    "draw"
                } else if a > b {
                    "A"
                } else {
                    "B"
                }
                .into(),
            );
            self.t_end = now;
        }
        if self.over.is_none() {
            let (a, b) = (
                heroes(self, &|a, t| a.alive_heroes(t) as f64) > 0.0,
                self.alive_heroes('B') > 0,
            );
            if !a || !b {
                self.over = Some(
                    if a {
                        "A"
                    } else if b {
                        "B"
                    } else {
                        "draw"
                    }
                    .into(),
                );
                self.t_end = now;
            }
        }
    }

    /// The end of a free-for-all: one team left (or none, a draw); at the time limit the team with the most HP share.
    fn end_multi(&mut self, now: f64) {
        if self.over.is_some() {
            return;
        }
        let mut teams: Vec<char> = vec![];
        for u in self.units.iter().filter(|u| !u.summon) {
            if !teams.contains(&u.team) {
                teams.push(u.team);
            }
        }
        if self.limit > 0.0 && now >= self.limit {
            // HP left as a share of the team's heroes (a small team is not behind for being small)
            let mut sh: Vec<(char, f64)> = teams
                .iter()
                .map(|t| {
                    let n = self
                        .units
                        .iter()
                        .filter(|u| u.team == *t && !u.summon)
                        .count()
                        .max(1);
                    (*t, self.hp_share(*t) / n as f64)
                })
                .collect();
            sh.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
            self.over = Some(match sh.as_slice() {
                [] => "draw".into(),
                [w] => w.0.to_string(),
                [w, r, ..] if (w.1 - r.1).abs() >= 0.002 => w.0.to_string(),
                _ => "draw".into(),
            });
            self.t_end = now;
            return;
        }
        let alive: Vec<char> = teams
            .into_iter()
            .filter(|t| self.alive_heroes(*t) > 0)
            .collect();
        if alive.len() <= 1 {
            self.over = Some(
                alive
                    .first()
                    .map(|t| t.to_string())
                    .unwrap_or_else(|| "draw".into()),
            );
            self.t_end = now;
        }
    }

    fn move_to(&mut self, i: usize, p: (f64, f64), spd: f64, dts: f64) {
        let u = &self.units[i];
        let (dx, dy) = (p.0 - u.x, (p.1 - u.y) * 2.0);
        let l = dx.hypot(dy);
        if l < 2.0 {
            return;
        }
        let mut s = spd;
        if let Some((cx, cy, str_, until)) = u.fx.pull {
            if self.t < until {
                let (px, py) = (cx - u.x, (cy - u.y) * 2.0);
                let pl = px.hypot(py);
                if pl > 1.0 {
                    let cos = (dx * px + dy * py) / (l * pl);
                    s *= (1.0 + (str_ / 100.0).min(0.9) * cos).max(0.1);
                }
            }
        }
        let stp = l.min(s * dts);
        let u = &mut self.units[i];
        u.x += dx / l * stp;
        u.y += dy / l * stp / 2.0;
    }

    /// Poison ticks, regeneration, regen buffs, pull drift, expired buffs.
    fn statuses(&mut self, i: usize, dt: f64) {
        let now = self.t;
        let dts = dt / 1000.0;
        let mut ticks = vec![];
        {
            let u = &mut self.units[i];
            // all poisons together deal at most the cap (% of max HP per second)
            let rate: f64 = u.fx.poison.iter().map(|p| p.per * 1000.0 / p.int).sum();
            let k = (u.max * debuff::cap("poison") / 100.0 / rate.max(1e-9)).min(1.0);
            for p in u.fx.poison.iter_mut() {
                while p.left > 0 && now >= p.next {
                    p.left -= 1;
                    p.next += p.int;
                    ticks.push((p.per * k, p.by));
                }
            }
            u.fx.poison.retain(|p| p.left > 0);
        }
        for (per, by) in ticks {
            if !self.units[i].alive() {
                break;
            }
            let d = combat::resisted(per, self.units[i].res("poison", now));
            if let Some(b) = by {
                self.units[i].last_by = Some(b);
                self.units[b].stat.dmg += d;
            }
            self.damage(i, d, by, "poison");
        }
        if !self.units[i].alive() {
            return;
        }
        let u = &mut self.units[i];
        let fz = u.frost_left(now);
        let he = u.heal_eff(now);
        u.hp = (u.hp + u.hs.hpr * dts * he / 100.0).min(u.max);
        u.mp = (u.mp + u.hs.mpr * dts * fz).min(u.mp_max);
        if now >= u.fx.regen_at {
            u.fx.regen_at = now + 500.0;
            let r = u.buff_sum("regen", now, "");
            if r != 0.0 {
                let amt = u.max * r / 100.0 * 0.5;
                if amt > 0.0 {
                    u.hp = (u.hp + amt * he / 100.0).min(u.max);
                } else {
                    u.hp += amt;
                    if u.hp <= 0.0 {
                        u.die(now);
                        return;
                    }
                }
            }
        }
        if let Some((cx, cy, s, until)) = u.fx.pull {
            if now < until && !u.stunned(now) {
                let (dx, dy) = (cx - u.x, (cy - u.y) * 2.0);
                let l = dx.hypot(dy);
                if l > 4.0 {
                    let stp = (s * 0.5 * dts).min(l);
                    u.x += dx / l * stp;
                    u.y += dy / l * stp / 2.0;
                }
            } else if now >= until {
                u.fx.pull = None;
            }
        }
        let before = u.fx.buffs.len();
        u.fx.buffs.retain(|b| now < b.until);
        if u.fx.buffs.len() != before {
            u.sync_max(now);
        }
    }

    /// Takes HP (after a mana shield), reflects damage back, and kills at 0.
    fn damage(&mut self, q: usize, d: f64, by: Option<usize>, what: &str) -> f64 {
        let now = self.t;
        let m = self.units[q].buff_sum("mshield", now, "").clamp(0.0, 100.0);
        let mut d = d;
        if let Some(b) = by {
            let rt = self.ranged_taken.get(q).copied().unwrap_or(1.0);
            if rt != 1.0
                && gdist(
                    (self.units[b].x, self.units[b].y),
                    (self.units[q].x, self.units[q].y),
                ) > 200.0
            {
                d *= rt;
            }
        }
        if m > 0.0 && self.units[q].mp > 0.0 {
            let take = self.units[q].mp.min(d * m / 100.0);
            self.units[q].mp -= take;
            d -= take;
        }
        let d = d.round();
        let g = self.share.get(q).copied().unwrap_or(-1);
        let group: Vec<usize> = if g >= 0 {
            (0..self.units.len())
                .filter(|&m| {
                    self.share.get(m).copied() == Some(g)
                        && self.units[m].alive()
                        && !self.units[m].summon
                })
                .collect()
        } else {
            vec![]
        };
        if group.len() > 1 {
            let part = d / group.len() as f64;
            for &m in &group {
                self.units[m].hp -= part;
                self.units[m].stat.taken += part;
                if let Some(b) = by {
                    self.units[m].last_by = Some(b);
                }
            }
        } else {
            self.units[q].hp -= d;
            self.units[q].stat.taken += d;
            if let Some(b) = by {
                self.units[q].last_by = Some(b);
            }
        }
        self.ev("dmg", by.unwrap_or(q), q, d, what);
        if let Some(b) = by {
            let ls = self.lifesteal.get(b).copied().unwrap_or(0.0);
            if ls > 0.0
                && b != q
                && d > 0.0
                && self.units[b].alive()
                && self.units[b].team != self.units[q].team
            {
                let now = self.t;
                let u = &mut self.units[b];
                let back = d * ls / 100.0 * u.heal_eff(now) / 100.0;
                let h0 = u.hp;
                u.hp = (u.hp + back).min(u.max);
                let got = u.hp - h0;
                if got > 0.0 {
                    u.stat.healed += got;
                    self.ev("leech", b, b, got, "");
                }
            }
        }
        if group.len() > 1 {
            for &m in &group {
                if self.units[m].hp <= 0.0 && self.units[m].alive() {
                    self.fall(m);
                }
            }
        } else if self.units[q].hp <= 0.0 {
            self.fall(q);
        }
        // damage return
        if let Some(a) = by {
            let r = self.units[q].buff_sum("reflect", now, "");
            if r > 0.0 && a != q && self.units[a].alive() {
                let back = (d * r / 100.0).round().max(1.0);
                self.units[a].hp -= back;
                self.units[a].last_by = Some(q);
                self.ev("reflect", q, a, back, "");
                if self.units[a].hp <= 0.0 {
                    self.units[a].die(now);
                }
            }
        }
        d
    }

    /// HP hit 0: a unit with a revive trait rolls once (its first fall) to stand up again at half HP.
    fn fall(&mut self, q: usize) {
        let now = self.t;
        let r = self.revive.get(q).copied().unwrap_or(0.0);
        if r > 0.0 && !self.revived.get(q).copied().unwrap_or(true) {
            self.revived[q] = true;
            if self.rng.roll(r) {
                let half = self.units[q].max * 0.5;
                self.units[q].hp = half;
                self.units[q].fx = Default::default();
                self.units[q].sync_max(now);
                self.ev("revive", q, q, half, "");
                return;
            }
        }
        self.units[q].die(now);
    }

    fn heal(&mut self, f: usize, amt: f64, by: usize) -> f64 {
        let now = self.t;
        let amt = amt * self.heal_x.get(by).copied().unwrap_or(1.0);
        let u = &mut self.units[f];
        if !u.alive() {
            return 0.0;
        }
        let b = u.hp;
        u.hp = (u.hp + amt * u.heal_eff(now) / 100.0).min(u.max);
        let got = u.hp - b;
        u.stat.healed += got;
        self.units[by].stat.heal += got;
        self.ev("heal", by, f, got, "");
        got
    }

    /// Puts a list of buffs or debuffs on a unit (the page's `applyList`): chance rolls (one per group), statuses, stat changes.
    /// With a level (`lvl`, 0-3) the debuffs follow [`crate::debuff`]; without one they are as written, times `em` and `dm`.
    pub fn apply_list(
        &mut self,
        q: usize,
        list: &[Fx],
        key: &str,
        foe: bool,
        raw: f64,
        em: f64,
        dm: f64,
        lvl: Option<usize>,
        by: Option<usize>,
        at: (f64, f64),
    ) {
        let now = self.t;
        let mut rolls: HashMap<String, bool> = HashMap::new();
        for (i, b0) in list.iter().enumerate() {
            let mut b = b0.clone();
            if em != 1.0 && b.stat != "flinch" && b.stat != "paralyze" && b.stat != "root" {
                b.val *= em;
            }
            b.secs *= dm;
            if b.val == 0.0
                && lvl.is_none()
                && !matches!(
                    b.stat.as_str(),
                    "flinch" | "paralyze" | "root" | "frost" | "poison" | "pull"
                )
            {
                continue;
            }
            let ok = if b.group.is_empty() {
                self.rng.roll(b.chance)
            } else {
                if let Some(&r) = rolls.get(&b.group) {
                    r
                } else {
                    let r = self.rng.roll(b.chance);
                    rolls.insert(b.group.clone(), r);
                    r
                }
            };
            if !ok || !self.units[q].alive() {
                continue;
            }
            if let Some(lv) = lvl {
                if debuff::kind(&b0.stat, &b0.typ).is_some() {
                    b = debuff::at(b0, lv);
                }
            }
            // same type and level = the same debuff, whoever gives it
            let own = |stat: &str, typ: &str| lvl.map(|lv| format!("T{lv}|{stat}|{typ}"));
            let kind = if foe { "debuff" } else { "buff" };
            match b.stat.as_str() {
                "poison" => {
                    if raw <= 0.0 || b.val <= 0.0 {
                        continue;
                    }
                    let tk = b.secs.round().max(1.0) as u32;
                    let iv = combat::tick_interval(tk as f64, b.secs);
                    let k = own("poison", "").unwrap_or_else(|| format!("{key}|poison"));
                    let per = raw * b.val / tk as f64 / 100.0;
                    self.units[q].poison_hit(k, per, tk, iv, now, by);
                }
                "pull" => {
                    self.units[q].fx.pull = Some((
                        at.0,
                        at.1,
                        b.val.clamp(1.0, 400.0),
                        now + b.secs.max(0.1) * 1000.0,
                    ));
                }
                "flinch" | "paralyze" => {
                    if !self.units[q].stun_hit(b.secs.max(0.1), &b.stat, now) {
                        continue;
                    }
                }
                _ => {
                    let mut until = now + b.secs.max(0.1) * 1000.0;
                    let val = match b.stat.as_str() {
                        "root" => {
                            let Some(t) = self.units[q].root_hit(b.secs.max(0.1), now) else {
                                continue;
                            };
                            // a shorter root never cuts a longer one: they are separate entries
                            until = t;
                            -1.0
                        }
                        "frost" => -b.val.clamp(0.0, 100.0),
                        _ => b.val,
                    };
                    let k = own(&b.stat, &b.typ).unwrap_or_else(|| format!("{key}#{i}"));
                    let u = &mut self.units[q];
                    u.fx.buffs.retain(|x| x.key != k && now < x.until);
                    u.fx.buffs.push(Buff {
                        key: k,
                        stat: b.stat.clone(),
                        typ: b.typ.clone(),
                        val,
                        until,
                        leveled: lvl.is_some() && b.stat != "root",
                    });
                    u.sync_max(now);
                }
            }
            if let Some(by) = by {
                if foe {
                    self.units[by].stat.debuffs += 1;
                } else {
                    self.units[by].stat.buffs += 1;
                }
            }
            self.ev(kind, by.unwrap_or(q), q, b.val, &b.stat);
        }
    }

    /// Casts skill slot `j` of unit `i` at `tgt`.
    fn cast(&mut self, i: usize, j: usize, tgt: usize) {
        let now = self.t;
        let s = self.units[i].skills[j].clone();
        {
            let u = &mut self.units[i];
            u.state = State::Atk;
            u.st0 = now;
            u.stat.casts += 1;
            u.stat.used[j.min(7)] += 1;
            u.mp -= s.mp;
            u.stat.mp_used += s.mp;
        }
        let c = Rc::new(Cast {
            by: i,
            k: s.k.clone(),
            tier: s.tier,
            power: s.k.power * s.m_dmg,
            lvm: combat::level_mult(s.tier as f64),
            em: s.m_em,
            dm: s.m_dm,
            lvl: s.lvl,
            main: Some(tgt),
            key: format!("{}@{}", s.k.id, self.units[i].id),
            basic: false,
            nfx: vec![],
            origin: (self.units[i].x, self.units[i].y),
            hit: std::cell::Cell::new(-1.0),
            repeat: false,
        });
        // skill buffs on cast: the caster ("self") and its team ("team")
        let self_b: Vec<Fx> =
            s.k.buffs
                .iter()
                .filter(|b| b.who == "self")
                .cloned()
                .collect();
        let team_b: Vec<Fx> =
            s.k.buffs
                .iter()
                .filter(|b| b.who == "team")
                .cloned()
                .collect();
        if !self_b.is_empty() {
            self.apply_list(
                i,
                &self_b,
                &c.key,
                false,
                0.0,
                s.m_em,
                s.m_dm,
                None,
                Some(i),
                (0.0, 0.0),
            );
        }
        if !team_b.is_empty() {
            for m in self.mates(self.units[i].team) {
                self.apply_list(
                    m,
                    &team_b,
                    &c.key,
                    false,
                    0.0,
                    s.m_em,
                    s.m_dm,
                    None,
                    Some(i),
                    (0.0, 0.0),
                );
            }
        }
        self.schedule(&c, &s.k.tiers[s.tier].clone(), now + CAST_DELAY);
        if self.turbo > 1 && !self.units[i].summon {
            let again = Rc::new(Cast {
                repeat: true,
                ..(*c).clone()
            });
            for r in 1..self.turbo {
                self.pending.push(Pending {
                    flight: 0,
                    at: now + CAST_DELAY + r as f64 * TURBO_GAP,
                    cast: again.clone(),
                    job: Job::Repeat,
                });
            }
        }
        let rate = self.cd_rate(i);
        let cd = s.cd.unwrap_or_else(|| {
            let min = if self.units[i].summon {
                UNIT_MIN_CD
            } else {
                0.0
            };
            (s.k.cd[s.tier] * s.m_cd).max(min)
        });
        let lasting = s.k.tiers[s.tier]
            .iter()
            .map(|l| {
                l.friend
                    .as_ref()
                    .map(|f| f.buffs.iter().map(|b| b.secs).fold(0.0, f64::max))
                    .unwrap_or(0.0)
            })
            .fold(3.0, f64::max);
        let aspd = self.units[i].aspd(now);
        let cdx = self.cd_x.get(i).copied().unwrap_or(1.0);
        {
            let u = &mut self.units[i];
            u.skills[j].ready = now + cd * cdx * 1000.0 / rate;
            u.skills[j].active_until = now + lasting * 1000.0;
            u.skills[j].last_cast = now;
            if u.summon {
                u.next_cast = now + cast_gap(u);
            }
            u.next = now + 1000.0 / aspd;
        }
        self.ev("cast", i, tgt, s.tier as f64, &s.k.id);
    }

    /// A normal attack: physical, one hit; a beast with a basic combo casts that instead.
    fn attack(&mut self, i: usize, foe: usize) {
        let now = self.t;
        let aspd = self.units[i].aspd(now);
        {
            let u = &mut self.units[i];
            u.state = State::Atk;
            u.st0 = now;
            u.stat.attacks += 1;
            u.next = now + 1000.0 / aspd;
        }
        if self.units[i].summon {
            if let Some(b) = self.units[i].basic.clone() {
                let nb = self.units[i].nfx_buffs.clone();
                if !nb.is_empty() {
                    let k = format!("nfxb|{}", self.units[i].id);
                    self.apply_list(i, &nb, &k, false, 0.0, 1.0, 1.0, None, Some(i), (0.0, 0.0));
                }
                let c = Rc::new(Cast {
                    by: i,
                    k: b.clone(),
                    tier: 0,
                    power: 100.0,
                    lvm: 1.0,
                    em: 1.0,
                    dm: 1.0,
                    lvl: self.units[i].lvl,
                    main: Some(foe),
                    key: format!("{}@{}", b.id, self.units[i].id),
                    basic: true,
                    nfx: self.units[i].nfx_debuffs.clone(),
                    origin: (self.units[i].x, self.units[i].y),
                    hit: std::cell::Cell::new(-1.0),
                    repeat: false,
                });
                let ls = b.tiers[0].clone();
                self.schedule(&c, &ls, now + 60.0);
                self.ev("attack", i, foe, 0.0, &b.id);
                return;
            }
        }
        let (c, cd) = self.units[i].crit(now);
        let cm = if self.rng.roll(c) { cd / 100.0 } else { 0.0 };
        let raw = self.units[i].hs.patk
            * (0.9 + self.rng.next() * 0.2)
            * if cm > 0.0 { cm } else { 1.0 }
            * (1.0 + self.units[i].buff_sum("dmg", now, "") / 100.0).max(0.0);
        let pr = self.pierce.get(i).copied().unwrap_or(0.0);
        let d = combat::resisted(
            raw,
            if pr > 0.0 && self.rng.roll(pr) {
                0.0
            } else {
                self.units[foe].res("phys", now)
            },
        );
        if cm > 0.0 {
            self.units[i].stat.crits += 1;
        }
        if let Some(b) = self.units[i].basic.clone() {
            if !self.units[i].summon {
                // shown with its combo: the piece is aimed at this foe and the hit lands when it arrives (a melee one at once)
                let mut ls = b.tiers[0].clone();
                for l in ls.iter_mut() {
                    if !l.aim.friendly() {
                        l.aim = Aim::Target;
                    }
                }
                let c = Rc::new(Cast {
                    by: i,
                    k: b.clone(),
                    tier: 0,
                    power: 0.0,
                    lvm: 1.0,
                    em: 1.0,
                    dm: 1.0,
                    lvl: self.units[i].lvl,
                    main: Some(foe),
                    key: format!("{}@{}", b.id, self.units[i].id),
                    basic: true,
                    nfx: vec![],
                    origin: (self.units[i].x, self.units[i].y),
                    hit: std::cell::Cell::new(d),
                    repeat: false,
                });
                self.ev("attack", i, foe, 0.0, &b.id);
                self.schedule(&c, &ls, now);
                return;
            }
        }
        self.units[i].stat.dmg += d;
        self.ev("attack", i, foe, d, "");
        self.damage(foe, d, Some(i), "attack");
        if self.units[i].summon {
            let (db, bf) = (
                self.units[i].nfx_debuffs.clone(),
                self.units[i].nfx_buffs.clone(),
            );
            let k = format!("nfx|{}", self.units[i].id);
            if !db.is_empty() {
                self.apply_list(
                    foe,
                    &db,
                    &k,
                    true,
                    raw,
                    1.0,
                    1.0,
                    Some(self.units[i].lvl),
                    Some(i),
                    (self.units[foe].x, self.units[foe].y),
                );
            }
            if !bf.is_empty() {
                self.apply_list(
                    i,
                    &bf,
                    &(k.clone() + "b"),
                    false,
                    0.0,
                    1.0,
                    1.0,
                    None,
                    Some(i),
                    (0.0, 0.0),
                );
            }
        }
    }

    fn anchor_for(&mut self, c: &Cast, aim: Aim, ctx: Option<usize>) -> Vec<Anchor> {
        let by = c.by;
        let team = self.units[by].team;
        let foes = self.foes(team);
        let mates = self.mates(team);
        let main = ctx.or(c.main).filter(|&m| self.units[m].alive()).or(c.main);
        match aim {
            Aim::Target => main.map(|m| vec![Anchor::Unit(m)]).unwrap_or_default(),
            Aim::Caster => vec![Anchor::Unit(by)],
            Aim::NearE => foes
                .iter()
                .min_by(|a, b| self.dist(by, **a).partial_cmp(&self.dist(by, **b)).unwrap())
                .map(|&x| vec![Anchor::Unit(x)])
                .or(main.map(|m| vec![Anchor::Unit(m)]))
                .unwrap_or_default(),
            Aim::RndE => {
                if foes.is_empty() {
                    main.map(|m| vec![Anchor::Unit(m)]).unwrap_or_default()
                } else {
                    let k = (self.rng.next() * foes.len() as f64) as usize;
                    vec![Anchor::Unit(foes[k.min(foes.len() - 1)])]
                }
            }
            Aim::EachE => foes.iter().map(|&x| Anchor::Unit(x)).collect(),
            Aim::Ally => {
                let o: Vec<usize> = mates.iter().copied().filter(|&m| m != by).collect();
                if o.is_empty() {
                    vec![Anchor::Unit(by)]
                } else {
                    let k = (self.rng.next() * o.len() as f64) as usize;
                    vec![Anchor::Unit(o[k.min(o.len() - 1)])]
                }
            }
            Aim::AllyLow => {
                let o: Vec<usize> = mates.iter().copied().filter(|&m| m != by).collect();
                vec![Anchor::Unit(
                    o.into_iter()
                        .min_by(|a, b| {
                            (self.units[*a].hp / self.units[*a].max)
                                .partial_cmp(&(self.units[*b].hp / self.units[*b].max))
                                .unwrap()
                        })
                        .unwrap_or(by),
                )]
            }
            Aim::EachA => mates.iter().map(|&x| Anchor::Unit(x)).collect(),
            Aim::Spot => main
                .map(|m| vec![Anchor::Spot(self.units[m].x, self.units[m].y)])
                .unwrap_or_default(),
        }
    }
    fn pos(&self, a: Anchor) -> (f64, f64) {
        match a {
            Anchor::Unit(u) => (self.units[u].x, self.units[u].y),
            Anchor::Spot(x, y) => (x, y),
        }
    }

    /// Schedules the impacts of a list of pieces (one level of a skill, or sub-pieces at an impact).
    fn schedule(&mut self, c: &Rc<Cast>, ls: &[Layer], t0: f64) {
        for l in ls {
            self.schedule_layer(c, l, t0, None);
        }
    }
    /// `at`: for a sub-piece, where its parent hit (the unit it hit, or the spot). A sub-piece aimed at the target plays
    /// there, and every sub-piece starts there (a ring or a flying piece leaves from the impact, not from the caster).
    fn schedule_layer(&mut self, c: &Rc<Cast>, l: &Layer, t0: f64, at: Option<Anchor>) {
        self.schedule_to(c, l, t0, at, None);
    }
    /// `goal`: what a sub-piece aims at instead of where its parent is.
    fn schedule_to(
        &mut self,
        c: &Rc<Cast>,
        l: &Layer,
        t0: f64,
        at: Option<Anchor>,
        goal: Option<Anchor>,
    ) {
        let ctx = match at {
            Some(Anchor::Unit(u)) => Some(u),
            _ => None,
        };
        let l = Rc::new(l.clone());
        if let Some(sm) = &l.summon {
            for i in 0..sm.n {
                self.pending.push(Pending {
                    flight: 0,
                    at: t0 + l.start + i as f64 * sm.gap,
                    cast: c.clone(),
                    job: Job::Summon {
                        layer: l.clone(),
                        i,
                    },
                });
            }
            return;
        }
        let anchors = match (at, l.aim) {
            _ if goal.is_some() => goal.into_iter().collect(),
            (Some(a), Aim::Target) => vec![a],
            (Some(a), Aim::Spot) => {
                let p = self.pos(a);
                vec![Anchor::Spot(p.0, p.1)]
            }
            _ => self.anchor_for(c, l.aim, ctx),
        };
        let copies = if matches!(l.aim, Aim::EachE | Aim::EachA) {
            1
        } else {
            l.copies
        };
        // where the piece starts: the impact for a sub-piece, else the caster or the piece's `from` (target, random enemy, spot…)
        let from_of = |me: &mut Self| -> (f64, f64) {
            if let Some(a) = at {
                return me.pos(a);
            }
            if l.from == Aim::Caster {
                return me.pos(Anchor::Unit(c.by));
            }
            me.anchor_for(c, l.from, None)
                .first()
                .map(|&a| me.pos(a))
                .unwrap_or_else(|| me.pos(Anchor::Unit(c.by)))
        };
        let fixed_from = if l.from == Aim::RndE && at.is_none() {
            None
        } else {
            Some(from_of(self))
        };
        for a in anchors {
            for ci in 0..copies {
                let from = match fixed_from {
                    Some(f) => f,
                    None => from_of(self),
                };
                let start = t0 + l.start + ci as f64 * l.gap;
                let (jobs0, vis0) = (self.pending.len(), self.vis.len());
                // a fan spreads out: each piece flies its own ray and hits who stands on it
                let (a, drawn) = if l.mv == "fan" && l.raw.get("even").truthy() {
                    self.fan_ray(c, &l, from, self.pos(a), ci, copies)
                } else {
                    (a, None)
                };
                let travel = match l.speed {
                    Some(sp) => {
                        // the pieces of a fan stay on one arc: their distance is counted as it is drawn
                        let d = match drawn {
                            Some(p) => (p.0 - from.0).hypot(p.1 - from.1),
                            None => gdist(from, self.pos(a)),
                        };
                        d / sp * 1000.0
                    }
                    None if l.mv == "summon" => {
                        let run = (gdist(from, self.pos(a)) - BEAST_REACH).max(0.0);
                        run / l.num_or("bspd", BEAST_SPEED).max(50.0) * 1000.0 + BEAST_WINDUP
                    }
                    None => 0.0,
                };
                let first = start + l.hit_t.unwrap_or(travel);
                let drops = !l.dropped().is_empty();
                let part = |k: f64| {
                    ((start * 0.618_034 + ci as f64 * 0.754_878) * k)
                        .fract()
                        .abs()
                };
                let spot = (part(1.0), part(7.0));
                if self.log_events {
                    let li = self.vis_layer(&l.raw);
                    let (unit, to) = match (drawn, a) {
                        (Some(p), _) => (None, p),
                        (None, Anchor::Unit(u)) => (Some(u), (self.units[u].x, self.units[u].y)),
                        (None, Anchor::Spot(x, y)) => (None, (x, y)),
                    };
                    self.vis.push(Vis {
                        t: start,
                        layer: li,
                        mv: l.mv.clone(),
                        by: c.by,
                        from,
                        unit,
                        to,
                        travel: if l.speed.is_some() {
                            travel
                        } else {
                            first - start
                        },
                        copy: ci,
                        of: None,
                        spot: drops.then_some(spot),
                        turns: None,
                        gone: false,
                    });
                }
                if drops || !l.rides.is_empty() {
                    let path =
                        self.first_path(c, &l, a, drawn, from, start, travel, (ci, copies), spot);
                    self.along(c, &l, path, start, 0.0);
                }
                let vis = vis0..self.vis.len();
                let mut then = None;
                let imp = if l.impacts == 0 && !l.hits.is_empty() {
                    1
                } else {
                    l.impacts
                };
                // with a second move the first one hits where it ends only with `nextHit1`
                // (and not with impact "touch", which hits only what it meets on the way)
                let hit_first = l
                    .next
                    .as_ref()
                    .is_none_or(|n| n.hit1 && l.raw.get("impact").s() != "touch");
                if hit_first {
                    for k in 0..imp {
                        self.pending.push(Pending {
                            flight: 0,
                            at: first + k as f64 * l.every,
                            cast: c.clone(),
                            job: Job::Impact {
                                layer: l.clone(),
                                anchor: a,
                                k,
                                from,
                            },
                        });
                    }
                }
                if let Some(nx) = l.next.as_ref().filter(|n| n.returns()) {
                    let (end, t_end) = drawn.map_or_else(
                        || self.move_end(c, &l, a, from, start, travel, ci, copies),
                        |p| (p, first),
                    );
                    let end = match a {
                        Anchor::Unit(_) if end == self.pos(a) => a,
                        _ => Anchor::Spot(end.0, end.1),
                    };
                    let leaves = t_end.max(first) + nx.wait;
                    self.pending.push(Pending {
                        flight: 0,
                        at: leaves,
                        cast: c.clone(),
                        job: Job::Return {
                            layer: l.clone(),
                            from: end,
                            start: from,
                            began: start,
                            ended: t_end,
                            leaves,
                            copy: ci,
                        },
                    });
                } else if let Some(nx) = &l.next {
                    let v0 = self.vis.len();
                    let id = self.second_move(c, &l, nx, a, from, start, first, ci, copies, imp);
                    then = Some(Then {
                        copies,
                        impacts: imp,
                        from,
                        id,
                        vis: v0..self.vis.len(),
                    });
                }
                if let Some(f) = &l.friend {
                    for k in 0..f.x {
                        self.pending.push(Pending {
                            flight: 0,
                            at: first + k as f64 * f.every,
                            cast: c.clone(),
                            job: Job::Friend {
                                layer: l.clone(),
                                anchor: a,
                            },
                        });
                    }
                }
                if let (true, false, Anchor::Unit(to), None) = (l.switch.0, c.basic, a, drawn) {
                    let path =
                        self.first_path(c, &l, a, None, from, start, travel, (ci, copies), spot);
                    let id = self.new_flight(jobs0);
                    self.flights.push(Flight {
                        id,
                        cast: c.clone(),
                        layer: l.clone(),
                        path,
                        to,
                        land: first,
                        speed: l.speed.unwrap_or(750.0),
                        start: from,
                        began: start,
                        copy: ci,
                        vis,
                        then,
                    });
                }
            }
        }
    }

    /// Gives what was planned since `jobs0` to a new flight (but for what already belongs to one: its second move).
    fn new_flight(&mut self, jobs0: usize) -> u32 {
        self.flight_ids += 1;
        let id = self.flight_ids;
        for p in self.pending[jobs0..].iter_mut().filter(|p| p.flight == 0) {
            p.flight = id;
        }
        id
    }

    /// Pieces with the tick `sw` whose target fell before they arrived turn to the living enemy nearest to it: from where
    /// they are, at their own speed, so they land later or sooner and all that is planned for their landing moves along.
    /// One that has not set off yet only gets a new aim. With nobody left they fly on to where it fell.
    fn turn_flights(&mut self) {
        let now = self.t;
        if self.flights.is_empty() {
            return;
        }
        self.flights.retain(|f| f.land > now);
        let lost = |me: &Self, f: &Flight| !me.units[f.to].alive();
        if !self.flights.iter().any(|f| lost(self, f)) {
            return;
        }
        let all = std::mem::take(&mut self.flights);
        let (mut turn, keep): (Vec<_>, Vec<_>) = all.into_iter().partition(|f| lost(self, f));
        self.flights = keep;
        turn.sort_by_key(|f| f.then.is_none());
        // first moves come before the second moves planned with them, which a turn plans again
        let mut undone = vec![];
        for f in turn {
            if undone.contains(&f.id) {
                continue;
            }
            if let Some(to) = self.next_foe(&f) {
                undone.extend(f.then.as_ref().map(|t| t.id));
                self.turn_flight(f, to);
            }
        }
    }

    /// Whom a piece turns to: the living enemy nearest to the one that fell, unless the piece may not chase that far.
    fn next_foe(&self, f: &Flight) -> Option<usize> {
        let at = |u: usize| (self.units[u].x, self.units[u].y);
        let (far, reach) = (
            f.layer.raw.get("chaseD").f(0.0),
            f.layer.raw.get("chaseR").f(0.0),
        );
        if far > 0.0 && (self.t - f.path.t0 - f.path.hold) / 1000.0 * f.speed >= far {
            return None;
        }
        self.foes(self.units[f.cast.by].team)
            .into_iter()
            .filter(|&u| reach <= 0.0 || gdist(at(u), f.start) <= reach)
            .min_by(|&a, &b| gdist(at(a), at(f.to)).total_cmp(&gdist(at(b), at(f.to))))
    }

    fn turn_flight(&mut self, mut f: Flight, to: usize) {
        let now = self.t;
        let goal = (self.units[to].x, self.units[to].y);
        let (old, end) = (self.pos(f.path.to), f.land);
        let off = now > f.path.t0 + f.path.hold;
        let here = if off {
            self.on(&f.path, now)
        } else {
            f.path.from
        };
        let way = gdist(here, goal) / f.speed * 1000.0;
        f.land = if off {
            now + way.max(120.0)
        } else {
            let less = gdist(here, old) / f.speed * 1000.0;
            (f.land + way - less)
                .max(now + 1.0)
                .max(f.path.t0 + f.path.hold)
        };
        let late = f.land - end;
        f.to = to;
        let anchor = Anchor::Unit(to);
        // what it planned on the way is planned again below
        self.pending
            .retain(|p| p.flight != f.id || !matches!(p.job, Job::Drop { .. }));
        for p in self.pending.iter_mut().filter(|p| p.flight == f.id) {
            p.at += late;
            match &mut p.job {
                Job::Impact {
                    anchor: a, from, ..
                } => {
                    *a = anchor;
                    *from = here;
                }
                Job::Friend { anchor: a, .. } => *a = anchor,
                Job::Return {
                    from,
                    ended,
                    leaves,
                    ..
                } => {
                    *from = anchor;
                    *ended += late;
                    *leaves += late;
                }
                _ => {}
            }
        }
        let c = f.cast.clone();
        let l = f.layer.clone();
        let jobs0 = self.pending.len();
        if off {
            f.path = Path {
                from: here,
                to: anchor,
                t0: now,
                t1: f.land,
                hold: 0.0,
                bend: 0.0,
                round: None,
            };
            let v0 = self.vis.len();
            if self.log_events {
                self.draw_leg(
                    l.raw.clone(),
                    Vis {
                        t: now,
                        layer: 0,
                        mv: "fly".into(),
                        by: c.by,
                        from: here,
                        unit: Some(to),
                        to: goal,
                        travel: f.land - now,
                        copy: f.copy,
                        of: None,
                        spot: None,
                        turns: Some(f.vis.start),
                        gone: false,
                    },
                    0.0,
                );
            }
            self.along(&c, &l, f.path, f.began, 0.0);
            f.vis = v0..self.vis.len();
        } else {
            f.path.to = anchor;
            f.path.t1 = (f.path.t1 + late).max(f.path.t0 + f.path.hold + 1.0);
            for v in &mut self.vis[f.vis.clone()] {
                v.unit = Some(to);
                v.to = goal;
                v.travel += late;
            }
            self.along_of(&c, &l, &Rc::new(f.path), f.began, 0.0, None);
        }
        let mut i = 0;
        self.pending.retain(|p| {
            i += 1;
            i <= jobs0 || p.at > now
        });
        for p in &mut self.pending[jobs0..] {
            p.flight = f.id;
        }
        if let (Some(t), Some(nx)) = (f.then.take(), &l.next) {
            let id = t.id;
            self.pending.retain(|p| p.flight != id);
            self.flights.retain(|x| x.id != id);
            for v in &mut self.vis[t.vis] {
                v.gone = true;
            }
            let v0 = self.vis.len();
            let id = self.second_move(
                &c, &l, nx, anchor, t.from, f.began, f.land, f.copy, t.copies, t.impacts,
            );
            f.then = Some(Then {
                id,
                vis: v0..self.vis.len(),
                ..t
            });
        }
        self.flights.push(f);
    }

    /// One piece of a fan: whom its ray hits first (else the ray's end), and where it is drawn to.
    /// The rays leave from one point at equal angles across the spread; a piece that passes through flies the whole ray.
    fn fan_ray(
        &self,
        c: &Cast,
        l: &Layer,
        from: (f64, f64),
        aim: (f64, f64),
        ci: u32,
        copies: u32,
    ) -> (Anchor, Option<(f64, f64)>) {
        let (dx, dy) = (aim.0 - from.0, aim.1 - from.1);
        let dist = dx.hypot(dy);
        let k = if copies > 1 {
            ci as f64 / (copies - 1) as f64 - 0.5
        } else {
            0.0
        };
        let a = dy.atan2(dx) + k * l.raw.get("spread").f(30.0).to_radians();
        let end = (from.0 + a.cos() * dist, from.1 + a.sin() * dist);
        if !l.pass {
            if let Some((q, u)) = self.on_path(c.by, from, end, l.touch).first() {
                let hit = (from.0 + (end.0 - from.0) * u, from.1 + (end.1 - from.1) * u);
                return (Anchor::Unit(*q), Some(hit));
            }
        }
        (Anchor::Spot(end.0, end.1), Some(end))
    }

    /// The living enemies of `by` that a piece touches between two points, in the order it meets them, with how far along (0–1).
    fn on_path(&self, by: usize, a: (f64, f64), b: (f64, f64), r: f64) -> Vec<(usize, f64)> {
        let team = self.units[by].team;
        let (dx, dy) = (b.0 - a.0, (b.1 - a.1) * 2.0);
        let l2 = dx * dx + dy * dy;
        let mut v: Vec<(usize, f64)> = (0..self.units.len())
            .filter(|&j| self.units[j].team != team && self.units[j].alive())
            .map(|j| (j, (self.units[j].x, self.units[j].y)))
            .filter(|(_, p)| seg_dist(*p, a, b) <= r + 20.0)
            .map(|(j, p)| {
                let u = if l2 > 0.0 {
                    ((p.0 - a.0) * dx + (p.1 - a.1) * 2.0 * dy) / l2
                } else {
                    0.0
                };
                (j, u.clamp(0.0, 1.0))
            })
            .collect();
        v.sort_by(|x, y| x.1.partial_cmp(&y.1).unwrap());
        v
    }

    /// Where and when the move of one copy ends, as the arena draws it.
    #[allow(clippy::too_many_arguments)]
    fn move_end(
        &self,
        c: &Cast,
        l: &Layer,
        a: Anchor,
        from: (f64, f64),
        start: f64,
        travel: f64,
        ci: u32,
        copies: u32,
    ) -> ((f64, f64), f64) {
        let at = self.pos(a);
        let num = |k: &str, d: f64| match l.raw.get(k).f(0.0) {
            v if v > 0.0 => v,
            _ => d,
        };
        let sp = l.speed.unwrap_or(750.0);
        let turn = ci as f64 / copies.max(1) as f64 * std::f64::consts::TAU;
        let round = |c: (f64, f64), r: f64, a: f64| (c.0 + a.cos() * r, c.1 + a.sin() * r / 2.0);
        match l.mv.as_str() {
            "ring" | "scatter" => {
                let r = num("r", if l.mv == "ring" { 300.0 } else { 160.0 });
                let mid = if l.mv == "scatter" && l.raw.get("from").s() == "target" {
                    at
                } else {
                    from
                };
                (
                    round(mid, r, turn),
                    start + (r / sp * 1000.0).max(200.0) + l.raw.get("hold").f(0.0),
                )
            }
            "pierce" | "wall" if !l.raw.get("conv").truthy() => {
                let (dx, dy) = (at.0 - from.0, (at.1 - from.1) * 2.0);
                let d = dx.hypot(dy).max(1.0);
                let (ux, uy) = (dx / d, dy / d / 2.0);
                let r = num("range", 600.0);
                let side = if l.mv == "wall" {
                    (ci as f64 - (num("n", 5.0) - 1.0) / 2.0) * num("spc", 36.0)
                } else {
                    0.0
                };
                (
                    (
                        from.0 + ux * r - uy * side * 2.0,
                        from.1 + uy * r + ux * side / 2.0,
                    ),
                    start + r / sp * 1000.0,
                )
            }
            "orbit" => {
                let dur = num("dur", 1500.0);
                let spin = match l.raw.get("spin").f(0.0) {
                    0.0 => 4.0,
                    v => v,
                };
                (
                    round(from, num("r", 70.0), turn + dur / 1000.0 * spin),
                    start + dur,
                )
            }
            "chain" => {
                let last = self.victims(c, l, a, from).last().copied();
                (
                    last.map_or(at, |u| (self.units[u].x, self.units[u].y)),
                    start + travel,
                )
            }
            "around" => (round(at, num("r", 70.0), turn), start + l.len),
            "sky" => (at, start + (380.0 / sp * 1000.0).max(250.0)),
            "appear" | "overhead" => (
                at,
                start + travel.max(num("hold", 250.0) + 200.0).max(120.0),
            ),
            _ if l.speed.is_some() => (at, start + travel.max(120.0)),
            _ if l.raw.get("life").s() == "dur" => (at, start + num("dur", 1500.0)),
            _ => (at, start + l.len),
        }
    }

    /// A piece flies back to its caster (where it stands now) or to where it started. Every enemy it touches on the way takes
    /// the piece's impacts, also one it already hit on the way out.
    fn fly_back(
        &mut self,
        c: &Rc<Cast>,
        l: &Rc<Layer>,
        from: Anchor,
        start: (f64, f64),
        (began, ended, leaves): (f64, f64, f64),
        copy: u32,
    ) {
        let Some(nx) = &l.next else { return };
        let from = self.pos(from);
        let to_caster = nx.kind == "caster";
        let to = if to_caster {
            (self.units[c.by].x, self.units[c.by].y)
        } else if l.mv == "sky" {
            from
        } else {
            start
        };
        // a piece that fell from the sky goes back up
        let up = l.mv == "sky" && !to_caster;
        let way = if up { 380.0 } else { gdist(from, to) };
        let travel = (way / nx.speed * 1000.0).max(120.0);
        if self.log_events {
            let mut raw = l.raw.clone();
            raw.set("_back", Value::Num(if up { 2.0 } else { 1.0 }));
            self.draw_leg(
                raw,
                Vis {
                    t: ended,
                    layer: 0,
                    mv: "fly".into(),
                    by: c.by,
                    from,
                    unit: to_caster.then_some(c.by),
                    to,
                    travel: leaves - ended + travel,
                    copy,
                    of: None,
                    spot: None,
                    turns: None,
                    gone: false,
                },
                leaves - ended,
            );
        }
        let path = Path {
            from,
            to: if to_caster {
                Anchor::Unit(c.by)
            } else {
                Anchor::Spot(to.0, to.1)
            },
            t0: ended,
            t1: leaves + travel,
            hold: leaves - ended,
            bend: 0.0,
            round: None,
        };
        self.along(c, l, path, began, 0.0);
        let one = Rc::new(Layer {
            aoe: false,
            pass: false,
            chain: 0,
            mv: "fly".into(),
            radius: l.touch,
            next: None,
            ..(**l).clone()
        });
        let imp = if l.impacts == 0 && !l.hits.is_empty() {
            1
        } else {
            l.impacts
        };
        for (q, u) in self.on_path(c.by, from, to, l.touch) {
            for k in 0..imp {
                self.pending.push(Pending {
                    flight: 0,
                    at: leaves + u * travel + k as f64 * l.every,
                    cast: c.clone(),
                    job: Job::Impact {
                        layer: one.clone(),
                        anchor: Anchor::Unit(q),
                        k,
                        from,
                    },
                });
            }
        }
    }

    /// The place of a piece's settings in what the arena gets to draw; equal ones are sent once.
    fn vis_layer(&mut self, raw: &Value) -> usize {
        let key = raw.to_string();
        if let Some(&i) = self.vis_keys.get(&key) {
            return i;
        }
        self.vis_layers.push(raw.clone());
        self.vis_keys.insert(key, self.vis_layers.len() - 1);
        self.vis_layers.len() - 1
    }

    /// The first move of one copy, for what it drops on the way.
    #[allow(clippy::too_many_arguments)]
    fn first_path(
        &self,
        c: &Cast,
        l: &Layer,
        a: Anchor,
        drawn: Option<(f64, f64)>,
        from: (f64, f64),
        start: f64,
        travel: f64,
        (ci, copies): (u32, u32),
        spot: (f64, f64),
    ) -> Path {
        let at = self.pos(a);
        let turn = ci as f64 / copies.max(1) as f64 * std::f64::consts::TAU;
        let sp = l.speed.unwrap_or(750.0);
        let mut p = Path {
            from,
            to: a,
            t0: start,
            t1: start
                + if travel > 0.0 {
                    travel.max(120.0)
                } else {
                    400.0
                },
            hold: 0.0,
            bend: 0.0,
            round: None,
        };
        let mid = (ci as f64) - (copies.max(1) - 1) as f64 / 2.0;
        if let Some((x, y)) = drawn {
            p.to = Anchor::Spot(x, y);
            return p;
        }
        match l.mv.as_str() {
            "fan" if copies > 1 => {
                let k = mid / (copies - 1) as f64;
                p.bend = k * l.num_or("spread", 30.0).to_radians() * 200.0;
            }
            "overhead" | "appear" => {
                p.hold = l.num_or("hold", 250.0);
                p.t1 = p.t1.max(start + p.hold + 200.0);
                p.from = if l.mv == "overhead" {
                    (from.0 + mid * 34.0, from.1)
                } else {
                    let (r, k) = (l.num_or("r", 180.0), spot.0 * std::f64::consts::TAU);
                    (at.0 + k.cos() * r, at.1 + k.sin() * r / 2.0)
                };
            }
            "sky" => {
                let many = l.raw.get("area").f(1.0) > 1.0 || l.raw.get("spreadR").is_set();
                let r = if many {
                    l.num_or("spreadR", 110.0)
                } else {
                    0.0
                } * spot.1.sqrt();
                let k = spot.0 * std::f64::consts::TAU;
                p.from = (at.0 + k.cos() * r, at.1 + k.sin() * r / 2.0);
                p.to = Anchor::Spot(p.from.0, p.from.1);
                p.t1 = start + (380.0 / sp * 1000.0).max(250.0);
            }
            "ring" | "scatter" => {
                let r = l.num_or("r", if l.mv == "ring" { 300.0 } else { 160.0 });
                let k = if copies > 1 {
                    turn
                } else {
                    spot.0 * std::f64::consts::TAU
                };
                if l.mv == "scatter" && l.raw.get("from").s() == "target" {
                    p.from = at;
                }
                p.to = Anchor::Spot(p.from.0 + k.cos() * r, p.from.1 + k.sin() * r / 2.0);
                p.hold = l.raw.get("hold").f(0.0);
                p.t1 = start + (r / sp * 1000.0).max(200.0) + p.hold;
            }
            "pierce" | "wall" => {
                let (end, t) = self.move_end(c, l, a, from, start, travel, ci, copies);
                p.t1 = t;
                p.to = Anchor::Spot(end.0, end.1);
                if l.mv == "wall" && !l.raw.get("conv").truthy() {
                    // each piece of a wall starts beside the middle and flies parallel to it
                    let (dx, dy) = (at.0 - from.0, (at.1 - from.1) * 2.0);
                    let (d, r) = (dx.hypot(dy).max(1.0), l.num_or("range", 600.0));
                    p.from = (end.0 - dx / d * r, end.1 - dy / d / 2.0 * r);
                }
            }
            "orbit" => {
                let spin = match l.raw.get("spin").f(0.0) {
                    0.0 => 4.0,
                    v => v,
                };
                p.to = Anchor::Unit(c.by);
                p.round = Some((l.num_or("r", 70.0), turn, spin));
                p.t1 = start + l.stays();
            }
            _ if l.speed.is_some() && l.mv != "chain" => {}
            _ => {
                // it stands: on its unit if it follows it, else where the unit is now
                p.t1 = start + l.stays();
                let dx = l.raw.get("dx").f(0.0);
                let (r, k) = match l.mv.as_str() {
                    "around" => (l.num_or("r", 70.0), turn),
                    _ => (0.0, 0.0),
                };
                let line = if l.mv == "line" {
                    (ci as f64 + 1.0) * 40.0 * if at.0 >= from.0 { 1.0 } else { -1.0 }
                } else {
                    0.0
                };
                let side = (dx + line + k.cos() * r, k.sin() * r / 2.0);
                let follows =
                    matches!(l.mv.as_str(), "under" | "mark") || l.raw.get("att").s() == "follow";
                if follows {
                    p.round = Some((
                        side.0.hypot(side.1 * 2.0),
                        (side.1 * 2.0).atan2(side.0),
                        0.0,
                    ));
                } else {
                    p.from = (at.0 + side.0, at.1 + side.1);
                    p.to = Anchor::Spot(p.from.0, p.from.1);
                }
            }
        }
        p
    }

    /// Where a piece on a path is over the ground at time `t`.
    fn on(&self, p: &Path, t: f64) -> (f64, f64) {
        let to = self.pos(p.to);
        if let Some((r, a, spin)) = p.round {
            let a = a + (t - p.t0) / 1000.0 * spin;
            return (to.0 + a.cos() * r, to.1 + a.sin() * r / 2.0);
        }
        let u = ((t - p.t0 - p.hold) / (p.t1 - p.t0 - p.hold).max(1.0)).clamp(0.0, 1.0);
        let (dx, dy) = (to.0 - p.from.0, to.1 - p.from.1);
        let b = (u * std::f64::consts::PI).sin() * p.bend / dx.hypot(dy).max(1.0);
        (p.from.0 + dx * u - dy * b, p.from.1 + dy * u + dx * b * 0.5)
    }

    /// One move of a piece: its companions are drawn beside it, and it and they drop their pieces every so many ms, counted
    /// from when the piece first started (`began`), so a second move or a way back keeps the beat. The piece itself is the
    /// last one in `vis`.
    fn along(&mut self, c: &Rc<Cast>, l: &Layer, path: Path, began: f64, side: f64) {
        let lead = self.vis.len().checked_sub(1).filter(|_| self.log_events);
        self.along_of(c, l, &Rc::new(path), began, side, lead);
    }
    fn along_of(
        &mut self,
        c: &Rc<Cast>,
        l: &Layer,
        path: &Rc<Path>,
        began: f64,
        side: f64,
        lead: Option<usize>,
    ) {
        for d in &l.drops {
            let layer = Rc::new(d.layer.clone());
            let k0 = ((path.t0 - began) / d.every).floor().max(0.0) as u32 + 1;
            for k in k0..=skill::DROP_MAX {
                let at = began + k as f64 * d.every;
                if at > path.t1 {
                    break;
                }
                self.pending.push(Pending {
                    flight: 0,
                    at,
                    cast: c.clone(),
                    job: Job::Drop {
                        layer: layer.clone(),
                        path: path.clone(),
                        side,
                        chance: d.chance,
                    },
                });
            }
        }
        for r in &l.rides {
            let mine = lead.map(|i| {
                let layer = self.vis_layer(&r.raw);
                let v = Vis {
                    layer,
                    mv: "ride".into(),
                    of: Some(i),
                    turns: None,
                    ..self.vis[i].clone()
                };
                self.vis.push(v);
                self.vis.len() - 1
            });
            self.along_of(c, r, path, began, side + r.raw.get("ldx").f(0.0), mine);
        }
    }

    /// Plays a dropped piece at a spot. One that flies leaves from there, by default to the cast's target; the others
    /// play there unless they are aimed elsewhere.
    fn drop(&mut self, c: &Rc<Cast>, l: &Layer, t: f64, at: (f64, f64)) {
        let to = l.raw.get("to").s();
        let flies =
            ["fly", "home", "fan", "appear", "overhead", "pierce", "wall"].contains(&l.mv.as_str());
        let main = (to == "target" || (to.is_empty() && flies))
            .then(|| self.anchor_for(c, Aim::Target, None).first().copied())
            .flatten();
        self.schedule_to(c, l, t, Some(Anchor::Spot(at.0, at.1)), main);
    }

    /// Adds a second flight of a piece to what the arena draws; it first waits `hold` ms where it starts.
    fn draw_leg(&mut self, mut raw: Value, mut v: Vis, hold: f64) {
        for k in [
            "next",
            "nextWait",
            "nextSpd",
            "nextCurve",
            "nextHit1",
            "hit",
            "rep",
            "hold",
            "n",
            "nMax",
            "rndN",
        ] {
            raw.set(k, Value::Null);
        }
        raw.set("d", Value::Str("fly".into()));
        raw.set("_hold", Value::Num(hold));
        v.layer = self.vis_layer(&raw);
        self.vis.push(v);
    }

    /// The second move of one copy (`next`): it waits where the first move ended, flies to its target and hits there.
    #[allow(clippy::too_many_arguments)]
    fn second_move(
        &mut self,
        c: &Rc<Cast>,
        l: &Rc<Layer>,
        nx: &crate::skill::Next,
        a: Anchor,
        from: (f64, f64),
        start: f64,
        first: f64,
        ci: u32,
        copies: u32,
        imp: u32,
    ) -> u32 {
        let (jobs0, vis0) = (self.pending.len(), self.vis.len());
        // where and when the first move ends (a ring spreads out around where it started, as the arena draws it)
        let (end, t_end) = if l.raw.get("d").s() == "ring" {
            let ang = ci as f64 / copies.max(1) as f64 * std::f64::consts::TAU;
            let r = match l.raw.get("r").f(0.0) {
                v if v > 0.0 => v,
                _ => 300.0,
            };
            let sp = l.speed.unwrap_or(750.0);
            (
                (from.0 + ang.cos() * r, from.1 + ang.sin() * r / 2.0),
                start + (r / sp * 1000.0).max(200.0) + l.raw.get("hold").f(0.0),
            )
        } else {
            (self.pos(a), first)
        };
        let team = self.units[c.by].team;
        let foes: Vec<usize> = (0..self.units.len())
            .filter(|&j| self.units[j].team != team && self.units[j].alive())
            .collect();
        let tgt = match nx.kind.as_str() {
            "near" => foes.iter().copied().min_by(|x, y| {
                gdist(end, (self.units[*x].x, self.units[*x].y))
                    .partial_cmp(&gdist(end, (self.units[*y].x, self.units[*y].y)))
                    .unwrap()
            }),
            "spread" if !foes.is_empty() => Some(foes[ci as usize % foes.len()]),
            _ => c
                .main
                .filter(|&m| foes.contains(&m))
                .or(match a {
                    Anchor::Unit(u) if foes.contains(&u) => Some(u),
                    _ => None,
                })
                .or_else(|| foes.first().copied()),
        };
        let Some(u) = tgt else { return 0 };
        let to = (self.units[u].x, self.units[u].y);
        let travel = (gdist(end, to) / nx.speed * 1000.0).max(120.0);
        let land = t_end + nx.wait + travel;
        if self.log_events {
            // drawn as a flight of the same piece that first waits `nextWait` where the first move ended
            self.draw_leg(
                l.raw.clone(),
                Vis {
                    t: t_end,
                    layer: 0,
                    mv: "fly".into(),
                    by: c.by,
                    from: end,
                    unit: Some(u),
                    to,
                    travel: nx.wait + travel,
                    copy: ci,
                    of: None,
                    spot: None,
                    turns: None,
                    gone: false,
                },
                nx.wait,
            );
        }
        let path = Path {
            from: end,
            to: Anchor::Unit(u),
            t0: t_end,
            t1: land,
            hold: nx.wait,
            bend: 0.0,
            round: None,
        };
        self.along(c, l, path, start, 0.0);
        for k in 0..imp {
            self.pending.push(Pending {
                flight: 0,
                at: land + k as f64 * l.every,
                cast: c.clone(),
                job: Job::Impact {
                    layer: l.clone(),
                    anchor: Anchor::Unit(u),
                    k,
                    from: end,
                },
            });
        }
        let id = self.new_flight(jobs0);
        if l.switch.1 && !c.basic {
            self.flights.push(Flight {
                id,
                cast: c.clone(),
                layer: l.clone(),
                path,
                to: u,
                land,
                speed: nx.speed,
                start: end,
                began: start,
                copy: ci,
                vis: vis0..self.vis.len(),
                then: None,
            });
        }
        id
    }

    fn run_job(&mut self, p: Pending) {
        let c = p.cast;
        if !self.units[c.by].alive() && !c.basic { /* pieces already flying still land */ }
        match p.job {
            Job::Impact {
                layer,
                anchor,
                k,
                from,
            } => self.impact(&c, &layer, anchor, k, from),
            Job::Friend { layer, anchor } => self.friend(&c, &layer, anchor),
            Job::Summon { layer, i } => self.summon(&c, &layer, i),
            Job::Layer { layer, anchor } => {
                let t = self.t;
                self.schedule_layer(&c, &layer, t, Some(anchor));
            }
            Job::Return {
                layer,
                from,
                start,
                began,
                ended,
                leaves,
                copy,
            } => self.fly_back(&c, &layer, from, start, (began, ended, leaves), copy),
            Job::Drop {
                layer,
                path,
                side,
                chance,
            } => {
                if chance >= 100.0 || self.rng.next() * 100.0 < chance {
                    let (x, y) = self.on(&path, p.at);
                    self.drop(&c, &layer, p.at, (x + side, y));
                }
            }
            Job::Repeat => self.repeat(&c),
        }
    }

    /// Turbo mode: plays a cast again, from where the caster stands now. A fallen caster stops repeating. If the target
    /// fell, the repeat goes to the nearest enemy in reach (a support skill: the most hurt mate, else the caster);
    /// with nobody in reach it plays where the target fell.
    fn repeat(&mut self, c: &Rc<Cast>) {
        let by = c.by;
        if !self.units[by].alive() {
            return;
        }
        let mut main = c.main;
        if main.is_some_and(|m| !self.units[m].alive()) {
            let other = if c.k.support() {
                self.hurt_mate(by).or(Some(by))
            } else {
                let slot = self.units[by]
                    .skills
                    .iter()
                    .find(|s| s.k.id == c.k.id)
                    .cloned();
                self.nearest_foe(by)
                    .filter(|&f| slot.is_some_and(|s| self.dist(by, f) <= self.reach_for(by, &s)))
            };
            main = other.or(main);
        }
        let c = Rc::new(Cast {
            main,
            origin: (self.units[by].x, self.units[by].y),
            ..(**c).clone()
        });
        let t = self.t;
        self.schedule(&c, &c.k.tiers[c.tier], t);
        self.ev("recast", by, main.unwrap_or(by), c.tier as f64, &c.k.id);
    }

    /// Who an impact hits: single (the aim, if an enemy), pierce (enemies along the line), area (enemies within the
    /// radius), chain (the aim, then jumps to the nearest enemies not hit yet).
    fn victims(&self, c: &Cast, l: &Layer, anchor: Anchor, from: (f64, f64)) -> Vec<usize> {
        let team = self.units[c.by].team;
        let at = self.pos(anchor);
        let foe = |j: usize| self.units[j].team != team && self.units[j].alive();
        if l.aoe {
            return (0..self.units.len())
                .filter(|&j| {
                    foe(j) && gdist(at, (self.units[j].x, self.units[j].y)) <= l.radius + 20.0
                })
                .collect();
        }
        if l.pass {
            let _ = c;
            let (a, b) = (from, at);
            return (0..self.units.len())
                .filter(|&j| {
                    foe(j) && seg_dist((self.units[j].x, self.units[j].y), a, b) <= l.radius + 20.0
                })
                .collect();
        }
        let mut v = match anchor {
            Anchor::Unit(u) if foe(u) => vec![u],
            Anchor::Spot(..) => (0..self.units.len())
                .filter(|&j| {
                    foe(j) && gdist(at, (self.units[j].x, self.units[j].y)) <= l.radius + 20.0
                })
                .take(1)
                .collect(),
            _ => vec![],
        };
        if l.mv == "chain" || l.chain > 0 {
            let mut last = v.first().copied();
            for _ in 0..l.chain {
                let Some(lu) = last else { break };
                let nx = (0..self.units.len())
                    .filter(|&j| foe(j) && !v.contains(&j) && self.dist(lu, j) <= l.chain_range)
                    .min_by(|a, b| self.dist(lu, *a).partial_cmp(&self.dist(lu, *b)).unwrap());
                if let Some(n) = nx {
                    v.push(n);
                    last = Some(n);
                } else {
                    break;
                }
            }
        }
        v
    }

    fn impact(&mut self, c: &Rc<Cast>, l: &Layer, anchor: Anchor, _k: u32, from: (f64, f64)) {
        if c.hit.get() >= 0.0 || (c.basic && c.power == 0.0) {
            // a hero's normal attack: the one hit, then the look of the sub-pieces only
            let d = c.hit.get();
            if d >= 0.0 {
                if let Some(m) = c.main {
                    if self.units[m].alive() {
                        c.hit.set(-1.0);
                        self.units[c.by].stat.dmg += d;
                        self.damage(m, d, Some(c.by), "attack");
                    }
                }
            }
            for h in pick_hits(&l.hits, &mut self.rng) {
                self.pending.push(Pending {
                    flight: 0,
                    at: self.t,
                    cast: c.clone(),
                    job: Job::Layer {
                        layer: Rc::new(h),
                        anchor,
                    },
                });
            }
            return;
        }
        let now = self.t;
        let at = self.pos(anchor);
        let vs = self.victims(c, l, anchor, from);
        let t = if l.ptype.is_empty() {
            c.k.dtype.clone()
        } else {
            l.ptype.clone()
        };
        let mut res_class = self.data.res_of_type(&t);
        if self.skill_power && res_class == "phys" && t != "phys" && t != "Kim" {
            res_class = "elem".into();
        }
        let tf = self.data.type_fx(&t);
        let pois_t = tf.get("kind").s() == "poison";
        for &q in &vs {
            let mut raw = 0.0;
            if l.impacts > 0 && !l.no_dmg {
                let by = &self.units[c.by];
                let atk = if self.skill_power {
                    by.skill_power()
                } else if t == "phys" {
                    by.hs.patk
                } else {
                    by.hs.matk
                };
                let (cc, cdm) = by.crit(now);
                let dmgb = (1.0 + by.buff_sum("dmg", now, "") / 100.0).max(0.0);
                let cm = if self.rng.roll(cc) { cdm / 100.0 } else { 0.0 };
                raw = combat::raw(atk, c.power, c.lvm, 1.0, l.share, self.rng.next())
                    * if cm > 0.0 { cm } else { 1.0 }
                    * dmgb;
                let pr = self.pierce.get(c.by).copied().unwrap_or(0.0);
                let d = combat::resisted(
                    raw,
                    if pr > 0.0 && self.rng.roll(pr) {
                        0.0
                    } else {
                        self.units[q].res(&res_class, now)
                    },
                );
                if cm > 0.0 {
                    self.units[c.by].stat.crits += 1;
                }
                self.units[c.by].stat.dmg += d;
                let what = c.k.id.clone();
                self.damage(q, d, Some(c.by), &what);
            }
            if !self.units[q].alive() {
                continue;
            }
            // debuffs of the piece, poison of a poison-type hit, the element's effect, flinch, the skill's own effects
            let mut list: Vec<Fx> = if !c.nfx.is_empty() {
                c.nfx.clone()
            } else {
                match &l.debuffs {
                    Debuffs::Off => vec![],
                    Debuffs::Own(v) => v.clone(),
                    Debuffs::Default(kd) => skill::dkind(kd)
                        .into_iter()
                        .map(|mut b| {
                            b.chance = debuff::table().piece_chance[c.lvl.min(3)];
                            b.group = format!("def-{kd}");
                            b
                        })
                        .collect(),
                }
            };
            if pois_t && raw > 0.0 && !list.iter().any(|b| b.stat == "poison") {
                list.insert(0, skill::poison_def());
            }
            if !list.is_empty() {
                let key = format!("{}|{}", c.key, l.piece);
                self.apply_list(
                    q,
                    &list,
                    &key,
                    true,
                    raw,
                    c.em,
                    c.dm,
                    Some(c.lvl),
                    Some(c.by),
                    at,
                );
            }
            // the effect of the damage type, at the chance of its level (poison is in the list above)
            let kind = tf.get("kind").s();
            if raw > 0.0 && !matches!(kind, "" | "none" | "poison") {
                let ch = debuff::kind(kind, "")
                    .and_then(|k| k.hit)
                    .map_or(tf.get("chance").f(0.0), |h| h[c.lvl.min(3)]);
                self.status_hit(c, q, kind, "", ch, raw);
            }
            if l.flinch > 0.0 {
                self.status_hit(c, q, "flinch", "", l.flinch, raw);
            }
            self.skill_fx(c, q, raw);
            let eb: Vec<Fx> =
                c.k.buffs
                    .iter()
                    .filter(|b| b.who == "enemy")
                    .cloned()
                    .collect();
            if !eb.is_empty() {
                let key = c.key.clone();
                self.apply_list(
                    q,
                    &eb,
                    &key,
                    true,
                    raw,
                    c.em,
                    c.dm,
                    Some(c.lvl),
                    Some(c.by),
                    at,
                );
            }
        }
        // sub-pieces play where it hit: an area piece at its centre, a single piece on the one it hit (else on the spot)
        if !l.hits.is_empty() {
            let place = if l.aoe {
                anchor
            } else {
                vs.first().map(|&u| Anchor::Unit(u)).unwrap_or(anchor)
            };
            for h in pick_hits(&l.hits, &mut self.rng) {
                self.pending.push(Pending {
                    flight: 0,
                    at: now,
                    cast: c.clone(),
                    job: Job::Layer {
                        layer: Rc::new(h),
                        anchor: place,
                    },
                });
            }
        }
    }

    /// A skill's own effects on hit (`fx`: poison, slow, flinch, stun, frost, resdown): the chance is the skill's, the
    /// strength and length are the level's.
    fn skill_fx(&mut self, c: &Cast, q: usize, raw: f64) {
        for (k, stat) in [
            ("poison", "poison"),
            ("slow", "move"),
            ("flinch", "flinch"),
            ("stun", "paralyze"),
            ("frost", "frost"),
            ("resdown", "res"),
        ] {
            let e = c.k.fx.get(k);
            if e.get("on").truthy() {
                let typ = if stat == "res" {
                    e.get("type").str_or("phys")
                } else {
                    String::new()
                };
                self.status_hit(c, q, stat, &typ, e.get("chance").f(100.0), raw);
            }
        }
    }

    /// One debuff of the cast's level on a unit, at a chance.
    fn status_hit(&mut self, c: &Cast, q: usize, stat: &str, typ: &str, chance: f64, raw: f64) {
        let mut b = Fx::new(
            match stat {
                "slow" => "move",
                "stun" => "paralyze",
                s => s,
            },
            1.0,
            1.0,
        );
        b.chance = chance;
        if !typ.is_empty() {
            b.typ = typ.into();
        }
        let at = (self.units[q].x, self.units[q].y);
        self.apply_list(
            q,
            &[b],
            &c.key,
            true,
            raw,
            1.0,
            1.0,
            Some(c.lvl),
            Some(c.by),
            at,
        );
    }

    /// The friend part of a piece: heals (share % of a hit) and buffs friends in its area (or one friend).
    fn friend(&mut self, c: &Rc<Cast>, l: &Layer, anchor: Anchor) {
        let Some(f) = l.friend.clone() else { return };
        let team = self.units[c.by].team;
        let at = self.pos(anchor);
        let mut who: Vec<usize> = if f.single {
            match anchor {
                Anchor::Unit(u) if self.units[u].team == team && self.units[u].alive() => vec![u],
                _ => self
                    .hurt_mate(c.by)
                    .map(|m| vec![m])
                    .unwrap_or_else(|| vec![c.by]),
            }
        } else {
            self.mates(team)
                .into_iter()
                .filter(|&m| gdist(at, (self.units[m].x, self.units[m].y)) <= f.radius + 30.0)
                .collect()
        };
        if who.is_empty() && matches!(anchor, Anchor::Unit(u) if u == c.by) {
            who.push(c.by);
        }
        for q in who {
            if f.share > 0.0 {
                let by = &self.units[c.by];
                let amt = (if self.skill_power {
                    by.skill_power()
                } else {
                    by.hs.matk
                }) * c.power
                    / 100.0
                    * c.lvm
                    * f.share
                    / 100.0
                    * (0.9 + self.rng.next() * 0.2);
                self.heal(q, amt, c.by);
            }
            if !f.buffs.is_empty() {
                let key = format!("{}|{}|f", c.key, l.piece);
                self.apply_list(
                    q,
                    &f.buffs,
                    &key,
                    false,
                    0.0,
                    c.em,
                    c.dm,
                    None,
                    Some(c.by),
                    at,
                );
            }
        }
    }

    /// Brings a beast or NPC onto the caster's side (the page's `summonUnit`): stats are % of the summoner's.
    fn summon(&mut self, c: &Rc<Cast>, l: &Layer, i: u32) {
        let Some(sm) = &l.summon else { return };
        let own = c.by;
        if !self.units[own].alive() {
            return;
        }
        let a = sm.ally.clone();
        let now = self.t;
        let key = format!("{}|{}", a.get("name").s(), a.get("p").s());
        // one hero keeps at most `max` of this beast; the oldest goes
        let mut mine: Vec<usize> = (0..self.units.len())
            .filter(|&j| {
                self.units[j].summon
                    && self.units[j].owner == Some(own)
                    && self.units[j].ally_key == key
                    && self.units[j].alive()
            })
            .collect();
        mine.sort_by(|x, y| {
            self.units[*x]
                .born
                .partial_cmp(&self.units[*y].born)
                .unwrap()
        });
        // a turbo repeat fills free places only: it never replaces the beasts its own cast just called
        if c.repeat && mine.len() >= a.get("max").f(2.0).max(1.0) as usize {
            return;
        }
        while mine.len() >= a.get("max").f(2.0).max(1.0) as usize {
            let o = mine.remove(0);
            self.units[o].die(now);
        }
        let base = self.units[own].hs.clone();
        let s = sm.strength;
        let pc = |v: f64, k: &str| {
            v * a.get(k).f(match k {
                "hp" => 60.0,
                "atk" | "def" => 50.0,
                "move" => 110.0,
                _ => 100.0,
            }) / 100.0
                * if k == "hp" || k == "atk" { s } else { 1.0 }
        };
        let look = a.get("p").str_or("B01");
        let beast = look.starts_with('B');
        let basic_id = a.get("basic").str_or("melee");
        let basic = if basic_id != "melee" {
            self.skill(&basic_id)
        } else {
            None
        };
        let melee_r = if beast {
            (self
                .data
                .pieces
                .get(&look)
                .map(|p| p.frame_w)
                .unwrap_or(80.0)
                * 0.42)
                .max(34.0)
        } else {
            60.0
        };
        let reach = if a.get("reach").f(0.0) > 0.0 {
            a.get("reach").f(0.0)
        } else if basic.is_some() {
            BASIC_RANGE
        } else {
            melee_r
        };
        let hs = HeroStats {
            hp: pc(base.hp, "hp").max(1.0),
            patk: pc(base.patk, "atk"),
            matk: pc(base.matk, "atk"),
            pres: pc(base.pres, "def").min(75.0),
            mres: pc(base.mres, "def").min(75.0),
            mv: pc(base.mv, "move"),
            aspd: pc(base.aspd, "aspd").max(0.2),
            range: reach,
            hpr: pc(base.hpr, "hp"),
            ..base.clone()
        };
        let slots = self.ally_skills(&a, own, c.tier, now);
        let (ox, oy) = (self.units[own].x, self.units[own].y);
        let fw = c
            .main
            .map(|m| if self.units[m].x >= ox { 1.0 } else { -1.0 })
            .unwrap_or(if self.units[own].team == 'B' {
                -1.0
            } else {
                1.0
            });
        let side = (if i % 2 == 1 { 1.0 } else { -1.0 }) * ((i as f64) / 2.0).ceil() * 34.0;
        let team = self.units[own].team;
        let id = format!("{}·{}", self.units[own].id, a.get("name").s());
        let nfx = a.get("nfx");
        let tint = ally_tint(&a, &l.raw);
        self.units.push(Unit {
            id,
            name: a.get("name").str_or("Beast"),
            team,
            slot: 0,
            race: self.units[own].race.clone(),
            lv: self.units[own].lv,
            pt: self.units[own].pt,
            hs: hs.clone(),
            look,
            x: ox + 46.0 * fw,
            y: oy + side + if i == 0 { 8.0 } else { 0.0 },
            face: if fw > 0.0 { 0.0 } else { std::f64::consts::PI },
            hp: hs.hp,
            max: hs.hp.round(),
            base_max: hs.hp.round(),
            mp: hs.mp,
            mp_max: hs.mp.round().max(1.0),
            skills: slots,
            state: State::Stand,
            st: now,
            st0: -1e9,
            next: now + 400.0,
            fx: Status::default(),
            stat: UnitStats::default(),
            last_by: None,
            kill_counted: false,
            summon: true,
            owner: Some(own),
            ally_key: key,
            tint,
            born: now,
            next_cast: 0.0,
            basic,
            nfx_debuffs: skill::fx_list(nfx.get("debuffs")),
            lvl: c.lvl,
            nfx_buffs: skill::fx_list(nfx.get("buffs")),
            melee_r,
            tag: String::new(),
        });
        let j = self.units.len() - 1;
        self.ev("summon", own, j, 0.0, a.get("name").s());
    }

    /// A beast's skills: its bite first (with its effect), then its 4 slots ("@owner" = the summoner's skill in that
    /// slot, at T1 — or T2 when summoned by a T3/T4 cast; a skill id at its own level).
    fn ally_skills(&mut self, a: &Value, own: usize, lv: usize, now: f64) -> Vec<Slot> {
        let mut out = Vec::new();
        let bite = a.get("bite");
        if bite.get("id").is_set() {
            if let Some(k) = self.skill(bite.get("id").s()) {
                let mut kk = (*k).clone();
                let fx = bite_fx(bite.get("fx").s());
                if !fx.is_empty() {
                    fn set(ls: &mut [Layer], fx: &[Fx]) {
                        for l in ls.iter_mut() {
                            l.debuffs = Debuffs::Own(fx.to_vec());
                            let mut hs: Vec<Layer> = l.hits.iter().map(|h| h.0.clone()).collect();
                            set(&mut hs, fx);
                            for (x, h) in l.hits.iter_mut().zip(hs) {
                                x.0 = h;
                            }
                            for d in l.drops.iter_mut() {
                                set(std::slice::from_mut(&mut d.layer), fx);
                            }
                            for r in l.rides.iter_mut() {
                                set(std::slice::from_mut(r), fx);
                            }
                        }
                    }
                    set(&mut kk.tiers[0], &fx);
                }
                let far = kk.tiers[0]
                    .iter()
                    .any(|l| l.mv == "fly" || l.aim == Aim::NearE);
                if far {
                    if kk.range <= 0.0 {
                        kk.range = BITE_RANGE;
                    }
                    kk.melee = false;
                } else {
                    kk.melee = true;
                }
                kk.name = format!("{} · {}", kk.name, bite.get("fx").s());
                out.push(Slot {
                    k: Rc::new(kk),
                    tier: 0,
                    ready: now + 500.0,
                    mp: 0.0,
                    m_dmg: 1.0,
                    m_cd: 1.0,
                    m_em: 1.0,
                    m_dm: 1.0,
                    lvl: lv.min(3),
                    bite: true,
                    cd: Some(bite.get("cd").f(BITE_CD)),
                    active_until: 0.0,
                    last_cast: 0.0,
                });
            }
        }
        let owner_skills: Vec<Rc<Skill>> = self.units[own]
            .skills
            .iter()
            .filter(|s| !s.bite && !s.k.tiers.iter().flatten().any(|l| l.summon.is_some()))
            .map(|s| s.k.clone())
            .collect();
        let rule = if lv >= 2 { 1 } else { 0 };
        let slots = a.get("skills");
        let list: Vec<Value> = if slots.arr().is_empty() {
            (0..4)
                .map(|_| crate::json::obj(vec![("id", st("@owner")), ("t", num(-2.0))]))
                .collect()
        } else {
            slots.arr().to_vec()
        };
        for (si, x) in list.iter().take(4).enumerate() {
            let id = x.get("id").s();
            if id.is_empty() {
                continue;
            }
            let k = if id == "@owner" {
                owner_skills.get(si).cloned()
            } else {
                self.skill(id)
            };
            let Some(k) = k else { continue };
            let t = x.get("t").f(-2.0);
            let want = if t == -2.0 || (id == "@owner" && !x.get("t").is_set()) {
                rule
            } else if t >= 0.0 {
                t as usize
            } else {
                lv
            };
            let tier = if k.typ == "combo" {
                if k.tiers[0].is_empty() {
                    continue;
                }
                0
            } else {
                match k.level_for(want) {
                    Some(v) => v,
                    None => continue,
                }
            };
            out.push(Slot {
                mp: k.mp[tier],
                k,
                tier,
                ready: now + 600.0 + out.len() as f64 * 500.0,
                m_dmg: 1.0,
                m_cd: 1.0,
                m_em: 1.0,
                m_dm: 1.0,
                lvl: want.min(3),
                bite: false,
                cd: None,
                active_until: 0.0,
                last_cast: 0.0,
            });
        }
        out
    }

    /// A snapshot of the stage as JSON (positions, HP, MP, state, statuses) for a renderer or a quiz screen.
    pub fn snapshot(&self) -> Value {
        Value::Arr(
            self.units
                .iter()
                .map(|u| {
                    obj(vec![
                        ("id", st(&u.id)),
                        ("name", st(&u.name)),
                        ("team", st(&u.team.to_string())),
                        ("summon", Value::Bool(u.summon)),
                        ("look", st(&u.look)),
                        ("race", st(&u.race)),
                        ("lv", num(u.lv)),
                        ("x", num(u.x.round())),
                        ("y", num(u.y.round())),
                        ("hp", num(u.hp.max(0.0).round())),
                        ("max", num(u.max)),
                        ("mp", num(u.mp.round())),
                        ("mpMax", num(u.mp_max)),
                        ("alive", Value::Bool(u.alive())),
                        (
                            "state",
                            st(match u.state {
                                State::Stand => "stand",
                                State::Run => "run",
                                State::Atk => "atk",
                                State::Hurt => "hurt",
                                State::Die => "die",
                            }),
                        ),
                        (
                            "buffs",
                            Value::Arr(
                                u.fx.buffs
                                    .iter()
                                    .filter(|b| self.t < b.until)
                                    .map(|b| {
                                        obj(vec![
                                            ("stat", st(&b.stat)),
                                            ("val", num(b.val)),
                                            (
                                                "left",
                                                num(((b.until - self.t) / 100.0).round() / 10.0),
                                            ),
                                        ])
                                    })
                                    .collect(),
                            ),
                        ),
                        ("stun", Value::Bool(u.stunned(self.t))),
                        ("poisoned", Value::Bool(!u.fx.poison.is_empty())),
                        (
                            "skills",
                            Value::Arr(
                                u.skills
                                    .iter()
                                    .map(|s| {
                                        obj(vec![
                                            ("id", st(&s.k.id)),
                                            ("tier", num(s.tier as f64)),
                                            ("ready", Value::Bool(self.t >= s.ready)),
                                        ])
                                    })
                                    .collect(),
                            ),
                        ),
                        (
                            "stat",
                            obj(vec![
                                ("dmg", num(u.stat.dmg.round())),
                                ("heal", num(u.stat.heal.round())),
                                ("taken", num(u.stat.taken.round())),
                                ("casts", num(u.stat.casts as f64)),
                                ("attacks", num(u.stat.attacks as f64)),
                                ("kills", num(u.stat.kills as f64)),
                            ]),
                        ),
                    ])
                })
                .collect(),
        )
    }
    /// Events since index `from` as JSON.
    pub fn events_json(&self, from: usize) -> Value {
        Value::Arr(
            self.events[from.min(self.events.len())..]
                .iter()
                .map(|e| {
                    obj(vec![
                        ("t", num(e.t.round())),
                        ("kind", st(e.kind)),
                        ("from", st(&self.units[e.from].id)),
                        ("to", st(&self.units[e.to].id)),
                        ("amt", num((e.amt * 10.0).round() / 10.0)),
                        ("what", st(&e.what)),
                    ])
                })
                .collect(),
        )
    }
}

fn seg_dist(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
    let (ax, ay, bx, by, px, py) = (a.0, a.1 * 2.0, b.0, b.1 * 2.0, p.0, p.1 * 2.0);
    let (dx, dy) = (bx - ax, by - ay);
    let l2 = dx * dx + dy * dy;
    let t = if l2 > 0.0 {
        (((px - ax) * dx + (py - ay) * dy) / l2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    ((ax + t * dx - px).powi(2) + (ay + t * dy - py).powi(2)).sqrt()
}

/// Which sub-pieces happen at one impact: each by its chance, one per exclusive group.
fn pick_hits(list: &[(Layer, f64, String)], rng: &mut Rng) -> Vec<Layer> {
    let mut on = vec![false; list.len()];
    let mut groups: Vec<String> = vec![];
    for (i, (_, c, g)) in list.iter().enumerate() {
        if g.is_empty() {
            on[i] = *c >= 100.0 || rng.next() * 100.0 < *c;
        } else if !groups.contains(g) {
            groups.push(g.clone());
        }
    }
    for g in groups {
        let ms: Vec<usize> = (0..list.len()).filter(|&i| &list[i].2 == &g).collect();
        let tot: f64 = ms.iter().map(|&i| list[i].1).sum();
        let mut r = rng.next() * tot.max(100.0);
        for i in ms {
            if r < list[i].1 {
                on[i] = true;
                break;
            }
            r -= list[i].1;
        }
    }
    list.iter()
        .zip(on)
        .filter(|x| x.1)
        .map(|x| x.0 .0.clone())
        .collect()
}

/// A beast's bite effect (the page's `BITE_FX`).
pub fn bite_fx(k: &str) -> Vec<Fx> {
    let f = |s: &str, v: f64, secs: f64| Fx::new(s, v, secs);
    match k {
        "poison" => vec![f("poison", 100.0, 6.0)],
        "frost" => vec![f("frost", 50.0, 5.0), f("aspd", -20.0, 5.0)],
        "slow" => vec![f("move", -30.0, 4.0)],
        "root" => vec![f("root", 1.0, 1.5)],
        "paralyze" => vec![f("paralyze", 1.0, 1.0)],
        "flinch" => vec![f("flinch", 1.0, 0.33)],
        "burn" => vec![
            Fx {
                typ: "fire".into(),
                ..f("res", -20.0, 5.0)
            },
            f("poison", 40.0, 4.0),
        ],
        "weaken" => vec![
            f("dmg", -15.0, 5.0),
            Fx {
                typ: "all".into(),
                ..f("res", -10.0, 5.0)
            },
        ],
        _ => vec![],
    }
}
fn cast_gap(u: &Unit) -> f64 {
    (2.0 * 1000.0 / u.hs.aspd.max(0.2)).max(1200.0)
}
fn combat_sl_tier(sl: f64) -> usize {
    crate::game::sl_tier(sl) as usize
}
/// Team-game skill level multipliers: (damage, cooldown, MP, effect strength, effect length).
pub fn sl_mults(sl: f64) -> (f64, f64, f64, f64, f64) {
    use crate::game::*;
    (sl_dmg(sl), sl_cd(sl), sl_mp(sl), sl_em(sl), sl_dm(sl))
}
