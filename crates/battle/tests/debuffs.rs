//! The four levels of the debuffs: same level renews, other levels add up to a cap, stuns leave room to act.
use myquiz_battle::arena::Arena;
use myquiz_battle::skill::Fx;
use myquiz_battle::{api, debuff};

/// A fight's start with one hero a side; unit 1 is the target.
fn arena() -> Arena<'static> {
    let hero = |n: &str| myquiz_battle::arena::HeroSpec {
        name: n.into(),
        race: "nhan".into(),
        level: 30.0,
        ..Default::default()
    };
    let mut a = Arena::new(api::data(), 1);
    a.add_team('A', &[hero("A")]);
    a.add_team('B', &[hero("B")]);
    a
}
fn hit(a: &mut Arena, stat: &str, lv: usize, raw: f64) {
    a.apply_list(
        1,
        &[Fx::new(stat, 1.0, 1.0)],
        "k",
        true,
        raw,
        1.0,
        1.0,
        Some(lv),
        Some(0),
        (0.0, 0.0),
    );
}

#[test]
fn the_same_level_renews_and_other_levels_add_up_to_the_cap() {
    let mut a = arena();
    let k = debuff::kind("frost", "").unwrap();
    hit(&mut a, "frost", 0, 0.0);
    a.t = 1000.0;
    hit(&mut a, "frost", 0, 0.0); // another skill, the same level: still one frost, from now on
    assert_eq!(a.units[1].fx.buffs.len(), 1);
    assert_eq!(a.units[1].fx.buffs[0].until, 1000.0 + k.secs[0] * 1000.0);
    assert_eq!(a.units[1].heal_eff(a.t), 100.0 - k.val[0]);
    hit(&mut a, "frost", 1, 0.0);
    assert_eq!(a.units[1].heal_eff(a.t), 100.0 - k.val[0] - k.val[1]);
    hit(&mut a, "frost", 3, 0.0);
    assert_eq!(a.units[1].heal_eff(a.t), 100.0 - k.cap);
    // each runs out on its own: only the T4 one is left
    a.t = 1000.0 + k.secs[1] * 1000.0 + 1.0;
    assert_eq!(a.units[1].heal_eff(a.t), 100.0 - k.val[3]);
}

#[test]
fn slows_never_go_past_their_cap() {
    let mut a = arena();
    for lv in 0..4 {
        hit(&mut a, "move", lv, 0.0);
    }
    let left = a.units[1].slow_mult(a.t);
    assert!((left - (1.0 - debuff::cap("move") / 100.0)).abs() < 1e-9);
}

#[test]
fn poison_renews_per_level_without_losing_its_next_tick() {
    let mut a = arena();
    hit(&mut a, "poison", 0, 100.0);
    let first = a.units[1].fx.poison[0].next;
    a.t = first - 100.0;
    hit(&mut a, "poison", 0, 50.0); // weaker: full length again, the stronger damage stays
    let k = debuff::kind("poison", "").unwrap();
    let p = &a.units[1].fx.poison[0];
    assert_eq!((p.next, p.left), (first, k.secs[0] as u32));
    assert_eq!(p.per, k.val[0] / k.secs[0]);
    hit(&mut a, "poison", 2, 50.0);
    assert_eq!(a.units[1].fx.poison.len(), 2);
}

#[test]
fn a_target_is_never_stunned_or_rooted_without_end() {
    let t = debuff::table();
    for (stat, max) in [("paralyze", t.stun_max), ("root", t.root_max)] {
        let mut a = arena();
        let held = |a: &Arena| {
            let u = &a.units[1];
            u.stunned(a.t) || u.slow_mult(a.t) == 0.0
        };
        let (mut run, mut longest, mut free) = (0.0, 0.0f64, 0.0);
        for i in 0..200 {
            a.t = i as f64 * 100.0;
            hit(&mut a, stat, i % 4, 0.0);
            if held(&a) {
                run += 0.1;
                longest = longest.max(run);
            } else {
                run = 0.0;
                free += 0.1;
            }
        }
        assert!((longest - max).abs() < 0.15, "{stat}: {longest}");
        assert!(
            free > 20.0 * t.rest / (max + t.rest) - 1.5,
            "{stat}: {free}"
        );
    }
}

#[test]
fn higher_levels_are_stronger_and_the_workshop_has_the_same_table() {
    let raw = include_str!("../data/debuffs.json");
    let v: serde_json::Value = serde_json::from_str(raw).unwrap();
    for (name, k) in v["types"].as_object().unwrap() {
        for f in ["val", "secs", "hit"] {
            let l: Vec<f64> = k[f]
                .as_array()
                .into_iter()
                .flatten()
                .map(|x| x.as_f64().unwrap())
                .collect();
            assert!(l.windows(2).all(|w| w[0] < w[1]), "{name} {f}");
        }
    }
    let js = include_str!("../../../web/public/skills/workshop.js");
    let line = js
        .lines()
        .find_map(|l| l.strip_prefix("const DEBUFFS="))
        .unwrap();
    let page: serde_json::Value = serde_json::from_str(line.trim_end_matches(';')).unwrap();
    assert_eq!(
        page, v,
        "copy data/debuffs.json into DEBUFFS in workshop.js"
    );
}
