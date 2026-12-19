//! Fairness check: the same five heroes on both sides (B's board is A's mirrored), many seeds.
//! A fair engine wins about half for each side. `cargo run --release --example mirror`
use myquiz_battle::api::battle_json;
use serde_json::{json, Value};

fn main() {
    let races = ["nhan", "linh", "thu", "ma", "long"];
    let skills = [
        "K001", "K002", "K003", "K004", "K005", "K007", "K008", "K009", "K010", "K011",
    ];
    let (mut a, mut b, mut d) = (0, 0, 0);
    for seed in 1..=120u64 {
        let team: Vec<Value> = (0..5)
            .map(|i| {
                json!({ "name": format!("H{i}"), "race": races[(i + seed as usize) % 5], "level": 20,
                    "points": { "str": 5, "int": 5, "agi": 5 },
                    "skills": [{ "id": skills[(i * 3 + seed as usize) % 10], "skill_level": 3 }],
                    "pos": { "row": i / 3, "col": (i * 2) % 5 }, "attack": if i % 2 == 0 { "melee" } else { "ranged" } })
            })
            .collect();
        let r: Value = serde_json::from_str(&battle_json(
            &json!({ "seed": seed, "limit_s": 60, "team_a": team, "team_b": team }).to_string(),
        ))
        .unwrap();
        match r["winner"].as_str() {
            Some("A") => a += 1,
            Some("B") => b += 1,
            _ => d += 1,
        }
    }
    println!("mirror fights: A {a} · B {b} · draw {d}");
    // 3 and 4 teams, the same heroes everywhere: who wins, and how often each team is wiped out
    for nt in [3usize, 4] {
        let mut wins = std::collections::BTreeMap::new();
        let mut dead = std::collections::BTreeMap::new();
        for seed in 1..=80u64 {
            let team: Vec<Value> = (0..3)
                .map(|i| {
                    json!({ "name": format!("H{i}"), "race": races[(i + seed as usize) % 5], "level": 20,
                        "points": { "str": 5, "int": 5, "agi": 5 },
                        "skills": [{ "id": skills[(i * 3 + seed as usize) % 10], "skill_level": 3 }],
                        "pos": { "row": i / 3, "col": (i * 2) % 5 }, "attack": if i % 2 == 0 { "melee" } else { "ranged" } })
                })
                .collect();
            let mut inp = json!({ "seed": seed, "limit_s": 60, "team_a": team, "team_b": team, "team_c": team });
            if nt == 4 {
                inp["team_d"] = json!(team);
            }
            let r: Value = serde_json::from_str(&battle_json(&inp.to_string())).unwrap();
            *wins
                .entry(r["winner"].as_str().unwrap_or("?").to_string())
                .or_insert(0) += 1;
            for (k, v) in r["alive"].as_object().unwrap() {
                if v.as_f64() == Some(0.0) {
                    *dead.entry(k.clone()).or_insert(0) += 1;
                }
            }
        }
        println!("{nt} teams: wins {wins:?} · wiped out {dead:?}");
    }
}
