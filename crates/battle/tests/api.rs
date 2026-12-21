//! The JSON entry points: catalog loads, the shop is seeded, and a fight is the same every time.
use myquiz_battle::api::{battle_json, catalog_json, shop_json};

fn hero(name: &str, race: &str, row: u32, col: u32, skill: &str) -> String {
    format!(
        r#"{{"name":"{name}","race":"{race}","level":20,"points":{{"str":4,"int":3,"agi":3}},"skills":[{{"id":"{skill}","skill_level":2}}],"tag":"{name}","pos":{{"row":{row},"col":{col}}}}}"#
    )
}

#[test]
fn catalog_has_skills_and_races() {
    let c = catalog_json();
    assert!(
        c.contains("\"skills\":[{") && c.contains("\"races\":[{"),
        "{}",
        &c[..200.min(c.len())]
    );
}

#[test]
fn shop_is_seeded() {
    let a = shop_json(r#"{"code":"R1","pid":"p1","turn":2,"rolls":0,"n":5}"#);
    assert_eq!(
        a,
        shop_json(r#"{"code":"R1","pid":"p1","turn":2,"rolls":0,"n":5}"#)
    );
    assert_ne!(
        a,
        shop_json(r#"{"code":"R1","pid":"p2","turn":2,"rolls":0,"n":5}"#)
    );
}

#[test]
fn fight_is_deterministic() {
    let skill = {
        let c = catalog_json();
        let i = c.find("\"id\":\"").unwrap() + 6;
        c[i..i + 4].to_string()
    };
    let input = format!(
        r#"{{"seed":7,"team_a":[{},{}],"team_b":[{},{}]}}"#,
        hero("An", "nhan", 0, 2, &skill),
        hero("Binh", "linh", 2, 1, &skill),
        hero("Chi", "thu", 0, 2, &skill),
        hero("Dung", "tien", 2, 3, &skill)
    );
    let a = battle_json(&input);
    assert!(a.contains("\"winner\""), "{}", &a[..300.min(a.len())]);
    assert_eq!(a, battle_json(&input));
}

/// Workshop update 2026-12-20: `rep` plays a piece again, `next` gives it a second move, and K023 is gone.
#[test]
fn repeats_second_moves_and_removed_skills() {
    let d = myquiz_battle::api::data();
    // K009 T4: the strike circle plays twice, 1 s apart
    let k = myquiz_battle::skill::compile(d, "K009").unwrap();
    let starts: Vec<f64> = k.tiers[3]
        .iter()
        .filter(|l| l.piece == "P040")
        .map(|l| l.start)
        .collect();
    assert_eq!(starts, vec![0.0, 1000.0]);
    // K005 T4: the ring of swords has a second move to the target
    let k = myquiz_battle::skill::compile(d, "K005").unwrap();
    assert!(k.tiers[3][0]
        .next
        .as_ref()
        .is_some_and(|n| n.kind == "conv" && n.wait == 500.0));
    // K023 was removed: not sold, and K037's beast that still lists it in a slot fights on
    assert!(!catalog_json().contains("\"K023\""));
    assert!(d.skill("K023").is_none());
    let team = |sk: &str, lv: u32| {
        (0..3)
            .map(|i| {
                format!(
                    r#"{{"name":"H{i}","race":"nhan","level":30,"points":{{"str":10,"int":10,"agi":9}},"skills":[{{"id":"{sk}","skill_level":{lv}}}],"pos":{{"row":{i},"col":2}}}}"#
                )
            })
            .collect::<Vec<_>>()
            .join(",")
    };
    for (sk, lv) in [("K005", 10), ("K009", 10), ("K022", 6), ("K037", 10)] {
        let r = battle_json(&format!(
            r#"{{"seed":3,"limit_s":30,"skill_power":true,"skills_max":8,"cd_scale":1.5,"cd_min":5,"team_a":[{}],"team_b":[{}]}}"#,
            team(sk, lv),
            team("K004", 3)
        ));
        let v: serde_json::Value = serde_json::from_str(&r).unwrap();
        assert!(v.get("error").is_none(), "{sk}: {r:.200}");
        let dealt: f64 = v["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e[1] == "dmg" && v["units"][e[2].as_u64().unwrap() as usize]["team"] == "A")
            .map(|e| e[4].as_f64().unwrap())
            .sum();
        assert!(dealt > 0.0, "{sk} dealt no damage");
    }
}
