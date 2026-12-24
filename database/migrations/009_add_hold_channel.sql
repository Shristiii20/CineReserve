-- 009: Sales channels for seat holds.
--
-- ONE reservation engine serves every way of selling a ticket. A hold records WHICH
-- channel created it, so channel-specific rules (hold time, seat limits, one-hold-per-user)
-- can live in configuration instead of being copied into separate code paths.
--
--   ONLINE      a customer on the website. user_id = the customer.
--   BOX_OFFICE  a staff member at the counter. user_id = the staff member (the walk-in
--               customer has no account).

CREATE TYPE hold_channel AS ENUM ('ONLINE', 'BOX_OFFICE');

ALTER TABLE seat_holds ADD COLUMN channel hold_channel NOT NULL DEFAULT 'ONLINE';

-- The "one active hold per user per show" rule (migration 005) stops an ONLINE customer
-- from hoarding seats. It must NOT apply to a box-office operator, who serves one walk-in
-- customer after another and may have several holds open. So the rule becomes online-only.
DROP INDEX uq_seat_holds_active_user_show;

CREATE UNIQUE INDEX uq_seat_holds_active_online_user_show
  ON seat_holds (user_id, show_id)
  WHERE status = 'ACTIVE' AND channel = 'ONLINE';