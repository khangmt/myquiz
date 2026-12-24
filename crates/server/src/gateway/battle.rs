//! Battle Mode on the game server: after each question the players' answers become gold and
//! levels, phones set up their heroes for a short time, then the server runs the round's fights
//! (the arena engine, natively) and sends them to the host's arena window to replay.
//!
//! The rules live in `myquiz_battle::rules`. The state is one JSON document per game in Redis
//! (`game:<pin>:battle`), changed only through an optimistic lock, so any game server may handle
//! any phone. The setup deadline sits in `battles:deadlines` for the sweep.
use anyhow::{Context, Result};
use myquiz_battle::rules::{
    Action, AnswerResult, Battle, Phase, Plan, RoundKind, Settings, TURBO_MAX,
};
use myquiz_engine::GameState;
use myquiz_protocol::ws::{BattlePush, HostBattle, HostHero, ServerPush};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::game::{Code, GameService};
use super::hub::{encode, Delivery};

/// The battle document: the rules' state plus what the server adds around it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BattleDoc {
    pub battle: Battle,
    /// End of the current setup time (server clock, ms), 0 outside setup.
    pub ends_at: u64,
    /// The last round's fights, for the host's arena (and a reconnecting one).
    pub fight: Option<Value>,
    /// When the current setup started (server clock, ms): the host's screen counts up from it.
    #[serde(default)]
    pub setup_at: u64,
}

/// Longest a phone action may wait for the optimistic lock before giving up.
const CAS_TRIES: usize = 20;

impl GameService {
    pub(crate) async fn battle_doc(&self, pin: &str) -> Result<Option<(u64, BattleDoc)>> {
        let (v, s) = self.store.battle(pin).await?;
        Ok(match s {
            Some(s) if s != "null" => {
                let doc: BattleDoc = serde_json::from_str(&s).context("bad battle state")?;
                // every use of the battle starts here, so its skills are always loaded
                self.load_pack(doc.battle.settings.pack).await?;
                Some((v, doc))
            }
            _ => None,
        })
    }

    /// Loads a published skill pack (`/skills`) into the engine, once per process.
    async fn load_pack(&self, rev: u32) -> Result<()> {
        if myquiz_battle::api::has_pack(rev) {
            return Ok(());
        }
        let skills: String = sqlx::query_scalar("SELECT skills FROM skill_packs WHERE rev = $1")
            .bind(rev as i32)
            .fetch_optional(&self.db)
            .await?
            .with_context(|| format!("no skill pack {rev}"))?;
        // may play test fights first, for skills published without a win rate
        tokio::task::spawn_blocking(move || myquiz_battle::api::load_game_pack(rev, &skills))
            .await?
            .map_err(|e| anyhow::anyhow!("skill pack {rev}: {e}"))
    }

    /// The newest skill pack (0: nothing published, the built-in skills).
    async fn newest_pack(&self) -> Result<u32> {
        let rev: Option<i32> = sqlx::query_scalar("SELECT max(rev) FROM skill_packs")
            .fetch_one(&self.db)
            .await?;
        let rev = rev.unwrap_or(0) as u32;
        self.load_pack(rev).await?;
        Ok(rev)
    }

    /// The skills and races phones show, for this game's skill pack.
    pub async fn battle_catalog(&self, pin: &str) -> Result<Value> {
        let rev = match self.battle_doc(pin).await? {
            Some((_, d)) => d.battle.settings.pack,
            None => 0,
        };
        Ok(myquiz_battle::api::phone_catalog(rev).clone())
    }

    /// Reads, changes and writes the battle state, again if another worker wrote in between.
    /// `f` returns `Err` to leave it unchanged. `Ok(None)`: the game has no battle.
    async fn battle_update<T>(
        &self,
        pin: &str,
        mut f: impl FnMut(&mut BattleDoc, u64) -> Result<T, Code>,
    ) -> Result<Option<Result<T, Code>>> {
        for _ in 0..CAS_TRIES {
            let Some((v, mut doc)) = self.battle_doc(pin).await? else {
                return Ok(None);
            };
            let now = self.store.now_ms().await?;
            let out = match f(&mut doc, now) {
                Ok(x) => x,
                Err(c) => return Ok(Some(Err(c))),
            };
            let deadline = if doc.battle.phase == Phase::Setup {
                doc.ends_at
            } else {
                0
            };
            if self
                .store
                .battle_cas(pin, v, &serde_json::to_string(&doc)?, deadline)
                .await?
            {
                return Ok(Some(Ok(out)));
            }
        }
        Ok(Some(Err("BUSY")))
    }

    /// `host:battle`: Battle Mode on (with its options) or off, in the lobby only.
    pub async fn set_battle(&self, pin: &str, hb: &HostBattle) -> Result<Result<(), Code>> {
        let meta = self.store.meta(pin).await?.context("no such game")?;
        if meta.state != GameState::Lobby {
            return Ok(Err("WRONG_STATE"));
        }
        if hb.on && meta.exam {
            return Ok(Err("EXAM_MODE"));
        }
        let pattern: Option<Vec<RoundKind>> = match &hb.pattern {
            Some(p) => match serde_json::from_value::<Vec<RoundKind>>(json!(p)) {
                Ok(v) if !v.is_empty() => Some(v),
                _ => return Ok(Err("INVALID")),
            },
            None => None,
        };
        if let Some(t) = &hb.theme {
            if !myquiz_battle::rules::themes().contains_key(t) {
                return Ok(Err("INVALID"));
            }
        }
        if hb
            .turbo
            .is_some_and(|n| !(1..=TURBO_MAX).contains(&(n as u32)))
        {
            return Ok(Err("INVALID"));
        }
        let (v, old) = match self.battle_doc(pin).await? {
            Some((v, d)) => (v, Some(d)),
            None => (self.store.battle(pin).await?.0, None),
        };
        if !hb.on {
            self.store.battle_cas(pin, v, "null", 0).await?;
            self.push_battle_host(pin).await?;
            return Ok(Ok(()));
        }
        let mut doc = match old {
            Some(d) => d,
            None => {
                let quiz = self.quiz(pin).await?;
                let settings = Settings {
                    rounds: quiz.total() as u32,
                    pack: self.newest_pack().await?,
                    ..Settings::default()
                };
                let mut b = Battle::new(pin, settings);
                for (id, p) in self.store.players(pin).await? {
                    b.join(&id, &p.nickname);
                }
                b.fill_owners();
                BattleDoc {
                    battle: b,
                    ends_at: 0,
                    fight: None,
                    setup_at: 0,
                }
            }
        };
        if let Some(p) = pattern {
            doc.battle.settings.pattern = p;
        }
        if let Some(t) = &hb.theme {
            doc.battle.theme = t.clone();
        }
        if let Some(f) = hb.ffa {
            doc.battle.settings.ffa = f;
        }
        if let Some(n) = hb.turbo {
            doc.battle.settings.turbo = n as u32;
        }
        if let Some(n) = hb.teams {
            if let Err(e) = doc.battle.set_teams(n as usize) {
                return Ok(Err(e));
            }
        }
        if !self
            .store
            .battle_cas(pin, v, &serde_json::to_string(&doc)?, 0)
            .await?
        {
            return Ok(Err("BUSY"));
        }
        self.push_battle_all(pin).await?;
        Ok(Ok(()))
    }

    /// A player joined (or the host turned Battle Mode on later): give them a hero.
    pub async fn battle_join(&self, pin: &str, id: &str, nickname: &str) -> Result<()> {
        let r = self
            .battle_update(pin, |d, _| {
                if d.battle.player(id).is_some() {
                    return Err("SAME");
                }
                d.battle.join(id, nickname);
                d.battle.fill_owners();
                Ok(())
            })
            .await?;
        if matches!(r, Some(Ok(()))) {
            self.push_battle_host(pin).await?;
        }
        Ok(())
    }

    /// The quiz started: the battle leaves the lobby, so the theme and teams are fixed.
    pub async fn battle_quiz_started(&self, pin: &str) -> Result<()> {
        let r = self
            .battle_update(pin, |d, _| {
                if d.battle.phase != Phase::Lobby {
                    return Err("SAME");
                }
                d.battle.leave_lobby();
                Ok(())
            })
            .await?;
        if matches!(r, Some(Ok(()))) {
            self.push_battle_all(pin).await?;
        }
        Ok(())
    }

    pub async fn battle_remove(&self, pin: &str, id: &str) -> Result<()> {
        let r = self
            .battle_update(pin, |d, _| {
                d.battle.remove(id);
                d.battle.fill_owners();
                Ok(())
            })
            .await?;
        if r.is_some() {
            self.push_battle_host(pin).await?;
        }
        Ok(())
    }

    /// `battle:act` from a phone.
    /// The host picks hero leaders or moves a player between teams.
    pub async fn battle_hero(&self, pin: &str, h: &HostHero) -> Result<Result<(), Code>> {
        let r = self
            .battle_update(pin, |d, _| {
                if h.auto == Some(true) {
                    d.battle.auto_owners();
                    return Ok(());
                }
                let id = h.id.as_deref().ok_or("INVALID")?;
                if let Some(t) = &h.team {
                    d.battle.set_team(id, t)?;
                }
                if let Some(on) = h.owner {
                    d.battle.set_owner(id, on)?;
                }
                if let Some(on) = h.captain {
                    d.battle.set_captain(id, on)?;
                }
                Ok(())
            })
            .await?;
        let out = match r {
            None => return Ok(Err("NO_BATTLE")),
            Some(r) => r,
        };
        if out.is_ok() {
            self.push_battle_all(pin).await?;
        }
        Ok(out)
    }

    pub async fn battle_act(&self, pin: &str, id: &str, raw: &Value) -> Result<Result<(), Code>> {
        let Ok(a) = serde_json::from_value::<Action>(raw.clone()) else {
            return Ok(Err("INVALID"));
        };
        let r = self
            // a refusal changes nothing and still answers the phone, with the reason
            .battle_update(pin, |d, _| d.battle.apply(id, &a))
            .await?;
        let out = match r {
            None => return Ok(Err("NO_BATTLE")),
            Some(Ok(_)) => Ok(()),
            Some(Err(e)) => Err(e),
        };
        if out.is_ok() && matches!(a, Action::DrawThemes | Action::Theme { .. }) {
            // the whole team sees the cards and the pick
            self.push_battle_all(pin).await?;
            return Ok(out);
        }
        self.push_battle_me(pin, id).await?;
        if out.is_ok() {
            // Ready only tells the teacher; the teacher starts the battle.
            self.push_battle_host(pin).await?;
        }
        Ok(out)
    }

    /// Question → reveal: answers become gold and levels, and the setup time starts.
    pub async fn battle_after_question(
        &self,
        pin: &str,
        results: &[myquiz_engine::reveal::AnswerResult<String>],
        time_limit_ms: u64,
    ) -> Result<()> {
        let answers: Vec<AnswerResult> = results
            .iter()
            .map(|r| AnswerResult {
                id: r.player.clone(),
                correct: r.correct,
                // fast: right in the first half of the time
                fast: r.correct && r.response_ms * 2 <= time_limit_ms,
            })
            .collect();
        let r = self
            .battle_update(pin, |d, now| {
                d.battle.next_question();
                d.battle.give_rewards(&answers);
                d.battle.start_setup();
                // No timer: the teacher starts the battle when the class is ready (host:fight).
                d.setup_at = now;
                d.ends_at = 0;
                d.fight = None;
                Ok(())
            })
            .await?;
        if r.is_some() {
            self.push_battle_all(pin).await?;
        }
        Ok(())
    }

    /// Setup → fight: runs the round's fights and settles the rewards. Several workers may call
    /// it at once (the deadline, the last Ready, the host); only one write wins.
    pub async fn battle_fight(&self, pin: &str) -> Result<Result<(), Code>> {
        for _ in 0..CAS_TRIES {
            let Some((v, doc)) = self.battle_doc(pin).await? else {
                return Ok(Err("NO_BATTLE"));
            };
            if doc.battle.phase != Phase::Setup {
                return Ok(Err("STALE"));
            }
            let doc = tokio::task::spawn_blocking(move || fight(doc)).await?;
            if self
                .store
                .battle_cas(pin, v, &serde_json::to_string(&doc)?, 0)
                .await?
            {
                let fight = doc.fight.clone().unwrap_or(Value::Null);
                self.hub
                    .to_host(pin, &ServerPush::BattleFight(BattlePush(fight)))
                    .await?;
                let outcome = json!({ "q": doc.battle.q, "outcome": doc.battle.outcome, "wins": doc.battle.wins });
                self.hub
                    .to_all(pin, &ServerPush::BattleResult(BattlePush(outcome)))
                    .await?;
                self.push_battle_all(pin).await?;
                return Ok(Ok(()));
            }
        }
        Ok(Err("BUSY"))
    }

    /// The teacher runs the battle when they choose; the quiz is never held up by it.
    pub async fn battle_blocks_next(&self, _pin: &str) -> Result<bool> {
        Ok(false)
    }

    /// The deadline sweep found this game's setup time over.
    pub async fn battle_deadline(&self, pin: &str) -> Result<()> {
        match self.battle_doc(pin).await? {
            Some((_, d))
                if d.battle.phase == Phase::Setup && self.store.now_ms().await? >= d.ends_at =>
            {
                let _ = self.battle_fight(pin).await?;
            }
            Some((_, d)) if d.battle.phase == Phase::Setup => {}
            // ended, turned off or already fought: drop the deadline
            _ => self.store.battle_drop_deadline(pin).await?,
        }
        Ok(())
    }

    /// After a socket binds: the host gets the battle (and the last fight), a player their hero.
    pub async fn battle_hello(&self, pin: &str, player: Option<&str>) -> Result<()> {
        match player {
            Some(id) => self.push_battle_me(pin, id).await,
            None => {
                self.push_battle_host(pin).await?;
                if let Some((_, d)) = self.battle_doc(pin).await? {
                    if let (Some(f), Phase::Fight | Phase::Result) = (&d.fight, d.battle.phase) {
                        self.hub
                            .to_host(pin, &ServerPush::BattleFight(BattlePush(f.clone())))
                            .await?;
                    }
                }
                Ok(())
            }
        }
    }

    async fn push_battle_host(&self, pin: &str) -> Result<()> {
        let d = self
            .battle_doc(pin)
            .await?
            .map(|(_, d)| host_view(&d))
            .unwrap_or(json!({ "on": false }));
        self.hub
            .to_host(pin, &ServerPush::BattleState(BattlePush(d)))
            .await
    }

    async fn push_battle_me(&self, pin: &str, id: &str) -> Result<()> {
        let d = self
            .battle_doc(pin)
            .await?
            .map(|(_, d)| me_view(&d, id))
            .unwrap_or(json!({ "on": false }));
        self.hub
            .publish(
                pin,
                Delivery::Player {
                    id: id.into(),
                    text: encode(&ServerPush::BattleMe(BattlePush(d))),
                },
            )
            .await
    }

    async fn push_battle_all(&self, pin: &str) -> Result<()> {
        self.push_battle_host(pin).await?;
        let Some((_, d)) = self.battle_doc(pin).await? else {
            return Ok(());
        };
        let texts = d
            .battle
            .players
            .iter()
            .map(|p| {
                (
                    p.id.clone(),
                    encode(&ServerPush::BattleMe(BattlePush(me_view(&d, &p.id)))),
                )
            })
            .collect();
        self.hub.publish(pin, Delivery::Each { texts }).await
    }
}

/// Runs the fights of the round (blocking: the engine works for a few ms per fight).
fn fight(mut doc: BattleDoc) -> BattleDoc {
    let b = &mut doc.battle;
    b.phase = Phase::Fight;
    let plans: Vec<Plan> = b.fight_plans();
    let results = Battle::run_fights(&plans);
    let outcome = b.settle(&results);
    // Heroes can be changed again right away (for the next round); Ready is asked for again.
    for p in b.players.iter_mut() {
        p.ready = false;
    }
    let summary: Vec<Value> = results
        .iter()
        .map(|r| {
            json!({ "label": r["label"], "team": r["team"], "winner": r["winner"], "secs": r["secs"],
                "reason": r["reason"], "hpPct": r["hp_pct"], "events": r["events"].as_array().map_or(0, |e| e.len()) })
        })
        .collect();
    doc.fight = Some(
        json!({ "q": b.q, "round": b.round_kind(), "theme": b.team_theme, "plans": plans, "results": summary, "outcome": outcome }),
    );
    doc.ends_at = 0;
    doc
}

/// What the host's screens show: phase, deadline, round, teams and heroes.
pub fn host_view(d: &BattleDoc) -> Value {
    let b = &d.battle;
    let players: Vec<Value> = b
        .players
        .iter()
        .map(|p| {
            json!({ "id": p.id, "name": p.name, "team": p.team, "race": p.race, "look": p.look_of(), "level": p.level,
                "ready": p.ready, "owner": b.is_owner(p), "pos": p.pos, "el": p.el, "melee": p.melee(),
                "skills": p.skills.iter().map(|k| json!({ "id": k.id, "lv": k.lv })).collect::<Vec<_>>() })
        })
        .collect();
    json!({ "on": true, "phase": b.phase, "q": b.q, "endsAt": d.ends_at, "setupAt": d.setup_at, "round": b.round_kind(),
        "theme": b.teams().iter().map(|t| (t.to_string(), b.theme_info(t))).collect::<std::collections::BTreeMap<_, _>>(),
        "pattern": b.settings.pattern, "ffa": b.settings.ffa, "turbo": b.settings.turbo, "pack": b.settings.pack, "wins": b.wins, "outcome": b.outcome, "chosen": b.chosen,
        "manualOwners": b.manual_owners, "teams": b.teams(),
        "captains": b.teams().iter().map(|t| (t.to_string(), b.captain_of(t).map(|p| p.id.clone()))).collect::<std::collections::BTreeMap<_, _>>(),
        "players": players })
}

/// What one phone shows: its hero and setup, plus the little it needs of the rest.
pub fn me_view(d: &BattleDoc, id: &str) -> Value {
    let b = &d.battle;
    let Some(p) = b.player(id) else {
        return json!({ "on": true, "phase": b.phase, "me": null });
    };
    let mates: Vec<_> = b
        .owner_ids(Some(&p.team))
        .into_iter()
        .filter_map(|i| b.player(&i))
        .collect();
    json!({ "on": true, "phase": b.phase, "q": b.q, "endsAt": d.ends_at, "setupAt": d.setup_at, "round": b.round_kind(), "turbo": b.settings.turbo, "pack": b.settings.pack, "theme": b.theme_info(&p.team), "themeCards": b.theme_cards.get(&p.team),
        "owner": b.is_owner(p), "me": p, "basic": p.basic(), "melee": p.melee(), "look": p.look_of(),
        "shopLeft": b.pool_counts(&p.shop), "slotPrice": p.slot_price(b.settings.economy), "reroll": myquiz_battle::rules::REROLL,
        "slotsMax": myquiz_battle::rules::SLOTS_MAX,
        "teams": b.teams().iter().map(|t| json!({ "id": t, "n": b.players.iter().filter(|q| q.team == *t).count() })).collect::<Vec<_>>(), "freePoints": p.free_points(), "stats": b.hero_stats(p),
        "sell": p.skills.iter().chain(p.bench.iter()).map(|k| (k.id.clone(), b.sell_value(&p.team, k))).collect::<std::collections::BTreeMap<_, _>>(),
        "team": { "ready": mates.iter().filter(|m| m.ready).count(), "owners": mates.len(),
            "mates": mates.iter().map(|m| json!({ "id": m.id, "name": m.name, "pos": m.pos, "race": m.race })).collect::<Vec<_>>() },
        "chosen": b.chosen.get(&p.team), "outcome": b.outcome, "wins": b.wins,
        "captain": b.captain_of(&p.team).map(|c| json!({ "id": c.id, "name": c.name })),
        "teamTarget": b.team_target.get(&p.team) })
}
