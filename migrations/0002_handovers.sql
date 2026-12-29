-- Something on its way from the page that opened it to the same person's Vault. Locked with a key that only those two
-- pages have. It is given out once, and only for half an hour.
CREATE TABLE handovers (
  id          text PRIMARY KEY,
  link_id     text NOT NULL REFERENCES links (id) ON DELETE CASCADE,
  box         bytea NOT NULL,
  expires_at  timestamptz NOT NULL
);
CREATE INDEX handovers_by_link ON handovers (link_id);
