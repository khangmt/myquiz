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
