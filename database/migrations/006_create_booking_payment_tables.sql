-- 006: Bookings, payments, refunds and tickets.

-- Booking lifecycle (matches the state machine in the project plan).
CREATE TYPE booking_status AS ENUM (
  'PENDING', 'PAYMENT_PENDING', 'CONFIRMED', 'EXPIRED', 'FAILED',
  'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'REFUND_FAILED', 'COMPLETED'
);

-- Payment status is tracked SEPARATELY from booking status, because the two can
-- temporarily disagree (e.g. money received but the seats were already released).
CREATE TYPE payment_status AS ENUM ('CREATED', 'PAID', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED');
CREATE TYPE refund_status  AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED');

-- ---------------------------------------------------------------------
-- bookings
-- ---------------------------------------------------------------------
CREATE TABLE bookings (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reference          VARCHAR(16)    NOT NULL,        -- human-friendly, e.g. CR-7K2M9QX4
  user_id            BIGINT         NOT NULL REFERENCES users(id)      ON DELETE RESTRICT,
  show_id            BIGINT         NOT NULL REFERENCES shows(id)      ON DELETE RESTRICT,
  hold_id            UUID           NOT NULL REFERENCES seat_holds(id) ON DELETE RESTRICT,
  status             booking_status NOT NULL DEFAULT 'PENDING',
  total_amount_paise INTEGER        NOT NULL,        -- server-calculated, in paise
  currency           CHAR(3)        NOT NULL DEFAULT 'INR',
  confirmed_at       TIMESTAMPTZ,
  cancelled_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW(),

  CONSTRAINT bookings_reference_key          UNIQUE (reference),
  -- One hold can produce at most ONE booking.
  CONSTRAINT bookings_hold_key               UNIQUE (hold_id),
  CONSTRAINT bookings_reference_format_check CHECK (reference ~ '^CR-[A-Z0-9]{8}$'),
  CONSTRAINT bookings_total_check            CHECK (total_amount_paise > 0),
  CONSTRAINT bookings_currency_check         CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT bookings_confirmed_at_check     CHECK (status NOT IN ('CONFIRMED', 'COMPLETED') OR confirmed_at IS NOT NULL)
);

CREATE TRIGGER trg_bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "My bookings, newest first"
CREATE INDEX idx_user_bookings   ON bookings (user_id, created_at DESC);
CREATE INDEX idx_bookings_show   ON bookings (show_id);
-- The reconciliation worker looks only at bookings still waiting for payment.
CREATE INDEX idx_bookings_open   ON bookings (created_at) WHERE status IN ('PENDING', 'PAYMENT_PENDING');

-- ---------------------------------------------------------------------
-- booking_items  (one row per seat in a booking)
-- ---------------------------------------------------------------------
CREATE TABLE booking_items (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id   BIGINT  NOT NULL REFERENCES bookings(id)   ON DELETE CASCADE,
  show_seat_id BIGINT  NOT NULL REFERENCES show_seats(id) ON DELETE RESTRICT,
  -- The price the customer was QUOTED. It never changes, even if dynamic pricing later
  -- changes show_seats.price_paise.
  price_paise  INTEGER NOT NULL,

  CONSTRAINT booking_items_booking_seat_key UNIQUE (booking_id, show_seat_id),
  CONSTRAINT booking_items_price_check      CHECK (price_paise >= 0)
);

-- A show seat can appear in many bookings over time (booked, cancelled, booked again),
-- so show_seat_id is deliberately NOT unique on its own.
CREATE INDEX idx_booking_items_show_seat ON booking_items (show_seat_id);

-- ---------------------------------------------------------------------
-- payments
-- ---------------------------------------------------------------------
CREATE TABLE payments (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id         BIGINT         NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  gateway            VARCHAR(20)    NOT NULL DEFAULT 'RAZORPAY',
  gateway_order_id   VARCHAR(64)    NOT NULL,
  gateway_payment_id VARCHAR(64),                   -- NULL until the customer actually pays
  amount_paise       INTEGER        NOT NULL,
  currency           CHAR(3)        NOT NULL DEFAULT 'INR',
  status             payment_status NOT NULL DEFAULT 'CREATED',
  failure_reason     TEXT,
  paid_at            TIMESTAMPTZ,
  created_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW(),

  CONSTRAINT payments_gateway_order_key   UNIQUE (gateway_order_id),
  -- UNIQUE ignores NULLs, so many unpaid rows are fine, but a real payment id can't repeat.
  CONSTRAINT payments_gateway_payment_key UNIQUE (gateway_payment_id),
  CONSTRAINT payments_amount_check        CHECK (amount_paise > 0),
  -- A payment that is PAID (or later refunded) must carry its gateway id and timestamp.
  CONSTRAINT payments_paid_check CHECK (
    status NOT IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
    OR (gateway_payment_id IS NOT NULL AND paid_at IS NOT NULL)
  )
);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Double-charge protection: a booking can have only ONE payment that is not FAILED.
-- A customer may retry after a failure (the failed row drops out of this index),
-- but two live payments for the same booking are impossible.
CREATE UNIQUE INDEX uq_payments_open_per_booking
  ON payments (booking_id)
  WHERE status <> 'FAILED';

CREATE INDEX idx_payments_booking ON payments (booking_id);

-- ---------------------------------------------------------------------
-- payment_events  (every webhook we receive; deduplicates redeliveries)
-- ---------------------------------------------------------------------
CREATE TABLE payment_events (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  gateway_event_id VARCHAR(100) NOT NULL,
  event_type       VARCHAR(60)  NOT NULL,
  payload          JSONB        NOT NULL,           -- raw body, kept for debugging and replay
  received_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  processed_at     TIMESTAMPTZ,                     -- NULL = not processed yet
  processing_error TEXT,

  CONSTRAINT payment_events_event_key UNIQUE (gateway_event_id)
);

CREATE INDEX idx_payment_events_unprocessed ON payment_events (received_at) WHERE processed_at IS NULL;

-- ---------------------------------------------------------------------
-- refunds
-- ---------------------------------------------------------------------
CREATE TABLE refunds (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id        BIGINT        NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  -- Deterministic key such as 'booking-cancel:CR-7K2M9QX4'. Because it is UNIQUE,
  -- cancelling the same booking twice can never create two refunds.
  request_key       VARCHAR(100)  NOT NULL,
  gateway_refund_id VARCHAR(64),
  amount_paise      INTEGER       NOT NULL,
  status            refund_status NOT NULL DEFAULT 'PENDING',
  reason            TEXT,
  attempts          SMALLINT      NOT NULL DEFAULT 0,
  needs_admin_review BOOLEAN      NOT NULL DEFAULT FALSE,   -- set when retries are exhausted
  failure_reason    TEXT,
  processed_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  CONSTRAINT refunds_request_key_key    UNIQUE (request_key),
  CONSTRAINT refunds_gateway_refund_key UNIQUE (gateway_refund_id),
  CONSTRAINT refunds_amount_check       CHECK (amount_paise > 0),
  CONSTRAINT refunds_attempts_check     CHECK (attempts >= 0)
);

CREATE TRIGGER trg_refunds_updated_at
  BEFORE UPDATE ON refunds
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX idx_refunds_payment ON refunds (payment_id);
-- The refund worker polls only unfinished refunds.
CREATE INDEX idx_refunds_open ON refunds (created_at) WHERE status IN ('PENDING', 'PROCESSING');

-- ---------------------------------------------------------------------
-- tickets  (one per confirmed booking; the QR code carries an unguessable token)
-- ---------------------------------------------------------------------
CREATE TABLE tickets (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id    BIGINT      NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  token_hash    VARCHAR(64) NOT NULL,       -- SHA-256 of the token printed in the QR code
  checked_in_at TIMESTAMPTZ,
  checked_in_by BIGINT      REFERENCES users(id) ON DELETE RESTRICT,   -- the inspector
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT tickets_booking_key       UNIQUE (booking_id),
  CONSTRAINT tickets_token_key         UNIQUE (token_hash),
  CONSTRAINT tickets_token_length      CHECK (char_length(token_hash) = 64),
  -- Either both check-in columns are set or neither is.
  CONSTRAINT tickets_check_in_pair     CHECK ((checked_in_at IS NULL) = (checked_in_by IS NULL))
);