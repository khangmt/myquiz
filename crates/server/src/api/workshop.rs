//! The skill workshop at `/skills` (the page is `web/public/skills`), for admins: its storage, and publishing a
//! skill to Battle Mode.
//!
//! - `GET /workshop/docs?since=<version>`: the documents changed after a version (all of them without it).
//! - `PUT`, `PATCH`, `DELETE /workshop/docs/<path>`: save, merge into, delete one document.
//! - `POST /workshop/import`: many documents at once (a backup, or the skills of the earlier workshop).
//! - `GET /workshop/published`: what games use now.
//! - `POST /workshop/skills/<id>/check`: tries a saved skill in simulated fights and proposes its balance and texts.
//! - `POST` / `DELETE /workshop/skills/<id>/publish`: games started from now on use it, or no longer do. Balanced numbers
//!   are saved in the skill's document too.
//! - `GET /battle/packs/<rev>` (public): a skill pack, for the arena page's engine.
//!
//! Like the admin area, everything but the packs answers 404 to anyone who is not an admin.

use std::collections::VecDeque;
use std::io::Cursor;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use image::{ImageFormat, ImageReader, Limits};
use myquiz_battle::api::{data, Pack};
use myquiz_battle::publish::{self, Options, Prepared, Texts, Workshop};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sqlx::{Postgres, Transaction};
use time::OffsetDateTime;
use tokio::sync::Semaphore;

use super::audit::{audit, AuditEntry};
use super::auth::AuthUser;
use super::error::{ApiResult, AppError};
use super::quizzes::rfc3339;
use super::ApiState;

/// Largest import (a full backup is under 1 MB today).
pub const MAX_IMPORT: usize = 8 * 1024 * 1024;
const MAX_ICON: usize = 32 * 1024;
const MAX_TEXT: usize = 400;
/// The check fights hundreds of battles: one at a time per process.
static CHECKS: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(1)));
/// The last checks and what they drew on, so publishing what was just checked does not fight again.
static CHECKED: Mutex<VecDeque<(String, Prepared)>> = Mutex::new(VecDeque::new());
const MAX_CHECKED: usize = 6;

fn require_admin(user: &AuthUser) -> ApiResult<()> {
    if user.is_admin() {
        Ok(())
    } else {
        Err(AppError::not_found("NOT_FOUND"))
    }
}

/// `skills/K001`, `pieces/P001`, `config/elements`, and the page's test rooms (`rooms/<code>/players/<id>`).
fn valid_path(p: &str) -> bool {
    let parts: Vec<&str> = p.split('/').collect();
    let id = |s: &str| {
        (1..=64).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    };
    match parts.as_slice() {
        ["skills" | "pieces" | "config" | "rooms", a] => id(a),
        ["rooms", a, "players", b] => id(a) && id(b),
        _ => false,
    }
}

fn check_doc(path: &str, data: &Value) -> ApiResult<()> {
    if valid_path(path) && data.is_object() {
        Ok(())
    } else {
        Err(AppError::bad_request(
            "DOC_INVALID",
            format!("not a workshop document: {path:.80}"),
        ))
    }
}

/// Versions must become visible in order, or a page could skip a change: writers take turns.
async fn write_turn(state: &ApiState) -> ApiResult<Transaction<'static, Postgres>> {
    let mut tx = state.app.db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('workshop'))")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

async fn put_doc(
    tx: &mut Transaction<'static, Postgres>,
    user: &AuthUser,
    path: &str,
    data: Option<&Value>,
) -> ApiResult<i64> {
    Ok(sqlx::query_scalar(
        "INSERT INTO workshop_docs (path, data, version, updated_by) \
         VALUES ($1, $2, nextval('workshop_version'), $3) \
         ON CONFLICT (path) DO UPDATE SET data = excluded.data, version = excluded.version, \
             updated_at = now(), updated_by = excluded.updated_by \
         RETURNING version",
    )
    .bind(path)
    .bind(data)
    .bind(user.id)
    .fetch_one(&mut **tx)
    .await?)
}

#[derive(Deserialize)]
pub struct Since {
    #[serde(default)]
    since: i64,
}

pub async fn docs(
    State(state): State<ApiState>,
    user: AuthUser,
    Query(q): Query<Since>,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    let rows: Vec<(String, Option<Value>, i64)> = sqlx::query_as(
        "SELECT path, data, version FROM workshop_docs \
         WHERE version > $1 AND ($1 > 0 OR data IS NOT NULL) ORDER BY version",
    )
    .bind(q.since)
    .fetch_all(&state.app.db)
    .await?;
    let version = rows.last().map_or(q.since, |r| r.2);
    let docs: Vec<Value> = rows
        .into_iter()
        .map(|(path, data, _)| json!({ "path": path, "data": data }))
        .collect();
    Ok(Json(json!({ "version": version, "docs": docs })))
}

pub async fn put(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(path): Path<String>,
    Json(data): Json<Value>,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    check_doc(&path, &data)?;
    let mut tx = write_turn(&state).await?;
    let version = put_doc(&mut tx, &user, &path, Some(&data)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "version": version })))
}

/// Sets the given top-level fields of a document that exists.
pub async fn merge(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(path): Path<String>,
    Json(data): Json<Value>,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    check_doc(&path, &data)?;
    let mut tx = write_turn(&state).await?;
    let old: Option<Value> =
        sqlx::query_scalar("SELECT data FROM workshop_docs WHERE path = $1 AND data IS NOT NULL")
            .bind(&path)
            .fetch_optional(&mut *tx)
            .await?;
    let mut doc = old.ok_or_else(|| AppError::not_found("DOC_NOT_FOUND"))?;
    for (k, v) in data.as_object().into_iter().flatten() {
        doc[k] = v.clone();
    }
    let version = put_doc(&mut tx, &user, &path, Some(&doc)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "version": version })))
}

pub async fn delete(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(path): Path<String>,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    check_doc(&path, &json!({}))?;
    let mut tx = write_turn(&state).await?;
    let version = put_doc(&mut tx, &user, &path, None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "version": version })))
}

#[derive(Deserialize)]
pub struct Import {
    docs: Map<String, Value>,
}

pub async fn import(
    State(state): State<ApiState>,
    user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<Import>,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    for (path, data) in &body.docs {
        check_doc(path, data)?;
    }
    let mut tx = write_turn(&state).await?;
    for (path, data) in &body.docs {
        put_doc(&mut tx, &user, path, Some(data)).await?;
    }
    tx.commit().await?;
    log(
        &state,
        &user,
        &headers,
        "workshop_imported",
        None,
        json!({ "docs": body.docs.len() }),
    )
    .await;
    Ok(Json(json!({ "docs": body.docs.len() })))
}

async fn log(
    state: &ApiState,
    user: &AuthUser,
    headers: &HeaderMap,
    action: &'static str,
    id: Option<&str>,
    details: Value,
) {
    let entry = AuditEntry {
        actor: Some(user.id),
        action,
        target_type: id.map(|_| "skill"),
        target_id: id.map(str::to_string),
        details,
    };
    audit(&state.app.db, &state.auth.app_secret, headers, entry).await;
}

// ---- publishing ----

pub async fn published(State(state): State<ApiState>, user: AuthUser) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    let rows: Vec<(String, String, OffsetDateTime)> =
        sqlx::query_as("SELECT id, data->>'name', published_at FROM published_skills ORDER BY id")
            .fetch_all(&state.app.db)
            .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|(id, name, at)| json!({ "id": id, "name": name, "at": rfc3339(at) }))
        .collect();
    Ok(Json(
        json!({ "published": list, "builtIn": data().skill_order }),
    ))
}

/// The saved skill, and what it draws on.
async fn load(state: &ApiState, id: &str) -> ApiResult<(Value, Workshop)> {
    let draft: Option<Value> =
        sqlx::query_scalar("SELECT data FROM workshop_docs WHERE path = $1 AND data IS NOT NULL")
            .bind(format!("skills/{id}"))
            .fetch_optional(&state.app.db)
            .await?;
    let mut draft = draft.ok_or_else(|| AppError::not_found("SKILL_NOT_FOUND"))?;
    draft["id"] = json!(id);
    let rows: Vec<(String, Value)> = sqlx::query_as(
        "SELECT path, data FROM workshop_docs WHERE data IS NOT NULL AND (path LIKE 'pieces/%' \
         OR path = 'config/allies' OR (path LIKE 'skills/%' AND data->>'type' = 'combo'))",
    )
    .fetch_all(&state.app.db)
    .await?;
    let mut ws = Workshop::default();
    for (path, mut data) in rows {
        match path.split_once('/') {
            Some(("pieces", p)) => {
                ws.pieces.insert(p.into(), data);
            }
            Some(("skills", c)) => {
                data["id"] = json!(c);
                ws.skills.push(data);
            }
            _ => ws.allies = data["list"].as_object().cloned().unwrap_or_default(),
        }
    }
    Ok((draft, ws))
}

/// Stops the fights of a check when its request is gone (the window was closed, or a tick changed).
struct StopOnDrop(Arc<AtomicBool>);
impl Drop for StopOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// The skill as it would be published, and the saved one it was made from.
async fn prepare(
    state: &ApiState,
    id: &str,
    balance: bool,
    cooldowns: bool,
) -> ApiResult<(Prepared, Value)> {
    let (draft, ws) = load(state, id).await?;
    let live: Vec<Value> = sqlx::query_scalar("SELECT data FROM published_skills ORDER BY id")
        .fetch_all(&state.app.db)
        .await?;
    let key = json!([draft, ws.skills, ws.pieces, ws.allies, live, balance, cooldowns]).to_string();
    let turn = CHECKS.clone().acquire_owned().await?;
    let checked = || CHECKED.lock().unwrap_or_else(|e| e.into_inner());
    let known = checked().iter().find(|c| c.0 == key).map(|c| c.1.clone());
    if let Some(p) = known {
        return Ok((p, draft));
    }
    let stop = Arc::new(AtomicBool::new(false));
    let _gone = StopOnDrop(stop.clone());
    let saved = draft.clone();
    let p = tokio::task::spawn_blocking(move || {
        // the next check waits until this one has really ended
        let _turn = turn;
        let opt = Options {
            balance,
            cooldowns,
            live: &live,
            stop: &stop,
        };
        publish::prepare_with(&draft, &ws, &opt)
    })
    .await?
    .map_err(|e| {
        AppError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "SKILL_UNPLAYABLE",
            e.join("\n"),
        )
    })?;
    let mut list = checked();
    list.truncate(MAX_CHECKED - 1);
    list.push_front((key, p.clone()));
    Ok((p, saved))
}

/// The skill as games have it now: published, else built in.
async fn live(state: &ApiState, id: &str) -> ApiResult<Option<Value>> {
    let v: Option<Value> = sqlx::query_scalar("SELECT data FROM published_skills WHERE id = $1")
        .bind(id)
        .fetch_optional(&state.app.db)
        .await?;
    Ok(match v {
        Some(v) => Some(v),
        None => match data().skills.get(id) {
            Some(k) => Some(serde_json::from_str(&k.to_string())?),
            None => None,
        },
    })
}

#[derive(Deserialize)]
#[serde(default)]
pub struct Publish {
    /// Bring each level's damage near the skills games have now.
    balance: bool,
    /// With `balance`: also take the proposed cooldowns.
    cooldowns: bool,
    /// The phone texts as edited by the publisher.
    texts: Option<Texts>,
    /// The chosen icon as a `data:image/png;base64,` URL.
    icon: Option<String>,
}
impl Default for Publish {
    fn default() -> Self {
        Publish {
            balance: true,
            cooldowns: true,
            texts: None,
            icon: None,
        }
    }
}

pub async fn check(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<Publish>,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    let (p, _) = prepare(&state, &id, body.balance, body.cooldowns).await?;
    let now = live(&state, &id).await?;
    let texts = publish::suggest_texts(&p.skill, now.as_ref());
    Ok(Json(
        json!({ "tiers": p.tiers, "price": p.price, "win": p.win, "chance": p.chance, "notes": p.notes, "texts": texts, "live": now.is_some() }),
    ))
}

/// Decodes the icon and writes it again, so only its pixels reach the phones.
fn icon_png(url: &str) -> Option<String> {
    let b64 = url.strip_prefix("data:image/png;base64,")?;
    if b64.len() > MAX_ICON {
        return None;
    }
    let bytes = STANDARD.decode(b64).ok()?;
    let mut r = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Png);
    let mut limits = Limits::default();
    limits.max_image_width = Some(128);
    limits.max_image_height = Some(128);
    r.limits(limits);
    let mut out = Cursor::new(vec![]);
    r.decode().ok()?.write_to(&mut out, ImageFormat::Png).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(out.into_inner())
    ))
}

fn check_texts(t: &Texts) -> ApiResult<()> {
    let all = [&t.effect, &t.effect_vi];
    let all = all.into_iter().chain(&t.tiers_en).chain(&t.tiers_vi);
    if t.tiers_en.len() != 4
        || t.tiers_vi.len() != 4
        || all.into_iter().any(|x| x.chars().count() > MAX_TEXT)
    {
        return Err(AppError::bad_request(
            "TEXTS_INVALID",
            format!("each text can have up to {MAX_TEXT} characters"),
        ));
    }
    Ok(())
}

/// Writes a new pack from everything published. Call it in the transaction that changed `published_skills`.
async fn new_pack(tx: &mut Transaction<'static, Postgres>) -> ApiResult<i32> {
    let list: Vec<Value> = sqlx::query_scalar("SELECT data FROM published_skills ORDER BY id")
        .fetch_all(&mut **tx)
        .await?;
    // it must load everywhere before any game gets it
    Pack::new(u32::MAX, list.clone()).map_err(|e| anyhow::anyhow!("bad skill pack: {e}"))?;
    Ok(
        sqlx::query_scalar("INSERT INTO skill_packs (skills) VALUES ($1) RETURNING rev")
            .bind(Value::Array(list).to_string())
            .fetch_one(&mut **tx)
            .await?,
    )
}

pub async fn publish(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Publish>,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    if let Some(t) = &body.texts {
        check_texts(t)?;
    }
    let icon = match body.icon.as_deref().filter(|i| !i.is_empty()) {
        Some(i) => Some(icon_png(i).ok_or_else(|| {
            AppError::bad_request("ICON_INVALID", "the icon must be a small PNG")
        })?),
        None => None,
    };
    let (mut p, saved) = prepare(&state, &id, body.balance, body.cooldowns).await?;
    let texts = match body.texts {
        Some(t) => t,
        None => publish::suggest_texts(&p.skill, live(&state, &id).await?.as_ref()),
    };
    for (k, v) in serde_json::to_value(&texts)?
        .as_object()
        .into_iter()
        .flatten()
    {
        p.skill[k] = v.clone();
    }
    if let Some(i) = icon {
        p.skill["icon_png"] = json!(i);
    }
    let mut tx = write_turn(&state).await?;
    sqlx::query(
        "INSERT INTO published_skills (id, data, published_by) VALUES ($1, $2, $3) \
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, published_at = now(), \
             published_by = excluded.published_by",
    )
    .bind(&id)
    .bind(&p.skill)
    .bind(user.id)
    .execute(&mut *tx)
    .await?;
    // the balanced numbers go into the saved skill too (unless it was saved again meanwhile), or publishing it again
    // without balancing would bring the old ones back
    if let Some(own) = &p.draft {
        let path = format!("skills/{id}");
        let now: Option<Value> =
            sqlx::query_scalar("SELECT data FROM workshop_docs WHERE path = $1")
                .bind(&path)
                .fetch_optional(&mut *tx)
                .await?
                .flatten();
        let same = now.is_some_and(|mut v| {
            v["id"] = json!(id);
            v == saved
        });
        if same {
            put_doc(&mut tx, &user, &path, Some(own)).await?;
        }
    }
    let rev = new_pack(&mut tx).await?;
    tx.commit().await?;
    log(
        &state,
        &user,
        &headers,
        "skill_published",
        Some(&id),
        json!({ "name": p.skill["name"], "pack": rev }),
    )
    .await;
    Ok(Json(
        json!({ "pack": rev, "tiers": p.tiers, "price": p.price, "win": p.win, "chance": p.chance }),
    ))
}

/// Takes a published skill out of new games. One that is built in goes back to its built-in version.
pub async fn unpublish(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    require_admin(&user)?;
    let mut tx = write_turn(&state).await?;
    let n = sqlx::query("DELETE FROM published_skills WHERE id = $1")
        .bind(&id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("SKILL_NOT_FOUND"));
    }
    let rev = new_pack(&mut tx).await?;
    tx.commit().await?;
    log(
        &state,
        &user,
        &headers,
        "skill_unpublished",
        Some(&id),
        json!({ "pack": rev }),
    )
    .await;
    Ok(Json(json!({ "pack": rev })))
}

pub async fn pack(State(state): State<ApiState>, Path(rev): Path<i32>) -> ApiResult<Response> {
    let skills: Option<String> =
        sqlx::query_scalar("SELECT skills FROM skill_packs WHERE rev = $1")
            .bind(rev)
            .fetch_optional(&state.app.db)
            .await?;
    let skills = skills.ok_or_else(|| AppError::not_found("PACK_NOT_FOUND"))?;
    // a pack never changes
    let headers = [
        (header::CONTENT_TYPE, "application/json"),
        (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
    ];
    Ok((headers, skills).into_response())
}
