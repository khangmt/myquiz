//! How a hero's casts spread over its skill slots, and what that does to the fights, in Battle Mode's settings:
//! heroes with 3, 6 and 8 skills of the pack.
//! Compares casting in slot order with the queue (`Arena::queue`).
//! `cargo run --release --example rotation [pack.json]` (default: the built-in skills)
use myquiz_battle::api::{battle_with, data, pack, Pack};
use myquiz_battle::game::SL_START;
use serde_json::{json, Value};

const SEEDS: u64 = 60;
const RACES: [&str; 5] = ["nhan", "linh", "thu", "ma", "long"];

fn main() {
    let file = std::env::args().nth(1);
    let own = file.map(|f| {
        let v: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(f).unwrap()).unwrap();
        let ids = v
            .iter()
            .map(|k| k["id"].as_str().unwrap().to_string())
            .collect::<Vec<_>>();
        (Pack::new(1, v).unwrap(), ids)
    });
    let (p, ids): (&Pack, Vec<String>) = match &own {
        Some((p, i)) => (p, i.clone()),
        None => (pack(0), data().arena_skills().to_vec()),
    };
    let rules = [("slot order", json!({})), ("queue", json!({ "queue": 1 }))];
    for (n, lv) in [(3usize, 1u32), (6, 1), (8, 1), (8, 2)] {
        let level =
            |k: usize| [lv, SL_START[2] as u32, SL_START[3] as u32][(k + 3).saturating_sub(n)];
        println!("{n} skills: all at level {lv}, except the last two at T3 and T4");
        for (name, rule) in &rules {
            let (mut used, mut secs, mut casts, mut dmg, mut skill_dmg) =
                ([0.0; 8], 0.0, 0.0, 0.0, 0.0);
            let mut first = 0.0;
            for seed in 1..=SEEDS {
                let team = |side: u64| -> Vec<Value> {
                    (0..5u64)
                        .map(|h| {
                            // n different skills: a step that shares no factor with the list's length
                            let (len, at) = (ids.len() as u64, seed * 31 + side * 17 + h * 7);
                            let step = (1 + (seed + h) % 12..).find(|s| gcd(*s, len) == 1).unwrap();
                            let skills: Vec<Value> = (0..n as u64)
                                .map(|k| json!({ "id": ids[((at + k * step) % len) as usize], "skill_level": level(k as usize) }))
                                .collect();
                            json!({ "race": RACES[((h + seed) % 5) as usize], "level": 10 + 2 * lv,
                                "points": { "str": 5 + lv, "int": 5 + lv, "agi": 5 + lv }, "skills": skills,
                                "pos": { "row": h / 3, "col": (h * 2) % 5 }, "attack": if h % 2 == 0 { "melee" } else { "ranged" } })
                        })
                        .collect()
                };
                let mut s = json!({ "seed": seed, "limit_s": 60, "skill_power": 1, "skills_max": 8, "cd_scale": 1.5,
                    "range_scale": 1.8, "team_a": team(0), "team_b": team(1) });
                s.as_object_mut()
                    .unwrap()
                    .extend(rule.as_object().unwrap().clone());
                let setup = [
                    s["team_a"].as_array().unwrap().clone(),
                    s["team_b"].as_array().unwrap().clone(),
                ]
                .concat();
                let r = battle_with(p, &s);
                secs += r["secs"].as_f64().unwrap();
                first += (r["winner"] == "A") as u8 as f64;
                for e in r["events"].as_array().unwrap() {
                    let from = e[2].as_u64().unwrap_or(99) as usize;
                    let what = e[5].as_str().unwrap_or("");
                    if from >= 10 {
                        continue;
                    }
                    if e[1] == "cast" {
                        if let Some(j) = setup[from]["skills"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .position(|k| k["id"] == what)
                        {
                            used[j] += 1.0;
                            casts += 1.0;
                        }
                    } else if e[1] == "dmg" {
                        dmg += e[4].as_f64().unwrap_or(0.0);
                        if what.starts_with('K') {
                            skill_dmg += e[4].as_f64().unwrap_or(0.0);
                        }
                    }
                }
            }
            let share: Vec<String> = used[..n]
                .iter()
                .map(|u| format!("{:2.0}", 100.0 * u / casts))
                .collect();
            println!("  {name:10} casts by slot % {} · {:.1} casts a hero · fight {:.0} s · skills {:.0} % of damage · A wins {first}",
                share.join(" "), casts / SEEDS as f64 / 10.0, secs / SEEDS as f64, 100.0 * skill_dmg / dmg);
        }
    }
}

fn gcd(a: u64, b: u64) -> u64 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}
