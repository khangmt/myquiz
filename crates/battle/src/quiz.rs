//! Quiz matches: each question is one turn of the battle.
//!
//! 1. Before a turn, the answers to the question are applied as buffs that last that turn (see `AnswerRules`):
//!    a correct answer makes that player's hero (or the whole team) hit harder and faster, more for a streak and for a
//!    fast answer; a wrong answer weakens it; the fastest correct answer of the question gets all its hero's skills
//!    ready at once with full MP.
//! 2. The battle then runs for `turn_ms` and stops; the report says what happened (damage, kills, HP, who leads).
//! 3. The match ends when a side has no hero left, or after `max_turns` (more HP share wins).
//!
//! Everything is seeded: the same spec and the same answers replay the same match, so a stateless server can
//! rebuild a match from its answer history (`run_json`).

use crate::arena::{Arena, HeroSpec, SkillPick};
use crate::data::Data;
use crate::json::{num, obj, st, Value};
use crate::skill::Fx;
use crate::stats::Points;

#[derive(Clone, Debug)]
pub struct AnswerRules {
    /// Damage % a correct answer gives for the turn.
    pub correct_dmg: f64,
    /// Attack-speed % a correct answer gives for the turn.
    pub correct_aspd: f64,
    /// Extra damage % for each correct answer in a row before this one (at most 3 counted).
    pub streak_dmg: f64,
    /// Extra damage % for answering fast: full at 0 ms, none at `question_ms`.
    pub fast_dmg: f64,
    /// Damage % a wrong (or missing) answer gives for the turn (negative = weaker).
    pub wrong_dmg: f64,
    /// Seconds a wrong answer stuns the hero at the start of the turn (0 = no stun).
    pub wrong_stun: f64,
    /// The fastest correct answer: that hero's skills become ready and its MP fills.
    pub fastest_ready: bool,
    /// HP % healed on a correct answer (0 = none).
    pub correct_heal: f64,
}
impl Default for AnswerRules {
    fn default() -> Self {
        AnswerRules {
            correct_dmg: 25.0,
            correct_aspd: 20.0,
            streak_dmg: 5.0,
            fast_dmg: 25.0,
            wrong_dmg: -15.0,
            wrong_stun: 0.0,
            fastest_ready: true,
            correct_heal: 0.0,
        }
    }
}

/// One player's answer to the current question.
#[derive(Clone, Debug)]
pub struct Answer {
    pub team: char,
    /// The hero this player controls (index in the team); None = the whole team.
    pub hero: Option<usize>,
    pub correct: bool,
    /// Time taken to answer, in ms.
    pub ms: f64,
}

#[derive(Clone, Debug)]
pub struct MatchSpec {
    pub seed: u64,
    pub map: String,
    pub turn_ms: f64,
    pub max_turns: u32,
    pub question_ms: f64,
    pub team_a: Vec<HeroSpec>,
    pub team_b: Vec<HeroSpec>,
    pub rules: AnswerRules,
}

pub struct Match<'d> {
    pub arena: Arena<'d>,
    pub spec: MatchSpec,
    pub turn: u32,
    streak: std::collections::HashMap<(char, usize), u32>,
}

impl<'d> Match<'d> {
    pub fn new(data: &'d Data, spec: MatchSpec) -> Match<'d> {
        let mut a = Arena::new(data, spec.seed);
        a.add_team('A', &spec.team_a);
        a.add_team('B', &spec.team_b);
        Match {
            arena: a,
            spec,
            turn: 0,
            streak: Default::default(),
        }
    }
    pub fn finished(&self) -> bool {
        self.arena.over.is_some() || self.turn >= self.spec.max_turns
    }

    /// Plays one turn with these answers and returns its report (JSON).
    pub fn turn(&mut self, answers: &[Answer]) -> Value {
        self.turn += 1;
        let now = self.arena.t;
        let r = self.spec.rules.clone();
        let secs = self.spec.turn_ms / 1000.0;
        let heroes = |a: &Arena, team: char, h: Option<usize>| -> Vec<usize> {
            (0..a.units.len())
                .filter(|&i| {
                    a.units[i].team == team
                        && !a.units[i].summon
                        && a.units[i].alive()
                        && h.map_or(true, |s| a.units[i].slot == s)
                })
                .collect()
        };
        let fastest = answers
            .iter()
            .enumerate()
            .filter(|(_, a)| a.correct)
            .min_by(|a, b| a.1.ms.partial_cmp(&b.1.ms).unwrap())
            .map(|x| x.0);
        let mut applied = vec![];
        for (ai, a) in answers.iter().enumerate() {
            let key = (a.team, a.hero.unwrap_or(99));
            let streak = self.streak.get(&key).copied().unwrap_or(0);
            let list = if a.correct {
                let fast =
                    r.fast_dmg * (1.0 - (a.ms / self.spec.question_ms.max(1.0)).clamp(0.0, 1.0));
                vec![
                    Fx::new(
                        "dmg",
                        r.correct_dmg + r.streak_dmg * streak.min(3) as f64 + fast,
                        secs,
                    ),
                    Fx::new("aspd", r.correct_aspd, secs),
                ]
            } else {
                vec![Fx::new("dmg", r.wrong_dmg, secs)]
            };
            self.streak
                .insert(key, if a.correct { streak + 1 } else { 0 });
            let us = heroes(&self.arena, a.team, a.hero);
            for &u in &us {
                let k = format!("quiz|{}|{}|{}", self.turn, a.team, ai);
                self.arena.apply_list(
                    u,
                    &list,
                    &k,
                    !a.correct,
                    0.0,
                    1.0,
                    1.0,
                    None,
                    None,
                    (0.0, 0.0),
                );
                if a.correct && r.correct_heal > 0.0 {
                    let x = &mut self.arena.units[u];
                    x.hp = (x.hp + x.max * r.correct_heal / 100.0).min(x.max);
                }
                if !a.correct && r.wrong_stun > 0.0 {
                    self.arena.units[u].set_stun(r.wrong_stun, "quiz", now);
                }
                if Some(ai) == fastest && r.fastest_ready {
                    let x = &mut self.arena.units[u];
                    for s in x.skills.iter_mut() {
                        s.ready = now;
                    }
                    x.mp = x.mp_max;
                    x.next = now;
                }
            }
            applied.push(obj(vec![
                ("team", st(&a.team.to_string())),
                ("hero", a.hero.map(|h| num(h as f64)).unwrap_or(Value::Null)),
                ("correct", Value::Bool(a.correct)),
                ("ms", num(a.ms)),
                ("streak", num(if a.correct { streak + 1 } else { 0 } as f64)),
                ("fastest", Value::Bool(Some(ai) == fastest)),
                (
                    "heroes",
                    Value::Arr(us.iter().map(|&u| st(&self.arena.units[u].id)).collect()),
                ),
            ]));
        }
        let ev0 = self.arena.events.len();
        let dmg0 = team_dmg(&self.arena);
        if self.arena.over.is_none() {
            self.arena.step(self.spec.turn_ms);
        }
        if self.arena.over.is_none() && self.turn >= self.spec.max_turns {
            let (a, b) = (self.arena.hp_share('A'), self.arena.hp_share('B'));
            self.arena.over = Some(
                if (a - b).abs() < 0.01 {
                    "draw"
                } else if a > b {
                    "A"
                } else {
                    "B"
                }
                .into(),
            );
            self.arena.t_end = self.arena.t;
        }
        let dmg1 = team_dmg(&self.arena);
        let evs = self.arena.events_json(ev0);
        let kills = evs
            .arr()
            .iter()
            .filter(|e| e.get("kind").s() == "kill")
            .cloned()
            .collect::<Vec<_>>();
        obj(vec![
            ("turn", num(self.turn as f64)),
            ("time_ms", num(self.arena.t)),
            ("answers", Value::Arr(applied)),
            (
                "damage",
                obj(vec![
                    ("A", num((dmg1.0 - dmg0.0).round())),
                    ("B", num((dmg1.1 - dmg0.1).round())),
                ]),
            ),
            (
                "hp_share",
                obj(vec![
                    (
                        "A",
                        num((self.arena.hp_share('A') * 1000.0).round() / 1000.0),
                    ),
                    (
                        "B",
                        num((self.arena.hp_share('B') * 1000.0).round() / 1000.0),
                    ),
                ]),
            ),
            (
                "heroes_alive",
                obj(vec![
                    ("A", num(self.arena.alive_heroes('A') as f64)),
                    ("B", num(self.arena.alive_heroes('B') as f64)),
                ]),
            ),
            ("kills", Value::Arr(kills)),
            (
                "over",
                self.arena
                    .over
                    .as_ref()
                    .map(|w| st(w))
                    .unwrap_or(Value::Null),
            ),
            ("units", self.arena.snapshot()),
            ("events", evs),
        ])
    }
}
fn team_dmg(a: &Arena) -> (f64, f64) {
    let s = |t: char| {
        a.units
            .iter()
            .filter(|u| u.team == t)
            .map(|u| u.stat.dmg)
            .sum::<f64>()
    };
    (s('A'), s('B'))
}

// ---------- JSON in, JSON out ----------

pub(crate) fn hero_from(v: &Value) -> HeroSpec {
    let pt = if v.get("points").is_set() {
        Some(Points {
            str_: v.get("points").get("str").f(0.0),
            int: v.get("points").get("int").f(0.0),
            agi: v.get("points").get("agi").f(0.0),
        })
    } else {
        None
    };
    HeroSpec {
        name: v.get("name").s().into(),
        race: v.get("race").s().into(),
        level: v.get("level").f(30.0),
        points: pt,
        look: v.get("look").s().into(),
        tag: v.get("tag").s().into(),
        skills: v
            .get("skills")
            .arr()
            .iter()
            .map(|s| {
                if let Value::Str(id) = s {
                    SkillPick {
                        id: id.clone(),
                        tier: None,
                        skill_level: None,
                    }
                } else {
                    SkillPick {
                        id: s.get("id").s().into(),
                        tier: s.get("tier").num().map(|t| t as usize),
                        skill_level: s.get("skill_level").num(),
                    }
                }
            })
            .collect(),
    }
}
pub fn spec_from(v: &Value) -> MatchSpec {
    let r = v.get("rules");
    let d = AnswerRules::default();
    MatchSpec {
        seed: v.get("seed").f(1.0) as u64,
        map: v.get("map").str_or("glade"),
        turn_ms: v.get("turn_ms").f(8000.0),
        max_turns: v.get("max_turns").f(10.0) as u32,
        question_ms: v.get("question_ms").f(20000.0),
        team_a: v.get("team_a").arr().iter().map(hero_from).collect(),
        team_b: v.get("team_b").arr().iter().map(hero_from).collect(),
        rules: AnswerRules {
            correct_dmg: r.get("correct_dmg").f(d.correct_dmg),
            correct_aspd: r.get("correct_aspd").f(d.correct_aspd),
            streak_dmg: r.get("streak_dmg").f(d.streak_dmg),
            fast_dmg: r.get("fast_dmg").f(d.fast_dmg),
            wrong_dmg: r.get("wrong_dmg").f(d.wrong_dmg),
            wrong_stun: r.get("wrong_stun").f(d.wrong_stun),
            fastest_ready: if r.get("fastest_ready").is_null() {
                d.fastest_ready
            } else {
                r.get("fastest_ready").truthy()
            },
            correct_heal: r.get("correct_heal").f(d.correct_heal),
        },
    }
}
pub fn answers_from(v: &Value) -> Vec<Answer> {
    v.arr()
        .iter()
        .map(|a| Answer {
            team: a.get("team").s().chars().next().unwrap_or('A'),
            hero: a.get("hero").num().map(|h| h as usize),
            correct: a.get("correct").truthy(),
            ms: a.get("ms").f(10000.0),
        })
        .collect()
}

/// Runs a whole match from JSON: `{"match": {...spec...}, "turns": [[answers of question 1], [answers of question 2], ...]}`.
/// Returns `{"turns": [report, ...], "winner": "A"|"B"|"draw"|null}`. With the same input the output is always the same.
pub fn run_json(data: &Data, input: &str) -> Result<String, String> {
    let v = crate::json::parse(input)?;
    let spec = spec_from(v.get("match"));
    let mut m = Match::new(data, spec);
    let mut reps = vec![];
    for t in v.get("turns").arr() {
        if m.finished() {
            break;
        }
        reps.push(m.turn(&answers_from(t)));
    }
    let detail = v.get("events").truthy();
    if !detail {
        for r in reps.iter_mut() {
            r.set("events", Value::Arr(vec![]));
        }
    }
    Ok(obj(vec![
        ("turns", Value::Arr(reps)),
        (
            "winner",
            m.arena.over.as_ref().map(|w| st(w)).unwrap_or(Value::Null),
        ),
        ("time_ms", num(m.arena.t)),
    ])
    .to_string())
}
