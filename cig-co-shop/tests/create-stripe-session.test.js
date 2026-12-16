require("./soldout-fixture.js");
require("./legacy-fixture.js");
const assert = require("node:assert/strict");
require("./promo-fixture.js");
const test = require("node:test");

const {
  createHandler,
} = require("../netlify/functions/create-stripe-session.js");

function checkoutEvent(body) {
  return {
    httpMethod: "POST",
    headers: { host: "shop.test" },
    body: JSON.stringify(body),
  };
}

function createStripeStub({
  error,
  url = "https://checkout.stripe.test/session",
} = {}) {
  let sessionRequest;

  return {
    getSessionRequest: () => sessionRequest,
    stripeFactory: () => ({
      checkout: {
        sessions: {
          create: async (request) => {
            sessionRequest = request;
            if (error) {
              throw error;
            }
            return { url };
          },
        },
      },
    }),
  };
}

function testHandler(stripeFactory) {
  return createHandler({
    stripeFactory,
    siteUrl: "https://shop.test",
    logger: { error() {} },
  });
}

test("ignores malicious display and monetary fields in a legacy cart", async () => {
  const stripe = createStripeStub();
  const response = await testHandler(stripe.stripeFactory)(
    checkoutEvent({
      cart: [
        {
          productId: "TEST-PILLOW",
          color: "Red",
          size: null,
          style: null,
          qty: 1,
          name: "Attacker-controlled name",
          price: 0.01,
          subtotal: 0.01,
          discountAmount: 99999,
          total: 0.01,
        },
      ],
    }),
  );

  assert.equal(response.statusCode, 200);
  assert.deepEqual(stripe.getSessionRequest().line_items, [
    {
      price_data: {
        currency: "usd",
        product_data: {
          name: "Test Pillow Case — Red",
        },
        unit_amount: 1000,
      },
      quantity: 1,
    },
  ]);
});

test("creates expected Stripe line items from valid identifiers", async () => {
  const stripe = createStripeStub();
  const response = await testHandler(stripe.stripeFactory)(
    checkoutEvent({
      items: [
        {
          productId: "0011",
          color: "Red",
          size: "L",
          style: "Set",
          quantity: 1,
        },
      ],
      promoCode: " cig10 ",
      customer: {
        email: "customer@example.com",
        marketingConsent: true,
      },
      checkoutFingerprint: `v1:${"a".repeat(64)}`,
    }),
  );

  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), {
    url: "https://checkout.stripe.test/session",
  });
  assert.deepEqual(stripe.getSessionRequest(), {
    mode: "payment",
    line_items: [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name: "Paisley Bikini (Set) — Red — L",
          },
          unit_amount: 4050,
        },
        quantity: 1,
      },
    ],
    customer_email: "customer@example.com",
    metadata: {
      cart_fingerprint: `v1:${"a".repeat(64)}`,
      marketing_consent: "true",
      promo_code: "CIG10",
      discount_cents: "450",
    },
    payment_intent_data: {
      metadata: { promo_code: "CIG10", discount_cents: "450" },
    },
    shipping_address_collection: {
      allowed_countries: ["US"],
    },
    success_url: "https://shop.test/order-confirmed.html?session_id={CHECKOUT_SESSION_ID}",
    cancel_url: "https://shop.test/?checkout=cancelled",
  });
});

test("returns 400 for an invalid product variant without calling Stripe", async () => {
  const stripe = createStripeStub();
  const response = await testHandler(stripe.stripeFactory)(
    checkoutEvent({
      items: [
        {
          productId: "0011",
          color: "Red",
          size: "L",
          style: "Dress",
          quantity: 1,
        },
      ],
    }),
  );

  assert.equal(response.statusCode, 400);
  assert.match(JSON.parse(response.body).error, /Invalid style/);
  assert.equal(stripe.getSessionRequest(), undefined);
});

test("rejects malformed checkout correlation metadata", async () => {
  const stripe = createStripeStub();
  const response = await testHandler(stripe.stripeFactory)(
    checkoutEvent({
      items: [{
        productId: "TEST-PILLOW",
        color: "Red",
        size: null,
        style: null,
        quantity: 1,
      }],
      checkoutFingerprint: "attacker-controlled",
    }),
  );

  assert.equal(response.statusCode, 400);
  assert.equal(stripe.getSessionRequest(), undefined);
  assert.doesNotMatch(response.body, /attacker-controlled/);
});

test("returns a generic 500 when Stripe fails", async () => {
  const stripe = createStripeStub({
    error: new Error("Stripe rejected sk_test_do_not_expose"),
  });
  const response = await testHandler(stripe.stripeFactory)(
    checkoutEvent({
      items: [
        {
          productId: "TEST-PILLOW",
          color: "Red",
          size: null,
          style: null,
          quantity: 1,
        },
      ],
    }),
  );

  assert.equal(response.statusCode, 500);
  assert.deepEqual(JSON.parse(response.body), {
    error: "Checkout could not be started.",
  });
  assert.doesNotMatch(response.body, /sk_test_do_not_expose/);
});

test("ignores a spoofed request host and falls back to the canonical site URL", async () => {
  let created = null;
  const handler = createHandler({
    environment: { STRIPE_SECRET_KEY: "sk_test_example" }, // no SITE_URL configured
    stripeFactory: () => ({
      checkout: {
        sessions: {
          create: async (args) => {
            created = args;
            return { url: "https://checkout.stripe.test/session" };
          },
        },
      },
    }),
    logger: { error() {} },
  });

  const response = await handler({
    httpMethod: "POST",
    headers: { host: "attacker.example" },
    body: JSON.stringify({
      items: [{
        productId: "0010",
        color: "Red",
        size: null,
        style: null,
        quantity: 1,
      }],
    }),
  });

  // A missing SITE_URL must NOT break checkout — but must also never trust the
  // spoofed request host. It falls back to the fixed canonical domain.
  assert.equal(response.statusCode, 200);
  assert.equal(created.success_url.includes("attacker.example"), false);
  assert.equal(created.cancel_url.includes("attacker.example"), false);
  assert.ok(created.success_url.startsWith("https://cigcompany.com/"));
});

test("passes ?src= / utm attribution into Stripe session metadata", async () => {
  for (const src of ["ig", "tiktok", "x", "arcade"]) {
    const stripe = createStripeStub();
    const response = await testHandler(stripe.stripeFactory)(
      checkoutEvent({
        cart: [{ productId: "TEST-PILLOW", color: "Red", size: null, style: null, qty: 1 }],
        attribution: { src, utm_campaign: "FW26_Drop", utm_medium: "<script>", evil: "x" },
      }),
    );
    assert.equal(response.statusCode, 200);
    const md = stripe.getSessionRequest().metadata;
    assert.equal(md.src, src);
    assert.equal(md.utm_campaign, "FW26_Drop");
    assert.equal(md.utm_medium, undefined);
    assert.equal(md.evil, undefined);
    assert.equal(stripe.getSessionRequest().payment_intent_data.metadata.src, src);
    assert.equal(stripe.getSessionRequest().payment_intent_data.metadata.utm_campaign, "FW26_Drop");
    assert.equal(stripe.getSessionRequest().payment_intent_data.metadata.utm_medium, undefined);
  }
});

test("stores a full Google click id on the Stripe session without cutting it to 80", async () => {
  const gclid = `Cjw${"D".repeat(90)}`;
  assert.ok(gclid.length > 80 && gclid.length <= 200);
  const stripe = createStripeStub();
  const response = await testHandler(stripe.stripeFactory)(
    checkoutEvent({
      cart: [{ productId: "TEST-PILLOW", color: "Red", size: null, style: null, qty: 1 }],
      attribution: { src: "google-ads", gclid, utm_campaign: "fw26", evil: "x" },
    }),
  );
  assert.equal(response.statusCode, 200);
  const md = stripe.getSessionRequest().metadata;
  assert.equal(md.src, "google-ads");
  assert.equal(md.gclid, gclid);
  assert.equal(md.utm_campaign, "fw26");
  assert.equal(md.evil, undefined);
  assert.equal(stripe.getSessionRequest().payment_intent_data.metadata.gclid, gclid);
  assert.equal(stripe.getSessionRequest().line_items[0].price_data.unit_amount, 1000);

  const dropped = createStripeStub();
  const tooLong = await testHandler(dropped.stripeFactory)(
    checkoutEvent({
      cart: [{ productId: "TEST-PILLOW", color: "Red", size: null, style: null, qty: 1 }],
      attribution: { src: "ig", gclid: "x".repeat(201) },
    }),
  );
  assert.equal(tooLong.statusCode, 200);
  assert.equal(dropped.getSessionRequest().metadata.src, "ig");
  assert.equal(dropped.getSessionRequest().metadata.gclid, undefined);
});

test("malformed attribution does not block Stripe checkout", async () => {
  for (const attribution of [null, "ig", ["ig"], { src: "<script>", utm_source: 5 }, { src: "" }]) {
    const stripe = createStripeStub();
    const response = await testHandler(stripe.stripeFactory)(
      checkoutEvent({
        cart: [{ productId: "TEST-PILLOW", color: "Red", size: null, style: null, qty: 1 }],
        attribution,
      }),
    );
    assert.equal(response.statusCode, 200, JSON.stringify(attribution));
    assert.equal("src" in stripe.getSessionRequest().metadata, false);
    assert.equal(stripe.getSessionRequest().payment_intent_data, undefined);
  }
});

test("no attribution adds no src metadata", async () => {
  const stripe = createStripeStub();
  await testHandler(stripe.stripeFactory)(
    checkoutEvent({ cart: [{ productId: "TEST-PILLOW", color: "Red", size: null, style: null, qty: 1 }] }),
  );
  assert.equal("src" in stripe.getSessionRequest().metadata, false);
});
