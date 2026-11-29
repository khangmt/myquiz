-- Personal tags and stars. Each person's tags and stars are their own: they
-- can tag or star their own quizzes and those shared with them or public,
-- and nobody else sees them. Additive, so an older binary still works after
-- a rollback.

CREATE TABLE tags (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 30),
    created_at timestamptz NOT NULL DEFAULT now()
);
-- "IT001" and "it001" are one tag; the first spelling is kept.
CREATE UNIQUE INDEX tags_user_name_key ON tags (user_id, lower(name));

CREATE TABLE quiz_tags (
    tag_id  uuid NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
    quiz_id uuid NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
    PRIMARY KEY (tag_id, quiz_id)
);
CREATE INDEX quiz_tags_quiz_idx ON quiz_tags (quiz_id);

CREATE TABLE quiz_stars (
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    quiz_id    uuid NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, quiz_id)
);
CREATE INDEX quiz_stars_quiz_idx ON quiz_stars (quiz_id);

-- Search matches the description too, not only the title.
CREATE INDEX quizzes_description_trgm_idx ON quizzes USING gin (description gin_trgm_ops);

-- "Last hosted" sort: when the caller last hosted each quiz.
CREATE INDEX game_sessions_host_quiz_idx ON game_sessions (host_id, quiz_id, created_at DESC);
