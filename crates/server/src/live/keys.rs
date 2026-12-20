//! Redis key names for live games (design section 4). Every key of a game
//! expires 24 h after the game ends.

pub const DEADLINES: &str = "games:deadlines";
/// Battle Mode: PINs by the end of their hero setup time.
pub const BATTLE_DEADLINES: &str = "battles:deadlines";

pub fn pin(pin: &str) -> String {
    format!("pin:{pin}")
}
pub fn game(pin: &str) -> String {
    format!("game:{pin}")
}
pub fn quiz(pin: &str) -> String {
    format!("game:{pin}:quiz")
}
pub fn players(pin: &str) -> String {
    format!("game:{pin}:players")
}
pub fn tokens(pin: &str) -> String {
    format!("game:{pin}:tokens")
}
pub fn nicks(pin: &str) -> String {
    format!("game:{pin}:nicks")
}
pub fn kicked(pin: &str) -> String {
    format!("game:{pin}:kicked")
}
pub fn answers(pin: &str, index: usize) -> String {
    format!("game:{pin}:ans:{index}")
}
/// Player id to number of open sockets on any server.
pub fn online(pin: &str) -> String {
    format!("game:{pin}:online")
}
/// Login session written by the auth module (design section 9, SEC-04).
pub fn login_session(sid: &str) -> String {
    format!("session:{sid}")
}
/// A player's chat cooldown, per kind ("text" or "emoji").
pub fn chat_cooldown(pin: &str, player_id: &str, kind: &str) -> String {
    format!("game:{pin}:chat:{player_id}:{kind}")
}
/// Chat messages in the current second, for the whole game.
pub fn chat_rate(pin: &str) -> String {
    format!("game:{pin}:chat:rate")
}
/// Player id to the device asking to take that player's name back.
pub fn rejoin(pin: &str) -> String {
    format!("game:{pin}:rejoin")
}
/// Player id to the device the host let back in under that name.
pub fn rejoin_ok(pin: &str) -> String {
    format!("game:{pin}:rejoin:ok")
}
/// Battle Mode state (`v` version, `s` JSON), see `lua/battle_cas.lua`.
pub fn battle(pin: &str) -> String {
    format!("game:{pin}:battle")
}
