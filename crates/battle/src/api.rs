//! JSON entry points shared by the game server (native) and the arena page (wasm, see `battle-wasm`):
//! the catalog, a player's seeded shop and one team fight. Same input gives the same fight everywhere.
use crate::{
    arena::Arena,
    data::Data,
    game,
    json::{self, Value},
    quiz, skill, stats, team,
};

static DATA: std::sync::OnceLock<Data> = std::sync::OnceLock::new();

fn file(name: &str) -> Option<String> {
    Some(
        match name {
            "skills.json" => include_str!("../data/skills.json"),
            "combos.json" => include_str!("../data/combos.json"),
            "pieces.json" => include_str!("../data/pieces.json"),
            "elements.json" => include_str!("../data/elements.json"),
            "heroes.json" => include_str!("../data/heroes.json"),
            "allies.json" => include_str!("../data/allies.json"),
            "maps.json" => include_str!("../data/maps.json"),
            "win_rates.json" => include_str!("../data/win_rates.json"),
            "game.json" => include_str!("../data/game.json"),
            _ => return None,
        }
        .to_string(),
    )
}

/// The skills built into the engine (skill pack 0).
pub fn data() -> &'static Data {
    DATA.get_or_init(|| Data::from_files(&file).expect("battle data"))
}

/// A skill pack: the built-in data with the skills published from the workshop (`/skills`) laid over it.
/// Packs are numbered and never change, and a game keeps the number it started with (`Settings::pack`), so the
/// server's fight and the arena's replay always use the same skills. Pack 0 is the built-in data.
pub struct Pack {
    pub rev: u32,
    pub data: Data,
    /// The skills laid over the built-in ones, as published.
    raw: Vec<serde_json::Value>,
    catalog: std::sync::OnceLock<Vec<crate::rules::CatSkill>>,
    phone: std::sync::OnceLock<serde_json::Value>,
}

type Packs = std::sync::RwLock<std::collections::HashMap<u32, &'static Pack>>;
static PACKS: std::sync::OnceLock<Packs> = std::sync::OnceLock::new();

fn packs() -> &'static Packs {
    PACKS.get_or_init(|| {
        let base = Pack::new(0, vec![]).expect("battle data");
        std::sync::RwLock::new([(0, &*Box::leak(Box::new(base)))].into())
    })
}

impl Pack {
    /// Builds a pack without registering it (the publish check fights with a skill before it is out).
    pub fn new(rev: u32, skills: Vec<serde_json::Value>) -> Result<Pack, String> {
        let mut d = data().clone();
        for k in &skills {
            let id = k["id"]
                .as_str()
                .filter(|i| !i.is_empty())
                .ok_or("skill without id")?;
            if !d.skills.contains_key(id) {
                d.skill_order.push(id.to_string());
            }
            d.skills
                .insert(id.to_string(), json::parse(&k.to_string())?);
        }
        Ok(Pack {
            rev,
            data: d,
            raw: skills,
            catalog: Default::default(),
            phone: Default::default(),
        })
    }
    pub(crate) fn cat(&self) -> &[crate::rules::CatSkill] {
        self.catalog
            .get_or_init(|| crate::rules::cat_skills(&catalog_of(&self.data)))
    }
}

pub fn has_pack(rev: u32) -> bool {
    packs().read().unwrap().contains_key(&rev)
}

/// A loaded pack. One that was not loaded gives the built-in skills: callers load a game's pack first.
pub fn pack(rev: u32) -> &'static Pack {
    let p = packs().read().unwrap();
    p.get(&rev).copied().unwrap_or_else(|| p[&0])
}

/// Registers a published pack (`skills`: a JSON list of skills). Loading a number again changes nothing. A pack stays
/// in memory until the process ends: about 1 MB for each one that a game uses.
pub fn load_pack(rev: u32, skills: &str) -> Result<(), String> {
    if has_pack(rev) {
        return Ok(());
    }
    let list: Vec<serde_json::Value> = serde_json::from_str(skills).map_err(|e| e.to_string())?;
    let p = Pack::new(rev, list)?;
    packs()
        .write()
        .unwrap()
        .entry(rev)
        .or_insert_with(|| Box::leak(Box::new(p)));
    Ok(())
}

/// [`load_pack`] for a game that is played here: skills published without a win rate get one first, in test fights
/// that take a few seconds. (The arena page only shows fights, so it does without.)
pub fn load_game_pack(rev: u32, skills: &str) -> Result<(), String> {
    if has_pack(rev) {
        return Ok(());
    }
    let mut list: Vec<serde_json::Value> =
        serde_json::from_str(skills).map_err(|e| e.to_string())?;
    crate::publish::add_win_rates(&mut list)?;
    load_pack(rev, &serde_json::Value::Array(list).to_string())
}

fn n(v: f64) -> Value {
    json::num(v)
}
fn s(v: &str) -> Value {
    json::st(v)
}

/// Everything the setup screens need: skills (name, type, elements, price, win rate in test fights, MP, cooldown per tier, strength) and races.
pub fn catalog_json() -> String {
    catalog_of(data())
}

/// The catalog of a pack.
pub fn pack_catalog_json(rev: u32) -> String {
    catalog_of(&pack(rev).data)
}

fn catalog_of(d: &Data) -> String {
    let skills: Vec<Value> = d
        .arena_skills()
        .iter()
        .filter_map(|id| {
            let k = skill::compile(d, id)?;
            let raw = d.skill(id)?;
            let tiers: Vec<Value> = (0..4)
                .map(|t| n((skill::damage_factor(&k.tiers[t]) * 100.0).round() / 100.0))
                .collect();
            Some(json::obj(vec![
                ("id", s(id)),
                ("name", s(&k.name)),
                ("type", s(&k.typ)),
                ("dtype", s(&k.dtype)),
                ("elements", raw.get("elements").clone()),
                ("price", n(team::PRICE)),
                ("win", n(d.win_rate(id))),
                ("power", n(k.power)),
                ("melee", Value::Bool(k.melee)),
                ("mp", Value::Arr(k.mp.iter().map(|x| n(*x)).collect())),
                ("cd", Value::Arr(k.cd.iter().map(|x| n(*x)).collect())),
                ("factor", Value::Arr(tiers)),
                ("icon", raw.get("icon_png").clone()),
            ]))
        })
        .collect();
    let mut races = vec![];
    for r in stats::races(d) {
        let rv = d.heroes.get("races").get(&r);
        races.push(json::obj(vec![
            ("id", s(&r)),
            ("name", rv.get("name").clone()),
            ("en", rv.get("en").clone()),
            ("note", rv.get("note").clone()),
            ("traits", rv.get("traits").clone()),
            ("level1", rv.get("level1").clone()),
        ]));
    }
    json::obj(vec![
        ("skills", Value::Arr(skills)),
        ("races", Value::Arr(races)),
        ("attributes", d.heroes.get("attributes").clone()),
        ("game", d.game.clone()),
    ])
    .to_string()
}

/// A player's shop: `{code, pid, turn, rolls, n}` → `["K017", ...]` (seeded, same everywhere).
pub fn shop_json(input: &str) -> String {
    let d = data();
    let v = match json::parse(input) {
        Ok(v) => v,
        Err(e) => return format!("{{\"error\":{:?}}}", e),
    };
    let pool = d.arena_skills();
    let p: Vec<&str> = pool.iter().map(|x| x.as_str()).collect();
    let out = game::shop_roll(
        v.get("code").s(),
        v.get("pid").s(),
        v.get("turn").f(1.0) as u32,
        v.get("rolls").f(0.0) as u32,
        &p,
        v.get("n").f(5.0) as usize,
    );
    Value::Arr(out.into_iter().map(s).collect()).to_string()
}

/// One team fight.
/// Input: `{seed, limit_s (default 60), frame_ms (default 100), team_a:[hero], team_b:[hero]}`;
/// hero = `{name, race, level, points:{str,int,agi}, skills:[{id, skill_level}], look, tag, pos:{row:0 front…4 back, col:0…4}}` (the formation board slot; an old `lane:0…1` is read as col = lane·4).
/// The fight runs until one side has no hero left or the time limit; at the limit the side with the higher
/// remaining HP % (HP left ÷ max HP of all its heroes, the dead count as 0) wins; within 1 point is a draw.
/// Output: `{winner, secs, reason, hp_pct:{A,B}, alive:{A,B}, units:[meta], frames:[[...per unit...]], events:[[t,kind,from,to,amt,what]], heroes:[stats]}`.
/// The fight field (stage px; ground distance counts y twice, so FIELD_H is a deep field).
pub const FIELD_W: f64 = 1800.0;
pub const FIELD_H: f64 = 1000.0;
/// Board slot → spot (must match game.js spotOf): x = FIELD_W/2 − (ROW_X0 + row·ROW_DX), y = COL_Y0 + col·COL_DY.
const ROW_X0: f64 = 130.0;
const ROW_DX: f64 = 75.0;
const COL_Y0: f64 = 380.0;
const COL_DY: f64 = 85.0;
const MARCH: f64 = 380.0;

/// Board slot → spot when 3–4 teams fight at once (must match game.js spotOf). The boards stand around the
/// field's centre at equal distance (on the ground, where y counts twice), each facing the centre: 3 teams at
/// 210°, 330° and 90° (A upper left, B upper right, C bottom), 4 teams in the corners (A upper left, B upper
/// right, C lower left, D lower right). Row 0 is the front (nearest the centre), rows 75 apart, columns 120.
pub fn board_spot(team: char, row: f64, col: f64, teams: usize) -> (f64, f64) {
    let (r, t) = (
        MULTI_R0[teams.min(4)] + row * ROW_DX,
        (col - 2.0) * MULTI_COL,
    );
    let a = board_angle(team, teams).to_radians();
    let (gx, gy) = (r * a.cos() - t * a.sin(), r * a.sin() + t * a.cos());
    (FIELD_W / 2.0 + gx, MULTI_CY + gy / 2.0)
}
/// The direction (degrees, y down) from the field's centre to a team's board when 3–4 teams fight.
pub fn board_angle(team: char, teams: usize) -> f64 {
    match (team, teams) {
        ('A', 3) => 210.0,
        ('B', 3) => 330.0,
        (_, 3) => 90.0,
        ('A', _) => 225.0,
        ('B', _) => 315.0,
        ('C', _) => 135.0,
        _ => 45.0,
    }
}
const MULTI_R0: [f64; 5] = [0.0, 0.0, 0.0, 280.0, 300.0];
const MULTI_COL: f64 = 120.0;
const MULTI_CY: f64 = 550.0;

/// Where a team runs in from: "L", "R" or "" (already standing there; a board in the middle).
pub fn board_enter(team: char, teams: usize) -> &'static str {
    if teams <= 2 {
        return if team == 'A' { "L" } else { "R" };
    }
    let c = board_angle(team, teams).to_radians().cos();
    if c < -0.3 {
        "L"
    } else if c > 0.3 {
        "R"
    } else {
        ""
    }
}

pub fn battle_json(input: &str) -> String {
    match json::parse(input) {
        // `pack`: the skill pack of the game (0 or none = the built-in skills)
        Ok(v) => fight(&pack(v.get("pack").f(0.0) as u32).data, &v),
        Err(e) => format!("{{\"error\":{:?}}}", e),
    }
}

/// A fight with the skills of a pack that is not registered (the publish check).
pub fn battle_with(p: &Pack, setup: &serde_json::Value) -> serde_json::Value {
    json::parse(&setup.to_string())
        .ok()
        .and_then(|v| serde_json::from_str(&fight(&p.data, &v)).ok())
        .unwrap_or_default()
}

/// Who wins that fight ("A", "B" or "draw"), without recording it: for the many fights of the publish check.
pub fn winner_with(p: &Pack, setup: &serde_json::Value) -> String {
    json::parse(&setup.to_string()).map_or(String::new(), |v| fight_or_winner(&p.data, &v, true))
}

fn fight(d: &Data, v: &Value) -> String {
    fight_or_winner(d, v, false)
}

/// Plays a fight and returns its recording, or only its winner (`quick`).
fn fight_or_winner(d: &Data, v: &Value, quick: bool) -> String {
    let spec = quiz::spec_from(v);
    let limit = v.get("limit_s").f(60.0) * 1000.0;
    let fms = v.get("frame_ms").f(100.0).max(50.0);
    let mut a = Arena::new(d, spec.seed);
    a.log_events = !quick;
    a.skills_max = v.get("skills_max").f(3.0).max(1.0) as usize;
    a.skill_power = v.get("skill_power").truthy();
    a.add_team('A', &spec.team_a);
    a.add_team('B', &spec.team_b);
    // 3–4 team free-for-all (pvp): `team_c`, `team_d` join as teams 'C' and 'D'; the last team standing wins
    let multi = v.get("team_c").is_set() || v.get("team_d").is_set();
    if multi {
        for (t, key) in [('C', "team_c"), ('D', "team_d")] {
            let list: Vec<_> = v
                .get(key)
                .arr()
                .iter()
                .map(crate::quiz::hero_from)
                .collect();
            a.add_team(t, &list);
        }
        a.multi = true;
    }
    // Where everyone stands. A unit with `spot:{x,y}` goes there (the page lays out boards, mob waves and bosses);
    // otherwise its board slot (row, col) gives the spot. `enter`: "L"/"R" = runs in from that side (the opening march),
    // "" = already there. Default: each team runs in from its own edge.
    // Per unit also: `attack` "melee" | "ranged" (ranged: range × range_scale, and normal attacks reach that far;
    // melee: normal attacks at 90 px), `hp_x` / `atk_x` multipliers (mobs, bosses), `club` (the real team, for shared-side rounds).
    let rscale = v.get("range_scale").f(1.8);
    let mut march = vec![None; a.units.len()];
    let mut reach = vec![0.0; a.units.len()];
    let mut healx = vec![1.0; a.units.len()];
    // a team theme's regen on that team's heroes: (every ms, % of max HP); 0 = the fight-wide `theme` below
    let mut regen = vec![(0.0, 0.0); a.units.len()];
    let mut share = vec![-1i32; a.units.len()];
    let nu = a.units.len();
    let mut lsteal = vec![0.0; nu];
    let (mut revive, mut rtaken, mut pierce, mut cdx) =
        (vec![0.0; nu], vec![1.0; nu], vec![0.0; nu], vec![1.0; nu]);
    // `cd_scale`: every skill cooldown × this (host setting; 1 = the workshop's cooldowns)
    let mut basics: Vec<(usize, String)> = vec![];
    let (mut tmode, mut els, mut jumps) = (
        vec![0u8; a.units.len()],
        vec![-1i8; a.units.len()],
        vec![false; a.units.len()],
    );
    let cd_scale = v.get("cd_scale").f(1.0).max(0.1);
    let mut extra: Vec<(String, bool, f64)> = vec![(String::new(), false, 1.0); a.units.len()];
    for (team, key) in [
        ('A', "team_a"),
        ('B', "team_b"),
        ('C', "team_c"),
        ('D', "team_d"),
    ] {
        let list = v.get(key).arr();
        let mut i = 0;
        for (ui, u) in a
            .units
            .iter_mut()
            .enumerate()
            .filter(|(_, u)| u.team == team && !u.summon)
        {
            let h = list.get(i).cloned().unwrap_or(Value::Null);
            let p = h.get("pos").clone();
            let (tx, ty) = if h.get("spot").is_set() {
                (
                    h.get("spot").get("x").f(FIELD_W / 2.0),
                    h.get("spot").get("y").f(COL_Y0 + 2.0 * COL_DY),
                )
            } else {
                let (row, col) = if p.is_set() {
                    (
                        p.get("row").f(1.0).clamp(0.0, 4.0).round(),
                        if p.get("col").is_set() {
                            p.get("col").f(2.0)
                        } else {
                            p.get("lane").f(0.5) * 4.0
                        }
                        .clamp(0.0, 4.0)
                        .round(),
                    )
                } else {
                    ((i / 5 % 5) as f64, (i % 5) as f64)
                };
                if multi {
                    board_spot(team, row, col, if v.get("team_d").is_set() { 4 } else { 3 })
                } else {
                    let x = FIELD_W / 2.0 - (ROW_X0 + row * ROW_DX);
                    (
                        if team == 'A' { x } else { FIELD_W - x },
                        COL_Y0 + col * COL_DY,
                    )
                }
            };
            i += 1;
            let enter = if h.get("enter").is_null() {
                board_enter(
                    team,
                    if multi {
                        if v.get("team_d").is_set() {
                            4
                        } else {
                            3
                        }
                    } else {
                        2
                    },
                )
                .to_string()
            } else {
                h.get("enter").s().to_string()
            };
            u.x = match enter.as_str() {
                "L" => tx - MARCH,
                "R" => tx + MARCH,
                _ => tx,
            };
            u.y = ty;
            u.face = if tx < FIELD_W / 2.0 {
                0.0
            } else {
                std::f64::consts::PI
            };
            march[ui] = Some((tx, ty));
            // cast range: every hero (not mobs) casts from race range × range_scale. Role: ranged = normal attacks from that same
            // range; melee = normal attacks at 90 px, +15% HP and +5 resist (cap 75) for heroes.
            let mob = h.get("mob").truthy();
            if h.get("attack").is_set() {
                u.hs.range *= rscale;
            }
            match h.get("attack").s() {
                "ranged" => {
                    reach[ui] = u.hs.range * v.get("ranged_reach").f(1.0);
                }
                "melee" => {
                    reach[ui] = 90.0;
                    if !mob {
                        let (mh, mr) = (v.get("melee_hp").f(1.05), v.get("melee_res").f(1.0));
                        u.max *= mh;
                        u.base_max *= mh;
                        u.hp = u.max;
                        u.hs.pres = (u.hs.pres + mr).min(75.0);
                        u.hs.mres = (u.hs.mres + mr).min(75.0);
                    }
                }
                _ => {}
            }
            let hx = h.get("hp_x").f(1.0);
            if hx != 1.0 {
                u.max *= hx;
                u.base_max *= hx;
                u.hp = u.max;
            }
            let ax = h.get("atk_x").f(1.0);
            if ax != 1.0 {
                u.hs.patk *= ax;
                u.hs.matk *= ax;
            }
            // race traits (heroes.json races.<id>.traits): revive %, ranged_taken ×, pierce %, cd_x ×, heal_x ×
            let tr = d.heroes.get("races").get(&u.race).get("traits");
            healx[ui] = h.get("heal_x").f(1.0) * tr.get("heal_x").f(1.0);
            regen[ui] = (
                h.get("regen_every_s").f(0.0) * 1000.0,
                h.get("regen_pct").f(0.0),
            );
            revive[ui] = tr.get("revive").f(0.0);
            rtaken[ui] = tr.get("ranged_taken").f(1.0);
            pierce[ui] = tr.get("pierce").f(0.0);
            cdx[ui] = tr.get("cd_x").f(1.0) * cd_scale;
            lsteal[ui] = tr.get("lifesteal").f(0.0);
            if h.get("share").is_set() {
                share[ui] = h.get("share").f(-1.0) as i32;
            }
            // theme stat adds: crit chance / crit damage (percentage points), resistance (both, capped at 75 like the folder)
            u.hs.crit = (u.hs.crit + h.get("crit_add").f(0.0)).min(100.0);
            u.hs.critd += h.get("critd_add").f(0.0);
            let ra = h.get("res_add").f(0.0);
            if ra != 0.0 {
                u.hs.pres = (u.hs.pres + ra).min(75.0);
                u.hs.mres = (u.hs.mres + ra).min(75.0);
            }
            extra[ui] = (
                h.get("club").str_or(&team.to_string()),
                h.get("mob").truthy(),
                h.get("size").f(1.0),
            );
            // `basic`: the combo that shows this hero's normal attack (a ranged one flies to the foe, the hit lands on arrival)
            if h.get("basic").is_set() {
                basics.push((ui, h.get("basic").s().to_string()));
            }
            // `target`: near | far | lowhp | highhp | rand | lowpct | support | element | focus; `el`: the hero's element
            // (Lôi → Kim, Băng → Thủy, Độc and Phong → Mộc for the five-element cycle); `jump`: the theme's jumper
            tmode[ui] = match h.get("target").s() {
                "far" => 1,
                "lowhp" => 2,
                "highhp" => 3,
                "rand" => 4,
                "lowpct" => 5,
                "support" => 6,
                "element" => 7,
                "focus" => 8,
                "boss" => 9,
                "heroes" => 10,
                _ => 0,
            };
            els[ui] = match h.get("el").s() {
                "Kim" | "Lôi" => 0,
                "Mộc" | "Độc" | "Phong" => 1,
                "Thủy" | "Băng" => 2,
                "Hỏa" => 3,
                "Thổ" => 4,
                _ => -1,
            };
            jumps[ui] = h.get("jump").truthy();
        }
    }
    for (ui, id) in basics {
        a.set_basic(ui, &id);
    }
    // boss rounds: a free-for-all. Hồng's heroes become side 'C', so the two hero teams can hit each other as well as the boss
    if v.get("mode").s() == "boss" && v.get("ffa").f(1.0) != 0.0 {
        // `ffa`: 0 turns it off (host setting)
        for (ui, u) in a.units.iter_mut().enumerate() {
            if u.team == 'A' && !u.summon {
                if let Some(t) = extra
                    .get(ui)
                    .filter(|e| !e.1)
                    .and_then(|e| match e.0.as_str() {
                        "B" => Some('C'),
                        "C" => Some('D'),
                        "D" => Some('E'),
                        _ => None,
                    })
                {
                    u.team = t;
                }
            }
        }
    }
    let mobs: Vec<bool> = (0..a.units.len())
        .map(|ui| extra.get(ui).map_or(false, |e| e.1))
        .collect();
    a.set_tactics(tmode, els, jumps, mobs);
    a.march = march;
    a.march_until = 6000.0;
    a.atk_reach = reach;
    a.heal_x = healx;
    a.share = share;
    a.revived = vec![false; revive.len()];
    a.revive = revive;
    a.ranged_taken = rtaken;
    a.pierce = pierce;
    a.cd_x = cdx;
    a.queue = v.get("queue").f(0.0) > 0.0;
    a.turbo = v
        .get("turbo")
        .f(1.0)
        .clamp(1.0, crate::rules::TURBO_MAX as f64) as u32;
    a.lifesteal = lsteal;
    // theme: heroes (not mobs) heal a share of max HP every few seconds once the fight starts
    let th = v.get("theme");
    let (heal_every, heal_pct) = (
        th.get("regen_every_s").f(0.0) * 1000.0,
        th.get("regen_pct").f(0.0),
    );
    // per unit: its own theme regen, else the fight-wide one (heroes only, not mobs or summons)
    let regen: Vec<(f64, f64)> = regen
        .iter()
        .map(|r| {
            if r.0 > 0.0 && r.1 > 0.0 {
                *r
            } else {
                (heal_every, heal_pct)
            }
        })
        .collect();
    let mut next_heal: Vec<f64> = regen.iter().map(|r| r.0).collect();
    let state = |st: &crate::unit::State| -> f64 {
        use crate::unit::State::*;
        match st {
            Stand => 0.0,
            Run => 1.0,
            Atk => 2.0,
            Hurt => 3.0,
            Die => 4.0,
        }
    };
    let mut frames = vec![];
    let mut ev_from = 0;
    let mut events = vec![];
    let snap = |a: &Arena| -> Value {
        Value::Arr(
            a.units
                .iter()
                .map(|u| {
                    Value::Arr(vec![
                        n(u.x.round()),
                        n(u.y.round()),
                        n((u.hp.max(0.0) / u.max * 1000.0).round()),
                        n(state(&u.state)),
                        n((u.alive() as u8
                            | ((u.stunned(a.t) as u8) << 1)
                            | ((!u.fx.poison.is_empty() as u8) << 2))
                            as f64),
                        n((u.face.to_degrees()).round()),
                        n((u.mp / u.mp_max.max(1.0) * 100.0).round()),
                    ])
                })
                .collect(),
        )
    };
    frames.push(snap(&a));
    let cap = |a: &Arena| {
        limit
            + a.march_end.max(if a.march_end == 0.0 {
                a.march_until
            } else {
                0.0
            })
    };
    while a.over.is_none() && a.t < cap(&a) - 1e-6 {
        a.step(fms.min(cap(&a) - a.t));
        if !quick {
            frames.push(snap(&a));
        }
        for e in a.events[ev_from..].iter().filter(|_| !quick) {
            if matches!(
                e.kind,
                "cast"
                    | "recast"
                    | "dmg"
                    | "heal"
                    | "kill"
                    | "summon"
                    | "attack"
                    | "reflect"
                    | "revive"
                    | "jump"
                    | "leech"
            ) {
                events.push(Value::Arr(vec![
                    n(e.t.round()),
                    s(e.kind),
                    n(e.from as f64),
                    n(e.to as f64),
                    n(e.amt.round()),
                    s(&e.what),
                ]));
            }
        }
        ev_from = a.events.len();
        if a.march_end > 0.0 {
            let t = a.t;
            for (ui, u) in a.units.iter_mut().enumerate() {
                // summons join during the fight (after the setup's units) and never regen
                let Some(&(every, pct)) = regen.get(ui) else {
                    continue;
                };
                if every <= 0.0 || pct <= 0.0 || t - a.march_end < next_heal[ui] {
                    continue;
                }
                next_heal[ui] += every;
                if !u.alive() || u.summon || extra[ui].1 {
                    continue;
                }
                let amt = (u.max * pct / 100.0).min(u.max - u.hp);
                if amt <= 0.5 {
                    continue;
                }
                u.hp += amt;
                u.stat.healed += amt;
                events.push(Value::Arr(vec![
                    n(t.round()),
                    s("heal"),
                    n(ui as f64),
                    n(ui as f64),
                    n(amt.round()),
                    s("theme"),
                ]));
            }
        }
    }
    let pct = |a: &Arena, t: char| {
        let (mut hp, mut mx) = (0.0, 0.0);
        for u in a.units.iter().filter(|u| u.team == t && !u.summon) {
            mx += u.max;
            if u.alive() {
                hp += u.hp.max(0.0);
            }
        }
        if mx > 0.0 {
            hp / mx * 100.0
        } else {
            0.0
        }
    };
    let (pa, pb) = (pct(&a, 'A'), pct(&a, 'B'));
    let out_teams: Vec<(&str, char)> = [("A", 'A'), ("B", 'B'), ("C", 'C'), ("D", 'D')]
        .into_iter()
        .take(if !multi {
            2
        } else if v.get("team_d").is_set() {
            4
        } else {
            3
        })
        .collect();
    let (winner, reason) = match a.over.clone() {
        Some(w) => (w, "knockout"),
        None => (
            (if (pa - pb).abs() < 1.0 {
                "draw"
            } else if pa > pb {
                "A"
            } else {
                "B"
            })
            .to_string(),
            "time",
        ),
    };
    if quick {
        return winner;
    }
    let units: Vec<Value> = a
        .units
        .iter()
        .enumerate()
        .map(|(ui, u)| {
            json::obj(vec![
                ("id", s(&u.id)),
                ("name", s(&u.name)),
                ("team", s(&u.team.to_string())),
                ("summon", Value::Bool(u.summon)),
                ("owner", u.owner.map(|o| n(o as f64)).unwrap_or(Value::Null)),
                (
                    "club",
                    s(&extra
                        .get(ui)
                        .map(|e| e.0.clone())
                        .filter(|c| !c.is_empty())
                        .unwrap_or(u.team.to_string())),
                ),
                (
                    "mob",
                    Value::Bool(extra.get(ui).map(|e| e.1).unwrap_or(false)),
                ),
                ("size", n(extra.get(ui).map(|e| e.2).unwrap_or(1.0))),
                (
                    "reach",
                    n(a.atk_reach.get(ui).cloned().unwrap_or(0.0).max(0.0).round()),
                ),
                ("range", n(u.hs.range.round())),
                ("look", s(&u.look)),
                ("tint", u.tint.clone()),
                ("race", s(&u.race)),
                ("lv", n(u.lv)),
                ("tag", s(&u.tag)),
                ("max", n(u.max)),
                ("born", n(u.born)),
                (
                    "skills",
                    Value::Arr(
                        u.skills
                            .iter()
                            .map(|k| {
                                json::obj(vec![("id", s(&k.k.id)), ("tier", n(k.tier as f64))])
                            })
                            .collect(),
                    ),
                ),
                (
                    "stat",
                    json::obj(vec![
                        ("dmg", n(u.stat.dmg.round())),
                        ("heal", n(u.stat.heal.round())),
                        ("taken", n(u.stat.taken.round())),
                        ("kills", n(u.stat.kills as f64)),
                        ("casts", n(u.stat.casts as f64)),
                        ("crits", n(u.stat.crits as f64)),
                    ]),
                ),
            ])
        })
        .collect();
    // pieces that would start after the end are left out, so a companion's lead moves up in the list
    let mut kept = 0;
    let place: Vec<usize> = (a.vis.iter())
        .map(|x| {
            kept += (x.t <= a.t && !x.gone) as usize;
            kept.saturating_sub(1)
        })
        .collect();
    json::obj(vec![
        ("winner", s(&winner)),
        ("reason", s(reason)),
        ("secs", n(((a.t - a.march_end) / 100.0).round() / 10.0)),
        ("frame_ms", n(fms)),
        ("mode", s(&v.get("mode").str_or("pvp"))),
        (
            "field",
            json::obj(vec![
                ("w", n(FIELD_W)),
                ("h", n(FIELD_H)),
                ("march_ms", n(a.march_end.round())),
            ]),
        ),
        (
            "hp_pct",
            json::obj(
                out_teams
                    .iter()
                    .map(|(k, t)| (*k, n((pct(&a, *t) * 10.0).round() / 10.0)))
                    .collect(),
            ),
        ),
        (
            "alive",
            json::obj(
                out_teams
                    .iter()
                    .map(|(k, t)| (*k, n(a.alive_heroes(*t) as f64)))
                    .collect(),
            ),
        ),
        ("units", Value::Arr(units)),
        ("frames", Value::Arr(frames)),
        ("events", Value::Arr(events)),
        (
            "vis",
            Value::Arr(
                a.vis
                    .iter()
                    .filter(|x| x.t <= a.t && !x.gone)
                    .map(|x| {
                        let mut v = vec![
                            n(x.t.round()),
                            n(x.layer as f64),
                            s(&x.mv),
                            n(x.by as f64),
                            n(x.from.0.round()),
                            n(x.from.1.round()),
                            x.unit.map(|u| n(u as f64)).unwrap_or(n(-1.0)),
                            n(x.to.0.round()),
                            n(x.to.1.round()),
                            n(x.travel.round()),
                            n(x.copy as f64),
                        ];
                        if x.of.is_some() || x.spot.is_some() {
                            v.push(n(x.of.map_or(-1.0, |i| place[i] as f64)));
                        }
                        if let Some((p, q)) = x.spot {
                            v.extend([n((p * 1e3).round() / 1e3), n((q * 1e3).round() / 1e3)]);
                        }
                        if let Some(i) = x.turns {
                            v.resize(11, Value::Null);
                            v.extend([n(-1.0), Value::Null, Value::Null, n(place[i] as f64)]);
                        }
                        Value::Arr(v)
                    })
                    .collect(),
            ),
        ),
        ("vis_layers", Value::Arr(a.vis_layers.clone())),
    ])
    .to_string()
}

// ---- WebAssembly interface ----

/// What a phone needs to show the shop and the hero choice: skill names, effects, elements and prices,
/// and the races. The same for every game with the same skill pack.
pub fn phone_catalog(rev: u32) -> &'static serde_json::Value {
    let pk = pack(rev);
    pk.phone.get_or_init(|| {
        let d = &pk.data;
        let raw: serde_json::Value =
            serde_json::from_str(include_str!("../data/skills.json")).unwrap_or_default();
        let by_id = |id: &str| {
            pk.raw
                .iter()
                .chain(raw.as_array().into_iter().flatten())
                .find(|k| k["id"] == id)
                .cloned()
                .unwrap_or_default()
        };
        let skills: Vec<serde_json::Value> = d
            .arena_skills()
            .iter()
            .map(|id| {
                let k = by_id(id);
                // Many skills have no written effect yet: fall back to the first level's text, then its visual note.
                let text = |v: &serde_json::Value| v.as_str().filter(|t| !t.is_empty()).map(str::to_string);
                let effect = text(&k["effect"])
                    .or_else(|| text(&k["text"][0]))
                    .or_else(|| text(&k["level_names"][0]["alts"][0]["why"]))
                    .unwrap_or_default();
                let els = match k["elements"].as_array() {
                    Some(a) if !a.is_empty() => k["elements"].clone(),
                    _ => k["subtypes"].clone(),
                };
                // MP and cooldown at the first skill level, for the phone's skill tiles
                let ck = skill::compile(d, id);
                let first = |v: Option<&Vec<f64>>| v.and_then(|x| x.first().copied());
                serde_json::json!({ "id": id, "name": k["name"], "type": k["type"], "elements": els,
                    "effect": effect, "effect_vi": text(&k["effect_vi"]), "tiers_en": k["tiers_en"], "tiers_vi": k["tiers_vi"], "icon": k["icon_png"],
                    "price": team::PRICE,
                    "mp": first(ck.as_ref().map(|c| &c.mp)),
                    "cd": first(ck.as_ref().map(|c| &c.cd)) })
            })
            .collect();
        let races: Vec<serde_json::Value> = stats::races(d)
            .iter()
            .map(|r| {
                let rv = d.heroes.get("races").get(r);
                serde_json::json!({ "id": r, "name": rv.get("name").to_string().trim_matches('"'),
                    "en": rv.get("en").to_string().trim_matches('"'), "note": rv.get("note").to_string().trim_matches('"') })
            })
            .collect();
        serde_json::json!({ "skills": skills, "races": races })
    })
}
