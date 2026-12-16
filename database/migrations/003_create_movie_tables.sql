-- 003: Movie catalogue tables.

CREATE TYPE movie_certification AS ENUM ('U', 'UA', 'A', 'S');
CREATE TYPE movie_status        AS ENUM ('UPCOMING', 'NOW_SHOWING', 'ARCHIVED');

-- ---------------------------------------------------------------------
-- movies
-- ---------------------------------------------------------------------
CREATE TABLE movies (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title            VARCHAR(200)        NOT NULL,
  description      TEXT,
  duration_minutes SMALLINT            NOT NULL,
  release_date     DATE                NOT NULL,
  certification    movie_certification NOT NULL DEFAULT 'UA',
  status           movie_status        NOT NULL DEFAULT 'UPCOMING',
  poster_url       TEXT,
  trailer_url      TEXT,
  -- Cast and crew as a JSON array: [{"name": "...", "role": "Director"}, ...]
  -- JSONB is fine here because we only ever display it, never join or filter on it.
  cast_crew        JSONB               NOT NULL DEFAULT '[]'::jsonb,
  -- Denormalised from `reviews` so "sort by rating" doesn't need an aggregate query
  -- on every page load. The review service keeps these in sync.
  rating_avg       NUMERIC(3,2)        NOT NULL DEFAULT 0,
  rating_count     INTEGER             NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ         NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ         NOT NULL DEFAULT NOW(),

  CONSTRAINT movies_title_release_key    UNIQUE (title, release_date),
  CONSTRAINT movies_title_not_blank      CHECK (char_length(btrim(title)) > 0),
  CONSTRAINT movies_duration_check       CHECK (duration_minutes BETWEEN 1 AND 600),
  CONSTRAINT movies_rating_avg_check     CHECK (rating_avg BETWEEN 0 AND 5),
  CONSTRAINT movies_rating_count_check   CHECK (rating_count >= 0),
  CONSTRAINT movies_cast_crew_is_array   CHECK (jsonb_typeof(cast_crew) = 'array')
);

CREATE TRIGGER trg_movies_updated_at
  BEFORE UPDATE ON movies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "Now showing" / "Upcoming" listings filter by status and sort by release date.
CREATE INDEX idx_movies_status_release ON movies (status, release_date DESC);

-- ---------------------------------------------------------------------
-- genres  (many-to-many with movies)
-- ---------------------------------------------------------------------
CREATE TABLE genres (
  id    SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  VARCHAR(50) NOT NULL,
  CONSTRAINT genres_name_key UNIQUE (name)
);

-- Junction table: the composite primary key (movie_id, genre_id) means a movie
-- cannot be linked to the same genre twice.
CREATE TABLE movie_genres (
  movie_id BIGINT   NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  genre_id SMALLINT NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, genre_id)
);

-- The PK index serves "genres of a movie". This one serves "movies of a genre" (filtering).
CREATE INDEX idx_movie_genres_genre ON movie_genres (genre_id);

-- ---------------------------------------------------------------------
-- languages  (many-to-many with movies)
-- ---------------------------------------------------------------------
CREATE TABLE languages (
  id    SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  VARCHAR(50) NOT NULL,
  CONSTRAINT languages_name_key UNIQUE (name)
);

CREATE TABLE movie_languages (
  movie_id    BIGINT   NOT NULL REFERENCES movies(id)    ON DELETE CASCADE,
  language_id SMALLINT NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, language_id)
);

CREATE INDEX idx_movie_languages_language ON movie_languages (language_id);

-- ---------------------------------------------------------------------
-- reviews  (one review per user per movie)
-- ---------------------------------------------------------------------
CREATE TABLE reviews (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
  movie_id    BIGINT      NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  rating      SMALLINT    NOT NULL,
  review      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT reviews_user_movie_key   UNIQUE (user_id, movie_id),
  CONSTRAINT reviews_rating_range_check CHECK (rating BETWEEN 1 AND 5)
);

CREATE INDEX idx_reviews_movie ON reviews (movie_id, created_at DESC);

-- ---------------------------------------------------------------------
-- watchlists
-- ---------------------------------------------------------------------
CREATE TABLE watchlists (
  user_id     BIGINT      NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
  movie_id    BIGINT      NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, movie_id)
);