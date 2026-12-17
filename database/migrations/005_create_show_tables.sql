-- 005: Shows, seat holds and per-show seat inventory.

CREATE TYPE show_status      AS ENUM ('SCHEDULED', 'CANCELLED', 'COMPLETED');
CREATE TYPE hold_status      AS ENUM ('ACTIVE', 'CONFIRMED', 'EXPIRED', 'RELEASED');
CREATE TYPE show_seat_status AS ENUM ('AVAILABLE', 'HELD', 'BOOKED', 'BLOCKED');

-- ---------------------------------------------------------------------
-- shows
-- ---------------------------------------------------------------------
-- Timeline of one show on a screen (example: 10:00 start, 150 min movie,
-- 15 min interval, 20 min cleaning):
--
--   start_time        10:00
--   end_time          12:45   = start + movie duration + interval
--   blocked_until     13:05   = end_time + screen cleaning time
--
-- The screen is "occupied" from start_time until blocked_until.
-- The format (2D / IMAX / ...) comes from the screen, so it is not repeated here.
CREATE TABLE shows (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movie_id         BIGINT      NOT NULL REFERENCES movies(id)  ON DELETE RESTRICT,
  screen_id        BIGINT      NOT NULL REFERENCES screens(id) ON DELETE RESTRICT,
  language_id      SMALLINT    NOT NULL,
  start_time       TIMESTAMPTZ NOT NULL,
  end_time         TIMESTAMPTZ NOT NULL,
  blocked_until    TIMESTAMPTZ NOT NULL,
  interval_minutes SMALLINT    NOT NULL DEFAULT 15,
  status           show_status NOT NULL DEFAULT 'SCHEDULED',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- A show can only be in a language the movie actually has.
  -- This composite foreign key points at the (movie_id, language_id) primary key
  -- of movie_languages.
  CONSTRAINT shows_movie_language_fkey
    FOREIGN KEY (movie_id, language_id)
    REFERENCES movie_languages (movie_id, language_id)
    ON DELETE RESTRICT,

  CONSTRAINT shows_time_order_check
    CHECK (end_time > start_time AND blocked_until >= end_time),
  CONSTRAINT shows_interval_check
    CHECK (interval_minutes BETWEEN 0 AND 60),

  -- THE IMPORTANT ONE: no two non-cancelled shows may overlap on the same screen.
  -- tstzrange(a, b) is the half-open range [a, b), so a show that starts exactly when
  -- the previous one's blocked_until ends is allowed.
  -- "&&" means "ranges overlap"; "=" on screen_id needs the btree_gist extension (migration 001).
  CONSTRAINT shows_no_overlap
    EXCLUDE USING gist (
      screen_id WITH =,
      tstzrange(start_time, blocked_until) WITH &&
    )
    WHERE (status <> 'CANCELLED')
);

CREATE TRIGGER trg_shows_updated_at
  BEFORE UPDATE ON shows
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "Which shows does this movie have, soonest first?"
CREATE INDEX idx_movie_shows ON shows (movie_id, start_time);
-- The exclusion constraint already created a GiST index on (screen_id, time range),
-- which also serves "what is on this screen at this time?".

-- ---------------------------------------------------------------------
-- seat_holds  (temporary 5-minute reservations)
-- ---------------------------------------------------------------------
-- UUID ids because holds are exposed in URLs (GET /api/holds/:id) and must not be guessable.
CREATE TABLE seat_holds (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  show_id     BIGINT      NOT NULL REFERENCES shows(id) ON DELETE RESTRICT,
  status      hold_status NOT NULL DEFAULT 'ACTIVE',
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT seat_holds_expiry_check CHECK (expires_at > created_at)
);

-- A user may have at most ONE active hold per show (stops seat hoarding).
-- Partial unique index: the rule only applies to rows WHERE status = 'ACTIVE'.
CREATE UNIQUE INDEX uq_seat_holds_active_user_show
  ON seat_holds (user_id, show_id)
  WHERE status = 'ACTIVE';

-- The expiry worker scans "ACTIVE holds whose time has run out".
CREATE INDEX idx_seat_holds_expiry ON seat_holds (expires_at) WHERE status = 'ACTIVE';
CREATE INDEX idx_seat_holds_show   ON seat_holds (show_id);

-- ---------------------------------------------------------------------
-- show_seats  (the inventory the booking engine locks and updates)
-- ---------------------------------------------------------------------
-- One row per (show, physical seat). Seat A1 for the 10 AM show and the 2 PM show
-- are two different rows pointing at the same seats row.
CREATE TABLE show_seats (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  show_id       BIGINT           NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  seat_id       BIGINT           NOT NULL REFERENCES seats(id) ON DELETE RESTRICT,
  -- Price in paise, copied from the seat category when the show is created.
  -- Later changes to category prices never affect existing shows.
  price_paise   INTEGER          NOT NULL,
  status        show_seat_status NOT NULL DEFAULT 'AVAILABLE',
  hold_id       UUID             REFERENCES seat_holds(id) ON DELETE RESTRICT,
  locked_until  TIMESTAMPTZ,     -- when a HELD seat becomes reclaimable

  -- A seat can appear only once per show.
  CONSTRAINT show_seats_show_seat_key UNIQUE (show_id, seat_id),
  CONSTRAINT show_seats_price_check   CHECK (price_paise >= 0),

  -- State invariant: the three columns must always agree with each other.
  --   HELD       -> has a hold and an expiry time
  --   BOOKED     -> keeps the hold it was booked through, no expiry
  --   AVAILABLE / BLOCKED -> no hold, no expiry
  -- Any bug that tries to write an inconsistent combination is rejected by the database.
  CONSTRAINT show_seats_state_check CHECK (
    (status = 'HELD'   AND hold_id IS NOT NULL AND locked_until IS NOT NULL) OR
    (status = 'BOOKED' AND hold_id IS NOT NULL AND locked_until IS NULL)     OR
    (status IN ('AVAILABLE', 'BLOCKED') AND hold_id IS NULL AND locked_until IS NULL)
  )
);

-- Partial indexes: small and fast because they only contain the interesting rows.
-- "Show me the free seats of show X"
CREATE INDEX idx_available_seats ON show_seats (show_id) WHERE status = 'AVAILABLE';
-- "Find held seats whose lock has expired"
CREATE INDEX idx_expired_holds   ON show_seats (locked_until) WHERE status = 'HELD';
-- "Release every seat belonging to this hold"
CREATE INDEX idx_show_seats_hold ON show_seats (hold_id) WHERE hold_id IS NOT NULL;
-- Foreign-key index (PostgreSQL does not create these automatically)
CREATE INDEX idx_show_seats_seat ON show_seats (seat_id);