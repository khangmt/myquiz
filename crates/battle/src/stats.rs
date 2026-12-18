//! Hero stats from race, level (1–100) and attribute points (Lực / Trí / Mẫn), from `heroes.json`.
//! stat = (base + growth × (level − 1)) × Π over attributes (1 + percent/100 × points); resists capped at 75, crit at 100.

use crate::data::Data;

#[derive(Clone, Debug, Default)]
pub struct HeroStats {
    pub crit: f64,
    pub critd: f64,
    pub hp: f64,
    pub hpr: f64,
    pub pres: f64,
    pub patk: f64,
    pub mp: f64,
    pub mpr: f64,
    pub mres: f64,
    pub matk: f64,
    pub range: f64,
    pub mv: f64,
    pub aspd: f64,
}

/// Attribute points: str (Lực), int (Trí), agi (Mẫn).
#[derive(Clone, Copy, Debug, Default)]
pub struct Points {
    pub str_: f64,
    pub int: f64,
    pub agi: f64,
}

impl HeroStats {
    pub fn get(&self, k: &str) -> f64 {
        match k {
            "crit" => self.crit,
            "critd" => self.critd,
            "hp" => self.hp,
            "hpr" => self.hpr,
            "pres" => self.pres,
            "patk" => self.patk,
            "mp" => self.mp,
            "mpr" => self.mpr,
            "mres" => self.mres,
            "matk" => self.matk,
            "range" => self.range,
            "move" => self.mv,
            "aspd" => self.aspd,
            _ => 0.0,
        }
    }
    fn set(&mut self, k: &str, v: f64) {
        match k {
            "crit" => self.crit = v,
            "critd" => self.critd = v,
            "hp" => self.hp = v,
            "hpr" => self.hpr = v,
            "pres" => self.pres = v,
            "patk" => self.patk = v,
            "mp" => self.mp = v,
            "mpr" => self.mpr = v,
            "mres" => self.mres = v,
            "matk" => self.matk = v,
            "range" => self.range = v,
            "move" => self.mv = v,
            "aspd" => self.aspd = v,
            _ => {}
        }
    }
}

/// The race ids in `heroes.json` (nhan, linh, thu, tien).
pub fn races(d: &Data) -> Vec<String> {
    d.heroes
        .get("races")
        .obj()
        .iter()
        .map(|(k, _)| k.clone())
        .collect()
}

/// A hero's stats (the page's `heroStats`).
pub fn hero_stats(d: &Data, race: &str, lv: f64, pt: Points) -> HeroStats {
    let races = d.heroes.get("races");
    let r = if races.get(race).is_null() {
        races.get("nhan")
    } else {
        races.get(race)
    };
    let base = [r.get("base_and_growth"), r.get("base"), r.get("b")]
        .into_iter()
        .find(|x| !x.is_null())
        .unwrap_or(r.get("b"));
    let l = lv.clamp(1.0, 100.0).floor();
    let mut o = HeroStats::default();
    for (k, v) in base.obj() {
        let (b, g) = if v.arr().len() >= 2 {
            (v.idx(0).f(0.0), v.idx(1).f(0.0))
        } else {
            (v.get("base").f(0.0), v.get("growth").f(0.0))
        };
        o.set(k, b + g * (l - 1.0));
    }
    let attrs = d.heroes.get("attributes");
    for (a, pts) in [("str", pt.str_), ("int", pt.int), ("agi", pt.agi)] {
        for (k, pc) in attrs.get(a).get("stats").obj() {
            let cur = o.get(k);
            o.set(k, cur * (1.0 + pc.f(0.0) / 100.0 * pts));
        }
    }
    o.pres = o.pres.min(75.0);
    o.mres = o.mres.min(75.0);
    o.crit = o.crit.min(100.0);
    o
}

/// The base attacks-per-second of a race at a level (cooldowns recover faster above it).
pub fn race_aspd(d: &Data, race: &str, lv: f64) -> f64 {
    let s = hero_stats(d, race, lv, Points::default());
    s.aspd
}
/// The base cast range of a race at a level (a skill's own range scales with the hero's range against this).
pub fn race_range(d: &Data, race: &str, lv: f64) -> f64 {
    let s = hero_stats(d, race, lv, Points::default());
    s.range
}
/// The skill level (T index 0–3) a hero of this level uses: T2 at 25, T3 at 50, T4 at 75.
pub fn tier_for_level(lv: f64) -> usize {
    if lv >= 75.0 {
        3
    } else if lv >= 50.0 {
        2
    } else if lv >= 25.0 {
        1
    } else {
        0
    }
}
