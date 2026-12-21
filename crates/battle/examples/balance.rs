//! Skill strength table: for each skill and tier, five level-30 heroes holding only that skill fight five
//! heroes with none (skill levels 1, 3, 6, 10 = tiers 1-4), Battle Mode settings, many seeds; prints the skill damage per hero-second and its
//! ratio to the tier's median (damage skills only; with ids given, only those are run, so the ratio is among them). `cargo run --release --example balance [K001 ...]`
use myquiz_battle::api::{battle_json, data};
use serde_json::{json, Value};

fn main() {
    let only: Vec<String> = std::env::args().skip(1).collect();
    let ids: Vec<String> = data()
        .skills
        .keys()
        .filter(|k| only.is_empty() || only.contains(k))
        .cloned()
        .collect();
    let races = ["nhan", "linh", "thu", "ma", "long"];
    let mut rows: Vec<(String, usize, f64)> = vec![];
    for id in &ids {
        for (tier, sl) in [(1u32, 1), (2, 3), (3, 6), (4, 10)] {
            let mut dmg = 0.0;
            let mut secs = 0.0;
            for seed in 1..=40u64 {
                let team = |sk: bool| -> Vec<Value> {
                    (0..5)
                        .map(|i| {
                            let skills = if sk { json!([{ "id": id, "skill_level": sl }]) } else { json!([]) };
                            json!({ "name": format!("H{i}"), "race": races[(i + seed as usize) % 5], "level": 30,
                                "points": { "str": 10, "int": 10, "agi": 10 }, "skills": skills,
                                "pos": { "row": i / 3, "col": (i * 2) % 5 }, "attack": if i % 2 == 0 { "melee" } else { "ranged" } })
                        })
                        .collect()
                };
                let r: Value = serde_json::from_str(&battle_json(
                    &json!({ "seed": seed, "limit_s": 20, "cd_min": 5, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8,
                        "team_a": team(true), "team_b": team(false) }).to_string(),
                ))
                .unwrap();
                secs += r["secs"].as_f64().unwrap_or(20.0);
                for e in r["events"].as_array().unwrap() {
                    // [t, kind, from, to, amt, what]: skill damage by team A (units 0..5)
                    if e[1] == "dmg"
                        && e[2].as_u64().unwrap_or(99) < 5
                        && e[5].as_str().unwrap_or("").starts_with('K')
                    {
                        dmg += e[4].as_f64().unwrap_or(0.0);
                    }
                }
            }
            rows.push((id.clone(), tier as usize, dmg / secs / 5.0));
        }
    }
    let mut med = [0.0; 5];
    for (t, m) in med.iter_mut().enumerate().skip(1) {
        let mut v: Vec<f64> = rows
            .iter()
            .filter(|r| r.1 == t && r.2 > 0.0)
            .map(|r| r.2)
            .collect();
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        *m = v.get(v.len() / 2).copied().unwrap_or(1.0);
    }
    for (id, t, d) in &rows {
        if only.is_empty() || only.contains(id) {
            println!("{id} T{t} {d:8.1}/s  {:.2}x", d / med[*t]);
        }
    }
}
