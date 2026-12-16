const assert = require("node:assert/strict");
const test = require("node:test");

const {
  confirmationFromSession,
  createHandler,
  stripeCheckoutSessionId,
} = require("../netlify/functions/checkout-confirmation.js");
const page = require("../order-confirmed.js");

const SESSION = "cs_test_paid123";

function paidSession(extra = {}) {
  return {
    id: SESSION,
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    currency: "usd",
    amount_total: 4400,
    customer_email: "buyer@example.com",
    customer_details: { email: "buyer@example.com", name: "Buyer Name" },
    shipping_details: { name: "Buyer Name", address: { line1: "1 Secret St", city: "Atlanta", country: "US" } },
    metadata: { cart_fingerprint: `v1:${"a".repeat(64)}`, pccc: "P123456789012" },
    payment_intent: "pi_1234567890abcd",
    total_details: { amount_shipping: 0, amount_tax: 0, amount_discount: 0 },
    ...extra,
  };
}

function lines() {
  return {
    data: [
      { description: "Tote Bag — Hunter", quantity: 1, amount_total: 3500 },
      { description: '<img src=x onerror="alert(1)">', quantity: 2, amount_total: 900 },
    ],
  };
}

test("a paid session becomes a public order and drops email, address, and metadata", () => {
  const order = confirmationFromSession(paidSession({
    payment_intent: { id: "pi_1234567890abcd" },
    total_details: { amount_shipping: 500, amount_tax: 100 },
  }), lines());

  assert.deepEqual(order, {
    confirmed: true,
    currency: "usd",
    amountTotalCents: 4400,
    amountShippingCents: 500,
    amountTaxCents: 100,
    items: [
      { description: "Tote Bag — Hunter", quantity: 1, amountTotalCents: 3500 },
      { description: '<img src=x onerror="alert(1)">', quantity: 2, amountTotalCents: 900 },
    ],
    transactionId: "pi_1234567890abcd",
  });
  assert.equal(JSON.stringify(order).includes("buyer@example.com"), false);
  assert.equal(JSON.stringify(order).includes("Secret"), false);
  assert.equal(JSON.stringify(order).includes("P123456789012"), false);
  assert.equal(JSON.stringify(order).includes("cart_fingerprint"), false);
});

test("unpaid, open, and expired sessions do not confirm", () => {
  assert.deepEqual(
    confirmationFromSession(paidSession({ payment_status: "unpaid" }), lines()),
    { confirmed: false, pending: true },
  );
  assert.deepEqual(
    confirmationFromSession(paidSession({ status: "open", payment_status: "unpaid" }), lines()),
    { confirmed: false, pending: true },
  );
  assert.deepEqual(
    confirmationFromSession(paidSession({ status: "expired", payment_status: "unpaid" }), lines()),
    { confirmed: false },
  );
  assert.equal(confirmationFromSession(paidSession({ amount_total: null }), lines()).confirmed, false);
});

test("the handler returns the paid order and does not list lines until Stripe says paid", async () => {
  const calls = [];
  let session = paidSession();
  const handler = createHandler({
    environment: { STRIPE_SECRET_KEY: "sk_test_example" },
    logger: { error() {} },
    stripeFactory() {
      return {
        checkout: {
          sessions: {
            async retrieve(id) {
              calls.push(["retrieve", id]);
              return session;
            },
            async listLineItems(id, opts) {
              calls.push(["lines", id, opts]);
              return lines();
            },
          },
        },
      };
    },
  });

  const paid = await handler({
    httpMethod: "GET",
    queryStringParameters: { session_id: SESSION },
  });
  assert.equal(paid.statusCode, 200);
  assert.equal(paid.headers["Cache-Control"], "no-store");
  const body = JSON.parse(paid.body);
  assert.equal(body.confirmed, true);
  assert.equal(body.amountTotalCents, 4400);
  assert.equal(body.items[0].description, "Tote Bag — Hunter");
  assert.equal(paid.body.includes("buyer@example.com"), false);
  assert.equal(paid.body.includes("sk_test_example"), false);
  assert.deepEqual(calls, [
    ["retrieve", SESSION],
    ["lines", SESSION, { limit: 100 }],
  ]);

  calls.length = 0;
  session = paidSession({ status: "open", payment_status: "unpaid" });
  const pending = await handler({
    httpMethod: "GET",
    queryStringParameters: { session_id: SESSION },
  });
  assert.deepEqual(JSON.parse(pending.body), { confirmed: false, pending: true });
  assert.deepEqual(calls, [["retrieve", SESSION]]);
});

test("a bad session id never calls Stripe, and Stripe errors stay generic", async () => {
  let calls = 0;
  const handler = createHandler({
    environment: { STRIPE_SECRET_KEY: "sk_test_do_not_expose" },
    logger: { error() {} },
    stripeFactory() {
      calls += 1;
      return {
        checkout: {
          sessions: {
            async retrieve() {
              const missing = new Error("No such checkout.session");
              missing.code = "resource_missing";
              missing.statusCode = 404;
              throw missing;
            },
            async listLineItems() {
              throw new Error("should not list");
            },
          },
        },
      };
    },
  });

  const bad = await handler({
    httpMethod: "GET",
    queryStringParameters: { session_id: "cs_test_<script>" },
  });
  assert.equal(bad.statusCode, 400);
  assert.deepEqual(JSON.parse(bad.body), { confirmed: false });
  assert.equal(calls, 0);

  const missing = await handler({
    httpMethod: "GET",
    queryStringParameters: { session_id: SESSION },
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body.includes("No such"), false);
  assert.equal(calls, 1);

  const broken = createHandler({
    environment: { STRIPE_SECRET_KEY: "sk_test_do_not_expose" },
    logger: { error() {} },
    stripeFactory() {
      return {
        checkout: {
          sessions: {
            async retrieve() {
              throw new Error("Stripe rejected sk_test_do_not_expose");
            },
          },
        },
      };
    },
  });
  const failed = await broken({
    httpMethod: "GET",
    queryStringParameters: { session_id: SESSION },
  });
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(JSON.parse(failed.body), { confirmed: false });
  assert.equal(failed.body.includes("sk_test_do_not_expose"), false);

  const posted = await handler({ httpMethod: "POST", queryStringParameters: { session_id: SESSION } });
  assert.equal(posted.statusCode, 405);
});

test("the page and the server agree on which session ids are real", () => {
  for (const id of ["cs_test_123", "cs_live_abc", `cs_test_${"a".repeat(80)}`]) {
    assert.equal(stripeCheckoutSessionId(id), id);
    assert.equal(page.stripeCheckoutSessionId(id), id);
  }
  for (const id of [null, "", "cs_test_12", "cs_test_", "cs_unknown_abc", "cs_test_abc/../", " cs_test_123"]) {
    assert.equal(stripeCheckoutSessionId(id), null);
    assert.equal(page.stripeCheckoutSessionId(id), null);
  }
});
