//! Turbo mode: every hero and boss skill plays several times per cast, for one MP cost and one cooldown.
use myquiz_battle::api::battle_json;
use myquiz_battle::rules::{Battle, Settings};
use serde_json::{json, Value};

/// Two heroes a side, all with one skill, fighting for `secs` seconds.
fn fight(skill: &str, lv: u32, turbo: Option<u32>, secs: u32) -> Value {
    let team = |n: &str| -> Vec<Value> {
        (0..2)
            .map(|i| {
                json!({ "name": format!("{n}{i}"), "race": "nhan", "level": 30, "tag": format!("{n}{i}"),
                    "points": { "str": 10, "int": 10, "agi": 9 }, "attack": "ranged", "hp_x": 20,
                    "skills": [{ "id": skill, "skill_level": lv }], "pos": { "row": i, "col": 2 } })
            })
            .collect()
    };
    // cooldowns x3, so the number of casts depends on the cooldown and not on who was stunned or moving
    let mut s = json!({ "seed": 3, "limit_s": secs, "skill_power": 1, "skills_max": 8, "cd_scale": 3, "queue": 1,
        "team_a": team("A"), "team_b": team("B") });
    if let Some(n) = turbo {
        s["turbo"] = json!(n);
    }
    serde_json::from_str(&battle_json(&s.to_string())).unwrap()
}
fn events<'a>(r: &'a Value, kind: &str) -> Vec<&'a Value> {
    r["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e[1] == kind)
        .collect()
}
fn by_hero(r: &Value, e: &Value) -> bool {
    r["units"][e[2].as_u64().unwrap() as usize]["summon"] != true
}
fn skill_dmg(r: &Value, skill: &str) -> f64 {
    events(r, "dmg")
        .iter()
        .filter(|e| e[5] == skill)
        .map(|e| e[4].as_f64().unwrap())
        .sum()
}

#[test]
fn off_is_the_old_fight() {
    let r = fight("K004", 6, None, 20);
    assert_eq!(r, fight("K004", 6, Some(1), 20));
    assert!(events(&r, "recast").is_empty());
}

#[test]
fn a_cast_repeats_for_one_cost() {
    let one = fight("K004", 6, Some(1), 20);
    let casts = events(&one, "cast").len();
    assert!(casts > 0);
    for n in [2u32, 3, 5] {
        let r = fight("K004", 6, Some(n), 20);
        // one cooldown and one MP cost: as many casts as without turbo (hits may shift one either way)
        let c = events(&r, "cast");
        assert!(c.len().abs_diff(casts) <= 1, "x{n}: {} vs {casts}", c.len());
        // every cast that had the time is followed by n - 1 repeats, 0.4 s apart
        let end = r["frames"].as_array().unwrap().len() as f64 * 100.0;
        for e in c.iter().filter(|e| e[0].as_f64().unwrap() < end - 2500.0) {
            let t = e[0].as_f64().unwrap();
            let again = events(&r, "recast")
                .iter()
                .filter(|x| x[2] == e[2] && x[0].as_f64().unwrap() > t)
                .filter(|x| x[0].as_f64().unwrap() <= t + 250.0 + 400.0 * n as f64)
                .count();
            assert_eq!(again as u32, n - 1, "x{n} at {t}");
        }
        let k = skill_dmg(&r, "K004") / skill_dmg(&one, "K004");
        assert!(
            k > n as f64 * 0.6 && k < n as f64 * 1.4,
            "x{n}: damage x{k:.2}"
        );
    }
}

/// Repeats never go over the number of beasts a hero may keep, nor kill the ones the same cast called,
/// and beasts do not repeat their own skills.
#[test]
fn beasts_stay_within_their_limit() {
    let one = fight("K037", 10, Some(1), 20);
    let five = fight("K037", 10, Some(5), 20);
    let most = |r: &Value| {
        r["frames"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| {
                f.as_array()
                    .unwrap()
                    .iter()
                    .enumerate()
                    .filter(|(i, u)| {
                        r["units"][*i]["summon"] == true && u[4].as_u64().unwrap() & 1 == 1
                    })
                    .count()
            })
            .max()
            .unwrap()
    };
    assert!(most(&one) > 0);
    // K037 at T4 calls three kinds of beast and a hero keeps at most 3 of each: 9 per hero, 4 heroes
    assert!(most(&five) <= 36, "{}", most(&five));
    assert!(events(&five, "recast").iter().all(|e| by_hero(&five, e)));
}

#[test]
fn the_setting_reaches_the_plan() {
    let mut b = Battle::new("7", Settings::default());
    b.next_question();
    assert!(b.fight_plans()[0].setup["turbo"].is_null());
    b.settings.turbo = 3;
    assert_eq!(b.fight_plans()[0].setup["turbo"], 3);
    // a game saved before turbo mode existed still loads, with turbo off
    let mut old = serde_json::to_value(Settings::default()).unwrap();
    old.as_object_mut().unwrap().remove("turbo");
    assert_eq!(serde_json::from_value::<Settings>(old).unwrap().turbo, 1);
}
