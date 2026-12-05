// Creates a PayPal order for the whole cart and returns the approval URL.
// Prices come from products.js on the server (browser prices are ignored).
// After approval PayPal returns the buyer to paypal-capture, which captures the
// payment; paypal-webhook is the signed backup if the buyer never comes back.
// Requires env vars: PAYPAL_CLIENT_ID, PAYPAL_SECRET, and PAYPAL_ENABLED=true.
// Without PAYPAL_ENABLED=true this refuses new orders (the account can be
// shut down while the keys are still set). paypal-capture and paypal-webhook
// do not check the flag.
// (from https://developer.paypal.com/dashboard/applications — use Live keys once you're ready to go live, Sandbox keys to test)
// Optional: PAYPAL_API_BASE — defaults to live API. Set to https://api-m.sandbox.paypal.com while testing.
const {
  PricingValidationError,
  priceCartForStripe,
} = require("../lib/stripe-pricing.js");
const { buildPayPalOrder, createPayPalClient } = require("../lib/paypal.js");
const { checkoutSiteUrl, trustedCartItems } = require("../lib/checkout-request.js");
const { RequestValidationError, normalizeEmail } = require("../lib/customer-utils.js");
const { assertDropOpen, dropTestCodeValid } = require("../lib/drop-lock.js");
const { normalizePccc } = require("../../shipping-rates.js");
const { resolvePromo } = require("../lib/promo-codes.js");
const { requireKoreaCustomsCode, resolveCheckoutShipping } = require("../lib/checkout-shipping.js");
const { assertPodAllowedWithoutCard } = require("../lib/pod-payment.js");
const { LiveStockUnavailableError, assertLiveStock, createStockStore } = require("../lib/live-stock.js");
const { PAYPAL_DISABLED_MESSAGE, paypalCheckoutEnabled } = require("../lib/paypal-switch.js");

function createHandler({
  paypalFactory = createPayPalClient,
  promoResolver = resolvePromo,
  stockStoreFactory = createStockStore,
  environment = process.env,
  logger = console,
  now = () => Date.now(),
} = {}) {
  return async (event) => {
    if (event.httpMethod !== "POST") {
      return { statusCode: 405, body: "Method Not Allowed" };
    }
    // New orders only. Capture and the webhook stay up for orders already
    // approved, even while this is off (PAYPAL_ENABLED in paypal-switch.js).
    if (!paypalCheckoutEnabled(environment)) {
      return {
        statusCode: 503,
        headers: { "Cache-Control": "no-store" },
        body: JSON.stringify({ error: PAYPAL_DISABLED_MESSAGE }),
      };
    }
    try {
      const body = JSON.parse(event.body || "{}");
      // FW26/27 items can't be bought before DROP_AT (products.js) unless the
      // DROP_TEST_CODE env var is set and sent as dropTestCode.
      assertDropOpen(trustedCartItems(body), { dropTestCode: body.dropTestCode, environment, now: now() });
      // Made-to-order items: allowed on PayPal while POD_CARD_ONLY (products.js)
      // is false (CIG 10/22); captured orders become Printful drafts.
      assertPodAllowedWithoutCard(trustedCartItems(body));
      // Arcade codes must belong to the email entered on the site.
      const email = body.customer && body.customer.email ? normalizeEmail(body.customer.email) : null;
      const promo = await promoResolver({ promoCode: body.promoCode, email, now: now() });
      const pricing = priceCartForStripe(trustedCartItems(body), body.promoCode, promo, { now: now() });
      // Backstock masks: refuse if the live Supabase count is lower than asked.
      await assertLiveStock(pricing.stockLines, { stockStoreFactory, logger });
      // Shipping is priced for the country picked on the site (shipping-rates.js);
      // paypal-capture refuses to capture if PayPal's address is elsewhere.
      const shipping = resolveCheckoutShipping(pricing, body.shipCountry);
      requireKoreaCustomsCode(body.customer && body.customer.pccc, shipping.country);
      const siteUrl = checkoutSiteUrl(environment.SITE_URL);
      const order = await paypalFactory({ environment }).createOrder(
        buildPayPalOrder(pricing, {
          siteUrl,
          marketingConsent: !!(body.customer && body.customer.marketingConsent === true),
          shipping,
          pccc: shipping.country === "KR" ? normalizePccc(body.customer && body.customer.pccc) : null,
          dropTest: dropTestCodeValid(body.dropTestCode, environment),
          attribution: body.attribution,
        }),
      );

      const approveLink = (order.links || []).find((l) => l.rel === "approve" || l.rel === "payer-action");
      if (!approveLink) throw new Error("PayPal did not return an approval link");
      return { statusCode: 200, body: JSON.stringify({ url: approveLink.href }) };
    } catch (err) {
      if (err instanceof LiveStockUnavailableError) {
        return { statusCode: 503, body: JSON.stringify({ error: err.message }) };
      }
      if (
        err instanceof PricingValidationError
        || err instanceof RequestValidationError
        || err instanceof SyntaxError
      ) {
        return { statusCode: 400, body: JSON.stringify({ error: err.message }) };
      }
      logger.error("PayPal order creation failed.", { error: err && err.name });
      return { statusCode: 500, body: JSON.stringify({ error: "PayPal checkout could not be started." }) };
    }
  };
}

const handler = createHandler();

module.exports = { createHandler, handler };
