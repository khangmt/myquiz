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
    /// A debuff with a level: the ones of a stat add up to a cap (see [`crate::debuff`]).
    pub leveled: bool,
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
    /// When the stun (root) running now began, without a break, and until when no new one works.
    pub stun_from: f64,
    pub stun_rest: f64,
    pub root_from: f64,
    pub root_rest: f64,
    pub poison: Vec<Poison>,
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
    /// The level of its debuffs (0-3 = T1-T4).
    pub lvl: usize,
    /// A beast's bite (its own cooldown, no MP).
    pub bite: bool,
    pub cd: Option<f64>,
    pub active_until: f64,
    /// When it was last cast, ms (0 = not yet).
    pub last_cast: f64,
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
    /// The debuff level of a beast's normal hits: the level of the cast that called it.
    pub lvl: usize,
    pub melee_r: f64,
    /// Free tag for the caller (the team game puts "player:hero" here).
    pub tag: String,
}

impl Unit {
    pub fn alive(&self) -> bool {
        self.state != State::Die
    }
    /// Sum of a stat's active buffs and debuffs (for res: those of that class or "all"). Debuffs with a level take away
    /// at most their cap together.
    pub fn buff_sum(&self, stat: &str, now: f64, typ: &str) -> f64 {
        let (mut sum, mut down) = (0.0, 0.0);
        for b in &self.fx.buffs {
            if b.stat == stat && now < b.until && (stat != "res" || b.typ == "all" || b.typ == typ)
            {
                if b.leveled {
                    down += b.val;
                } else {
                    sum += b.val;
                }
            }
        }
        if down < 0.0 {
            down = down.max(-crate::debuff::cap(stat));
        }
        sum + down
    }
    /// Battle Mode's Skill Power: physical and magic attack count half each.
    pub fn skill_power(&self) -> f64 {
        (self.hs.patk + self.hs.matk) / 2.0
    }
    /// Resistance to a class (phys, ice, fire, light, poison): physical uses pres, the rest mres; plus buffs and debuffs, capped.
    pub fn res(&self, class: &str, now: f64) -> f64 {
        let base = if class == "phys" {
            self.hs.pres
        } else {
            self.hs.mres
        };
        crate::combat::resist(base + self.buff_sum("res", now, class), 0.0)
    }
    /// Move speed multiplier: root stops, move buffs and slows change it.
    pub fn slow_mult(&self, now: f64) -> f64 {
        if self.buff_sum("root", now, "") != 0.0 {
            return 0.0;
        }
        (1.0 + self.buff_sum("move", now, "") / 100.0).max(0.1)
    }
    /// What frost leaves of regeneration (1 = all of it).
    pub fn frost_left(&self, now: f64) -> f64 {
        (1.0 + self.buff_sum("frost", now, "") / 100.0).max(0.0)
    }
    /// Healing received in %: frost and "healing received" debuffs together leave at least a fifth of it.
    pub fn heal_eff(&self, now: f64) -> f64 {
        let down = self.buff_sum("frost", now, "");
        let e = 100.0 + self.buff_sum("healin", now, "") + down;
        e.max(if down < 0.0 {
            100.0 - crate::debuff::cap("frost")
        } else {
            0.0
        })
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
    /// A stun from a fight: ends with the longest one, and `stun_max` seconds without a break give a rest from stuns.
    /// Returns whether it took hold.
    pub fn stun_hit(&mut self, secs: f64, kind: &str, now: f64) -> bool {
        let t = crate::debuff::table();
        if now >= self.fx.stun {
            if now < self.fx.stun_rest {
                return false;
            }
            self.fx.stun_from = now;
        }
        let end = self.fx.stun_from + t.stun_max * 1000.0;
        let until = (now + secs * 1000.0).min(end);
        if until <= now {
            return false;
        }
        self.set_stun((until - now) / 1000.0, kind, now);
        if until >= end {
            self.fx.stun_rest = end + t.rest * 1000.0;
        }
        true
    }
    /// Poisons a unit. The same poison (`key`) is renewed: full length, the stronger of the two, and its next tick stays
    /// due, so many quick hits never hold the damage back.
    pub fn poison_hit(
        &mut self,
        key: String,
        per: f64,
        ticks: u32,
        int: f64,
        now: f64,
        by: Option<usize>,
    ) {
        let mut p = Poison {
            key,
            per,
            left: ticks,
            int,
            next: now + int,
            by,
        };
        if let Some(i) = self.fx.poison.iter().position(|x| x.key == p.key) {
            let old = self.fx.poison.remove(i);
            p.next = p.next.min(old.next);
            if old.per > per {
                p.per = old.per;
                p.by = old.by;
            }
        }
        self.fx.poison.push(p);
    }
    /// Until when a root landing now holds (the same rule with `root_max`); `None`: it does not take hold.
    pub fn root_hit(&mut self, secs: f64, now: f64) -> Option<f64> {
        let t = crate::debuff::table();
        if self.buff_sum("root", now, "") == 0.0 {
            if now < self.fx.root_rest {
                return None;
            }
            self.fx.root_from = now;
        }
        let end = self.fx.root_from + t.root_max * 1000.0;
        let until = (now + secs * 1000.0).min(end);
        if until >= end {
            self.fx.root_rest = end + t.rest * 1000.0;
        }
        (until > now).then_some(until)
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
