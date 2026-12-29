//! Allies a skill summons: what the arena needs to draw them.
use myquiz_battle::api::{battle_json, load_pack};
use myquiz_battle::publish::{prepare, Workshop};
use serde_json::{json, Value};

/// One hero summons with `piece` (published as pack `rev`); the ally as the arena gets it.
fn ally(rev: u32, piece: Value) -> Value {
    let id = format!("K{rev}");
    let draft = json!({ "id": id, "name": "Call", "type": "attack", "power": 150, "mp": 5, "cd": [5, 5, 5, 5],
        "range": 600, "subs": ["Thủy"], "tiers": [[piece], [], [], []] });
    let p = prepare(&draft, &Workshop::default(), false).unwrap();
    load_pack(rev, &json!([p.skill]).to_string()).unwrap();
    let hero = |name: &str, skills: Value| json!({ "name": name, "race": "nhan", "level": 30, "points": { "str": 5, "int": 5, "agi": 5 }, "skills": skills, "attack": "ranged" });
    let setup = json!({ "seed": 3, "pack": rev, "limit_s": 20,
        "team_a": [hero("A", json!([{ "id": id, "skill_level": 1 }]))], "team_b": [hero("B", json!([]))] });
    let r: Value = serde_json::from_str(&battle_json(&setup.to_string())).unwrap();
    assert!(r["units"][0]["tint"].is_null(), "heroes keep their colours");
    let units = r["units"].as_array().unwrap();
    units.iter().find(|u| u["summon"] == true).unwrap().clone()
}

#[test]
fn an_ally_keeps_the_colour_chosen_in_the_workshop() {
    let npc = json!({ "name": "Monk", "p": "E01", "tint": "#5ab4ff", "tintS": 90 });
    let u = ally(931, json!({ "d": "summon", "p": "B01", "ally": npc }));
    assert_eq!(u["look"], "E01");
    assert_eq!(u["tint"]["tint"], "#5ab4ff");
    assert_eq!(u["tint"]["tintS"], 90);

    let bw = json!({ "name": "Wolf", "p": "B03", "tintM": "bw" });
    let u = ally(932, json!({ "d": "summon", "p": "B03", "ally": bw }));
    assert_eq!(u["tint"]["tintM"], "bw");
}

#[test]
fn a_colour_set_on_the_summoning_piece_counts_when_the_ally_has_none() {
    let snake = |tint: &str| json!({ "name": "Snake", "p": "B16", "tint": tint });
    let piece = |a: Value| json!({ "d": "summon", "p": "B16", "tint": "#ff3b3b", "ally": a });
    assert_eq!(ally(933, piece(snake("")))["tint"]["tint"], "#ff3b3b");
    assert_eq!(
        ally(934, piece(snake("#4dff6a")))["tint"]["tint"],
        "#4dff6a"
    );
    let plain = json!({ "d": "summon", "p": "B16", "ally": snake("") });
    assert!(ally(935, plain)["tint"].is_null());
}

/// The workshop's game pack presets (`web/public/skills/pack-allies.json`): complete, and playable in a fight.
#[test]
fn the_game_packs_allies_can_be_summoned() {
    use myquiz_battle::rules::ELEMENTS;
    let list: Vec<Value> =
        serde_json::from_str(include_str!("../../../web/public/skills/pack-allies.json")).unwrap();
    let d = myquiz_battle::api::data();
    let mut seen = std::collections::BTreeSet::new();
    for a in &list {
        let s = |k: &str| a[k].as_str().unwrap();
        assert!(seen.insert(s("id")) && seen.insert(s("p")), "{a}");
        assert!(ELEMENTS.contains(&s("el")), "{a}");
        assert!(d.ally(s("id")).is_none(), "{} is taken", s("id"));
        assert!(s("basic") == "melee" || d.combos.contains_key(s("basic")));
    }
    for (i, id) in ["A37", "A66", "A70", "A138"].iter().enumerate() {
        let a = list.iter().find(|a| a["id"] == *id).unwrap();
        let u = ally(
            940 + i as u32,
            json!({ "d": "summon", "p": "B01", "ally": a }),
        );
        assert_eq!(u["look"], a["p"]);
        assert_eq!(u["name"], a["name"]);
    }
}
