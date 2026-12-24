// Rules that differ per SALES CHANNEL, written as DATA.
//
// The reservation engine has no "if (channel === 'BOX_OFFICE')" branches scattered through
// it. It looks up the channel's policy here. A new channel (a mobile app, a partner API)
// is a new entry, not a new copy of the locking logic.

const CHANNEL_POLICIES = Object.freeze({
  ONLINE: Object.freeze({
    holdTtlSeconds: 300,              // a customer has 5 minutes to pay
    maxSeatsPerHold: 10,
    salesCloseMinutesBeforeStart: 10, // online sales stop 10 minutes before the show
    // A customer has at most ONE active hold per show; choosing different seats replaces it.
    // (Backed by the partial unique index from migration 009.)
    replaceExistingHold: true,
  }),

  BOX_OFFICE: Object.freeze({
    holdTtlSeconds: 180,              // the counter is face to face: payment is quick
    maxSeatsPerHold: 20,              // big family and group bookings
    salesCloseMinutesBeforeStart: 0,  // the counter sells until the show starts
    // An operator serves customer after customer, so holds never replace each other.
    replaceExistingHold: false,
  }),
});

module.exports = { CHANNEL_POLICIES };