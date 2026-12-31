//! Skills: from the pieces the workshop saves to timed effects the engine can play without drawing.
//!
//! A skill has four levels (T1–T4); each level is a list of pieces ("layers"). A piece has a move (`d`: show, fly, sky,
//! chain, …), a start time, a count, an aim (`to`: target, nearest enemy, each enemy, caster, ally…), damage settings
//! (single / area, impacts, share %), debuffs, a friend part (heal + buffs), and sub-pieces that play where it hits.
//! `compile` follows the page's damage model (`resolveDmg`, `reachN`, `resolveFriend`, `layerDebuffs`) so the numbers
//! match the workshop; the geometry is simplified (no art paths): see docs/ARENA.md "Skills".

use crate::data::Data;
use crate::json::Value;

/// One buff or debuff entry: stat (move, aspd, dmg, maxhp, maxmp, res, regen, healin, crit, critd, reflect, mshield)
/// or a status (flinch, paralyze, root, frost, poison, pull).
#[derive(Clone, Debug)]
pub struct Fx {
    pub stat: String,
    pub typ: String,
    pub val: f64,
    pub secs: f64,
    pub chance: f64,
    pub group: String,
    pub who: String,
}

impl Fx {
    pub fn from(v: &Value) -> Option<Fx> {
        let stat = v.get("stat").s();
        if stat.is_empty() {
            return None;
        }
        Some(Fx {
            stat: stat.into(),
            typ: v.get("type").str_or("all"),
            val: v.get("val").f(0.0),
            secs: v.get("secs").f(if stat == "flinch" {
                0.33
            } else if stat == "paralyze" {
                1.0
            } else {
                5.0
            }),
            chance: v.get("chance").f(100.0),
            group: v.get("g").s().into(),
            who: v.get("who").s().into(),
        })
    }
    pub fn new(stat: &str, val: f64, secs: f64) -> Fx {
        Fx {
            stat: stat.into(),
            typ: "all".into(),
            val,
            secs,
            chance: 100.0,
            group: String::new(),
            who: String::new(),
        }
    }
}
pub fn fx_list(v: &Value) -> Vec<Fx> {
    v.arr().iter().filter_map(Fx::from).collect()
}

/// The default debuff of each kind (the page's `DKINDS`); pieces give it when they hit, at the chance, strength and
/// length of the cast's level ([`crate::debuff`]; the numbers here are only placeholders for them).
pub fn dkind(kind: &str) -> Vec<Fx> {
    match kind {
        "weaken" => vec![
            Fx::new("dmg", -15.0, 5.0),
            Fx {
                typ: "all".into(),
                ..Fx::new("res", -10.0, 5.0)
            },
        ],
        "paralyze" => vec![Fx::new("paralyze", 1.0, 1.0)],
        "slow" => vec![Fx::new("move", -30.0, 5.0), Fx::new("dmg", -15.0, 5.0)],
        "frost" => vec![Fx::new("frost", 50.0, 5.0), Fx::new("aspd", -20.0, 5.0)],
        "burn" => vec![Fx {
            typ: "fire".into(),
            ..Fx::new("res", -20.0, 5.0)
        }],
        "root" => vec![Fx::new("root", 1.0, 2.0)],
        _ => vec![Fx::new("flinch", 1.0, 0.33)],
    }
}
/// A hit of poison damage also poisons (how much and how long: [`crate::debuff`]).
pub fn poison_def() -> Fx {
    Fx::new("poison", 100.0, 6.0)
}

/// Who or where a piece aims at (`to`) or starts from.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Aim {
    Target,
    Caster,
    NearE,
    RndE,
    EachE,
    Ally,
    AllyLow,
    EachA,
    Spot,
}
impl Aim {
    fn of(s: &str, def: Aim) -> Aim {
        match s {
            "target" => Aim::Target,
            "caster" => Aim::Caster,
            "nearE" => Aim::NearE,
            "rndE" => Aim::RndE,
            "eachE" => Aim::EachE,
            "ally" => Aim::Ally,
            "allyLow" => Aim::AllyLow,
            "eachA" => Aim::EachA,
            "spot" => Aim::Spot,
            _ => def,
        }
    }
    pub fn friendly(self) -> bool {
        matches!(self, Aim::Caster | Aim::Ally | Aim::AllyLow | Aim::EachA)
    }
}

/// How the debuffs of a piece are chosen.
#[derive(Clone, Debug)]
pub enum Debuffs {
    Off,
    Default(String),
    Own(Vec<Fx>),
}

/// The friend part of a piece: heal (share % of a hit) and buffs for friends it reaches.
#[derive(Clone, Debug)]
pub struct Friend {
    pub share: f64,
    pub x: u32,
    pub every: f64,
    pub radius: f64,
    pub single: bool,
    pub buffs: Vec<Fx>,
}

/// A beast or NPC a piece summons: its settings (inline in the piece, or a preset) and how strong it is.
#[derive(Clone, Debug)]
pub struct Summon {
    pub ally: Value,
    pub n: u32,
    pub strength: f64,
    pub gap: f64,
}

/// One compiled piece.
#[derive(Clone, Debug)]
pub struct Layer {
    pub piece: String,
    /// The move after `show` is resolved to the old move it behaves like (fly, at, burst, field, chain…).
    pub mv: String,
    pub start: f64,
    pub copies: u32,
    pub gap: f64,
    /// Travel speed px/s for moves that fly to their aim (None = it appears there).
    pub speed: Option<f64>,
    /// Impact time after the piece starts, if set (`hitT`).
    pub hit_t: Option<f64>,
    pub aim: Aim,
    pub from: Aim,
    /// Impacts and the ms between them; 0 impacts = no damage.
    pub impacts: u32,
    pub every: f64,
    pub aoe: bool,
    pub radius: f64,
    /// Touch radius of the art (`radius` is the area for an area piece).
    pub touch: f64,
    pub pass: bool,
    pub chain: u32,
    pub chain_range: f64,
    pub share: f64,
    pub no_dmg: bool,
    pub ptype: String,
    pub debuffs: Debuffs,
    pub flinch: f64,
    pub flinch_s: f64,
    pub friend: Option<Friend>,
    /// Sub-pieces that play at each impact, with their chance % and exclusive group.
    pub hits: Vec<(Layer, f64, String)>,
    /// Sub-pieces that play again and again where this piece is, for as long as it moves (or stands).
    pub drops: Vec<Drop>,
    /// Sub-pieces that move along with this piece. They are only seen; what they do comes from their own `drops`.
    pub rides: Vec<Layer>,
    /// How long the art plays once, in ms.
    pub len: f64,
    pub summon: Option<Summon>,
    /// A second move (`next`): after the first move ends, every copy waits, then flies to a target and hits there.
    pub next: Option<Next>,
    /// The piece turns to another enemy when the one it flies to falls first (the tick `sw`): on its first move, on its second.
    pub switch: (bool, bool),
    /// The piece's own settings (with defaults), for drawing it: scale, alpha, tint, rotation, duration…
    pub raw: Value,
}

/// A sub-piece that plays every `every` ms while its parent moves (the workshop's `when: "every"`, `evMs`).
#[derive(Clone, Debug)]
pub struct Drop {
    pub layer: Layer,
    pub every: f64,
    /// Chance in % that it plays, rolled each time.
    pub chance: f64,
}
/// The shortest time between two drops in ms, and the most drops one copy of a piece makes.
pub const DROP_MIN_MS: f64 = 50.0;
pub const DROP_MAX: u32 = 100;
/// How far a piece flies when its drops are counted without a fight (px).
const DROP_DIST: f64 = 400.0;

/// The second move of a piece (the workshop's `next`): where it goes after the first move, and how.
#[derive(Clone, Debug)]
pub struct Next {
    /// `home` / `conv`: the cast's target; `near`: the enemy nearest where the first move ended; `spread`: one enemy per copy;
    /// `caster` / `start`: back to the caster or to where the piece started, hitting every enemy it touches on the way.
    pub kind: String,
    /// Pause in ms where the first move ended.
    pub wait: f64,
    /// Speed px/s of the second move.
    pub speed: f64,
    /// Also hit where the first move ends.
    pub hit1: bool,
}
impl Next {
    pub fn returns(&self) -> bool {
        matches!(self.kind.as_str(), "caster" | "start")
    }
}
impl Layer {
    /// How often one copy can hit the same enemy: on the way out, and on the way back if it returns.
    pub fn passes(&self) -> f64 {
        if self.next.as_ref().is_some_and(Next::returns) {
            2.0
        } else {
            1.0
        }
    }
    /// A number of the piece's own settings, or `d` when it is empty or 0.
    pub fn num_or(&self, k: &str, d: f64) -> f64 {
        match self.raw.get(k).f(0.0) {
            v if v > 0.0 => v,
            _ => d,
        }
    }
    /// How long a piece that does not fly stays, in ms.
    pub fn stays(&self) -> f64 {
        let lasting = ["aura", "field", "under", "mark", "orbit"].contains(&self.mv.as_str())
            || self.raw.get("life").s() == "dur"
            || (self.mv == "multi" && self.raw.get("loop").truthy());
        if lasting {
            self.num_or("dur", 1500.0)
        } else {
            self.len
        }
    }
    /// About how long one copy moves in ms, its second move or way back included.
    fn moves_for(&self) -> f64 {
        let sp = self.speed.unwrap_or(750.0);
        let hold = self.raw.get("hold").f(0.0);
        let first = match self.mv.as_str() {
            "ring" => self.num_or("r", 300.0) / sp * 1000.0 + hold,
            "scatter" => self.num_or("r", 160.0) / sp * 1000.0 + hold,
            "pierce" | "wall" => self.num_or("range", 600.0) / sp * 1000.0,
            "sky" => 380.0 / sp * 1000.0,
            "appear" | "overhead" => {
                (DROP_DIST / sp * 1000.0).max(self.num_or("hold", 250.0) + 200.0)
            }
            "orbit" | "chain" => self.stays(),
            _ if self.speed.is_some() => DROP_DIST / sp * 1000.0,
            _ => self.stays(),
        };
        first
            + self
                .next
                .as_ref()
                .map_or(0.0, |n| n.wait + DROP_DIST / n.speed * 1000.0)
    }
    /// The pieces dropped along the way, by this piece and by those that move along with it, with how many each copy makes on average.
    pub fn dropped(&self) -> Vec<(&Layer, f64)> {
        fn walk<'a>(l: &'a Layer, ms: f64, out: &mut Vec<(&'a Layer, f64)>) {
            for d in &l.drops {
                let n = (ms / d.every).floor().min(DROP_MAX as f64);
                out.push((&d.layer, n * d.chance / 100.0));
            }
            for r in &l.rides {
                walk(r, ms, out);
            }
        }
        let mut out = vec![];
        walk(self, self.moves_for(), &mut out);
        out
    }
}
/// Moves that can have a second move (the workshop's `NEXT_OK`).
const NEXT_OK: &[&str] = &[
    "fly", "home", "fan", "ring", "sky", "scatter", "appear", "overhead", "pierce", "wall",
];

/// The first moves that fly to one enemy, so they can turn to another one when it falls (the workshop's `SWITCH_OK`).
const SWITCH_OK: &[&str] = &["fly", "home", "fan", "appear", "overhead"];
/// Which of its moves (first, second) turn to another enemy when their target falls: those with the tick `sw` that fly to
/// one enemy. A piece that passes through hits everyone on its line anyway and flies on (the workshop's `switchOn`).
fn switches(l: &Value, aim: Aim, pass: bool, second: bool) -> (bool, bool) {
    if pass || !l.get("sw").truthy() {
        return (false, false);
    }
    let d = l.get("d").s();
    let first = SWITCH_OK.contains(&d)
        && (d != "fan" || l.get("converge").truthy())
        && l.get("chase").s() != "no"
        && matches!(aim, Aim::Target | Aim::NearE | Aim::RndE | Aim::EachE);
    (first, second)
}
/// A compiled skill: its numbers and its four levels.
#[derive(Clone, Debug)]
pub struct Skill {
    pub id: String,
    pub name: String,
    pub typ: String,
    pub dtype: String,
    pub power: f64,
    pub mp: Vec<f64>,
    pub cd: Vec<f64>,
    pub melee: bool,
    pub range: f64,
    pub buffs: Vec<Fx>,
    pub fx: Value,
    pub tiers: [Vec<Layer>; 4],
}
impl Skill {
    /// Levels that have pieces.
    pub fn levels(&self) -> Vec<usize> {
        (0..4).filter(|&t| !self.tiers[t].is_empty()).collect()
    }
    /// The level to use for a wanted one: that level if it has pieces, else the highest lower one, else the lowest.
    pub fn level_for(&self, want: usize) -> Option<usize> {
        let l = self.levels();
        if l.is_empty() {
            return None;
        }
        l.iter().rev().find(|&&t| t <= want).copied().or(Some(l[0]))
    }
    pub fn support(&self) -> bool {
        self.typ == "buff" || self.typ == "passive"
    }
    pub fn heals(&self, t: usize) -> bool {
        fn h(ls: &[Layer]) -> bool {
            ls.iter().any(|l| {
                l.friend.as_ref().map_or(false, |f| f.share > 0.0)
                    || h(&l.hits.iter().map(|x| x.0.clone()).collect::<Vec<_>>())
                    || l.dropped().iter().any(|x| h(std::slice::from_ref(x.0)))
            })
        }
        h(&self.tiers[t.min(3)])
    }
}

/// MP cost of level t (a list gives each level its own cost; one number rises 30 % per level).
pub fn mp_of(k: &Value, t: usize) -> f64 {
    let m = k.get("mp");
    if let Value::Arr(a) = m {
        let v = a.get(t).map(|x| x.f(0.0)).unwrap_or(0.0);
        if v > 0.0 {
            return v.round();
        }
        return a
            .iter()
            .map(|x| x.f(0.0))
            .find(|x| *x > 0.0)
            .unwrap_or(10.0)
            .round();
    }
    (m.f(10.0).max(0.0).max(if m.is_set() { 0.0 } else { 10.0 }) * (1.0 + 0.3 * t as f64)).round()
}
/// Cooldown in seconds of level t.
pub fn cd_of(k: &Value, t: usize) -> f64 {
    let c = k.get("cd");
    if let Value::Arr(a) = c {
        a.get(t).map(|x| x.f(0.0)).unwrap_or(0.0)
    } else {
        c.f(0.0)
    }
}

const AUTO_AOE: &[&str] = &[
    "sky", "at", "multi", "line", "around", "burst", "field", "under",
];
const AUTO_SINGLE: &[&str] = &[
    "fly", "home", "fan", "ring", "scatter", "appear", "overhead", "chain", "dash", "pierce",
    "wall", "orbit", "chop", "summon",
];
const MOVERS: &[&str] = &[
    "fly", "home", "fan", "ring", "sky", "orbit", "scatter", "appear", "overhead", "pierce",
    "wall", "chain", "dash",
];

/// The old move a `show` piece behaves like (the page's `moveKind`).
fn move_kind(l: &Value) -> String {
    let d = l.get("d").s();
    if d != "show" {
        return d.to_string();
    }
    let to = l.get("to").s();
    let own = matches!(to, "caster" | "ally" | "allyLow" | "eachA");
    let lasting = l.get("life").is_set();
    if to == "eachE" {
        return "multi".into();
    }
    if own {
        return if lasting {
            "aura"
        } else if matches!(l.get("pos").s(), "ground" | "feet") {
            "burst"
        } else {
            "cast"
        }
        .into();
    }
    if lasting {
        return if l.get("pos").s() == "head" {
            "mark"
        } else {
            "field"
        }
        .into();
    }
    match l.get("arr").s() {
        "circle" => "around",
        "line" => "line",
        _ => "at",
    }
    .into()
}

/// Combo references (`{combo: id}`) are replaced by the combo's pieces (the page's `expandCombos`).
pub fn expand(d: &Data, ls: &Value, depth: u32) -> Vec<Value> {
    let mut out = Vec::new();
    for l in ls.arr() {
        if l.is_null() {
            continue;
        }
        if l.get("combo").is_set() {
            let c = d
                .skill(l.get("combo").s())
                .map(|k| k.get("tiers").idx(0).clone())
                .unwrap_or(Value::Null);
            if c.arr().is_empty() || depth > 6 {
                continue;
            }
            let t0 = l.get("t").f(0.0);
            let mut root = c.idx(0).clone();
            for (k, v) in l.obj() {
                if k == "combo" || k == "hit" || (k == "d" && (!v.is_set() || v.s() == "combo")) {
                    continue;
                }
                root.set(k, v.clone());
            }
            let mut hits = root.get("hit").arr().to_vec();
            hits.extend(l.get("hit").arr().iter().cloned());
            root.set("hit", Value::Arr(hits));
            let mut list = vec![root];
            for x in &c.arr()[1..] {
                let mut y = x.clone();
                let t = y.get("t").f(0.0) + t0;
                y.set("t", Value::Num(t));
                list.push(y);
            }
            out.extend(expand(d, &Value::Arr(list), depth + 1));
            continue;
        }
        let mut x = l.clone();
        if !l.get("hit").arr().is_empty() {
            x.set("hit", Value::Arr(expand(d, l.get("hit"), depth + 1)));
        }
        out.push(x);
    }
    out
}

/// Pieces tied to another piece of the list by its number (`leash`) become that piece's companions (`when: "with"`).
/// Call it on a whole, expanded level: the numbers count its pieces.
pub fn tie(ls: Vec<Value>) -> Vec<Value> {
    let lead = |i: usize| ls[i].get("leash").f(0.0) as usize;
    if (0..ls.len()).all(|i| lead(i) == 0) {
        return ls;
    }
    fn with(ls: &[Value], i: usize, lead: &dyn Fn(usize) -> usize) -> Value {
        let mut o = ls[i].clone();
        let mut hit = o.get("hit").arr().to_vec();
        for j in (0..ls.len()).filter(|&j| j != i && lead(j) == i + 1) {
            let mut c = with(ls, j, lead);
            // it turned with its lead
            if ls[i].get("turn").truthy() && !c.get("turn").is_set() {
                c.set("turn", Value::Num(1.0));
                c.set("face", ls[i].get("face").clone());
            }
            c.set("leash", Value::Null);
            c.set("when", Value::Str("with".into()));
            hit.push(c);
        }
        if !hit.is_empty() {
            o.set("hit", Value::Arr(hit));
        }
        o
    }
    (0..ls.len())
        .filter(|&i| lead(i) == 0)
        .map(|i| with(&ls, i, &lead))
        .collect()
}

/// A piece's catalogue damage defaults fill the damage fields the piece leaves empty (the page's `pieceDefaults`).
pub fn with_defaults(d: &Data, l: &Value) -> Value {
    let mut o = l.clone();
    let Some(p) = d.pieces.get(l.get("p").s()) else {
        return o;
    };
    for k in [
        "dmg", "imp", "every", "pass", "areaR", "touchR", "ptype", "share",
    ] {
        let dv = p.damage.get(k);
        if !dv.is_set() {
            continue;
        }
        let cur = l.get(k);
        if !cur.is_set() || (k == "dmg" && cur.s() == "auto") {
            o.set(k, dv.clone());
        }
    }
    o
}

fn touch_r(d: &Data, p: &str, s: f64) -> f64 {
    d.pieces
        .get(p)
        .map(|a| {
            if a.half_w > 0.0 {
                ((a.half_w + a.half_h) / 2.0 * s).clamp(12.0, 200.0)
            } else {
                30.0
            }
        })
        .unwrap_or(30.0)
}
fn area_r(d: &Data, p: &str, s: f64, rot: f64) -> f64 {
    d.pieces
        .get(p)
        .map(|a| {
            if a.half_w > 0.0 {
                let t = rot.to_radians();
                (t.cos().abs() * a.half_w + t.sin().abs() * a.half_h).max(15.0) * s
            } else {
                70.0
            }
        })
        .unwrap_or(70.0)
}

/// Compiles one list of pieces (a level, or a piece's hit list when `child`).
pub fn compile_layers(d: &Data, ls: &Value, child: bool) -> Vec<Layer> {
    let list = if child {
        ls.arr().to_vec()
    } else {
        tie(expand(d, ls, 0))
    };
    let mut out = Vec::new();
    for raw in &list {
        if !raw.get("p").is_set() || !raw.get("d").is_set() {
            continue;
        }
        let l = with_defaults(d, raw);
        let mv = move_kind(&l);
        let dmg = l.get("dmg").s();
        let sc = l.get("s").f(1.0);
        // damage: type and impacts (resolveDmg)
        let every0 = l.get("every").num().unwrap_or(300.0);
        let pass_def = (matches!(mv.as_str(), "pierce" | "orbit")
            || (mv == "wall" && !l.get("conv").truthy()))
            || dmg == "pierce";
        let pass = if l.get("pass").is_set() {
            l.get("pass").f(0.0) != 0.0
        } else {
            pass_def
        };
        let (mut aoe, mut x, mut every, mut no_dmg) = (false, 0u32, every0, false);
        match dmg {
            "heal" | "buff" => {}
            "none" => {
                if l.get("dbOn").f(0.0) == 1.0 {
                    aoe = AUTO_AOE.contains(&mv.as_str());
                    x = 1;
                    no_dmg = true;
                }
            }
            "once" | "pierce" | "area" | "tick" => {
                aoe = dmg == "area" || dmg == "tick";
                if dmg == "tick" {
                    every = l.get("tick").num().unwrap_or(every);
                    x = l
                        .get("hitsMax")
                        .num()
                        .map(|v| v as u32)
                        .filter(|v| *v > 0)
                        .unwrap_or(
                            ((l.get("dur").f(1500.0)) / every.max(1.0)).round().max(1.0) as u32
                        );
                } else {
                    x = l.get("nHit").f(1.0).max(1.0) as u32;
                    if l.get("nGap").is_set() {
                        every = l.get("nGap").f(every);
                    }
                }
            }
            "single" | "aoe" => {
                aoe = dmg == "aoe";
                x = 1;
            }
            _ => {
                let known = AUTO_AOE.contains(&mv.as_str()) || AUTO_SINGLE.contains(&mv.as_str());
                if child || !known {
                    aoe = AUTO_AOE.contains(&mv.as_str());
                    x = 0;
                } else {
                    aoe = (mv == "ring" && l.get("still").truthy())
                        || AUTO_AOE.contains(&mv.as_str());
                    x = 1;
                    if mv == "field" || mv == "under" {
                        x = (l.get("dur").f(1500.0) / every.max(1.0)).round().max(1.0) as u32;
                    }
                }
            }
        }
        if l.get("imp").is_set() {
            x = l.get("imp").f(0.0).max(0.0) as u32;
        } else if mv == "summon" && x > 0 {
            x = l.get("bites").f(3.0).max(1.0) as u32;
        }
        let touch = if l.get("touchR").f(0.0) > 0.0 {
            l.get("touchR").f(0.0)
        } else {
            touch_r(d, l.get("p").s(), sc)
        };
        let radius = if aoe {
            l.get("areaR")
                .num()
                .unwrap_or_else(|| area_r(d, l.get("p").s(), sc, l.get("rot").f(0.0)).max(touch))
        } else {
            touch
        };
        // copies that can reach one target (reachN)
        let n0 = if mv == "wall" && !l.get("n").is_set() {
            5.0
        } else {
            l.get("n").f(1.0).max(1.0)
        };
        let n = if l.get("rndN").truthy() && mv != "sky" {
            n0.max(l.get("nMax").f(n0))
        } else {
            n0
        };
        let copies = if mv == "sky" {
            let a = l.get("area").f(1.0).max(1.0);
            if l.get("rndN").truthy() {
                a.max(l.get("nMax").f(a))
            } else {
                a
            }
        } else if ["field", "under", "mark", "aura", "dash", "multi"].contains(&mv.as_str()) {
            1.0
        } else if mv == "chain" {
            1.0
        } else if mv == "wall" && !l.get("conv").truthy() {
            let spc = l.get("spc").f(36.0).max(4.0);
            n.min(((2.0 * touch / spc).floor() + 1.0).max(1.0))
        } else {
            n
        };
        let gmin = l.get("gap").f(0.0);
        let gmax = l.get("gapMax").f(gmin).max(gmin);
        // debuffs (layerDebuffs): its own list when switched on, else the piece's default kind when it hits
        let on = l.get("dbOn").num();
        let debuffs = if on == Some(0.0) {
            Debuffs::Off
        } else if on == Some(1.0) && !l.get("debuffs").arr().is_empty() {
            Debuffs::Own(fx_list(l.get("debuffs")))
        } else if on == Some(1.0) || (x > 0 && !no_dmg) {
            let p = d.pieces.get(l.get("p").s());
            Debuffs::Default(
                p.map(|p| p.dkind.clone())
                    .filter(|k| !k.is_empty())
                    .unwrap_or_else(|| "flinch".into()),
            )
        } else {
            Debuffs::Off
        };
        // friend part (resolveFriend)
        let old = dmg == "heal" || dmg == "buff";
        let friend = if old || l.get("fOn").f(0.0) != 0.0 {
            let (share, fx_, fe, far) = if old {
                (
                    if dmg == "heal" {
                        l.get("share").num().unwrap_or(100.0)
                    } else {
                        0.0
                    },
                    l.get("imp").f(1.0).max(1.0) as u32,
                    l.get("every").num().unwrap_or(300.0),
                    l.get("areaR").num(),
                )
            } else {
                (
                    l.get("heal").num().unwrap_or(0.0),
                    l.get("fimp").f(1.0).max(1.0) as u32,
                    l.get("fevery").num().unwrap_or(300.0),
                    l.get("fareaR").num(),
                )
            };
            Some(Friend {
                share,
                x: fx_,
                every: fe,
                radius: far.unwrap_or_else(|| area_r(d, l.get("p").s(), sc, 0.0).max(touch)),
                single: l.get("ftype").s() == "single",
                buffs: if old {
                    vec![]
                } else {
                    fx_list(l.get("fbuffs"))
                },
            })
        } else {
            None
        };
        // a summoned beast: its settings travel with the piece (or a preset by id)
        let summon = if mv == "summon" {
            let a = if l.get("ally").is_set() {
                l.get("ally").clone()
            } else if l.get("beastId").is_set() {
                d.ally(l.get("beastId").s()).cloned().unwrap_or(Value::Null)
            } else {
                Value::Null
            };
            if a.is_null() {
                None
            } else {
                Some(Summon {
                    ally: a,
                    n: l.get("n").f(1.0).max(1.0) as u32,
                    strength: l.get("uStr").f(100.0).max(10.0) / 100.0,
                    gap: gmin,
                })
            }
        } else {
            None
        };
        let def_aim = if ["cast", "aura", "burst"].contains(&mv.as_str()) {
            Aim::Caster
        } else {
            Aim::Target
        };
        let when = |h: &Value| h.get("when").s().to_string();
        let sub = |h: &Value| compile_layers(d, &Value::Arr(vec![h.clone()]), true);
        let mut drops = vec![];
        for h in l.get("hit").arr().iter().filter(|h| when(h) == "every") {
            let every = h.get("evMs").f(200.0).max(DROP_MIN_MS);
            let chance = h.get("hPct").num().unwrap_or(100.0).clamp(0.0, 100.0);
            drops.extend(sub(h).into_iter().map(|layer| Drop {
                layer,
                every,
                chance,
            }));
        }
        let rides = (l.get("hit").arr().iter())
            .filter(|h| when(h) == "with")
            .filter_map(|h| sub(h).into_iter().next())
            .map(|r| Layer {
                impacts: 0,
                hits: vec![],
                friend: None,
                summon: None,
                next: None,
                debuffs: Debuffs::Off,
                ..r
            })
            .collect();
        let hits = l
            .get("hit")
            .arr()
            .iter()
            .filter(|h| !matches!(when(h).as_str(), "every" | "with"))
            .map(|h| {
                (
                    compile_layers(d, &Value::Arr(vec![h.clone()]), true),
                    h.get("hPct").num().unwrap_or(100.0).clamp(0.0, 100.0),
                    h.get("hGrp").s().trim().to_string(),
                )
            })
            .flat_map(|(ls, p, g)| ls.into_iter().map(move |x| (x, p, g.clone())))
            .collect();
        let d0 = l.get("d").s();
        let returns = matches!(l.get("next").s(), "caster" | "start")
            && d0 != "summon"
            && !(d0 == "show" && l.get("life").s() == "end");
        let next = if returns
            || (!l.get("next").s().is_empty()
                && !matches!(l.get("next").s(), "caster" | "start")
                && NEXT_OK.contains(&d0)
                && !l.get("back").truthy()
                && !(d0 == "ring" && l.get("still").truthy()))
        {
            let sp1 = l
                .get("speed")
                .f(if mv == "sky" { 900.0 } else { 750.0 })
                .max(50.0);
            let sp2 = l.get("nextSpd").f(0.0);
            Some(Next {
                kind: l.get("next").s().into(),
                wait: l.get("nextWait").f(0.0).max(0.0),
                speed: if sp2 > 0.0 { sp2.max(50.0) } else { sp1 },
                hit1: returns || l.get("nextHit1").truthy(),
            })
        } else {
            None
        };
        let aim = Aim::of(l.get("to").s(), def_aim);
        let second = next.as_ref().is_some_and(|n| !n.returns());
        let switch = switches(&l, aim, !aoe && pass, second);
        // repeats (`rep`, `repGap`): each repeat is a full copy of the piece that starts repGap ms later
        let reps = (l.get("rep").f(1.0).round() as i64).clamp(1, 20) as u32;
        let rep_gap = l.get("repGap").f(250.0).max(0.0);
        let first_out = out.len();
        out.push(Layer {
            piece: l.get("p").s().into(),
            mv: mv.clone(),
            start: l.get("t").f(0.0),
            copies: copies.max(1.0) as u32,
            gap: (gmin + gmax) / 2.0,
            speed: if MOVERS.contains(&mv.as_str()) {
                Some(
                    l.get("speed")
                        .f(if mv == "sky" { 900.0 } else { 750.0 })
                        .max(50.0),
                )
            } else {
                None
            },
            hit_t: l.get("hitT").num(),
            aim,
            from: Aim::of(l.get("from").s(), Aim::Caster),
            impacts: if summon.is_some() { 0 } else { x },
            every: every.max(0.0),
            aoe,
            radius,
            touch,
            pass: !aoe && pass,
            chain: if mv == "chain" {
                l.get("chain").num().unwrap_or(2.0) as u32
            } else {
                l.get("chain").f(0.0) as u32
            },
            chain_range: l.get("range").f(600.0),
            share: l.get("share").num().unwrap_or(100.0),
            no_dmg,
            ptype: l.get("ptype").s().into(),
            debuffs,
            flinch: l.get("flinch").f(0.0),
            flinch_s: l.get("flinchS").num().unwrap_or(0.33),
            friend,
            hits,
            drops,
            rides,
            len: d.pieces.get(l.get("p").s()).map_or(500.0, |p| p.len),
            summon,
            next,
            switch,
            raw: l.clone(),
        });
        for r in 1..reps {
            let mut c = out[first_out].clone();
            c.start += r as f64 * rep_gap;
            out.push(c);
        }
    }
    out
}

/// Compiles a skill or combo by id.
pub fn compile(d: &Data, id: &str) -> Option<Skill> {
    let k = d.skill(id)?;
    let tiers = [0, 1, 2, 3].map(|t| compile_layers(d, k.get("tiers").idx(t), false));
    Some(Skill {
        id: id.into(),
        name: k.get("name").s().into(),
        typ: k.get("type").str_or("attack"),
        dtype: d.skill_dtype(k),
        power: k.get("power").f(100.0),
        mp: (0..4).map(|t| mp_of(k, t)).collect(),
        cd: (0..4).map(|t| cd_of(k, t)).collect(),
        melee: k.get("attack").s() == "melee" || k.get("atk").s() == "melee",
        range: k.get("range").f(0.0),
        buffs: fx_list(k.get("buffs")),
        fx: k.get("fx").clone(),
        tiers,
    })
}

/// The damage factor F of one level: Σ over pieces of copies × (impacts × share/100 + sub-pieces), the page's
/// `dmgModel(...).F` without poison. Max cast damage on one target ≈ Attack × Power/100 × level × 1.1 × F.
pub fn damage_factor(ls: &[Layer]) -> f64 {
    ls.iter()
        .map(|l| {
            let s = if l.no_dmg { 0.0 } else { l.share / 100.0 };
            let inst = if l.mv == "chain" {
                0.0
            } else {
                l.copies as f64 * l.impacts as f64 * s * l.passes()
            };
            let kn = if l.mv == "chain" {
                1.0
            } else {
                l.copies as f64 * l.passes()
            };
            let kids: f64 = l
                .hits
                .iter()
                .map(|(h, p, g)| {
                    let pr = hit_prob(*p, g, &l.hits);
                    pr * damage_factor(std::slice::from_ref(h))
                })
                .sum();
            let dropped: f64 = l
                .dropped()
                .iter()
                .map(|(x, n)| n * damage_factor(std::slice::from_ref(*x)))
                .sum();
            inst + kn * kids + l.copies as f64 * dropped
        })
        .sum()
}
/// How often a sub-piece happens at an impact: its chance, or its share of an exclusive group.
pub fn hit_prob(p: f64, g: &str, sibs: &[(Layer, f64, String)]) -> f64 {
    if g.is_empty() {
        return p / 100.0;
    }
    let tot: f64 = sibs.iter().filter(|x| x.2 == g).map(|x| x.1).sum();
    if tot > 0.0 {
        p / tot.max(100.0)
    } else {
        0.0
    }
}
