// Creates a Stripe Checkout Session for the whole cart and returns its hosted URL.
// Requires env var: STRIPE_SECRET_KEY (from https://dashboard.stripe.com/apikeys)
const {
  PricingValidationError,
  priceCartForStripe,
} = require("../lib/stripe-pricing.js");
const {
  RequestValidationError,
  normalizeEmail,
} = require("../lib/customer-utils.js");
const { clickIds, normalizeAttribution } = require("../lib/attribution.js");
const { assertDropOpen, dropTestCodeValid } = require("../lib/drop-lock.js");
const {
  LiveStockUnavailableError,
  assertLiveStock,
  createStockStore,
  encodeStockMetadata,
} = require("../lib/live-stock.js");
const { resolvePromo } = require("../lib/promo-codes.js");
const { PROMO_CODES } = require("../../promo.js");
const {
  countryName,
  requireKoreaCustomsCode,
  resolveCheckoutShipping,
} = require("../lib/checkout-shipping.js");

const CHECKOUT_FINGERPRINT_PATTERN = /^v1:[a-f0-9]{64}$/;

// Fixed canonical origin used only when SITE_URL isn't configured. A constant,
// never the client-controllable request Host — so checkout can't be broken by a
// missing env var, and a spoofed Host can't redirect the buyer off-site.
const DEFAULT_SITE_URL = "https://cigcompany.com";

function defaultStripeFactory(secretKey) {
  const Stripe = require("stripe");
  return Stripe(secretKey);
}

function getTrustedItemFields(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return item;
  }

  return {
    productId: item.productId,
    color: item.color,
    size: item.size,
    style: item.style,
    quantity: item.quantity ?? item.qty,
  };
}

function checkoutSiteUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("SITE_URL is not configured.");
  }
  const url = new URL(value);
  if (
    url.protocol !== "https:"
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error("SITE_URL is invalid.");
  }
  return url.href.replace(/\/+$/, "");
}

// Stripe Checkout cart recovery, behind env flags that default OFF (CIG has to OK it):
//   STRIPE_CHECKOUT_RECOVERY=true      -> after_expiration.recovery.enabled on new sessions,
//     so an expired session's checkout.session.expired event carries a 30-day
//     recovery URL (a copy of the cart) for a "still want it?" email. Promo-code
//     entry stays off on recovered sessions (Stripe's default; no discounts until BF).
//   STRIPE_CHECKOUT_PROMO_CONSENT=true -> consent_collection.promotions = "auto", so
//     Stripe's own "Keep me updated" checkbox is shown. Optional: the site already
//     asks for email-list consent before checkout (metadata.marketing_consent), and
//     Stripe's docs say that's enough; only email buyers who opted in either way.
// Nothing here sends an email; the flags only make the recovery link exist.
// Time-limited static codes (promo.js endsAt, e.g. EARLYCIG): the discounted
// price is baked into the session's line items, so a session must not stay
// payable past the code's end. Stripe's default is 24 hours and its minimum is
// 30 minutes, so the session ends at the code's end time, or 31 minutes from
// now if that's sooner. Cart recovery (a 30-day copy of the cart at the
// discounted price) is left off for these sessions. Returns {} otherwise.
const STRIPE_MIN_EXPIRY_SECONDS = 31 * 60;
const STRIPE_DEFAULT_EXPIRY_SECONDS = 24 * 60 * 60;
function promoSessionLimits(promoCode, nowMs) {
  const promo = promoCode ? PROMO_CODES[promoCode] : null;
  const endMs = promo && promo.endsAt != null ? Date.parse(promo.endsAt) : NaN;
  if (!Number.isFinite(endMs)) return {};
  const nowSec = Math.floor(nowMs / 1000);
  const endSec = Math.floor(endMs / 1000);
  if (endSec >= nowSec + STRIPE_DEFAULT_EXPIRY_SECONDS) return { noRecovery: true };
  return { noRecovery: true, expiresAt: Math.max(endSec, nowSec + STRIPE_MIN_EXPIRY_SECONDS) };
}

function envFlag(environment, name) {
  return String((environment && environment[name]) || "").trim().toLowerCase() === "true";
}

function checkoutRecoveryOptions(environment = process.env) {
  const out = {};
  if (envFlag(environment, "STRIPE_CHECKOUT_RECOVERY")) {
    out.after_expiration = { recovery: { enabled: true } };
  }
  if (envFlag(environment, "STRIPE_CHECKOUT_PROMO_CONSENT")) {
    out.consent_collection = { promotions: "auto" };
  }
  return out;
}

function createHandler({
  stripeFactory = defaultStripeFactory,
  promoResolver = resolvePromo,
  stockStoreFactory = createStockStore,
  siteUrl,
  environment = process.env,
  logger = console,
  now = () => Date.now(),
} = {}) {
  return async (event) => {
    if (event.httpMethod !== "POST") {
      return { statusCode: 405, body: "Method Not Allowed" };
    }

    let body;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "Request body must be valid JSON." }),
      };
    }

    try {
      const submittedItems =
        body.items !== undefined ? body.items : body.cart;
      const trustedItems = Array.isArray(submittedItems)
        ? submittedItems.map(getTrustedItemFields)
        : submittedItems;
      const stripe = stripeFactory(environment.STRIPE_SECRET_KEY);
      // Prefer SITE_URL; fall back to the fixed canonical domain (never the
      // client-controllable request Host) so a missing env var can't break
      // checkout while a spoofed Host still can't redirect the buyer off-site.
      const resolvedSiteUrl = checkoutSiteUrl(
        siteUrl || environment.SITE_URL || DEFAULT_SITE_URL,
      );
      const customerEmail =
        body.customer && body.customer.email
          ? normalizeEmail(body.customer.email)
          : undefined;
      // Arcade codes are checked in Supabase against the checkout email.
      const promo = await promoResolver({
        promoCode: body.promoCode,
        email: customerEmail || null,
        now: now(),
      });
      // FW26/27 items can't be bought before DROP_AT (products.js) unless the
      // DROP_TEST_CODE env var is set and sent as dropTestCode.
      assertDropOpen(trustedItems, { dropTestCode: body.dropTestCode, environment, now: now() });
      const pricing = priceCartForStripe(trustedItems, body.promoCode, promo, { now: now() });
      // Backstock masks: refuse if the live Supabase count is lower than asked.
      await assertLiveStock(pricing.stockLines, { stockStoreFactory, logger });
      // Ship-to country is picked on the site before checkout (US by default).
      // Stripe can't vary a rate by country within one session, so the session
      // is locked to that one country with a server-computed flat shipping fee.
      const shipping = resolveCheckoutShipping(pricing, body.shipCountry);
      // South Korea customs code; printful-fulfillment puts it on the Printful order.
      const pccc = requireKoreaCustomsCode(body.customer && body.customer.pccc, shipping.country);
      const marketingConsent =
        !!(body.customer && body.customer.marketingConsent === true);
      const checkoutFingerprint =
        typeof body.checkoutFingerprint === "string"
          && CHECKOUT_FINGERPRINT_PATTERN.test(body.checkoutFingerprint)
          ? body.checkoutFingerprint
          : null;
      if (body.checkoutFingerprint != null && !checkoutFingerprint) {
        throw new RequestValidationError("Checkout fingerprint is invalid.");
      }

      const attribution = normalizeAttribution(body.attribution);
      // Google click ids are not slug tags and are not order columns. Stripe
      // metadata keeps the full id (up to the click-id limit). A bad id is
      // dropped and checkout still starts.
      const adClicks = clickIds(body.attribution);
      const sessionRequest = {
        mode: "payment",
        line_items: pricing.lineItems,
        customer_email: customerEmail,
        metadata: {
          cart_fingerprint: checkoutFingerprint || "",
          marketing_consent: marketingConsent ? "true" : "false",
          promo_code: pricing.promoCode || "",
          // Dollars the code took off the items, in cents ("0" with no code),
          // for BG's promo cost count; stripe-webhook saves it to orders.discount_cents.
          discount_cents: String(pricing.discountCents),
          // Read back by stripe-webhook to decrement live stock once paid.
          ...encodeStockMetadata(pricing.stockLines),
          // Marketing attribution (?src= / utm_*), only keys that were present.
          // stripe-webhook copies the slug tags onto public.orders. Click ids
          // stay on this session (and the PaymentIntent) only.
          ...attribution,
          ...adClicks,
        },
        shipping_address_collection: { allowed_countries: [shipping.country] },
        // Paid buyers land on the on-site confirmation. That page asks Stripe
        // whether this session is paid before it empties the bag. Backing out
        // of Checkout returns to the shop and leaves the bag alone.
        success_url: `${resolvedSiteUrl}/order-confirmed.html?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${resolvedSiteUrl}/?checkout=cancelled`,
      };
      // Abandoned-checkout recovery (off unless CIG turns it on; see checkoutRecoveryOptions).
      // Session metadata isn't copied to the PaymentIntent, so a code order
      // also tags the payment itself (Stripe Payments list and exports).
      // Attribution is copied the same way when the buyer arrived with tags.
      const paymentMetadata = {};
      if (pricing.promoCode) {
        paymentMetadata.promo_code = pricing.promoCode;
        paymentMetadata.discount_cents = String(pricing.discountCents);
      }
      Object.assign(paymentMetadata, attribution, adClicks);
      if (Object.keys(paymentMetadata).length) {
        sessionRequest.payment_intent_data = { metadata: paymentMetadata };
      }
      Object.assign(sessionRequest, checkoutRecoveryOptions(environment));
      const promoLimits = promoSessionLimits(pricing.promoCode, now());
      if (promoLimits.noRecovery) delete sessionRequest.after_expiration;
      if (promoLimits.expiresAt) sessionRequest.expires_at = promoLimits.expiresAt;
      // Flag CIG's pre-launch test order so it's easy to spot in Stripe.
      if (dropTestCodeValid(body.dropTestCode, environment)) sessionRequest.metadata.drop_test = "true";
      if (shipping.country === "US" && shipping.shippingCents > 0) {
        // A US shipping charge from shipping-rates.js. US shipping is free for
        // everything now (masks too, CIG 2026-11-01), so this doesn't run; kept
        // in case a US fee ever comes back.
        sessionRequest.metadata.shipping_cents = String(shipping.shippingCents);
        sessionRequest.shipping_options = [{
          shipping_rate_data: {
            type: "fixed_amount",
            fixed_amount: { amount: shipping.shippingCents, currency: "usd" },
            display_name: "US shipping (mask order)",
          },
        }];
      } else if (shipping.country !== "US") {
        sessionRequest.metadata.ship_country = shipping.country;
        sessionRequest.metadata.shipping_cents = String(shipping.shippingCents);
        if (pccc) sessionRequest.metadata.pccc = pccc;
        sessionRequest.shipping_options = [{
          shipping_rate_data: {
            type: "fixed_amount",
            fixed_amount: { amount: shipping.shippingCents, currency: "usd" },
            display_name: `Standard shipping to ${countryName(shipping.country)}`,
          },
        }];
      }
      const session = await stripe.checkout.sessions.create(sessionRequest);

      return {
        statusCode: 200,
        body: JSON.stringify({ url: session.url }),
      };
    } catch (err) {
      if (err instanceof LiveStockUnavailableError) {
        return { statusCode: 503, body: JSON.stringify({ error: err.message }) };
      }
      if (
        err instanceof PricingValidationError
        || err instanceof RequestValidationError
      ) {
        return {
          statusCode: 400,
          body: JSON.stringify({ error: err.message }),
        };
      }

      logger.error("Stripe checkout session failed.", err);
      return {
        statusCode: 500,
        body: JSON.stringify({ error: "Checkout could not be started." }),
      };
    }
  };
}

const handler = createHandler();

module.exports = {
  promoSessionLimits,
  checkoutRecoveryOptions,
  checkoutSiteUrl,
  createHandler,
  handler,
};
