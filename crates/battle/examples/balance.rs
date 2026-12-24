//! Skill strength table: skill damage per hero-second of each skill and tier (see `publish::damage_rate`) and its
//! ratio to the tier's median (damage skills only; with ids given, only those are run, so the ratio is among them).
//! The medians of a full run are `publish::USUAL`. `cargo run --release --example balance [K001 ...]`
use myquiz_battle::{api::pack, publish::damage_rate};

fn main() {
    let only: Vec<String> = std::env::args().skip(1).collect();
    let p = pack(0);
    let ids = p.data.skill_order.iter();
    let ids = ids.filter(|k| only.is_empty() || only.contains(k));
    let rows: Vec<(&String, [f64; 4])> = ids
        .map(|id| (id, [0, 1, 2, 3].map(|t| damage_rate(p, id, t))))
        .collect();
    let med = [0, 1, 2, 3].map(|t| {
        let mut v: Vec<f64> = rows.iter().map(|r| r.1[t]).filter(|x| *x > 0.0).collect();
        v.sort_by(|a, b| a.total_cmp(b));
        v.get(v.len() / 2).copied().unwrap_or(1.0)
    });
    for (id, r) in &rows {
        for t in 0..4 {
            println!("{id} T{} {:8.1}/s  {:.2}x", t + 1, r[t], r[t] / med[t]);
        }
    }
    println!("median {med:.1?}");
}
