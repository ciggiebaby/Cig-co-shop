// Christmas delivery note: exact copy, shop pages only, gone at
// Mon Dec 14, 2026 00:00 America/New_York.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const seo = require("../product-seo.js");
const { PRODUCTS } = require("../products.js");
const {
  ANNOUNCEMENT_TEXT,
  ANNOUNCEMENT_HIDE_AT,
  announcementHideAtMs,
  announcementVisible,
  applyAnnouncement,
} = require("../announcement.js");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const SHOP_PAGES = [
  "index.html",
  "gallery.html",
  "arcade.html",
  "faq.html",
  "shipping-returns.html",
  "privacy.html",
  "order-confirmed.html",
];
const MARKUP = `<div class="site-announce" id="site-announce" role="status">${ANNOUNCEMENT_TEXT}</div>\n<script src="/announcement.js"></script>`;

function nyStamp(ms) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const bag = {};
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return `${bag.year}-${bag.month}-${bag.day} ${bag.hour}:${bag.minute}:${bag.second}`;
}

test("the cutoff is Mon Dec 14, 2026 00:00 America/New_York", () => {
  const hideAt = announcementHideAtMs();
  assert.equal(hideAt, Date.parse("2026-12-14T05:00:00.000Z"));
  assert.equal(Date.parse(ANNOUNCEMENT_HIDE_AT), hideAt);
  assert.equal(nyStamp(hideAt), "2026-12-14 00:00:00");
  assert.equal(nyStamp(hideAt - 1), "2026-12-13 23:59:59");
  assert.equal(announcementVisible(hideAt - 1), true);
  assert.equal(announcementVisible(hideAt), false);
  assert.equal(announcementVisible(Date.parse("2026-12-13T23:59:59-05:00")), true);
  assert.equal(announcementVisible(Date.parse("2026-12-09T22:00:00-05:00")), true);
  assert.equal(announcementVisible(Date.parse("2026-12-14T00:00:01-05:00")), false);
});

test("a passed cutoff removes the bar and an earlier time leaves it", () => {
  const hideAt = announcementHideAtMs();
  const staying = { removed: false, remove() { this.removed = true; } };
  assert.equal(applyAnnouncement(staying, hideAt - 1), true);
  assert.equal(staying.removed, false);
  const gone = { removed: false, remove() { this.removed = true; } };
  assert.equal(applyAnnouncement(gone, hideAt), false);
  assert.equal(gone.removed, true);
  assert.equal(applyAnnouncement(null, hideAt - 1), false);
});

test("shop pages show the exact note above the header and Ventures does not", () => {
  assert.equal(ANNOUNCEMENT_TEXT, "Order by 12/13 for Christmas delivery on bags, totes and sleeves");
  assert.doesNotMatch(ANNOUNCEMENT_TEXT, /Thu|weekday|Etsy|TikTok|discount|worldwide/i);

  for (const page of SHOP_PAGES) {
    const html = read(page);
    const at = html.indexOf(MARKUP);
    assert.ok(at > 0, page);
    const headerAt = html.indexOf('<header class="site-header">');
    assert.ok(headerAt > at, `${page} keeps the note above the nav`);
    assert.equal(html.split('id="site-announce"').length - 1, 1, page);
  }

  for (const p of seo.pageProducts(PRODUCTS)) {
    const file = `products/${seo.productSlug(p)}/index.html`;
    const html = read(file);
    const at = html.indexOf(MARKUP);
    assert.ok(at > 0, file);
    assert.ok(html.indexOf('<header class="site-header">') > at, file);
  }

  const ventures = read("ventures.html");
  assert.doesNotMatch(ventures, /site-announce|announcement\.js/);
  assert.doesNotMatch(read("scripts/build-product-pages.js"), /Etsy|TikTok Shop|worldwide shipping/i);
});

test("the bar is in normal flow so it cannot cover the nav or the cart", () => {
  const css = read("styles.css");
  const block = css.match(/\.site-announce \{[^}]*\}/);
  assert.ok(block, "styles.css defines .site-announce");
  assert.match(block[0], /background:\s*#000/);
  assert.match(block[0], /color:\s*#FFCC00/);
  assert.match(block[0], /font-family:\s*"Jost"/);
  assert.doesNotMatch(block[0], /position:\s*(fixed|absolute|sticky)/);
  assert.match(read("announcement.js"), /applyAnnouncement\(document\.getElementById\("site-announce"\)/);
});
