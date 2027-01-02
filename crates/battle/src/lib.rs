//! # cultivation_arena
//!
//! A headless engine for the cultivation skill arena (the "Skill workshop" game), for other games to build on —
//! quiz games, turn-based mini games, servers. No dependencies; it also builds to WebAssembly.
//!
//! * [`data`] loads the game data (skills, combos, pieces, elements, races, beast presets, maps).
//! * [`debuff`] has the four levels of every debuff and their caps.
//! * [`skill`] compiles a skill's pieces into timed effects.
//! * [`arena`] runs a battle between two teams (the auto battle that the team game / autochess uses).
//! * [`game`] has the team game rules (gold, experience, skill levels, the seeded shop).
//! * [`quiz`] runs a match turn by turn: each quiz question is one turn.
//! * [`balance`] compares a skill with the ones games have now.
//! * [`combat`] has the damage formulas (shared with the page; tested against it).
//!
//! In myquiz, [`api`] is the entry point: the game server calls it natively and the arena page through `battle-wasm`.

// The engine is kept as close to the upstream cultivation_arena source as possible, so that fights stay
// identical to the arena pilot; these lints would only reshape that code.
#![allow(
    dead_code,
    clippy::unnecessary_map_or,
    clippy::manual_clamp,
    clippy::should_implement_trait,
    clippy::ptr_arg,
    clippy::too_many_arguments,
    clippy::derivable_impls,
    clippy::if_same_then_else,
    clippy::explicit_counter_loop,
    clippy::op_ref,
    clippy::inherent_to_string,
    clippy::doc_lazy_continuation
)]

pub mod api;
pub mod arena;
pub mod balance;
pub mod combat;
pub mod data;
pub mod debuff;
pub mod game;
pub mod json;
pub mod publish;
pub mod quiz;
pub mod rng;
pub mod rules;
pub mod skill;
pub mod stats;
pub mod team;
pub mod unit;
