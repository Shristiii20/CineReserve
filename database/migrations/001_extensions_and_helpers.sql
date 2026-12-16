-- 001: Extensions and shared helpers.

-- citext: a text type that compares case-insensitively.
-- Used for emails so "Test@x.com" and "test@x.com" are the same user.
CREATE EXTENSION IF NOT EXISTS citext;

-- btree_gist: lets a GiST index handle plain equality (screen_id = ...) together
-- with ranges. We need it in Step 2C for the "no overlapping shows" constraint.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Trigger function that stamps updated_at on every UPDATE,
-- so application code never has to remember to do it.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;