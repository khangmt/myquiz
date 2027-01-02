//! The skill workshop's API against a real PostgreSQL and Redis. Skipped unless DATABASE_URL and REDIS_URL are set.

use axum::http::{header, Request, StatusCode};
use serde_json::{json, Value};

use super::quiz_tests::{user, User};
use super::tests::{env, json_body, send, Env};

async fn admin(env: &Env) -> User {
    let u = user(env).await;
    sqlx::query("UPDATE users SET role = 'admin' WHERE id = $1")
        .bind(u.id)
        .execute(&env.db)
        .await
        .unwrap();
    u
}

async fn call(
    env: &Env,
    u: &User,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let res = send(&env.app, u.req(method, &format!("/api/v1{path}"), body)).await;
    let status = res.status();
    (status, json_body(res).await)
}

#[tokio::test]
async fn workshop_is_for_admins_and_sends_only_changes() {
    let Some(env) = env("").await else { return };
    let (other, me) = (user(&env).await, admin(&env).await);
    let doc = "/workshop/docs/rooms/TEST1";
    for (method, path, body) in [
        ("GET", "/workshop/docs", None),
        ("PUT", doc, Some(json!({}))),
        ("DELETE", doc, None),
        ("POST", "/workshop/import", Some(json!({ "docs": {} }))),
        ("GET", "/workshop/published", None),
        ("POST", "/workshop/skills/K901/check", Some(json!({}))),
        ("POST", "/workshop/skills/K901/publish", Some(json!({}))),
        ("DELETE", "/workshop/skills/K901/publish", None),
    ] {
        let (s, _) = call(&env, &other, method, path, body).await;
        assert_eq!(s, StatusCode::NOT_FOUND, "{method} {path}");
    }

    let (s, v) = call(&env, &me, "PUT", doc, Some(json!({ "a": 1, "b": 2 }))).await;
    assert_eq!(s, StatusCode::OK);
    let since = v["version"].as_i64().unwrap() - 1;
    call(&env, &me, "PATCH", doc, Some(json!({ "b": 3 }))).await;
    let mine = |v: &Value| {
        let d = v["docs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["path"] == "rooms/TEST1");
        d.cloned()
    };
    let (_, v) = call(
        &env,
        &me,
        "GET",
        &format!("/workshop/docs?since={since}"),
        None,
    )
    .await;
    assert_eq!(mine(&v).unwrap()["data"], json!({ "a": 1, "b": 3 }));
    let at = v["version"].as_i64().unwrap();
    call(&env, &me, "DELETE", doc, None).await;
    // an open page hears of the deletion; a new one never sees the document
    let (_, v) = call(
        &env,
        &me,
        "GET",
        &format!("/workshop/docs?since={at}"),
        None,
    )
    .await;
    assert_eq!(mine(&v).unwrap()["data"], Value::Null);
    let (_, v) = call(&env, &me, "GET", "/workshop/docs", None).await;
    assert!(mine(&v).is_none());

    let (s, _) = call(&env, &me, "PATCH", doc, Some(json!({ "b": 3 }))).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    for bad in ["users/x", "skills/a%2Fb", "skills", "skills/K1/x"] {
        let (s, _) = call(
            &env,
            &me,
            "PUT",
            &format!("/workshop/docs/{bad}"),
            Some(json!({})),
        )
        .await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn publishing_makes_a_pack_and_unpublishing_takes_the_skill_out() {
    let Some(env) = env("").await else { return };
    let me = admin(&env).await;
    let skill = json!({ "id": "K911", "name": "Thử kiếm", "type": "attack", "power": 150, "mp": 15, "cd": [2, 2, 2, 2], "subs": ["Lôi"],
        "tiers": [[{ "d": "fly", "p": "P363", "share": 900 }], [{ "combo": "C911" }], [], []] });
    let combo = json!({ "id": "C911", "name": "Vòng kiếm", "type": "combo", "tiers": [[{ "d": "ring", "p": "P334", "n": 8 }], [], [], []] });
    let docs = json!({ "docs": { "skills/K911": skill, "skills/C911": combo } });
    let (s, v) = call(&env, &me, "POST", "/workshop/import", Some(docs)).await;
    assert_eq!((s, &v["docs"]), (StatusCode::OK, &json!(2)));

    let path = "/workshop/skills/K911";
    let (s, v) = call(&env, &me, "POST", &format!("{path}/check"), Some(json!({}))).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert!(v["tiers"][0]["scale"].as_f64().unwrap() < 0.5, "{v}");
    let mut texts = v["texts"].clone();
    texts["effect_vi"] = json!("Phóng kiếm sét");

    let icon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let body = |icon: &str| Some(json!({ "texts": texts, "icon": icon }));
    let (s, _) = call(
        &env,
        &me,
        "POST",
        &format!("{path}/publish"),
        body("data:text/html;base64,PGI+"),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, v) = call(&env, &me, "POST", &format!("{path}/publish"), body(icon)).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let rev = v["pack"].as_i64().unwrap();
    // the saved skill has the balanced numbers now
    let (_, v) = call(&env, &me, "GET", "/workshop/docs", None).await;
    let doc = v["docs"].as_array().unwrap().iter();
    let doc = doc.clone().find(|d| d["path"] == "skills/K911").unwrap();
    assert!(doc["data"]["tiers"][0][0]["share"].as_f64().unwrap() < 450.0);

    // the arena page reads the pack without signing in
    let get = |rev: i64| {
        let uri = format!("/api/v1/battle/packs/{rev}");
        send(
            &env.app,
            Request::get(uri).body(Default::default()).unwrap(),
        )
    };
    let res = get(rev).await;
    assert!(res.headers()[header::CACHE_CONTROL]
        .to_str()
        .unwrap()
        .contains("immutable"));
    let pack = json_body(res).await;
    let k = pack
        .as_array()
        .unwrap()
        .iter()
        .find(|k| k["id"] == "K911")
        .unwrap();
    assert_eq!(k["effect_vi"], "Phóng kiếm sét");
    assert_eq!(k["tiers"][1][0]["p"], "P334");
    assert!(k["icon_png"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    let (_, v) = call(&env, &me, "GET", "/workshop/published", None).await;
    assert!(v["published"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["id"] == "K911"));

    let (s, v) = call(&env, &me, "DELETE", &format!("{path}/publish"), None).await;
    assert_eq!(s, StatusCode::OK);
    let after = json_body(get(v["pack"].as_i64().unwrap()).await).await;
    assert!(!after.to_string().contains("K911"));
    // the old pack still serves the games that started with it
    assert!(json_body(get(rev).await).await.to_string().contains("K911"));

    // a skill the engine cannot play says why
    let (s, v) = call(
        &env,
        &me,
        "PUT",
        "/workshop/docs/skills/K912",
        Some(json!({ "name": "x", "tiers": [[{ "d": "fly", "p": "P999" }]] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let (s, v) = call(
        &env,
        &me,
        "POST",
        "/workshop/skills/K912/publish",
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(v["error"]["message"].as_str().unwrap().contains("P999"));
}
