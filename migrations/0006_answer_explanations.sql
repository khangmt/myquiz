-- The quiz creator can explain why each option is right or wrong, and why
-- the answer is what it is for the whole question. The host sees these after
-- the reveal. Nullable and additive, so an older binary still works after a
-- rollback.
ALTER TABLE questions ADD COLUMN explanation text
    CHECK (explanation IS NULL OR char_length(explanation) <= 500);
ALTER TABLE question_options ADD COLUMN explanation text
    CHECK (explanation IS NULL OR char_length(explanation) <= 500);
