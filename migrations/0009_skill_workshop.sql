-- The skill workshop (/skills): what it saves, and the skills published from it to Battle Mode.

-- One row per document ("skills/K038", "pieces/P001", "config/elements"). `version` grows with every
-- change, so an open page asks only for what is new; a deleted document stays as a row without data.
CREATE SEQUENCE workshop_version;
CREATE TABLE workshop_docs (
    path       text PRIMARY KEY,
    data       jsonb,
    version    bigint NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX workshop_docs_version_idx ON workshop_docs (version);

-- The version of each skill that games use, laid over the skills built into the engine.
CREATE TABLE published_skills (
    id           text PRIMARY KEY,
    data         jsonb NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    published_by uuid REFERENCES users (id) ON DELETE SET NULL
);

-- Every publish makes a new pack with all published skills. A game keeps the pack it started with, so
-- packs never change. `skills` is a JSON list, kept as text: the server and the arena read the same bytes.
CREATE TABLE skill_packs (
    rev        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    skills     text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
