//! Writes `data/win_rates.json`: how often each built-in skill wins its test fights (see `publish::win_rate`), which
//! sets its chance in the shop. Run it again after changing `skills.json` or the engine (about 30 s on 4 cores):
//! `cargo run --release --example win_rates > /tmp/w.json && mv /tmp/w.json crates/battle/data/win_rates.json`
use myquiz_battle::{api::pack, publish::win_rate};

fn main() {
    let ids = pack(0).data.arena_skills();
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    let mut out: Vec<(usize, f64)> = std::thread::scope(|s| {
        let work = |c: usize| {
            let ids = &ids;
            let mine = move || {
                let all = (c..ids.len()).step_by(cores);
                all.map(|i| (i, win_rate(pack(0), &ids[i])))
                    .collect::<Vec<_>>()
            };
            s.spawn(mine)
        };
        let hs: Vec<_> = (0..cores).map(work).collect();
        hs.into_iter().flat_map(|h| h.join().unwrap()).collect()
    });
    out.sort_by_key(|x| x.0);
    let rows: Vec<String> = out
        .iter()
        .map(|(i, w)| format!(" \"{}\": {w}", ids[*i]))
        .collect();
    println!("{{\n{}\n}}", rows.join(",\n"));
}
