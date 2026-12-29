//! Plays a scripted game (JSON on stdin) and prints a snapshot after every step, for comparing with the
//! arena pilot's game.js. Script: `{code, rounds, pattern, theme, players:[{id,name,race,el,target}],
//! steps:[{answers:[{id,correct,fast}]} | {act:{id, a}} | "setup" | "fight"]}`.
use myquiz_battle::rules::{Action, AnswerResult, Battle, Settings};
use serde_json::{json, Value};
use std::io::Read;

fn main() {
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s).unwrap();
    let sc: Value = serde_json::from_str(&s).unwrap();
    let st = Settings {
        rounds: sc["rounds"].as_u64().unwrap_or(10) as u32,
        pattern: serde_json::from_value(sc["pattern"].clone()).unwrap(),
        // as the pilot played: no comeback help, boss HP ×(2 + heroes)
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
    println!("{}", serde_json::to_string(&out).unwrap());
}
