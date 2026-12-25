//! Team game rules: skill levels 1-10, hero experience, gold, selling, the seeded shop and side life.
//!
//! Mirrors `../game_rules.js` (the page runs the same code). A server or a native game can use this
//! module to check what players send (gold, levels, shop) or to settle a turn without the browser.
//! The `extern "C"` functions take and return `f64` so they also work from `combat.wasm`.

/// The level at which each T starts: T1 at 1, T2 at 3, T3 at 6, T4 at 10.
pub const SL_START: [f64; 4] = [1.0, 3.0, 6.0, 10.0];

fn clamp_sl(sl: f64) -> f64 {
    if sl.is_nan() {
        1.0
    } else {
        js_round(sl).clamp(1.0, 10.0)
    }
}

/// Which T (0-3) a skill level 1-10 uses.
#[no_mangle]
pub extern "C" fn sl_tier(sl: f64) -> f64 {
    if sl >= 10.0 {
        3.0
    } else if sl >= 6.0 {
        2.0
    } else if sl >= 3.0 {
        1.0
    } else {
        0.0
    }
}

fn rank(sl: f64) -> f64 {
    let s = clamp_sl(sl);
    s - SL_START[sl_tier(s) as usize]
}

/// Damage and heal multiplier inside a T: +10 % per level above the T's first level.
#[no_mangle]
pub extern "C" fn sl_dmg(sl: f64) -> f64 {
    1.0 + 0.10 * rank(sl)
}
/// Cooldown multiplier inside a T: -5 % per level, never below 0.6.
#[no_mangle]
pub extern "C" fn sl_cd(sl: f64) -> f64 {
    (1.0 - 0.05 * rank(sl)).max(0.6)
}
/// MP cost multiplier inside a T: +5 % per level.
#[no_mangle]
pub extern "C" fn sl_mp(sl: f64) -> f64 {
    1.0 + 0.05 * rank(sl)
}
/// Buff and debuff strength: +6 % per level above 1.
#[no_mangle]
pub extern "C" fn sl_em(sl: f64) -> f64 {
    1.0 + 0.06 * (clamp_sl(sl) - 1.0)
}
/// Buff and debuff length: +4 % per level above 1.
#[no_mangle]
pub extern "C" fn sl_dm(sl: f64) -> f64 {
    1.0 + 0.04 * (clamp_sl(sl) - 1.0)
}

/// Experience a hero needs to go from `lv` to `lv + 1`.
#[no_mangle]
pub extern "C" fn xp_need(lv: f64) -> f64 {
    20.0 + 10.0 * lv
}

/// Gold back for selling a skill bought at `cost` and now at level `lv`: 60 % of cost x level, at least 1.
#[no_mangle]
pub extern "C" fn sell_value(cost: f64, lv: f64) -> f64 {
    (cost * lv * 0.6).floor().max(1.0)
}

/// Life the losing side loses: 5 + 2 per hero still standing on the winning side.
#[no_mangle]
pub extern "C" fn life_loss(survivors: f64) -> f64 {
    5.0 + 2.0 * survivors
}

/// Gold after a battle: income + interest (1 per 10 gold held, at most `interest_max`) + the win or battle bonus.
#[no_mangle]
pub extern "C" fn turn_gold(
    gold: f64,
    win: f64,
    income: f64,
    interest_max: f64,
    win_gold: f64,
    lose_gold: f64,
) -> f64 {
    income + (gold / 10.0).floor().min(interest_max) + if win != 0.0 { win_gold } else { lose_gold }
}

/// Level after gaining `gain` experience (levels stop at 100).
#[no_mangle]
pub extern "C" fn level_after(lv: f64, exp: f64, gain: f64) -> f64 {
    gain_exp(lv, exp, gain).0
}
/// Experience left over after gaining `gain` experience.
#[no_mangle]
pub extern "C" fn exp_after(lv: f64, exp: f64, gain: f64) -> f64 {
    gain_exp(lv, exp, gain).1
}

/// Level and leftover experience after gaining `gain`.
pub fn gain_exp(mut lv: f64, mut exp: f64, gain: f64) -> (f64, f64) {
    exp += gain;
    while lv < 100.0 && exp >= xp_need(lv) {
        exp -= xp_need(lv);
        lv += 1.0;
    }
    (lv, exp)
}

/// The page's seeded random numbers (same sequence as `seedRnd` in JavaScript, from the same text).
pub struct SeedRnd(u32);

impl SeedRnd {
    pub fn new(text: &str) -> Self {
        let units: Vec<u16> = text.encode_utf16().collect();
        let mut h: i32 = 1779033703 ^ units.len() as i32;
        for c in units {
            h = (h ^ c as i32).wrapping_mul(3432918353u32 as i32);
            h = (h << 13) | ((h as u32) >> 19) as i32;
        }
        SeedRnd(h as u32)
    }
    /// The next number in [0, 1).
    pub fn next(&mut self) -> f64 {
        let a = (self.0 as i32).wrapping_add(0x6D2B79F5);
        self.0 = a as u32;
        let mut t = (a ^ ((a as u32) >> 15) as i32).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ ((t as u32) >> 7) as i32).wrapping_mul(61 | t)) ^ t;
        ((t ^ ((t as u32) >> 14) as i32) as u32) as f64 / 4294967296.0
    }
}

/// The shop for one player and turn: `n` skills drawn without repeats from `pool`, seeded by
/// room code, player id, turn and number of rerolls, exactly as the page draws them.
pub fn shop_roll<'a>(
    code: &str,
    pid: &str,
    turn: u32,
    rolls: u32,
    pool: &[&'a str],
    n: usize,
) -> Vec<&'a str> {
    let mut r = SeedRnd::new(&format!("{code}|{pid}|{turn}|{rolls}"));
    let mut p: Vec<&str> = pool.to_vec();
    let mut out = Vec::new();
    while out.len() < n && !p.is_empty() {
        let i = (r.next() * p.len() as f64).floor() as usize;
        out.push(p.remove(i));
    }
    out
}

/// JavaScript's Math.round.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

#[cfg(test)]
mod unit {
    use super::*;
    #[test]
    fn levels() {
        let tiers = [
            (1.0, 0.0),
            (2.0, 0.0),
            (3.0, 1.0),
            (5.0, 1.0),
            (6.0, 2.0),
            (9.0, 2.0),
            (10.0, 3.0),
        ];
        for (sl, tier) in tiers {
            assert_eq!(sl_tier(sl), tier, "level {sl}");
        }
        assert!((sl_dmg(5.0) - 1.2).abs() < 1e-12);
        assert!((sl_cd(9.0) - 0.85).abs() < 1e-12);
        assert!((sl_em(10.0) - 1.54).abs() < 1e-12);
        assert_eq!(gain_exp(1.0, 0.0, 52.0), (2.0, 22.0));
        assert_eq!(sell_value(3.0, 2.0), 3.0);
        assert_eq!(turn_gold(35.0, 1.0, 5.0, 3.0, 2.0, 1.0), 10.0);
    }
}
