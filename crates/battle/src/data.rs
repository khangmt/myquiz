//! Loading the game data (the JSON files in `data/`).
//!
//! * `skills.json`, `combos.json` – skills and combos as the workshop saves them (each level T1–T4 is a list of pieces).
//! * `pieces.json` – the art pieces: element, kind, size, damage defaults, default debuff.
//! * `elements.json` – the five elements and their sub types: resistance class and default effect on hit.
//! * `heroes.json` – races, attributes and level growth.
//! * `allies.json` – beast / NPC presets for summoning.
//! * `maps.json` – the stage, the fighting clearing, spawn rules and scenery themes.
//! * `win_rates.json` – how often each skill wins its test fights (`examples/win_rates.rs`): its chance in the shop.
//! * `game.json` – team game (autochess) settings.

use crate::json::{self, Value};
use std::collections::HashMap;

/// What the engine needs from one art piece.
#[derive(Clone, Debug, Default)]
pub struct Piece {
    pub id: String,
    pub element: String,
    /// The default debuff kind of the piece (flinch, weaken, paralyze, slow, frost, burn, root).
    pub dkind: String,
    /// Damage defaults set in the piece catalogue (a piece's own setting in a skill wins).
    pub damage: Value,
    /// Half width / half height of the visible art at scale 1 (ground px), for hit and area radius.
    pub half_w: f64,
    pub half_h: f64,
    /// Frame width (a beast's reach is 42 % of it, at least 34 px).
    pub frame_w: f64,
    /// How long the art plays once, in ms.
    pub len: f64,
}

/// One element or sub type.
#[derive(Clone, Debug, Default)]
pub struct Element {
    pub id: String,
    pub parent: String,
    pub res: String,
    pub fx: Value,
}

#[derive(Clone, Default)]
pub struct Data {
    pub skills: HashMap<String, Value>,
    pub skill_order: Vec<String>,
    pub combos: HashMap<String, Value>,
    pub pieces: HashMap<String, Piece>,
    pub elements: HashMap<String, Element>,
    pub heroes: Value,
    pub allies: Vec<Value>,
    pub maps: Value,
    pub game: Value,
    pub win_rates: Value,
}

fn read_with(get: &dyn Fn(&str) -> Option<String>, name: &str) -> Result<Value, String> {
    let s = get(name).ok_or_else(|| format!("{name}: missing"))?;
    json::parse(&s).map_err(|e| format!("{name}: {e}"))
}

impl Data {
    /// Loads every file from a data folder (the crate's `data/`).
    pub fn load(dir: &str) -> Result<Data, String> {
        let dir = dir.trim_end_matches('/').to_string();
        Data::from_files(&move |name: &str| std::fs::read_to_string(format!("{dir}/{name}")).ok())
    }
    /// Loads from file contents given by name (for WebAssembly, where there is no file system).
    pub fn from_files(get: &dyn Fn(&str) -> Option<String>) -> Result<Data, String> {
        let read = |_: &str, n: &str| read_with(get, n);
        let dir = "";
        let mut d = Data::default();
        for s in read(dir, "skills.json")?.arr() {
            let id = s.get("id").s().to_string();
            d.skill_order.push(id.clone());
            d.skills.insert(id, s.clone());
        }
        if let Ok(c) = read(dir, "combos.json") {
            for s in c.arr() {
                d.combos.insert(s.get("id").s().to_string(), s.clone());
            }
        }
        for p in read(dir, "pieces.json")?.arr() {
            let sh = p.get("sheet");
            let dd = p.get("default_debuff");
            let dkind = if dd.get("kind").is_set() {
                dd.get("kind").s().to_string()
            } else if dd.is_set() && matches!(dd, Value::Str(_)) {
                dd.s().to_string()
            } else {
                String::new()
            };
            d.pieces.insert(
                p.get("id").s().to_string(),
                Piece {
                    id: p.get("id").s().to_string(),
                    element: p.get("element").s().to_string(),
                    dkind,
                    damage: p.get("damage").clone(),
                    half_w: sh.get("art_half_w").f(0.0),
                    half_h: sh.get("art_half_h").f(0.0),
                    frame_w: sh.get("frame_w").f(80.0),
                    len: sh.get("frames").f(9.0) * sh.get("frame_ms").f(55.6),
                },
            );
        }
        let e = read(dir, "elements.json")?;
        for x in e
            .get("elements")
            .arr()
            .iter()
            .chain(e.get("subtypes").arr())
        {
            d.elements.insert(
                x.get("id").s().to_string(),
                Element {
                    id: x.get("id").s().to_string(),
                    parent: x.get("parent").s().to_string(),
                    res: x.get("res").str_or("phys"),
                    fx: x.get("fx").clone(),
                },
            );
        }
        d.heroes = read(dir, "heroes.json")?;
        if let Ok(a) = read(dir, "allies.json") {
            d.allies = a.arr().to_vec();
        }
        d.maps = read(dir, "maps.json")?;
        d.game = read(dir, "game.json").unwrap_or(Value::Null);
        d.win_rates = read(dir, "win_rates.json").unwrap_or(Value::Null);
        Ok(d)
    }
    /// A skill or a combo by id.
    pub fn skill(&self, id: &str) -> Option<&Value> {
        self.skills.get(id).or_else(|| self.combos.get(id))
    }
    /// How often a skill wins its test fights: measured when it was published, else the built-in table; 0.5 if unknown.
    pub fn win_rate(&self, id: &str) -> f64 {
        let own = self.skills.get(id).and_then(|k| k.get("win").num());
        own.unwrap_or_else(|| self.win_rates.get(id).f(0.5))
    }
    /// Skills a hero can use in the arena (not combos, with at least one level that has pieces), in data order.
    pub fn arena_skills(&self) -> Vec<String> {
        self.skill_order
            .iter()
            .filter(|id| {
                let k = &self.skills[*id];
                k.get("type").s() != "combo"
                    && k.get("tiers").arr().iter().any(|t| !t.arr().is_empty())
            })
            .cloned()
            .collect()
    }
    /// A beast / NPC preset by id (A01…).
    pub fn ally(&self, id: &str) -> Option<&Value> {
        self.allies.iter().find(|a| a.get("id").s() == id)
    }
    /// The resistance class (phys, ice, fire, light, poison) of a damage type (an element id, or "phys").
    pub fn res_of_type(&self, t: &str) -> String {
        self.elements
            .get(t)
            .map(|e| e.res.clone())
            .unwrap_or_else(|| "phys".into())
    }
    /// The default effect on hit of a damage type (the element's `fx`: flinch, slow, paralyze, frost, poison or none).
    pub fn type_fx(&self, t: &str) -> Value {
        self.elements
            .get(t)
            .map(|e| e.fx.clone())
            .unwrap_or(Value::Null)
    }
    /// A skill's damage type, like the page's `skillDtype`: its own setting, else a sub type, else an element, else "phys".
    pub fn skill_dtype(&self, k: &Value) -> String {
        let d = k.get("dtype").s();
        if !d.is_empty() && d != "auto" {
            return d.to_string();
        }
        for x in k.get("subtypes").arr().iter().chain(k.get("subs").arr()) {
            if self.elements.contains_key(x.s()) {
                return x.s().to_string();
            }
        }
        for x in k.get("elements").arr() {
            if self.elements.contains_key(x.s()) {
                return x.s().to_string();
            }
        }
        "phys".into()
    }
}
