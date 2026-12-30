//! Debuff levels: every debuff type has four levels, one per skill level T1–T4 (`data/debuffs.json`).
//!
//! * The level sets the strength (`val`), the length (`secs`) and the chance of the effects a skill has by itself: the
//!   default debuff of a piece (`piece_chance`) and the effect of a damage type (`hit`). A chance set by hand on a piece stays.
//! * Same type and level on a target, from any skill or hero: the newest renews the running one.
//! * Same type, another level: each runs for its own time and their values add up, never past `cap`.
//! * Poison: `val` is the % of the hit dealt over `secs`; a renewal keeps the stronger of the two. `cap` is the most all
//!   poisons together deal, in % of the target's max HP per second.
//! * Flinch, paralyze, stun and root have no strength: the one that ends last counts. After `stun_max` (`root_max`)
//!   seconds without a break the target cannot be stunned (rooted) again for `rest` seconds.
//!
//! The workshop's preview has the same table (`DEBUFFS` in `web/public/skills/workshop.js`; a test compares them).

use crate::json::{self, Value};
use crate::skill::Fx;

pub struct Kind {
    pub val: [f64; 4],
    pub secs: [f64; 4],
    /// Chance (%) as the effect of a damage type; `None`: no damage type gives it.
    pub hit: Option<[f64; 4]>,
    pub cap: f64,
}
pub struct Table {
    pub piece_chance: [f64; 4],
    pub stun_max: f64,
    pub root_max: f64,
    pub rest: f64,
    kinds: Vec<(String, Kind)>,
}

fn four(v: &Value) -> Option<[f64; 4]> {
    (v.arr().len() == 4).then(|| [0, 1, 2, 3].map(|i| v.idx(i).f(0.0)))
}

pub fn table() -> &'static Table {
    static T: std::sync::OnceLock<Table> = std::sync::OnceLock::new();
    T.get_or_init(|| {
        let v = json::parse(include_str!("../data/debuffs.json")).expect("debuffs.json");
        let kind = |k: &Value| Kind {
            val: four(k.get("val")).unwrap_or([1.0; 4]),
            secs: four(k.get("secs")).expect("debuffs.json: secs"),
            hit: four(k.get("hit")),
            cap: k.get("cap").f(0.0),
        };
        Table {
            piece_chance: four(v.get("piece_chance")).expect("debuffs.json: piece_chance"),
            stun_max: v.get("stun_max").f(2.5),
            root_max: v.get("root_max").f(4.0),
            rest: v.get("rest").f(1.5),
            kinds: v
                .get("types")
                .obj()
                .iter()
                .map(|(k, x)| (k.clone(), kind(x)))
                .collect(),
        }
    })
}

/// The row of a type: the effect names "slow" and "stun" are the move and paralyze debuffs, a resistance debuff on all
/// classes has its own row.
pub fn kind(stat: &str, typ: &str) -> Option<&'static Kind> {
    let name = match (stat, typ) {
        ("slow", _) => "move",
        ("stun", _) => "paralyze",
        ("res", "" | "all") => "resall",
        (s, _) => s,
    };
    table().kinds.iter().find(|k| k.0 == name).map(|k| &k.1)
}

/// Statuses whose value counts up; every other debuff lowers a stat.
fn status(stat: &str) -> bool {
    matches!(stat, "flinch" | "paralyze" | "root" | "frost" | "poison")
}

/// A debuff at a level (0–3): strength and length from the table. A type without levels (pull) stays as it is.
pub fn at(b: &Fx, lv: usize) -> Fx {
    let mut b = b.clone();
    if let Some(k) = kind(&b.stat, &b.typ) {
        let lv = lv.min(3);
        b.val = k.val[lv] * if status(&b.stat) { 1.0 } else { -1.0 };
        b.secs = k.secs[lv];
    }
    b
}

/// The most the debuffs of a stat take away together.
pub fn cap(stat: &str) -> f64 {
    kind(stat, "").map_or(f64::INFINITY, |k| k.cap)
}
