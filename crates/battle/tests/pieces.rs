//! Pieces attached to a moving piece: those it drops every so many ms, and those that move along with it.
use myquiz_battle::api::{battle_json, load_pack};
use myquiz_battle::publish::{prepare, Workshop};
use serde_json::{json, Value};

/// One hero casts `tier` (published as pack `rev`) at one foe; the whole fight as the arena gets it.
fn fight(rev: u32, tier: Value) -> Value {
    let id = format!("K{rev}");
    let draft = json!({ "id": id, "name": "Fairy", "type": "attack", "power": 150, "mp": 5, "cd": [5, 5, 5, 5],
        "range": 600, "subs": ["Thủy"], "tiers": [tier, [], [], []] });
    let p = prepare(&draft, &Workshop::default(), false).unwrap();
    load_pack(rev, &json!([p.skill]).to_string()).unwrap();
    let hero = |name: &str, skills: Value| json!({ "name": name, "race": "nhan", "level": 30, "points": { "str": 5, "int": 5, "agi": 5 }, "skills": skills, "attack": "ranged" });
    let setup = json!({ "seed": 3, "pack": rev, "limit_s": 20,
        "team_a": [hero("A", json!([{ "id": id, "skill_level": 1 }]))], "team_b": [hero("B", json!([]))] });
    serde_json::from_str(&battle_json(&setup.to_string())).unwrap()
}
/// The drawn pieces with this picture: `[t, layer, move, by, from x, y, unit, to x, y, travel, copy, of…]`.
fn drawn<'a>(r: &'a Value, p: &str) -> Vec<&'a Vec<Value>> {
    let layers = &r["vis_layers"];
    (r["vis"].as_array().unwrap().iter())
        .map(|v| v.as_array().unwrap())
        .filter(|v| layers[v[1].as_u64().unwrap() as usize]["p"] == p)
        .collect()
}
fn at(v: &[Value], i: usize) -> f64 {
    v[i].as_f64().unwrap()
}
fn skill_damage(r: &Value) -> f64 {
    (r["events"].as_array().unwrap().iter())
        .filter(|e| e[1] == "dmg" && e[5].as_str().unwrap_or("").starts_with('K'))
        .map(|e| e[4].as_f64().unwrap())
        .sum()
}

#[test]
fn a_flying_piece_drops_another_every_200_ms_along_its_path() {
    let fairy =
        |hit: Value| json!([{ "d": "fly", "p": "P363", "speed": 250, "share": 50, "hit": hit }]);
    let splash = json!({ "d": "show", "p": "P315", "pos": "ground", "when": "every", "evMs": 200,
        "dmg": "aoe", "imp": 1, "share": 50, "areaR": 150 });
    let r = fight(911, fairy(json!([splash])));
    let first = drawn(&r, "P363")[0];
    let (t0, travel) = (at(first, 0), at(first, 9));
    let drops: Vec<_> = (drawn(&r, "P315").into_iter())
        .filter(|v| at(v, 0) <= t0 + travel)
        .collect();
    assert_eq!(drops.len(), (travel / 200.0) as usize);
    assert!(drops.len() >= 3, "{travel}");
    for (k, d) in drops.iter().enumerate() {
        assert!((at(d, 0) - t0 - 200.0 * (k as f64 + 1.0)).abs() <= 1.0);
        // it plays under the fairy: as far along the way as the time that has passed
        let u = (at(d, 0) - t0) / travel;
        let x = at(first, 4) + (at(first, 7) - at(first, 4)) * u;
        assert!((at(d, 7) - x).abs() < 30.0, "{d:?} {x}");
    }
    // the drops near the enemy hurt it too
    assert!(skill_damage(&r) > skill_damage(&fight(912, fairy(json!([])))) * 1.2);
}

#[test]
fn a_companion_moves_along_and_drops_beside_the_path() {
    let splash = json!({ "d": "show", "p": "P315", "when": "every", "evMs": 200 });
    let rain = json!({ "d": "show", "p": "P334", "when": "with", "ldx": 60, "ldy": -40, "imp": 3, "hit": [splash] });
    let r = fight(
        913,
        json!([{ "d": "fly", "p": "P363", "speed": 250, "next": "caster", "hit": [rain] }]),
    );
    let (fairy, rain, drops) = (drawn(&r, "P363"), drawn(&r, "P334"), drawn(&r, "P315"));
    // there on both the way out and the way back, and tied to the right piece
    assert_eq!(rain.len(), fairy.len());
    for v in &rain {
        assert_eq!(v[2], "ride");
        let lead = r["vis"][v[11].as_u64().unwrap() as usize]
            .as_array()
            .unwrap();
        assert_eq!((&lead[0], &lead[9]), (&v[0], &v[9]));
        assert!(fairy.contains(&lead));
    }
    let (out, back) = (fairy[0], fairy[1]);
    let u = (at(drops[0], 0) - at(out, 0)) / at(out, 9);
    let x = at(out, 4) + (at(out, 7) - at(out, 4)) * u + 60.0;
    assert!((at(drops[0], 7) - x).abs() < 30.0);
    // the beat goes on during the way back
    let n = (at(back, 0) + at(back, 9) - at(out, 0)) / 200.0;
    let cast: Vec<_> = (drops.iter())
        .filter(|d| at(d, 0) <= at(back, 0) + at(back, 9))
        .collect();
    assert!((cast.len() as f64 - n).abs() <= 1.0, "{} {n}", cast.len());
}

#[test]
fn a_dropped_projectile_flies_to_the_target() {
    let arrow =
        json!({ "d": "fly", "p": "P420", "when": "every", "evMs": 300, "imp": 1, "share": 40 });
    let r = fight(
        914,
        json!([{ "d": "show", "p": "P363", "to": "caster", "life": "dur", "dur": 1000, "hit": [arrow] }]),
    );
    let t0 = at(drawn(&r, "P363")[0], 0);
    let arrows: Vec<_> = (drawn(&r, "P420").into_iter())
        .filter(|v| at(v, 0) < t0 + 1500.0)
        .collect();
    assert_eq!(arrows.len(), 3);
    assert!(arrows.iter().all(|v| v[6] == 1));
    assert!(skill_damage(&r) > 0.0);
}

#[test]
fn an_old_leash_to_a_layer_number_becomes_a_companion() {
    let r = fight(
        915,
        json!([{ "d": "fly", "p": "P363" }, { "d": "show", "p": "P334", "leash": 1, "ldx": 20, "imp": 1 }]),
    );
    let rain = drawn(&r, "P334");
    assert!(!rain.is_empty() && rain.iter().all(|v| v[2] == "ride"));
}

#[test]
fn too_many_drops_are_refused() {
    let hail =
        json!({ "d": "sky", "p": "P315", "area": 20, "when": "every", "evMs": 50, "imp": 5 });
    let draft = json!({ "id": "K916", "name": "Hail", "type": "attack", "tiers": [
        [{ "d": "orbit", "p": "P363", "n": 10, "dur": 9000, "hit": [hail] }], [], [], []] });
    let e = prepare(&draft, &Workshop::default(), false).unwrap_err();
    assert!(e[0].contains("hits per cast"), "{e:?}");
}

#[test]
fn a_summoned_beast_runs_to_its_target_before_it_bites() {
    let sting =
        json!({ "d": "show", "p": "P010", "dmg": "single", "imp": 1, "share": 10, "dbOn": 0 });
    let beast = json!([{ "d": "summon", "p": "B20", "n": 2, "imp": 6, "every": 500, "share": 20, "hit": [sting] }]);
    let r = fight(916, beast.clone());
    let beasts = drawn(&r, "B20");
    let (t0, run) = (at(beasts[0], 0), at(beasts[0], 9));
    assert!(run >= 350.0, "{run}");
    let next = (beasts.iter())
        .map(|v| at(v, 0))
        .find(|t| *t > t0)
        .unwrap_or(1e9);
    let hits: Vec<f64> = (r["events"].as_array().unwrap().iter())
        .filter(|e| e[1] == "dmg" && e[5] == "K916")
        .map(|e| e[0].as_f64().unwrap())
        .filter(|t| *t < next)
        .collect();
    assert!((hits[0] - t0 - run).abs() <= 100.0, "{hits:?} {t0} {run}");
    // the text counts the sub-piece at every bite, and names the beast's own small chance
    let draft = json!({ "id": "K917", "name": "Beast", "type": "attack", "power": 150, "tiers": [beast, [], [], []] });
    let p = prepare(&draft, &Workshop::default(), false).unwrap();
    let text = p.skill["effect"].as_str().unwrap();
    // 2 beasts x 6 bites x (20 + 10) %
    assert!(
        text.starts_with("360% physical damage in 24 hits"),
        "{text}"
    );
    assert!(text.contains("4% chance: paralyze for 0.6s"), "{text}");
}

/// The game pack's beasts, NPCs, bosses and trees: the page's list (`web/public/skills/pack-pieces.json`, the art) and the
/// engine's `pieces.json` hold the same pieces.
#[test]
fn the_game_packs_pieces_are_known_to_the_engine() {
    let list: Vec<Value> =
        serde_json::from_str(include_str!("../../../web/public/skills/pack-pieces.json")).unwrap();
    let d = myquiz_battle::api::data();
    assert_eq!(list.len(), 235);
    for x in &list {
        let id = x["id"].as_str().unwrap();
        let p = (d.pieces.get(id)).unwrap_or_else(|| panic!("{id} is missing"));
        assert_eq!(p.element, x["element"].as_str().unwrap(), "{id}");
        assert_eq!(p.dkind, x["default_debuff"]["kind"].as_str().unwrap());
        assert_eq!(p.half_w, x["sheet"]["art_half_w"].as_f64().unwrap());
        assert!(
            !p.element.is_empty() && p.half_w > 0.0 && p.len > 0.0,
            "{id}"
        );
    }
}

#[test]
fn an_npc_strikes_and_a_tree_grows_as_pieces_not_as_allies() {
    let tree =
        json!({ "d": "show", "p": "T17", "to": "target", "pos": "ground", "rise": 600, "imp": 1 });
    let npc = json!({ "d": "summon", "p": "N51", "imp": 3, "every": 500 });
    let r = fight(918, json!([npc, tree]));
    assert!(!drawn(&r, "N51").is_empty() && !drawn(&r, "T17").is_empty());
    assert!((r["units"].as_array().unwrap().iter()).all(|u| u["summon"] != true));
    assert!(skill_damage(&r) > 0.0);
}
