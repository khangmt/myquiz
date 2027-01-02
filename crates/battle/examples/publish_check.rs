//! What the workshop's Publish window would say about skills of a pack, as if each were new, and how long it takes:
//! `cargo run --release --example publish_check pack.json [K001 ...] [--keep] [--x=3]`. `--keep`: without balancing.
//! `--x=3`: with 3 times the damage first, to see whether balancing finds its way back.
use myquiz_battle::publish::{prepare_with, Options, Workshop};
use serde_json::{json, Value};
use std::{sync::atomic::AtomicBool, time::Instant};

fn times(ls: &mut Value, x: f64) {
    for l in ls.as_array_mut().into_iter().flatten() {
        l["share"] = json!(l["share"].as_f64().unwrap_or(100.0) * x);
        times(&mut l["hit"], x);
    }
}

fn main() {
    let (flags, a): (Vec<String>, Vec<String>) =
        std::env::args().skip(1).partition(|a| a.starts_with("--"));
    let file = std::fs::read_to_string(a.first().expect("a pack file")).expect("a pack file");
    let live: Vec<Value> = serde_json::from_str(&file).expect("a JSON list");
    let x = flags.iter().find_map(|f| f.strip_prefix("--x="));
    let x: f64 = x.map_or(1.0, |x| x.parse().expect("a number"));
    let opt = Options {
        balance: !flags.iter().any(|f| f == "--keep"),
        cooldowns: true,
        live: &live,
        stop: &AtomicBool::new(false),
    };
    for k in &live {
        if a.len() > 1 && !a[1..].iter().any(|i| k["id"] == i.as_str()) {
            continue;
        }
        let mut k = k.clone();
        for t in k["tiers"].as_array_mut().into_iter().flatten() {
            times(t, x);
        }
        let from = Instant::now();
        match prepare_with(&k, &Workshop::default(), &opt) {
            Ok(p) => {
                println!("{} {:.1} s", k["id"], from.elapsed().as_secs_f64());
                for (i, t) in p.tiers.iter().enumerate() {
                    println!(
                        "  T{} one {:?} group {:?} win {:?} damage x{} cooldown {} -> {} (hint {:?})",
                        i + 1, t.one, t.group, t.win, t.scale, t.cd_saved, t.cd, t.cd_hint
                    );
                }
                for n in &p.notes {
                    println!("  {n}");
                }
            }
            Err(e) => println!("{}: {}", k["id"], e.join("; ")),
        }
    }
}
