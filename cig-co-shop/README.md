# CIG & CO. — Shop Site

Your own storefront: black/gold brand, product grid, full multi-item cart, and
checkout via Stripe (card), PayPal, and Coinbase Commerce (crypto, with your
20% discount built in automatically). No monthly platform fee — only standard
per-transaction processing fees from whichever payment method the customer picks.

## What's in this folder

- `index.html`, `styles.css`, `app.js`, `cart.js` — the actual site.
- `gallery.html`, `gallery-data.js`, `gallery.js` — the Gallery page.
- `arcade.html`, `arcade.js` — the Arcade page (email-gated games; prize codes are emailed).
- `promo.js` — discount codes (none active right now) and Arcade prizes, shared by checkout and the Arcade.
- `email-list.js` — legacy Netlify Forms capture retained for non-Stripe checkout compatibility.
- `products.js` — **edit this to add/change backstock.** Plain English, no code experience needed beyond copy-pasting the pattern.
- `assets/logo-spin.mp4` — your spinning logo, used in the hero section.
- `assets/products/placeholder.svg` — shows until you add real photos.
- `netlify/functions/` — checkout, signed Stripe webhooks (orders + Printful print-on-demand), Arcade, Kit/Resend, shipment, and protected export endpoints.
- `supabase/migrations/` — the unified customer, order, Arcade, and integration schema.
- `docs/customer-system-setup.md` — Supabase, Stripe webhook, Kit, Resend, and protected export setup.
- `.env.example` — list of the secret keys you'll need (see below). Never put real keys directly in this file.

## Gallery page

Add real art to `gallery-data.js` the same way you add products — copy one of
the placeholder `{ ... }` blocks, point `image` at a file in `assets/gallery/`
(create that folder), and give it a title and description. The video at the
top of the page is set in `gallery.html` — swap the YouTube link there any
time you drop a new visualizer or music video.

## Promo codes

**Masks only (CIG, Oct 29, 2026).** Every promo code (static or Arcade) takes
money off the ski mask, balaclava and moto mask only (`PROMO_ELIGIBLE_PRODUCT_IDS`
in `promo.js`); FW26/27 pieces always stay full price, and a code on a bag with
no mask is refused. BG (Finance) set the caps in `promo.js`:
`MASK_PROMO_MAX_DISCOUNT` = 20% (the most a code can take off a mask) and
`MASK_PROMO_PRICE_FLOOR_USD` = wholesale (ski $15, balaclava $12.50, moto $7.50;
never set these below wholesale). Both are **provisional** until we have mask
unit costs and a mask label rate. Codes never stack: one code per order, and
crypto orders take no code.
Free-item Arcade prizes are redeemable for one mask only and ship separately on
their own Pirate Ship label, so the winner pays the $8.95 mask shipping
(`GIFT_MASK_SHIPPING_CENTS`) even if their order ships free. Winners outside
the US pay the international one-mask rate for their country instead
(`giftMaskShippingCents(country)`: CA $25, GB $31, DE $28, AU $40, JP $33,
KR $30, from `IN_HAND_INTL_SHIPPING_USD` in `shipping-rates.js`). The 20% crypto
discount is separate and unchanged.

Store-wide promo codes live in `promo.js` under `PROMO_CODES` (Arcade codes
are separate; see below). The only one is **EARLYCIG** (Black Friday: 20% off
ski masks and balaclavas, Tue 11/24 12:00 AM ET to Mon 11/30 11:59 PM ET). A
code can be limited to some masks (`productIds`) and to a time window
(`startsAt` / `endsAt`); the server refuses it outside the window. To add one,
add a line inside the braces and deploy:

```js
const PROMO_CODES = {
  SUMMER15: { discount: 0.15, label: "15% off" },
};
```

`discount` is the fraction off (0.15 = 15%). Write the code in UPPERCASE;
customers can type it in any case. The checkout server reads the same file, so
a code works for card and PayPal as soon as it's deployed. **Promo codes never
stack with the 20% crypto discount.** Crypto checkout always uses its 20% and
ignores any promo code.

**Recording the discount (BG, Nov 23, 2026).** Every code order stores the
code and the dollars off, in cents: Stripe session metadata `promo_code` +
`discount_cents` (also copied to the PaymentIntent metadata on code orders),
PayPal `custom_id` keys `p` + `d`, and Supabase `orders.promo_code` +
`orders.discount_cents` (0 = no code; NULL = not recorded, i.e. orders before
this change). The column comes from
`supabase/migrations/202611230001_orders_discount_cents.sql`. **Run it in the
Supabase SQL Editor (or `supabase db push`) before or with the deploy**:
Netlify does not run migrations. If the site goes out first, orders still
record, just without the amount.

## Arcade page + email list

Visitors enter their email to unlock three games — a spin wheel, a scratch
card, and mystery boxes. It's built to capture emails without giving away much:

- **First play:** a guaranteed **10% off** code.
- **Every play after that** (one every seven days): mostly free perks —
  **Early Access** to the next drop or a **Giveaway Entry** for that month's
  free item — with a rare **15% off** code (about 1 play in 20).
- No 20% codes, no free merch, no "try again".

Every discount code is **unique** (e.g. `CIG10-7KQ4XW2M`), works **once**, only
with **the email that won it**, and **expires 7 days** after it's issued.
Codes are stored in the Supabase `arcade_codes` table, checked by the server at
checkout, and marked used when the paid order is recorded. Like every promo
code, they never stack with the 20% crypto discount. **Playing any one of the
three games counts as your play** and locks the whole Arcade for seven days.

Supabase's `arcade_prizes` table picks the prize (the `weight` column sets the
odds; `is_first_play_eligible` marks the first-play prize). `PRIZES` in
`promo.js` is only the display copy for the wheel, so keep its ids in sync.
To find giveaway entrants or the early-access list, filter `arcade_plays` by
`prize_id = 'giveaway'` or `'early'`. See `docs/arcade-codes-rollout.md` for
the database rollout.

**Winners get their code by email immediately** after Supabase confirms the
play. Supabase is authoritative for Arcade identity, first-play eligibility,
the seven-day cooldown, and prize history. Kit receives only contacts who
explicitly select the optional promotional-email checkbox. See
`docs/customer-system-setup.md` for setup.

### Turning on automatic prize emails

1. Go to [resend.com](https://resend.com) and sign up (free — 3,000 emails/month on the free tier).
2. Go to **API Keys** and create one, then copy it.
3. In Netlify, go to **Site settings > Environment variables** and add `RESEND_API_KEY` with that value.
4. To send from your own address instead of Resend's shared test address, go to **Domains** in Resend, add `cigcompany.com`, and add the DNS records it gives you at GoDaddy (same place you'll already be adding DNS records in Step 4 below). Once verified, set `RESEND_FROM_EMAIL` to `CIG & CO. <info@cigcompany.com>`.
5. Until your domain is verified, Resend only lets you send to the email address you signed up with — that's a Resend limit for anti-spam, not something in this code. Real customers won't receive prize emails until you finish the domain verification step, so do that before promoting the Arcade.

## Email list (CIG, Oct 29, 2026)

Every sign-up lands in one Supabase table, `subscribers`, tagged by **source**
so BG can report sign-ups by source:

| Source | Where it comes from |
|---|---|
| `arcade` | Arcade email gate (`arcade.html`) |
| `qr` | Arcade reached from the mask-mailer QR card: `cigcompany.com/arcade.html?src=qr` |
| `shop` | Arcade reached from cards in wholesale boxes that stores hand out: `cigcompany.com/arcade.html?src=shop` |
| `fani` | Arcade reached from Fani's store (Closette) cards: `cigcompany.com/arcade.html?src=fani` |
| `thankyou` | Arcade reached from the Printful-order thank-you email: `cigcompany.com/arcade.html?src=thankyou` |
| *(card slug)* | Any other `?src=` that matches `^[a-z0-9_-]{2,24}$`, saved as-is (see below) |
| `checkout` | Buyer ticked "Keep me posted" at checkout (card or PayPal), recorded when the order is paid |
| `notify_me` | "Notify me" on a sold-out product/variant (stores product + variant) |
| `early_access` | "Early access" form on the home page (next drop + Black Friday code), and the drop hero's "Get notified" form |

- `src` on `arcade.html`: known card slugs live in ONE place,
  `ARCADE_SRC_LIST` in `netlify/lib/subscribers.js` (`qr`, `shop`, `fani`,
  `thankyou`).
  **To add a store, add one line there** (no migration needed). A listed src
  is stored exactly as the src value.
- **Regex fallback:** a src not on the list yet but matching
  `^[a-z0-9_-]{2,24}$` (after trimming/lowercasing) is still saved as-is, so a
  new store's cards aren't lumped into `arcade` before the list is updated
  (the function logs "Arcade src not in ARCADE_SRC_LIST yet"). Missing,
  malformed, or reserved values (`checkout`, `notify_me`, `early_access`)
  are stored as `arcade`. The database enforces the same slug shape. Trade-off:
  anyone can type `?src=whatever` and create a new slug-shaped source; it can't
  hold arbitrary text, but a typo'd or made-up slug shows up as its own row in
  the per-source counts.
- One row per email + source + product + variant (repeat sign-ups update
  `last_seen_at`/`signup_count`). `marketing_consent` + `consent_at` record
  explicit opt-ins (Arcade checkbox, checkout checkbox, early access).
  Notify-me is consent to that item's restock email only.
- **Arcade prize codes are emailed, not shown on screen.** The player sees
  "Your code is in your email." Prizes stay masks-only; free-mask winners
  still pay $8.95 shipping. Emergency switch: `ARCADE_SHOW_CODE_ON_SCREEN=true`
  puts codes back on screen if email delivery is down.
- Abuse protection: per-minute rate limits on every form, a 20-new-emails-per-hour
  cap per network on the Arcade gate, a hidden honeypot field, and common
  throwaway-inbox domains are refused.
- Unsubscribe: prize emails carry an unsubscribe link (and one-click
  `List-Unsubscribe` headers) when `UNSUBSCRIBE_SECRET` is set; otherwise they
  say "reply unsubscribe". The link marks every `subscribers` row and the
  contact's marketing consent as unsubscribed.
- Exports (same `ADMIN_EXPORT_TOKEN` as the customer export):
  `customer-export?filter=subscribers` (add `&source=qr`, `&source=fani`, etc.) and
  `customer-export?filter=subscriber_counts` (per-source totals).
- Setup: run `supabase/migrations/202610310001_email_list_subscribers.sql`,
  set `UNSUBSCRIBE_SECRET`, and make sure Resend's `cigcompany.com` domain is
  verified (prize codes depend on it now).

### Printful thank-you email (CIG, Oct 29, 2026)

Printful-fulfilled orders ship without CIG's QR card, so each one gets a
thank-you email instead: order reference, a **Play the Arcade** button
(`https://cigcompany.com/arcade.html?src=thankyou`, so those sign-ups are
tagged `thankyou`), a "complete the fit" line linking to the ski mask,
balaclava and moto mask (`/#product-0008`, `/#product-0005`, `/#product-0013`
open the product directly), an early-access link, and the unsubscribe
link + one-click headers. Sent from `RESEND_FROM_EMAIL` via Resend.

- **Copy and design are in one file:** `netlify/lib/thankyou-email-template.js`
  (`THANKYOU_COPY` for the words, `renderThankYouEmail()` for the layout).
  The optional QR at the bottom is an image URL in `THANKYOU_QR_IMAGE_URL`
  (no QR image is stored in the repo); unset = no QR.
- **Trigger:** Printful v2 webhooks, signed (HMAC-SHA256,
  `x-pf-webhook-signature`), at `/.netlify/functions/printful-webhook`.
  `shipment_delivered` sends right away. `shipment_sent` schedules a fallback
  for carriers that never report delivery. The hourly `thankyou-email-sweep`
  sends it and retries failed sends (up to 5 tries). The wait is
  `THANKYOU_DELAY_DAYS` (default 5) when
  `orders.shipping_destination.country` is `US` or missing, and
  `THANKYOU_INTL_DELAY_DAYS` (default 14) for every other country (Korea,
  Canada, the UK, and the rest). The code is the ISO alpha-2 value stored at
  checkout (`"KR"`, `"CA"`, …), compared case-insensitively.
- **Once per order:** one `thankyou_emails` row per Printful order with an
  atomic claim and a sent flag (`status = 'sent'`, `sent_at`). A later
  shipment event does not send again, and the international-delay migration
  does not touch rows already marked sent. Resend also dedupes on
  `thankyou/<printful order id>`.
- **Skipped:** orders with anything CIG ships himself (masks, or any other
  non-Printful item: that box has his QR card), people who unsubscribed, and
  orders that can't be matched to a paid store order (retried, then left
  `failed` / `order_not_found`).
- **Off by default:** nothing is recorded or sent until
  `THANKYOU_EMAIL_ENABLED=true`.

Setup (after merge + CIG's OK):
1. Run `supabase/migrations/202610310002_printful_thankyou_emails.sql` (after
   `202610310001_email_list_subscribers.sql`).
2. Create the Printful v2 webhook (one config per token; this replaces any
   existing v2 webhook config for that token):
   `POST https://api.printful.com/v2/webhooks` with
   `{"default_url": "https://cigcompany.com/.netlify/functions/printful-webhook",
   "events": [{"type": "shipment_sent"}, {"type": "shipment_delivered"}]}`
   (Bearer `PRINTFUL_API_TOKEN`, plus `X-PF-Store-Id` if the token is
   account-level). Copy the returned `secret_key` into Netlify as
   `PRINTFUL_WEBHOOK_SECRET`.
3. Netlify env: `PRINTFUL_WEBHOOK_SECRET`, `THANKYOU_EMAIL_ENABLED=true` (when
   CIG says go), optional `THANKYOU_DELAY_DAYS`, optional
   `THANKYOU_INTL_DELAY_DAYS` (default 14 when unset), optional
   `THANKYOU_QR_IMAGE_URL`; `UNSUBSCRIBE_SECRET` for the unsubscribe link.
4. Run `supabase/migrations/202611160001_thankyou_intl_delay.sql` before the
   deploy that includes the longer international fallback. It replaces
   `cigco_thankyou_record_event`. Safe to re-run. It only pushes `due_at`
   later for waiting, failed, or stuck-sending rows that have not been
   delivered; sent rows stay sent.

## PayPal and crypto payment confirmation

**PayPal checkout is off** (PayPal shut the store's account down on December 4, 2026). New orders are card-only through Stripe. The PayPal button, hero line, and checkout note stay in the HTML, hidden, until `PAYPAL_ENABLED=true`. `create-paypal-order` returns 503 until that flag is exactly `true`, even if `PAYPAL_CLIENT_ID` and `PAYPAL_SECRET` are still set. `paypal-capture` and `paypal-webhook` do not read the flag, so orders already approved still get recorded.

To turn PayPal back on after a new account exists: in Netlify, set `PAYPAL_ENABLED` to `true`, put the new account's `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET`, and `PAYPAL_WEBHOOK_ID` in the same place (and `PAYPAL_API_BASE` only if you are testing on sandbox), then redeploy. The site asks `/.netlify/functions/paypal-status` and shows the PayPal button when that returns `{ "enabled": true }`. There is no Vercel project in this repo; the host env is Netlify. Unset already means off, so turning PayPal off does not require adding the variable. FAQ and the privacy policy describe card checkout; update those sentences again if PayPal returns.

PayPal and Coinbase checkouts are priced on the server from `products.js`
(the browser's prices are ignored), just like card checkout. Crypto always
gets its 20% discount and never takes a promo code on top.

- **PayPal:** after the buyer approves, PayPal sends them to
  `/.netlify/functions/paypal-capture`, which **captures** the payment (no
  capture means no money) and records the order. PayPal collects the shipping
  address from the buyer's PayPal account. The signed
  `/.netlify/functions/paypal-webhook` captures and records any order whose
  buyer closed the tab before returning.
- **Crypto:** `/.netlify/functions/coinbase-webhook` checks Coinbase's
  `X-CC-Webhook-Signature`, re-reads the charge, and records it once it is
  confirmed. The shipping address typed on the site is stored in the charge.

Confirmed PayPal/crypto orders are recorded in Supabase and get the same order
email and Kit sync as card orders. Their order ids start with `paypal:` or
`coinbase:` in the existing order columns.

Setup:

1. **PayPal:** in [developer.paypal.com](https://developer.paypal.com/dashboard/applications),
   open your Live app > **Webhooks > Add webhook**. Use the URL
   `https://cigcompany.com/.netlify/functions/paypal-webhook` with the events
   **Checkout order approved** (`CHECKOUT.ORDER.APPROVED`) and
   **Payment capture completed** (`PAYMENT.CAPTURE.COMPLETED`). Copy the
   **Webhook ID** into Netlify as `PAYPAL_WEBHOOK_ID`.
2. **Coinbase Commerce:** go to **Settings > Notifications > Add an endpoint**,
   use `https://cigcompany.com/.netlify/functions/coinbase-webhook`, and copy
   the **shared secret** into Netlify as `COINBASE_COMMERCE_WEBHOOK_SECRET`.
3. Redeploy, then place a small test order with each method.

## Print-on-demand (Printful)

Products with a `pod: { ... }` block in `products.js` are made to order by
Printful — no stock to track (see the comment at the top of `products.js` for
the format). When a customer pays **by card**, Stripe calls
`/.netlify/functions/printful-fulfillment`, which checks the signature,
confirms the payment is paid, and creates a Printful order for just the
print-on-demand items, shipped to the address the customer entered at Stripe
checkout. Archive items in the same order are untouched and ship from you as
before.

- **Drafts by default.** Orders land in Printful as drafts, so nothing is
  printed or billed to your Printful account until you click Confirm there.
  Set `PRINTFUL_AUTO_CONFIRM=true` to send paid orders straight to print.
- **No duplicates.** The Printful order's External ID is the Stripe payment id,
  so a retried webhook reuses the existing order.
- **Card and PayPal (CIG 10/22).** Made-to-order items take card or PayPal.
  Captured PayPal orders create the same Printful draft (external ID = the
  PayPal capture id) from `paypal-capture` / `paypal-webhook`; if Printful
  fails, the PayPal webhook retry tries again. Crypto never takes them. Set
  `POD_CARD_ONLY` at the bottom of `products.js` back to `true` to return to
  card only (it covers both the site and the server).

Setup:

1. In Netlify (**Site settings > Environment variables**) add
   `PRINTFUL_API_TOKEN` (Printful > Developers > API token), `PRINTFUL_STORE_ID`
   (your Printful store id), and `PRINTFUL_AUTO_CONFIRM=false`.
2. In Stripe (**Developers > Webhooks > Add endpoint**) add
   `https://cigcompany.com/.netlify/functions/printful-fulfillment` with the
   events `checkout.session.completed` and
   `checkout.session.async_payment_succeeded`. Copy its signing secret into
   Netlify as `STRIPE_PRINTFUL_WEBHOOK_SECRET`, then redeploy.
3. Add a product with a `pod` block, place a test order, and check it shows up
   as a draft in Printful > Orders.

To check the Printful connection from your computer (creates a draft order and
cancels it right away; nothing is charged):
`PRINTFUL_API_TOKEN=... node scripts/printful-live-test.js`

## Step 1 — Add your real product photos

1. Save each product photo as a `.jpg` or `.png` file.
2. Put them in `assets/products/` (e.g. `belt.jpg`, `pillow-red.jpg`).
3. Open `products.js` and change each product's `image:` line to point at the right file, e.g. `image: "assets/products/belt.jpg"`.
4. To add a new product, copy one of the existing `{ ... }` blocks and edit the id, sku, name, price, image, colors, and sizes.

## Step 2 — Create your (free) payment accounts

You need to create these yourself — I can't create accounts or enter passwords on your behalf. Each is free to sign up for; you only pay their standard per-sale processing fee when something actually sells:

1. **Stripe** — [dashboard.stripe.com/register](https://dashboard.stripe.com/register). After signing up, go to **Developers > API keys** and copy your **Secret key**.
2. **PayPal Developer** — [developer.paypal.com](https://developer.paypal.com/dashboard/applications). Create an app under "Apps & Credentials" to get a **Client ID** and **Secret**. Start in **Sandbox** mode to test with fake money, then switch to **Live** when you're ready for real sales.
3. **Coinbase Commerce** — [commerce.coinbase.com](https://commerce.coinbase.com/). After signing up, go to **Settings > Security** to generate an **API key**.

Keep all of these keys somewhere private (like a password manager) — never paste them into chat, a public repo, or this project's files directly.

## Step 3 — Deploy the site (free)

The easiest free host for this setup is **Netlify**, since it also runs the payment functions for you.

1. Go to [app.netlify.com](https://app.netlify.com) and sign up (free).
2. Click **Add new site > Deploy manually**, then drag this entire `cig-co-shop` folder onto the page. Netlify will give you a temporary URL like `random-name-123.netlify.app` — that's normal, you'll connect your real domain next.
3. Go to **Site settings > Environment variables** and add every server-side key from `.env.example`. Keep `SITE_URL` set to `https://cigcompany.com`.
4. Trigger a redeploy (Netlify does this automatically after saving environment variables, or click **Deploys > Trigger deploy**).

## Step 4 — Point cigcompany.com at it (GoDaddy)

1. In Netlify, go to **Domain settings > Add a domain**, type `cigcompany.com`, and follow its instructions — it will show you exact DNS records to add.
2. Log into **GoDaddy** yourself (your account, your login — I can't do this step for you) and go to **My Products > DNS** for cigcompany.com.
3. Netlify will typically ask for one of these two setups — use whichever it shows you:
   - **Option A (simplest):** Change your domain's **Nameservers** at GoDaddy to Netlify's nameservers (Netlify shows you the exact values).
   - **Option B:** Keep GoDaddy's nameservers, and instead add the specific **A record** and **CNAME record** Netlify gives you (usually an A record for `@` pointing to Netlify's load balancer IP, and a CNAME for `www` pointing to your `.netlify.app` address).
4. DNS changes can take anywhere from a few minutes to 24 hours to fully update. Netlify will show a green checkmark next to your domain once it's live with HTTPS.

## Step 5 — Test before going live

- In PayPal, leave `PAYPAL_API_BASE` set to sandbox mode first and place a test order with a sandbox PayPal account so you can see the full flow without real money moving.
- Stripe has built-in test mode automatically when you use test keys (they start with `sk_test_`) — switch to live keys (`sk_live_`) only once you've confirmed checkout works end to end.
- Coinbase Commerce charges are real from the first API key, so test carefully with a small cart before promoting it.

## Editing after launch

Any time you want to add backstock, remove a sold-out item, or change a price: edit `products.js`, then re-drag the folder onto Netlify (or connect this folder to a GitHub repo and Netlify will redeploy automatically on every save — ask me later if you want that set up, it removes the manual re-upload step).

## FW26/27 drop lock and pre-launch test order

- `DROP_AT` at the top of `products.js` (Oct 30, 12:00 PM ET, confirmed by CIG 10/21) locks the five FW26/27 products. Before that time they show a "Drops Oct 30" badge, Add to Bag is disabled, and the Stripe/PayPal/crypto checkouts refuse them with a 400. At `DROP_AT` everything opens automatically (no deploy needed).
- **One real test order before launch:**
  1. In Netlify, set env var `DROP_TEST_CODE` to a private code (8+ characters), then redeploy so it takes effect. If it's unset, there is no bypass at all.
  2. Open `https://cigcompany.com/?droptest`. That tab can add FW26/27 items to the bag and shows a "Drop test code" box at checkout.
  3. Enter the code there and pay by card. The server checks it against `DROP_TEST_CODE`; the price is unchanged. The Stripe session is tagged `drop_test=true`, and the Printful order lands as a draft as usual.
  4. Delete `DROP_TEST_CODE` from Netlify afterwards (and redeploy).
