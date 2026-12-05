// New PayPal checkouts are off unless PAYPAL_ENABLED=true. Capture and the
// webhook stay on so orders already approved can still be recorded.
require("./legacy-fixture.js");
require("./promo-fixture.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { PAYPAL_DISABLED_MESSAGE, paypalCheckoutEnabled } = require("../netlify/lib/paypal-switch.js");
const { createHandler: createPayPalOrder } = require("../netlify/functions/create-paypal-order.js");
const { createHandler: createPayPalCapture } = require("../netlify/functions/paypal-capture.js");
const { createHandler: createPayPalWebhook } = require("../netlify/functions/paypal-webhook.js");
const { createHandler: createPayPalStatus } = require("../netlify/functions/paypal-status.js");
const { createHandler: createStripeSession } = require("../netlify/functions/create-stripe-session.js");

const quiet = { log() {}, error() {} };
const post = (body) => ({ httpMethod: "POST", headers: {}, body: typeof body === "string" ? body : JSON.stringify(body) });
const pillow = {
  items: [{ productId: "TEST-PILLOW", color: "Red", quantity: 1 }],
  customer: { email: "buyer@example.com" },
  promoCode: "CIG10",
  attribution: { src: "qr", utm_source: "ig" },
};

test("PAYPAL_ENABLED defaults off, including when the old keys are still set", () => {
  assert.equal(paypalCheckoutEnabled({}), false);
  assert.equal(paypalCheckoutEnabled({ PAYPAL_ENABLED: "" }), false);
  assert.equal(paypalCheckoutEnabled({ PAYPAL_ENABLED: "false" }), false);
  assert.equal(paypalCheckoutEnabled({ PAYPAL_ENABLED: "1" }), false);
  assert.equal(paypalCheckoutEnabled({ PAYPAL_ENABLED: "yes" }), false);
  assert.equal(paypalCheckoutEnabled({ PAYPAL_CLIENT_ID: "id", PAYPAL_SECRET: "secret" }), false);
  assert.equal(paypalCheckoutEnabled({ PAYPAL_ENABLED: " true " }), true);
  assert.equal(paypalCheckoutEnabled({ PAYPAL_ENABLED: "TRUE" }), true);
});

test("create-paypal-order refuses every new order while off and does not call PayPal", async () => {
  let called = 0;
  const handler = createPayPalOrder({
    environment: { PAYPAL_CLIENT_ID: "id", PAYPAL_SECRET: "secret", SITE_URL: "https://cigcompany.com" },
    paypalFactory: () => ({ createOrder: async () => { called += 1; return { links: [] }; } }),
    logger: quiet,
  });
  for (const body of [pillow, "{nope", ""]) {
    const response = await handler(post(body));
    assert.equal(response.statusCode, 503);
    assert.equal(JSON.parse(response.body).error, PAYPAL_DISABLED_MESSAGE);
  }
  assert.equal((await handler({ httpMethod: "GET", headers: {}, body: "" })).statusCode, 405);
  assert.equal(called, 0);
});

test("create-paypal-order still starts an order when PAYPAL_ENABLED=true", async () => {
  let sent = null;
  const handler = createPayPalOrder({
    environment: {
      PAYPAL_CLIENT_ID: "id",
      PAYPAL_SECRET: "secret",
      SITE_URL: "https://cigcompany.com",
      PAYPAL_ENABLED: "true",
    },
    paypalFactory: () => ({
      createOrder: async (order) => {
        sent = order;
        return { links: [{ rel: "approve", href: "https://paypal.test/approve" }] };
      },
    }),
    logger: quiet,
  });
  const response = await handler(post(pillow));
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(JSON.parse(response.body).url, "https://paypal.test/approve");
  const custom = JSON.parse(sent.purchase_units[0].custom_id);
  assert.equal(custom.s, "qr");
  assert.equal(custom.us, "ig");
  assert.equal(custom.p, "CIG10");
  assert.ok(custom.d > 0);
});

test("capture and the webhook still record an approved order while new checkouts are off", async () => {
  let captured = 0;
  let recorded = 0;
  const environment = { SITE_URL: "https://shop.test", PAYPAL_ENABLED: "false", PAYPAL_WEBHOOK_ID: "WH-1" };
  const paypalFactory = () => ({
    verifyWebhookSignature: async () => true,
    getOrder: async () => ({ id: "5O190127TN364715T", status: "COMPLETED" }),
    captureOrder: async () => { captured += 1; throw new Error("should not capture"); },
  });
  const capture = createPayPalCapture({
    paypalFactory,
    recordOrder: async () => { recorded += 1; return true; },
    environment,
    logger: quiet,
  });
  const returned = await capture({
    httpMethod: "GET",
    headers: {},
    queryStringParameters: { token: "5O190127TN364715T" },
  });
  assert.equal(returned.statusCode, 303);
  assert.equal(returned.headers.Location, "https://shop.test/?checkout=success");

  const webhook = createPayPalWebhook({
    paypalFactory,
    recordOrder: async () => { recorded += 1; return true; },
    environment,
    logger: quiet,
  });
  const hooked = await webhook(post({
    id: "WH-1",
    event_type: "CHECKOUT.ORDER.APPROVED",
    resource: { id: "5O190127TN364715T" },
  }));
  assert.equal(hooked.statusCode, 200);
  assert.equal(JSON.parse(hooked.body).processed, true);
  assert.equal(recorded, 2);
  assert.equal(captured, 0);
});

test("paypal-status reports the flag and does not cache", async () => {
  const off = createPayPalStatus({ environment: { PAYPAL_CLIENT_ID: "id" } });
  const on = createPayPalStatus({ environment: { PAYPAL_ENABLED: "true" } });
  const hidden = await off({ httpMethod: "GET", headers: {} });
  const shown = await on({ httpMethod: "GET", headers: {} });
  assert.equal(hidden.statusCode, 200);
  assert.equal(JSON.parse(hidden.body).enabled, false);
  assert.equal(hidden.headers["Cache-Control"], "no-store");
  assert.equal(JSON.parse(shown.body).enabled, true);
  assert.equal((await off({ httpMethod: "POST", headers: {} })).statusCode, 405);
});

test("Stripe checkout does not read the PayPal flag and still opens a session", async () => {
  for (const file of ["netlify/functions/create-stripe-session.js", "netlify/functions/stripe-webhook.js", "netlify/functions/paypal-capture.js", "netlify/functions/paypal-webhook.js"]) {
    const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.doesNotMatch(source, /paypal-switch|PAYPAL_ENABLED/, file);
  }
  let session = null;
  const handler = createStripeSession({
    stripeFactory: () => ({ checkout: { sessions: { create: async (request) => { session = request; return { url: "https://checkout.stripe.test/s" }; } } } }),
    siteUrl: "https://shop.test",
    environment: { PAYPAL_ENABLED: "false" },
    logger: quiet,
  });
  const response = await handler(post({
    cart: [{ productId: "TEST-PILLOW", color: "Red", qty: 1, price: 0.01 }],
    customer: { email: "buyer@example.com" },
    promoCode: "CIG10",
    attribution: { src: "qr", utm_source: "ig" },
  }));
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(JSON.parse(response.body).url, "https://checkout.stripe.test/s");
  assert.equal(session.metadata.promo_code, "CIG10");
  assert.ok(Number(session.metadata.discount_cents) > 0);
  assert.equal(session.metadata.src, "qr");
  assert.equal(session.metadata.utm_source, "ig");
  // US shipping stays free: no shipping option is added, so Stripe does not charge one.
  assert.equal(session.shipping_options, undefined);
  assert.equal(session.metadata.shipping_cents, undefined);
});
