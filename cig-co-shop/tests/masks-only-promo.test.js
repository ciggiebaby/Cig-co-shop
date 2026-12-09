// Masks-only promos (CIG, Thu Oct 29, 2026): promo codes, including Arcade
// codes, take money off the ski mask, balaclava and moto mask only. FW26/27
// pieces stay full price; mask prices are capped and never go below wholesale.
// Free prize masks always pay the $8.95 mask shipping (they ship separately).
require("./full-price-clock-fixture.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const promo = require("../promo.js");
const { PRODUCTS } = require("../products.js");
const { MASK_US_SHIPPING_CENTS } = require("../shipping-rates.js");
const { priceCartForStripe, PricingValidationError } = require("../netlify/lib/stripe-pricing.js");

const P = (bp) => ({ code: "CIG10-ABCDEFGH", discountBasisPoints: bp });
const ski = (quantity = 1) => ({ productId: "0008", color: "Red", size: "3-Hole", quantity });
const balaclava = (quantity = 1) => ({ productId: "0005", color: "Red", quantity });
const moto = (quantity = 1) => ({ productId: "0013", color: "Purple", quantity });
const tote = (quantity = 1) => ({ productId: "FW26-TOTE", color: "Hunter", quantity });
const bag = (quantity = 1) => ({ productId: "FW26-BAG", color: "Multi", quantity });

test("eligible products are exactly the three masks, and they exist in products.js", () => {
  assert.deepEqual([...promo.PROMO_ELIGIBLE_PRODUCT_IDS].sort(), ["0005", "0008", "0013"]);
  const names = promo.PROMO_ELIGIBLE_PRODUCT_IDS.map((id) => PRODUCTS.find((p) => p.id === id).name);
  assert.deepEqual(names.sort(), ["CIG Balaclava", "CIG Ski Mask", "Moto Mask"]);
  for (const product of PRODUCTS.filter((p) => p.id.startsWith("FW26-"))) {
    assert.equal(promo.isPromoEligibleProduct(product.id), false, product.id);
  }
});

test("price floors are the wholesale prices and every eligible mask has one", () => {
  assert.deepEqual(promo.MASK_PROMO_PRICE_FLOOR_USD, { "0008": 15.00, "0005": 12.50, "0013": 7.50 });
  assert.equal(promo.MASK_PROMO_MAX_DISCOUNT, 0.20); // BG, Oct 29 2026 (provisional)
});

test("promo takes money off mask lines only; FW26 lines keep full price", () => {
  const priced = priceCartForStripe([ski(), tote(), bag()], null, P(1000));
  assert.deepEqual(priced.lineItems.map((l) => l.price_data.unit_amount), [2700, 3500, 7500]);
  assert.equal(priced.discountCents, 300);
});

test("a code on a cart with no mask is refused (the Arcade code isn't burned)", () => {
  assert.throws(() => priceCartForStripe([tote(), bag()], null, P(1000)), PricingValidationError);
  assert.throws(() => priceCartForStripe([tote()], null, P(1000)), /only work on masks/);
  // No code: FW26-only carts price as before.
  assert.equal(priceCartForStripe([tote()], null).totalCents, 3500);
});

test("20% cap: 20% applies in full, anything bigger is cut to 20%", () => {
  assert.equal(priceCartForStripe([ski()], null, P(2000)).lineItems[0].price_data.unit_amount, 2400);
  assert.equal(priceCartForStripe([ski()], null, P(2500)).lineItems[0].price_data.unit_amount, 2400);
  assert.equal(priceCartForStripe([balaclava()], null, P(9000)).lineItems[0].price_data.unit_amount, 2000);
  assert.equal(priceCartForStripe([moto()], null, P(9000)).lineItems[0].price_data.unit_amount, 1200);
  // At 20% every mask stays well above wholesale.
  for (const [id, retail, floor] of [["0008", 3000, 1500], ["0005", 2500, 1250], ["0013", 1500, 750]]) {
    assert.ok(promo.promoUnitCents(id, retail, 2000) > floor, id);
  }
});

test("discount is capped at MASK_PROMO_MAX_DISCOUNT", () => {
  const capBp = Math.round(promo.MASK_PROMO_MAX_DISCOUNT * 10000);
  const expected = Math.round((3000 * (10000 - capBp)) / 10000);
  assert.equal(priceCartForStripe([ski()], null, P(5000)).lineItems[0].price_data.unit_amount, expected);
});

test("a discounted mask never goes below its wholesale floor", () => {
  assert.equal(promo.promoUnitCents("0008", 3000, 9900), Math.max(1500, promo.promoUnitCents("0008", 3000, 9900)));
  for (const [id, retail, floor] of [["0008", 3000, 1500], ["0005", 2500, 1250], ["0013", 1500, 750]]) {
    for (const bp of [1000, 1500, 2000, 5000, 9999]) {
      assert.ok(promo.promoUnitCents(id, retail, bp) >= floor, `${id} at ${bp}bp`);
    }
  }
  // Non-mask: untouched at any discount.
  assert.equal(promo.promoUnitCents("FW26-TOTE", 3500, 5000), 3500);
  // Mask with no floor configured: fail safe, no discount.
  assert.equal(promo.promoUnitCents("NOT-LISTED", 3000, 1000), 3000);
});

test("free prize masks still pay $8.95 US shipping (not part of the free US mask shipping change)", () => {
  // Shop mask orders ship free in the US since 2026-11-01; prize shipping is separate.
  assert.equal(MASK_US_SHIPPING_CENTS, 0);
  assert.equal(promo.GIFT_MASK_SHIPPING_CENTS, 895);
  for (const prize of [{ type: "merch" }, { type: "gift" }, { id: "giveaway", type: "perk" }]) {
    const note = promo.prizeTermsNote(prize);
    assert.match(note, /one mask only/);
    assert.match(note, /\$8\.95 shipping/);
    assert.match(note, /even if your order ships free/);
    assert.match(note, /abroad, our international mask rate, from \$25/);
  }
  // Winners abroad pay the one-mask international rate for their country.
  assert.equal(promo.giftMaskShippingCents("US"), 895);
  assert.deepEqual(
    ["CA", "GB", "DE", "AU", "JP", "KR"].map((c) => promo.giftMaskShippingCents(c)),
    [2500, 3100, 2800, 4000, 3300, 3000],
  );
  assert.match(promo.prizeTermsNote({ type: "discount", code: "CIG10-ABCDEFGH" }), /masks .* only/);
  assert.equal(promo.prizeTermsNote({ id: "early", type: "perk" }), "");
  assert.equal(promo.prizeTermsNote(null), "");
});

test("the arcade banner and prize email show the masks-only terms", () => {
  const arcade = fs.readFileSync(path.join(__dirname, "..", "arcade.js"), "utf8");
  assert.match(arcade, /prizeTermsNote\(prize\)/);
  const resend = fs.readFileSync(path.join(__dirname, "..", "netlify", "lib", "resend.js"), "utf8");
  assert.match(resend, /prizeTermsNote\(prize\)/);
  const html = fs.readFileSync(path.join(__dirname, "..", "arcade.html"), "utf8");
  assert.match(html, /masks only/i);
  assert.doesNotMatch(html, /10%\s*off masks/i);
});

test("the drop-test bypass is untouched by this change", () => {
  const dropLock = fs.readFileSync(path.join(__dirname, "..", "netlify", "lib", "drop-lock.js"), "utf8");
  assert.doesNotMatch(dropLock, /promo/i);
});

test("codes can't stack: one code per order, so no order gets more than 20% off", async () => {
  const { resolvePromo } = require("../netlify/lib/promo-codes.js");
  // Several codes in one request are refused, not combined.
  await assert.rejects(resolvePromo({ promoCode: ["CIG10-ABCDEFGH", "CIG15-ABCDEFGH"], email: "a@b.co" }), PricingValidationError);
  await assert.rejects(resolvePromo({ promoCode: "CIG10-ABCDEFGH,CIG15-ABCDEFGH", email: "a@b.co" }), /not valid/);
  assert.throws(() => priceCartForStripe([ski()], ["A", "B"]), /must be a string/);
  // A whole mask cart at the biggest possible code is at most 20% off.
  const cart = [ski(2), balaclava(3), moto(4)];
  const full = priceCartForStripe(cart, null).totalCents;
  const off = priceCartForStripe(cart, null, P(9999)).totalCents;
  assert.ok(off >= Math.round(full * 0.8), `${off} vs ${full}`);
  // Stripe Checkout never adds its own promotion-code box or discounts.
  const session = fs.readFileSync(path.join(__dirname, "..", "netlify", "functions", "create-stripe-session.js"), "utf8");
  assert.doesNotMatch(session, /allow_promotion_codes|discounts\s*:/);
  // Crypto (its own 20%) never takes a promo code.
  const coinbase = fs.readFileSync(path.join(__dirname, "..", "netlify", "functions", "create-coinbase-charge.js"), "utf8");
  assert.match(coinbase, /Promo codes never stack with the crypto discount/);
});
