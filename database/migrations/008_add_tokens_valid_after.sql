-- 008: Instant "log out of all devices".
--
-- Access tokens are stateless JWTs, so we can't delete them. Instead we store a
-- timestamp on the user: any access token ISSUED BEFORE this moment is rejected.
-- NULL means "never revoked". The auth middleware already loads the user on every
-- request, so this check costs nothing extra.

ALTER TABLE users ADD COLUMN tokens_valid_after TIMESTAMPTZ;

COMMENT ON COLUMN users.tokens_valid_after IS
  'Access tokens issued before this instant are invalid (set by logout-all / password change).';