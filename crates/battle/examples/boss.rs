//! How often the boss falls: 10 players (2 teams) answer most questions right, each leader buys the cards it can
//! afford, and every 4th round is a boss round. Prints the boss's HP left per boss round for a few boss_hp values.
use myquiz_battle::rules::{wave_cleared, Action, AnswerResult, Battle, RoundKind, Settings};

fn main() {
    for bh in [1.0, 0.6, 0.4, 0.25] {
        let mut kills = 0;
        let mut rounds = 0;
        let mut left = vec![];
        for g in 0..6 {
            let st = Settings {
                pattern: vec![
                    RoundKind::Pvp,
                    RoundKind::Pve,
                    RoundKind::Pvp,
                    RoundKind::Boss,
                ],
                boss_hp: bh,
                ..Default::default()
            };
            let mut b = Battle::new(&format!("g{g}"), st);
            for i in 0..10 {
                let id = format!("p{i}");
                b.join(&id, &id);
                b.apply(
                    &id,
                    &Action::Pick {
                        race: ["nhan", "linh", "thu", "ma", "long"][i % 5].into(),
                        look: None,
                        role: None,
                        hero_name: None,
                    },
                )
                .unwrap();
            }
            b.fill_owners();
            for q in 0..20 {
                b.next_question();
                let ans: Vec<AnswerResult> = (0..10)
                    .map(|i| AnswerResult {
                        id: format!("p{i}"),
                        correct: (i + q + g) % 3 != 0,
                        fast: i % 2 == 0,
                    })
                    .collect();
                b.give_rewards(&ans);
                b.start_setup();
                for i in 0..10 {
                    let id = format!("p{i}");
                    for _ in 0..6 {
                        let n = b.player(&id).unwrap().shop.len();
                        if !(0..n).any(|k| b.apply(&id, &Action::Buy { i: k }).is_ok()) {
                            break;
                        }
                    }
                }
                let plans = b.fight_plans();
                let res = Battle::run_fights(&plans);
                if res.first().and_then(|r| r["mode"].as_str()) == Some("boss") {
                    rounds += 1;
                    let r = &res[0];
                    let bi = r["units"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .position(|u| u["tag"] == "boss")
                        .unwrap();
                    let hp = r["frames"].as_array().unwrap().last().unwrap()[bi][2]
                        .as_f64()
                        .unwrap()
                        / 10.0;
                    if wave_cleared(r) {
                        kills += 1;
                    }
                    left.push(hp.round() as i64);
                }
                b.settle(&res);
            }
        }
        println!("boss_hp {bh}: killed {kills}/{rounds}, HP % left: {left:?}");
    }
}
