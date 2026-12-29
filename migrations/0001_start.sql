-- Envi Send. Nothing here can open a send: the key is in the link, after the #, and never reaches a server.

CREATE TABLE senders (
  id          text PRIMARY KEY,               -- from Envi Auth
  email       text NOT NULL,
  -- Counted here and not from sends, so deleting a send doesn't give another one today.
  day         date NOT NULL DEFAULT current_date,
  sent        int  NOT NULL DEFAULT 0,
  blocked_at  timestamptz,                    -- for abuse; closes every link of this person
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sends (
  id             uuid PRIMARY KEY,            -- also the name of its locked box in R2
  owner_id       text NOT NULL REFERENCES senders (id) ON DELETE CASCADE,
  label          text NOT NULL,               -- we can read this one, and the page says so
  kind           text NOT NULL CHECK (kind IN ('text', 'login', 'env', 'file')),
  mode           text NOT NULL CHECK (mode IN ('private', 'open')),
  size_bytes     bigint NOT NULL,
  meta           bytea NOT NULL,              -- a file's name and type, locked
  max_opens      int CHECK (max_opens > 0),   -- for each recipient if private, in total if open
  opens          int NOT NULL DEFAULT 0,      -- only used if open
  expires_at     timestamptz NOT NULL,
  finished_at    timestamptz,                 -- the box is stored and the link works
  cancelled_at   timestamptz,
  turned_off_at  timestamptz,                 -- by Envi, after a report
  purged_at      timestamptz,                 -- the box is gone
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (mode = 'private' OR kind IN ('text', 'file')),
  CHECK (mode = 'open' OR max_opens IS NOT NULL)
);
CREATE INDEX sends_by_owner ON sends (owner_id, created_at DESC);
CREATE INDEX sends_to_purge ON sends (expires_at) WHERE purged_at IS NULL;

CREATE TABLE links (
  id           text PRIMARY KEY,
  send_id      uuid NOT NULL REFERENCES sends (id) ON DELETE CASCADE,
  wrapped_key  bytea NOT NULL,                -- the content key, locked with the secret in the link
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_live_link ON links (send_id) WHERE revoked_at IS NULL;

CREATE TABLE recipients (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  send_id     uuid NOT NULL REFERENCES sends (id) ON DELETE CASCADE,
  email       text NOT NULL CHECK (email = lower(email)),
  opens       int NOT NULL DEFAULT 0,
  locked_at   timestamptz,                    -- after too many wrong codes
  cleared_at  timestamptz,                    -- wrong codes before this don't count any more
  UNIQUE (send_id, email)
);

-- An emailed code. An email that isn't a recipient gets a row as well, with a code that nobody is sent.
CREATE TABLE challenges (
  id            uuid PRIMARY KEY,
  link_id       text NOT NULL REFERENCES links (id) ON DELETE CASCADE,
  send_id       uuid NOT NULL REFERENCES sends (id) ON DELETE CASCADE,
  recipient_id  uuid REFERENCES recipients (id) ON DELETE CASCADE,
  email_tag     bytea NOT NULL,               -- a keyed fingerprint of what was typed, so tries count for any email
  code_hash     bytea NOT NULL,
  attempts      int NOT NULL DEFAULT 0,
  used_at       timestamptz,
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX challenges_by_email ON challenges (send_id, email_tag, created_at DESC);

-- The email is verified: ten minutes to press Reveal.
CREATE TABLE grants (
  token_hash    bytea PRIMARY KEY,
  link_id       text NOT NULL REFERENCES links (id) ON DELETE CASCADE,
  recipient_id  uuid NOT NULL REFERENCES recipients (id) ON DELETE CASCADE,
  expires_at    timestamptz NOT NULL
);

-- One counted open: ten minutes to download, and to try again.
CREATE TABLE views (
  token_hash    bytea PRIMARY KEY,
  link_id       text NOT NULL REFERENCES links (id) ON DELETE CASCADE,
  recipient_id  uuid REFERENCES recipients (id) ON DELETE CASCADE,
  expires_at    timestamptz NOT NULL
);
CREATE INDEX views_by_link ON views (link_id);

CREATE TABLE events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  send_id       uuid NOT NULL REFERENCES sends (id) ON DELETE CASCADE,
  recipient_id  uuid REFERENCES recipients (id) ON DELETE SET NULL,
  type          text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_by_send ON events (send_id, id DESC);

-- Never shown to the sender.
CREATE TABLE reports (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  send_id     uuid REFERENCES sends (id) ON DELETE SET NULL,
  link_id     text NOT NULL,
  owner_id    text NOT NULL,
  reason      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
