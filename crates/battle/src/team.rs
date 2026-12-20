//! The team game (autochess): players buy skills from a shop, put up to 3 on each hero, and their heroes fight
//! on their own each turn. This module holds a player's state and the turn rules; the battle itself is `arena`.
//!
//! A turn:
//! 1. **Shop.** Each player sees `shop_n` skills, drawn from the pool with a seed made of the room code, the player
//!    id, the turn and how many times they rerolled (`shop`), so a server and every client agree without talking.
//!    Buying (at most `buy_max` a turn) costs 2–4 gold (`costs`); buying a skill you own raises its level (max 10).
//!    Levels 1/3/6/10 open T1/T2/T3/T4; inside a T each level adds damage, cuts the cooldown, etc. (`game::sl_*`).
//!    Selling gives back 60 % of cost × level. A new shop costs `reroll` gold.
//! 2. **Setup.** Each hero has 3 skill slots and attribute points (one per level: str / int / agi).
//! 3. **Battle.** All players of side A against all of side B (`battle`), at most `battle_secs`.
//! 4. **Settle** (`settle`): the losing side loses 5 + 2 × heroes still standing on the winning side of its life;
//!    every player gets income + interest (1 per 10 gold, at most `interest_max`) + win or battle gold; every hero
//!    gets `turn_exp` + for each kill `kill_exp` + 2 × the victim's level, and levels up (`game::gain_exp`).
//! The game ends when a side's life reaches 0 or after `turns` turns.

use crate::arena::{Arena, HeroSpec, Outcome, SkillPick};
use crate::data::Data;
use crate::game;
use crate::json::{num, obj, st, Value};
use crate::skill;
use crate::stats::Points;
use std::collections::BTreeMap;

#[derive(Clone, Debug)]
pub struct Config {
    pub heroes: usize,
    pub shop_n: usize,
    pub buy_max: u32,
    pub start_gold: f64,
    pub turns: u32,
    pub life: f64,
    pub income: f64,
    pub win_gold: f64,
    pub lose_gold: f64,
    pub interest_max: f64,
    pub reroll: f64,
    pub turn_exp: f64,
    pub kill_exp: f64,
    pub battle_secs: f64,
}
impl Config {
    pub fn from_data(d: &Data) -> Config {
        let g = &d.game;
        Config {
            heroes: g.get("heroes").f(3.0) as usize,
            shop_n: g.get("shopN").f(5.0) as usize,
            buy_max: g.get("buyMax").f(3.0) as u32,
            start_gold: g.get("startGold").f(10.0),
            turns: g.get("turns").f(12.0) as u32,
            life: g.get("life").f(100.0),
            income: g.get("income").f(5.0),
            win_gold: g.get("winGold").f(2.0),
            lose_gold: g.get("loseGold").f(1.0),
            interest_max: g.get("interestMax").f(3.0),
            reroll: g.get("reroll").f(2.0),
            turn_exp: g.get("turnExp").f(30.0),
            kill_exp: g.get("killExp").f(20.0),
            battle_secs: g.get("battleSecs").f(90.0),
        }
    }
}

#[derive(Clone, Debug)]
pub struct TeamHero {
    pub race: String,
    pub lv: f64,
    pub exp: f64,
    pub pt: Points,
    pub look: String,
    /// Skill ids in the 3 slots ("" = empty).
    pub slots: [String; 3],
    pub kills: u32,
}
impl TeamHero {
    pub fn free_points(&self) -> f64 {
        self.lv - (self.pt.str_ + self.pt.int + self.pt.agi)
    }
}

#[derive(Clone, Debug)]
pub struct Player {
    pub pid: String,
    pub name: String,
    pub side: char,
    pub gold: f64,
    /// Owned skills and their level 1–10.
    pub skills: BTreeMap<String, u32>,
    pub heroes: Vec<TeamHero>,
    pub bought: u32,
    pub rolls: u32,
    pub shop: Vec<String>,
}

impl Player {
    pub fn new(cfg: &Config, d: &Data, pid: &str, name: &str, side: char, seed: u64) -> Player {
        let races = crate::stats::races(d);
        let mut r = crate::rng::Rng::from_text(&format!("{pid}|{seed}|heroes"));
        let heroes = (0..cfg.heroes)
            .map(|_| TeamHero {
                race: races[r.int(0, races.len() as i64 - 1) as usize].clone(),
                lv: 1.0,
                exp: 0.0,
                pt: Points::default(),
                look: String::new(),
                slots: Default::default(),
                kills: 0,
            })
            .collect();
        Player {
            pid: pid.into(),
            name: name.into(),
            side,
            gold: cfg.start_gold,
            skills: BTreeMap::new(),
            heroes,
            bought: 0,
            rolls: 0,
            shop: vec![],
        }
    }
    /// Draws this turn's shop.
    pub fn roll_shop(&mut self, d: &Data, cfg: &Config, code: &str, turn: u32) {
        let pool = d.arena_skills();
        let p: Vec<&str> = pool.iter().map(|s| s.as_str()).collect();
        self.shop = game::shop_roll(code, &self.pid, turn, self.rolls, &p, cfg.shop_n)
            .into_iter()
            .map(String::from)
            .collect();
    }
    pub fn buy(&mut self, d: &Data, cfg: &Config, id: &str) -> Result<u32, String> {
        if !self.shop.iter().any(|x| x == id) {
            return Err(format!("{id} is not in the shop"));
        }
        if self.bought >= cfg.buy_max {
            return Err(format!("you can buy {} skills a turn", cfg.buy_max));
        }
        let lv = self.skills.get(id).copied().unwrap_or(0);
        if lv >= 10 {
            return Err("already level 10".into());
        }
        let c = costs(d).get(id).copied().unwrap_or(3.0);
        if self.gold < c {
            return Err(format!("not enough gold: {c} needed"));
        }
        self.gold -= c;
        self.skills.insert(id.into(), lv + 1);
        self.bought += 1;
        for x in self.shop.iter_mut() {
            if x == id {
                x.clear();
            }
        }
        Ok(lv + 1)
    }
    pub fn sell(&mut self, d: &Data, id: &str) -> Result<f64, String> {
        let lv = self.skills.remove(id).ok_or("not owned")?;
        let g = game::sell_value(costs(d).get(id).copied().unwrap_or(3.0), lv as f64);
        self.gold += g;
        for h in self.heroes.iter_mut() {
            for s in h.slots.iter_mut() {
                if s == id {
                    s.clear();
                }
            }
        }
        Ok(g)
    }
    pub fn reroll(&mut self, d: &Data, cfg: &Config, code: &str, turn: u32) -> Result<(), String> {
        if self.gold < cfg.reroll {
            return Err(format!("a new shop costs {} gold", cfg.reroll));
        }
        self.gold -= cfg.reroll;
        self.rolls += 1;
        self.roll_shop(d, cfg, code, turn);
        Ok(())
    }
    /// Puts an owned skill in a hero's slot (one skill can sit on one hero only).
    pub fn equip(&mut self, hero: usize, slot: usize, id: &str) -> Result<(), String> {
        if !id.is_empty() && !self.skills.contains_key(id) {
            return Err("not owned".into());
        }
        for h in self.heroes.iter_mut() {
            for s in h.slots.iter_mut() {
                if s == id {
                    s.clear();
                }
            }
        }
        let h = self.heroes.get_mut(hero).ok_or("no such hero")?;
        *h.slots.get_mut(slot).ok_or("slots are 0–2")? = id.into();
        Ok(())
    }
    /// The heroes as arena specs; each is tagged "pid:index" so kills come back to it.
    pub fn hero_specs(&self) -> Vec<HeroSpec> {
        self.heroes
            .iter()
            .enumerate()
            .map(|(i, h)| HeroSpec {
                name: format!("{} {}", self.name, i + 1),
                race: h.race.clone(),
                level: h.lv,
                points: Some(h.pt),
                look: h.look.clone(),
                tag: format!("{}:{}", self.pid, i),
                skills: h
                    .slots
                    .iter()
                    .filter(|s| !s.is_empty())
                    .map(|s| SkillPick {
                        id: s.clone(),
                        tier: None,
                        skill_level: Some(*self.skills.get(s).unwrap_or(&1) as f64),
                    })
                    .collect(),
            })
            .collect()
    }
}

/// Prices: support skills 3 gold; attack skills by strength (power × damage at their top level): weakest 40 % 2, next 40 % 3, top 20 % 4.
pub fn costs(d: &Data) -> BTreeMap<String, f64> {
    let mut c = BTreeMap::new();
    let mut att = vec![];
    for id in d.arena_skills() {
        let Some(k) = skill::compile(d, &id) else {
            continue;
        };
        if k.typ != "attack" {
            c.insert(id, 3.0);
            continue;
        }
        let t = (0..4).rev().find(|&t| !k.tiers[t].is_empty()).unwrap_or(0);
        let f = skill::damage_factor(&k.tiers[t]);
        att.push((id, k.power * if f > 0.0 { f } else { 1.0 }));
    }
    att.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
    let n = att.len().max(1) as f64;
    for (i, (id, _)) in att.into_iter().enumerate() {
        let q = i as f64 / n;
        c.insert(
            id,
            if q < 0.4 {
                2.0
            } else if q < 0.8 {
                3.0
            } else {
                4.0
            },
        );
    }
    c
}

/// One turn's battle: every player's heroes on their side.
pub fn battle<'d>(
    d: &'d Data,
    cfg: &Config,
    seed: u64,
    players: &[&Player],
) -> (Outcome, Arena<'d>) {
    let mut ar = Arena::new(d, seed);
    for side in ['A', 'B'] {
        let hs: Vec<HeroSpec> = players
            .iter()
            .filter(|p| p.side == side)
            .flat_map(|p| p.hero_specs())
            .collect();
        ar.add_team(side, &hs);
    }
    let o = ar.run(cfg.battle_secs * 1000.0);
    (o, ar)
}

/// Applies a battle's result: life, gold, experience. Returns the life each side lost.
pub fn settle(
    cfg: &Config,
    o: &Outcome,
    life: &mut BTreeMap<char, f64>,
    players: &mut [Player],
) -> BTreeMap<char, f64> {
    let mut loss: BTreeMap<char, f64> = [('A', 0.0), ('B', 0.0)].into();
    if o.winner == "A" || o.winner == "B" {
        let w = o.winner.chars().next().unwrap();
        let l = if w == 'A' { 'B' } else { 'A' };
        let left = if w == 'A' {
            o.survivors_a
        } else {
            o.survivors_b
        };
        let x = game::life_loss(left as f64);
        loss.insert(l, x);
        let e = life.entry(l).or_insert(cfg.life);
        *e = (*e - x).max(0.0);
    }
    for p in players.iter_mut() {
        let win = o.winner.len() == 1 && o.winner.starts_with(p.side);
        p.gold += game::turn_gold(
            p.gold,
            if win { 1.0 } else { 0.0 },
            cfg.income,
            cfg.interest_max,
            cfg.win_gold,
            cfg.lose_gold,
        );
        for (i, h) in p.heroes.iter_mut().enumerate() {
            let tag = format!("{}:{}", p.pid, i);
            let kl: Vec<f64> = o
                .kills
                .iter()
                .filter(|k| k.0 == tag)
                .flat_map(|k| k.1.clone())
                .collect();
            let gain = cfg.turn_exp + kl.iter().map(|lv| cfg.kill_exp + 2.0 * lv).sum::<f64>();
            let (lv, ex) = game::gain_exp(h.lv, h.exp, gain);
            h.lv = lv;
            h.exp = ex;
            h.kills += kl.len() as u32;
        }
        p.bought = 0;
        p.rolls = 0;
    }
    loss
}

pub fn player_json(p: &Player) -> Value {
    obj(vec![
        ("pid", st(&p.pid)),
        ("name", st(&p.name)),
        ("side", st(&p.side.to_string())),
        ("gold", num(p.gold)),
        (
            "skills",
            obj(p
                .skills
                .iter()
                .map(|(k, v)| (k.as_str(), num(*v as f64)))
                .collect()),
        ),
        ("shop", Value::Arr(p.shop.iter().map(|s| st(s)).collect())),
        (
            "heroes",
            Value::Arr(
                p.heroes
                    .iter()
                    .map(|h| {
                        obj(vec![
                            ("race", st(&h.race)),
                            ("lv", num(h.lv)),
                            ("exp", num(h.exp)),
                            ("free_points", num(h.free_points())),
                            ("kills", num(h.kills as f64)),
                            ("slots", Value::Arr(h.slots.iter().map(|s| st(s)).collect())),
                        ])
                    })
                    .collect(),
            ),
        ),
    ])
}
