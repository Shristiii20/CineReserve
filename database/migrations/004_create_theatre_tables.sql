-- 004: Cities, theatres, screens, seat categories and the physical seats.

CREATE TYPE approval_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE screen_format   AS ENUM ('2D', '3D', 'IMAX', '4DX', 'DOLBY_CINEMA');

-- ---------------------------------------------------------------------
-- cities
-- ---------------------------------------------------------------------
CREATE TABLE cities (
  id     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name   VARCHAR(100) NOT NULL,
  state  VARCHAR(100) NOT NULL,
  CONSTRAINT cities_name_state_key UNIQUE (name, state)
);

-- ---------------------------------------------------------------------
-- theatres
-- ---------------------------------------------------------------------
CREATE TABLE theatres (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- RESTRICT: you cannot delete a user who still owns theatres.
  owner_id        BIGINT          NOT NULL REFERENCES users(id)  ON DELETE RESTRICT,
  city_id         INTEGER         NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  name            VARCHAR(150)    NOT NULL,
  address         TEXT            NOT NULL,
  amenities       TEXT[]          NOT NULL DEFAULT '{}',        -- e.g. {'Parking','Food Court'}
  -- Operating hours. Closing time may be after midnight, so no opens < closes check.
  opens_at        TIME            NOT NULL DEFAULT '09:00',
  closes_at       TIME            NOT NULL DEFAULT '23:59',
  approval_status approval_status NOT NULL DEFAULT 'PENDING',   -- admin must approve
  is_active       BOOLEAN         NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),

  CONSTRAINT theatres_city_name_key UNIQUE (city_id, name)
);

CREATE TRIGGER trg_theatres_updated_at
  BEFORE UPDATE ON theatres
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX idx_theatres_owner ON theatres (owner_id);
-- (city_id is already covered by the leading column of theatres_city_name_key)

-- ---------------------------------------------------------------------
-- screens
-- ---------------------------------------------------------------------
CREATE TABLE screens (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  theatre_id       BIGINT        NOT NULL REFERENCES theatres(id) ON DELETE CASCADE,
  name             VARCHAR(50)   NOT NULL,
  format           screen_format NOT NULL DEFAULT '2D',
  -- Total physical seats. Kept in sync with the seats table by the layout service.
  capacity         INTEGER       NOT NULL DEFAULT 0,
  -- Minutes needed to clean the screen between shows (used by the scheduler in 2C).
  cleaning_minutes SMALLINT      NOT NULL DEFAULT 20,
  is_active        BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  CONSTRAINT screens_theatre_name_key   UNIQUE (theatre_id, name),
  CONSTRAINT screens_capacity_check     CHECK (capacity >= 0),
  CONSTRAINT screens_cleaning_check     CHECK (cleaning_minutes BETWEEN 0 AND 120)
);

CREATE TRIGGER trg_screens_updated_at
  BEFORE UPDATE ON screens
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- seat_categories  (global defaults; money is stored as integer PAISE)
-- ---------------------------------------------------------------------
CREATE TABLE seat_categories (
  id               SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name             VARCHAR(30) NOT NULL,
  base_price_paise INTEGER     NOT NULL,   -- 15000 paise = Rs 150.00

  CONSTRAINT seat_categories_name_key  UNIQUE (name),
  CONSTRAINT seat_categories_price_check CHECK (base_price_paise > 0)
);

-- ---------------------------------------------------------------------
-- seats  (the PERMANENT physical layout of a screen)
-- ---------------------------------------------------------------------
-- Per-show availability lives in show_seats (Step 2C), not here.
CREATE TABLE seats (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  screen_id     BIGINT      NOT NULL REFERENCES screens(id)         ON DELETE CASCADE,
  row_label     VARCHAR(3)  NOT NULL,       -- 'A', 'B', ... 'AA'
  seat_number   SMALLINT    NOT NULL,       -- the number printed on the seat
  -- Horizontal position in the grid. It differs from seat_number when there is an aisle:
  -- numbers 1..5 | aisle | 6..10 sit at grid columns 1..5 | (6 is empty) | 7..11.
  -- Two seats are "adjacent" only if their grid_column values are consecutive.
  grid_column   SMALLINT    NOT NULL,
  category_id   SMALLINT    NOT NULL REFERENCES seat_categories(id) ON DELETE RESTRICT,
  is_accessible BOOLEAN     NOT NULL DEFAULT FALSE,   -- wheelchair-accessible seat
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,    -- FALSE = damaged / disabled

  CONSTRAINT seats_screen_row_number_key UNIQUE (screen_id, row_label, seat_number),
  CONSTRAINT seats_screen_row_column_key UNIQUE (screen_id, row_label, grid_column),
  CONSTRAINT seats_row_label_check       CHECK (row_label ~ '^[A-Z]{1,3}$'),
  CONSTRAINT seats_number_check          CHECK (seat_number > 0),
  CONSTRAINT seats_column_check          CHECK (grid_column > 0)
);

CREATE INDEX idx_seats_category ON seats (category_id);