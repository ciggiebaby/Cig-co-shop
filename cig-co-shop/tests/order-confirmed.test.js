const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const page = require("../order-confirmed.js");

const root = path.join(__dirname, "..");
const SESSION = "cs_test_paid123";
const ORDER = {
  confirmed: true,
  currency: "usd",
  amountTotalCents: 4400,
  amountShippingCents: 500,
  amountTaxCents: 0,
  transactionId: "pi_1234567890abcd",
  items: [
    { description: "Tote Bag — Hunter", quantity: 1, amountTotalCents: 3500 },
    { description: '<img src=x onerror="alert(1)">', quantity: 2, amountTotalCents: 400 },
  ],
};

function memoryStorage(entries) {
  const map = new Map(entries || []);
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    map,
  };
}

function element() {
  return { hidden: true, textContent: "", innerHTML: "" };
}

function fakeDoc(storage) {
  const ids = {
    "order-kicker": element(),
    "order-title": element(),
    "order-lead": element(),
    "order-summary": element(),
    "order-note": element(),
    "order-continue": element(),
    "cart-toggle": element(),
    "cart-close": element(),
    "cart-backdrop": element(),
    "checkout-btn": element(),
  };
  return {
    title: "",
    __bagStorage: storage || null,
    getElementById: (id) => ids[id] || null,
    ids,
  };
}

function paidResponse(order = ORDER) {
  return {
    ok: true,
    async json() { return order; },
  };
}

test("the confirmation lists what was bought, the amount paid, and the email, and escapes the description", () => {
  const storage = memoryStorage([[page.CART_KEY, "[]"]]);
  const doc = fakeDoc(storage);
  page.renderConfirmation(doc, "confirmed", ORDER);

  assert.equal(doc.ids["order-kicker"].textContent, "Thank you");
  assert.equal(doc.ids["order-title"].textContent, "Order confirmed");
  assert.equal(doc.ids["order-lead"].textContent, "Your payment went through.");
  assert.equal(doc.title, "Order confirmed — CIG & CO.");
  assert.equal(doc.ids["order-note"].hidden, false);
  assert.match(doc.ids["order-note"].textContent, /confirmation email is on its way/);
  assert.match(doc.ids["order-note"].textContent, /Your bag is clear/);
  assert.equal(doc.ids["order-continue"].hidden, false);
  const html = doc.ids["order-summary"].innerHTML;
  assert.match(html, /Tote Bag — Hunter/);
  assert.match(html, /\$35\.00/);
  assert.match(html, /Qty 2/);
  assert.match(html, /Shipping[\s\S]*\$5\.00/);
  assert.match(html, /Paid[\s\S]*\$44\.00/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  assert.equal(html.includes("Tax"), false);
});

test("a paid return empties the bag once, records the purchase, and a later refresh keeps new items", async () => {
  const storage = memoryStorage([[
    page.CART_KEY,
    JSON.stringify([{ productId: "FW26-TOTE", name: "Tote Bag", price: 35, qty: 1 }]),
  ]]);
  const purchases = [];
  const renders = [];
  const doc = fakeDoc();
  const win = {
    document: doc,
    location: { search: `?session_id=${SESSION}`, href: `https://shop.test/order-confirmed.html?session_id=${SESSION}` },
    localStorage: storage,
    CIGGoogleAds: {
      purchase(order) {
        purchases.push(order);
        return true;
      },
    },
    renderCart() { renders.push(storage.getItem(page.CART_KEY)); },
    fetch: async (url) => {
      assert.equal(url, `/.netlify/functions/checkout-confirmation?session_id=${SESSION}`);
      return paidResponse();
    },
  };

  await page.start(win);
  assert.equal(storage.getItem(page.CART_KEY), "[]");
  assert.equal(doc.ids["order-title"].textContent, "Order confirmed");
  assert.match(doc.ids["order-note"].textContent, /Your bag is clear/);
  assert.deepEqual(purchases, [{
    confirmed: true,
    value: 44,
    transactionId: "pi_1234567890abcd",
  }]);
  assert.deepEqual(renders, ["[]"]);

  storage.setItem(page.CART_KEY, JSON.stringify([{ productId: "FW26-CASE", qty: 1 }]));
  renders.length = 0;
  await page.start(win);
  assert.equal(storage.getItem(page.CART_KEY), JSON.stringify([{ productId: "FW26-CASE", qty: 1 }]));
  assert.equal(doc.ids["order-title"].textContent, "Order confirmed");
  assert.doesNotMatch(doc.ids["order-note"].textContent, /bag is clear/);
  assert.deepEqual(renders, [JSON.stringify([{ productId: "FW26-CASE", qty: 1 }])]);
});

test("a pending or failed lookup keeps the bag and does not record a purchase", async () => {
  const saved = JSON.stringify([{ productId: "FW26-TOTE", qty: 1 }]);
  for (const response of [
    { ok: true, async json() { return { confirmed: false, pending: true }; } },
    { ok: false, async json() { return { confirmed: false }; } },
    { ok: true, async json() { return { confirmed: true, items: [] }; } },
  ]) {
    const storage = memoryStorage([[page.CART_KEY, saved]]);
    const purchases = [];
    const doc = fakeDoc();
    await page.start({
      document: doc,
      location: { search: `?session_id=${SESSION}` },
      localStorage: storage,
      CIGGoogleAds: { purchase() { purchases.push(1); return true; } },
      fetch: async () => response,
    });
    assert.equal(storage.getItem(page.CART_KEY), saved);
    assert.equal(storage.map.has("cig_co_cart_cleared_sessions"), false);
    assert.equal(purchases.length, 0);
    assert.notEqual(doc.ids["order-title"].textContent, "Order confirmed");
  }

  const storage = memoryStorage([[page.CART_KEY, saved]]);
  const doc = fakeDoc();
  await page.start({
    document: doc,
    location: { search: `?session_id=${SESSION}` },
    localStorage: storage,
    fetch: async () => { throw new Error("offline"); },
  });
  assert.equal(storage.getItem(page.CART_KEY), saved);
  assert.equal(doc.ids["order-title"].textContent, "We couldn't confirm this order");
  assert.match(doc.ids["order-lead"].textContent, /bag is unchanged/);
});

test("cancel is not this page, and a missing session does not clear the bag", async () => {
  const html = fs.readFileSync(path.join(root, "order-confirmed.html"), "utf8");
  assert.match(html, /id="order-title"/);
  assert.match(html, /id="cart-toggle"/);
  assert.match(html, /Your bag is empty|id="cart-items"/);
  assert.doesNotMatch(html, /data-method="stripe"|checkout=success/);
  assert.match(fs.readFileSync(path.join(root, "netlify/functions/create-stripe-session.js"), "utf8"), /order-confirmed\.html\?session_id=\{CHECKOUT_SESSION_ID\}/);
  assert.equal(
    fs.readFileSync(path.join(root, "app.js"), "utf8").match(/create-stripe-session/g).length,
    1,
  );

  const saved = JSON.stringify([{ productId: "FW26-TOTE", qty: 1 }]);
  const storage = memoryStorage([[page.CART_KEY, saved]]);
  const doc = fakeDoc();
  await page.start({
    document: doc,
    location: { search: "" },
    localStorage: storage,
    fetch: async () => { throw new Error("should not fetch"); },
  });
  assert.equal(storage.getItem(page.CART_KEY), saved);
  assert.equal(doc.ids["order-title"].textContent, "We couldn't confirm this order");
  assert.equal(page.sessionIdFromSearch("?checkout=cancelled"), null);
  assert.match(fs.readFileSync(path.join(root, "app.js"), "utf8"), /function stripeCheckoutSessionId/);
});

test("another open shop tab empties its bag when the confirmation tab clears storage", () => {
  const item = { productId: "FW26-TOTE", name: "Tote Bag", price: 35, qty: 1 };
  const store = new Map([["cig_co_cart_v1", JSON.stringify([item])]]);
  const listeners = {};
  const els = {
    "cart-count": { textContent: "1" },
    "cart-items": { innerHTML: "still there" },
    "cart-subtotal-amount": { textContent: "$35.00" },
  };
  const ctx = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
    document: { getElementById: (id) => els[id] || null },
    window: {
      addEventListener(type, fn) { listeners[type] = fn; },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, "cart.js"), "utf8"), ctx, { filename: "cart.js" });

  store.set("cig_co_cart_v1", "[]");
  listeners.storage({ key: "cig_co_cart_v1" });
  assert.equal(String(els["cart-count"].textContent), "0");
  assert.match(els["cart-items"].innerHTML, /Your bag is empty/);
  assert.equal(els["cart-subtotal-amount"].textContent, "$0.00");

  els["cart-count"].textContent = "9";
  listeners.storage({ key: "cig_co_cart_cleared_sessions" });
  assert.equal(els["cart-count"].textContent, "9");
});
