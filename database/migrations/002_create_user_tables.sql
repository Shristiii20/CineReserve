-- 002: Users and authentication tables.

-- Fixed set of roles for RBAC. An ENUM stops invalid roles at the database level.
CREATE TYPE user_role AS ENUM ('CUSTOMER', 'THEATRE_OWNER', 'ADMIN', 'TICKET_INSPECTOR');

-- ---------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name              VARCHAR(100) NOT NULL,
  email             CITEXT       NOT NULL,
  password_hash     TEXT         NOT NULL,          -- bcrypt hash, NEVER the password
  role              user_role    NOT NULL DEFAULT 'CUSTOMER',
  phone             VARCHAR(20),
  is_email_verified BOOLEAN      NOT NULL DEFAULT FALSE,
  is_active         BOOLEAN      NOT NULL DEFAULT TRUE,   -- soft-disable instead of deleting
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  CONSTRAINT users_email_key          UNIQUE (email),
  CONSTRAINT users_name_length_check  CHECK (char_length(btrim(name)) >= 2),
  CONSTRAINT users_email_format_check CHECK (email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- refresh_tokens (supports rotation + "logout from all devices")
-- ---------------------------------------------------------------------
-- We store only a SHA-256 hash of each token. If the table leaks, the attacker
-- still cannot use the tokens.
-- family_id groups all tokens descended from one login. If an already-used
-- token is presented again (theft), we revoke the whole family.
CREATE TABLE refresh_tokens (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id   UUID        NOT NULL,
  token_hash  VARCHAR(64) NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT refresh_tokens_hash_key     UNIQUE (token_hash),
  CONSTRAINT refresh_tokens_hash_length  CHECK (char_length(token_hash) = 64),
  CONSTRAINT refresh_tokens_expiry_check CHECK (expires_at > created_at)
);

-- PostgreSQL does NOT auto-index foreign keys, so we add these ourselves.
CREATE INDEX idx_refresh_tokens_user   ON refresh_tokens (user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens (family_id);

-- ---------------------------------------------------------------------
-- password_resets
-- ---------------------------------------------------------------------
CREATE TABLE password_resets (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(64) NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,                      -- set once, so a link works only one time
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT password_resets_hash_key     UNIQUE (token_hash),
  CONSTRAINT password_resets_hash_length  CHECK (char_length(token_hash) = 64),
  CONSTRAINT password_resets_expiry_check CHECK (expires_at > created_at)
);

CREATE INDEX idx_password_resets_user ON password_resets (user_id);

-- ---------------------------------------------------------------------
-- email_verifications
-- ---------------------------------------------------------------------
CREATE TABLE email_verifications (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(64) NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT email_verifications_hash_key     UNIQUE (token_hash),
  CONSTRAINT email_verifications_hash_length  CHECK (char_length(token_hash) = 64),
  CONSTRAINT email_verifications_expiry_check CHECK (expires_at > created_at)
);

CREATE INDEX idx_email_verifications_user ON email_verifications (user_id);