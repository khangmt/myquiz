//! REST bodies for the quiz editor (design section 6, FR-QZ-01 to 11).

use myquiz_engine::QuestionKind;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// One answer option. Its position in the list is its order on screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct OptionDoc {
    pub text: String,
    pub correct: bool,
    /// Why this option is right or wrong, at most 500 characters. Shown to
    /// the host after the reveal, never to players.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub explanation: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuestionDoc {
    #[serde(rename = "type")]
    pub kind: QuestionKind,
    pub text: String,
    /// An image uploaded with POST /media.
    #[serde(default)]
    pub media_id: Option<String>,
    /// Where to show the image. Filled in by the server; ignored on save.
    #[serde(default)]
    pub media_url: Option<String>,
    /// Markdown for the media area instead of an image, e.g. a fenced C
    /// code block; at most 4000 characters.
    #[serde(default)]
    pub markdown: Option<String>,
    pub time_limit_s: u32,
    /// 0, 1000 or 2000.
    pub points: u32,
    #[serde(default)]
    pub options: Vec<OptionDoc>,
    /// Fill-in-the-blank only, up to 5.
    #[serde(default)]
    pub accepted_answers: Vec<String>,
    #[serde(default)]
    pub ignore_diacritics: bool,
    /// Why the answer is what it is, for the whole question; at most 500
    /// characters. Shown to the host after the reveal, never to players.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub explanation: Option<String>,
}

/// Body of `POST /quizzes` and `PUT /quizzes/:id`: the whole quiz. A draft
/// may be incomplete; publishing checks every rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct SaveQuiz {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub cover_media_id: Option<String>,
    /// "private" (default) or "public".
    #[serde(default = "private")]
    pub visibility: String,
    #[serde(default)]
    pub questions: Vec<QuestionDoc>,
}

fn private() -> String {
    "private".into()
}

/// `GET /quizzes/:id`. Send `version` back as `If-Match` when saving.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuizDoc {
    pub id: String,
    pub title: String,
    pub description: String,
    pub cover_media_id: Option<String>,
    pub cover_media_url: Option<String>,
    pub visibility: String,
    /// "draft" or "published".
    pub status: String,
    pub version: i32,
    /// RFC 3339.
    pub updated_at: String,
    /// When the server deletes the quiz unless it is edited or played
    /// again (FR-QZ-18). RFC 3339.
    pub expires_at: String,
    pub questions: Vec<QuestionDoc>,
}

/// One row of `GET /quizzes`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuizSummary {
    pub id: String,
    pub title: String,
    pub status: String,
    pub visibility: String,
    #[ts(type = "number")]
    pub question_count: i64,
    /// How many people it is shared with by email.
    #[ts(type = "number")]
    pub shared_with: i64,
    pub updated_at: String,
    pub expires_at: String,
    /// The caller's own tags on it, A to Z.
    pub tags: Vec<String>,
    /// Starred by the caller; starred quizzes come first.
    pub starred: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuizPage {
    pub items: Vec<QuizSummary>,
    /// 1-based.
    pub page: u32,
    pub page_size: u32,
    #[ts(type = "number")]
    pub total: i64,
}

/// One rule a quiz breaks, from publish (422 QUIZ_INVALID).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuizProblemDoc {
    /// 0-based question index, or null for the quiz itself.
    pub question: Option<u32>,
    /// e.g. NO_CORRECT_OPTION; the client translates it.
    pub code: String,
}

/// 422 body of `PUT /quizzes/:id` and `POST /quizzes/:id/publish`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuizInvalid {
    pub error: crate::ApiErrorBody,
    pub problems: Vec<QuizProblemDoc>,
}

/// Body of `POST /games`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct CreateGame {
    pub quiz_id: String,
    /// Optional name for this game, e.g. the class ("SE101.A"). 1 to 80
    /// characters; blank means no name.
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct GameCreated {
    pub session_id: String,
    pub pin: String,
    pub join_url: String,
}

/// `GET /games/pin/:pin`, checked before showing the nickname screen.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct PinCheck {
    pub pin: String,
    pub title: String,
    /// The host locked the lobby: new players cannot join.
    pub locked: bool,
    /// The game's look (see `ws::THEMES`), so the avatar picker matches.
    pub theme: String,
}

/// `GET /quizzes/expiring`: quizzes that will be deleted within 3 days,
/// for the warning shown after sign-in (FR-QZ-19).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct ExpiringQuiz {
    pub id: String,
    pub title: String,
    /// RFC 3339.
    pub expires_at: String,
}

/// `GET /config`: settings the web app needs before sign-in.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct ClientConfig {
    /// Origin players open, e.g. http://192.168.1.20:8080. The join page is
    /// `<joinUrl>/join?pin=<pin>`.
    pub join_url: String,
}

/// Response of `POST /media`. Put `id` in a quiz; show `url`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct MediaDoc {
    pub id: String,
    /// e.g. /media/3f9c….webp, served by Caddy.
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub alt_text: Option<String>,
}

/// Response of `POST /quizzes/:id/export`: open `url` to download the zip.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct ExportLink {
    pub url: String,
    /// The link stops working after this time (10 minutes). RFC 3339.
    pub expires_at: String,
}

/// 201 body of `POST /quizzes/import`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct Imported {
    pub quiz_id: String,
}

/// One thing wrong with an uploaded zip.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct ImportProblem {
    /// The file inside the zip, e.g. quiz.json or media/q1.png.
    pub file: String,
    /// 0-based question index, if the problem is in a question.
    pub question: Option<u32>,
    /// The quiz.json field, e.g. timeLimitS.
    pub field: Option<String>,
    /// e.g. MISSING_IMAGE; the client translates it.
    pub problem: String,
}

/// 422 body of `POST /quizzes/import`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct ImportRefused {
    pub error: crate::ApiErrorBody,
    pub errors: Vec<ImportProblem>,
}

/// `GET` and `PUT /quizzes/:id/sharing`: who besides the owner can host or
/// copy the quiz. Only a published quiz is visible to them; only the owner
/// can edit it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuizSharing {
    /// "private" or "public". A public quiz is listed for everyone signed in.
    pub visibility: String,
    /// People it is shared with, lower case. They need not have an account
    /// yet. Up to 100.
    #[serde(default)]
    pub emails: Vec<String>,
}

/// `GET /library?scope=` lists published quizzes: scope "public", or
/// "shared" (other people's, shared with the caller's email).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct LibraryQuiz {
    pub id: String,
    pub title: String,
    pub description: String,
    pub owner_name: String,
    pub cover_media_url: Option<String>,
    #[ts(type = "number")]
    pub question_count: i64,
    /// RFC 3339.
    pub updated_at: String,
    /// The caller's own quiz (listed under Public so they can check it).
    pub mine: bool,
    /// The caller's own tags on it, A to Z. The owner never sees them.
    pub tags: Vec<String>,
    /// Starred by the caller.
    pub starred: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct LibraryPage {
    pub items: Vec<LibraryQuiz>,
    /// 1-based.
    pub page: u32,
    pub page_size: u32,
    #[ts(type = "number")]
    pub total: i64,
}

/// One of the caller's tags, from `GET /tags?scope=`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct TagCount {
    pub id: String,
    pub name: String,
    /// Quizzes in the asked scope that carry it.
    #[ts(type = "number")]
    pub count: i64,
}

/// `PUT /quizzes/:id/tags`: the caller's tags on one quiz, replaced.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct QuizTags {
    pub tags: Vec<String>,
}

/// `POST /tags/bulk`: adds and removes tags on several quizzes at once.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct BulkTags {
    pub quiz_ids: Vec<String>,
    #[serde(default)]
    pub add: Vec<String>,
    #[serde(default)]
    pub remove: Vec<String>,
}

/// `PATCH /tags/:id`: renames a tag everywhere. Renaming to a name already
/// in use merges the two.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../web/src/generated/")]
pub struct RenameTag {
    pub name: String,
}
