//! Which skill a hero casts next with `queue`: the highest T first, then the one that has waited longest.
use myquiz_battle::api::battle_with;
use myquiz_battle::api::pack;
use serde_json::{json, Value};

/// The skills hero 0 casts, in order, against one foe without skills.
fn casts(skills: Value, queue: u8) -> Vec<String> {
    let hero = |skills: Value, level: u32| {
        json!({ "name": "H", "race": "linh", "level": level, "points": { "str": 0, "int": 5, "agi": 5 },
            "skills": skills, "pos": { "row": 0, "col": 2 }, "attack": "ranged" })
    };
    let r = battle_with(
        pack(0),
        &json!({ "seed": 5, "limit_s": 40, "skill_power": 1, "skills_max": 8, "cd_scale": 1.5, "range_scale": 1.8,
            "queue": queue, "team_a": [hero(skills, 20)], "team_b": [hero(json!([]), 30)] }),
    );
    let events = r["events"].as_array().unwrap();
    events
        .iter()
        .filter(|e| e[1] == "cast" && e[2] == 0)
        .map(|e| e[5].as_str().unwrap().to_string())
        .collect()
}
fn sk(id: &str, lv: u32) -> Value {
    json!({ "id": id, "skill_level": lv })
}

#[test]
fn higher_t_goes_first() {
    let s = json!([sk("K001", 1), sk("K008", 3), sk("K012", 6)]);
    assert_eq!(casts(s.clone(), 1)[..3], ["K012", "K008", "K001"]);
    assert_eq!(casts(s, 0)[0], "K001");
}

#[test]
fn same_t_takes_turns() {
    // short cooldowns (1.5 to 3 s): in slot order the first ones keep coming back
    let ids = ["K001", "K004", "K008", "K012", "K003", "K011"];
    let s: Value = ids.iter().map(|k| sk(k, 1)).collect();
    let count = |q: u8| {
        let c = casts(s.clone(), q);
        ids.map(|k| c.iter().filter(|x| *x == k).count())
    };
    let (slots, queue) = (count(0), count(1));
    assert_eq!(casts(s.clone(), 1)[..6], ids);
    let spread = |c: [usize; 6]| c.iter().max().unwrap() - c.iter().min().unwrap();
    assert!(spread(queue) <= 2, "{queue:?}");
    assert!(spread(slots) > spread(queue), "{slots:?} {queue:?}");
}
