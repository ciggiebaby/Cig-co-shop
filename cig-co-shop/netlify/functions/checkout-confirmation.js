// Read-only lookup for the on-site order confirmation.
// The browser sends the Checkout Session id from the success URL. We ask Stripe
// whether that session is actually paid, then return the lines and the amount
// the buyer can be shown. Email, name, shipping address, and metadata stay here.
//
// An unpaid, expired, or unknown session returns confirmed: false and no lines,
// so the page will not empty the bag.
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{3,200}$/;
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9]{8,200}$/;
const CURRENCY = /^[a-z]{3}$/i;

function defaultStripeFactory(secretKey) {
  const Stripe = require("stripe");
  return Stripe(secretKey);
}

function stripeCheckoutSessionId(value) {
  return typeof value === "string" && SESSION_ID.test(value) ? value : null;
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

function publicText(value) {
  if (typeof value !== "string") return "CIG & CO. item";
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "CIG & CO. item";
  return cleaned.slice(0, 180);
}

function publicLine(line) {
  if (!line || typeof line !== "object") return null;
  const quantity = line.quantity;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return null;
  const amount = line.amount_total;
  return {
    description: publicText(line.description),
    quantity,
    amountTotalCents: Number.isInteger(amount) && amount >= 0 ? amount : null,
  };
}

function extraCents(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function paymentIntentId(session) {
  const raw = session && session.payment_intent;
  const value = typeof raw === "string" ? raw : raw && raw.id;
  return typeof value === "string" && PAYMENT_INTENT_ID.test(value) ? value : null;
}

// session is a Stripe Checkout Session. lines is the result of listLineItems
// (or already the data array). Unpaid sessions never include lines.
function confirmationFromSession(session, lines) {
  if (!session || session.mode !== "payment") return { confirmed: false };
  const paid = session.status === "complete" && session.payment_status === "paid";
  if (!paid) {
    const pending = session.status === "open" || session.status === "complete";
    return pending ? { confirmed: false, pending: true } : { confirmed: false };
  }
  if (!Number.isInteger(session.amount_total) || session.amount_total < 0) {
    return { confirmed: false };
  }
  const currency = typeof session.currency === "string" && CURRENCY.test(session.currency)
    ? session.currency.toLowerCase()
    : null;
  if (!currency) return { confirmed: false };

  const data = Array.isArray(lines) ? lines : (lines && Array.isArray(lines.data) ? lines.data : []);
  const items = data.map(publicLine).filter(Boolean);
  if (!items.length) {
    items.push({
      description: "Your order",
      quantity: 1,
      amountTotalCents: session.amount_total,
    });
  }

  const details = session.total_details || {};
  const order = {
    confirmed: true,
    currency,
    amountTotalCents: session.amount_total,
    amountShippingCents: extraCents(details.amount_shipping),
    amountTaxCents: extraCents(details.amount_tax),
    items,
  };
  const transactionId = paymentIntentId(session);
  if (transactionId) order.transactionId = transactionId;
  return order;
}

function sessionIdFromEvent(event) {
  const params = event && event.queryStringParameters;
  const raw = params && params.session_id;
  return stripeCheckoutSessionId(raw);
}

function createHandler({
  stripeFactory = defaultStripeFactory,
  environment = process.env,
  logger = console,
} = {}) {
  return async (event) => {
    if (!event || event.httpMethod !== "GET") {
      return json(405, { confirmed: false });
    }

    const sessionId = sessionIdFromEvent(event);
    if (!sessionId) return json(400, { confirmed: false });

    try {
      const stripe = stripeFactory(environment.STRIPE_SECRET_KEY);
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const paid = session
        && session.mode === "payment"
        && session.status === "complete"
        && session.payment_status === "paid";
      const lines = paid
        ? await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 })
        : [];
      return json(200, confirmationFromSession(session, lines));
    } catch (err) {
      const missing = err && (err.code === "resource_missing" || err.statusCode === 404);
      if (missing) return json(404, { confirmed: false });
      logger.error("Checkout confirmation failed.", err && err.name);
      return json(500, { confirmed: false });
    }
  };
}

const handler = createHandler();

module.exports = {
  confirmationFromSession,
  createHandler,
  handler,
  stripeCheckoutSessionId,
};
