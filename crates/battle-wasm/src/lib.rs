//! The arena page talks to the engine with JSON strings through linear memory: `alloc`, then
//! `battle` / `catalog` / `shop`, then read `out_len()` bytes at the returned pointer.
//! Build: `cargo build -p myquiz-battle-wasm --release --target wasm32-unknown-unknown`.
#![allow(clippy::missing_safety_doc)]
use myquiz_battle::api::{battle_json, data, load_pack, pack_catalog_json, shop_json};
use std::cell::RefCell;

thread_local! { static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) }; }

fn put(sv: String) -> *const u8 {
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        *o = sv.into_bytes();
        o.as_ptr()
    })
}
unsafe fn arg(p: *mut u8, len: usize) -> String {
    let v = Vec::from_raw_parts(p, len, len);
    String::from_utf8(v).unwrap_or_default()
}
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
#[no_mangle]
pub extern "C" fn out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}
#[no_mangle]
pub extern "C" fn init() -> usize {
    data().skills.len()
}
/// The catalog of a skill pack (0 = the built-in skills).
#[no_mangle]
pub extern "C" fn catalog(rev: u32) -> *const u8 {
    put(pack_catalog_json(rev))
}
/// Adds a published skill pack: `skills` is the server's JSON list. Gives `null`, or `{"error": …}`.
#[no_mangle]
pub unsafe extern "C" fn pack(rev: u32, p: *mut u8, len: usize) -> *const u8 {
    put(match load_pack(rev, &arg(p, len)) {
        Ok(()) => "null".into(),
        Err(e) => format!("{{\"error\":{e:?}}}"),
    })
}
#[no_mangle]
pub unsafe extern "C" fn shop(p: *mut u8, len: usize) -> *const u8 {
    put(shop_json(&arg(p, len)))
}
#[no_mangle]
pub unsafe extern "C" fn battle(p: *mut u8, len: usize) -> *const u8 {
    put(battle_json(&arg(p, len)))
}
