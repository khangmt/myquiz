//! Seeded random numbers, so a battle replays the same with the same seed.
//! It is the page's `seedRnd` (see `game::SeedRnd`): the same text gives the same numbers in JavaScript and Rust.

use crate::game::SeedRnd;

pub struct Rng(SeedRnd);

impl Rng {
    /// A generator for a numeric seed (same as `seedRnd("seed|" + seed)` in JavaScript).
    pub fn new(seed: u64) -> Rng {
        Rng(SeedRnd::new(&format!("seed|{seed}")))
    }
    /// A generator for a text seed (same as `seedRnd(text)` in JavaScript).
    pub fn from_text(s: &str) -> Rng {
        Rng(SeedRnd::new(s))
    }
    /// A number in [0, 1).
    pub fn next(&mut self) -> f64 {
        self.0.next()
    }
    /// An integer in [a, b].
    pub fn int(&mut self, a: i64, b: i64) -> i64 {
        if b <= a {
            return a;
        }
        a + (self.next() * ((b - a + 1) as f64)).floor() as i64
    }
    /// True with `chance` percent (the page's `COMBAT.roll`).
    pub fn roll(&mut self, chance: f64) -> bool {
        self.next() * 100.0 < chance
    }
}
