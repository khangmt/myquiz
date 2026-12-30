//! How long each skill keeps the enemy stunned and poisoned, per level: five level-30 heroes who all hold the skill
//! against five who hold ordinary ones, Battle Mode settings. Shows whether a level stuns too much after changing
//! `data/debuffs.json`. `cargo run --release --example debuffs [K001 ...]`
use myquiz_battle::{api, game::SL_START};
use serde_json::{json, Value};

fn main() {
    let only: Vec<String> = std::env::args().skip(1).collect();
    let races = ["nhan", "linh", "thu", "ma", "long"];
    let mut all = [[0.0; 3]; 4];
    let ids = api::data().arena_skills();
    let ids: Vec<_> = ids
        .iter()
        .filter(|k| only.is_empty() || only.contains(k))
        .collect();
    println!("skill: T1..T4 stunned % · poisoned % of the enemy's time alive, fight length");
    for id in &ids {
        let mut line = id.to_string();
        for (t, sum) in all.iter_mut().enumerate() {
            let (mut n, mut stun, mut poison, mut secs) = (0.0, 0.0, 0.0, 0.0);
            for seed in 1..=8u64 {
                let team = |k: &str| -> Vec<Value> {
                    (0..5).map(|i| json!({ "name": format!("H{i}"), "race": races[(i + seed as usize) % 5], "level": 30,
                        "points": { "str": 10, "int": 10, "agi": 10 },
                        "skills": [{ "id": k, "skill_level": SL_START[t] }],
                        "pos": { "row": i / 3, "col": (i * 2) % 5 }, "attack": if i % 2 == 0 { "melee" } else { "ranged" } })).collect()
                };
                let r = api::battle_with(
                    api::pack(0),
                    &json!({ "seed": seed, "limit_s": 60, "cd_min": 5, "skill_power": 1, "cd_scale": 1.5, "range_scale": 1.8,
                        "team_a": team(id), "team_b": team(["K014", "K001", "K012"][seed as usize % 3]) }),
                );
                secs += r["secs"].as_f64().unwrap_or(0.0) / 8.0;
                for f in r["frames"].as_array().into_iter().flatten() {
                    for u in f.as_array().into_iter().flatten().skip(5).take(5) {
                        let flags = u[4].as_u64().unwrap_or(0);
                        if flags & 1 != 0 {
                            n += 1.0;
                            stun += (flags >> 1 & 1) as f64;
                            poison += (flags >> 2 & 1) as f64;
                        }
                    }
                }
            }
            let p = |x: f64| 100.0 * x / f64::max(n, 1.0);
            for (s, x) in sum.iter_mut().zip([p(stun), p(poison), secs]) {
                *s += x / ids.len() as f64;
            }
            line += &format!("  {:3.0}·{:3.0} {secs:4.0}s", p(stun), p(poison));
        }
        println!("{line}");
    }
    println!("mean {all:.1?}");
}
