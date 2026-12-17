-- 007: Notifications, audit log, idempotency keys, outbox and pricing rules.

-- ---------------------------------------------------------------------
-- notifications  (in-app notifications for customers)
-- ---------------------------------------------------------------------
CREATE TABLE notifications (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT       NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        VARCHAR(50)  NOT NULL,                 -- e.g. BOOKING_CONFIRMED
  title       VARCHAR(150) NOT NULL,
  body        TEXT         NOT NULL,
  data        JSONB        NOT NULL DEFAULT '{}'::jsonb,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user   ON notifications (user_id, created_at DESC);
CREATE INDEX idx_notifications_unread ON notifications (user_id) WHERE read_at IS NULL;

-- ---------------------------------------------------------------------
-- audit_logs  (append-only history of administrative actions)
-- ---------------------------------------------------------------------
CREATE TABLE audit_logs (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id     BIGINT       REFERENCES users(id) ON DELETE SET NULL,   -- keep the log if a user is removed
  action       VARCHAR(80)  NOT NULL,                -- e.g. THEATRE_APPROVED
  entity_type  VARCHAR(50)  NOT NULL,                -- e.g. theatre
  entity_id    VARCHAR(64),
  details      JSONB        NOT NULL DEFAULT '{}'::jsonb,
  ip_address   INET,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_entity ON audit_logs (entity_type, entity_id);
CREATE INDEX idx_audit_logs_actor  ON audit_logs (actor_id, created_at DESC);

-- An audit log you can edit is worthless, so the database refuses UPDATE and DELETE.
CREATE OR REPLACE FUNCTION reject_modification()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION reject_modification();

-- ---------------------------------------------------------------------
-- idempotency_keys  (safe retries for POST requests such as "create payment order")
-- ---------------------------------------------------------------------
CREATE TABLE idempotency_keys (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT       NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(100) NOT NULL,             -- value of the Idempotency-Key header
  endpoint        VARCHAR(120) NOT NULL,             -- e.g. 'POST /api/payments/orders'
  -- SHA-256 fingerprint of the request body. The same key re-used with a DIFFERENT body
  -- is a client bug and gets rejected.
  request_hash    VARCHAR(64)  NOT NULL,
  status          VARCHAR(12)  NOT NULL DEFAULT 'IN_PROGRESS',
  response_status SMALLINT,                          -- saved response, replayed on retries
  response_body   JSONB,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  expires_at      TIMESTAMPTZ  NOT NULL,

  CONSTRAINT idempotency_keys_user_key_uq     UNIQUE (user_id, idempotency_key),
  CONSTRAINT idempotency_keys_status_check    CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  CONSTRAINT idempotency_keys_hash_length     CHECK (char_length(request_hash) = 64),
  CONSTRAINT idempotency_keys_completed_check CHECK (status <> 'COMPLETED' OR response_status IS NOT NULL)
);

-- A cleanup job deletes expired keys.
CREATE INDEX idx_idempotency_keys_expiry ON idempotency_keys (expires_at);

-- ---------------------------------------------------------------------
-- outbox_events  (transactional outbox: events are saved in the SAME transaction
--                 as the business change, then published by a worker)
-- ---------------------------------------------------------------------
CREATE TABLE outbox_events (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_type VARCHAR(50)  NOT NULL,              -- e.g. booking
  aggregate_id   VARCHAR(64)  NOT NULL,
  event_type     VARCHAR(80)  NOT NULL,              -- e.g. booking.confirmed
  payload        JSONB        NOT NULL,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),   -- supports retry with backoff
  attempts       SMALLINT     NOT NULL DEFAULT 0,
  last_error     TEXT,
  published_at   TIMESTAMPTZ,

  CONSTRAINT outbox_events_attempts_check CHECK (attempts >= 0)
);

-- The outbox worker only ever reads unpublished rows, so this index stays tiny.
CREATE INDEX idx_outbox_pending ON outbox_events (next_attempt_at) WHERE published_at IS NULL;

-- ---------------------------------------------------------------------
-- pricing_rules  (configuration for the dynamic pricing engine, built in V3)
-- ---------------------------------------------------------------------
-- Each row says: "when the input value falls in [range_min, range_max), multiply by X".
--   OCCUPANCY      input = percentage of seats taken (0-100)
--   DAY_OF_WEEK    input = ISO weekday (1 = Monday ... 7 = Sunday)
--   TIME_OF_DAY    input = hour of show start in IST (0-23)
--   MAX_MULTIPLIER price cap: the final price never exceeds base price x multiplier
CREATE TABLE pricing_rules (
  id         SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_type  TEXT          NOT NULL,
  label      VARCHAR(60)   NOT NULL,
  range_min  NUMERIC(6,2),
  range_max  NUMERIC(6,2),
  multiplier NUMERIC(4,2)  NOT NULL,
  is_active  BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  CONSTRAINT pricing_rules_type_label_key UNIQUE (rule_type, label),
  CONSTRAINT pricing_rules_type_check
    CHECK (rule_type IN ('OCCUPANCY', 'DAY_OF_WEEK', 'TIME_OF_DAY', 'MAX_MULTIPLIER')),
  CONSTRAINT pricing_rules_multiplier_check CHECK (multiplier > 0 AND multiplier <= 5),
  -- Range rules need both ends (max > min); the price cap has no range.
  CONSTRAINT pricing_rules_range_check CHECK (
    (rule_type = 'MAX_MULTIPLIER' AND range_min IS NULL AND range_max IS NULL)
    OR
    (rule_type <> 'MAX_MULTIPLIER' AND range_min IS NOT NULL AND range_max IS NOT NULL AND range_max > range_min)
  ),
  -- Active rules of the same type must not overlap, otherwise one input could match two
  -- multipliers. Same technique as shows_no_overlap, with numeric ranges.
  CONSTRAINT pricing_rules_no_overlap
    EXCLUDE USING gist (
      rule_type WITH =,
      numrange(range_min, range_max) WITH &&
    )
    WHERE (is_active AND range_min IS NOT NULL)
);

CREATE TRIGGER trg_pricing_rules_updated_at
  BEFORE UPDATE ON pricing_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();