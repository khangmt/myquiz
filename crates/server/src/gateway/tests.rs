//! End-to-end games over real WebSockets with scripted bots, against a real
//! PostgreSQL and Redis. Skipped unless DATABASE_URL and REDIS_URL are set.

use std::collections::VecDeque;
use std::sync::Arc;
use std::time::Duration;

use fred::prelude::*;
use futures_util::{SinkExt, StreamExt};
use myquiz_engine::quiz::AnswerOption;
use myquiz_engine::{GameState, Question, QuestionKind, QuizSnapshot};
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use uuid::Uuid;

use super::game::GameService;
use super::hub::Hub;
use crate::live::{keys, LiveStore};

const WAIT: Duration = Duration::from_secs(15);

struct Env {
    db: PgPool,
    redis: Pool,
    store: LiveStore,
    service: Arc<GameService>,
    addr: String,
}

async fn env() -> Option<Env> {
    let db_url = std::env::var("DATABASE_URL").ok()?;
    let redis_url = std::env::var("REDIS_URL").ok()?;
    let db = PgPool::connect(&db_url).await.unwrap();
    crate::MIGRATOR.run(&db).await.unwrap();
    let redis = Builder::from_config(fred::types::config::Config::from_url(&redis_url).unwrap())
        .build_pool(2)
        .unwrap();
    redis.init().await.unwrap();

    // A short countdown keeps the test fast; the deadline path still waits
    // for a real 5 s question. It must still be long enough for a bot to
    // answer "too early" on a busy CI runner (tests share one Redis and run
    // in parallel), so not under a few hundred ms.
    // Exam mode's pause after each reveal is shortened the same way.
    let store = LiveStore::with_countdown(redis.clone(), 400).with_exam_pause(1_000);
    let hub = Hub::start(redis.clone(), &redis_url).await.unwrap();
    let service = GameService::new(store.clone(), db.clone(), hub);
    super::spawn_sweep(service.clone());
    super::spawn_suspended_sweep(service.clone());
    let app = super::router(service.clone(), super::AllowedOrigins::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Some(Env {
        db,
        redis,
        store,
        service,
        addr,
    })
}

macro_rules! env_or_skip {
    () => {
        match env().await {
            Some(e) => e,
            None => {
                eprintln!("skipped: DATABASE_URL and REDIS_URL not set");
                return;
            }
        }
    };
}

fn quiz() -> QuizSnapshot {
    let opt = |id, t: &str, c| AnswerOption {
        explanation: None,
        id,
        text: t.into(),
        is_correct: c,
    };
    let q = |kind, opts| Question {
        explanation: None,
        kind,
        text: "Q?".into(),
        media: None,
        markdown: None,
        time_limit_s: 5,
        points: 1000,
        options: opts,
        accepted_answers: vec![],
        ignore_diacritics: false,
    };
    QuizSnapshot {
        title: "Bots".into(),
        questions: vec![
            // The creator explained the question and its wrong option.
            Question {
                explanation: Some("Because it is.".into()),
                ..q(
                    QuestionKind::Single,
                    vec![
                        opt(1, "right", true),
                        AnswerOption {
                            explanation: Some("Not this one.".into()),
                            ..opt(2, "wrong", false)
                        },
                    ],
                )
            },
            q(
                QuestionKind::Multi,
                vec![opt(1, "a", true), opt(2, "b", true), opt(3, "c", false)],
            ),
        ],
    }
}

/// Seeds a host account, a login session and a game; returns (pin, sid, session id).
async fn seed_game(env: &Env) -> (String, String, Uuid) {
    let host = Uuid::new_v4();
    sqlx::query("INSERT INTO users (id, email, display_name) VALUES ($1, $2, 'Host')")
        .bind(host)
        .bind(format!("{host}@test.invalid"))
        .execute(&env.db)
        .await
        .unwrap();
    let sid = Uuid::new_v4().to_string();
    let _: () = env
        .redis
        .hset(keys::login_session(&sid), ("user_id", host.to_string()))
        .await
        .unwrap();

    let session = Uuid::new_v4();
    let quiz = quiz();
    let pin = env
        .store
        .create_game(&session.to_string(), &host.to_string(), &quiz)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO game_sessions (id, host_id, pin, quiz_snapshot) VALUES ($1, $2, $3, $4)",
    )
    .bind(session)
    .bind(host)
    .bind(&pin)
    .bind(serde_json::to_value(&quiz).unwrap())
    .execute(&env.db)
    .await
    .unwrap();
    (pin, sid, session)
}

/// A scripted client: sends requests, waits for acks, keeps pushes in order.
struct Bot {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
    next_id: u64,
    pushes: VecDeque<Value>,
}

impl Bot {
    async fn connect(addr: &str, sid: Option<&str>) -> Bot {
        // A local test server: plain ws is fine here.
        // nosemgrep: javascript.lang.security.detect-insecure-websocket.detect-insecure-websocket
        let mut req = format!("ws://{addr}/ws").into_client_request().unwrap();
        if let Some(sid) = sid {
            req.headers_mut()
                .insert("cookie", format!("theme=dark; sid={sid}").parse().unwrap());
        }
        let (ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
        Bot {
            ws,
            next_id: 1,
            pushes: VecDeque::new(),
        }
    }

    async fn read(&mut self) -> Option<Value> {
        loop {
            match tokio::time::timeout(WAIT, self.ws.next())
                .await
                .expect("timed out")
            {
                Some(Ok(Message::Text(t))) => return Some(serde_json::from_str(&t).unwrap()),
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return None,
                Some(Ok(_)) => continue,
            }
        }
    }

    /// Sends `t` with `d` and returns the ack.
    async fn req(&mut self, t: &str, d: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        let frame = json!({ "t": t, "id": id, "d": d }).to_string();
        self.ws.send(Message::Text(frame.into())).await.unwrap();
        loop {
            let v = self
                .read()
                .await
                .expect("socket closed while waiting for ack");
            if v["t"] == "ack" && v["id"] == id {
                return v;
            }
            self.pushes.push_back(v);
        }
    }

    async fn ok(&mut self, t: &str, d: Value) -> Value {
        let ack = self.req(t, d.clone()).await;
        assert_eq!(ack["ok"], true, "{t} {d} -> {ack}");
        ack["d"].clone()
    }

    async fn refused(&mut self, t: &str, d: Value) -> String {
        let ack = self.req(t, d.clone()).await;
        assert_eq!(ack["ok"], false, "{t} {d} -> {ack}");
        ack["code"].as_str().unwrap().to_string()
    }

    /// Waits for the next push named `t`, skipping others.
    async fn push(&mut self, t: &str) -> Value {
        if let Some(i) = self.pushes.iter().position(|p| p["t"] == t) {
            return self.pushes.remove(i).unwrap()["d"].clone();
        }
        loop {
            let v = self
                .read()
                .await
                .unwrap_or_else(|| panic!("closed waiting for {t}"));
            if v["t"] == t {
                return v["d"].clone();
            }
            self.pushes.push_back(v);
        }
    }

    async fn closed(&mut self) -> bool {
        loop {
            match self.read().await {
                None => return true,
                Some(v) if v["t"] == "player:kicked" => continue,
                Some(v) => self.pushes.push_back(v),
            }
        }
    }
}

async fn wait_until_shown(store: &LiveStore, starts_at: u64) {
    while store.now_ms().await.unwrap() < starts_at {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test]
async fn three_bots_play_a_full_game() {
    let env = env_or_skip!();
    let (pin, sid, session) = seed_game(&env).await;

    // Host attaches with the login cookie; others cannot act as host.
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["state"], json!({ "state": "lobby" }));
    let mut stranger = Bot::connect(&env.addr, None).await;
    assert_eq!(
        stranger.refused("host:attach", json!({ "pin": pin })).await,
        "UNAUTHENTICATED"
    );
    assert_eq!(stranger.refused("host:start", json!({})).await, "FORBIDDEN");

    // Three players join.
    let mut bots = Vec::new();
    let mut tokens = Vec::new();
    for (i, nick) in ["An", "Bình", "Chi"].iter().enumerate() {
        let mut b = Bot::connect(&env.addr, None).await;
        let joined = b
            .ok(
                "player:join",
                json!({ "pin": pin, "nickname": nick, "deviceId": format!("dev-{i}") }),
            )
            .await;
        assert_eq!(joined["snapshot"]["me"]["nickname"], *nick);
        tokens.push(joined["token"].as_str().unwrap().to_string());
        bots.push(b);
    }
    assert_eq!(
        stranger
            .refused(
                "player:join",
                json!({ "pin": pin, "nickname": "an", "deviceId": "x" })
            )
            .await,
        "NICK_TAKEN"
    );
    assert_eq!(
        stranger
            .refused(
                "player:join",
                json!({ "pin": pin, "nickname": "A", "deviceId": "x" })
            )
            .await,
        "NICK_INVALID"
    );
    // SEC-08: the word list.
    assert_eq!(
        stranger
            .refused(
                "player:join",
                json!({ "pin": pin, "nickname": "Đ.M vcl", "deviceId": "x" })
            )
            .await,
        "NICK_INVALID"
    );
    assert_eq!(
        stranger
            .refused(
                "player:join",
                json!({ "pin": "000000", "nickname": "Zed", "deviceId": "x" })
            )
            .await,
        "PIN_INVALID"
    );
    assert_eq!(
        bots[0].refused("host:start", json!({})).await,
        "FORBIDDEN",
        "players cannot host"
    );

    loop {
        let lobby = host.push("lobby:update").await;
        if lobby["count"] == 3 {
            break;
        }
    }

    // Question 0: everyone answers, so it is revealed before the deadline.
    host.ok("host:start", json!({})).await;
    let q0 = bots[0].push("question:start").await;
    assert_eq!(q0["index"], 0);
    assert!(
        q0["options"][0].get("isCorrect").is_none(),
        "no answers leak (SEC-15)"
    );
    assert!(
        !q0.to_string().contains("Not this one") && !q0.to_string().contains("Because"),
        "explanations never reach phones"
    );
    for b in bots.iter_mut().skip(1) {
        b.push("question:start").await;
    }
    assert_eq!(
        bots[0]
            .refused("answer:submit", json!({ "index": 0, "optionIds": [1] }))
            .await,
        "EARLY"
    );
    wait_until_shown(&env.store, q0["startsAt"].as_u64().unwrap()).await;

    bots[0]
        .ok("answer:submit", json!({ "index": 0, "optionIds": [1] }))
        .await;
    assert_eq!(
        bots[0]
            .refused("answer:submit", json!({ "index": 0, "optionIds": [2] }))
            .await,
        "DUPLICATE"
    );
    assert_eq!(
        bots[1]
            .refused("answer:submit", json!({ "index": 0, "optionIds": [9] }))
            .await,
        "INVALID"
    );
    bots[1]
        .ok("answer:submit", json!({ "index": 0, "optionIds": [1] }))
        .await;
    bots[2]
        .ok("answer:submit", json!({ "index": 0, "optionIds": [2] }))
        .await;

    let reveal = host.push("question:reveal").await;
    assert_eq!(reveal["correctOptionIds"], json!([1]));
    assert_eq!(
        reveal["distribution"],
        json!([{ "optionId": 1, "count": 2 }, { "optionId": 2, "count": 1 }])
    );
    // The host gets the creator's explanations to open on the big screen.
    assert_eq!(reveal["explanation"], "Because it is.");
    assert_eq!(
        reveal["optionExplanations"],
        json!([{ "optionId": 2, "text": "Not this one." }])
    );
    let r0 = bots[0].push("question:result").await;
    let r2 = bots[2].push("question:result").await;
    assert!(
        !r2.to_string().contains("Not this one"),
        "players never get explanations"
    );
    assert_eq!(
        (r0["correct"].clone(), r0["rank"].clone()),
        (json!(true), json!(1))
    );
    assert!(r0["points"].as_u64().unwrap() > 500);
    assert_eq!(
        (
            r2["correct"].clone(),
            r2["points"].clone(),
            r2["rank"].clone()
        ),
        (json!(false), json!(0), json!(3))
    );
    bots[1].push("question:result").await;

    // A host or player who reloads during the reveal gets the same screen
    // back: the reveal for the host, their own result for a player.
    let mut host2 = Bot::connect(&env.addr, Some(&sid)).await;
    let snap = host2.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["state"], json!({ "state": "reveal", "index": 0 }));
    assert_eq!(snap["question"]["index"], 0);
    assert_eq!(snap["reveal"]["correctOptionIds"], json!([1]));
    assert_eq!(snap["reveal"]["distribution"], reveal["distribution"]);
    assert_eq!(
        snap["reveal"]["optionExplanations"],
        reveal["optionExplanations"]
    );
    let mut chi_again = Bot::connect(&env.addr, None).await;
    let snap = chi_again
        .ok("player:resume", json!({ "pin": pin, "token": tokens[2] }))
        .await;
    assert_eq!(snap["result"]["correct"], json!(false));
    assert_eq!(snap["result"]["rank"], json!(3));
    assert!(
        snap["reveal"].is_null(),
        "players never get the distribution"
    );
    drop(chi_again);

    // Leaderboard; a double click is refused.
    let reveal_state = json!({ "state": "reveal", "index": 0 });
    host.ok("host:next", json!({ "expect": reveal_state }))
        .await;
    assert_eq!(
        host.refused("host:next", json!({ "expect": reveal_state }))
            .await,
        "STALE"
    );
    let board = bots[2].push("leaderboard:show").await;
    assert_eq!(board["top"][0]["nickname"], "An");
    assert_eq!(board["top"].as_array().unwrap().len(), 3);
    let snap = host2.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(
        snap["top"], board["top"],
        "a reload shows the same leaderboard"
    );
    drop(host2);

    // Question 1. Chi drops and resumes; only An answers, so the deadline
    // sweep reveals it after the 5 s limit.
    host.ok(
        "host:next",
        json!({ "expect": { "state": "leaderboard", "index": 0 } }),
    )
    .await;
    let q1 = bots[0].push("question:start").await;
    assert_eq!(q1["index"], 1);
    drop(bots.pop());
    let mut chi = Bot::connect(&env.addr, None).await;
    let snap = chi
        .ok("player:resume", json!({ "pin": pin, "token": tokens[2] }))
        .await;
    assert_eq!(snap["question"]["index"], 1);
    assert_eq!(snap["me"]["nickname"], "Chi");
    assert_eq!(snap["me"]["answered"], false);
    assert_eq!(
        chi.refused("player:resume", json!({ "pin": pin, "token": "forged" }))
            .await,
        "TOKEN_INVALID"
    );
    bots.push(chi);

    wait_until_shown(&env.store, q1["startsAt"].as_u64().unwrap()).await;
    bots[0]
        .ok("answer:submit", json!({ "index": 1, "optionIds": [2, 1] }))
        .await;
    let reveal = host.push("question:reveal").await;
    assert_eq!(reveal["index"], 1);
    let r = bots[2].push("question:result").await;
    assert_eq!(
        (r["correct"].clone(), r["points"].clone()),
        (json!(false), json!(0))
    );
    assert_eq!(
        bots[0]
            .refused("answer:submit", json!({ "index": 1, "optionIds": [1] }))
            .await,
        "WRONG_STATE"
    );

    // Leaderboard → podium → ended.
    host.ok(
        "host:next",
        json!({ "expect": { "state": "reveal", "index": 1 } }),
    )
    .await;
    host.ok(
        "host:next",
        json!({ "expect": { "state": "leaderboard", "index": 1 } }),
    )
    .await;
    let podium = bots[1].push("game:podium").await;
    assert_eq!(podium["top"][0]["nickname"], "An");
    // Results are saved as soon as the podium shows, in case the host
    // closes the tab instead of pressing Finish.
    let (status, rank): (String, Option<i32>) = sqlx::query_as(
        "SELECT s.status::text, p.final_rank FROM game_sessions s \
         JOIN session_players p ON p.session_id = s.id \
         WHERE s.id = $1 AND p.nickname = 'An'",
    )
    .bind(session)
    .fetch_one(&env.db)
    .await
    .unwrap();
    assert_eq!((status.as_str(), rank), ("ended", Some(1)));
    host.ok("host:next", json!({ "expect": { "state": "podium" } }))
        .await;
    let ended = bots[1].push("game:ended").await;
    assert_eq!(ended["reason"], "finished");

    // Everything is in PostgreSQL.
    let answers: i64 = sqlx::query_scalar("SELECT count(*) FROM answers WHERE session_id = $1")
        .bind(session)
        .fetch_one(&env.db)
        .await
        .unwrap();
    assert_eq!(answers, 4);
    let (status, db_pin, count): (String, Option<String>, i32) =
        sqlx::query_as("SELECT status::text, pin, player_count FROM game_sessions WHERE id = $1")
            .bind(session)
            .fetch_one(&env.db)
            .await
            .unwrap();
    assert_eq!((status.as_str(), db_pin, count), ("ended", None, 3));
    let ranks: Vec<(String, i32)> = sqlx::query_as(
        "SELECT nickname, final_rank FROM session_players WHERE session_id = $1 ORDER BY final_rank",
    )
    .bind(session)
    .fetch_all(&env.db)
    .await
    .unwrap();
    assert_eq!(ranks[0], ("An".to_string(), 1));
    assert_eq!(ranks.len(), 3);
}

#[tokio::test]
async fn kick_lock_and_end_early() {
    let env = env_or_skip!();
    let (pin, sid, session) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;

    let mut a = Bot::connect(&env.addr, None).await;
    let pa = a
        .ok(
            "player:join",
            json!({ "pin": pin, "nickname": "Troll", "deviceId": "dev-t" }),
        )
        .await;
    let mut b = Bot::connect(&env.addr, None).await;
    b.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Good", "deviceId": "dev-g" }),
    )
    .await;

    // Remove: the player is told and disconnected, and may come back from
    // the same phone under another name.
    host.ok("host:kick", json!({ "playerId": pa["playerId"] }))
        .await;
    assert_eq!(a.push("player:kicked").await["banned"], false);
    assert!(a.closed().await);
    let mut back = Bot::connect(&env.addr, None).await;
    let pt = back
        .ok(
            "player:join",
            json!({ "pin": pin, "nickname": "Troll2", "deviceId": "dev-t" }),
        )
        .await;

    // Ban: removed again, and now that phone stays out under any name.
    host.ok("host:ban", json!({ "playerId": pt["playerId"] }))
        .await;
    assert_eq!(back.push("player:kicked").await["banned"], true);
    assert!(back.closed().await);
    let mut again = Bot::connect(&env.addr, None).await;
    assert_eq!(
        again
            .refused(
                "player:join",
                json!({ "pin": pin, "nickname": "Troll3", "deviceId": "dev-t" })
            )
            .await,
        "BANNED"
    );

    // Lock: new players are refused with a clear code.
    host.ok("host:lock", json!({ "locked": true })).await;
    assert_eq!(
        again
            .refused(
                "player:join",
                json!({ "pin": pin, "nickname": "Late", "deviceId": "dev-l" })
            )
            .await,
        "LOCKED"
    );
    host.ok("host:lock", json!({ "locked": false })).await;

    // End during a question: the answer given so far is still saved.
    host.ok("host:start", json!({})).await;
    let q = b.push("question:start").await;
    wait_until_shown(&env.store, q["startsAt"].as_u64().unwrap()).await;
    // Only Good is still connected, so this one answer reveals the
    // question at once; the host then ends the game.
    b.ok("answer:submit", json!({ "index": 0, "optionIds": [1] }))
        .await;
    host.ok("host:end", json!({})).await;
    let ended = b.push("game:ended").await;
    assert_eq!(ended["reason"], "host_ended");
    let saved: i64 = sqlx::query_scalar("SELECT count(*) FROM answers WHERE session_id = $1")
        .bind(session)
        .fetch_one(&env.db)
        .await
        .unwrap();
    assert_eq!(saved, 1);
    for nick in ["Troll", "Troll2"] {
        let kicked: bool = sqlx::query_scalar(
            "SELECT kicked FROM session_players WHERE session_id = $1 AND nickname = $2",
        )
        .bind(session)
        .bind(nick)
        .fetch_one(&env.db)
        .await
        .unwrap();
        assert!(kicked, "{nick}");
    }
}

#[tokio::test]
async fn clock_sync_and_bad_frames() {
    let env = env_or_skip!();
    let mut bot = Bot::connect(&env.addr, None).await;
    let pong = bot.ok("time:ping", json!({ "clientSentAt": 123.5 })).await;
    assert_eq!(pong["clientSentAt"], 123.5);
    assert!(pong["serverNow"].as_u64().unwrap() > 1_700_000_000_000);

    // Invalid JSON and unknown events are dropped; the socket stays usable.
    bot.ws.send(Message::Text("not json".into())).await.unwrap();
    bot.ws
        .send(Message::Text(r#"{"t":"host:hack","id":99,"d":{}}"#.into()))
        .await
        .unwrap();
    bot.ok("time:ping", json!({ "clientSentAt": 1 })).await;

    // Frames over 4 KB close the socket (SEC-21).
    let big = json!({ "t": "time:ping", "id": 5, "d": { "pad": "x".repeat(5000) } }).to_string();
    bot.ws.send(Message::Text(big.into())).await.unwrap();
    assert!(bot.closed().await);

    // More than 10 messages a second are refused (SEC-19).
    let mut spam = Bot::connect(&env.addr, None).await;
    let mut limited = 0;
    for _ in 0..20 {
        if spam.req("time:ping", json!({ "clientSentAt": 0 })).await["code"] == "RATE_LIMITED" {
            limited += 1;
        }
    }
    assert!(limited >= 5, "only {limited} limited");
}

#[tokio::test]
async fn host_and_players_on_different_servers() {
    // Two independent game servers sharing one Redis, as in production
    // (design section 4): no stickiness, events cross via pub/sub.
    let a = env_or_skip!();
    let b = env_or_skip!();
    let (pin, sid, _) = seed_game(&a).await;

    let mut host = Bot::connect(&a.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    let mut p = Bot::connect(&b.addr, None).await;
    p.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Remote", "deviceId": "dev-r" }),
    )
    .await;
    let lobby = host.push("lobby:update").await;
    assert_eq!(lobby["players"][0]["nickname"], "Remote");

    host.ok("host:start", json!({})).await;
    let q = p.push("question:start").await;
    wait_until_shown(&b.store, q["startsAt"].as_u64().unwrap()).await;
    p.ok("answer:submit", json!({ "index": 0, "optionIds": [1] }))
        .await;
    let r = p.push("question:result").await;
    assert_eq!(r["correct"], true);
    assert_eq!(host.push("question:reveal").await["index"], 0);
    host.ok("host:end", json!({})).await;
    assert_eq!(p.push("game:ended").await["reason"], "host_ended");
}

#[tokio::test]
async fn suspending_the_host_ends_their_game() {
    let env = env_or_skip!();
    let (pin, sid, session) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    let mut p = Bot::connect(&env.addr, None).await;
    p.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Lan", "deviceId": "dev-s" }),
    )
    .await;

    // FR-AD-01: an admin suspends the host.
    sqlx::query(
        "UPDATE users SET status = 'suspended' \
         WHERE id = (SELECT host_id FROM game_sessions WHERE id = $1)",
    )
    .bind(session)
    .execute(&env.db)
    .await
    .unwrap();
    let ended = tokio::time::timeout(Duration::from_secs(20), p.push("game:ended"))
        .await
        .expect("game ended within the sweep interval");
    assert_eq!(ended["reason"], "suspended");
    let status: String = sqlx::query_scalar("SELECT status::text FROM game_sessions WHERE id = $1")
        .bind(session)
        .fetch_one(&env.db)
        .await
        .unwrap();
    assert_eq!(status, "ended");
}

/// SEC-26: a page on another site cannot open a game socket with the
/// host's cookie; the page's own origin can.
#[tokio::test]
async fn sockets_from_other_sites_are_refused() {
    let env = env_or_skip!();
    let open = |origin: String| {
        let addr = env.addr.clone();
        async move {
            let mut req = format!("ws://{addr}/ws").into_client_request().unwrap();
            req.headers_mut().insert("origin", origin.parse().unwrap());
            tokio_tungstenite::connect_async(req).await
        }
    };
    match open("https://evil.example".into()).await {
        Err(tokio_tungstenite::tungstenite::Error::Http(res)) => {
            assert_eq!(res.status(), 403)
        }
        other => panic!("expected 403, got {:?}", other.map(|_| ())),
    }
    assert!(open(format!("http://{}", env.addr)).await.is_ok());
}

#[tokio::test]
async fn avatars_and_theme() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["theme"], "cute");

    // A known avatar is kept; an unknown one, or none, gets a real one.
    let mut a = Bot::connect(&env.addr, None).await;
    let joined = a
        .ok(
            "player:join",
            json!({ "pin": pin, "nickname": "Ana", "deviceId": "dev-a", "avatar": "froggy" }),
        )
        .await;
    assert_eq!(joined["snapshot"]["me"]["avatar"], "froggy");
    let mut b = Bot::connect(&env.addr, None).await;
    let joined = b
        .ok(
            "player:join",
            json!({ "pin": pin, "nickname": "Bao", "deviceId": "dev-b", "avatar": "<script>" }),
        )
        .await;
    let given = joined["snapshot"]["me"]["avatar"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(myquiz_protocol::ws::AVATARS.contains(&given.as_str()));
    let lobby = loop {
        let l = host.push("lobby:update").await;
        if l["count"] == 2 {
            break l;
        }
    };
    assert_eq!(lobby["players"][0]["avatar"], "froggy");

    // The host picks the anime look in the lobby; everyone hears about it.
    assert_eq!(
        host.req("host:theme", json!({ "theme": "neon" })).await["code"],
        "INVALID"
    );
    host.ok("host:theme", json!({ "theme": "anime" })).await;
    assert_eq!(a.push("game:theme").await["theme"], "anime");
    assert_eq!(host.push("game:theme").await["theme"], "anime");
    // Players may not change it.
    assert_eq!(
        a.req("host:theme", json!({ "theme": "cute" })).await["code"],
        "FORBIDDEN"
    );

    // Once the game starts the look is fixed.
    host.ok("host:start", json!({})).await;
    assert_eq!(
        host.req("host:theme", json!({ "theme": "cute" })).await["code"],
        "WRONG_STATE"
    );
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["theme"], "anime");
}

#[tokio::test]
async fn host_hides_the_question_on_phones() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["phonesShowQuestion"], true);
    let mut a = Bot::connect(&env.addr, None).await;
    a.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Ana", "deviceId": "dev-a" }),
    )
    .await;

    // Players may not change it.
    assert_eq!(
        a.req("host:phones", json!({ "showQuestion": false })).await["code"],
        "FORBIDDEN"
    );
    // The host turns it off; phones hear it and a new snapshot keeps it.
    host.ok("host:phones", json!({ "showQuestion": false }))
        .await;
    assert_eq!(a.push("game:phones").await["showQuestion"], false);
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["phonesShowQuestion"], false);
    // It can change during the game too.
    host.ok("host:start", json!({})).await;
    host.ok("host:phones", json!({ "showQuestion": true }))
        .await;
    assert_eq!(a.push("game:phones").await["showQuestion"], true);
}

#[tokio::test]
async fn exam_mode_moves_on_by_itself() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["exam"], false);
    let mut a = Bot::connect(&env.addr, None).await;
    a.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Ana", "deviceId": "dev-a" }),
    )
    .await;

    // Only the host picks the mode; phones hear it and snapshots keep it.
    assert_eq!(
        a.refused("host:mode", json!({ "exam": true })).await,
        "FORBIDDEN"
    );
    host.ok("host:mode", json!({ "exam": true })).await;
    assert_eq!(a.push("game:mode").await["exam"], true);
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["exam"], true);

    host.ok("host:start", json!({})).await;
    // Once started, the mode is fixed.
    assert_eq!(
        host.refused("host:mode", json!({ "exam": false })).await,
        "WRONG_STATE"
    );

    // Question 0: the only player answers, so it is revealed at once and
    // the result carries when the game moves on.
    let q0 = a.push("question:start").await;
    host.push("question:start").await;
    wait_until_shown(&env.store, q0["startsAt"].as_u64().unwrap()).await;
    a.ok("answer:submit", json!({ "index": 0, "optionIds": [1] }))
        .await;
    let reveal = host.push("question:reveal").await;
    let at = reveal["advancesAt"].as_u64().expect("advancesAt set");
    // The game moves on by itself, so the host gets no explanations.
    assert!(reveal["explanation"].is_null());
    assert_eq!(reveal["optionExplanations"], json!([]));
    assert!(at > env.store.now_ms().await.unwrap());
    assert_eq!(a.push("question:result").await["advancesAt"], at);
    // A screen that reconnects during the pause sees the same time.
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["reveal"]["advancesAt"], at);

    // Nobody presses Next: question 1 starts after the pause, with no
    // leaderboard in between.
    let q1 = host.push("question:start").await;
    assert_eq!(q1["index"], 1);
    assert!(q1["startsAt"].as_u64().unwrap() >= at);
    assert!(
        host.pushes.iter().all(|p| p["t"] != "leaderboard:show"),
        "no leaderboard between questions in exam mode"
    );
    a.push("question:start").await;

    // Question 1 is the last. The host's Next cuts the pause short and goes
    // straight to the podium.
    wait_until_shown(&env.store, q1["startsAt"].as_u64().unwrap()).await;
    a.ok("answer:submit", json!({ "index": 1, "optionIds": [1, 2] }))
        .await;
    let reveal = host.push("question:reveal").await;
    assert!(reveal["advancesAt"].is_u64());
    host.ok(
        "host:next",
        json!({ "expect": { "state": "reveal", "index": 1 } }),
    )
    .await;
    let podium = host.push("game:podium").await;
    assert!(env.store.now_ms().await.unwrap() < reveal["advancesAt"].as_u64().unwrap());
    assert_eq!(podium["top"][0]["nickname"], "Ana");
    assert_eq!(
        env.store.meta(&pin).await.unwrap().unwrap().state,
        GameState::Podium
    );
    // The sweep does not move the podium on; the host finishes the game.
    tokio::time::sleep(Duration::from_millis(1_300)).await;
    assert_eq!(
        env.store.meta(&pin).await.unwrap().unwrap().state,
        GameState::Podium
    );
}

#[tokio::test]
async fn normal_mode_still_waits_for_the_host() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    let mut a = Bot::connect(&env.addr, None).await;
    a.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Ana", "deviceId": "dev-a" }),
    )
    .await;
    host.ok("host:start", json!({})).await;
    let q0 = a.push("question:start").await;
    wait_until_shown(&env.store, q0["startsAt"].as_u64().unwrap()).await;
    a.ok("answer:submit", json!({ "index": 0, "optionIds": [1] }))
        .await;
    let reveal = host.push("question:reveal").await;
    assert!(reveal["advancesAt"].is_null());
    // Longer than exam mode's pause: still on the reveal.
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(
        env.store.meta(&pin).await.unwrap().unwrap().state,
        GameState::Reveal { index: 0 }
    );
}

#[tokio::test]
async fn chat_popups_limits_and_host_switch() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["chat"], "open");
    let mut a = Bot::connect(&env.addr, None).await;
    a.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Ana", "deviceId": "dev-a", "avatar": "owl" }),
    )
    .await;

    // A text reaches the host, cleaned, with who sent it.
    a.ok("player:chat", json!({ "text": "  Chào   cô! " }))
        .await;
    let m = host.push("chat:message").await;
    assert_eq!(m["text"], "Chào cô!");
    assert_eq!(m["nickname"], "Ana");
    assert_eq!(m["avatar"], "owl");
    assert!(m["emoji"].is_null());

    // One text every few seconds; emoji have their own, shorter cooldown.
    assert_eq!(
        a.req("player:chat", json!({ "text": "again" })).await["code"],
        "CHAT_SLOW"
    );
    a.ok("player:chat", json!({ "emoji": "clap" })).await;
    assert_eq!(host.push("chat:message").await["emoji"], "clap");
    assert_eq!(
        a.req("player:chat", json!({ "emoji": "clap" })).await["code"],
        "CHAT_SLOW"
    );

    // Unknown emoji, both or neither, too long, and the word filter.
    for bad in [
        json!({ "emoji": "<img>" }),
        json!({ "text": "hi", "emoji": "clap" }),
        json!({}),
        json!({ "text": "x".repeat(61) }),
    ] {
        assert_eq!(a.req("player:chat", bad).await["code"], "INVALID");
    }
    assert_eq!(
        a.req("player:chat", json!({ "text": "vcl" })).await["code"],
        "CHAT_BLOCKED"
    );

    // Only players chat, and only the host switches it. (A pause first:
    // the socket's own frame limit is 10 a second.)
    tokio::time::sleep(Duration::from_millis(1000)).await;
    assert_eq!(
        host.req("player:chat", json!({ "emoji": "clap" })).await["code"],
        "FORBIDDEN"
    );
    assert_eq!(
        a.req("host:chat", json!({ "mode": "off" })).await["code"],
        "FORBIDDEN"
    );
    assert_eq!(
        host.req("host:chat", json!({ "mode": "loud" })).await["code"],
        "INVALID"
    );

    // Emoji only: texts are refused, and everyone hears the switch.
    host.ok("host:chat", json!({ "mode": "emoji" })).await;
    assert_eq!(a.push("game:chat").await["mode"], "emoji");
    tokio::time::sleep(Duration::from_millis(1100)).await;
    a.ok("player:chat", json!({ "emoji": "heart" })).await;
    tokio::time::sleep(Duration::from_millis(3000)).await;
    assert_eq!(
        a.req("player:chat", json!({ "text": "hello" })).await["code"],
        "CHAT_OFF"
    );

    // Off: nothing goes through; a reconnecting screen sees the mode.
    host.ok("host:chat", json!({ "mode": "off" })).await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    assert_eq!(
        a.req("player:chat", json!({ "emoji": "heart" })).await["code"],
        "CHAT_OFF"
    );
    let snap = host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(snap["chat"], "off");

    // While a question runs, emoji only, even with chat open.
    host.ok("host:chat", json!({ "mode": "open" })).await;
    host.ok("host:start", json!({})).await;
    a.push("question:start").await;
    assert_eq!(
        a.req("player:chat", json!({ "text": "help" })).await["code"],
        "CHAT_BUSY"
    );
    a.ok("player:chat", json!({ "emoji": "think" })).await;
}

async fn wait_offline(store: &LiveStore, pin: &str) {
    for _ in 0..100 {
        if store.connected(pin).await.unwrap() == 0 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("player still online");
}

/// A student whose phone lost its session gets their name, score and
/// answers back: by themselves on the same device, with the host's OK on
/// another one.
#[tokio::test]
async fn returning_player_rejoins_from_a_new_device() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;

    let mut p = Bot::connect(&env.addr, None).await;
    let joined = p
        .ok(
            "player:join",
            json!({ "pin": pin, "nickname": "Minh", "deviceId": "dev-old" }),
        )
        .await;
    let id = joined["playerId"].as_str().unwrap().to_string();
    host.ok("host:lock", json!({ "locked": true })).await;
    drop(p);
    wait_offline(&env.store, &pin).await;

    // Same device, storage cleared: back in at once, even though locked.
    let mut p = Bot::connect(&env.addr, None).await;
    let again = p
        .ok(
            "player:join",
            json!({ "pin": pin, "nickname": "minh", "deviceId": "dev-old" }),
        )
        .await;
    assert_eq!(again["playerId"], id.as_str());
    drop(p);
    wait_offline(&env.store, &pin).await;

    // A new device waits for the host.
    let mut p = Bot::connect(&env.addr, None).await;
    let ask = json!({ "pin": pin, "nickname": "Minh", "deviceId": "dev-new" });
    assert_eq!(p.refused("player:join", ask.clone()).await, "REJOIN_WAIT");
    let req = host.push("rejoin:request").await;
    assert_eq!(req["playerId"], id.as_str());
    assert_eq!(req["nickname"], "Minh");
    host.ok("host:rejoin", json!({ "playerId": id })).await;
    let back = p.ok("player:join", ask).await;
    assert_eq!(back["playerId"], id.as_str());
    assert_eq!(back["snapshot"]["me"]["nickname"], "Minh");
}

/// Games the host walked away from stop counting as running.
#[tokio::test]
async fn left_behind_games_are_closed() {
    let env = env_or_skip!();
    // One whose live state expired, one still live with nobody connected,
    // one still live with a player connected.
    let (gone_pin, _, gone) = seed_game(&env).await;
    let (idle_pin, _, idle) = seed_game(&env).await;
    let (busy_pin, _, busy) = seed_game(&env).await;
    let mut p = Bot::connect(&env.addr, None).await;
    p.ok(
        "player:join",
        json!({ "pin": busy_pin, "nickname": "Here", "deviceId": "dev-h" }),
    )
    .await;
    let _: i64 = env.redis.del(keys::game(&gone_pin)).await.unwrap();
    for s in [gone, idle, busy] {
        sqlx::query(
            "UPDATE game_sessions SET created_at = now() - interval '7 hours' WHERE id = $1",
        )
        .bind(s)
        .execute(&env.db)
        .await
        .unwrap();
    }

    env.service.end_stale_games(6).await.unwrap();
    let status = |id: Uuid| {
        let db = env.db.clone();
        async move {
            sqlx::query_as::<_, (String, Option<String>)>(
                "SELECT status::text, pin FROM game_sessions WHERE id = $1",
            )
            .bind(id)
            .fetch_one(&db)
            .await
            .unwrap()
        }
    };
    assert_eq!(status(gone).await, ("ended".into(), None));
    assert_eq!(status(idle).await, ("ended".into(), None));
    assert_eq!(
        env.store.meta(&idle_pin).await.unwrap().unwrap().state,
        GameState::Ended
    );
    assert_eq!(status(busy).await.0, "lobby");
    let _ = env.store.finish(&busy_pin).await;
}

#[tokio::test]
async fn mute_stops_a_players_chat_until_unmuted() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    let mut a = Bot::connect(&env.addr, None).await;
    let pa = a
        .ok(
            "player:join",
            json!({ "pin": pin, "nickname": "Loud", "deviceId": "dev-loud" }),
        )
        .await;
    let id = pa["playerId"].clone();

    // Only the host mutes; the player hears it and the lobby shows it.
    assert_eq!(
        a.req("host:mute", json!({ "playerId": id, "muted": true }))
            .await["code"],
        "FORBIDDEN"
    );
    host.ok("host:mute", json!({ "playerId": id, "muted": true }))
        .await;
    assert_eq!(a.push("player:muted").await["muted"], true);
    let lobby = host.push("lobby:update").await;
    let shown = lobby["players"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == id)
        .unwrap()
        .clone();
    assert_eq!(shown["muted"], true);
    assert_eq!(
        host.req("host:mute", json!({ "playerId": "nobody", "muted": true }))
            .await["code"],
        "NOT_FOUND"
    );

    // Muted: no text and no emoji; a reconnecting phone knows it.
    assert_eq!(
        a.req("player:chat", json!({ "text": "hi" })).await["code"],
        "MUTED"
    );
    assert_eq!(
        a.req("player:chat", json!({ "emoji": "clap" })).await["code"],
        "MUTED"
    );
    let mut phone = Bot::connect(&env.addr, None).await;
    let snap = phone
        .ok("player:resume", json!({ "pin": pin, "token": pa["token"] }))
        .await;
    assert_eq!(snap["me"]["muted"], true);

    // Unmuted: chat works again.
    host.ok("host:mute", json!({ "playerId": id, "muted": false }))
        .await;
    assert_eq!(a.push("player:muted").await["muted"], false);
    a.ok("player:chat", json!({ "emoji": "clap" })).await;
    assert_eq!(host.push("chat:message").await["emoji"], "clap");
}

/// The captain draws three theme cards, the team sees them, and only those can be picked.
#[tokio::test]
async fn battle_captain_draws_theme_cards() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    host.ok("host:battle", json!({ "on": true })).await;
    let mut bots = Vec::new();
    // join order deals the teams A, B, A: the first is A's captain, the third their teammate
    for i in 0..3 {
        let mut b = Bot::connect(&env.addr, None).await;
        b.ok(
            "player:join",
            json!({ "pin": pin, "nickname": format!("P{i}"), "deviceId": format!("tc-{i}") }),
        )
        .await;
        assert!(b.push("battle:me").await["themeCards"].is_null());
        bots.push(b);
    }
    let draw = json!({ "a": { "op": "drawthemes" } });
    let pick = |t: &str| json!({ "a": { "op": "theme", "theme": t } });
    assert_eq!(
        bots[2].refused("battle:act", draw.clone()).await,
        "Only your captain picks the theme"
    );
    assert!(bots[2].push("battle:me").await["themeCards"].is_null());
    bots[0].ok("battle:act", draw.clone()).await;
    let cards = bots[0].push("battle:me").await["themeCards"].clone();
    assert_eq!(cards.as_array().unwrap().len(), 3);
    assert_eq!(bots[2].push("battle:me").await["themeCards"], cards);
    // the other team does not see them
    assert!(bots[1].push("battle:me").await["themeCards"].is_null());
    let other = myquiz_battle::rules::themes()
        .keys()
        .find(|k| !k.is_empty() && !cards.as_array().unwrap().contains(&json!(k)))
        .unwrap();
    assert_eq!(
        bots[0].refused("battle:act", pick(other)).await,
        "Pick one of your theme cards"
    );
    let card = cards[2].as_str().unwrap();
    bots[0].ok("battle:act", pick(card)).await;
    let mate = bots[2].push("battle:me").await;
    assert_eq!(mate["theme"]["id"], card);
    assert_eq!(mate["theme"]["picked"], true);

    // Team B never drew: it gets a theme when the quiz starts.
    host.ok("host:start", json!({})).await;
    let b = loop {
        let m = bots[1].push("battle:me").await;
        if m["phase"] == "question" {
            break m;
        }
    };
    assert_eq!(b["theme"]["id"], b["themeCards"][0]);
    assert_ne!(b["theme"]["id"], "");
}

#[tokio::test]
async fn battle_mode_setup_fight_and_rewards() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    assert_eq!(host.push("battle:state").await["on"], false);
    // Battle Mode is a lobby option; bad options are refused.
    assert_eq!(
        host.refused("host:battle", json!({ "on": true, "pattern": ["chess"] }))
            .await,
        "INVALID"
    );
    host.ok(
        "host:battle",
        json!({ "on": true, "pattern": ["pvp"], "theme": "gift" }),
    )
    .await;
    let st = host.push("battle:state").await;
    assert_eq!(st["turbo"], 1);
    // Turbo mode: 1 to 5 plays per cast, kept when another option changes.
    for n in [0, 6] {
        assert_eq!(
            host.refused("host:battle", json!({ "on": true, "turbo": n }))
                .await,
            "INVALID"
        );
    }
    host.ok("host:battle", json!({ "on": true, "turbo": 2 }))
        .await;
    assert_eq!(host.push("battle:state").await["turbo"], 2);
    host.ok("host:battle", json!({ "on": true, "ffa": true }))
        .await;
    let st = host.push("battle:state").await;
    assert_eq!(st["turbo"], 2);
    assert_eq!(
        (st["on"].clone(), st["phase"].clone()),
        (json!(true), json!("lobby"))
    );

    // Four players: two per team, each picks a race in the lobby.
    let mut bots = Vec::new();
    for (i, (nick, race)) in [
        ("An", "nhan"),
        ("Bình", "linh"),
        ("Chi", "thu"),
        ("Dũng", "tien"),
    ]
    .iter()
    .enumerate()
    {
        let mut b = Bot::connect(&env.addr, None).await;
        b.ok(
            "player:join",
            json!({ "pin": pin, "nickname": nick, "deviceId": format!("bd-{i}") }),
        )
        .await;
        let me = b.push("battle:me").await;
        assert_eq!(me["me"]["name"], *nick);
        assert_eq!(me["owner"], true);
        assert_eq!(me["turbo"], 2);
        b.ok("battle:act", json!({ "a": { "op": "pick", "race": race } }))
            .await;
        assert_eq!(b.push("battle:me").await["me"]["race"], *race);
        // Setup actions wait for the setup time.
        assert_eq!(
            b.refused("battle:act", json!({ "a": { "op": "reroll" } }))
                .await,
            "Wait for the setup time"
        );
        bots.push(b);
    }
    let teams: Vec<String> = host.push("battle:state").await["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["team"].as_str().unwrap().to_string())
        .collect();
    assert!(teams.len() <= 4);

    // Question 0 ends (skipped): every phone gets gold, a shop and 20 s of setup.
    host.ok("host:start", json!({})).await;
    host.push("question:start").await;
    host.ok("host:skip", json!({ "index": 0 })).await;
    for b in bots.iter_mut() {
        let me = loop {
            let m = b.push("battle:me").await;
            if m["phase"] == "setup" {
                break m;
            }
        };
        // no timer: the teacher starts the battle
        assert_eq!(me["endsAt"].as_u64().unwrap(), 0);
        assert_eq!(me["me"]["gold"].as_i64().unwrap(), 10, "{me}");
        assert_eq!(me["me"]["shop"].as_array().unwrap().len(), 3);
        // the gift theme: one free card
        assert!(me["me"]["free"].is_u64(), "{me}");
        let free = me["me"]["free"].as_u64().unwrap();
        b.ok("battle:act", json!({ "a": { "op": "buy", "i": free } }))
            .await;
        let after = b.push("battle:me").await;
        assert_eq!(after["me"]["skills"].as_array().unwrap().len(), 1);
        assert_eq!(
            after["me"]["gold"], me["me"]["gold"],
            "the free card costs nothing"
        );
    }
    // The quiz is never held up: the host can go on during the setup.
    host.ok(
        "host:next",
        json!({ "expect": { "state": "reveal", "index": 0 } }),
    )
    .await;
    // Ready only tells the teacher; the teacher starts the battle.
    for b in bots.iter_mut() {
        b.ok("battle:act", json!({ "a": { "op": "ready", "on": true } }))
            .await;
    }
    host.ok("host:fight", json!({})).await;
    let fight = host.push("battle:fight").await;
    assert_eq!(fight["q"], 1);
    assert_eq!(fight["plans"].as_array().unwrap().len(), 1);
    let setup = &fight["plans"][0]["setup"];
    assert_eq!(
        setup["team_a"].as_array().unwrap().len() + setup["team_b"].as_array().unwrap().len(),
        4
    );
    assert_eq!(setup["turbo"], 2);
    let winner = fight["results"][0]["winner"].as_str().unwrap().to_string();
    // The host can replay it: the same input gives the same fight.
    let again: Value =
        serde_json::from_str(&myquiz_battle::api::battle_json(&setup.to_string())).unwrap();
    assert_eq!(again["winner"], winner.as_str());
    for b in bots.iter_mut() {
        let r = b.push("battle:result").await;
        assert_eq!(r["outcome"]["mode"], "pvp");
    }
    // After the fight heroes can be changed again (Ready is cleared), and Next goes on.
    for b in bots.iter_mut() {
        let me = loop {
            let m = b.push("battle:me").await;
            if m["phase"] == "result" {
                break m;
            }
        };
        assert_eq!(me["me"]["ready"], false);
        b.ok(
            "battle:act",
            json!({ "a": { "op": "pos", "row": 0, "col": 0 } }),
        )
        .await;
    }
    host.ok(
        "host:next",
        json!({ "expect": { "state": "leaderboard", "index": 0 } }),
    )
    .await;
}

#[tokio::test]
async fn battle_waits_for_the_teacher() {
    let env = env_or_skip!();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    host.ok("host:battle", json!({ "on": true, "pattern": ["pve"] }))
        .await;
    let mut p = Bot::connect(&env.addr, None).await;
    p.ok(
        "player:join",
        json!({ "pin": pin, "nickname": "Solo", "deviceId": "bd-solo" }),
    )
    .await;
    p.ok(
        "battle:act",
        json!({ "a": { "op": "pick", "race": "thu" } }),
    )
    .await;
    host.ok("host:start", json!({})).await;
    host.push("question:start").await;
    host.ok("host:skip", json!({ "index": 0 })).await;
    // Ready alone starts nothing, and no timer runs out.
    p.ok("battle:act", json!({ "a": { "op": "ready", "on": true } }))
        .await;
    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    let (_, s) = env.store.battle(&pin).await.unwrap();
    let doc: Value = serde_json::from_str(&s.unwrap()).unwrap();
    assert_eq!(doc["battle"]["phase"], "setup");
    // The teacher presses Battle start.
    host.ok("host:fight", json!({})).await;
    let fight = host.push("battle:fight").await;
    assert_eq!(fight["round"], "pve");
    assert_eq!(fight["plans"][0]["label"], "pveA");
    assert_eq!(
        host.refused("host:fight", json!({})).await,
        "STALE",
        "the fight already ran"
    );
}

/// A game deals the skills published before Battle Mode was turned on, and keeps them.
#[tokio::test]
async fn battle_uses_the_published_skills() {
    let env = env_or_skip!();
    let db = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let publish = |id: &'static str| {
        let skill = json!([{ "id": id, "name": "Thử", "type": "attack", "power": 150, "mp": 10, "cd": 2,
            "tiers": [[{ "d": "fly", "p": "P363" }], [], [], []], "effect": "test" }]);
        sqlx::query_scalar::<_, i32>("INSERT INTO skill_packs (skills) VALUES ($1) RETURNING rev")
            .bind(skill.to_string())
            .fetch_one(&db)
    };
    publish("K921").await.unwrap();
    let (pin, sid, _) = seed_game(&env).await;
    let mut host = Bot::connect(&env.addr, Some(&sid)).await;
    host.ok("host:attach", json!({ "pin": pin })).await;
    host.push("battle:state").await;
    host.ok("host:battle", json!({ "on": true })).await;
    let rev = host.push("battle:state").await["pack"].as_i64().unwrap();
    assert!(rev > 0);
    let before = host.ok("battle:catalog", json!({})).await;
    publish("K922").await.unwrap();
    host.ok("host:battle", json!({ "on": true, "turbo": 2 }))
        .await;
    assert_eq!(host.push("battle:state").await["pack"], rev);
    assert_eq!(host.ok("battle:catalog", json!({})).await, before);
    // another test may publish at the same time, so look at the pack itself
    let skills: String = sqlx::query_scalar("SELECT skills FROM skill_packs WHERE rev = $1")
        .bind(rev as i32)
        .fetch_one(&db)
        .await
        .unwrap();
    for k in serde_json::from_str::<Vec<Value>>(&skills).unwrap() {
        assert!(before.to_string().contains(k["id"].as_str().unwrap()));
    }
}
