-- An explicit keep date (set by an admin): a quiz is kept until the later of
-- last_used_at + RETENTION_DAYS and keep_until. Using the quiz does not shorten it.
ALTER TABLE quizzes ADD COLUMN keep_until timestamptz;
