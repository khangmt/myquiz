//! Personal tags and stars, and the filters every quiz list shares.
//!
//! Tags and stars belong to the person who set them. Anyone can tag or star
//! a quiz they can use: their own, or one shared with them or public. The
//! quiz's owner never sees someone else's tags. A tag exists while at least
//! one quiz carries it, so the tag list never fills up with empty ones.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use myquiz_engine::tags::{clean_tag, clean_tags, MAX_TAGS_PER_QUIZ, MAX_TAGS_PER_USER};
use myquiz_protocol::quiz::{BulkTags, QuizTags, RenameTag, TagCount};
use serde::Deserialize;
use sqlx::{PgConnection, Postgres, Transaction};
use uuid::Uuid;

use super::auth::AuthUser;
use super::error::{ApiResult, AppError};
use super::sharing::load_usable;
use super::ApiState;

/// Most quizzes one bulk change may touch (one page is 20).
pub const MAX_BULK_QUIZZES: usize = 100;

// ---------------------------------------------------------------- filters

/// Query parameters of `GET /quizzes` and `GET /library` (one struct, as
/// serde cannot flatten numbers and flags out of a query string).
#[derive(Deserialize, Default)]
pub struct ListFilter {
    /// `/library` only: `public` or `shared`.
    #[serde(default)]
    pub scope: String,
    /// `/quizzes` only: `draft` or `published`; empty for both.
    #[serde(default)]
    pub status: String,
    /// `/quizzes` only: `private` (not shared with anyone), `shared` (with
    /// people by email) or `public`; empty for all.
    #[serde(default)]
    pub visibility: String,
    /// Matches the title, the description and the caller's tags.
    #[serde(default)]
    pub q: String,
    /// Comma-separated tag names; a quiz must carry all of them.
    #[serde(default)]
    pub tags: String,
    /// `true`: only starred quizzes.
    #[serde(default)]
    pub starred: bool,
    /// `edited` (default), `hosted` (last hosted by the caller) or `title`.
    #[serde(default)]
    pub sort: String,
    pub page: Option<u32>,
}

/// A [`ListFilter`] checked and ready to bind.
pub struct Filter {
    /// ILIKE pattern, wildcards escaped; `%%` when there is no search.
    pub pattern: String,
    /// Lower case, no repeats.
    pub tags: Vec<String>,
    pub starred: bool,
    pub order: &'static str,
    pub page: u32,
}

impl ListFilter {
    pub fn check(&self) -> ApiResult<Filter> {
        let search = self.q.trim().chars().take(100).collect::<String>();
        let pattern = format!(
            "%{}%",
            search
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        let mut tags: Vec<String> = Vec::new();
        for raw in self.tags.split(',').filter(|t| !t.trim().is_empty()) {
            let t = clean_tag(raw)
                .ok_or_else(|| AppError::bad_request("BAD_TAG", "not a tag name"))?
                .to_lowercase();
            if !tags.contains(&t) {
                tags.push(t);
            }
        }
        if tags.len() > MAX_TAGS_PER_QUIZ {
            return Err(AppError::bad_request(
                "BAD_TAG",
                "filter by at most 10 tags",
            ));
        }
        let order = match self.sort.as_str() {
            "" | "edited" => "q.updated_at DESC",
            "hosted" => {
                "(SELECT max(g.created_at) FROM game_sessions g \
                  WHERE g.host_id = $1 AND g.quiz_id = q.id) DESC NULLS LAST, q.updated_at DESC"
            }
            "title" => "lower(q.title), q.updated_at DESC",
            _ => {
                return Err(AppError::bad_request(
                    "BAD_SORT",
                    "sort is edited, hosted or title",
                ))
            }
        };
        Ok(Filter {
            pattern,
            tags,
            starred: self.starred,
            order,
            page: self.page.unwrap_or(1).clamp(1, 10_000),
        })
    }
}

/// The caller's tags on `q`, A to Z. Expects the caller's id as `$1`.
pub const TAGS_OF_Q: &str =
    "ARRAY(SELECT t.name FROM quiz_tags qt JOIN tags t ON t.id = qt.tag_id \
     WHERE qt.quiz_id = q.id AND t.user_id = $1 ORDER BY lower(t.name))";

/// Whether the caller starred `q`. Expects the caller's id as `$1`.
pub const STARRED_Q: &str =
    "EXISTS (SELECT 1 FROM quiz_stars st WHERE st.user_id = $1 AND st.quiz_id = q.id)";

/// Search, tag and star conditions on `q`, each starting with AND. Expects
/// the caller's id as `$1`, the pattern as `$3`, the lower-case tags as `$4`
/// and the starred flag as `$5`.
pub const FILTER_Q: &str = " AND ($3 = '%%' OR q.title ILIKE $3 OR q.description ILIKE $3 \
          OR EXISTS (SELECT 1 FROM quiz_tags qt JOIN tags t ON t.id = qt.tag_id \
                     WHERE qt.quiz_id = q.id AND t.user_id = $1 AND t.name ILIKE $3)) \
     AND (cardinality($4::text[]) = 0 \
          OR (SELECT count(*) FROM quiz_tags qt JOIN tags t ON t.id = qt.tag_id \
              WHERE qt.quiz_id = q.id AND t.user_id = $1 AND lower(t.name) = ANY($4::text[])) \
             = cardinality($4::text[])) \
     AND (NOT $5 OR EXISTS (SELECT 1 FROM quiz_stars st WHERE st.user_id = $1 AND st.quiz_id = q.id))";

/// A live, published quiz whose owner is still active.
macro_rules! published {
    () => {
        "q.deleted_at IS NULL AND q.status = 'published' \
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = q.owner_id \
                     AND u.deleted_at IS NULL AND u.status = 'active')"
    };
}

/// Shared with the caller's email (`$2`).
macro_rules! shared_with_me {
    () => {
        "EXISTS (SELECT 1 FROM quiz_shares s WHERE s.quiz_id = q.id AND s.email = lower($2))"
    };
}

/// Which quizzes a list or a tag count covers, as a condition on `q`.
/// Expects the caller's id as `$1` and email as `$2`. `all` is every quiz
/// the caller can use, as [`load_usable`] decides.
pub fn scope_condition(scope: &str) -> ApiResult<&'static str> {
    Ok(match scope {
        "mine" => "q.owner_id = $1 AND q.deleted_at IS NULL",
        "shared" => concat!(
            "q.owner_id <> $1 AND ",
            published!(),
            " AND ",
            shared_with_me!()
        ),
        // The owner's own public quizzes are listed too, so they can check
        // what everyone else sees.
        "public" => concat!(published!(), " AND q.visibility = 'public'"),
        "all" | "" => concat!(
            "((q.owner_id = $1 AND q.deleted_at IS NULL) OR (",
            published!(),
            " AND (q.visibility = 'public' OR ",
            shared_with_me!(),
            ")))"
        ),
        _ => {
            return Err(AppError::bad_request(
                "BAD_SCOPE",
                "scope is mine, shared, public or all",
            ))
        }
    })
}

// ---------------------------------------------------------------- helpers

fn too_many_on_quiz() -> AppError {
    AppError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "TOO_MANY_TAGS",
        "a quiz can carry at most 10 of your tags",
    )
}

fn checked(raw: &[String]) -> ApiResult<Vec<String>> {
    clean_tags(raw).map_err(|bad| {
        AppError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "BAD_TAG",
            format!("not a tag name: {bad}"),
        )
    })
}

/// The ids of the caller's tags with these names, creating the missing
/// ones. None when that would take the caller past [`MAX_TAGS_PER_USER`].
pub async fn ensure_tags(
    conn: &mut PgConnection,
    user: Uuid,
    names: &[String],
) -> ApiResult<Option<Vec<Uuid>>> {
    if names.is_empty() {
        return Ok(Some(Vec::new()));
    }
    let lower: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    let (have, known): (i64, i64) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE lower(name) = ANY($2)) FROM tags WHERE user_id = $1",
    )
    .bind(user)
    .bind(&lower)
    .fetch_one(&mut *conn)
    .await?;
    let new = names.len() as i64 - known;
    if have + new > MAX_TAGS_PER_USER as i64 {
        return Ok(None);
    }
    sqlx::query(
        "INSERT INTO tags (user_id, name) SELECT $1, unnest($2::text[]) \
         ON CONFLICT (user_id, lower(name)) DO NOTHING",
    )
    .bind(user)
    .bind(names)
    .execute(&mut *conn)
    .await?;
    let ids =
        sqlx::query_scalar("SELECT id FROM tags WHERE user_id = $1 AND lower(name) = ANY($2)")
            .bind(user)
            .bind(&lower)
            .fetch_all(&mut *conn)
            .await?;
    Ok(Some(ids))
}

/// Drops the caller's tags that no quiz carries any more.
async fn drop_unused(conn: &mut PgConnection, user: Uuid) -> ApiResult<()> {
    sqlx::query(
        "DELETE FROM tags t WHERE t.user_id = $1 \
         AND NOT EXISTS (SELECT 1 FROM quiz_tags qt WHERE qt.tag_id = t.id)",
    )
    .bind(user)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Whether any of these quizzes now carries more than
/// [`MAX_TAGS_PER_QUIZ`] of the caller's tags.
async fn over_quiz_limit(conn: &mut PgConnection, user: Uuid, quizzes: &[Uuid]) -> ApiResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM quiz_tags qt JOIN tags t ON t.id = qt.tag_id \
         WHERE t.user_id = $1 AND qt.quiz_id = ANY($2) \
         GROUP BY qt.quiz_id HAVING count(*) > $3)",
    )
    .bind(user)
    .bind(quizzes)
    .bind(MAX_TAGS_PER_QUIZ as i64)
    .fetch_one(&mut *conn)
    .await?)
}

/// The caller's tags on one quiz, A to Z.
async fn tags_on(conn: &mut PgConnection, user: Uuid, quiz: Uuid) -> ApiResult<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT t.name FROM quiz_tags qt JOIN tags t ON t.id = qt.tag_id \
         WHERE qt.quiz_id = $2 AND t.user_id = $1 ORDER BY lower(t.name)",
    )
    .bind(user)
    .bind(quiz)
    .fetch_all(&mut *conn)
    .await?)
}

/// Copies the caller's tags from one quiz to another (duplicate).
pub async fn copy_tags(
    tx: &mut Transaction<'_, Postgres>,
    user: Uuid,
    from: Uuid,
    to: Uuid,
) -> ApiResult<()> {
    sqlx::query(
        "INSERT INTO quiz_tags (tag_id, quiz_id) \
         SELECT qt.tag_id, $3 FROM quiz_tags qt JOIN tags t ON t.id = qt.tag_id \
         WHERE qt.quiz_id = $2 AND t.user_id = $1 ON CONFLICT DO NOTHING",
    )
    .bind(user)
    .bind(from)
    .bind(to)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Tags a new quiz from a file's tag list (import). Names that are not
/// tags, past the per-quiz limit or past the caller's tag limit are left
/// out rather than refusing the whole import.
pub async fn tag_imported(
    tx: &mut Transaction<'_, Postgres>,
    user: Uuid,
    quiz: Uuid,
    raw: &[String],
) -> ApiResult<()> {
    let mut names: Vec<String> = Vec::new();
    for r in raw {
        if let Some(t) = clean_tag(r) {
            if !names.iter().any(|n| n.to_lowercase() == t.to_lowercase()) {
                names.push(t);
            }
        }
    }
    names.truncate(MAX_TAGS_PER_QUIZ);
    let Some(ids) = ensure_tags(tx, user, &names).await? else {
        return Ok(());
    };
    sqlx::query("INSERT INTO quiz_tags (tag_id, quiz_id) SELECT unnest($1::uuid[]), $2")
        .bind(&ids)
        .bind(quiz)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

fn parse_quiz_id(id: &str) -> ApiResult<Uuid> {
    id.parse()
        .map_err(|_| AppError::not_found("QUIZ_NOT_FOUND"))
}

// ---------------------------------------------------------------- endpoints

#[derive(Deserialize)]
pub struct TagsQuery {
    #[serde(default)]
    scope: String,
}

/// `GET /tags?scope=mine|shared|public|all`: the caller's tags with how
/// many quizzes in that scope carry each, A to Z. Tags with none there are
/// left out.
pub async fn list(
    State(state): State<ApiState>,
    user: AuthUser,
    Query(query): Query<TagsQuery>,
) -> ApiResult<Json<Vec<TagCount>>> {
    let scope = scope_condition(&query.scope)?;
    let rows: Vec<(Uuid, String, i64)> = sqlx::query_as(&format!(
        "SELECT t.id, t.name, count(*) FROM tags t \
         JOIN quiz_tags qt ON qt.tag_id = t.id JOIN quizzes q ON q.id = qt.quiz_id \
         WHERE t.user_id = $1 AND {scope} \
         GROUP BY t.id, t.name ORDER BY lower(t.name)"
    ))
    .bind(user.id)
    .bind(&user.email)
    .fetch_all(&state.app.db)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, name, count)| TagCount {
                id: id.to_string(),
                name,
                count,
            })
            .collect(),
    ))
}

/// `GET /quizzes/:id/tags`: the caller's tags on one quiz they can use.
pub async fn get_for_quiz(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> ApiResult<Json<QuizTags>> {
    let id = parse_quiz_id(&id)?;
    load_usable(&state, &user, id).await?;
    let mut conn = state.app.db.acquire().await?;
    Ok(Json(QuizTags {
        tags: tags_on(&mut conn, user.id, id).await?,
    }))
}

/// `PUT /quizzes/:id/tags`: replaces the caller's tags on one quiz they
/// can use. Answers the tags as stored.
pub async fn set_for_quiz(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<QuizTags>,
) -> ApiResult<Json<QuizTags>> {
    let id = parse_quiz_id(&id)?;
    let names = checked(&body.tags)?;
    if names.len() > MAX_TAGS_PER_QUIZ {
        return Err(too_many_on_quiz());
    }
    load_usable(&state, &user, id).await?;
    let mut tx = state.app.db.begin().await?;
    let ids = ensure_tags(&mut tx, user.id, &names)
        .await?
        .ok_or_else(too_many_for_user)?;
    sqlx::query(
        "DELETE FROM quiz_tags qt USING tags t \
         WHERE qt.tag_id = t.id AND t.user_id = $1 AND qt.quiz_id = $2 AND NOT (t.id = ANY($3))",
    )
    .bind(user.id)
    .bind(id)
    .bind(&ids)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO quiz_tags (tag_id, quiz_id) SELECT unnest($1::uuid[]), $2 \
         ON CONFLICT DO NOTHING",
    )
    .bind(&ids)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    drop_unused(&mut tx, user.id).await?;
    let tags = tags_on(&mut tx, user.id, id).await?;
    tx.commit().await?;
    Ok(Json(QuizTags { tags }))
}

fn too_many_for_user() -> AppError {
    AppError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "TOO_MANY_TAGS_TOTAL",
        "you can have at most 200 tags",
    )
}

/// `POST /tags/bulk`: adds and removes the caller's tags on several
/// quizzes they can use, all or nothing.
pub async fn bulk(
    State(state): State<ApiState>,
    user: AuthUser,
    Json(body): Json<BulkTags>,
) -> ApiResult<StatusCode> {
    let add = checked(&body.add)?;
    let remove: Vec<String> = checked(&body.remove)?
        .into_iter()
        .map(|t| t.to_lowercase())
        .collect();
    let mut quizzes: Vec<Uuid> = Vec::new();
    for raw in &body.quiz_ids {
        let id = parse_quiz_id(raw)?;
        if !quizzes.contains(&id) {
            quizzes.push(id);
        }
    }
    if quizzes.len() > MAX_BULK_QUIZZES {
        return Err(AppError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "TOO_MANY_QUIZZES",
            "change at most 100 quizzes at once",
        ));
    }
    if add.len() > MAX_TAGS_PER_QUIZ {
        return Err(too_many_on_quiz());
    }
    for id in &quizzes {
        load_usable(&state, &user, *id).await?;
    }
    let mut tx = state.app.db.begin().await?;
    if !remove.is_empty() {
        sqlx::query(
            "DELETE FROM quiz_tags qt USING tags t \
             WHERE qt.tag_id = t.id AND t.user_id = $1 AND qt.quiz_id = ANY($2) \
               AND lower(t.name) = ANY($3)",
        )
        .bind(user.id)
        .bind(&quizzes)
        .bind(&remove)
        .execute(&mut *tx)
        .await?;
    }
    let ids = ensure_tags(&mut tx, user.id, &add)
        .await?
        .ok_or_else(too_many_for_user)?;
    if !ids.is_empty() {
        sqlx::query(
            "INSERT INTO quiz_tags (tag_id, quiz_id) \
             SELECT t, q FROM unnest($1::uuid[]) t CROSS JOIN unnest($2::uuid[]) q \
             ON CONFLICT DO NOTHING",
        )
        .bind(&ids)
        .bind(&quizzes)
        .execute(&mut *tx)
        .await?;
        if over_quiz_limit(&mut tx, user.id, &quizzes).await? {
            return Err(too_many_on_quiz());
        }
    }
    drop_unused(&mut tx, user.id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

fn parse_tag_id(id: &str) -> ApiResult<Uuid> {
    id.parse().map_err(|_| AppError::not_found("TAG_NOT_FOUND"))
}

/// `PATCH /tags/:id`: renames one of the caller's tags on every quiz.
/// Renaming to the name of another of their tags merges the two.
pub async fn rename(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<RenameTag>,
) -> ApiResult<StatusCode> {
    let id = parse_tag_id(&id)?;
    let name = clean_tag(&body.name).ok_or_else(|| {
        AppError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "BAD_TAG",
            "not a tag name",
        )
    })?;
    let mut tx = state.app.db.begin().await?;
    let mine: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM tags WHERE id = $1 AND user_id = $2)")
            .bind(id)
            .bind(user.id)
            .fetch_one(&mut *tx)
            .await?;
    if !mine {
        return Err(AppError::not_found("TAG_NOT_FOUND"));
    }
    let other: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM tags WHERE user_id = $1 AND lower(name) = lower($2) AND id <> $3",
    )
    .bind(user.id)
    .bind(&name)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    match other {
        Some(into) => {
            sqlx::query(
                "INSERT INTO quiz_tags (tag_id, quiz_id) SELECT $1, quiz_id FROM quiz_tags \
                 WHERE tag_id = $2 ON CONFLICT DO NOTHING",
            )
            .bind(into)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            sqlx::query("DELETE FROM tags WHERE id = $1")
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        None => {
            sqlx::query("UPDATE tags SET name = $2 WHERE id = $1")
                .bind(id)
                .bind(&name)
                .execute(&mut *tx)
                .await?;
        }
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /tags/:id`: takes one of the caller's tags off every quiz.
pub async fn delete(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let id = parse_tag_id(&id)?;
    let gone = sqlx::query("DELETE FROM tags WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&state.app.db)
        .await?
        .rows_affected();
    if gone == 0 {
        return Err(AppError::not_found("TAG_NOT_FOUND"));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// `PUT /quizzes/:id/star`: stars a quiz the caller can use.
pub async fn star(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let id = parse_quiz_id(&id)?;
    load_usable(&state, &user, id).await?;
    sqlx::query("INSERT INTO quiz_stars (user_id, quiz_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(user.id)
        .bind(id)
        .execute(&state.app.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /quizzes/:id/star`. Always works, even once the quiz is gone.
pub async fn unstar(
    State(state): State<ApiState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let id = parse_quiz_id(&id)?;
    sqlx::query("DELETE FROM quiz_stars WHERE user_id = $1 AND quiz_id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&state.app.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod unit {
    use super::ListFilter;

    fn filter(tags: &str, sort: &str) -> ListFilter {
        ListFilter {
            tags: tags.into(),
            sort: sort.into(),
            ..Default::default()
        }
    }

    #[test]
    fn filters_are_checked() {
        let f = filter(" IT001 ,it001,#Midterm,", "").check().ok().unwrap();
        assert_eq!(f.tags, vec!["it001", "midterm"]);
        assert_eq!(f.pattern, "%%");
        assert!(filter("", "title").check().is_ok());
        assert!(filter("", "hosted").check().is_ok());
        assert!(filter("", "random").check().is_err());
        let many = (0..11)
            .map(|i| format!("t{i}"))
            .collect::<Vec<_>>()
            .join(",");
        assert!(filter(&many, "").check().is_err());
        let s = ListFilter {
            q: "50%_off\\".into(),
            ..Default::default()
        };
        assert_eq!(s.check().ok().unwrap().pattern, "%50\\%\\_off\\\\%");
    }
}
