//! Skills published from the workshop: preparing one, and playing it through a skill pack.
use myquiz_battle::api::data;
use myquiz_battle::api::{
    battle_json, has_pack, load_game_pack, load_pack, pack_catalog_json, phone_catalog,
};
use myquiz_battle::publish::{prepare, prepare_with, Options, Workshop};
use myquiz_battle::rules::{Battle, Settings};
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;

fn draft() -> Value {
    json!({ "id": "K901", "name": "Thử kiếm", "type": "attack", "power": 150, "mp": 15, "cd": [2, 2, 2, 2], "subs": ["Lôi"], "elements": [],
        "tiers": [
            [{ "d": "fly", "p": "P363", "share": 900 }],
            [{ "combo": "C901" }],
            [],
            [{ "d": "sky", "p": "P001", "area": 6, "dmg": "area" }],
        ] })
}
fn workshop() -> Workshop {
    let combo = json!({ "id": "C901", "type": "combo", "tiers": [[{ "d": "ring", "p": "P334", "n": 8, "hit": [{ "d": "show", "p": "P315" }] }], [], [], []] });
    Workshop {
        skills: vec![combo],
        ..Default::default()
    }
}

#[test]
fn a_published_skill_is_balanced_and_plays_in_its_pack_only() {
    let p = prepare(&draft(), &workshop(), true).unwrap();
    // the combo's pieces are written in, and T1 (9 times the usual hit) is brought down
    assert_eq!(p.skill["tiers"][1][0]["p"], "P334");
    assert!(p.skill["tiers"][1][0].get("combo").is_none());
    let raw = prepare(&draft(), &workshop(), false).unwrap();
    assert!(raw.tiers[0].one.unwrap() > 3.0, "{:?}", raw.tiers[0]);
    assert!(raw.notes.iter().any(|n| n.starts_with("T1 wins")));
    assert!(p.tiers[0].scale < 0.5, "{:?}", p.tiers[0]);
    let (was, is) = (raw.tiers[0].win.unwrap(), p.tiers[0].win.unwrap());
    assert!((is - 0.5).abs() < (was - 0.5).abs(), "{was} -> {is}");
    assert!(!p.tiers[2].filled);
    // its win rate in test fights is kept with it and sets its chance in the shop
    assert_eq!(p.skill["win"], json!(p.win));
    assert!(p.win > 0.0 && p.win < 1.0 && p.chance > 0.0 && p.chance < 0.1);
    assert!(p.skill["tiers_vi"][0].as_str().unwrap().contains("Lôi"));

    assert!(!has_pack(901));
    load_pack(901, &json!([p.skill]).to_string()).unwrap();
    let cat = pack_catalog_json(901);
    assert!(cat.contains("K901") && !pack_catalog_json(0).contains("K901"));
    let on_phone = |rev| phone_catalog(rev)["skills"].as_array().unwrap().len();
    assert_eq!(on_phone(901), on_phone(0) + 1);

    let setup = |pack: u32| {
        let hero = json!({ "name": "A", "race": "nhan", "level": 30, "points": { "str": 5, "int": 5, "agi": 5 }, "skills": [{ "id": "K901", "skill_level": 1 }] });
        let foe = json!({ "name": "B", "race": "nhan", "level": 30, "points": { "str": 5, "int": 5, "agi": 5 }, "skills": [] });
        battle_json(
            &json!({ "seed": 3, "pack": pack, "team_a": [hero], "team_b": [foe] }).to_string(),
        )
    };
    assert!(setup(901).contains("\"K901\""));
    assert!(!setup(0).contains("\"K901\""));

    // a game deals from its own pack
    let settings = Settings {
        pack: 901,
        ..Settings::default()
    };
    let mut b = Battle::new("123456", settings);
    b.join("p1", "An");
    b.fill_owners();
    b.leave_lobby();
    b.next_question();
    b.start_setup();
    assert!(b.pool.unwrap().iter().any(|(id, _)| id == "K901"));
}

#[test]
fn the_saved_skill_gets_the_balanced_numbers_so_publishing_it_as_it_is_keeps_them() {
    // a linked combo, a piece tied to another, a sub-piece, a heal and a beast preset
    let mut k = draft();
    k["tiers"][2] = json!([
        { "d": "fly", "p": "P363", "share": "300", "hit": [{ "d": "show", "p": "P315", "dmg": "area" }] },
        { "d": "fly", "p": "P334", "leash": 1 },
        { "d": "show", "p": "P315", "dmg": "heal", "share": 40 },
        { "d": "summon", "p": "B02", "beastId": "A02" },
    ]);
    k["note"] = json!("mine");
    let p = prepare(&k, &workshop(), true).unwrap();
    let own = p.draft.expect("its numbers changed");
    assert_eq!(own["note"], "mine");
    assert_eq!(own["tiers"][2][1]["leash"], 1);
    assert_eq!(own["tiers"][2][2]["share"], 40);
    assert_ne!(own["cd"], k["cd"]);
    let again = prepare(&own, &workshop(), false).unwrap();
    assert!(again.draft.is_none());
    assert_eq!(again.skill, p.skill);
}

#[test]
fn proposed_cooldowns_grow_with_the_level_and_can_be_left_out() {
    let opt = |balance, cooldowns, stop| {
        let stop = AtomicBool::new(stop);
        let live = &[];
        prepare_with(
            &draft(),
            &workshop(),
            &Options {
                balance,
                cooldowns,
                live,
                stop: &stop,
            },
        )
    };
    let p = opt(true, false, false).unwrap();
    let hints: Vec<f64> = p.tiers.iter().filter_map(|t| t.cd_hint).collect();
    assert_eq!(hints.len(), 2, "T4 does no damage");
    assert!(hints.windows(2).all(|w| w[1] >= w[0] + 0.5), "{hints:?}");
    assert_eq!(p.skill["cd"], json!([2, 2, 2, 2]));
    assert!(opt(true, true, true).unwrap_err()[0].contains("stopped"));
}

#[test]
fn a_skill_is_compared_with_the_ones_published_now() {
    let live: Vec<Value> = (data().skills.values())
        .map(|k| {
            let mut k: Value = serde_json::from_str(&k.to_string()).unwrap();
            k["power"] = json!(k["power"].as_f64().unwrap_or(0.0) * 2.0);
            k
        })
        .filter(|k| k["type"] == "attack")
        .collect();
    let opt = Options {
        balance: false,
        cooldowns: false,
        live: &live,
        stop: &AtomicBool::new(false),
    };
    let strong = prepare_with(&draft(), &workshop(), &opt).unwrap();
    let usual = prepare(&draft(), &workshop(), false).unwrap();
    let (a, b) = (&strong.tiers[1], &usual.tiers[1]);
    assert!(a.one.unwrap() < 0.7 * b.one.unwrap(), "{a:?} {b:?}");
    assert!(a.win < b.win, "{a:?} {b:?}");
    // the shop's odds do not depend on what else is published
    assert_eq!(strong.win, usual.win);
}

#[test]
fn a_skill_the_game_cannot_play_is_refused_with_every_reason() {
    let mut k = draft();
    k["name"] = json!("");
    k["tiers"][0][0]["p"] = json!("P999");
    k["tiers"][3][0]["area"] = json!(1_000_000_000);
    let e = prepare(&k, &workshop(), true).unwrap_err().join("\n");
    assert!(
        e.contains("name") && e.contains("P999") && e.contains("hits per cast"),
        "{e}"
    );
    let empty = json!({ "id": "K902", "name": "x", "type": "attack", "tiers": [[], [], [], []] });
    assert!(prepare(&empty, &workshop(), true).is_err());
    assert!(prepare(&workshop().skills[0], &workshop(), true).is_err());
}

#[test]
fn a_skill_published_without_a_win_rate_gets_one_when_a_game_loads_it() {
    let p = prepare(&draft(), &workshop(), true).unwrap();
    let mut old = p.skill.clone();
    old.as_object_mut().unwrap().remove("win");
    load_game_pack(902, &json!([old]).to_string()).unwrap();
    let cat: Value = serde_json::from_str(&pack_catalog_json(902)).unwrap();
    let k = cat["skills"].as_array().unwrap().iter();
    let k = k.clone().find(|k| k["id"] == "K901").unwrap();
    assert_eq!(k["win"], json!(p.win));
}

/// Plays a one-piece skill once at a foe, and returns the fight and the times of the skill's hits.
fn publish_and_cast(rev: u32, piece: Value) -> (Value, Vec<f64>) {
    let k = json!({ "id": "K903", "name": "Hồi kiếm", "type": "attack", "power": 10, "tiers": [[piece], [], [], []] });
    let p = prepare(&k, &Workshop::default(), false).unwrap();
    cast_once(rev, p.skill["tiers"][0][0].clone())
}
fn cast_once(rev: u32, piece: Value) -> (Value, Vec<f64>) {
    let k = json!({ "id": "K903", "name": "Hồi kiếm", "type": "attack", "power": 10, "mp": 1, "cd": 600, "range": 400, "tiers": [[piece], [], [], []] });
    load_pack(rev, &json!([k]).to_string()).unwrap();
    let hero = |name: &str, skills: Value| json!({ "name": name, "race": "nhan", "level": 60, "points": { "str": 5, "int": 5, "agi": 5 }, "skills": skills });
    let setup = json!({ "seed": 3, "pack": rev, "team_a": [hero("A", json!([{ "id": "K903", "skill_level": 1 }]))], "team_b": [hero("B", json!([]))] });
    let r: Value = serde_json::from_str(&battle_json(&setup.to_string())).unwrap();
    let hits = r["events"].as_array().unwrap().iter();
    let hits = hits
        .filter(|e| e.to_string().contains("\"K903\"") && e.to_string().contains("\"dmg\""))
        .map(|e| e[0].as_f64().unwrap())
        .collect();
    (r, hits)
}

#[test]
fn a_piece_that_returns_hits_again_on_the_way_back_after_any_move() {
    for (i, d) in [
        "fly", "home", "fan", "ring", "sky", "show", "orbit", "scatter", "appear", "overhead",
        "pierce", "wall", "chain", "dash", "chop",
    ]
    .iter()
    .enumerate()
    {
        let rev = 910 + 3 * i as u32;
        let piece = json!({ "d": d, "p": "P363", "n": 1, "r": 400, "dmg": "single", "imp": 1 });
        let (_, once) = cast_once(rev, piece.clone());
        assert_eq!(once.len(), 1, "{d}");
        for (j, to) in ["caster", "start"].iter().enumerate() {
            let mut back = piece.clone();
            back["next"] = json!(to);
            let (r, hits) = cast_once(rev + 1 + j as u32, back);
            // an orbit ends beside the caster, so nobody has to be on its way back
            if *d != "orbit" {
                assert_eq!(hits.len(), 2, "{d} {to}: {hits:?}");
            }
            let layers = r["vis_layers"].as_array().unwrap();
            assert!(layers.iter().any(|l| l["_back"].is_number()), "{d} {to}");
        }
    }
}

#[test]
fn the_old_return_tick_box_still_returns() {
    let (_, hits) = publish_and_cast(970, json!({ "d": "pierce", "p": "P363", "back": 1 }));
    assert_eq!(hits.len(), 2);
    // on a move that never offered it, it had no effect
    let (_, hits) = publish_and_cast(971, json!({ "d": "overhead", "p": "P363", "back": 1 }));
    assert_eq!(hits.len(), 1);
}

#[test]
fn a_fan_spreads_at_equal_angles_and_only_hits_who_it_meets() {
    let (r, hits) = publish_and_cast(
        980,
        json!({ "d": "fan", "p": "P363", "n": 5, "spread": 120 }),
    );
    let vis = r["vis"].as_array().unwrap().iter();
    let mut angles: Vec<f64> = vis
        .filter(|v| v[2] == "fan")
        .map(|v| {
            let n = |i: usize| v[i].as_f64().unwrap();
            (n(8) - n(5)).atan2(n(7) - n(4)).to_degrees()
        })
        .collect();
    angles.sort_by(|a, b| a.partial_cmp(b).unwrap());
    assert_eq!(angles.len(), 5);
    for w in angles.windows(2) {
        assert!((w[1] - w[0] - 30.0).abs() < 1.0, "{angles:?}");
    }
    assert_eq!(hits.len(), 1, "the four outer pieces miss a lone enemy");
    // pieces that converge all reach it
    let all = json!({ "d": "fan", "p": "P363", "n": 5, "spread": 120, "converge": 1 });
    assert_eq!(publish_and_cast(981, all).1.len(), 5);
}
