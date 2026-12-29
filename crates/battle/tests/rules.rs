//! Whole games played with the server rules end in exactly the state the arena pilot's game.js reaches
//! (shop, gold, levels, skills, pool, fights, rewards). The expected end states were made by the pilot.
use myquiz_battle::rules::{shop_weight, themes, Action, AnswerResult, Battle, Phase, Settings};
use serde_json::{json, Value};

fn play(sc: &Value) -> Vec<Value> {
    let st = Settings {
        rounds: sc["rounds"].as_u64().unwrap_or(10) as u32,
        pattern: serde_json::from_value(sc["pattern"].clone()).unwrap(),
        // the pilot had no comeback help
        catch_up: false,
        boss_hp: 1.0,
        // the pilot used each skill's own cooldown
        cd_min: 0.0,
        skills_max: 3,
        skill_power: false,
        economy: false,
        fair_rounds: false,
        named_foes: false,
        rare_strong: false,
        ..Default::default()
    };
    let mut b = Battle::new(sc["code"].as_str().unwrap(), st);
    b.theme = sc["theme"].as_str().unwrap_or("").into();
    for p in sc["players"].as_array().unwrap() {
        let id = p["id"].as_str().unwrap();
        b.join(id, p["name"].as_str().unwrap());
        b.apply(
            id,
            &Action::Pick {
                race: p["race"].as_str().unwrap().into(),
                look: None,
                role: None,
                hero_name: None,
            },
        )
        .unwrap();
        let i = b.players.iter().position(|q| q.id == id).unwrap();
        b.players[i].el = p["el"].as_str().unwrap().into();
        b.players[i].target = p["target"].as_str().map(|t| t.into());
        b.players[i].owner = p["owner"].as_bool().unwrap_or(false);
    }
    let mut out = vec![];
    for step in sc["steps"].as_array().unwrap() {
        let mut extra = json!(null);
        if let Some(a) = step.get("answers") {
            b.next_question();
            let r: Vec<AnswerResult> = serde_json::from_value(a.clone()).unwrap();
            b.give_rewards(&r);
        } else if let Some(a) = step.get("act") {
            let mut av = a["a"].clone();
            let me = b.player(a["id"].as_str().unwrap()).unwrap();
            let sv = match av["skill"].as_str() {
                Some("$s") => me.skills.last().map(|k| k.id.clone()),
                Some("$b") => me.bench.first().map(|k| k.id.clone()),
                Some(x) => Some(x.to_string()),
                None => None,
            };
            if let Some(v) = sv {
                av["skill"] = json!(v);
            } else if av["skill"].is_string() {
                av["skill"] = json!("none");
            }
            let act: Action = serde_json::from_value(av).unwrap();
            // The pilot let any hero leader pick the champion; the server leaves it to the captain.
            if let Action::Choose { .. } = act {
                let _ = b.set_captain(a["id"].as_str().unwrap(), true);
            }
            // The pilot kept one hero per square; the server lets teammates share one. Moves onto a
            // teammate's square were refused by the pilot, so they are skipped here to keep the replay the same.
            if let Action::Pos { row, col } = act {
                let me = b.player(a["id"].as_str().unwrap()).unwrap();
                let shared = b.players.iter().any(|q| {
                    q.id != me.id
                        && q.team == me.team
                        && (b.is_owner(q) || b.phase == Phase::Lobby)
                        && q.pos.row as i64 == row
                        && q.pos.col as i64 == col
                });
                if shared {
                    out.push(
                        out.last()
                            .cloned()
                            .map(|mut v: Value| {
                                v["extra"] = json!("err");
                                v
                            })
                            .unwrap_or(json!(null)),
                    );
                    continue;
                }
            }
            extra = json!(b
                .apply(a["id"].as_str().unwrap(), &act)
                .err()
                .map(|_| "err"));
        } else if step == "setup" {
            b.start_setup();
        } else if step == "fight" {
            let plans = b.fight_plans();
            let res = Battle::run_fights(&plans);
            let o = b.settle(&res);
            extra = json!({ "plans": plans.iter().map(|p| &p.setup).collect::<Vec<_>>(), "outcome": o,
                "res": res.iter().map(|r| json!([r["winner"], r["secs"], r["events"].as_array().map(|e| e.len())])).collect::<Vec<_>>() });
        }
        let ps: Vec<Value> = b.players.iter().map(|p| json!({ "id": p.id, "gold": p.gold, "level": p.level, "income": p.income, "bonus": p.bonus,
            "shop": p.shop, "free": p.free, "skills": p.skills.iter().map(|k| json!([k.id, k.lv, k.val, k.taken])).collect::<Vec<_>>(),
            "bench": p.bench.iter().map(|k| json!([k.id, k.lv])).collect::<Vec<_>>(), "points": p.points, "pos": p.pos, "slots": p.slots })).collect();
        let pool: Option<Vec<u32>> = b.pool.as_ref().map(|p| p.iter().map(|x| x.1).collect());
        out.push(json!({ "players": ps, "pool": pool, "chosen": b.chosen, "extra": extra }));
    }
    out
}

#[test]
fn games_match_the_pilot() {
    let games: Vec<Value> =
        serde_json::from_str(include_str!("fixtures/pilot_games.json")).unwrap();
    let end: Value = serde_json::from_str(include_str!("fixtures/pilot_games_end.json")).unwrap();
    // After a deliberate rules or skill-data change, re-record with UPDATE_PILOT=1 and review the diff.
    if std::env::var("UPDATE_PILOT").is_ok() {
        let mut all = serde_json::Map::new();
        for g in &games {
            all.insert(g["name"].as_str().unwrap().into(), play(g).pop().unwrap());
        }
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/pilot_games_end.json"
        );
        std::fs::write(path, serde_json::to_string(&Value::Object(all)).unwrap()).unwrap();
        return;
    }
    for g in &games {
        let got = play(g).pop().unwrap();
        assert_eq!(got, end[g["name"].as_str().unwrap()], "game {}", g["name"]);
    }
}

#[test]
fn teammates_can_share_a_square() {
    let mut b = Battle::new("1", Settings::default());
    for (id, race) in [("a", "nhan"), ("b", "long"), ("c", "thu"), ("d", "linh")] {
        b.join(id, id);
        b.apply(
            id,
            &Action::Pick {
                race: race.into(),
                look: None,
                role: None,
                hero_name: None,
            },
        )
        .unwrap();
    }
    b.fill_owners();
    b.next_question();
    b.start_setup();
    let mates: Vec<String> = b
        .players
        .iter()
        .filter(|p| p.team == "A")
        .map(|p| p.id.clone())
        .collect();
    for id in &mates {
        b.apply(id, &Action::Pos { row: 0, col: 2 }).unwrap();
    }
    assert!(b
        .players
        .iter()
        .filter(|p| p.team == "A")
        .all(|p| p.pos.row == 0 && p.pos.col == 2));
    // the picked square survives the next setup, and the fight runs with the heroes stacked
    b.start_setup();
    assert!(b
        .players
        .iter()
        .filter(|p| p.team == "A")
        .all(|p| p.pos.row == 0 && p.pos.col == 2));
    let res = Battle::run_fights(&b.fight_plans());
    assert!(!res.is_empty() && res.iter().all(|r| r["secs"].as_f64().unwrap() > 0.0));
}

#[test]
fn the_host_picks_hero_leaders() {
    let mut b = Battle::new("2", Settings::default());
    for i in 0..8 {
        let id = format!("p{i}");
        b.join(&id, &id);
        b.fill_owners();
    }
    // small teams: everyone leads until the host picks
    assert!(b.players.iter().all(|p| b.is_owner(p)));
    let a = b.players.iter().find(|p| p.team == "A").unwrap().id.clone();
    // the first pick starts from today's leaders: taking one away leaves the others
    b.set_owner(&a, false).unwrap();
    assert!(b.manual_owners);
    assert!(!b.is_owner(b.player(&a).unwrap()));
    assert_eq!(b.players.iter().filter(|p| b.is_owner(p)).count(), 7);
    b.set_owner(&a, true).unwrap();
    assert!(b.is_owner(b.player(&a).unwrap()));
    // a late joiner just plays the quiz
    b.join("late", "late");
    b.fill_owners();
    assert!(!b.is_owner(b.player("late").unwrap()));
    // at most 5 per team
    let mates: Vec<String> = b
        .players
        .iter()
        .filter(|p| p.team == "A")
        .map(|p| p.id.clone())
        .collect();
    for id in &mates {
        let _ = b.set_owner(id, true);
    }
    assert!(
        b.players
            .iter()
            .filter(|p| p.team == "A" && b.is_owner(p))
            .count()
            <= 5
    );
    // moving keeps the count right, and automatic brings everyone back
    let bb = b.players.iter().find(|p| p.team == "B").unwrap().id.clone();
    b.set_team(&bb, "A").unwrap();
    assert_eq!(b.player(&bb).unwrap().team, "A");
    b.auto_owners();
    assert!(!b.manual_owners);
    assert!(
        b.players
            .iter()
            .filter(|p| p.team == "A" && b.is_owner(p))
            .count()
            <= 5
    );
}

/// Stats on the phone and in the fight come from the points the player spent; the rest stay unspent.
#[test]
fn only_spent_points_count() {
    let mut b = Battle::new("7", Settings::default());
    for id in ["x", "y"] {
        b.join(id, id);
        b.apply(
            id,
            &Action::Pick {
                race: "ma".into(),
                look: None,
                role: None,
                hero_name: None,
            },
        )
        .unwrap();
    }
    let i = b.players.iter().position(|p| p.id == "x").unwrap();
    b.players[i].level = 10;
    let points = |b: &Battle| b.hero_spec(b.player("x").unwrap())["points"].clone();
    let stats = |b: &Battle| b.hero_stats(b.player("x").unwrap());
    let spend = |b: &mut Battle, attr: &str| {
        b.apply(
            "x",
            &Action::Point {
                attr: attr.into(),
                d: 1,
            },
        )
        .unwrap()
    };

    b.next_question();
    b.start_setup();
    assert_eq!(points(&b), json!({ "str": 0, "int": 0, "agi": 0 }));
    let before = stats(&b);
    spend(&mut b, "int");
    assert_eq!(points(&b), json!({ "str": 0, "int": 1, "agi": 0 }));
    let after_int = stats(&b);
    assert_eq!(after_int["crit"], before["crit"], "int leaves crit alone");
    assert!(after_int["matk"].as_f64() > before["matk"].as_f64());
    assert!(after_int["mp"].as_f64() > before["mp"].as_f64());
    spend(&mut b, "agi");
    assert!(stats(&b)["crit"].as_f64() > before["crit"].as_f64());

    let plans = b.fight_plans();
    let hero = plans
        .iter()
        .flat_map(|p| ["team_a", "team_b"].map(|t| p.setup[t].clone()))
        .flat_map(|t| t.as_array().cloned().unwrap_or_default())
        .find(|h| h["tag"] == "x")
        .unwrap();
    assert_eq!(hero["points"], json!({ "str": 0, "int": 1, "agi": 1 }));
    assert_eq!(b.player("x").unwrap().free_points(), 8);
}

#[test]
fn players_pick_their_team_in_the_lobby() {
    let mut b = Battle::new("3", Settings::default());
    b.join("x", "x");
    b.join("y", "y");
    let other = if b.player("x").unwrap().team == "A" {
        "B"
    } else {
        "A"
    };
    b.apply("x", &Action::Team { team: other.into() }).unwrap();
    assert_eq!(b.player("x").unwrap().team, other);
    assert!(b.apply("x", &Action::Team { team: "Z".into() }).is_err());
    b.next_question();
    assert!(
        b.apply("x", &Action::Team { team: "A".into() }).is_err(),
        "only in the lobby"
    );
}

/// 3–4 teams: the host sets the count in the lobby; pvp is one free-for-all fight, the last team standing
/// wins; monster hunts are one fight per team; the boss fights everyone at once.
#[test]
fn four_teams_free_for_all() {
    use myquiz_battle::rules::RoundKind;
    let st = Settings {
        pattern: vec![RoundKind::Pvp, RoundKind::Pve, RoundKind::Boss],
        ..Default::default()
    };
    let mut b = Battle::new("4", st);
    for i in 0..8 {
        b.join(&format!("p{i}"), &format!("P{i}"));
    }
    assert!(b.set_teams(5).is_err());
    b.set_teams(4).unwrap();
    for (i, t) in ["A", "B", "C", "D", "A", "B", "C", "D"].iter().enumerate() {
        b.apply(
            &format!("p{i}"),
            &Action::Team {
                team: t.to_string(),
            },
        )
        .unwrap();
    }
    for t in ["A", "B", "C", "D"] {
        assert_eq!(b.players.iter().filter(|p| p.team == t).count(), 2);
    }
    for i in 0..8 {
        b.apply(
            &format!("p{i}"),
            &Action::Pick {
                race: ["nhan", "thu", "linh", "ma"][i % 4].into(),
                look: None,
                role: None,
                hero_name: None,
            },
        )
        .unwrap_or_else(|e| panic!("{e}"));
    }
    let answers: Vec<AnswerResult> = (0..8)
        .map(|i| AnswerResult {
            id: format!("p{i}"),
            correct: true,
            fast: false,
        })
        .collect();
    let mut winners = vec![];
    for kind in ["pvp", "pve", "boss"] {
        b.next_question();
        b.give_rewards(&answers);
        b.start_setup();
        let plans = b.fight_plans();
        match kind {
            "pvp" => {
                assert_eq!(plans.len(), 1);
                assert_eq!(plans[0].setup["team_d"].as_array().unwrap().len(), 2);
            }
            "pve" => assert_eq!(plans.len(), 4),
            _ => assert_eq!(plans[0].setup["team_a"].as_array().unwrap().len(), 8),
        }
        let res = Battle::run_fights(&plans);
        if kind == "pvp" {
            let w = res[0]["winner"].as_str().unwrap().to_string();
            assert!(["A", "B", "C", "D", "draw"].contains(&w.as_str()), "{w}");
            assert_eq!(res[0]["hp_pct"].as_object().unwrap().len(), 4);
            let teams: std::collections::BTreeSet<&str> = res[0]["units"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|u| !u["summon"].as_bool().unwrap_or(false))
                .map(|u| u["team"].as_str().unwrap())
                .collect();
            assert_eq!(teams.len(), 4, "every team fights for itself");
            winners.push(w);
        }
        let out = b.settle(&res);
        assert_eq!(out.won.len(), 4);
    }
    // teams go away: their players move to the teams left (lobby only)
    assert!(b.set_teams(2).is_err(), "not during the game");
    let mut b = Battle::new("5", Settings::default());
    for i in 0..6 {
        b.join(&format!("p{i}"), "x");
    }
    b.set_teams(3).unwrap();
    b.apply("p0", &Action::Team { team: "C".into() }).unwrap();
    b.apply("p1", &Action::Team { team: "C".into() }).unwrap();
    b.set_teams(2).unwrap();
    assert!(b.players.iter().all(|p| p.team == "A" || p.team == "B"));
    // more teams: players who never picked a team are dealt out again, the ones who picked stay
    b.apply("p2", &Action::Team { team: "A".into() }).unwrap();
    b.set_teams(4).unwrap();
    for t in ["A", "B", "C", "D"] {
        assert!(
            b.players.iter().any(|p| p.team == t),
            "team {t} has players"
        );
    }
    assert_eq!(b.player("p2").unwrap().team, "A");
    assert!(b.apply("p0", &Action::Team { team: "E".into() }).is_err());
}

/// Each team has a captain (the host's pick, else the first hero leader): only the captain sets the team
/// target (every hero of the team follows it) and picks the theme's champion.
#[test]
fn the_captain_sets_team_choices() {
    let mut b = Battle::new("6", Settings::default());
    for i in 0..4 {
        b.join(&format!("p{i}"), "x");
    }
    let a: Vec<String> = b
        .players
        .iter()
        .filter(|p| p.team == "A")
        .map(|p| p.id.clone())
        .collect();
    assert_eq!(
        b.captain_of("A").unwrap().id,
        a[0],
        "first leader by default"
    );
    assert!(b
        .apply(
            &a[1],
            &Action::TeamTarget {
                target: "far".into()
            }
        )
        .is_err());
    b.apply(
        &a[0],
        &Action::TeamTarget {
            target: "far".into(),
        },
    )
    .unwrap();
    assert!(b
        .players
        .iter()
        .filter(|p| p.team == "A")
        .all(|p| p.target.as_deref() == Some("far")));
    assert!(b
        .players
        .iter()
        .filter(|p| p.team == "B")
        .all(|p| p.target.as_deref() != Some("far")));
    b.set_captain(&a[1], true).unwrap();
    assert_eq!(b.captain_of("A").unwrap().id, a[1]);
    b.next_question();
    b.start_setup();
    assert!(b
        .apply(&a[0], &Action::Choose { who: a[1].clone() })
        .is_err());
    b.apply(&a[1], &Action::Choose { who: a[0].clone() })
        .unwrap();
}

/// Each captain draws three theme cards and can pick only among them.
#[test]
fn captains_draw_three_theme_cards() {
    let act = |t: &str| Action::Theme { theme: t.into() };
    let mut seen = std::collections::BTreeMap::<String, u32>::new();
    let games = 3000;
    for g in 0..games {
        let mut b = Battle::new(&format!("{}", 100_000 + g * 37), Settings::default());
        for i in 0..4 {
            b.join(&format!("p{i}"), "x");
        }
        let cap = b.captain_of("A").unwrap().id.clone();
        let mate = b
            .players
            .iter()
            .find(|p| p.team == "A" && p.id != cap)
            .unwrap()
            .id
            .clone();
        assert!(b.apply(&cap, &act("gift")).is_err(), "draw first");
        assert!(b.apply(&mate, &Action::DrawThemes).is_err(), "captain only");
        b.apply(&cap, &Action::DrawThemes).unwrap();
        let cards = b.theme_cards["A"].clone();
        assert_eq!(cards.len(), 3);
        assert!(cards[0] != cards[1] && cards[1] != cards[2] && cards[0] != cards[2]);
        // no second draw, not even for a new captain
        b.apply(&cap, &Action::DrawThemes).unwrap();
        b.set_captain(&mate, true).unwrap();
        b.apply(&mate, &Action::DrawThemes).unwrap();
        assert_eq!(b.theme_cards["A"], cards);
        for t in themes().keys() {
            assert_eq!(b.apply(&mate, &act(t)).is_ok(), cards.contains(t), "{t}");
        }
        b.apply(&mate, &act(&cards[1])).unwrap();
        // team B never picks: it starts with the first of its own cards
        b.leave_lobby();
        assert_eq!(b.theme_of("A"), cards[1]);
        assert_eq!(b.theme_of("B"), b.theme_cards["B"][0]);
        assert!(b.apply(&mate, &act(&cards[0])).is_err(), "fixed now");
        for c in cards.iter().chain(&b.theme_cards["B"]) {
            *seen.entry(c.clone()).or_default() += 1;
        }
    }
    assert!(!seen.contains_key(""), "normal rules are not a card");
    let even = (games * 6) as f64 / (themes().len() - 1) as f64;
    for t in themes().keys().filter(|t| !t.is_empty()) {
        let n = seen.get(t).copied().unwrap_or(0) as f64;
        assert!((n / even - 1.0).abs() < 0.15, "{t}: {n} of {even}");
    }
}

/// A theme the host set for the whole game stays for teams that picked no card.
#[test]
fn the_host_theme_stands_without_a_pick() {
    let mut b = Battle::new("7", Settings::default());
    b.join("p0", "x");
    b.theme = "gift".into();
    b.leave_lobby();
    assert_eq!(b.theme_of("A"), "gift");
}

/// Each team's captain picks that team's theme; the other team keeps its own, and a theme's shop rule
/// (the gift theme's free card) reaches only the team that picked it.
#[test]
fn each_captain_picks_their_team_theme() {
    let mut b = Battle::new("7", Settings::default());
    for i in 0..4 {
        b.join(&format!("p{i}"), "x");
    }
    let cap = |b: &Battle, t: &str| b.captain_of(t).unwrap().id.clone();
    let (ca, cb) = (cap(&b, "A"), cap(&b, "B"));
    let other_a = b
        .players
        .iter()
        .find(|p| p.team == "A" && p.id != ca)
        .unwrap()
        .id
        .clone();
    let theme = |t: &str| Action::Theme { theme: t.into() };
    assert!(
        b.apply(&other_a, &theme("gift")).is_err(),
        "only the captain"
    );
    assert!(b.apply(&ca, &theme("nope")).is_err(), "unknown theme");
    b.theme_cards.insert(
        "A".into(),
        vec!["gift".into(), "heal".into(), "crit".into()],
    );
    b.theme_cards.insert(
        "B".into(),
        vec!["gift".into(), "heal".into(), "crit".into()],
    );
    b.apply(&ca, &theme("gift")).unwrap();
    b.apply(&cb, &theme("heal")).unwrap();
    assert_eq!(b.theme_of("A"), "gift");
    assert_eq!(b.theme_of("B"), "heal");
    assert_eq!(b.theme_info("A")["id"], "gift");
    b.next_question();
    assert!(
        b.apply(&ca, &theme("heal")).is_err(),
        "fixed once the quiz starts"
    );
    b.start_setup();
    assert!(
        b.apply(&ca, &theme("heal")).is_err(),
        "not in the setup either"
    );
    for p in &b.players {
        if b.is_owner(p) {
            assert_eq!(
                p.free.is_some(),
                p.team == "A",
                "free card only for the gift team"
            );
        }
    }
}

/// Each round: 10 gold, whatever happened; more for a right answer (the leader's own and the team's) and for a won
/// fight; the phone gets the three parts.
#[test]
fn round_gold_is_ten_plus_bonuses() {
    let mut b = Battle::new("7", Settings::default());
    for i in 0..4 {
        b.join(&format!("p{i}"), "x");
    }
    let ids = |b: &Battle, t: &str| -> Vec<String> {
        let of = b.players.iter().filter(|p| p.team == t);
        of.map(|p| p.id.clone()).collect()
    };
    let (a, c) = (ids(&b, "A"), ids(&b, "B"));
    let right = |id: &str, fast: bool| AnswerResult {
        id: id.into(),
        correct: true,
        fast,
    };
    let gold = |b: &Battle, id: &str| b.player(id).unwrap().gold;

    // A: both right, one of them fast. B: nobody answers.
    b.next_question();
    b.give_rewards(&[right(&a[0], true), right(&a[1], false)]);
    b.start_setup();
    assert_eq!(gold(&b, &a[0]), 10 + 4 + 2);
    assert_eq!(gold(&b, &a[1]), 10 + 3 + 2);
    assert_eq!(gold(&b, &c[0]), 10, "wrong: the round's gold only");

    // A wins the fight; then one of B is right: they get their own bonus in full and half the team's.
    b.settle(&[json!({ "mode": "pvp", "winner": "A", "reason": "ko", "units": [], "secs": 9 })]);
    b.next_question();
    b.give_rewards(&[right(&c[0], false)]);
    b.start_setup();
    assert_eq!(gold(&b, &a[0]), 10 + 4, "won, then wrong");
    assert_eq!(gold(&b, &c[0]), 10 + 3 + 1, "lost, then right");
    assert_eq!(gold(&b, &c[1]), 10 + 1, "lost and wrong, a teammate right");
    let got = &b.player(&a[0]).unwrap().got;
    assert_eq!((got.base, got.gold, got.fight_gold), (10, 0, 4));
}

/// The growth theme levels up one skill of the team's chosen hero each round, and of nobody else.
#[test]
fn growth_reaches_only_the_chosen_hero() {
    let mut b = Battle::new("7", Settings::default());
    b.theme = "growth".into();
    for (i, race) in ["nhan", "long", "thu", "linh"].iter().enumerate() {
        let id = format!("p{i}");
        b.join(&id, "x");
        b.apply(
            &id,
            &Action::Pick {
                race: (*race).into(),
                look: None,
                role: None,
                hero_name: None,
            },
        )
        .unwrap();
    }
    assert_eq!(b.theme_info("A")["chosen"], true, "the captain can choose");
    b.next_question();
    b.start_setup();
    let ids: Vec<String> = b.players.iter().map(|p| p.id.clone()).collect();
    for id in &ids {
        b.apply(id, &Action::Buy { i: 0 }).unwrap();
    }
    let levels = |b: &Battle| -> Vec<u32> {
        b.players
            .iter()
            .map(|p| p.skills.iter().chain(&p.bench).map(|k| k.lv).sum())
            .collect()
    };
    // each member of team A in turn is the chosen hero; team B keeps its default one
    for who in b.owner_ids(Some("A")) {
        let captain = b.captain_of("A").unwrap().id.clone();
        b.apply(&captain, &Action::Choose { who: who.clone() })
            .unwrap();
        let before = levels(&b);
        b.next_question();
        b.start_setup();
        let after = levels(&b);
        for (i, p) in b.players.iter().enumerate() {
            let chosen = b.chosen_of(&p.team).unwrap().id == p.id;
            assert_eq!(after[i] - before[i], chosen as u32, "{}", p.id);
            assert_eq!(p.grew.is_some(), chosen, "{}", p.id);
        }
        assert_eq!(b.chosen_of("A").unwrap().id, who);
    }
}

#[test]
fn strong_skills_are_dealt_less_often_and_all_cost_the_same() {
    let cat: Value = serde_json::from_str(&myquiz_battle::api::catalog_json()).unwrap();
    let table: Value = serde_json::from_str(include_str!("../data/win_rates.json")).unwrap();
    let skills = cat["skills"].as_array().unwrap();
    for k in skills {
        assert_eq!(k["price"], json!(3));
        // a new built-in skill needs its win rate: run examples/win_rates.rs
        assert!(table[k["id"].as_str().unwrap()].is_number(), "{}", k["id"]);
    }
    // 1,500 first shops of 3 cards
    let mut seen = std::collections::BTreeMap::new();
    for g in 0..1500 {
        let mut b = Battle::new(&format!("{g}"), Settings::default());
        b.join("p", "An");
        b.fill_owners();
        b.leave_lobby();
        b.next_question();
        b.start_setup();
        for id in &b.players[0].shop {
            *seen.entry(id.clone()).or_insert(0.0) += 1.0;
        }
    }
    let weight = |k: &Value| shop_weight(k["win"].as_f64().unwrap());
    let all: f64 = skills.iter().map(weight).sum();
    for k in skills {
        let want = 4500.0 * weight(k) / all;
        let got = seen.get(k["id"].as_str().unwrap()).copied().unwrap_or(0.0);
        assert!(
            (got - want).abs() < 5.0 * want.sqrt(),
            "{}: dealt {got} times, expected {want:.0}",
            k["id"]
        );
    }
}

#[test]
fn foes_are_complete() {
    use myquiz_battle::rules::{foes, ELEMENTS};
    let f = foes();
    assert!(f.bosses.len() == 19 && f.leaders.len() > 30 && f.packs.len() > 10);
    assert!(f.packs.iter().all(|p| p.mobs.len() >= 3));
    for x in f
        .bosses
        .iter()
        .chain(&f.leaders)
        .chain(f.packs.iter().flat_map(|p| &p.mobs))
    {
        assert!(ELEMENTS.contains(&x.el.as_str()), "{}: {}", x.look, x.el);
        assert!((0.5..=2.0).contains(&x.size), "{}: {}", x.look, x.size);
        assert!(!x.name.is_empty());
        assert!((0.8..=1.25).contains(&x.hp) && (0.8..=1.25).contains(&x.atk));
    }
}

#[test]
fn boss_and_mobs_have_their_own_name_look_and_element() {
    use myquiz_battle::rules::{foes, RoundKind, ELEMENTS, RANGED_BASICS};
    let plans = |kind: RoundKind, code: &str| {
        let mut b = Battle::new(
            code,
            Settings {
                pattern: vec![kind],
                ..Settings::default()
            },
        );
        for i in 0..14 {
            let id = format!("p{i}");
            b.join(&id, &id);
            b.apply(
                &id,
                &Action::Pick {
                    race: "nhan".into(),
                    look: None,
                    role: None,
                    hero_name: None,
                },
            )
            .unwrap();
        }
        b.fill_owners();
        b.next_question();
        b.start_setup();
        b.fight_plans()
    };
    let catalog: Value = serde_json::from_str(&myquiz_battle::api::catalog_json()).unwrap();
    let is_of = |id: &str, el: &str| {
        let k = catalog["skills"]
            .as_array()
            .unwrap()
            .iter()
            .find(|k| k["id"] == id)
            .unwrap();
        k["dtype"] == el || k["elements"].as_array().unwrap().contains(&json!(el))
    };
    for code in ["1", "22", "abc", "4711"] {
        let boss = &plans(RoundKind::Boss, code)[0].setup["team_b"][0];
        let foe = foes()
            .bosses
            .iter()
            .find(|f| boss["look"] == f.look.as_str())
            .unwrap();
        assert_eq!(boss["name"], foe.name.as_str());
        assert_eq!(boss["el"], foe.el.as_str());
        let e = ELEMENTS.iter().position(|e| *e == foe.el).unwrap();
        assert_eq!(boss["basic"], RANGED_BASICS[e]);
        let sk: Vec<&str> = boss["skills"]
            .as_array()
            .unwrap()
            .iter()
            .map(|k| k["id"].as_str().unwrap())
            .collect();
        assert_eq!(sk.len(), 3);
        assert!(sk[0] != sk[1] && sk[1] != sk[2] && sk[0] != sk[2]);
        assert!(is_of(sk[0], &foe.el), "{} casts {}", foe.name, sk[0]);

        for p in plans(RoundKind::Pve, code) {
            let mobs = p.setup["team_b"].as_array().unwrap();
            let names: std::collections::BTreeSet<&str> =
                mobs.iter().map(|m| m["name"].as_str().unwrap()).collect();
            assert_eq!(names.len(), mobs.len(), "names tell the mobs apart");
            assert!(foes()
                .leaders
                .iter()
                .any(|f| mobs[0]["look"] == f.look.as_str()));
            assert!(mobs[0]["hp_x"].as_f64() > mobs[1]["hp_x"].as_f64());
            let hp: f64 = mobs.iter().map(|m| m["hp_x"].as_f64().unwrap()).sum();
            assert!(
                (hp - 0.8 * mobs.len() as f64).abs() < 1e-9,
                "a leader makes no wave stronger"
            );
            assert!(foes().packs.iter().any(|k| mobs[1..]
                .iter()
                .all(|m| k.mobs.iter().any(|f| m["look"] == f.look.as_str()))));
        }
    }
}
