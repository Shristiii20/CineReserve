-- 010: Record which sales channel a booking was made through (online or box office),
-- reusing the channel type from migration 009.
--
-- A box-office booking's customer is a walk-in with no account: the staff member's id sits
-- in user_id. (Walk-in name/phone columns will arrive with the box-office module.)

ALTER TABLE bookings ADD COLUMN channel hold_channel NOT NULL DEFAULT 'ONLINE';