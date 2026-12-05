// Tells the storefront whether new PayPal checkouts are on.
// The static site cannot read Netlify env vars, so the PayPal button stays
// hidden until this says enabled. A failed request stays off.
// No secrets: { enabled: true } only when PAYPAL_ENABLED=true.
const { paypalCheckoutEnabled } = require("../lib/paypal-switch.js");

function createHandler({ environment = process.env } = {}) {
  return async (event) => {
    if (event.httpMethod !== "GET" && event.httpMethod !== "HEAD") {
      return { statusCode: 405, headers: { "Cache-Control": "no-store" }, body: "Method Not Allowed" };
    }
    const body = JSON.stringify({ enabled: paypalCheckoutEnabled(environment) });
    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
      body: event.httpMethod === "HEAD" ? "" : body,
    };
  };
}

const handler = createHandler();

module.exports = { createHandler, handler };
