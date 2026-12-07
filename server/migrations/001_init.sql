-- Schéma du classement. Appliqué une seule fois (table schema_migrations).
CREATE TABLE players (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- pseudo public tel qu'affiché ; pseudo_key = minuscule, unique (pas de doublon par la casse)
  pseudo      text NOT NULL CHECK (pseudo ~ '^[A-Za-z0-9_-]{3,16}$'),
  pseudo_key  text NOT NULL UNIQUE,
  -- SECRET : seul le haché SHA-256 du jeton d'appareil est stocké, jamais renvoyé par l'API
  secret_hash bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id     uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  rules_version text NOT NULL,
  seed          bigint NOT NULL CHECK (seed >= 0 AND seed < 4294967296),
  issued_at     timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'issued'
                CHECK (status IN ('issued', 'submitted', 'rejected', 'expired')),
  submitted_at  timestamptz,
  score         integer CHECK (score >= 0),
  tap_count     integer,
  reject_reason text
);
CREATE INDEX runs_player_issued_idx ON runs (player_id, issued_at DESC);

CREATE TABLE best_scores (
  player_id     uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  rules_version text NOT NULL,
  best          integer NOT NULL CHECK (best >= 0),
  run_id        uuid NOT NULL REFERENCES runs(id),
  achieved_at   timestamptz NOT NULL,
  PRIMARY KEY (player_id, rules_version)
);
CREATE INDEX best_scores_rank_idx ON best_scores (rules_version, best DESC, achieved_at ASC);
