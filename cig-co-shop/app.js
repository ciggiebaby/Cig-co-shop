const yearEl = document.getElementById("year");
if (yearEl) yearEl.textContent = new Date().getFullYear();

// ---------- FW26/27 drop lock (products.js DROP_AT) ----------
// Before a product's dropAt time it shows a "Drops Oct 30" badge and can't be
// added to the bag. The server enforces the same rule. Opening the site with
// ?droptest unlocks Add to Bag in this tab and shows a "Drop test code" box at
// checkout (the server only accepts the order if the code matches DROP_TEST_CODE).
function dropTestMode() {
  try {
    const href = typeof window !== "undefined" && window.location ? window.location.href : "";
    if (href && new URL(href).searchParams.has("droptest")) {
      if (typeof sessionStorage !== "undefined") sessionStorage.setItem("cig_drop_test", "1");
      return true;
    }
    return typeof sessionStorage !== "undefined" && sessionStorage.getItem("cig_drop_test") === "1";
  } catch {
    return false;
  }
}
const DROP_TEST_MODE = dropTestMode();
function dropLocked(p, now = Date.now()) {
  if (!p || !p.dropAt) return false;
  const at = Date.parse(p.dropAt);
  return Number.isFinite(at) && now < at;
}
function dropBadgeText(p) {
  const at = new Date(Date.parse(p.dropAt));
  return `Drops ${at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}`;
}
function addBlockedByDrop(p) {
  return dropLocked(p) && !DROP_TEST_MODE;
}

// ---------- Product grid ----------
// Sold out = what the card badges as "Sold Out": marked soldOut, or no stock left
// (live stock included). Coming-soon products aren't sold out.
function isSoldOutForGrid(p) {
  return !p.comingSoon && productTotalStock(p) <= 0;
}
// Visible products in their products.js order, with every sold-out product moved to
// the end (CIG 10/23). Both groups keep their relative order, so anything marked sold
// out later drops to the end on its own.
function shopGridProducts(products = PRODUCTS) {
  const visible = products.filter((p) => !p.hidden);
  return visible.filter((p) => !isSoldOutForGrid(p)).concat(visible.filter(isSoldOutForGrid));
}
function renderProductGrid() {
  const grid = document.getElementById("product-grid");
  if (!grid) return;
  grid.innerHTML = shopGridProducts().map((p) => {
    const price = p.bundle
      ? bundlePriceHtml(p, p.price)
      : p.styles || hasPriceRange(p)
      ? `From $${minPrice(p).toFixed(2)}`
      : salePriceNow(p) != null
      ? `<span class="price-strike">$${p.price.toFixed(2)}</span><span class="price-sale">$${salePriceNow(p).toFixed(2)}</span>`
      : `$${p.price.toFixed(2)}`;
    return `
    <div class="product-card reveal" data-id="${p.id}">
      <div class="product-card-image-wrap">
        ${p.comingSoon ? `<div class="soldout-badge">Coming Soon</div>` : dropLocked(p) ? `<div class="soldout-badge drop-badge">${dropBadgeText(p)}</div>` : productTotalStock(p) <= 0 ? `<div class="soldout-badge">Sold Out</div>` : p.isNew ? `<div class="soldout-badge new-badge">New</div>` : ""}
        <div class="product-card-parallax">
          <img src="${p.image}" alt="${p.name}" />
        </div>
      </div>
      <div class="product-card-body">
        <div class="product-card-name">${productPageHref(p) ? `<a class="product-card-link" href="${productPageHref(p)}">${p.name}</a>` : p.name}</div>
        <div class="product-card-price">${price}</div>
      </div>
    </div>`;
  }).join("");

  grid.querySelectorAll(".product-card").forEach((card) => {
    card.addEventListener("click", (e) => {
      // The name is a real link to the product's own page (for search engines
      // and new-tab clicks); a plain click still opens the pop-up as before.
      const link = e && e.target && e.target.closest ? e.target.closest("a.product-card-link") : null;
      if (link && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1)) return;
      if (link && e.preventDefault) e.preventDefault();
      openProductModal(card.dataset.id);
    });
  });

  renderCatalogJsonLd();
  if (openProductId) syncProductView();
  if (window.initScrollEffects) window.initScrollEffects();
}

// The product's own page (/products/<slug>/, product-seo.js), or null.
function productPageHref(p) {
  const seo = typeof window !== "undefined" && window.CIGProductSeo;
  return seo && typeof seo.productPagePath === "function" ? seo.productPagePath(p) : null;
}

// ---------- Product modal ----------
let modalState = { style: null, color: null, size: null, qty: 1, slide: 0 };

// ---------- Inventory helpers ----------
function componentVariantStock(p, style, color) {
  const selectedStyle = styleObj(p, style);
  const requirements = selectedStyle && selectedStyle.components;
  const colorComponents = p.componentStock && p.componentStock[color];
  if (!requirements || !colorComponents) return 0;
  const availability = Object.keys(requirements).map((component) => {
    const required = requirements[component];
    const inStock = colorComponents[component] || 0;
    return required > 0 ? Math.floor(inStock / required) : 0;
  });
  return availability.length ? Math.min.apply(null, availability) : 0;
}

function variantStock(p, style, color, size) {
  if (p.soldOut) return 0;                     // whole product marked sold out (CIG)
  if (p.componentStock) return componentVariantStock(p, style, color);
  if (!p.stock) return Infinity;              // products without a stock block are always available
  let node = p.stock;
  if (p.styles) { node = node[style]; if (node == null) return 0; }
  const c = node[color];
  if (c == null) return 0;
  if (typeof c === "number") return c;        // color-only stock (no sizes)
  if (!size) return Object.keys(c).reduce((a, k) => a + (c[k] || 0), 0);
  return c[size] || 0;
}
function colorStock(p, style, color) { return variantStock(p, style, color, null); }
function productTotalStock(p) {
  if (p.soldOut) return 0;
  if (p.componentStock) {
    return Object.values(p.componentStock).reduce(
      (total, components) => total + Object.values(components).reduce((sum, count) => sum + count, 0),
      0,
    );
  }
  if (!p.stock) return Infinity;
  if (p.styles) return p.styles.reduce((sum, st) => sum + p.colors.reduce((a, c) => a + colorStock(p, st.name, c), 0), 0);
  return p.colors.reduce((a, c) => a + colorStock(p, null, c), 0);
}
function styleObj(p, name) { return (p.styles || []).find((s) => s.name === name) || null; }
function optionPriceFor(map, key) {
  return map && key != null && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}
// Timed sale price right now (products.js activeSalePrice: only inside the
// product's saleStart/saleEnd window), or null. `now` is for tests.
function salePriceNow(p, now = Date.now()) {
  if (typeof activeSalePrice === "function") return activeSalePrice(p, now);
  // products.js helper missing: an always-on salePrice still shows; a timed
  // one shows full price (the server decides anyway).
  if (!p || typeof p.salePrice !== "number") return null;
  return p.saleStart == null && p.saleEnd == null ? p.salePrice : null;
}
// True when this exact selection is charged its sale price (same order as currentPrice).
function selectionOnSale(p, style, color, size, now = Date.now()) {
  if (!p || p.styles) return false;
  if (optionPriceFor(p.sizePrices, size) !== undefined) return false;
  if (optionPriceFor(p.colorPrices, color) !== undefined) return false;
  return salePriceNow(p, now) != null;
}
// Same order as the server (stripe-pricing.js): style, size, color, sale, base.
function currentPrice(p, style, color, size, now = Date.now()) {
  if (p.styles) { const s = styleObj(p, style); return s ? s.price : p.styles[0].price; }
  const bySize = optionPriceFor(p.sizePrices, size);
  if (bySize !== undefined) return bySize;
  const byColor = optionPriceFor(p.colorPrices, color);
  if (byColor !== undefined) return byColor;
  const sale = salePriceNow(p, now);
  return sale != null ? sale : p.price;
}
function allPrices(p) {
  if (p.styles) return p.styles.map((s) => s.price);
  const sale = salePriceNow(p);
  const base = sale != null ? sale : p.price;
  const extra = Object.values(p.sizePrices || {}).concat(Object.values(p.colorPrices || {}));
  // With per-size prices on every size, the base price never applies.
  const allSizesPriced = p.sizes && p.sizes.length && p.sizes.every((sz) => optionPriceFor(p.sizePrices, sz) !== undefined);
  return (allSizesPriced ? [] : [base]).concat(extra).filter((v) => typeof v === "number");
}
function minPrice(p) {
  return Math.min.apply(null, allPrices(p));
}
function hasPriceRange(p) {
  return new Set(allPrices(p)).size > 1;
}

// Crossbody + MagSafe bundle: its price, with the separate total struck through
// only when the bundle is actually cheaper (products.js BUNDLE_PRICE).
function bundlePriceHtml(p, price) {
  return typeof p.compareAtPrice === "number" && p.compareAtPrice > price
    ? `<span class="price-strike">$${p.compareAtPrice.toFixed(2)}</span><span class="price-sale">$${price.toFixed(2)}</span>`
    : `$${price.toFixed(2)}`;
}

function productImageForColor(p, color, size, style) {
  if (p.styleImages && style && p.styleImages[style]) {
    return p.styleImages[style][color] || p.image;
  }
  const entry = p.colorImages && p.colorImages[color];
  if (!entry) return p.image;
  if (typeof entry === "string") return entry;
  return entry[size] || entry[Object.keys(entry)[0]] || p.image;
}

// Returns the full ordered list of images to show in the slider for the
// currently selected color/style: the primary shot first, then any extra
// angle photos defined in p.gallery[color].
function productGalleryImages(p, color, size, style) {
  const primary = productImageForColor(p, color, size, style);
  let extra = [];
  if (p.styleGallery && style && p.styleGallery[style]) extra = p.styleGallery[style][color] || [];
  else extra = (p.gallery && p.gallery[color]) || [];
  // Bundle: the picked MagSafe case (on the picked phone) right after the bag.
  if (typeof p.bundleImages === "function") extra = p.bundleImages(style, size).concat(extra);
  const seen = new Set([primary]);
  const rest = extra.filter((img) => {
    if (seen.has(img)) return false;
    seen.add(img);
    return true;
  });
  return [primary, ...rest];
}

function renderCarousel(p) {
  const wrap = document.getElementById("pd-carousel");
  if (!wrap) return;
  const images = productGalleryImages(p, modalState.color, modalState.size, modalState.style);
  if (modalState.slide >= images.length) modalState.slide = 0;
  const showArrows = images.length > 1;
  wrap.innerHTML = `
    <div class="pd-carousel-frame">
      ${showArrows ? `<button class="pd-carousel-arrow pd-carousel-prev" aria-label="Previous photo">&#8249;</button>` : ""}
      <img class="pd-image" id="pd-image" src="${images[modalState.slide]}" alt="${p.name}" />
      ${showArrows ? `<button class="pd-carousel-arrow pd-carousel-next" aria-label="Next photo">&#8250;</button>` : ""}
    </div>
    ${images.length > 1 ? `
      <div class="pd-carousel-dots">
        ${images.map((_, i) => `<button class="pd-carousel-dot${i === modalState.slide ? " active" : ""}" data-slide="${i}" aria-label="Photo ${i + 1}"></button>`).join("")}
      </div>` : ""}
  `;
  const goTo = (i) => {
    modalState.slide = (i + images.length) % images.length;
    renderCarousel(p);
  };
  const prevBtn = wrap.querySelector(".pd-carousel-prev");
  const nextBtn = wrap.querySelector(".pd-carousel-next");
  if (prevBtn) prevBtn.addEventListener("click", () => goTo(modalState.slide - 1));
  if (nextBtn) nextBtn.addEventListener("click", () => goTo(modalState.slide + 1));
  wrap.querySelectorAll(".pd-carousel-dot").forEach((dot) => {
    dot.addEventListener("click", () => goTo(Number(dot.dataset.slide)));
  });
}

// Phones: the photo is pinned at the top of the product sheet (styles.css, max-width
// 768px) and shrinks a little once the options are scrolled into view. Hysteresis keeps
// the height change from flipping the class back and forth.
const PD_COMPACT_AT = 120;
const PD_EXPAND_AT = 24;
function updateModalMediaCompact(scrollTop, media) {
  if (!media) return false;
  const compact = media.classList.contains("is-compact");
  if (!compact && scrollTop > PD_COMPACT_AT) media.classList.add("is-compact");
  else if (compact && scrollTop < PD_EXPAND_AT) media.classList.remove("is-compact");
  return media.classList.contains("is-compact");
}
function watchModalScroll() {
  const inner = document.querySelector("#product-modal .modal-inner");
  if (!inner || !inner.addEventListener) return;
  inner.scrollTop = 0;
  if (!inner._pdScrollWatch) {
    inner._pdScrollWatch = true;
    inner.addEventListener("scroll", () => updateModalMediaCompact(inner.scrollTop, document.getElementById("pd-media")), { passive: true });
  }
}

// pick: optional { color, size, style } from a shared link (?product=...).
// Anything that isn't one of this product's own options is ignored, so the
// product's usual default shows instead.
function openProductModal(id, pick = null) {
  const p = PRODUCTS.find((x) => x.id === id);
  if (!p || p.hidden) return false;
  if (typeof trackSiteEvent === "function") trackSiteEvent("product_view", p.id);
  modalState = { style: (p.styles && p.styles[0].name) || null, color: (p.defaultColor && p.colors.includes(p.defaultColor) ? p.defaultColor : p.colors[0]) || null, size: p.sizes[0] || null, qty: 1, slide: 0 };
  if (pick) {
    if (pick.style && (p.styles || []).some((st) => st.name === pick.style)) modalState.style = pick.style;
    if (pick.color && p.colors.includes(pick.color)) modalState.color = pick.color;
    if (pick.size && p.sizes.includes(pick.size)) modalState.size = pick.size;
  }
  openProductId = p.id;

  document.getElementById("modal-content").innerHTML = `
    <div class="pd-media" id="pd-media">
      <div class="pd-carousel" id="pd-carousel"></div>
    </div>
    <div class="pd-details">
    ${p.photoComingSoon ? `<p class="pd-photo-note" id="pd-photo-note" hidden>Photo coming soon</p>` : ""}
    <h3 class="pd-name">${p.name}</h3>
    ${p.soldOut ? `<div class="soldout-badge pd-soldout-badge">Sold Out</div>` : p.isNew ? `<div class="soldout-badge pd-soldout-badge new-badge">New</div>` : ""}
    <div class="pd-price" id="pd-price"></div>
    ${p.description ? `<p class="pd-description">${p.description}</p>` : ""}
    ${p.material || p.shipTime || (p.details && p.details.length) ? `<div class="pd-specs">${p.material ? `<p class="pd-material">${p.material}</p>` : ""}${p.shipTime ? `<p class="pd-shiptime">Shipping: ${p.shipTime}</p>` : ""}${p.details && p.details.length ? `<ul class="pd-details-list">${p.details.map((d) => `<li>${d}</li>`).join("")}</ul>` : ""}</div>` : ""}
    ${p.styles ? `
      <div class="pd-field">
        <label>${p.styleLabel || "Style"}</label>
        <div class="pd-options" id="pd-styles">
          ${p.styles.map((st) => {
            const swatch = p.styleSwatches && p.styleSwatches[st.name];
            const dot = swatch ? `<img class="pd-swatch-img" src="${swatch}" alt="" loading="lazy" />` : "";
            const label = p.bundle ? st.name : `${st.name} \u00b7 $${st.price.toFixed(2)}`;
            return `<button class="pd-option${dot ? " pd-swatch" : ""}${st.name === modalState.style ? " selected" : ""}" data-style="${st.name}" title="${st.name}">${dot}<span>${label}</span></button>`;
          }).join("")}
        </div>
      </div>` : ""}
    ${p.colors.length ? `
      <div class="pd-field">
        <label>${p.colorLabel || "Color"}</label>
        <div class="pd-options" id="pd-colors">
          ${p.colors.map((c) => {
            const swatch = p.colorSwatches && p.colorSwatches[c];
            const hex = !swatch && p.colorHex && p.colorHex[c];
            const dot = swatch ? `<img class="pd-swatch-img" src="${swatch}" alt="" loading="lazy" />` : hex ? `<span class="pd-swatch-dot" style="background:${hex}"></span>` : "";
            return `<button class="pd-option${dot ? " pd-swatch" : ""}${c === modalState.color ? " selected" : ""}${colorStock(p, modalState.style, c) <= 0 ? " soldout" : ""}" data-color="${c}" title="${c}">${dot}<span>${c}</span></button>`;
          }).join("")}
        </div>
      </div>` : ""}
    ${p.sizes.length ? `
      <div class="pd-field">
        <label>${p.sizeLabel || "Size"}</label>
        <div class="pd-options" id="pd-sizes">
          ${p.sizes.map((s) => `<button class="pd-option${s === modalState.size ? " selected" : ""}${variantStock(p, modalState.style, modalState.color, s) <= 0 ? " soldout" : ""}" data-size="${s}">${s}</button>`).join("")}
        </div>
      </div>` : ""}
    <div class="pd-field">
      <label>Quantity</label>
      <div class="pd-qty">
        <button id="qty-minus">&minus;</button>
        <span id="qty-value">1</span>
        <button id="qty-plus">+</button>
      </div>
    </div>
    <form class="notify-me" id="pd-notify" hidden novalidate>
      <label for="pd-notify-email">Sold out. Get an email when <span id="pd-notify-variant"></span> is back.</label>
      <div class="email-gate-row">
        <input type="email" id="pd-notify-email" placeholder="you@email.com" autocomplete="email" required />
        <button type="submit" class="btn btn-outline btn-promo">Notify me</button>
      </div>
      <div class="hp-field" aria-hidden="true"><input type="text" name="website" tabindex="-1" autocomplete="off" /></div>
      <p class="notify-me-note">One email when it&rsquo;s back. Unsubscribe anytime.</p>
      <p class="notify-me-message" role="status" aria-live="polite"></p>
    </form>
    <button class="btn btn-gold btn-full" id="add-to-cart-btn">Add to Bag</button>
    </div>
  `;

  renderCarousel(p);
  watchModalScroll();

  function refreshAvailability() {
    const photoNote = document.getElementById("pd-photo-note");
    if (photoNote) photoNote.hidden = !p.photoComingSoon.includes(modalState.color);
    document.querySelectorAll("#pd-sizes .pd-option").forEach((b) => {
      b.classList.toggle("soldout", variantStock(p, modalState.style, modalState.color, b.dataset.size) <= 0);
    });
    document.querySelectorAll("#pd-colors .pd-option").forEach((b) => {
      b.classList.toggle("soldout", colorStock(p, modalState.style, b.dataset.color) <= 0);
    });
    const priceEl = document.getElementById("pd-price");
    if (priceEl) {
      const shown = currentPrice(p, modalState.style, modalState.color, modalState.size);
      priceEl.innerHTML = p.bundle ? bundlePriceHtml(p, shown) : selectionOnSale(p, modalState.style, modalState.color, modalState.size)
        ? `<span class="price-strike">$${p.price.toFixed(2)}</span><span class="price-sale">$${shown.toFixed(2)}</span>`
        : `$${shown.toFixed(2)}`;
    }
    syncProductView();
    const avail = variantStock(p, modalState.style, modalState.color, modalState.size);
    const addBtn = document.getElementById("add-to-cart-btn");
    const qtyVal = document.getElementById("qty-value");
    refreshNotifyMe(p, avail);
    if (addBlockedByDrop(p)) {
      addBtn.textContent = dropBadgeText(p);
      addBtn.disabled = true;
      addBtn.classList.add("btn-disabled");
    } else if (p.comingSoon) {
      addBtn.textContent = "Coming Soon";
      addBtn.disabled = true;
      addBtn.classList.add("btn-disabled");
    } else if (avail <= 0) {
      addBtn.textContent = "Sold Out";
      addBtn.disabled = true;
      addBtn.classList.add("btn-disabled");
    } else {
      addBtn.textContent = "Add to Bag";
      addBtn.disabled = false;
      addBtn.classList.remove("btn-disabled");
      if (modalState.qty > avail) { modalState.qty = avail; qtyVal.textContent = avail; }
    }
  }

  document.querySelectorAll("#pd-styles .pd-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      modalState.style = btn.dataset.style;
      modalState.slide = 0;
      document.querySelectorAll("#pd-styles .pd-option").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      renderCarousel(p);
      refreshAvailability();
    });
  });

  document.querySelectorAll("#pd-colors .pd-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      modalState.color = btn.dataset.color;
      modalState.slide = 0;
      document.querySelectorAll("#pd-colors .pd-option").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      renderCarousel(p);
      refreshAvailability();
    });
  });
  document.querySelectorAll("#pd-sizes .pd-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      modalState.size = btn.dataset.size;
      modalState.slide = 0;
      document.querySelectorAll("#pd-sizes .pd-option").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      renderCarousel(p);
      refreshAvailability();
    });
  });
  document.getElementById("qty-minus").addEventListener("click", () => {
    modalState.qty = Math.max(1, modalState.qty - 1);
    document.getElementById("qty-value").textContent = modalState.qty;
  });
  document.getElementById("qty-plus").addEventListener("click", () => {
    const avail = variantStock(p, modalState.style, modalState.color, modalState.size);
    modalState.qty = Math.min(avail, modalState.qty + 1);
    document.getElementById("qty-value").textContent = modalState.qty;
  });
  document.getElementById("add-to-cart-btn").addEventListener("click", () => {
    if (p.comingSoon || addBlockedByDrop(p) || variantStock(p, modalState.style, modalState.color, modalState.size) <= 0) return;
    addToCart({
      productId: p.id,
      sku: p.sku,
      name: p.styles && !p.bundle ? `${p.name} (${modalState.style})` : p.name,
      price: currentPrice(p, modalState.style, modalState.color, modalState.size),
      image: productImageForColor(p, modalState.color, modalState.size, modalState.style),
      color: modalState.color,
      size: modalState.size,
      style: modalState.style,
      qty: modalState.qty,
    });
    dismissProductModal();
  });

  wireNotifyMe(p);
  document.getElementById("product-modal").setAttribute("aria-hidden", "false");
  pushProductModalHistory();
  refreshAvailability();
  return true;
}

// ---------- Notify me (sold-out products/variants) ----------
// Email list source "notify_me", stored with the product and variant so we can
// email exactly the people waiting when it restocks.
function notifyVariantLabel(p, state) {
  return [p.styles ? state.style : null, state.color, state.size].filter(Boolean).join(" / ");
}
// Offer it on anything sold out, but not on drop-locked or coming-soon items.
function shouldOfferNotifyMe(p, avail) {
  return !p.comingSoon && !dropLocked(p) && avail <= 0;
}
function refreshNotifyMe(p, avail) {
  const form = document.getElementById("pd-notify");
  if (!form) return;
  const offer = shouldOfferNotifyMe(p, avail);
  form.hidden = !offer;
  if (!offer) return;
  const label = notifyVariantLabel(p, modalState);
  const variantEl = document.getElementById("pd-notify-variant");
  if (variantEl) variantEl.textContent = label ? `${p.name} (${label})` : p.name;
  if (form.dataset.variant !== label) {
    form.dataset.variant = label;
    const message = form.querySelector(".notify-me-message");
    if (message) message.textContent = "";
  }
}
function wireNotifyMe(p) {
  const form = document.getElementById("pd-notify");
  if (!form || form.dataset.wired) return;
  form.dataset.wired = "1";
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("pd-notify-email");
    const message = form.querySelector(".notify-me-message");
    const button = form.querySelector('button[type="submit"]');
    const email = input ? input.value : "";
    if (!isValidEmail(email)) {
      if (message) message.textContent = "Enter a valid email.";
      return;
    }
    if (button) button.disabled = true;
    try {
      await subscribeEmail({
        email,
        source: "notify_me",
        productId: p.id,
        variant: notifyVariantLabel(p, modalState) || null,
        website: form.querySelector('input[name="website"]').value,
      });
      if (message) message.textContent = "You're on the list. We'll email you when it's back.";
      if (input) input.value = "";
    } catch (error) {
      if (message) message.textContent = error.message;
    } finally {
      if (button) button.disabled = false;
    }
  });
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.setAttribute("aria-hidden", "true");
  if (id === "product-modal") {
    openProductId = null;
    syncProductView();
  }
}

// ---------- Shareable product links + Google product data (product-links.js) ----------
// The open pop-up's product (or null) — kept in the address bar and in the
// page's schema.org data so a copied link reopens the same product and pick.
let openProductId = null;

function structuredDataHelpers() {
  return {
    priceFor: (p, style, color, size) => currentPrice(p, style, color, size),
    stockFor: (p, style, color, size) => variantStock(p, style, color, size),
    imageFor: (p, color, size, style) => productImageForColor(p, color, size, style),
  };
}

function setJsonLd(elementId, data) {
  if (typeof document === "undefined" || !document.getElementById || typeof jsonLdText !== "function") return;
  let el = document.getElementById(elementId);
  if (!data) { if (el && el.parentNode) el.parentNode.removeChild(el); return; }
  if (!el) {
    if (!document.createElement || !document.head) return;
    el = document.createElement("script");
    el.type = "application/ld+json";
    el.id = elementId;
    document.head.appendChild(el);
  }
  el.textContent = jsonLdText(data);
}

// Puts the open product + pick in the URL (or takes it out once closed) and
// refreshes that product's JSON-LD. replaceState only: the pop-up's own
// history entry (pushProductModalHistory) is what Back closes.
function syncProductView() {
  const p = openProductId ? PRODUCTS.find((x) => x.id === openProductId) : null;
  const sel = p ? { id: p.id, style: modalState.style, color: modalState.color, size: modalState.size } : null;
  const nav = typeof window !== "undefined" ? window.history : null;
  const loc = typeof window !== "undefined" ? window.location : null;
  if (nav && loc && typeof urlWithProductView === "function" && typeof nav.replaceState === "function") {
    try {
      const next = urlWithProductView(loc.href, sel);
      if (next !== `${loc.pathname}${loc.search}${loc.hash}`) nav.replaceState(nav.state, "", next);
    } catch { /* address bar update is best-effort */ }
  }
  if (typeof productJsonLd === "function") setJsonLd("product-jsonld", p ? productJsonLd(p, sel, structuredDataHelpers()) : null);
}

// Homepage: a list of the product pages (each page carries its own Product
// data, so Google reads one product per URL). Falls back to the old catalog
// block if product-seo.js isn't loaded.
function renderCatalogJsonLd() {
  const seo = typeof window !== "undefined" && window.CIGProductSeo;
  if (seo && typeof seo.catalogItemListJsonLd === "function") setJsonLd("catalog-jsonld", seo.catalogItemListJsonLd(PRODUCTS));
  else if (typeof catalogJsonLd === "function") setJsonLd("catalog-jsonld", catalogJsonLd(PRODUCTS, structuredDataHelpers()));
}

// On page load: ?product=<id>&color=..&size=.. opens that pop-up. A link to an
// unknown or hidden product just shows the grid (and its params are dropped).
function openProductFromLink(href = typeof window !== "undefined" && window.location ? window.location.href : "") {
  if (!href || typeof parseProductLink !== "function") return false;
  let hasParam = false;
  try { hasParam = new URL(href).searchParams.has("product"); } catch { return false; }
  if (!hasParam) return false;
  const link = parseProductLink(href, PRODUCTS);
  if (link && openProductModal(link.id, link)) return true;
  syncProductView();   // bad link: strip the params, stay on the grid
  return false;
}

// ---------- Product modal dismissal ----------
// On a phone the modal reads as its own screen, so people dismiss it with the
// system Back gesture. Giving it a history entry makes Back close the sheet
// instead of leaving the shop. Every other dismissal unwinds that same entry, so
// the modal and the history stack can't drift apart.
let productModalHasHistoryEntry = false;

function productModalIsOpen() {
  const el = document.getElementById("product-modal");
  return !!el && el.getAttribute("aria-hidden") === "false";
}

function pushProductModalHistory() {
  const nav = typeof window !== "undefined" ? window.history : null;
  if (productModalHasHistoryEntry || !nav) return;
  nav.pushState({ ...nav.state, cigProductModal: true }, "");
  productModalHasHistoryEntry = true;
}

function dismissProductModal() {
  const nav = typeof window !== "undefined" ? window.history : null;
  if (productModalHasHistoryEntry && nav) {
    nav.back();   // the popstate handler below performs the actual close
    return;
  }
  closeModal("product-modal");
}

window.addEventListener("popstate", () => {
  productModalHasHistoryEntry = false;
  if (productModalIsOpen()) closeModal("product-modal");
});

const modalCloseBtn = document.getElementById("modal-close");
if (modalCloseBtn) modalCloseBtn.addEventListener("click", dismissProductModal);

// Tapping the dimmed area outside the sheet closes it, matching the cart drawer.
const productModalEl = document.getElementById("product-modal");
if (productModalEl) {
  productModalEl.addEventListener("click", (e) => {
    if (e.target === productModalEl) dismissProductModal();
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && productModalIsOpen()) dismissProductModal();
});

// ---------- Cart drawer wiring ----------
const cartToggleBtn = document.getElementById("cart-toggle");
const cartCloseBtn = document.getElementById("cart-close");
const cartBackdropEl = document.getElementById("cart-backdrop");
if (cartToggleBtn) cartToggleBtn.addEventListener("click", openCart);
if (cartCloseBtn) cartCloseBtn.addEventListener("click", closeCart);
if (cartBackdropEl) cartBackdropEl.addEventListener("click", closeCart);

// ---------- Promo codes ----------
// Arcade codes (unique per email, one use, 7 days) are checked by the server;
// serverPromos caches the ones it confirmed.
const serverPromos = {};
function promoDetails(code) {
  if (!code) return null;
  if (typeof PROMO_CODES !== "undefined" && PROMO_CODES[code]) return staticPromoIfActive(code);
  return serverPromos[code] || null;
}
// A static code (promo.js) only counts inside its startsAt/endsAt window; the
// server enforces the same window at checkout.
function staticPromoIfActive(code) {
  if (typeof activePromoCode === "function") return activePromoCode(code);
  return typeof PROMO_CODES !== "undefined" ? PROMO_CODES[code] || null : null;
}
function promoMasksLabel(promoInfo) {
  return (promoInfo && promoInfo.eligibleLabel) || "masks";
}
function looksLikeArcadeCode(code) {
  return typeof isArcadeCode === "function" && isArcadeCode(code);
}

const savedPromo = typeof getSavedPromo === "function" ? getSavedPromo() : null;
let promoState = savedPromo && !looksLikeArcadeCode(savedPromo) ? savedPromo : null;

// Crypto checkout on/off: CRYPTO_ENABLED in products.js (missing = off).
const cryptoEnabled = typeof CRYPTO_ENABLED !== "undefined" && CRYPTO_ENABLED === true;
const CRYPTO_NOTE = cryptoEnabled ? " (Crypto checkout gets its 20% off instead.)" : "";

// New PayPal checkouts follow PAYPAL_ENABLED on the host (paypal-status).
// A page (or a test) can set PAYPAL_ENABLED before this file. When it is
// unset, the button stays hidden until paypal-status says enabled === true.
// A failed status request stays off, so a shut-down account never shows the button.
let paypalEnabled = typeof PAYPAL_ENABLED !== "undefined" && PAYPAL_ENABLED === true;

// One element can carry a crypto flag and a PayPal flag. It shows only when
// every flag it has matches. Copy starts hidden in the HTML.
function applyPaymentSwitches() {
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
  const selectors = ["[data-crypto-only]", "[data-crypto-off]", "[data-paypal-only]", "[data-paypal-off]"];
  const nodes = new Map();
  selectors.forEach((selector) => {
    Array.from(document.querySelectorAll(selector)).forEach((el) => {
      if (!nodes.has(el)) nodes.set(el, new Set());
      nodes.get(el).add(selector);
    });
  });
  nodes.forEach((flags, el) => {
    let hidden = false;
    if (flags.has("[data-crypto-only]") && !cryptoEnabled) hidden = true;
    if (flags.has("[data-crypto-off]") && cryptoEnabled) hidden = true;
    if (flags.has("[data-paypal-only]") && !paypalEnabled) hidden = true;
    if (flags.has("[data-paypal-off]") && paypalEnabled) hidden = true;
    el.hidden = hidden;
  });
  // Crypto has no hosted address page, so the ship-to country stays visible.
  if (cryptoEnabled) {
    const intl = document.getElementById("checkout-intl");
    if (intl) intl.hidden = false;
  }
}
function applyCryptoSwitch() {
  applyPaymentSwitches();
}

// Asks the host whether new PayPal orders are on. No-op when PAYPAL_ENABLED
// was already set (tests, or a future inline override).
function loadPayPalSwitch() {
  if (typeof PAYPAL_ENABLED !== "undefined") return Promise.resolve(paypalEnabled);
  if (typeof fetch !== "function") return Promise.resolve(false);
  return fetch("/.netlify/functions/paypal-status", { headers: { Accept: "application/json" } })
    .then((res) => (res && res.ok && typeof res.json === "function" ? res.json() : null))
    .then((data) => {
      paypalEnabled = !!(data && data.enabled === true);
      applyPaymentSwitches();
      syncPayButtons();
      return paypalEnabled;
    })
    .catch(() => false);
}
applyCryptoSwitch();
var paypalSwitchReady = loadPayPalSwitch();

async function applyPromoCode(rawCode, { quiet = false } = {}) {
  const messageEl = quiet ? null : document.getElementById("promo-message");
  const code = (rawCode || "").trim().toUpperCase();
  if (!code) {
    promoState = null;
    if (messageEl) messageEl.textContent = "";
    renderCheckoutSummary();
    return;
  }
  if (typeof PROMO_CODES !== "undefined" && PROMO_CODES[code] && !staticPromoIfActive(code)) {
    promoState = null;
    if (typeof clearSavedPromo === "function") clearSavedPromo();
    const status = typeof promoCodeStatus === "function" ? promoCodeStatus(code) : "expired";
    if (messageEl) {
      messageEl.textContent = status === "not_started" ? "This code isn't active yet." : "This code has expired.";
      messageEl.classList.add("promo-error");
    }
  } else if (typeof PROMO_CODES !== "undefined" && PROMO_CODES[code]) {
    promoState = code;
    if (typeof savePromoWin === "function") savePromoWin(code);
    if (messageEl) { messageEl.textContent = `Code applied — ${PROMO_CODES[code].label} on ${promoMasksLabel(PROMO_CODES[code])}.${CRYPTO_NOTE}`; messageEl.classList.remove("promo-error"); }
  } else if (looksLikeArcadeCode(code)) {
    if (messageEl) { messageEl.textContent = "Checking code…"; messageEl.classList.remove("promo-error"); }
    let result = null;
    try {
      const res = await fetch("/.netlify/functions/validate-promo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      result = await res.json();
    } catch {
      result = { valid: false, error: "That code couldn't be checked. Please try again." };
    }
    if (result && result.valid) {
      serverPromos[code] = { discount: result.discount, label: result.label };
      promoState = code;
      if (typeof savePromoWin === "function") savePromoWin(code);
      if (messageEl) { messageEl.textContent = `Code applied — ${result.label} on masks (ski mask, balaclava, moto mask). One use, with the email that won it.${CRYPTO_NOTE}`; messageEl.classList.remove("promo-error"); }
    } else {
      promoState = null;
      if (typeof clearSavedPromo === "function") clearSavedPromo();
      if (messageEl) { messageEl.textContent = (result && result.error) || "That code isn't valid."; messageEl.classList.add("promo-error"); }
    }
  } else {
    promoState = null;
    if (messageEl) { messageEl.textContent = "That code isn't valid."; messageEl.classList.add("promo-error"); }
  }
  renderCheckoutSummary();
}

// An Arcade code saved by the Arcade page is re-checked before it's applied.
if (savedPromo && looksLikeArcadeCode(savedPromo)) {
  applyPromoCode(savedPromo, { quiet: true });
}

const promoApplyBtn = document.getElementById("promo-apply");
const promoInputEl = document.getElementById("promo-input");
if (promoApplyBtn && promoInputEl) {
  promoApplyBtn.addEventListener("click", () => applyPromoCode(promoInputEl.value));
  promoInputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); applyPromoCode(promoInputEl.value); }
  });
}

// ---------- Checkout ----------
const checkoutBtn = document.getElementById("checkout-btn");
if (checkoutBtn) {
  checkoutBtn.addEventListener("click", () => {
    const cart = getCart();
    if (cart.length === 0) return;
    if (typeof trackSiteEvent === "function") {
      trackSiteEvent("checkout_start");
      trackSiteEvent("checkout_form_view");
    }
    if (promoInputEl && promoState) promoInputEl.value = promoState;
    renderCheckoutSummary();
    // Close the bag first: on phones the drawer is full width and sat on top of
    // the checkout form, so tapping Checkout looked like it did nothing.
    closeCart();
    const checkoutModal = document.getElementById("checkout-modal");
    if (checkoutModal) checkoutModal.setAttribute("aria-hidden", "false");
  });
}
const checkoutCloseBtn = document.getElementById("checkout-close");
if (checkoutCloseBtn) checkoutCloseBtn.addEventListener("click", () => closeModal("checkout-modal"));

// ---------- Ship-to country + shipping (rates: shipping-rates.js) ----------
// A function (not a const) so it's safe to call before this point in the file.
function shipCountryNames() {
  return typeof SHIP_TO_COUNTRIES !== "undefined" ? SHIP_TO_COUNTRIES : { US: "United States" };
}

function selectedShipCountry() {
  const select = document.getElementById("checkout-country");
  const value = select && typeof select.value === "string" ? select.value.trim().toUpperCase() : "";
  return value && shipCountryNames()[value] ? value : "US";
}

// Same quote the server charges (shipping-rates.js). Returns
// { shippingCents, blocked: [product names that can't ship to that country],
//   usOnly: [the subset that ships to the US only] }.
function cartShippingLines(cart) {
  return cart.map((item) => {
    const product = PRODUCTS.find((entry) => entry.id === item.productId);
    return {
      name: product ? product.name : item.name,
      shipping: product && typeof product.shipping === "string" ? product.shipping : null,
      quantity: item.qty,
      // In-hand backstock masks: US flat fee under $75 (shipping-rates.js).
      mask: !!(product && product.liveStock),
      // Shipped by CIG (not Printful): every store country, priced by weight.
      inHand: !!(product && (product.liveStock || (!product.pod && typeof product.shipping !== "string"))),
      weightOz: product && typeof product.shipWeightOz === "number" ? product.shipWeightOz : null,
    };
  });
}

// Items total after promo, in cents, rounded per unit exactly like the server
// (stripe-pricing.js discountedUnitAmount), so the $75 threshold matches.
// Promos are masks only (promo.js promoUnitCents): FW26/27 lines stay full price.
// No stacking: a line at a timed sale price gets no promo (same as the server,
// products.js saleBlocksPromo). item.price is already the sale price during a
// sale (cart.js getCart reprices).
function cartItemOnSale(item, now = Date.now()) {
  const product = typeof PRODUCTS !== "undefined" ? PRODUCTS.find((entry) => entry.id === item.productId) : null;
  if (!product || typeof saleBlocksPromo !== "function" || !saleBlocksPromo(product, now)) return false;
  return selectionOnSale(product, item.style || null, item.color || null, item.size || null, now);
}
function cartMerchandiseCents(cart, promoInfo) {
  const basisPoints = promoInfo && promoInfo.discount ? Math.round(promoInfo.discount * 10000) : 0;
  return cart.reduce((sum, item) => {
    const unit = Math.round(Number(item.price) * 100);
    const charged = cartItemOnSale(item)
      ? unit
      : typeof promoUnitCents === "function"
      ? promoUnitCents(item.productId, unit, basisPoints, promoInfo ? promoInfo.productIds : undefined)
      : unit; // promo.js missing: show full price (the server decides anyway)
    return sum + charged * item.qty;
  }, 0);
}

function cartShippingQuote(cart, country) {
  const lines = cartShippingLines(cart);
  const merchandiseCents = cartMerchandiseCents(cart, promoDetails(promoState));
  if (typeof quoteShipping !== "function") {
    if (country === "US") return { shippingCents: lines.some((l) => l.mask) ? null : 0, blocked: [], usOnly: [] };
    const names = lines.map((line) => line.name);
    return { shippingCents: null, blocked: names, usOnly: names };
  }
  const quote = quoteShipping(lines, country, { merchandiseCents });
  return { shippingCents: quote.shippingCents, blocked: quote.blocked, usOnly: quote.usOnly || quote.blocked };
}

function usOnlyMessage(blocked) {
  return `${blocked.join(", ")} ${blocked.length === 1 ? "ships" : "ship"} to the US only, so international shipping isn't available for this bag.`;
}

// Products that ship abroad but not to some countries (MagSafe cases: not to
// Japan or South Korea, per Printful). byName: { name: [country names] }.
function cantShipToMessage(byName) {
  return Object.entries(byName)
    .map(([name, places]) => `${name} can't ship to ${places.join(" or ")}.`)
    .join(" ");
}

// Disables countries the bag can't ship to and updates the address hints.
function updateShipToOptions(cart) {
  const select = document.getElementById("checkout-country");
  const note = document.getElementById("checkout-shipping-note");
  let blockedNames = [];
  const notHere = {};
  if (select && select.options) {
    Array.from(select.options).forEach((option) => {
      if (option.value === "US") return;
      const quote = cartShippingQuote(cart, option.value);
      option.disabled = quote.shippingCents === null;
      if (quote.usOnly.length) blockedNames = quote.usOnly;
      quote.blocked.filter((name) => !quote.usOnly.includes(name)).forEach((name) => {
        const place = shipCountryNames()[option.value] || option.value;
        (notHere[name] = notHere[name] || []).push(place);
      });
    });
    const current = Array.from(select.options).find((option) => option.value === select.value);
    if (current && current.disabled) select.value = "US";
  }
  const country = selectedShipCountry();
  if (note) {
    let text = blockedNames.length ? usOnlyMessage(blockedNames) : cantShipToMessage(notHere);
    if (!text && country !== "US" && typeof slowDeliveryNote === "function") {
      text = slowDeliveryNote(cartShippingLines(cart), country);
    }
    note.textContent = text;
    note.hidden = !text;
  }
  const maskNote = document.getElementById("checkout-mask-shipping-note");
  if (maskNote) {
    if (typeof MASK_SHIPPING_NOTE === "string") maskNote.textContent = MASK_SHIPPING_NOTE;
    maskNote.hidden = !cartShippingLines(cart).some((line) => line.mask);
  }
  const dutiesNote = document.getElementById("checkout-duties-note");
  if (dutiesNote) dutiesNote.hidden = country === "US";
  const pcccRow = document.getElementById("checkout-pccc-row");
  if (pcccRow) pcccRow.hidden = country !== "KR";
  const stateEl = document.getElementById("checkout-state");
  const zipEl = document.getElementById("checkout-zip");
  if (stateEl) stateEl.placeholder = country === "US" ? "State (e.g. GA)" : "State / Province (optional)";
  if (zipEl) zipEl.placeholder = country === "US" ? "ZIP" : "Postal code";
}

const shipCountryEl = document.getElementById("checkout-country");
if (shipCountryEl && typeof shipCountryEl.addEventListener === "function") {
  shipCountryEl.addEventListener("change", () => renderCheckoutSummary());
}

const intlToggle = document.getElementById("checkout-intl-toggle");
if (intlToggle && typeof intlToggle.addEventListener === "function") {
  intlToggle.addEventListener("click", () => {
    const intl = document.getElementById("checkout-intl");
    if (intl) intl.hidden = false;
    intlToggle.hidden = true;
    const select = document.getElementById("checkout-country");
    if (select && typeof select.focus === "function") select.focus();
    renderCheckoutSummary();
  });
}

function renderCheckoutSummary() {
  const summary = document.getElementById("checkout-summary");
  if (!summary) return;
  const cart = getCart();
  updateShipToOptions(cart);
  const country = selectedShipCountry();
  const shippingQuote = cartShippingQuote(cart, country);
  const shipping = shippingQuote.shippingCents === null ? 0 : shippingQuote.shippingCents / 100;
  const subtotal = cartSubtotal(cart);
  const promoInfo = promoDetails(promoState);
  const discountFraction = promoInfo ? promoInfo.discount : 0;
  const merchandise = cartMerchandiseCents(cart, promoInfo) / 100;
  const discountAmount = subtotal - merchandise;
  const total = merchandise + shipping;

  let rows = cart
    .map((item) => {
      const meta = (typeof bundleCartMeta === "function" && bundleCartMeta(item)) || [item.color, item.size].filter(Boolean).join(" / ");
      return `<div class="checkout-summary-row"><span>${item.name}${meta ? " (" + meta + ")" : ""} &times;${item.qty}</span><span>$${(item.price * item.qty).toFixed(2)}</span></div>`;
    })
    .join("");

  rows += `<div class="checkout-summary-row" style="border-top:1px solid #2a2a2a;margin-top:8px;padding-top:8px;"><span>Subtotal</span><span>$${subtotal.toFixed(2)}</span></div>`;

  if (discountFraction > 0 && discountAmount > 0) {
    rows += `<div class="checkout-summary-row" style="color:var(--gold);"><span>Promo (${promoState}, ${promoMasksLabel(promoInfo)} only)</span><span>&minus;$${discountAmount.toFixed(2)}</span></div>`;
  } else if (discountFraction > 0 && cart.some((item) => cartItemOnSale(item))) {
    // No stacking with sale prices; checkout refuses the code (stripe-pricing.js).
    rows += `<div class="checkout-summary-row promo-error"><span>Promo (${promoState}) doesn't stack with sale prices. Your masks are already on sale, so remove the code.</span><span></span></div>`;
  } else if (discountFraction > 0) {
    // Promos are masks only (promo.js); checkout refuses a code on a bag with no mask.
    rows += `<div class="checkout-summary-row promo-error"><span>Promo (${promoState}) only works on ${promoInfo && promoInfo.eligibleLabel ? promoInfo.eligibleLabel : "masks (ski mask, balaclava, moto mask)"}. Add one or remove the code.</span><span></span></div>`;
  }

  const shippingLabel = shippingQuote.shippingCents === null
    ? "Not available"
    : shipping === 0 ? "Free" : `$${shipping.toFixed(2)}`;
  rows += `<div class="checkout-summary-row"><span>Shipping (${shipCountryNames()[country] || country})</span><span>${shippingLabel}</span></div>`;

  rows += `<div class="checkout-summary-row" style="font-weight:700;"><span>Total</span><span>$${total.toFixed(2)}</span></div>`;

  summary.innerHTML = rows;
}

function checkoutFieldValue(id) {
  const element = document.getElementById(id);
  return element && typeof element.value === "string" ? element.value.trim() : "";
}

function getCheckoutFields() {
  return {
    email: checkoutFieldValue("checkout-email"),
    name: checkoutFieldValue("checkout-name"),
    address: checkoutFieldValue("checkout-address"),
    city: checkoutFieldValue("checkout-city"),
    state: checkoutFieldValue("checkout-state").toUpperCase(),
    zip: checkoutFieldValue("checkout-zip").toUpperCase(),
    country: selectedShipCountry(),
    pccc: checkoutFieldValue("checkout-pccc").replace(/[\s-]/g, "").toUpperCase(),
  };
}

// South Korea customs code: P + 12 digits (the server checks it too).
function validateKoreaCustomsCode(fields) {
  if (fields.country !== "KR") return null;
  return /^P\d{12}$/.test(fields.pccc || "")
    ? null
    : "South Korea orders need your Personal Customs Clearance Code (PCCC): P followed by 12 digits.";
}

const CHECKOUT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function payMethodToken(method) {
  if (method === "stripe") return "card";
  if (method === "paypal") return "paypal";
  if (method === "crypto") return "crypto";
  return "other";
}

function trackCheckout(event, detail) {
  if (typeof trackSiteEvent === "function") trackSiteEvent(event, null, detail);
}

// Card and PayPal collect the street address on their own pages. Crypto does
// not, so it still needs the address here. Returns { field, message } or null.
// `field` is a short token (email, pccc, state...) with no shopper data in it.
function checkoutProblem(fields, method) {
  if (!fields.email || !CHECKOUT_EMAIL_PATTERN.test(fields.email)) {
    return { field: "email", message: "Enter your email to continue." };
  }
  if (method === "crypto") {
    if (!fields.name) return { field: "name", message: "Crypto orders need the name on the shipping address." };
    if (!fields.address) return { field: "address", message: "Crypto orders need a shipping address." };
    if (!fields.city) return { field: "city", message: "Crypto orders need a city." };
    const shippingError = validateCryptoShipping(fields);
    if (shippingError) {
      return { field: /state/i.test(shippingError) ? "state" : "zip", message: shippingError };
    }
  }
  const pcccError = validateKoreaCustomsCode(fields);
  if (pcccError) return { field: "pccc", message: pcccError };
  return null;
}

// Crypto has no hosted address form, so it needs the full address from us:
// state + ZIP in the US, a postal code elsewhere (the server checks the format).
function validateCryptoShipping(fields) {
  if (fields.country === "US") {
    if (!/^[A-Z]{2}$/.test(fields.state)) {
      return "Crypto orders need a US state (2-letter code, e.g. GA).";
    }
    if (!/^\d{5}(-\d{4})?$/.test(fields.zip)) {
      return "Crypto orders need a valid 5-digit US ZIP code.";
    }
  } else if (!fields.zip) {
    return "Crypto orders need a postal code.";
  }
  return null;
}

class StripeCartCompatibilityError extends Error {
  constructor(message) {
    super(message);
    this.name = "StripeCartCompatibilityError";
  }
}

// The server turned the checkout down with a message meant for the shopper
// (e.g. a non-US crypto address), so show it as-is.
class CheckoutRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = "CheckoutRequestError";
  }
}

class CheckoutFingerprintError extends Error {
  constructor(cause) {
    super("Checkout fingerprint generation failed.");
    this.name = "CheckoutFingerprintError";
    this.cause = cause;
  }
}

function stripeStyleForItem(item, product) {
  const productStyles =
    product && Array.isArray(product.styles) ? product.styles : [];
  if (productStyles.length === 0) return null;

  const style =
    typeof itemStyleKey === "function" ? itemStyleKey(item) : item.style;
  if (!productStyles.some((entry) => entry.name === style)) {
    throw new StripeCartCompatibilityError(
      `Your saved ${product.name} selection is missing a valid style. Please remove it from your bag and re-add it before checking out.`,
    );
  }
  return style;
}

function buildCheckoutRequestBody(
  method,
  cart,
  cartToCharge,
  customer,
  promoCode,
) {
  // Every payment method sends only the catalog selection; the server looks up
  // names and prices in products.js. (cartToCharge is no longer used.)
  return {
    items: cart.map((item) => {
      const product = PRODUCTS.find((entry) => entry.id === item.productId);
      return {
        productId: item.productId,
        color: item.color ?? null,
        size: item.size ?? null,
        style: stripeStyleForItem(item, product),
        quantity: item.qty,
      };
    }),
    promoCode: promoCode || null,
    customer,
  };
}

async function addCheckoutFingerprint(
  requestBody,
  promoCode,
  fingerprintApi =
    typeof window !== "undefined"
      ? window.CIGCheckoutFingerprint
      : null,
) {
  try {
    if (
      !fingerprintApi ||
      typeof fingerprintApi.createCheckoutFingerprint !== "function"
    ) {
      throw new Error("Checkout fingerprint utility is unavailable.");
    }

    const checkoutFingerprint =
      await fingerprintApi.createCheckoutFingerprint(
        requestBody.items,
        promoCode,
      );
    if (!/^v1:[a-f0-9]{64}$/.test(checkoutFingerprint)) {
      throw new Error("Checkout fingerprint utility returned an invalid value.");
    }

    return {
      ...requestBody,
      checkoutFingerprint,
    };
  } catch (error) {
    throw new CheckoutFingerprintError(error);
  }
}

// Stripe Checkout session ids only. PayPal and crypto returns have no session id,
// and a made-up id must not be treated as a paid order.
const STRIPE_CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{3,200}$/;

function stripeCheckoutSessionId(value) {
  return typeof value === "string" && STRIPE_CHECKOUT_SESSION_ID.test(value) ? value : null;
}

function handleCheckoutResult({
  location = typeof window !== "undefined" ? window.location : null,
  history = typeof window !== "undefined" ? window.history : null,
  statusElement = document.getElementById("checkout-status"),
} = {}) {
  if (!location) return;

  let url;
  try {
    url = new URL(location.href);
  } catch {
    return;
  }
  const result = url.searchParams.get("checkout");

  // Card checkout (including a session created before this page existed) sends
  // the buyer to the confirmation page. The bag stays until that page hears
  // from Stripe that the session is paid. Cancel never comes through here
  // with a session id, so it cannot clear the bag.
  if (result === "success") {
    const sessionId = stripeCheckoutSessionId(url.searchParams.get("session_id"));
    if (sessionId) {
      const next = `${url.origin}/order-confirmed.html?session_id=${encodeURIComponent(sessionId)}`;
      if (typeof location.replace === "function") location.replace(next);
      else location.href = next;
      return;
    }
  }

  if (!history || !statusElement) return;

  const messages = {
    cancelled:
      "Checkout was cancelled. Your bag is still saved whenever you’re ready.",
    success:
      "You returned from checkout. Payment confirmation is still pending, so your bag has been kept for now.",
    failed:
      "Your payment didn’t go through, so nothing was charged. Your bag is still saved.",
    "us-only":
      "Your PayPal shipping address isn’t in the US, so your payment wasn’t taken. Pick its country under “Ship to” (pillows ship to the US only). Your bag is still saved.",
    "country-mismatch":
      "Your PayPal shipping address didn’t match the country you picked under “Ship to”, so your payment wasn’t taken. Your bag is still saved.",
  };
  const message = messages[result];
  if (!message) return;

  statusElement.textContent = message;
  statusElement.hidden = false;

  url.searchParams.delete("checkout");
  url.searchParams.delete("session_id");
  history.replaceState(
    history.state,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );

  // Stripe cancel_url lands here. Open the bag so the items they didn't buy
  // are on screen, still in local storage.
  if (result === "cancelled" && typeof openCart === "function") openCart();
}

// The three payment functions below call your deployed serverless functions
// (see netlify/functions/). Each returns a hosted checkout URL to redirect to.
const paymentButtons = Array.from(document.querySelectorAll(".pay-btn"));
let checkoutSubmissionPending = false;

function syncPayButtons() {
  paymentButtons.forEach((btn) => {
    if (!btn.dataset) return;
    if (btn.dataset.method === "crypto") {
      btn.hidden = !cryptoEnabled;
      if (!cryptoEnabled) btn.disabled = true;
    }
    if (btn.dataset.method === "paypal") {
      btn.hidden = !paypalEnabled;
      if (!paypalEnabled) btn.disabled = true;
      else if (!checkoutSubmissionPending) btn.disabled = false;
    }
  });
}
syncPayButtons();

paymentButtons.forEach((btn) => {
  btn.addEventListener("click", async () => {
    const method = btn.dataset.method;
    if (checkoutSubmissionPending) return;

    const errorEl = document.getElementById("checkout-error");
    if (method === "crypto" && !cryptoEnabled) {
      errorEl.textContent = "Crypto checkout isn't available right now. Please pay by card.";
      return;
    }
    if (method === "paypal" && !paypalEnabled) {
      errorEl.textContent = "PayPal checkout isn't available right now. Please pay by card.";
      return;
    }
    const fields = getCheckoutFields();
    const loadingEl = document.getElementById("checkout-loading");
    const methodToken = payMethodToken(method);
    errorEl.textContent = "";
    trackCheckout("checkout_pay_click", methodToken);

    const problem = checkoutProblem(fields, method);
    if (problem) {
      trackCheckout("checkout_validation_error", problem.field);
      errorEl.textContent = problem.message;
      return;
    }

    const cart = getCart();
    if (cart.length === 0) {
      errorEl.textContent = "Your bag is empty.";
      return;
    }

    // Print-on-demand items are sent to Printful from a paid card or PayPal
    // order. Toggle: POD_CARD_ONLY in products.js (missing = card only; false
    // since CIG turned PayPal on for FW26, 10/22). Crypto never takes them.
    const podCardOnly = typeof POD_CARD_ONLY === "undefined" || POD_CARD_ONLY !== false;
    const cartHasPod = cart.some((item) => {
      const product = PRODUCTS.find((entry) => entry.id === item.productId);
      return product && product.pod;
    });
    if (cartHasPod && podCardOnly && method !== "stripe") {
      errorEl.textContent = "Made-to-order items can only be paid by card for now.";
      return;
    }
    if (cartHasPod && method === "crypto") {
      errorEl.textContent = "Made-to-order items can be paid by card.";
      return;
    }

    const shipQuote = cartShippingQuote(cart, fields.country);
    if (shipQuote.shippingCents === null) {
      trackCheckout("checkout_validation_error", "country");
      const notHereNames = shipQuote.blocked.filter((name) => !shipQuote.usOnly.includes(name));
      errorEl.textContent = shipQuote.usOnly.length
        ? usOnlyMessage(shipQuote.usOnly)
        : notHereNames.length
          ? cantShipToMessage(Object.fromEntries(notHereNames.map((name) => [name, [shipCountryNames()[fields.country] || fields.country]])))
          : "Shipping isn't available to that country yet.";
      return;
    }

    checkoutSubmissionPending = true;
    const previousDisabledStates = paymentButtons.map(
      (paymentButton) => paymentButton.disabled,
    );
    paymentButtons.forEach((paymentButton) => {
      paymentButton.disabled = true;
    });
    loadingEl.hidden = false;

    try {
      const optinEl = document.getElementById("checkout-optin");
      const marketingConsent = !!(optinEl && optinEl.checked);
      if (
        method !== "stripe"
        && marketingConsent
        && fields.email
        && typeof submitEmail === "function"
      ) {
        submitEmail(fields.email, "checkout");
      }

      const endpoint =
        method === "stripe"
          ? "/.netlify/functions/create-stripe-session"
          : method === "paypal"
          ? "/.netlify/functions/create-paypal-order"
          : "/.netlify/functions/create-coinbase-charge";

      // Promo codes never stack with the 20% crypto discount (the server
      // enforces this too); prices themselves are always computed server-side.
      const checkoutPromo = method === "crypto" ? null : promoState;

      // Card and PayPal collect the street address on their hosted pages (Stripe
      // shipping_address_collection, PayPal shipping on capture). Email stays
      // here so Stripe checkout recovery still gets customer_email. Crypto has
      // no hosted address form, so it still sends the full address. The PCCC
      // is only sent for South Korea (customs needs it on the parcel).
      const country = fields.country;
      const customerFields = method === "crypto"
        ? {
          email: fields.email,
          name: fields.name,
          address: fields.address,
          city: fields.city,
          state: fields.state,
          zip: fields.zip,
          country,
        }
        : { email: fields.email };
      if (country === "KR") customerFields.pccc = fields.pccc;

      let requestBody = buildCheckoutRequestBody(
        method,
        cart,
        cart,
        customerFields,
        checkoutPromo,
      );
      requestBody = {
        ...requestBody,
        customer: {
          ...requestBody.customer,
          marketingConsent,
        },
      };
      // The server prices shipping for this country (missing = US, free).
      if (method === "crypto" || country !== "US") {
        requestBody.shipCountry = country;
      }
      // Pre-launch test order only (see the drop lock above).
      const dropTestCode = DROP_TEST_MODE ? checkoutFieldValue("drop-test-code") : "";
      if (dropTestCode) requestBody.dropTestCode = dropTestCode;
      // Marketing attribution (?src= / utm_*) for BG's reports.
      const attribution =
        typeof window !== "undefined" && window.CIGAttribution
          ? window.CIGAttribution.current()
          : {};
      if (attribution && Object.keys(attribution).length) requestBody.attribution = attribution;
      if (method === "stripe") {
        requestBody = await addCheckoutFingerprint(
          requestBody,
          promoState,
        );
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const data = await res.json();
      if (res.status === 400 && data.error) {
        throw new CheckoutRequestError(data.error);
      }
      if (!res.ok || !data.url) {
        throw new Error(data.error || "Checkout could not be started.");
      }
      trackCheckout("checkout_redirect", methodToken);
      // Save the cart+order id locally in case you want to show an order history later.
      window.location.href = data.url;
    } catch (err) {
      loadingEl.hidden = true;
      const reason = err instanceof CheckoutFingerprintError
        ? "fingerprint"
        : err instanceof CheckoutRequestError
          ? "rejected"
          : "failed";
      trackCheckout("checkout_session_error", `${methodToken}_${reason}`);
      if (err instanceof CheckoutFingerprintError) {
        console.error(
          "Checkout fingerprint generation failed.",
          err.cause,
        );
        errorEl.textContent =
          "Checkout could not be prepared. Please refresh and try again.";
      } else {
        errorEl.textContent = err instanceof StripeCartCompatibilityError
          || err instanceof CheckoutRequestError
          ? err.message
          : "Checkout isn't wired up yet on this deployment — add your API keys per the README, then this button will work. (" +
            err.message +
            ")";
      }
    } finally {
      checkoutSubmissionPending = false;
      paymentButtons.forEach((paymentButton, index) => {
        paymentButton.disabled = previousDisabledStates[index];
      });
    }
  });
});

// ---------- Init ----------
handleCheckoutResult();
renderProductGrid();
openProductFromLink();

// Show the drop-test code box only in test mode.
(function showDropTestRow() {
  const row = typeof document !== "undefined" && document.getElementById ? document.getElementById("drop-test-row") : null;
  if (row) row.hidden = !DROP_TEST_MODE;
})();

// Re-render when the drop opens, for shoppers who left the page open.
(function scheduleDropOpen() {
  const now = Date.now();
  const upcoming = PRODUCTS.filter((p) => dropLocked(p, now)).map((p) => Date.parse(p.dropAt) - now);
  if (!upcoming.length || typeof setTimeout !== "function") return;
  const wait = Math.min.apply(null, upcoming) + 1000;
  if (wait < 2147483647) setTimeout(() => renderProductGrid(), wait);
})();
// Re-render when a timed sale starts or ends (products.js saleStart/saleEnd),
// for shoppers who leave the page open across midnight.
(function scheduleSaleEdges() {
  if (typeof setTimeout !== "function") return;
  const now = Date.now();
  const edges = [];
  PRODUCTS.forEach((p) => {
    if (typeof p.salePrice !== "number") return;
    [p.saleStart, p.saleEnd].forEach((iso) => {
      const at = iso ? Date.parse(iso) : NaN;
      if (Number.isFinite(at) && at > now) edges.push(at - now);
    });
  });
  edges.forEach((wait) => {
    if (wait + 1000 < 2147483647) {
      setTimeout(() => {
        renderProductGrid();
        if (typeof renderCart === "function") renderCart();
      }, wait + 1000);
    }
  });
})();
if (typeof renderCart === "function") renderCart();

// Deep links from emails (thank-you "complete the fit"): cigcompany.com/#product-0008
function productIdFromHash(hash) {
  const match = /^#product-([A-Za-z0-9-]{1,20})$/.exec(String(hash || ""));
  return match ? match[1] : null;
}
(function openLinkedProduct() {
  try {
    if (typeof location === "undefined" || typeof document === "undefined" || !document.getElementById) return;
    const id = productIdFromHash(location.hash);
    if (id && document.getElementById("modal-content")) openProductModal(id);
  } catch {
    /* a bad link never breaks the shop */
  }
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CheckoutFingerprintError,
    StripeCartCompatibilityError,
    addCheckoutFingerprint,
    buildCheckoutRequestBody,
    componentVariantStock,
    cartMerchandiseCents,
    currentPrice,
    dropLocked,
    minPrice,
    handleCheckoutResult,
    stripeCheckoutSessionId,
    notifyVariantLabel,
    openProductFromLink,
    productIdFromHash,
    shouldOfferNotifyMe,
    productTotalStock,
    salePriceNow,
    selectionOnSale,
    variantStock,
  };
}
