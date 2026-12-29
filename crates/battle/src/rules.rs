//! Battle Mode rules: resources from answers, the round's gold, the shared skill pool and the shop,
//! every setup request a phone can send, the fights of a round and the rewards after them.
//!
//! A port of the arena pilot's `game.js`. The server owns a [`Battle`] per game and is the only
//! one that changes it; phones send [`Action`]s and get back their own [`Player`]. Same inputs give
//! the same shop, the same fight and the same rewards as the pilot (see `tests/rules.rs`).
use crate::api;
use crate::rng::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub const START_LEVEL: u32 = 10;
pub const MAX_LEVEL: u32 = 100;
pub const END_LEVEL: f64 = 60.0;
pub const GOLD_CAP: i64 = 10;
/// Gold every hero leader starts each round with (2026-12 economy), whatever they answered and however the last
/// fight went; answers and fights add to it, with no cap.
pub const ROUND_GOLD: i64 = 10;
/// Gold for the leader's own right answer, and the extra for a fast one.
pub const RIGHT_GOLD: f64 = 3.0;
pub const FAST_GOLD: f64 = 1.0;
/// Gold when the whole team is right; less in proportion (so teammates without a hero still help).
pub const TEAM_RIGHT_GOLD: f64 = 2.0;
pub const BASE_START: i64 = 4;
pub const BASE_MAX: i64 = 7;
pub const BENCH: usize = 3;
pub const ROUNDS: u32 = 10;
pub const REROLL: i64 = 2;
/// Even a skill that wins every test fight is dealt this often, next to 0.5 for an average one.
pub const RARE_MIN: f64 = 0.1;
/// How much a skill counts in the shop draw: the share of its test fights it *loses* (`publish::win_rate`), so a skill
/// that wins 3 fights in 4 is dealt a third as often as one that wins 1 in 4.
pub fn shop_weight(win: f64) -> f64 {
    (1.0 - win).clamp(RARE_MIN, 1.0)
}
pub const SKILL_MAX: u32 = 10;
pub const SELL_PCT: f64 = 0.6;
pub const CD_SCALE: f64 = 1.5;
/// A hero skill's shortest cooldown in seconds (before `cd_scale`): with the engine casting the first ready skill,
/// short cooldowns kept a hero on its first slots; at 5 s every slot gets used (a 6-skill hero: 23 % of casts on
/// slot 1, 12 % on slot 6, against 33 % and 1 % with the skills' own cooldowns).
pub const CD_MIN: f64 = 5.0;
/// Turbo mode: the most times a skill can play per cast.
pub const TURBO_MAX: u32 = 5;
pub const RANGE_SCALE: f64 = 1.8;
pub const SLOTS_START: usize = 3;
pub const SLOTS_MAX: usize = 8;
pub const SLOT_PRICE: [i64; 5] = [3, 5, 7, 9, 11];
/// Slot prices with the 2026-12 economy: the round's own gold always pays for the 8th slot.
pub const SLOT_PRICE_V2: [i64; 5] = [3, 5, 7, 9, 10];
pub const OWNERS: usize = 5;
/// Theme cards each captain draws; the team theme is one of them.
pub const THEME_CARDS: usize = 3;
pub const WIN_GOLD: f64 = 3.0;
/// Gold for a won fight or a cleared wave with the 2026-12 economy (a lost one: nothing on top of [`ROUND_GOLD`]).
pub const WIN_GOLD_V2: f64 = 4.0;
pub const DRAW_GOLD: f64 = 1.0;
/// Shares of a round's level budget: answers, the new round, kills.
const LV_ANSWER: f64 = 0.5;
const LV_ROUND: f64 = 0.25;
const LV_KILLS: f64 = 0.25;

/// Every team a game can have; a game uses the first `settings.teams` (2–4).
pub const TEAMS: [&str; 4] = ["A", "B", "C", "D"];
pub const MAX_TEAMS: usize = 4;
/// Team names for results: Lam, Hồng, Lục, Vàng.
pub fn team_name(t: &str) -> &'static str {
    match t {
        "A" => "Đội Lam",
        "B" => "Đội Hồng",
        "C" => "Đội Lục",
        _ => "Đội Vàng",
    }
}
fn short_name(t: &str) -> &'static str {
    team_name(t).trim_start_matches("Đội ")
}
pub const BOSS_HP: f64 = 0.4;
fn boss_hp() -> f64 {
    BOSS_HP
}
fn yes() -> bool {
    true
}
fn two_teams() -> usize {
    2
}
pub const BOARD_ROWS: u32 = 5;
pub const BOARD_COLS: u32 = 5;
pub const FIELD_W: f64 = 1800.0;

/// Kim, Hỏa, Lôi, Mộc, Thủy, Băng, Thổ, Phong, Độc: same order as [`RANGED_BASICS`].
pub const ELEMENTS: [&str; 9] = [
    "Kim", "Hỏa", "Lôi", "Mộc", "Thủy", "Băng", "Thổ", "Phong", "Độc",
];
pub const MELEE_BASIC: &str = "C029";
pub const RANGED_BASICS: [&str; 9] = [
    "C019", "C020", "C021", "C022", "C023", "C024", "C025", "C027", "C028",
];
pub const TARGETS: [&str; 11] = [
    "near", "far", "lowhp", "highhp", "rand", "lowpct", "support", "element", "focus", "boss",
    "heroes",
];
const MOB_LOOKS: [&str; 11] = [
    "E01", "E02", "E03", "E04", "E05", "E06", "E07", "E08", "E09", "E10", "E11",
];
const SECT_LOOKS: [&str; 12] = [
    "H01", "H02", "H03", "H04", "H05", "H06", "H07", "H08", "H09", "H10", "H11", "H12",
];
const OLD_LOOKS: [&str; 13] = [
    "C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08", "C09", "C10", "C11", "C12", "C13",
];

/// Race id, default role, looks (first = default) and preferred board row.
struct Race {
    id: &'static str,
    melee: bool,
    looks: &'static [&'static str],
    row: u32,
    level_x: f64,
}
const RACES: [Race; 10] = [
    Race {
        id: "nhan",
        melee: true,
        looks: &["H21", "H15"],
        row: 0,
        level_x: 1.0,
    },
    Race {
        id: "linh",
        melee: false,
        looks: &["H24", "H20", "H35"],
        row: 2,
        level_x: 1.0,
    },
    Race {
        id: "thu",
        melee: true,
        looks: &["H22"],
        row: 0,
        level_x: 1.0,
    },
    Race {
        id: "tien",
        melee: false,
        looks: &["H18"],
        row: 1,
        level_x: 1.0,
    },
    Race {
        id: "ma",
        melee: true,
        looks: &["H14", "H19", "H29", "H38"],
        row: 1,
        level_x: 1.0,
    },
    Race {
        id: "long",
        melee: true,
        looks: &["H25", "H36"],
        row: 0,
        level_x: 0.9,
    },
    Race {
        id: "phuong",
        melee: false,
        looks: &["H17", "H26"],
        row: 1,
        level_x: 1.0,
    },
    Race {
        id: "khoi",
        melee: true,
        looks: &["H27"],
        row: 0,
        level_x: 1.0,
    },
    Race {
        id: "moc",
        melee: false,
        looks: &["H32", "H28"],
        row: 2,
        level_x: 1.0,
    },
    Race {
        id: "huyet",
        melee: true,
        looks: &["H30", "H33"],
        row: 1,
        level_x: 1.0,
    },
];
fn race(id: &str) -> Option<&'static Race> {
    RACES.iter().find(|r| r.id == id)
}
fn race_or_nhan(id: Option<&str>) -> &'static Race {
    id.and_then(race).unwrap_or(&RACES[0])
}
/// What a player of this race may pick: the race's own looks, then the sect looks.
pub fn looks_for(race_id: &str) -> Vec<&'static str> {
    race(race_id)
        .map(|r| r.looks.iter().copied().chain(SECT_LOOKS).collect())
        .unwrap_or_default()
}

/// One skill of the catalog, as the rules need it.
#[derive(Debug, Clone)]
pub struct CatSkill {
    pub id: String,
    pub price: f64,
    /// Its part in the shop draw ([`shop_weight`]).
    pub weight: f64,
    pub typ: String,
    pub melee: bool,
    /// Its elements and its damage type (which may be a sub type).
    pub els: Vec<String>,
}
/// The skills of a catalog ([`api::catalog_json`]), in the engine's order (the shared pool keeps that order).
pub(crate) fn cat_skills(catalog: &str) -> Vec<CatSkill> {
    let v: Value = serde_json::from_str(catalog).expect("catalog");
    v["skills"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|k| CatSkill {
                    id: k["id"].as_str().unwrap_or_default().to_string(),
                    price: k["price"].as_f64().filter(|p| *p != 0.0).unwrap_or(3.0),
                    weight: shop_weight(k["win"].as_f64().unwrap_or(0.5)),
                    typ: k["type"].as_str().unwrap_or_default().to_string(),
                    melee: k["melee"].as_bool().unwrap_or(false),
                    els: k["elements"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .chain([&k["dtype"]])
                        .filter_map(|e| e.as_str().map(String::from))
                        .collect(),
                })
                .collect()
        })
        .unwrap_or_default()
}

/// One boss or mob of `foes.json`: its picture, name, element (one of [`ELEMENTS`]) and drawn size.
#[derive(Deserialize)]
pub struct Foe {
    pub look: String,
    pub name: String,
    pub el: String,
    pub size: f64,
    /// A boss's own strength, on top of what every boss gets: a Thiếu Lâm master lasts longer, a Đường Môn one hits harder.
    #[serde(default = "one")]
    pub hp: f64,
    #[serde(default = "one")]
    pub atk: f64,
}
fn one() -> f64 {
    1.0
}
impl Foe {
    /// Its place in [`ELEMENTS`] and [`RANGED_BASICS`].
    fn el_index(&self) -> usize {
        ELEMENTS.iter().position(|e| *e == self.el).unwrap_or(0)
    }
}
/// Mobs that hunt together.
#[derive(Deserialize)]
pub struct FoePack {
    pub name: String,
    pub mobs: Vec<Foe>,
}
#[derive(Deserialize)]
pub struct Foes {
    /// The Boss Hoàng Kim, one per boss round.
    pub bosses: Vec<Foe>,
    /// Elite fighters and sacred beasts: one leads each wave of mobs.
    pub leaders: Vec<Foe>,
    pub packs: Vec<FoePack>,
}
/// A Boss Hoàng Kim against the pilot's boss: more HP, softer hits, so the fight
/// lasts longer. A class of 10 fells it about 1 time in 5 in examples/boss.rs; the pilot's numbers gave 1 in 25.
const NAMED_BOSS_HP: f64 = 1.15;
const NAMED_BOSS_ATK: f64 = 0.6;
/// The leader of a wave has this many times a mob's HP and attack; the others give up as much, so the wave stays as strong.
const LEADER_X: f64 = 1.5;

/// Who the heroes meet in boss rounds and monster hunts (`foes.json`).
pub fn foes() -> &'static Foes {
    static F: OnceLock<Foes> = OnceLock::new();
    F.get_or_init(|| serde_json::from_str(include_str!("../data/foes.json")).expect("foes.json"))
}

/// A boss's 3 skills: attack skills of its element first, then others; never the same one twice.
fn boss_skills<'a>(cat: &'a [CatSkill], el: &str, seed: u32) -> Vec<&'a str> {
    let (mut own, mut rest): (Vec<&CatSkill>, Vec<&CatSkill>) = cat
        .iter()
        .filter(|k| k.typ == "attack" && !k.melee)
        .partition(|k| k.els.iter().any(|e| e == el));
    let mut r = seed as u64;
    let mut out = vec![];
    while out.len() < 3 && !(own.is_empty() && rest.is_empty()) {
        let from = if own.is_empty() { &mut rest } else { &mut own };
        r = r * 48271 % 2147483647;
        out.push(from.remove((r % from.len() as u64) as usize).id.as_str());
    }
    out
}

/// The themes (one per team, picked in the lobby from the cards its captain draws): `themes.json`, keyed by id ("" = normal rules).
pub fn themes() -> &'static Map<String, Value> {
    static T: OnceLock<Map<String, Value>> = OnceLock::new();
    T.get_or_init(|| serde_json::from_str(include_str!("../data/themes.json")).expect("themes"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RoundKind {
    Pvp,
    Pve,
    Boss,
}
impl RoundKind {
    pub fn name(self) -> &'static str {
        match self {
            RoundKind::Pvp => "pvp",
            RoundKind::Pve => "pve",
            RoundKind::Boss => "boss",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub setup_s: u32,
    pub fight_s: u32,
    /// Questions in the game: sets the level budget per round and the copies per skill in the pool.
    pub rounds: u32,
    pub pattern: Vec<RoundKind>,
    pub cd_scale: f64,
    pub range_scale: f64,
    /// Boss rounds: the two teams may also hit each other.
    pub ffa: bool,
    /// Number of teams, 2–4. With 3–4, a pvp round is a free-for-all: the last team standing wins.
    #[serde(default = "two_teams")]
    pub teams: usize,
    /// Comeback help: a team behind in levels levels up faster (without `economy`, losing pvp teams also get the
    /// draw gold).
    #[serde(default = "yes")]
    pub catch_up: bool,
    /// Boss HP: ×(2 + heroes × this). The pilot used 1: a class of 10 felled it 3 times in 10; at 0.4, 2 in 3 (examples/boss.rs).
    #[serde(default = "boss_hp")]
    pub boss_hp: f64,
    /// Shortest hero skill cooldown, seconds ([`CD_MIN`]; 0 = each skill's own).
    #[serde(default = "cd_min")]
    pub cd_min: f64,
    /// Skills a hero fights with: every active slot ([`SLOTS_MAX`]); the pilot used the first 3.
    #[serde(default = "skills_max")]
    pub skills_max: usize,
    /// Skills use Skill Power (half physical + half magic attack); only Kim is physical. The pilot: off.
    #[serde(default = "yes")]
    pub skill_power: bool,
    /// 2026-12 economy: [`ROUND_GOLD`] each round, more for right answers and won fights, no cap, 8th slot 10.
    /// The pilot: off (base 7, cap 10, a wrong answer 1 gold, 8th slot 11).
    #[serde(default = "yes")]
    pub economy: bool,
    /// 2026-12 rounds: each team's monster wave is its own size (at least 2) and the boss is the
    /// heroes' average level. The pilot: off (waves as big as the biggest team, boss level +5).
    #[serde(default = "yes")]
    pub fair_rounds: bool,
    /// Bosses and mobs with their own name, look and element ([`foes`]); a boss casts skills of its element first.
    /// The pilot: off ("Boss" and "Quái 1…" with 11 shared looks).
    #[serde(default = "yes")]
    pub named_foes: bool,
    /// Strong skills are dealt less often ([`shop_weight`]). The pilot: off (only the copies left count).
    #[serde(default = "yes")]
    pub rare_strong: bool,
    /// Turbo mode: times each hero or boss skill plays per cast, 1 (off) to [`TURBO_MAX`]; MP and cooldown are paid once.
    #[serde(default = "turbo_off")]
    pub turbo: u32,
    /// The skill pack of the game ([`api::Pack`]): the newest when Battle Mode was turned on; 0 = the built-in skills.
    #[serde(default)]
    pub pack: u32,
}
fn turbo_off() -> u32 {
    1
}
fn skills_max() -> usize {
    SLOTS_MAX
}
fn cd_min() -> f64 {
    CD_MIN
}
impl Default for Settings {
    fn default() -> Self {
        Settings {
            setup_s: 20,
            fight_s: 60,
            rounds: ROUNDS,
            pattern: vec![
                RoundKind::Pvp,
                RoundKind::Pve,
                RoundKind::Pvp,
                RoundKind::Boss,
            ],
            cd_scale: CD_SCALE,
            range_scale: RANGE_SCALE,
            ffa: true,
            teams: 2,
            catch_up: true,
            boss_hp: BOSS_HP,
            cd_min: CD_MIN,
            skills_max: SLOTS_MAX,
            skill_power: true,
            economy: true,
            fair_rounds: true,
            named_foes: true,
            rare_strong: true,
            turbo: turbo_off(),
            pack: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OwnedSkill {
    pub id: String,
    pub lv: u32,
    /// Gold value when sold (prices paid, plus theme levels).
    pub val: f64,
    /// Copies taken from the shared pool (given back on sale).
    pub taken: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct Pos {
    pub row: u32,
    pub col: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Points {
    pub str: u32,
    pub int: u32,
    pub agi: u32,
}
impl Points {
    fn get_mut(&mut self, k: &str) -> Option<&mut u32> {
        match k {
            "str" => Some(&mut self.str),
            "int" => Some(&mut self.int),
            "agi" => Some(&mut self.agi),
            _ => None,
        }
    }
    fn sum(&self) -> u32 {
        self.str + self.int + self.agi
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Carry {
    pub gold: f64,
    pub bonus: f64,
    pub levels: f64,
}

/// What the last answer and fight gave this player, for the phone's "this round" line.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Got {
    /// Gold from the last question (the streak theme's included).
    pub gold: i64,
    /// This round's gold before bonuses.
    #[serde(default)]
    pub base: i64,
    /// Gold from the fight before that question.
    #[serde(default)]
    pub fight_gold: i64,
    pub levels: u32,
    pub streak: i64,
    pub fight_levels: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Totals {
    pub dmg: f64,
    pub heal: f64,
    pub kills: f64,
    pub correct: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Player {
    pub id: String,
    pub name: String,
    pub team: String,
    pub race: Option<String>,
    pub look: Option<String>,
    pub role: Option<String>,
    pub el: String,
    pub target: Option<String>,
    pub fav: Option<String>,
    pub gold: i64,
    pub level: u32,
    pub points: Points,
    pub skills: Vec<OwnedSkill>,
    pub bench: Vec<OwnedSkill>,
    pub income: i64,
    pub bonus: i64,
    pub pos: Pos,
    pub pos_set: bool,
    /// The player (or the host) chose this team; a new team count deals out only the others.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub team_picked: bool,
    /// Shop cards: skill ids, "" for a card already bought.
    pub shop: Vec<String>,
    /// Index of the free card (theme), if any.
    pub free: Option<usize>,
    pub slots: usize,
    pub slot_buys: usize,
    pub rolls: u32,
    pub ready: bool,
    pub owner: bool,
    pub carry: Carry,
    pub got: Got,
    /// Gold left unspent when the last setup started (lost).
    pub lost: i64,
    pub grew: Option<String>,
    pub hp_grow: f64,
    pub grown_q: u32,
    pub total: Totals,
}

impl Player {
    pub fn new(id: &str, name: &str, team: &str, code: &str) -> Player {
        Player {
            id: id.into(),
            name: name.chars().take(16).collect(),
            team: team.into(),
            race: None,
            look: None,
            role: None,
            el: ELEMENTS[(hash31(&format!("{code}{id}"), 11) % 9) as usize].into(),
            target: None,
            fav: None,
            gold: 0,
            level: START_LEVEL,
            points: Points::default(),
            skills: vec![],
            bench: vec![],
            income: 0,
            bonus: 0,
            pos: Pos { row: 1, col: 2 },
            pos_set: false,
            team_picked: false,
            shop: vec![],
            free: None,
            slots: SLOTS_START,
            slot_buys: 0,
            rolls: 0,
            ready: false,
            owner: false,
            carry: Carry::default(),
            got: Got::default(),
            lost: 0,
            grew: None,
            hp_grow: 0.0,
            grown_q: 0,
            total: Totals::default(),
        }
    }
    pub fn free_points(&self) -> i64 {
        self.level as i64 - self.points.sum() as i64
    }
    pub fn melee(&self) -> bool {
        match self.role.as_deref() {
            Some("melee") => true,
            Some("ranged") => false,
            _ => race_or_nhan(self.race.as_deref()).melee,
        }
    }
    pub fn look_of(&self) -> String {
        let r = race_or_nhan(self.race.as_deref());
        match self.look.as_deref() {
            Some(l)
                if RACES.iter().any(|r| r.looks.contains(&l))
                    || SECT_LOOKS.contains(&l)
                    || OLD_LOOKS.contains(&l) =>
            {
                l.into()
            }
            _ => r.looks[0].into(),
        }
    }
    pub fn basic(&self) -> &'static str {
        if self.melee() {
            MELEE_BASIC
        } else {
            RANGED_BASICS[ELEMENTS.iter().position(|e| *e == self.el).unwrap_or(0)]
        }
    }
    fn gain_levels(&mut self, x: f64) -> u32 {
        self.carry.levels += x * race_or_nhan(self.race.as_deref()).level_x;
        let dl = (self.carry.levels + 1e-9).floor();
        self.carry.levels -= dl;
        let dl = dl as u32;
        self.level = (self.level + dl).min(MAX_LEVEL);
        dl
    }
    pub fn slot_price(&self, economy: bool) -> i64 {
        let t = if economy { &SLOT_PRICE_V2 } else { &SLOT_PRICE };
        t[self.slot_buys.min(t.len() - 1)]
    }
}

/// One answer of the last question, as the quiz saw it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnswerResult {
    pub id: String,
    pub correct: bool,
    pub fast: bool,
}

/// A team's share of the last question (the average of its members' results; the gold every owner gets from it).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Bank {
    pub gold: f64,
    pub levels: f64,
    pub right: f64,
    pub n: usize,
}

/// The round's outcome, for the banners and the phones.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Outcome {
    pub mode: RoundKind,
    pub cls: String,
    pub title: String,
    pub sub: String,
    pub won: BTreeMap<String, bool>,
}

/// A fight to run: `setup` is the engine's input; `team` is set for a mob wave (each team has its own).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Plan {
    pub label: String,
    pub team: Option<String>,
    pub setup: Value,
}

/// A request from a phone during the lobby or the setup time.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Action {
    Pick {
        race: String,
        #[serde(default)]
        look: Option<String>,
        #[serde(default)]
        role: Option<String>,
        #[serde(default, rename = "heroName")]
        hero_name: Option<String>,
    },
    Target {
        target: String,
    },
    Role {
        role: String,
    },
    Look {
        look: String,
    },
    Pos {
        row: i64,
        col: i64,
    },
    Buy {
        i: usize,
    },
    Slot,
    Fav {
        #[serde(default)]
        skill: Option<String>,
    },
    Sell {
        skill: String,
    },
    Bench {
        skill: String,
    },
    Unbench {
        skill: String,
        #[serde(default)]
        with: Option<String>,
    },
    Reroll,
    Up {
        skill: String,
    },
    Point {
        attr: String,
        d: i64,
    },
    Ready {
        on: bool,
    },
    Choose {
        who: String,
    },
    /// In the lobby: the player picks their team.
    Team {
        team: String,
    },
    /// The captain sets every hero of the team on one target.
    #[serde(rename = "teamtarget")]
    TeamTarget {
        target: String,
    },
    /// The captain draws the team's [`THEME_CARDS`] theme cards, in the lobby. Drawing again changes nothing.
    #[serde(rename = "drawthemes")]
    DrawThemes,
    /// The captain picks the team's theme among the cards drawn, in the lobby before the first question.
    Theme {
        theme: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Lobby,
    Question,
    Setup,
    Fight,
    Result,
}

/// The battle side of one game.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Battle {
    /// The game's PIN: seeds the shop and the fights.
    pub code: String,
    /// The current question, from 1.
    pub q: u32,
    pub phase: Phase,
    pub settings: Settings,
    pub theme: String,
    /// In join order (the order decides default slots and ties, as in the pilot).
    pub players: Vec<Player>,
    /// Copies left of each skill, in catalog order; made at the first shop.
    pub pool: Option<Vec<(String, u32)>>,
    pub bank: BTreeMap<String, Bank>,
    pub streak: BTreeMap<String, u32>,
    pub chosen: BTreeMap<String, Option<String>>,
    pub wins: BTreeMap<String, u32>,
    pub outcome: Option<Outcome>,
    /// The host picked the hero owners: only they lead heroes, everyone else just plays the quiz.
    #[serde(default)]
    pub manual_owners: bool,
    /// Captains picked by the host (team → player); a team without one has its first hero leader as captain.
    #[serde(default)]
    pub captains: BTreeMap<String, String>,
    /// The attack target the captain set for the whole team (each hero can still change their own).
    #[serde(default)]
    pub team_target: BTreeMap<String, String>,
    /// Each team's theme, picked by its captain on the phone (team → theme id). A team without one uses `theme`.
    #[serde(default)]
    pub team_theme: BTreeMap<String, String>,
    /// The theme cards each team drew (team → theme ids); dealt once per game, whoever is captain.
    #[serde(default)]
    pub theme_cards: BTreeMap<String, Vec<String>>,
}

/// `[...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, start)`.
fn hash31(s: &str, start: u32) -> u32 {
    let mut buf = [0u16; 2];
    s.chars().fold(start, |x, c| {
        (x as u64 * 31 + c.encode_utf16(&mut buf)[0] as u64) as u32
    })
}
/// FNV-1a with `Math.imul`, as the pilot's card roll.
fn fnv(s: &str) -> u32 {
    let mut buf = [0u16; 2];
    s.chars().fold(2166136261u32, |x, c| {
        (x ^ c.encode_utf16(&mut buf)[0] as u32).wrapping_mul(16777619)
    })
}
/// JS `ToUint32` of a (double) product.
fn to_u32(d: f64) -> u32 {
    d.rem_euclid(4294967296.0) as u32
}

/// A board slot's spot when `teams` teams share the field (3–4: [`api::board_spot`]).
pub fn spot_of_n(team: &str, pos: Pos, teams: usize) -> (f64, f64) {
    if teams > 2 {
        let t = team.chars().next().unwrap_or('A');
        return api::board_spot(t, pos.row as f64, pos.col as f64, teams);
    }
    spot_of(team, pos)
}

pub fn spot_of(team: &str, pos: Pos) -> (f64, f64) {
    let x = FIELD_W / 2.0 - (130.0 + pos.row as f64 * 75.0);
    (
        if team == "A" { x } else { FIELD_W - x },
        380.0 + pos.col as f64 * 85.0,
    )
}

impl Battle {
    /// The skills of this game: the pack it started with.
    fn catalog(&self) -> &'static [CatSkill] {
        api::pack(self.settings.pack).cat()
    }
    fn price(&self, sid: &str) -> f64 {
        self.catalog()
            .iter()
            .find(|k| k.id == sid)
            .map(|k| k.price)
            .unwrap_or(3.0)
    }

    pub fn new(code: &str, settings: Settings) -> Battle {
        let nt = settings.teams.clamp(2, MAX_TEAMS);
        Battle {
            code: code.into(),
            q: 0,
            phase: Phase::Lobby,
            settings,
            theme: String::new(),
            players: vec![],
            pool: None,
            bank: BTreeMap::new(),
            streak: BTreeMap::new(),
            chosen: BTreeMap::new(),
            wins: TEAMS[..nt].iter().map(|t| (t.to_string(), 0)).collect(),
            outcome: None,
            manual_owners: false,
            captains: BTreeMap::new(),
            team_target: BTreeMap::new(),
            team_theme: BTreeMap::new(),
            theme_cards: BTreeMap::new(),
        }
    }

    /// The teams in this game (A, B, then C and D when the host asks for 3 or 4).
    pub fn teams(&self) -> &'static [&'static str] {
        &TEAMS[..self.settings.teams.clamp(2, MAX_TEAMS)]
    }

    /// The host sets the number of teams (lobby only). Players on a team that goes away move to the smallest
    /// team left; new teams start empty, so players pick them (or the host moves them).
    pub fn set_teams(&mut self, n: usize) -> Result<(), &'static str> {
        if !(2..=MAX_TEAMS).contains(&n) {
            return Err("INVALID");
        }
        if self.phase != Phase::Lobby {
            return Err("BATTLE_BUSY");
        }
        if n == self.settings.teams {
            return Ok(());
        }
        self.settings.teams = n;
        for &t in self.teams() {
            self.wins.entry(t.to_string()).or_insert(0);
        }
        self.wins.retain(|t, _| TEAMS[..n].contains(&t.as_str()));
        // Who moves: players on a team that went away, and everyone who never picked a team (they are dealt
        // out again over the new teams, in join order, onto the smallest team each time).
        let moving: Vec<String> = self
            .players
            .iter()
            .filter(|p| !p.team_picked || !TEAMS[..n].contains(&p.team.as_str()))
            .map(|p| p.id.clone())
            .collect();
        let was: Vec<(String, String, bool)> = moving
            .iter()
            .map(|id| {
                let p = self.player(id).unwrap();
                (id.clone(), p.team.clone(), p.owner)
            })
            .collect();
        for id in &moving {
            let i = self.idx(id).unwrap();
            self.players[i].team = String::new();
        }
        for (id, old, was_owner) in was {
            let i = self.idx(&id).unwrap();
            let t = self.balance_team();
            self.players[i].team = t.into();
            if t != old {
                self.players[i].owner = false;
                self.players[i].pos_set = false;
                self.place_default(i);
                if was_owner && self.manual_owners {
                    let _ = self.set_owner(&id, true);
                }
            }
        }
        self.fill_owners();
        Ok(())
    }

    pub fn player(&self, id: &str) -> Option<&Player> {
        self.players.iter().find(|p| p.id == id)
    }
    fn idx(&self, id: &str) -> Option<usize> {
        self.players.iter().position(|p| p.id == id)
    }
    /// A team's theme id (its captain's pick, else the game's).
    pub fn theme_of(&self, t: &str) -> &str {
        self.team_theme.get(t).unwrap_or(&self.theme)
    }
    /// Deals a team its theme cards, once: different themes, every one as likely (never the normal rules).
    fn deal_themes(&mut self, t: &str) {
        if self.theme_cards.contains_key(t) {
            return;
        }
        let mut deck: Vec<&String> = themes().keys().filter(|k| !k.is_empty()).collect();
        let mut rng = Rng::from_text(&format!("themes|{}|{t}", self.code));
        let cards = (0..THEME_CARDS.min(deck.len()))
            .map(|_| {
                let i = rng.int(0, deck.len() as i64 - 1) as usize;
                deck.swap_remove(i).clone()
            })
            .collect();
        self.theme_cards.insert(t.into(), cards);
    }
    /// The quiz starts: teams and themes are fixed. A team whose captain picked no card gets the first of its
    /// three, unless the host set a theme for the whole game.
    pub fn leave_lobby(&mut self) {
        self.phase = Phase::Question;
        if !self.theme.is_empty() {
            return;
        }
        for &t in self.teams() {
            if !self.team_theme.contains_key(t) {
                self.deal_themes(t);
                self.team_theme
                    .insert(t.into(), self.theme_cards[t][0].clone());
            }
        }
    }
    fn theme_v(&self, t: &str) -> Option<&'static Value> {
        themes().get(self.theme_of(t))
    }
    fn shop_rule(&self, t: &str, k: &str, d: f64) -> f64 {
        self.theme_v(t)
            .and_then(|t| t["shop"][k].as_f64())
            .unwrap_or(d)
    }
    fn reward_x(&self, t: &str) -> f64 {
        self.theme_v(t)
            .and_then(|t| t["reward_x"].as_f64())
            .filter(|x| *x != 0.0)
            .unwrap_or(1.0)
    }
    fn lv_budget(&self) -> f64 {
        (END_LEVEL - START_LEVEL as f64)
            / if self.settings.rounds > 0 {
                self.settings.rounds as f64
            } else {
                ROUNDS as f64
            }
    }
    pub fn round_kind(&self) -> RoundKind {
        let p = &self.settings.pattern;
        if p.is_empty() {
            return RoundKind::Pvp;
        }
        p[(self.q.max(1) as usize - 1) % p.len()]
    }

    /// The smaller team gets the next player.
    pub fn balance_team(&self) -> &'static str {
        let n = |t: &str| self.players.iter().filter(|p| p.team == t).count();
        let mut best = "A";
        for &t in self.teams() {
            if n(t) < n(best) {
                best = t;
            }
        }
        best
    }
    /// Adds a player (lobby or a late join) on the smaller team.
    pub fn join(&mut self, id: &str, name: &str) -> &Player {
        if self.idx(id).is_none() {
            let t = self.balance_team();
            let p = Player::new(id, name, t, &self.code);
            self.players.push(p);
            let i = self.players.len() - 1;
            self.place_default(i);
        }
        &self.players[self.idx(id).unwrap()]
    }

    /// Takes a player out (kicked): their skills go back to the pool.
    pub fn remove(&mut self, id: &str) {
        if let Some(i) = self.idx(id) {
            let p = self.players.remove(i);
            for k in p.skills.iter().chain(p.bench.iter()) {
                self.pool_add(&k.id, k.taken as i64);
            }
        }
    }

    /// Marks the first [`OWNERS`] players of each team as hero owners (bigger teams share them).
    pub fn fill_owners(&mut self) {
        if self.manual_owners {
            return;
        }
        for &t in self.teams() {
            let mut n = self
                .players
                .iter()
                .filter(|p| p.team == t && p.owner)
                .count();
            for p in self.players.iter_mut().filter(|p| p.team == t && !p.owner) {
                if n >= OWNERS {
                    break;
                }
                p.owner = true;
                n += 1;
            }
        }
    }

    /// The host makes a player a hero owner (leader) or not. The first pick switches the game to owners
    /// chosen by hand: from then on only the starred players lead heroes, at most [`OWNERS`] per team.
    pub fn set_owner(&mut self, id: &str, on: bool) -> Result<(), &'static str> {
        if matches!(self.phase, Phase::Setup | Phase::Fight) {
            return Err("BATTLE_BUSY");
        }
        let i = self.idx(id).ok_or("NOT_FOUND")?;
        if !self.manual_owners {
            // switching to leaders picked by hand starts from today's leaders, so one tap changes one player
            let now: Vec<bool> = self.players.iter().map(|p| self.is_owner(p)).collect();
            self.manual_owners = true;
            for (p, o) in self.players.iter_mut().zip(now) {
                p.owner = o;
            }
        }
        let t = self.players[i].team.clone();
        if on
            && !self.players[i].owner
            && self
                .players
                .iter()
                .filter(|p| p.team == t && p.owner)
                .count()
                >= OWNERS
        {
            return Err("TEAM_FULL");
        }
        self.players[i].owner = on;
        Ok(())
    }

    /// The team's captain: the one the host picked while they still lead a hero there, else the team's first
    /// hero leader. The captain makes the team-wide choices (the theme's champion, the team's target).
    pub fn captain_of(&self, t: &str) -> Option<&Player> {
        if let Some(p) = self
            .captains
            .get(t)
            .and_then(|id| self.player(id))
            .filter(|p| p.team == t && self.is_owner(p))
        {
            return Some(p);
        }
        self.players
            .iter()
            .find(|p| p.team == t && self.is_owner(p))
    }

    /// The host makes a hero leader their team's captain (`on: false` goes back to the first leader).
    pub fn set_captain(&mut self, id: &str, on: bool) -> Result<(), &'static str> {
        if self.phase == Phase::Fight {
            return Err("BATTLE_BUSY");
        }
        let p = self.player(id).ok_or("NOT_FOUND")?;
        let t = p.team.clone();
        if on {
            if !self.is_owner(p) {
                return Err("NOT_LEADER");
            }
            self.captains.insert(t, id.into());
        } else if self.captains.get(&t).is_some_and(|c| c == id) {
            self.captains.remove(&t);
        }
        Ok(())
    }

    /// Back to automatic owners: the first [`OWNERS`] of each team (a small team: everyone).
    pub fn auto_owners(&mut self) {
        self.manual_owners = false;
        for p in self.players.iter_mut() {
            p.owner = false;
        }
        self.fill_owners();
    }

    /// The host moves a player to the other team (only outside the setup and the fight).
    pub fn set_team(&mut self, id: &str, team: &str) -> Result<(), &'static str> {
        if matches!(self.phase, Phase::Setup | Phase::Fight) {
            return Err("BATTLE_BUSY");
        }
        if !self.teams().contains(&team) {
            return Err("INVALID");
        }
        let i = self.idx(id).ok_or("NOT_FOUND")?;
        self.players[i].team_picked = true;
        if self.players[i].team != team {
            let was_owner = self.players[i].owner;
            self.players[i].team = team.into();
            self.players[i].owner = false;
            self.players[i].pos_set = false;
            self.place_default(i);
            if was_owner && self.manual_owners {
                let _ = self.set_owner(id, true);
            }
            self.fill_owners();
        }
        Ok(())
    }

    /// Shop cards: copies left in the pool for each card, for the phone.
    pub fn pool_counts(&self, ids: &[String]) -> Vec<u32> {
        ids.iter()
            .map(|id| {
                if id.is_empty() {
                    0
                } else {
                    self.pool.as_ref().map_or(ROUNDS, |_| self.pool_left(id))
                }
            })
            .collect()
    }

    /// The theme's name, text and favourite-skill factor, for the phones.
    pub fn theme_info(&self, team: &str) -> Value {
        let t = self.theme_v(team);
        json!({ "id": self.theme_of(team), "name": t.map(|t| t["name"].clone()).unwrap_or(json!("")), "desc": t.map(|t| t["desc"].clone()).unwrap_or(json!("")),
            "picked": self.team_theme.contains_key(team), "fav": self.shop_rule(team, "fav_x", 0.0), "chosen": t.is_some_and(|t| t["chosen"].is_object()) })
    }

    fn team_size(&self, t: &str) -> usize {
        self.players.iter().filter(|p| p.team == t).count()
    }
    /// Owners hold the heroes; a team with no more members than [`OWNERS`] has everyone as an owner.
    pub fn is_owner(&self, p: &Player) -> bool {
        p.owner || (!self.manual_owners && self.team_size(&p.team) <= OWNERS)
    }
    pub fn owner_ids(&self, team: Option<&str>) -> Vec<String> {
        self.players
            .iter()
            .filter(|p| team.is_none_or(|t| p.team == t) && self.is_owner(p))
            .map(|p| p.id.clone())
            .collect()
    }
    fn taken(&self, i: usize, row: u32, col: u32) -> bool {
        let p = &self.players[i];
        self.players.iter().enumerate().any(|(j, q)| {
            j != i
                && q.team == p.team
                && (self.is_owner(q) || self.phase == Phase::Lobby)
                && q.pos.row == row
                && q.pos.col == col
        })
    }
    /// A new player takes the free slot nearest the middle of the row that suits their race.
    fn place_default(&mut self, i: usize) {
        let pref = self.players[i]
            .race
            .as_deref()
            .and_then(race)
            .map(|r| r.row as i64)
            .unwrap_or(1);
        let rows = [pref, pref + 1, pref - 1, pref + 2, pref - 2, 4, 3, 0];
        for r in rows
            .into_iter()
            .filter(|r| *r >= 0 && *r < BOARD_ROWS as i64)
        {
            for c in [2, 1, 3, 0, 4] {
                if !self.taken(i, r as u32, c) {
                    self.players[i].pos = Pos {
                        row: r as u32,
                        col: c,
                    };
                    return;
                }
            }
        }
        self.players[i].pos = Pos { row: 0, col: 2 };
    }
    pub fn chosen_of(&self, t: &str) -> Option<&Player> {
        let id = self.chosen.get(t)?.as_deref()?;
        self.player(id).filter(|p| p.team == t && self.is_owner(p))
    }

    /// Gold earned (answers, fights): the normal part counts toward the round cap; a theme's extra goes above it.
    fn earn(&mut self, i: usize, g: f64) -> i64 {
        let t = self.players[i].team.clone();
        let rx = self.reward_x(&t);
        let p = &mut self.players[i];
        p.carry.gold += g;
        p.carry.bonus += g * (rx - 1.0);
        let dg = (p.carry.gold + 1e-9).floor();
        let db = (p.carry.bonus + 1e-9).floor();
        p.carry.gold -= dg;
        p.carry.bonus -= db;
        p.income += dg as i64;
        p.bonus += db as i64;
        dg as i64 + db as i64
    }

    /// Answers of one question → resources (no answer = wrong). Levels: every owner gets the average of the team's
    /// results, so a big team earns no more than a small one. Gold: the owner's own answer, plus the team's share
    /// of right answers (the pilot: the team's average, like levels).
    pub fn give_rewards(&mut self, results: &[AnswerResult]) {
        let budget = self.lv_budget();
        for &t in self.teams() {
            let rx = self.reward_x(t);
            let mem: Vec<usize> = (0..self.players.len())
                .filter(|&i| self.players[i].team == t)
                .collect();
            if mem.is_empty() {
                continue;
            }
            let (mut g, mut l, mut right) = (0.0, 0.0, 0usize);
            for &i in &mem {
                let r = results.iter().find(|r| r.id == self.players[i].id);
                let (rg, rl) = match r {
                    Some(r) if r.correct && r.fast => (3.0, 1.0),
                    Some(r) if r.correct => (2.0, 0.8),
                    _ => (1.0, 0.4),
                };
                g += rg;
                l += rl;
                if r.is_some_and(|r| r.correct) {
                    right += 1;
                    self.players[i].total.correct += 1;
                }
            }
            let n = mem.len() as f64;
            let avg = Bank {
                gold: if self.settings.economy {
                    TEAM_RIGHT_GOLD * right as f64 / n
                } else {
                    g / n
                },
                levels: rx * l / n * LV_ANSWER * budget,
                right: right as f64 / n,
                n: mem.len(),
            };
            let streak = self.streak.entry(t.into()).or_insert(0);
            *streak = if avg.right >= 0.5 { *streak + 1 } else { 0 };
            let streak = *streak as f64;
            let sk = self.shop_rule(t, "streak_max", 0.0);
            let sb = if sk != 0.0 && streak >= 2.0 {
                sk.min(streak - 1.0) as i64
            } else {
                0
            };
            for id in self.owner_ids(Some(t)) {
                let i = self.idx(&id).unwrap();
                let fight_gold = self.players[i].income + self.players[i].bonus;
                let own = match results.iter().find(|r| r.id == id) {
                    Some(r) if r.correct && r.fast => RIGHT_GOLD + FAST_GOLD,
                    Some(r) if r.correct => RIGHT_GOLD,
                    _ => 0.0,
                };
                let g = if self.settings.economy {
                    own + avg.gold
                } else {
                    avg.gold
                };
                let dg = self.earn(i, g);
                let dl = self.players[i].gain_levels(avg.levels);
                let p = &mut self.players[i];
                p.bonus += sb;
                p.got = Got {
                    gold: dg + sb,
                    base: 0,
                    fight_gold,
                    levels: dl,
                    streak: sb,
                    fight_levels: 0,
                };
            }
            self.bank.insert(t.into(), avg);
        }
    }

    fn init_pool(&mut self) {
        if self.pool.is_none() {
            let n = if self.settings.rounds > 0 {
                self.settings.rounds
            } else {
                ROUNDS
            };
            self.pool = Some(self.catalog().iter().map(|k| (k.id.clone(), n)).collect());
        }
    }
    fn pool_left(&self, sid: &str) -> u32 {
        self.pool
            .as_ref()
            .and_then(|p| p.iter().find(|(id, _)| id == sid))
            .map(|(_, c)| *c)
            .unwrap_or(0)
    }
    fn pool_add(&mut self, sid: &str, d: i64) {
        if let Some(e) = self
            .pool
            .as_mut()
            .and_then(|p| p.iter_mut().find(|(id, _)| id == sid))
        {
            e.1 = (e.1 as i64 + d).max(0) as u32;
        }
    }
    /// One shop card, rolled on its own from the shared pool: a skill's chance follows its copies left
    /// × its [`shop_weight`] (a theme may weight the player's favourite too).
    fn card(&mut self, i: usize, k: usize, rolls: u32) -> String {
        self.init_pool();
        let fx = self.shop_rule(&self.players[i].team, "fav_x", 0.0);
        let p = &self.players[i];
        let pool = self.pool.as_ref().unwrap();
        let catalog = self.catalog();
        let w: Vec<f64> = pool
            .iter()
            .map(|(id, c)| {
                // a skill removed from the data (a game started before an update) is never dealt
                let Some(k) = catalog.iter().find(|k| &k.id == id) else {
                    return 0.0;
                };
                *c as f64
                    * if self.settings.rare_strong {
                        k.weight
                    } else {
                        1.0
                    }
                    * if fx != 0.0 && p.fav.as_deref() == Some(id) {
                        fx
                    } else {
                        1.0
                    }
            })
            .collect();
        let tot: f64 = w.iter().sum();
        if tot == 0.0 {
            return String::new();
        }
        let h = fnv(&format!(
            "{}|{}|{}|{}|{}",
            self.code, p.id, self.q, rolls, k
        ));
        let mut r = to_u32(h as f64 * 2654435761.0) as f64 / 4294967296.0 * tot;
        for (j, wj) in w.iter().enumerate() {
            r -= wj;
            if r < 0.0 {
                return pool[j].0.clone();
            }
        }
        pool[pool.len() - 1].0.clone()
    }
    fn roll_shop(&mut self, i: usize) {
        let nc = (SLOTS_MAX + 2).min(
            self.players[i].slots
                + self.shop_rule(&self.players[i].team, "extra_cards", 0.0) as usize,
        );
        let rolls = self.players[i].rolls;
        let shop: Vec<String> = (0..nc).map(|k| self.card(i, k, rolls)).collect();
        let free = self
            .theme_v(&self.players[i].team)
            .and_then(|t| t["shop"]["free_cards"].as_f64())
            .unwrap_or(0.0);
        let p = &self.players[i];
        let h = hash31(&format!("{}{}{}{}", self.code, p.id, self.q, p.rolls), 3);
        let p = &mut self.players[i];
        p.shop = shop;
        p.free = if free > 0.0 && !p.shop.is_empty() {
            Some(h as usize % p.shop.len())
        } else {
            None
        };
    }

    /// A new question: the next round number.
    pub fn next_question(&mut self) {
        self.q += 1;
        self.phase = Phase::Question;
        self.outcome = None;
    }

    /// The setup time starts: round gold, a fresh shop and a free slot for every owner.
    pub fn start_setup(&mut self) {
        self.phase = Phase::Setup;
        for &t in self.teams() {
            if self.chosen_of(t).is_none() {
                let mut best: Option<&Player> = None;
                for id in self.owner_ids(Some(t)) {
                    let p = self.player(&id).unwrap();
                    if p.race.is_some() && best.is_none_or(|b| p.level > b.level) {
                        best = Some(p);
                    }
                }
                let id = best.map(|p| p.id.clone());
                self.chosen.insert(t.into(), id);
            }
        }
        let (base, cap) = if self.settings.economy {
            (ROUND_GOLD, i64::MAX)
        } else {
            (BASE_MAX.min(BASE_START + self.q as i64), GOLD_CAP)
        };
        for id in self.owner_ids(None) {
            let i = self.idx(&id).unwrap();
            // only the team's chosen hero grows a skill
            let team = &self.players[i].team;
            let grow = self
                .theme_v(team)
                .and_then(|t| t["chosen"]["grow_random"].as_f64())
                .filter(|_| self.chosen_of(team).is_some_and(|c| c.id == id))
                .unwrap_or(0.0);
            let hq = hash31(&format!("{}{}{}", self.code, id, self.q), 5);
            let p = &mut self.players[i];
            p.lost = p.gold;
            p.gold = cap.min(base + p.income) + p.bonus;
            p.got.base = base;
            p.income = 0;
            p.bonus = 0;
            p.grew = None;
            if grow != 0.0 {
                let n = p
                    .skills
                    .iter()
                    .chain(p.bench.iter())
                    .filter(|k| k.lv < SKILL_MAX)
                    .count();
                if n > 0 {
                    let pick = hq as usize % n;
                    let k = p
                        .skills
                        .iter_mut()
                        .chain(p.bench.iter_mut())
                        .filter(|k| k.lv < SKILL_MAX)
                        .nth(pick)
                        .unwrap();
                    k.lv += 1;
                    k.val += grow;
                    p.grew = Some(k.id.clone());
                }
            }
            p.rolls = 0;
            p.ready = false;
            self.roll_shop(i);
            // Only heroes placed automatically are spread out; a square a player picked may be shared.
            let pos = self.players[i].pos;
            if !self.players[i].pos_set && self.taken(i, pos.row, pos.col) {
                self.place_default(i);
            }
        }
    }

    /// A skill's gold when a player of team `t` sells it.
    pub fn sell_value(&self, t: &str, k: &OwnedSkill) -> i64 {
        ((self.shop_rule(t, "sell_pct", SELL_PCT) * k.val).floor() as i64).max(1)
    }

    /// A player's request during the lobby or the setup time. `Err` is a short reason for the phone.
    pub fn apply(&mut self, id: &str, a: &Action) -> Result<(), &'static str> {
        let i = self.idx(id).ok_or("Not in this game")?;
        let lobby = self.phase == Phase::Lobby;
        if !self.is_owner(&self.players[i]) && !lobby {
            return Err("Only the 5 hero owners set up heroes");
        }
        const READY: &str = "You are ready: tap \"Change\" to edit";
        let ready = self.players[i].ready;
        if matches!(a, Action::DrawThemes | Action::Theme { .. }) {
            let t = self.players[i].team.clone();
            if self.captain_of(&t).map(|c| c.id.as_str()) != Some(id) {
                return Err("Only your captain picks the theme");
            }
            // picked once, before the quiz starts; the setup screens only show it
            if self.phase != Phase::Lobby || self.q > 0 {
                return Err("The theme is picked before the quiz starts");
            }
            let Action::Theme { theme } = a else {
                self.deal_themes(&t);
                return Ok(());
            };
            if !self.theme_cards.get(&t).is_some_and(|c| c.contains(theme)) {
                return Err("Pick one of your theme cards");
            }
            self.team_theme.insert(t, theme.clone());
            return Ok(());
        }
        if let Action::TeamTarget { target } = a {
            let t = self.players[i].team.clone();
            if self.captain_of(&t).map(|c| c.id.as_str()) != Some(id) {
                return Err("Only your captain sets the team's target");
            }
            if !TARGETS.contains(&target.as_str()) {
                return Err("Unknown target");
            }
            if self.phase == Phase::Fight {
                return Err("Wait for the setup time");
            }
            self.team_target.insert(t.clone(), target.clone());
            for p in self.players.iter_mut().filter(|p| p.team == t) {
                p.target = Some(target.clone());
            }
            return Ok(());
        }
        if let Action::Team { team } = a {
            if !lobby {
                return Err("Teams are set when the game starts");
            }
            return self.set_team(id, team).map_err(|e| match e {
                "INVALID" => "No such team",
                e => e,
            });
        }
        match a {
            Action::Pick {
                race: r,
                look,
                role,
                hero_name,
            } => {
                if self.phase != Phase::Lobby
                    && self.phase != Phase::Setup
                    && self.players[i].race.is_some()
                {
                    return Err("The hero is chosen");
                }
                let rr = race(r).ok_or("Unknown hero")?;
                let ok = looks_for(r);
                let p = &mut self.players[i];
                p.race = Some(rr.id.into());
                match look.as_deref() {
                    Some(l) if ok.contains(&l) => p.look = Some(l.into()),
                    _ if p.look.as_deref().is_some_and(|l| ok.contains(&l)) => {}
                    _ => p.look = Some(rr.looks[0].into()),
                }
                if let Some(ro) = role.as_deref().filter(|r| *r == "melee" || *r == "ranged") {
                    p.role = Some(ro.into());
                }
                if let Some(n) = hero_name {
                    p.name = n.chars().take(16).collect();
                }
                if !p.pos_set {
                    self.place_default(i);
                }
                return Ok(());
            }
            Action::Target { target } => {
                if !TARGETS.contains(&target.as_str()) {
                    return Err("Unknown target");
                }
                if ready {
                    return Err(READY);
                }
                self.players[i].target = Some(target.clone());
                return Ok(());
            }
            Action::Role { role } => {
                if role != "melee" && role != "ranged" {
                    return Err("Melee or ranged");
                }
                if ready {
                    return Err(READY);
                }
                self.players[i].role = Some(role.clone());
                return Ok(());
            }
            Action::Look { look } => {
                let r = self.players[i].race.clone().unwrap_or_default();
                if !looks_for(&r).contains(&look.as_str()) {
                    return Err("Unknown look");
                }
                self.players[i].look = Some(look.clone());
                return Ok(());
            }
            Action::Pos { row, col } => {
                if ready {
                    return Err(READY);
                }
                if *row < 0 || *row >= BOARD_ROWS as i64 || *col < 0 || *col >= BOARD_COLS as i64 {
                    return Err("No such slot");
                }
                let p = &mut self.players[i];
                p.pos_set = true;
                p.pos = Pos {
                    row: *row as u32,
                    col: *col as u32,
                };
                return Ok(());
            }
            _ => {}
        }
        // Heroes can be changed any time after the first rewards, except while a fight is being worked out.
        if matches!(self.phase, Phase::Lobby | Phase::Fight) {
            return Err("Wait for the setup time");
        }
        if ready
            && !matches!(
                a,
                Action::Ready { .. } | Action::Choose { .. } | Action::Fav { .. }
            )
        {
            return Err(READY);
        }
        match a {
            Action::Buy { i: ci } => {
                let sid = self.players[i].shop.get(*ci).cloned().unwrap_or_default();
                if sid.is_empty() {
                    return Err("That card is gone");
                }
                let p = &self.players[i];
                let own = p.skills.iter().chain(p.bench.iter()).find(|s| s.id == sid);
                if own.is_some_and(|o| o.lv >= SKILL_MAX) {
                    return Err("Already level 10");
                }
                if own.is_none() && p.skills.len() >= p.slots && p.bench.len() >= BENCH {
                    return Err("Skills and bench are full: sell one or buy a slot");
                }
                let pr = self.price(&sid);
                let c = if p.free == Some(*ci) { 0.0 } else { pr };
                // the sale value books what was paid (a free card sells for the minimum)
                let booked = if self.settings.economy { c } else { pr };
                if (p.gold as f64) < c {
                    return Err("Not enough gold");
                }
                self.init_pool();
                if self.pool_left(&sid) == 0 {
                    return Err("Sold out: every copy of this skill is taken");
                }
                self.pool_add(&sid, -1);
                let p = &mut self.players[i];
                p.gold -= c as i64;
                if let Some(o) = p
                    .skills
                    .iter_mut()
                    .chain(p.bench.iter_mut())
                    .find(|s| s.id == sid)
                {
                    o.val += booked;
                    o.lv += 1;
                    o.taken += 1;
                } else {
                    let k = OwnedSkill {
                        id: sid.clone(),
                        lv: 1,
                        val: booked,
                        taken: 1,
                    };
                    if p.skills.len() < p.slots {
                        p.skills.push(k)
                    } else {
                        p.bench.push(k)
                    }
                }
                p.shop[*ci] = String::new();
                if p.free == Some(*ci) {
                    p.free = None;
                }
                Ok(())
            }
            Action::Slot => {
                let economy = self.settings.economy;
                let p = &self.players[i];
                if p.slots >= SLOTS_MAX {
                    return Err("Already 8 slots");
                }
                let c = p.slot_price(economy);
                if p.gold < c {
                    return Err("Not enough gold");
                }
                let (k, rolls) = (p.shop.len(), p.rolls + 100);
                let card = self.card(i, k, rolls);
                let p = &mut self.players[i];
                p.gold -= c;
                p.slots += 1;
                p.slot_buys += 1;
                p.shop.push(card);
                Ok(())
            }
            Action::Fav { skill } => {
                if let Some(s) = skill.as_deref().filter(|s| !s.is_empty()) {
                    if !self.catalog().iter().any(|k| k.id == s) {
                        return Err("Unknown skill");
                    }
                }
                self.players[i].fav = skill.clone().filter(|s| !s.is_empty());
                Ok(())
            }
            Action::Sell { skill } => {
                let p = &self.players[i];
                let (list, j) = if let Some(j) = p.skills.iter().position(|s| &s.id == skill) {
                    (0, j)
                } else if let Some(j) = p.bench.iter().position(|s| &s.id == skill) {
                    (1, j)
                } else {
                    return Err("Not yours");
                };
                let k = if list == 0 {
                    p.skills[j].clone()
                } else {
                    p.bench[j].clone()
                };
                let v = self.sell_value(&self.players[i].team, &k);
                if self.pool.is_some() {
                    self.pool_add(skill, k.taken as i64);
                }
                let p = &mut self.players[i];
                p.gold += v;
                if list == 0 {
                    p.skills.remove(j);
                } else {
                    p.bench.remove(j);
                }
                Ok(())
            }
            Action::Bench { skill } => {
                let p = &mut self.players[i];
                let j = p
                    .skills
                    .iter()
                    .position(|s| &s.id == skill)
                    .ok_or("Not an active skill")?;
                if p.bench.len() >= BENCH {
                    return Err("The bench is full");
                }
                let k = p.skills.remove(j);
                p.bench.push(k);
                Ok(())
            }
            Action::Unbench { skill, with } => {
                let p = &mut self.players[i];
                let j = p
                    .bench
                    .iter()
                    .position(|s| &s.id == skill)
                    .ok_or("Not on the bench")?;
                let k = p.bench.remove(j);
                if p.skills.len() < p.slots {
                    p.skills.push(k);
                } else {
                    let w = match with {
                        Some(w) => p.skills.iter().position(|s| &s.id == w),
                        None => p.skills.len().checked_sub(1),
                    };
                    let Some(w) = w else {
                        p.bench.insert(j, k);
                        return Err("Not an active skill");
                    };
                    let out = std::mem::replace(&mut p.skills[w], k);
                    p.bench.insert(j, out);
                }
                Ok(())
            }
            Action::Reroll => {
                if self.players[i].gold < REROLL {
                    return Err("Not enough gold");
                }
                let p = &mut self.players[i];
                p.gold -= REROLL;
                p.rolls += 1;
                self.roll_shop(i);
                Ok(())
            }
            Action::Up { skill } => {
                let p = &mut self.players[i];
                if let Some(j) = p
                    .skills
                    .iter()
                    .position(|s| &s.id == skill)
                    .filter(|j| *j > 0)
                {
                    p.skills.swap(j - 1, j);
                }
                Ok(())
            }
            Action::Point { attr, d } => {
                let p = &mut self.players[i];
                let free = p.free_points();
                let v = p.points.get_mut(attr).ok_or("Unknown attribute")?;
                if *d >= 0 {
                    if free < 1 {
                        return Err("No free points");
                    }
                    *v += 1;
                } else {
                    if *v < 1 {
                        return Err("Nothing to take back");
                    }
                    *v -= 1;
                }
                Ok(())
            }
            Action::Ready { on } => {
                self.players[i].ready = *on;
                Ok(())
            }
            Action::Choose { who } => {
                let t = self.players[i].team.clone();
                if self.captain_of(&t).map(|c| c.id.as_str()) != Some(id) {
                    return Err("Only your captain picks the champion");
                }
                let ok = self
                    .player(who)
                    .is_some_and(|q| q.team == t && self.is_owner(q));
                if !ok {
                    return Err("Pick a hero owner of your team");
                }
                self.chosen.insert(t, Some(who.clone()));
                Ok(())
            }
            _ => Err("Unknown action"),
        }
    }

    /// Everyone who sets up a hero this round has pressed Ready.
    pub fn all_ready(&self) -> bool {
        let o = self.owner_ids(None);
        !o.is_empty()
            && o.iter()
                .all(|id| self.player(id).is_some_and(|p| p.ready || p.race.is_none()))
    }

    /// The engine input for one hero (only the points the player spent count).
    pub fn hero_spec(&self, p: &Player) -> Value {
        let r = race_or_nhan(p.race.as_deref());
        let target = p
            .target
            .as_deref()
            .filter(|t| TARGETS.contains(t))
            .unwrap_or("near");
        json!({ "name": p.name, "race": r.id, "level": p.level, "points": p.points, "tag": p.id, "look": p.look_of(),
            "attack": if p.melee() { "melee" } else { "ranged" }, "basic": p.basic(), "el": p.el, "target": target, "club": p.team,
            "skills": p.skills.iter().map(|s| json!({ "id": s.id, "skill_level": s.lv })).collect::<Vec<_>>(), "pos": p.pos })
    }

    /// The hero's main stats as the fight will use them (from spent points only), for the phone.
    pub fn hero_stats(&self, p: &Player) -> Value {
        let spec = self.hero_spec(p);
        let pt = |k: &str| spec["points"][k].as_f64().unwrap_or(0.0);
        let s = crate::stats::hero_stats(
            &api::pack(self.settings.pack).data,
            spec["race"].as_str().unwrap_or("nhan"),
            p.level as f64,
            crate::stats::Points {
                str_: pt("str"),
                int: pt("int"),
                agi: pt("agi"),
            },
        );
        let r = |v: f64| (v * 10.0).round() / 10.0;
        json!({ "hp": (s.hp * (1.0 + p.hp_grow)).round(), "mp": s.mp.round(), "patk": s.patk.round(), "matk": s.matk.round(),
            "spow": ((s.patk + s.matk) / 2.0).round(), "pres": r(s.pres), "mres": r(s.mres), "crit": r(s.crit), "aspd": r(s.aspd), "range": s.range.round(), "move": s.mv.round() })
    }

    /// The fights of this round. pvp: one fight. pve: each team against its own copy of the same wave.
    /// boss: both teams together against one boss. Heroes are side "A" in pve and boss, so winner "A" = cleared.
    pub fn fight_plans(&mut self) -> Vec<Plan> {
        let mode = self.round_kind();
        // each team fights under its own theme: the theme's effects go on that team's heroes (see `heroes`)
        let base = json!({ "limit_s": self.settings.fight_s, "frame_ms": 100, "range_scale": self.settings.range_scale,
            "cd_scale": self.settings.cd_scale, "mode": mode.name(), "ffa": if self.settings.ffa { 1 } else { 0 },
            "theme": {} });
        // sent only when not the engine's own (0 s, 3 skills), so a plan reads as before for the old rules
        let mut base = base;
        if self.settings.cd_min > 0.0 {
            base["cd_min"] = json!(self.settings.cd_min);
        }
        if self.settings.skill_power {
            base["skill_power"] = json!(1);
        }
        if self.settings.skills_max != 3 {
            base["skills_max"] = json!(self.settings.skills_max);
        }
        if self.settings.turbo > 1 {
            base["turbo"] = json!(self.settings.turbo.min(TURBO_MAX));
        }
        if self.settings.pack > 0 {
            base["pack"] = json!(self.settings.pack);
        }
        let seed = hash31(&format!("{}:{}", self.code, self.q), 7);
        for &t in self.teams() {
            let grow = self
                .theme_v(t)
                .and_then(|v| v["chosen"]["hp_grow"].as_f64());
            if let Some(g) = grow.filter(|g| *g != 0.0) {
                if let Some(id) = self.chosen_of(t).map(|p| p.id.clone()) {
                    let i = self.idx(&id).unwrap();
                    let q = self.q;
                    let c = &mut self.players[i];
                    if c.grown_q != q {
                        c.grown_q = q;
                        c.hp_grow += g;
                    }
                }
            }
        }
        let heroes = |t: &str| -> Vec<Value> {
            let th = self.theme_v(t);
            let ch = th.map(|v| &v["chosen"]).filter(|c| c.is_object());
            let res_add = th
                .and_then(|v| v["all"]["res_add"].as_f64())
                .filter(|x| *x != 0.0);
            let share = th.is_some_and(|v| v["battle"]["share"].as_bool().unwrap_or(false));
            let regen = th
                .map(|v| {
                    (
                        v["battle"]["regen_every_s"].as_f64().unwrap_or(0.0),
                        v["battle"]["regen_pct"].as_f64().unwrap_or(0.0),
                    )
                })
                .filter(|(e, p)| *e > 0.0 && *p > 0.0);
            let chosen = self.chosen_of(t).map(|p| p.id.clone());
            self.owner_ids(Some(t))
                .iter()
                .filter_map(|id| self.player(id))
                .filter(|p| p.race.is_some())
                .map(|p| {
                    let mut h = self.hero_spec(p);
                    h["hp_x"] = json!(1.0 + p.hp_grow);
                    if let Some(r) = res_add {
                        h["res_add"] = json!(r);
                    }
                    if share {
                        h["share"] = json!(TEAMS.iter().position(|x| *x == t).unwrap_or(0));
                    }
                    if let Some((every, pct)) = regen {
                        h["regen_every_s"] = json!(every);
                        h["regen_pct"] = json!(pct);
                    }
                    if let (Some(ch), Some(c)) = (ch, chosen.as_deref()) {
                        if c == p.id {
                            for k in ["atk_x", "heal_x", "crit_add", "critd_add", "jump"] {
                                let v = &ch[k];
                                if !v.is_null() && v != &json!(false) && v != &json!(0) {
                                    h[k] = v.clone();
                                }
                            }
                            h["chosen"] = json!(true);
                        }
                    }
                    h
                })
                .collect()
        };
        let nt = self.teams().len();
        // `n` teams share the field: their boards (and where they run in from)
        let at = |t: &str, n: usize, mut h: Value| -> Value {
            let pos: Pos =
                serde_json::from_value(h["pos"].clone()).unwrap_or(Pos { row: 0, col: 2 });
            let (x, y) = spot_of_n(t, pos, n);
            h["spot"] = json!({ "x": x, "y": y });
            h["enter"] = json!(if n > 2 {
                api::board_enter(t.chars().next().unwrap_or('A'), n)
            } else if t == "A" {
                "L"
            } else {
                "R"
            });
            h
        };
        let with = |extra: Value| -> Value {
            let mut s = base.clone();
            for (k, v) in extra.as_object().unwrap() {
                s[k] = v.clone();
            }
            s
        };
        let all: Vec<(&str, Vec<Value>)> = self.teams().iter().map(|t| (*t, heroes(t))).collect();
        if mode == RoundKind::Pvp {
            let mut s = json!({ "seed": seed });
            for (t, h) in &all {
                s[format!("team_{}", t.to_lowercase())] = json!(h);
            }
            return vec![Plan {
                label: "pvp".into(),
                team: None,
                setup: with(s),
            }];
        }
        let atk: Vec<&str> = self
            .catalog()
            .iter()
            .filter(|k| k.typ == "attack" && !k.melee)
            .map(|k| k.id.as_str())
            .collect();
        let n_all: usize = all.iter().map(|(_, h)| h.len()).sum();
        let lv = if n_all > 0 {
            (all.iter()
                .flat_map(|(_, h)| h.iter())
                .map(|h| h["level"].as_f64().unwrap_or(10.0))
                .sum::<f64>()
                / n_all as f64)
                .round()
        } else {
            10.0
        };
        if mode == RoundKind::Boss {
            let mut r = seed as u64;
            let mut pick = || {
                r = r * 48271 % 2147483647;
                atk[(r % atk.len() as u64) as usize]
            };
            let skills: Vec<Value> = (0..3)
                .map(|_| json!({ "id": pick(), "skill_level": 8 }))
                .collect();
            let s = seed as usize;
            let mut boss = json!({ "name": "Boss", "race": "thu", "level": (lv + if self.settings.fair_rounds { 0.0 } else { 5.0 }).min(100.0), "points": { "str": 20, "int": 20, "agi": 5 },
                "tag": "boss", "look": MOB_LOOKS[s % MOB_LOOKS.len()], "attack": "ranged", "basic": RANGED_BASICS[s % RANGED_BASICS.len()],
                "el": ELEMENTS[s % ELEMENTS.len()], "mob": true, "club": "M", "hp_x": 2.0 + n_all as f64 * self.settings.boss_hp, "atk_x": 1.2, "size": 1.7,
                "skills": skills, "spot": { "x": FIELD_W / 2.0, "y": 550 }, "enter": "" });
            if self.settings.named_foes {
                let foe = &foes().bosses[s % foes().bosses.len()];
                boss["name"] = json!(foe.name);
                boss["look"] = json!(foe.look);
                boss["el"] = json!(foe.el);
                boss["basic"] = json!(RANGED_BASICS[foe.el_index()]);
                boss["size"] = json!(foe.size);
                boss["hp_x"] =
                    json!((2.0 + n_all as f64 * self.settings.boss_hp) * NAMED_BOSS_HP * foe.hp);
                boss["atk_x"] = json!(NAMED_BOSS_ATK * foe.atk);
                boss["skills"] = json!(boss_skills(self.catalog(), &foe.el, seed)
                    .iter()
                    .map(|id| json!({ "id": id, "skill_level": 8 }))
                    .collect::<Vec<_>>());
            }
            let team_a: Vec<Value> = all
                .into_iter()
                .flat_map(|(t, hs)| hs.into_iter().map(move |h| (t, h)))
                .map(|(t, h)| at(t, nt, h))
                .collect();
            return vec![Plan {
                label: "boss".into(),
                team: None,
                setup: with(
                    json!({ "seed": seed, "limit_s": self.settings.fight_s + 30, "team_a": team_a, "team_b": [boss] }),
                ),
            }];
        }
        // pve: a wave as big as the biggest team (at least 3), a bit weaker than the heroes, on the other side's board.
        // Each team fights alone, so it stands on the left (A, C) or right (B, D) board of the 2-team field.
        let n = all.iter().map(|(_, h)| h.len()).max().unwrap_or(0);
        let side = |t: &str| if t == "A" || t == "C" { "A" } else { "B" };
        let fair = self.settings.fair_rounds;
        let own: BTreeMap<&str, usize> = all.iter().map(|(t, h)| (*t, h.len())).collect();
        let wave = |t: &str| -> Vec<Value> {
            let size = if fair {
                own.get(t).copied().unwrap_or(0).max(2)
            } else {
                n.max(3)
            };
            let other = if side(t) == "A" { "B" } else { "A" };
            let s = seed as usize;
            (0..size)
                .map(|i| {
                    let pos = Pos { row: [0, 0, 1, 1, 2][i % 5] + (i as u32 / 5) % 3, col: [2, 0, 4, 1, 3][i % 5] };
                    let ranged = i % 3 == 2;
                    let (x, y) = spot_of(other, pos);
                    let mut mob = json!({ "name": format!("Quái {}", i + 1), "race": if ranged { "linh" } else { "thu" }, "level": (lv - 2.0).max(1.0),
                        "points": { "str": 0, "int": 0, "agi": 0 }, "tag": format!("mob{i}"), "look": MOB_LOOKS[(s + i * 3) % MOB_LOOKS.len()],
                        "attack": if ranged { "ranged" } else { "melee" }, "el": ELEMENTS[(s + i) % ELEMENTS.len()],
                        "basic": if ranged { RANGED_BASICS[(s + i) % RANGED_BASICS.len()] } else { MELEE_BASIC },
                        "mob": true, "club": "M", "hp_x": 0.8, "atk_x": 0.6, "skills": [], "spot": { "x": x, "y": y },
                        "enter": if other == "A" { "L" } else { "R" } });
                    if self.settings.named_foes {
                        let pack = &foes().packs[s % foes().packs.len()].mobs;
                        let lead = &foes().leaders[s / 7 % foes().leaders.len()];
                        let k = i.saturating_sub(1);
                        let foe = if i == 0 { lead } else { &pack[k % pack.len()] };
                        let again = k / pack.len();
                        let x = if i == 0 {
                            LEADER_X
                        } else {
                            (size as f64 - LEADER_X) / (size as f64 - 1.0)
                        };
                        mob["hp_x"] = json!(0.8 * x);
                        mob["atk_x"] = json!(0.6 * x);
                        mob["name"] = json!(if again > 0 {
                            format!("{} {}", foe.name, again + 1)
                        } else {
                            foe.name.clone()
                        });
                        mob["look"] = json!(foe.look);
                        mob["el"] = json!(foe.el);
                        mob["size"] = json!(foe.size);
                        if ranged {
                            mob["basic"] = json!(RANGED_BASICS[foe.el_index()]);
                        }
                    }
                    mob
                })
                .collect()
        };
        all.into_iter()
            .filter(|(_, h)| !h.is_empty())
            .map(|(t, h)| Plan {
                label: format!("pve{t}"),
                team: Some(t.into()),
                setup: with(json!({ "seed": seed, "team_a": h.into_iter().map(|x| at(side(t), 2, x)).collect::<Vec<_>>(), "team_b": wave(t) })),
            })
            .collect()
    }

    /// Runs the round's fights (the engine, natively). Each result keeps its plan's `team` and `mode`.
    pub fn run_fights(plans: &[Plan]) -> Vec<Value> {
        plans
            .iter()
            .map(|pl| {
                let mut r: Value = serde_json::from_str(&api::battle_json(&pl.setup.to_string()))
                    .unwrap_or(json!({}));
                r["team"] = json!(pl.team);
                r["label"] = json!(pl.label);
                if r["mode"].is_null() {
                    r["mode"] = pl.setup["mode"].clone();
                }
                r
            })
            .collect()
    }

    /// Rewards after the round's fights: pvp = the winning team; pve = each team that clears its wave (+1 gold
    /// to the faster); boss = by each team's share of the damage to the boss, +3 gold each if it falls.
    pub fn settle(&mut self, results: &[Value]) -> Outcome {
        let budget = self.lv_budget();
        let teams = self.teams();
        let mut kf: BTreeMap<&str, f64> = teams.iter().map(|t| (*t, 0.0)).collect();
        for res in results {
            let mode = res["mode"].as_str().unwrap_or("pvp");
            let units = res["units"].as_array().cloned().unwrap_or_default();
            for &t in teams {
                if mode == "pve" && res["team"].as_str() != Some(t) {
                    continue;
                }
                let summon = |u: &Value| u["summon"].as_bool().unwrap_or(false);
                let club = |u: &Value| u["club"].as_str().unwrap_or("").to_string();
                let mine: Vec<&Value> = units
                    .iter()
                    .filter(|u| !summon(u) && club(u) == t)
                    .collect();
                let foes = units
                    .iter()
                    .filter(|u| {
                        !summon(u)
                            && club(u) != t
                            && (mode != "boss" || u["mob"].as_bool().unwrap_or(false))
                    })
                    .count();
                if mine.is_empty() || foes == 0 {
                    continue;
                }
                if mode == "boss" {
                    let bd = mob_dmg(res);
                    let sum: f64 = teams.iter().map(|x| bd[x]).sum();
                    kf.insert(t, bd[t] / if sum != 0.0 { sum } else { 1.0 });
                } else {
                    let kills: f64 = mine
                        .iter()
                        .map(|u| u["stat"]["kills"].as_f64().unwrap_or(0.0))
                        .sum();
                    kf.insert(t, (kills / foes as f64).min(1.0));
                }
            }
        }
        // catch-up: a team whose heroes are behind the strongest team's average level gets up to twice the
        // round's level share (full at 5 levels behind), so one early win does not decide the whole game
        let avg = |b: &Battle, t: &str| -> Option<f64> {
            let ls: Vec<f64> = b
                .owner_ids(Some(t))
                .iter()
                .filter_map(|id| b.player(id))
                .map(|p| p.level as f64)
                .collect();
            (!ls.is_empty()).then(|| ls.iter().sum::<f64>() / ls.len() as f64)
        };
        let top = teams
            .iter()
            .filter_map(|t| avg(self, t))
            .fold(f64::MIN, f64::max);
        let behind: BTreeMap<&str, f64> = teams
            .iter()
            .map(|t| {
                let gap = if self.settings.catch_up {
                    avg(self, t).map_or(0.0, |a| top - a)
                } else {
                    0.0
                };
                (*t, (gap / 5.0).clamp(0.0, 1.0))
            })
            .collect();
        for &t in teams {
            let rx = self.reward_x(t);
            for id in self.owner_ids(Some(t)) {
                let i = self.idx(&id).unwrap();
                let dl = self.players[i]
                    .gain_levels(rx * budget * (LV_ROUND * (1.0 + behind[t]) + LV_KILLS * kf[t]));
                self.players[i].got.fight_levels = dl;
            }
        }
        for res in results {
            for u in res["units"].as_array().into_iter().flatten() {
                if u["summon"].as_bool().unwrap_or(false) {
                    continue;
                }
                if let Some(i) = u["tag"].as_str().and_then(|t| self.idx(t)) {
                    let tot = &mut self.players[i].total;
                    tot.dmg += u["stat"]["dmg"].as_f64().unwrap_or(0.0);
                    tot.heal += u["stat"]["heal"].as_f64().unwrap_or(0.0);
                    tot.kills += u["stat"]["kills"].as_f64().unwrap_or(0.0);
                }
            }
        }
        let (win_gold, lose_gold) = if self.settings.economy {
            (WIN_GOLD_V2, 0.0)
        } else {
            (WIN_GOLD, DRAW_GOLD)
        };
        let give = |b: &mut Battle, t: &str, g: f64| {
            for id in b.owner_ids(Some(t)) {
                let i = b.idx(&id).unwrap();
                b.earn(i, g);
            }
        };
        let mode = results
            .first()
            .and_then(|r| r["mode"].as_str())
            .unwrap_or("none");
        let out = if results.is_empty() {
            // nobody has a hero yet: no fight, no rewards
            Outcome {
                mode: self.round_kind(),
                cls: "draw".into(),
                title: "Không có trận".into(),
                sub: "Chưa có tướng nào".into(),
                won: teams.iter().map(|t| (t.to_string(), false)).collect(),
            }
        } else if mode == "pve" {
            let mut cl: BTreeMap<&str, Option<f64>> = teams.iter().map(|t| (*t, None)).collect();
            for r in results {
                if let Some(t) = r["team"]
                    .as_str()
                    .and_then(|t| teams.iter().find(|x| **x == t))
                {
                    cl.insert(
                        t,
                        if r["winner"] == "A" && wave_cleared(r) {
                            r["secs"].as_f64()
                        } else {
                            None
                        },
                    );
                }
            }
            let mut done: Vec<&str> = teams.iter().copied().filter(|t| cl[t].is_some()).collect();
            done.sort_by(|a, b| cl[a].partial_cmp(&cl[b]).unwrap());
            for &t in teams {
                if let Some(s) = cl[t] {
                    let faster =
                        done.first() == Some(&t) && done.len() > 1 && s < cl[done[1]].unwrap();
                    give(self, t, win_gold + if faster { 1.0 } else { 0.0 });
                } else {
                    give(self, t, lose_gold);
                }
            }
            let sub = teams
                .iter()
                .map(|t| {
                    format!(
                        "{}: {}",
                        team_name(t),
                        cl[t]
                            .map(|s| format!("dọn sạch sau {} s", fmt_num(s)))
                            .unwrap_or_else(|| "chưa xong".into())
                    )
                })
                .collect::<Vec<_>>()
                .join(" · ");
            Outcome {
                mode: RoundKind::Pve,
                cls: done.first().copied().unwrap_or("draw").into(),
                title: "Săn quái".into(),
                sub,
                won: teams
                    .iter()
                    .map(|t| (t.to_string(), cl[t].is_some()))
                    .collect(),
            }
        } else if mode == "boss" {
            let res = &results[0];
            let d = mob_dmg(res);
            let sum: f64 = teams.iter().map(|x| d[x]).sum();
            let tot = if sum != 0.0 { sum } else { 1.0 };
            let mut top = "A";
            for &t in teams {
                if d[t] > d[top] {
                    top = t;
                }
            }
            let killed = wave_cleared(res);
            for &t in teams {
                give(
                    self,
                    t,
                    (6.0 * d[t] / tot).round() + if killed { 3.0 } else { 0.0 },
                );
            }
            Outcome {
                mode: RoundKind::Boss,
                cls: top.into(),
                title: if killed {
                    "Boss bị hạ!"
                } else {
                    "Boss còn sống"
                }
                .into(),
                sub: format!(
                    "Sát thương lên boss: {}",
                    teams
                        .iter()
                        .map(|t| format!(
                            "{} {}%",
                            short_name(t),
                            fmt_num((100.0 * d[t] / tot).round())
                        ))
                        .collect::<Vec<_>>()
                        .join(" · ")
                ),
                won: teams.iter().map(|t| (t.to_string(), killed)).collect(),
            }
        } else {
            let res = &results[0];
            let w = res["winner"].as_str().unwrap_or("draw").to_string();
            if w == "draw" {
                for &t in teams {
                    give(self, t, DRAW_GOLD);
                }
            } else {
                give(self, &w, win_gold);
                *self.wins.entry(w.clone()).or_insert(0) += 1;
                // catch-up without the 2026-12 economy: the losing teams still get the draw gold
                if self.settings.catch_up {
                    for &t in teams.iter().filter(|t| **t != w) {
                        give(self, t, lose_gold);
                    }
                }
            }
            let sub = if res["reason"] == "time" {
                format!(
                    "Hết giờ · HP còn lại: {}",
                    teams
                        .iter()
                        .map(|t| format!(
                            "{} {}%",
                            short_name(t),
                            fmt_num(res["hp_pct"][*t].as_f64().unwrap_or(0.0))
                        ))
                        .collect::<Vec<_>>()
                        .join(" · ")
                )
            } else {
                format!(
                    "Hạ gục toàn đội sau {} s",
                    fmt_num(res["secs"].as_f64().unwrap_or(0.0))
                )
            };
            Outcome {
                mode: RoundKind::Pvp,
                title: if w == "draw" {
                    "Hòa!".into()
                } else {
                    format!("{} thắng!", team_name(&w))
                },
                sub,
                won: teams.iter().map(|t| (t.to_string(), w == *t)).collect(),
                cls: w,
            }
        };
        self.phase = Phase::Result;
        self.outcome = Some(out.clone());
        out
    }
}

/// A number as JS prints it (no ".0" on whole numbers).
fn fmt_num(x: f64) -> String {
    if x.fract() == 0.0 && x.abs() < 1e15 {
        format!("{}", x as i64)
    } else {
        format!("{x}")
    }
}

/// A mob wave (or the boss) is cleared only when no mob is standing in the last frame.
pub fn wave_cleared(r: &Value) -> bool {
    let (Some(frames), Some(units)) = (r["frames"].as_array(), r["units"].as_array()) else {
        return false;
    };
    let Some(last) = frames.last().and_then(|f| f.as_array()) else {
        return false;
    };
    !units.iter().enumerate().any(|(i, u)| {
        u["mob"].as_bool().unwrap_or(false)
            && last
                .get(i)
                .and_then(|a| a.get(4))
                .and_then(|f| f.as_u64())
                .is_some_and(|f| f & 1 == 1)
    })
}

/// Damage to the boss (or mobs) by real team; a summon's hits count for its owner's team.
pub fn mob_dmg(res: &Value) -> BTreeMap<&'static str, f64> {
    let mut d: BTreeMap<&'static str, f64> = TEAMS.iter().map(|t| (*t, 0.0)).collect();
    let units = res["units"].as_array().cloned().unwrap_or_default();
    for e in res["events"].as_array().into_iter().flatten() {
        if e[1] != "dmg" {
            continue;
        }
        let to = e[3].as_u64().and_then(|i| units.get(i as usize));
        if !to.is_some_and(|u| u["mob"].as_bool().unwrap_or(false)) {
            continue;
        }
        let mut u = e[2].as_u64().and_then(|i| units.get(i as usize));
        if let Some(s) = u.filter(|s| s["summon"].as_bool().unwrap_or(false)) {
            if let Some(o) = s["owner"].as_u64() {
                u = units.get(o as usize);
            }
        }
        if let Some(u) = u.filter(|u| !u["mob"].as_bool().unwrap_or(false)) {
            if let Some(t) = TEAMS.iter().find(|t| u["club"] == **t) {
                *d.get_mut(t).unwrap() += e[4].as_f64().unwrap_or(0.0);
            }
        }
    }
    d
}
