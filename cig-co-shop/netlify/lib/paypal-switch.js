// New PayPal checkouts. Off unless PAYPAL_ENABLED is exactly "true"
// (unset, empty, "false", "1", and anything else are off). Keys can still
// be present: a shut-down PayPal account must not take new orders.
// paypal-capture.js and paypal-webhook.js do not use this switch. They keep
// recording orders that were already approved.
const PAYPAL_DISABLED_MESSAGE =
  "PayPal checkout isn't available right now. Please pay by card.";

function paypalCheckoutEnabled(environment = process.env) {
  const flag = environment && environment.PAYPAL_ENABLED;
  return String(flag == null ? "" : flag).trim().toLowerCase() === "true";
}

module.exports = { PAYPAL_DISABLED_MESSAGE, paypalCheckoutEnabled };
