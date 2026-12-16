// On-site confirmation after Stripe Checkout.
// The success URL is /order-confirmed.html?session_id=cs_...
// The bag is emptied only after checkout-confirmation.js says the session is
// paid. Cancel never opens this page. A refresh of the same paid session does
// not wipe items added after the first clear.
(function (root) {
  var CART_KEY = "cig_co_cart_v1";
  var CLEARED_KEY = "cig_co_cart_cleared_sessions";
  var SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{3,200}$/;
  var PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9]{8,200}$/;
  var CURRENCY = /^[a-z]{3}$/i;

  var COPY = {
    loading: {
      kicker: "Cig & Co.",
      title: "Confirming your order",
      lead: "Hang on a second while we check the payment.",
      note: "",
      showContinue: false,
    },
    confirmed: {
      kicker: "Thank you",
      title: "Order confirmed",
      lead: "Your payment went through.",
      note: "A confirmation email is on its way.",
      showContinue: true,
    },
    pending: {
      kicker: "Almost",
      title: "Payment still processing",
      lead: "We haven't confirmed the charge yet, so your bag is unchanged. A confirmation email will follow once the payment goes through.",
      note: "",
      showContinue: true,
    },
    unavailable: {
      kicker: "Cig & Co.",
      title: "We couldn't confirm this order",
      lead: "If you were charged, the confirmation email is still on its way. Your bag is unchanged.",
      note: "",
      showContinue: true,
    },
  };

  function stripeCheckoutSessionId(value) {
    return typeof value === "string" && SESSION_ID.test(value) ? value : null;
  }

  function sessionIdFromSearch(search) {
    try {
      return stripeCheckoutSessionId(new URLSearchParams(String(search || "")).get("session_id"));
    } catch (e) {
      return null;
    }
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatMoney(cents, currency) {
    var amount = cents / 100;
    var code = String(currency || "usd").toUpperCase();
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(amount);
    } catch (e) {
      return "$" + amount.toFixed(2);
    }
  }

  function validOrder(order) {
    if (!order || order.confirmed !== true) return false;
    if (!Number.isInteger(order.amountTotalCents) || order.amountTotalCents < 0 || order.amountTotalCents > 100000000) {
      return false;
    }
    if (typeof order.currency !== "string" || !CURRENCY.test(order.currency)) return false;
    if (!Array.isArray(order.items) || order.items.length < 1 || order.items.length > 100) return false;
    for (var i = 0; i < order.items.length; i++) {
      var item = order.items[i];
      if (!item || typeof item.description !== "string") return false;
      var description = item.description.trim();
      if (!description || description.length > 180) return false;
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) return false;
      if (item.amountTotalCents != null && (!Number.isInteger(item.amountTotalCents) || item.amountTotalCents < 0)) {
        return false;
      }
    }
    if (order.amountShippingCents != null && (!Number.isInteger(order.amountShippingCents) || order.amountShippingCents < 0)) {
      return false;
    }
    if (order.amountTaxCents != null && (!Number.isInteger(order.amountTaxCents) || order.amountTaxCents < 0)) {
      return false;
    }
    if (order.transactionId != null && (typeof order.transactionId !== "string" || !PAYMENT_INTENT_ID.test(order.transactionId))) {
      return false;
    }
    return true;
  }

  function summaryHtml(order) {
    var currency = order.currency;
    var rows = order.items.map(function (item) {
      var qty = item.quantity > 1 ? " · Qty " + item.quantity : "";
      var price = item.amountTotalCents == null ? "" : escapeHtml(formatMoney(item.amountTotalCents, currency));
      return '<div class="order-line"><span>' + escapeHtml(item.description.trim()) + qty + "</span><span>" + price + "</span></div>";
    });
    if (order.amountShippingCents > 0) {
      rows.push('<div class="order-line"><span>Shipping</span><span>' + escapeHtml(formatMoney(order.amountShippingCents, currency)) + "</span></div>");
    }
    if (order.amountTaxCents > 0) {
      rows.push('<div class="order-line"><span>Tax</span><span>' + escapeHtml(formatMoney(order.amountTaxCents, currency)) + "</span></div>");
    }
    rows.push('<div class="order-line order-total"><span>Paid</span><span>' + escapeHtml(formatMoney(order.amountTotalCents, currency)) + "</span></div>");
    return rows.join("");
  }

  function setText(el, value) {
    if (el) el.textContent = value || "";
  }

  function setHidden(el, hidden) {
    if (el) el.hidden = hidden;
  }

  function renderConfirmation(doc, kind, order) {
    var copy = COPY[kind] || COPY.unavailable;
    setText(doc.getElementById("order-kicker"), copy.kicker);
    setText(doc.getElementById("order-title"), copy.title);
    setText(doc.getElementById("order-lead"), copy.lead);
    var summary = doc.getElementById("order-summary");
    var note = doc.getElementById("order-note");
    var button = doc.getElementById("order-continue");
    var paid = kind === "confirmed" && validOrder(order);
    if (summary) {
      summary.innerHTML = paid ? summaryHtml(order) : "";
      summary.hidden = !paid;
    }
    var noteText = "";
    if (paid) {
      noteText = copy.note;
      if (bagIsEmpty(doc)) noteText += " Your bag is clear.";
    }
    setText(note, noteText);
    setHidden(note, !noteText);
    setHidden(button, !copy.showContinue);
    if (doc && kind === "confirmed") doc.title = "Order confirmed — CIG & CO.";
    else if (doc && kind === "pending") doc.title = "Payment processing — CIG & CO.";
    else if (doc && kind === "unavailable") doc.title = "Order — CIG & CO.";
  }

  function bagIsEmpty(doc) {
    var storage = doc && doc.__bagStorage;
    if (!storage) return false;
    try {
      var cart = JSON.parse(storage.getItem(CART_KEY) || "[]");
      return !Array.isArray(cart) || cart.length === 0;
    } catch (e) {
      return false;
    }
  }

  function readCleared(storage) {
    try {
      var parsed = JSON.parse(storage.getItem(CLEARED_KEY) || "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(function (id) { return typeof id === "string"; }).slice(-8);
    } catch (e) {
      return [];
    }
  }

  // Returns true when this call emptied the bag. The same session id is a
  // no-op so a refresh does not remove something added afterwards.
  function clearPaidCart(storage, sessionId) {
    if (!stripeCheckoutSessionId(sessionId)) return false;
    if (!storage || typeof storage.getItem !== "function" || typeof storage.setItem !== "function") return false;
    var cleared = readCleared(storage);
    if (cleared.indexOf(sessionId) !== -1) return false;
    storage.setItem(CART_KEY, "[]");
    cleared.push(sessionId);
    storage.setItem(CLEARED_KEY, JSON.stringify(cleared.slice(-8)));
    return true;
  }

  function reportPurchase(order, ads) {
    try {
      if (!ads || typeof ads.purchase !== "function" || !order || order.transactionId == null) return false;
      return ads.purchase({
        confirmed: true,
        value: order.amountTotalCents / 100,
        transactionId: order.transactionId,
      }) === true;
    } catch (e) {
      return false;
    }
  }

  function fetchConfirmation(sessionId, fetchImpl) {
    return fetchImpl("/.netlify/functions/checkout-confirmation?session_id=" + encodeURIComponent(sessionId), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res || !res.ok) {
          return { confirmed: false, pending: !!(body && body.pending === true) };
        }
        return body && typeof body === "object" ? body : { confirmed: false };
      }, function () {
        return { confirmed: false };
      });
    });
  }

  function callWin(win, name) {
    if (win && typeof win[name] === "function") return win[name];
    return null;
  }

  function wireClick(el, fn) {
    if (!el || el.__orderWired || typeof el.addEventListener !== "function") return;
    el.__orderWired = true;
    el.addEventListener("click", fn);
  }

  function wireBag(win) {
    var doc = win.document;
    wireClick(doc.getElementById("cart-toggle"), function () {
      var open = callWin(win, "openCart");
      if (open) open();
    });
    wireClick(doc.getElementById("cart-close"), function () {
      var close = callWin(win, "closeCart");
      if (close) close();
    });
    wireClick(doc.getElementById("cart-backdrop"), function () {
      var close = callWin(win, "closeCart");
      if (close) close();
    });
    wireClick(doc.getElementById("checkout-btn"), function () {
      var getCart = callWin(win, "getCart");
      var cart = getCart ? getCart() : [];
      if (!cart || !cart.length) return;
      win.location.href = "index.html";
    });
  }

  function refreshBag(win) {
    var render = callWin(win, "renderCart");
    if (render) render();
  }

  function showSettled(doc, order) {
    if (validOrder(order)) renderConfirmation(doc, "confirmed", order);
    else if (order && order.pending === true) renderConfirmation(doc, "pending");
    else renderConfirmation(doc, "unavailable");
  }

  function start(win, options) {
    var target = win || root;
    if (!target || !target.document) return Promise.resolve();
    var doc = target.document;
    wireBag(target);
    var fetchImpl = (options && options.fetch) || (target.fetch && target.fetch.bind(target));
    var sessionId = sessionIdFromSearch(target.location && (target.location.search || target.location.href));
    if (!sessionId && target.location && target.location.href) {
      try {
        sessionId = sessionIdFromSearch(new URL(target.location.href).search);
      } catch (e) {
        sessionId = null;
      }
    }
    if (!sessionId) {
      renderConfirmation(doc, "unavailable");
      refreshBag(target);
      return Promise.resolve();
    }
    renderConfirmation(doc, "loading");
    if (typeof fetchImpl !== "function") {
      renderConfirmation(doc, "unavailable");
      refreshBag(target);
      return Promise.resolve();
    }
    return fetchConfirmation(sessionId, function (url, init) {
      return fetchImpl(url, init);
    }).then(function (order) {
      if (validOrder(order)) {
        try {
          doc.__bagStorage = target.localStorage;
          clearPaidCart(target.localStorage, sessionId);
        } catch (e) {
          /* a locked bag still gets the confirmation */
        }
        reportPurchase(order, target.CIGGoogleAds);
      }
      showSettled(doc, order);
      refreshBag(target);
    }, function () {
      renderConfirmation(doc, "unavailable");
      refreshBag(target);
    });
  }

  var api = {
    CART_KEY: CART_KEY,
    clearPaidCart: clearPaidCart,
    formatMoney: formatMoney,
    renderConfirmation: renderConfirmation,
    reportPurchase: reportPurchase,
    sessionIdFromSearch: sessionIdFromSearch,
    start: start,
    stripeCheckoutSessionId: stripeCheckoutSessionId,
    summaryHtml: summaryHtml,
    validOrder: validOrder,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;

  if (root && root.document && typeof root.document.getElementById === "function" && root.document.getElementById("order-confirmed")) {
    start(root);
  }
})(typeof window !== "undefined" ? window : null);
