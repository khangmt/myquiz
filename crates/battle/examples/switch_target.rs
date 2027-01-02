//! What the tick "switch to a new target" (`sw`) does to each built-in skill: skill damage per hero-second (as in
//! `balance.rs`) and share of fights won (as in `win_rates.rs`), with the tick off and on wherever a piece can have it.
//! `cargo run --release --example switch_target [K005 ...]` (about a minute on 4 cores)
use myquiz_battle::{
    api::{pack, Pack},
    publish::{damage_rate, win_rate},
    skill::{compile, Layer},
};
use serde_json::{json, Value};

/// Sets the tick on every piece; the engine ignores it where it means nothing.
fn tick(v: &mut Value, on: bool) {
    match v {
        Value::Array(a) => a.iter_mut().for_each(|x| tick(x, on)),
        Value::Object(o) => {
            if o.contains_key("d") {
                o.insert("sw".into(), json!(on as u8));
            }
            if let Some(h) = o.get_mut("hit") {
                tick(h, on);
            }
        }
        _ => {}
    }
}
/// The moves that listen to the tick.
fn moves(ls: &[Layer], out: &mut Vec<String>) {
    for l in ls {
        let d = l.raw.get("d").s();
        if l.switch.0 {
            out.push(format!("{d} x{}", l.copies));
        }
        if l.switch.1 {
            let next = l.next.as_ref().map_or("", |n| n.kind.as_str());
            out.push(format!("{d} then {next} x{}", l.copies));
        }
        moves(&l.hits.iter().map(|h| h.0.clone()).collect::<Vec<_>>(), out);
        moves(
            &l.drops.iter().map(|d| d.layer.clone()).collect::<Vec<_>>(),
            out,
        );
    }
}

fn row(k: &Value) -> Option<String> {
    let id = k["id"].as_str().unwrap();
    let with = |on: bool| {
        let mut k = k.clone();
        tick(&mut k["tiers"], on);
        Pack::new(u32::MAX, vec![k]).unwrap()
    };
    let (off, on) = (with(false), with(true));
    let tiers = compile(&on.data, id)?.tiers;
    let mut out = String::new();
    for (t, ls) in tiers.iter().enumerate() {
        let mut m = vec![];
        moves(ls, &mut m);
        if !m.is_empty() {
            let (a, b) = (damage_rate(&off, id, t), damage_rate(&on, id, t));
            let more = (b / a.max(0.01) - 1.0) * 100.0;
            out += &format!(
                "  T{} {a:7.1} -> {b:7.1}/s {more:+6.1}%  {}\n",
                t + 1,
                m.join(", ")
            );
        }
    }
    (!out.is_empty()).then(|| {
        let name = k["name"].as_str().unwrap_or("");
        let (a, b) = (win_rate(&off, id), win_rate(&on, id));
        format!("{id} {name}: wins {a:.3} -> {b:.3}\n{out}")
    })
}

fn main() {
    let only: Vec<String> = std::env::args().skip(1).collect();
    let all: Vec<Value> = serde_json::from_str(include_str!("../data/skills.json")).unwrap();
    let _ = pack(0);
    let list: Vec<&Value> = (all.iter())
        .filter(|k| only.is_empty() || only.iter().any(|o| k["id"] == o.as_str()))
        .collect();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    let mut rows: Vec<String> = std::thread::scope(|s| {
        let work = || {
            let mut out = vec![];
            while let Some(k) = list.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                out.extend(row(k));
            }
            out
        };
        let hs: Vec<_> = (0..cores).map(|_| s.spawn(work)).collect();
        hs.into_iter().flat_map(|h| h.join().unwrap()).collect()
    });
    rows.sort();
    print!("{}", rows.concat());
}
