//! Combat formulas (the same numbers as the page's `COMBAT` object; tests/matches_js.rs checks that).
//!
//! Every function takes and returns plain `f64` values so the same code can be used
//! natively (from a Rust game) and from a web page as `combat.wasm`
//! (built with `cargo build --release --target wasm32-unknown-unknown`).
//! Randomness is passed in (`rnd` in [0, 1)) so results are reproducible.
//! The page's JavaScript copy of these rules must give the same numbers; the tests
//! check that against vectors produced by the JavaScript version.

/// Resistance cap, in percent.
pub const RES_CAP: f64 = 75.0;

/// Level multiplier for skill levels T1..T4 (`lv` = 0..3, clamped).
#[no_mangle]
pub extern "C" fn level_mult(lv: f64) -> f64 {
    const M: [f64; 4] = [1.0, 1.35, 1.8, 2.4];
    let i = if lv.is_nan() {
        0
    } else {
        (lv as i64).clamp(0, 3) as usize
    };
    M[i]
}

/// Damage before resistance.
/// `atk` attack, `power` skill power %, `lvm` level multiplier, `inst` instinct bonus,
/// `share` the piece's damage share %, `rnd` in [0, 1) for the ±10% spread.
#[no_mangle]
pub extern "C" fn raw(atk: f64, power: f64, lvm: f64, inst: f64, share: f64, rnd: f64) -> f64 {
    atk * (power / 100.0) * lvm * inst * (share / 100.0) * (0.9 + rnd * 0.2)
}

/// Effective resistance: base minus a temporary lowering, clamped to [-100, 75].
#[no_mangle]
pub extern "C" fn resist(base: f64, lowered: f64) -> f64 {
    (base - lowered).max(-100.0).min(RES_CAP)
}

/// Damage after resistance, rounded half away from zero like JavaScript's Math.round for
/// positive values, never below 1.
#[no_mangle]
pub extern "C" fn resisted(raw: f64, res: f64) -> f64 {
    js_round(raw * (1.0 - res / 100.0)).max(1.0)
}

/// Poison and other damage over time: milliseconds between ticks for `ticks` ticks over `secs` seconds.
#[no_mangle]
pub extern "C" fn tick_interval(ticks: f64, secs: f64) -> f64 {
    let m = (ticks as i64).max(1) as f64;
    secs.max(0.1) * 1000.0 / m
}

/// Chance roll: 1 if `rnd`·100 < `chance` (in %), else 0.
#[no_mangle]
pub extern "C" fn roll(chance: f64, rnd: f64) -> f64 {
    if rnd * 100.0 < chance {
        1.0
    } else {
        0.0
    }
}

/// Hit radius of a piece: 30% of its largest frame side times its scale, between 16 and 70 px.
#[no_mangle]
pub extern "C" fn hit_radius(side: f64, scale: f64) -> f64 {
    (side * scale * 0.3).min(70.0).max(16.0)
}

/// The game's skill level curve: a straight line through (l1, v1) and (l2, v2),
/// extended past both ends (the scripts write e.g. {{1,45},{20,445}}).
#[no_mangle]
pub extern "C" fn curve(level: f64, l1: f64, v1: f64, l2: f64, v2: f64) -> f64 {
    if l2 == l1 {
        v1
    } else {
        v1 + (v2 - v1) * (level - l1) / (l2 - l1)
    }
}

/// Distance on the foreshortened ground: one screen pixel up or down is two ground pixels.
#[no_mangle]
pub extern "C" fn gdist(dx: f64, dy: f64) -> f64 {
    (dx * dx + (dy * 2.0) * (dy * 2.0)).sqrt()
}

/// Attack speed in % -> game frames per attack. The game runs at 18 frames
/// per second, so attacks per second = 18 / frames. 0% = 20 frames, 81% = 11,
/// 101% = 10, 501% or more = 4.
#[no_mangle]
pub extern "C" fn attack_frames(speed: f64) -> f64 {
    const T: [(f64, f64); 16] = [
        (501.0, 4.0),
        (351.0, 5.0),
        (261.0, 6.0),
        (201.0, 7.0),
        (158.0, 8.0),
        (126.0, 9.0),
        (101.0, 10.0),
        (81.0, 11.0),
        (64.0, 12.0),
        (51.0, 13.0),
        (39.0, 14.0),
        (29.0, 15.0),
        (21.0, 16.0),
        (13.0, 17.0),
        (6.0, 18.0),
        (1.0, 19.0),
    ];
    for (a, f) in T {
        if speed >= a {
            return f;
        }
    }
    20.0
}

/// JavaScript's Math.round: rounds half up (towards +infinity).
pub(crate) fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

#[cfg(test)]
mod unit {
    use super::*;
    #[test]
    fn attack_speed_table() {
        let cases = [
            (0.0, 20.0),
            (1.0, 19.0),
            (5.0, 19.0),
            (6.0, 18.0),
            (13.0, 17.0),
            (21.0, 16.0),
            (29.0, 15.0),
            (39.0, 14.0),
            (51.0, 13.0),
            (64.0, 12.0),
            (80.0, 12.0),
            (81.0, 11.0),
            (101.0, 10.0),
            (126.0, 9.0),
            (158.0, 8.0),
            (201.0, 7.0),
            (261.0, 6.0),
            (351.0, 5.0),
            (501.0, 4.0),
            (900.0, 4.0),
        ];
        for (s, f) in cases {
            assert_eq!(attack_frames(s), f, "speed {}", s);
        }
        // default 81% -> 11 frames -> 18/11 attacks per second
        assert!((18.0 / attack_frames(81.0) - 1.636).abs() < 0.001);
    }
    #[test]
    fn examples() {
        assert_eq!(level_mult(0.0), 1.0);
        assert_eq!(level_mult(9.0), 2.4);
        assert_eq!(resist(40.0, 60.0), -20.0);
        assert_eq!(resist(90.0, 0.0), 75.0);
        assert_eq!(resisted(200.0, 75.0), 50.0);
        assert_eq!(resisted(0.2, 0.0), 1.0);
        // poison from the game scripts: 60 frames, a tick every 10 frames -> 6 ticks over 3.33 s
        assert!((tick_interval(6.0, 60.0 / 18.0) - 555.555).abs() < 0.01);
        // Vân Long Kích physical boost: 45% at level 1, 445% at level 20
        assert_eq!(curve(1.0, 1.0, 45.0, 20.0, 445.0), 45.0);
        assert_eq!(curve(20.0, 1.0, 45.0, 20.0, 445.0), 445.0);
        assert_eq!(gdist(3.0, 2.0), 5.0);
    }
}
