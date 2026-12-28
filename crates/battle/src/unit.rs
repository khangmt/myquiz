//! Fighters on the stage (heroes and summoned beasts) and their statuses.

use crate::json::Value;
use crate::skill::{Fx, Skill};
use crate::stats::{HeroStats, Points};
use std::rc::Rc;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum State {
    Stand,
    Run,
    Atk,
    Hurt,
    Die,
}

/// One timed buff or debuff on a unit (a stat change; root is a "root" entry).
#[derive(Clone, Debug)]
pub struct Buff {
    pub key: String,
    pub stat: String,
    pub typ: String,
    pub val: f64,
    pub until: f64,
}

/// Poison (and other damage over time): `per` damage every `int` ms, `left` ticks to go.
#[derive(Clone, Debug)]
pub struct Poison {
    pub key: String,
    pub per: f64,
    pub left: u32,
    pub int: f64,
    pub next: f64,
    pub by: Option<usize>,
}

#[derive(Clone, Debug, Default)]
pub struct Status {
    pub buffs: Vec<Buff>,
    /// Stunned until (ms) and why: flinch, paralyze, stun.
    pub stun: f64,
    pub stun_kind: String,
    /// Frost: healing and regeneration − pct % until.
    pub frost: Option<(f64, f64)>,
    pub poison: Vec<Poison>,
    /// Slow from a skill's own effect: − pct % move until.
    pub slow: Option<(f64, f64)>,
    /// Resistance lowered: (res class, pct, until).
    pub rd: Vec<(String, f64, f64)>,
    /// Pulled towards (x, y) with a strength until.
    pub pull: Option<(f64, f64, f64, f64)>,
    pub regen_at: f64,
}

/// A skill in a unit's hands.
#[derive(Clone, Debug)]
pub struct Slot {
    pub k: Rc<Skill>,
    pub tier: usize,
    pub ready: f64,
    pub mp: f64,
    /// Team-game skill level multipliers (damage, cooldown, MP, effect strength, effect length); 1 when not used.
    pub m_dmg: f64,
    pub m_cd: f64,
    pub m_em: f64,
    pub m_dm: f64,
    /// A beast's bite (its own cooldown, no MP).
    pub bite: bool,
    pub cd: Option<f64>,
    pub active_until: f64,
}

#[derive(Clone, Debug, Default)]
pub struct UnitStats {
    pub dmg: f64,
    pub heal: f64,
    pub taken: f64,
    pub healed: f64,
    pub buffs: u32,
    pub debuffs: u32,
    pub casts: u32,
    pub attacks: u32,
    pub mp_used: f64,
    pub used: [u32; 8],
    pub kills: u32,
    pub kill_lv: Vec<f64>,
    pub crits: u32,
}

#[derive(Clone, Debug)]
pub struct Unit {
    pub id: String,
    pub name: String,
    pub team: char,
    pub slot: usize,
    pub race: String,
    pub lv: f64,
    pub pt: Points,
    pub hs: HeroStats,
    pub look: String,
    pub x: f64,
    pub y: f64,
    pub face: f64,
    pub hp: f64,
    pub max: f64,
    pub base_max: f64,
    pub mp: f64,
    pub mp_max: f64,
    pub skills: Vec<Slot>,
    pub state: State,
    pub st: f64,
    pub st0: f64,
    pub next: f64,
    pub fx: Status,
    pub stat: UnitStats,
    pub last_by: Option<usize>,
    pub kill_counted: bool,
    // summoned beasts
    pub summon: bool,
    pub owner: Option<usize>,
    pub ally_key: String,
    /// A summoned ally's colour as the workshop saves it (`tint`, `tintM`…), for drawing it; Null = its own colours.
    pub tint: Value,
    pub born: f64,
    pub next_cast: f64,
    pub basic: Option<Rc<Skill>>,
    pub nfx_debuffs: Vec<Fx>,
    pub nfx_buffs: Vec<Fx>,
    pub melee_r: f64,
    /// Free tag for the caller (the team game puts "player:hero" here).
    pub tag: String,
}

impl Unit {
    pub fn alive(&self) -> bool {
        self.state != State::Die
    }
    /// Sum of a stat's active buffs and debuffs (for res: those of that class or "all").
    pub fn buff_sum(&self, stat: &str, now: f64, typ: &str) -> f64 {
        self.fx
            .buffs
            .iter()
            .filter(|b| {
                b.stat == stat && now < b.until && (stat != "res" || b.typ == "all" || b.typ == typ)
            })
            .map(|b| b.val)
            .sum()
    }
    /// Battle Mode's Skill Power: physical and magic attack count half each.
    pub fn skill_power(&self) -> f64 {
        (self.hs.patk + self.hs.matk) / 2.0
    }
    /// Resistance to a class (phys, ice, fire, light, poison): physical uses pres, the rest mres; plus buffs, minus lowering, capped.
    pub fn res(&self, class: &str, now: f64) -> f64 {
        let base = if class == "phys" {
            self.hs.pres
        } else {
            self.hs.mres
        } + self.buff_sum("res", now, class);
        let low = self
            .fx
            .rd
            .iter()
            .filter(|r| r.0 == class && now < r.2)
            .map(|r| r.1)
            .fold(0.0, f64::max);
        crate::combat::resist(base, low)
    }
    /// Move speed multiplier: root stops, slows and move buffs change it.
    pub fn slow_mult(&self, now: f64) -> f64 {
        if self.buff_sum("root", now, "") != 0.0 {
            return 0.0;
        }
        let p = self
            .fx
            .slow
            .filter(|s| now < s.1)
            .map(|s| s.0)
            .unwrap_or(0.0);
        (1.0 - p.min(90.0) / 100.0) * (1.0 + self.buff_sum("move", now, "") / 100.0).max(0.1)
    }
    pub fn heal_eff(&self, now: f64) -> f64 {
        let f = self
            .fx
            .frost
            .filter(|f| now < f.1)
            .map(|f| f.0)
            .unwrap_or(0.0);
        (100.0 + self.buff_sum("healin", now, "") - f).max(0.0)
    }
    pub fn crit(&self, now: f64) -> (f64, f64) {
        (
            (self.hs.crit + self.buff_sum("crit", now, "")).clamp(0.0, 100.0),
            (self.hs.critd + self.buff_sum("critd", now, "")).max(100.0),
        )
    }
    pub fn aspd(&self, now: f64) -> f64 {
        (self.hs.aspd * (1.0 + self.buff_sum("aspd", now, "") / 100.0)).max(0.2)
    }
    pub fn stunned(&self, now: f64) -> bool {
        self.fx.stun > now
    }
    /// Max HP follows max-HP buffs (HP keeps its share).
    pub fn sync_max(&mut self, now: f64) {
        let nm = (self.base_max * (1.0 + self.buff_sum("maxhp", now, "") / 100.0).max(0.1))
            .round()
            .max(1.0);
        if (nm - self.max).abs() >= 1.0 {
            let r = if self.max > 0.0 {
                self.hp / self.max
            } else {
                1.0
            };
            self.max = nm;
            if self.alive() {
                self.hp = (nm * r).min(nm).max(if self.hp > 0.0 { 1.0 } else { 0.0 });
            }
        }
    }
    pub fn set_stun(&mut self, secs: f64, kind: &str, now: f64) {
        let until = now + secs * 1000.0;
        if self.fx.stun <= until {
            self.fx.stun = until;
            self.fx.stun_kind = kind.into();
        }
        if self.alive() {
            self.state = State::Hurt;
            self.st = now;
        }
    }
    pub fn die(&mut self, now: f64) {
        self.hp = 0.0;
        self.state = State::Die;
        self.st = now;
        self.fx = Status::default();
    }
}

/// Ground distance on the foreshortened stage (one px up = two ground px).
pub fn gdist(a: (f64, f64), b: (f64, f64)) -> f64 {
    crate::combat::gdist(a.0 - b.0, a.1 - b.1)
}
