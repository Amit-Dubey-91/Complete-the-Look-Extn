(function () {
  "use strict";

  var instances = new WeakMap();

  function normalizeProductId(rawId) {
    if (rawId === null || rawId === undefined) return null;
    var trimmed = String(rawId).trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      return "gid://shopify/Product/" + trimmed;
    }
    var match = /^gid:\/\/shopify\/Product\/(\d+)$/.exec(trimmed);
    return match ? "gid://shopify/Product/" + match[1] : null;
  }

  function formatMoney(amount, currencyCode) {
    var num = Number(amount);
    if (!Number.isFinite(num)) return String(amount || "");
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: currencyCode || "USD",
      }).format(num);
    } catch (_err) {
      return (currencyCode ? currencyCode + " " : "") + num.toFixed(2);
    }
  }

  function isValidResponsePayload(payload) {
    if (!payload || payload.success !== true || !Array.isArray(payload.products)) {
      return false;
    }
    return payload.products.every(function (item) {
      return (
        item &&
        typeof item.id === "string" &&
        typeof item.variantId === "string" &&
        typeof item.title === "string" &&
        typeof item.url === "string" &&
        item.price &&
        typeof item.price.amount === "string"
      );
    });
  }

  function createSkeletonCard() {
    var card = document.createElement("div");
    card.className = "ctl-card ctl-card--skeleton";
    card.setAttribute("aria-hidden", "true");

    var media = document.createElement("div");
    media.className = "ctl-skeleton-media";
    var lineTitle = document.createElement("div");
    lineTitle.className = "ctl-skeleton-line ctl-skeleton-line--title";
    var linePrice = document.createElement("div");
    linePrice.className = "ctl-skeleton-line ctl-skeleton-line--price";
    var btn = document.createElement("div");
    btn.className = "ctl-skeleton-btn";

    card.appendChild(media);
    card.appendChild(lineTitle);
    card.appendChild(linePrice);
    card.appendChild(btn);
    return card;
  }

  function CompleteTheLookWidget(root) {
    this.root = root;
    this.gridEl = root.querySelector("[data-ctl-grid]");
    this.statusEl = root.querySelector("[data-ctl-status]");
    this.productId = root.dataset.productId || "";
    this.variantId = root.dataset.variantId || "";
    this.proxyUrl = root.dataset.proxyUrl || "/apps/complete-the-look";
    this.cartUrl = root.dataset.cartUrl || "/cart.js";
    this.cartAddUrl = root.dataset.cartAddUrl || "/cart/add.js";
    this.showPrice = root.dataset.showPrice !== "false";
    this.showAtc = root.dataset.showAtc !== "false";
    this.maxProducts = Math.min(
      4,
      Math.max(1, parseInt(root.dataset.maxProducts || "4", 10) || 4),
    );
    this.emptyMessage =
      root.dataset.emptyMessage ||
      "No complementary products are available right now.";

    this.requestSeq = 0;
    this.abortController = null;
    this.destroyed = false;

    this.loadRecommendations();
  }

  CompleteTheLookWidget.prototype.setStatus = function (message, type) {
    if (!this.statusEl) return;
    this.statusEl.textContent = message || "";
    this.statusEl.className = "ctl-status";
    if (type === "error") {
      this.statusEl.classList.add("ctl-status--error");
    } else if (type === "success") {
      this.statusEl.classList.add("ctl-status--success");
    }
  };

  CompleteTheLookWidget.prototype.renderSkeletons = function () {
    if (!this.gridEl) return;
    this.gridEl.setAttribute("aria-busy", "true");
    this.gridEl.replaceChildren();
    for (var i = 0; i < this.maxProducts; i += 1) {
      this.gridEl.appendChild(createSkeletonCard());
    }
  };

  CompleteTheLookWidget.prototype.renderEmpty = function () {
    if (!this.gridEl) return;
    this.gridEl.setAttribute("aria-busy", "false");
    this.gridEl.replaceChildren();

    var emptyBox = document.createElement("div");
    emptyBox.className = "ctl-empty";
    emptyBox.textContent = this.emptyMessage;
    this.gridEl.appendChild(emptyBox);
  };

  CompleteTheLookWidget.prototype.renderError = function (message) {
    var self = this;
    if (!self.gridEl) return;
    self.gridEl.setAttribute("aria-busy", "false");
    self.gridEl.replaceChildren();

    var box = document.createElement("div");
    box.className = "ctl-error-box";

    var text = document.createElement("p");
    text.textContent =
      message || "Unable to load recommendations right now. Please try again.";
    box.appendChild(text);

    var retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "ctl-btn ctl-btn--secondary";
    retryBtn.textContent = "Retry";
    retryBtn.addEventListener("click", function () {
      self.loadRecommendations();
    });
    box.appendChild(retryBtn);

    self.gridEl.appendChild(box);
  };

  CompleteTheLookWidget.prototype.fetchCartState = async function (signal) {
    var resp = await fetch(this.cartUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      signal: signal,
    });
    if (!resp.ok) {
      return { cart: null, productIds: [] };
    }
    var cart = await resp.json();
    if (!cart || !Array.isArray(cart.items)) {
      return { cart: cart || null, productIds: [] };
    }
    var seen = new Set();
    var ids = [];
    for (var i = 0; i < cart.items.length; i += 1) {
      var item = cart.items[i];
      var norm = normalizeProductId(item && item.product_id);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        ids.push(norm);
      }
    }
    return { cart: cart, productIds: ids };
  };

  function collectCartSectionIds() {
    var ids = new Set();
    var elements = [
      document.querySelector("cart-drawer"),
      document.querySelector("cart-notification"),
    ];

    for (var i = 0; i < elements.length; i += 1) {
      var el = elements[i];
      if (el && typeof el.getSectionsToRender === "function") {
        try {
          var sections = el.getSectionsToRender();
          if (Array.isArray(sections)) {
            for (var j = 0; j < sections.length; j += 1) {
              var sec = sections[j];
              var secId = sec && (sec.section || sec.id);
              if (typeof secId === "string" && secId) {
                ids.add(secId);
              }
            }
          }
        } catch (_err) {
          // Ignore theme-specific getSectionsToRender errors
        }
      }
    }

    var commonSectionIds = ["cart-drawer", "cart-icon-bubble", "cart-notification"];
    for (var k = 0; k < commonSectionIds.length; k += 1) {
      var name = commonSectionIds[k];
      if (
        document.getElementById("shopify-section-" + name) ||
        document.getElementById(name)
      ) {
        ids.add(name);
      }
    }

    var cartSections = document.querySelectorAll('[id^="shopify-section-"][id*="cart"]');
    cartSections.forEach(function (node) {
      var rawId = node.id.replace(/^shopify-section-/, "");
      if (rawId) {
        ids.add(rawId);
      }
    });

    return Array.from(ids);
  }

  function replaceSectionInnerHtml(sectionHtml, targetSelectors) {
    if (typeof sectionHtml !== "string" || !sectionHtml) return false;
    var parsedDoc = new DOMParser().parseFromString(sectionHtml, "text/html");
    for (var i = 0; i < targetSelectors.length; i += 1) {
      var selector = targetSelectors[i];
      var liveEl = document.querySelector(selector);
      var nextEl = parsedDoc.querySelector(selector);
      if (liveEl && nextEl) {
        liveEl.innerHTML = nextEl.innerHTML;
        return true;
      }
    }
    return false;
  }

  CompleteTheLookWidget.prototype.syncThemeCartUI = function (
    addedData,
    cartState,
    variantId,
  ) {
    var cart = cartState && cartState.cart ? cartState.cart : null;
    var normalizedState = addedData ? Object.assign({}, addedData) : {};
    if (
      !normalizedState.key &&
      Array.isArray(normalizedState.items) &&
      normalizedState.items[0] &&
      normalizedState.items[0].key
    ) {
      normalizedState.key = normalizedState.items[0].key;
    }

    var renderedViaThemeComponent = false;
    var cartDrawer = document.querySelector("cart-drawer");
    var cartNotification = document.querySelector("cart-notification");

    try {
      if (
        cartDrawer &&
        typeof cartDrawer.renderContents === "function" &&
        normalizedState.sections
      ) {
        cartDrawer.renderContents(normalizedState);
        renderedViaThemeComponent = true;
      } else if (
        cartNotification &&
        typeof cartNotification.renderContents === "function" &&
        normalizedState.sections
      ) {
        cartNotification.renderContents(normalizedState);
        renderedViaThemeComponent = true;
      }
    } catch (_err) {
      renderedViaThemeComponent = false;
    }

    try {
      var sections = normalizedState.sections || {};

      if (!renderedViaThemeComponent) {
        if (sections["cart-icon-bubble"]) {
          replaceSectionInnerHtml(sections["cart-icon-bubble"], [
            "#cart-icon-bubble",
            "#shopify-section-cart-icon-bubble",
          ]);
        }

        if (cartDrawer && sections["cart-drawer"]) {
          var updatedDrawer = replaceSectionInnerHtml(sections["cart-drawer"], [
            "#CartDrawer",
            "#shopify-section-cart-drawer",
            "cart-drawer",
          ]);
          if (updatedDrawer && cart && cart.item_count > 0) {
            cartDrawer.classList.remove("is-empty");
          }
        }
      }

      // Ensure header cart count badges stay accurate even on themes without section rendering
      if (cart && typeof cart.item_count === "number") {
        var countBadges = document.querySelectorAll(
          "[data-cart-count], .cart-count-bubble span[aria-hidden='true'], .cart-count",
        );
        countBadges.forEach(function (badge) {
          badge.textContent = String(cart.item_count);
        });
      }

      if (
        typeof window.publish === "function" &&
        window.PUB_SUB_EVENTS &&
        window.PUB_SUB_EVENTS.cartUpdate
      ) {
        window.publish(window.PUB_SUB_EVENTS.cartUpdate, {
          source: "complete-the-look",
          productVariantId: variantId,
          cartData: cart || normalizedState,
        });
      }

      document.dispatchEvent(
        new CustomEvent("complete-the-look:cart-updated", {
          detail: { item: normalizedState, cart: cart },
        }),
      );
    } catch (_err) {
      // Non-fatal: theme-specific cart UI integration is best-effort
    }
  };

  CompleteTheLookWidget.prototype.handleAddToCart = async function (
    product,
    button,
    feedbackEl,
  ) {
    if (button.disabled || this.destroyed) return;

    var originalLabel = button.textContent;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Adding...";
    feedbackEl.textContent = "";
    feedbackEl.className = "ctl-card__feedback";

    try {
      var sectionIds = collectCartSectionIds();
      var addPayload = {
        items: [
          {
            id: String(product.variantId),
            quantity: 1,
          },
        ],
      };
      if (sectionIds.length > 0) {
        addPayload.sections = sectionIds;
        addPayload.sections_url = window.location.pathname;
      }

      var resp = await fetch(this.cartAddUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify(addPayload),
      });

      var data = await resp.json().catch(function () {
        return null;
      });

      if (!resp.ok) {
        var errMsg =
          resp.status === 422
            ? (data && (data.description || data.message)) ||
              "This item is out of stock or unavailable."
            : "Could not add item to cart.";
        feedbackEl.textContent = errMsg;
        feedbackEl.classList.add("ctl-card__feedback--error");
        this.setStatus(errMsg, "error");
        button.disabled = false;
        button.removeAttribute("aria-busy");
        button.textContent = originalLabel;
        return;
      }

      feedbackEl.textContent = "Added to cart";
      feedbackEl.classList.add("ctl-card__feedback--success");
      this.setStatus(product.title + " added to your cart.", "success");

      // Verify live /cart.js state immediately after /cart/add.js and sync theme UI
      var cartState = await this.fetchCartState();
      this.syncThemeCartUI(data, cartState, String(product.variantId));

      // Refresh recommendations so the newly added product is excluded
      await this.loadRecommendations(cartState.productIds);
    } catch (_err) {
      var networkMsg = "Network error while adding to cart.";
      feedbackEl.textContent = networkMsg;
      feedbackEl.classList.add("ctl-card__feedback--error");
      this.setStatus(networkMsg, "error");
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.textContent = originalLabel;
    }
  };

  CompleteTheLookWidget.prototype.renderProducts = function (products) {
    var self = this;
    if (!self.gridEl) return;
    self.gridEl.setAttribute("aria-busy", "false");
    self.gridEl.replaceChildren();

    var visibleProducts = products.slice(0, self.maxProducts);
    if (visibleProducts.length === 0) {
      self.renderEmpty();
      return;
    }

    visibleProducts.forEach(function (product) {
      var card = document.createElement("article");
      card.className = "ctl-card";

      var mediaLink = document.createElement("a");
      mediaLink.className = "ctl-card__media-link";
      mediaLink.href = product.url;
      mediaLink.setAttribute("aria-label", product.title);

      if (product.image && product.image.url) {
        var img = document.createElement("img");
        img.className = "ctl-card__image";
        img.src = product.image.url;
        img.alt = product.image.alt || product.title;
        img.loading = "lazy";
        mediaLink.appendChild(img);
      } else {
        var placeholder = document.createElement("div");
        placeholder.className = "ctl-card__placeholder";
        placeholder.textContent = "No image";
        mediaLink.appendChild(placeholder);
      }
      card.appendChild(mediaLink);

      var title = document.createElement("h3");
      title.className = "ctl-card__title";
      var titleLink = document.createElement("a");
      titleLink.className = "ctl-card__link";
      titleLink.href = product.url;
      titleLink.textContent = product.title;
      title.appendChild(titleLink);
      card.appendChild(title);

      if (self.showPrice && product.price) {
        var priceEl = document.createElement("p");
        priceEl.className = "ctl-card__price";
        priceEl.textContent = formatMoney(
          product.price.amount,
          product.price.currencyCode,
        );
        card.appendChild(priceEl);
      }

      if (self.showAtc) {
        var actions = document.createElement("div");
        actions.className = "ctl-card__actions";

        var button = document.createElement("button");
        button.type = "button";
        button.className = "ctl-btn";
        button.textContent = "Add to Cart";
        button.disabled = !product.available;

        var feedback = document.createElement("p");
        feedback.className = "ctl-card__feedback";
        feedback.setAttribute("aria-live", "polite");

        button.addEventListener("click", function () {
          self.handleAddToCart(product, button, feedback);
        });

        actions.appendChild(button);
        actions.appendChild(feedback);
        card.appendChild(actions);
      }

      self.gridEl.appendChild(card);
    });
  };

  CompleteTheLookWidget.prototype.loadRecommendations = async function (
    prefetchedCartIds,
  ) {
    if (this.destroyed || !this.productId) {
      this.renderEmpty();
      return;
    }

    this.requestSeq += 1;
    var seq = this.requestSeq;

    if (this.abortController) {
      this.abortController.abort();
    }
    this.abortController = new AbortController();
    var signal = this.abortController.signal;

    this.renderSkeletons();

    try {
      var cartIds = Array.isArray(prefetchedCartIds)
        ? prefetchedCartIds
        : (await this.fetchCartState(signal)).productIds;
      if (this.destroyed || seq !== this.requestSeq) return;

      var params = new URLSearchParams();
      params.set("productId", this.productId);
      if (this.variantId) {
        params.set("variantId", this.variantId);
      }
      if (cartIds.length > 0) {
        params.set("cartProductIds", cartIds.join(","));
      }

      var resp = await fetch(this.proxyUrl + "?" + params.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        signal: signal,
      });

      if (this.destroyed || seq !== this.requestSeq) return;

      if (!resp.ok) {
        this.renderError();
        return;
      }

      var data = await resp.json();
      if (this.destroyed || seq !== this.requestSeq) return;

      if (!isValidResponsePayload(data)) {
        this.renderError();
        return;
      }

      if (data.products.length === 0) {
        this.renderEmpty();
        return;
      }

      this.renderProducts(data.products);
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      if (!this.destroyed && seq === this.requestSeq) {
        this.renderError();
      }
    }
  };

  CompleteTheLookWidget.prototype.destroy = function () {
    this.destroyed = true;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  };

  function initRoots(container) {
    var scope = container || document;
    var roots = scope.querySelectorAll("[data-ctl-root]");
    roots.forEach(function (root) {
      if (!instances.has(root)) {
        instances.set(root, new CompleteTheLookWidget(root));
      }
    });
  }

  function destroyRoots(container) {
    var scope = container || document;
    var roots = scope.querySelectorAll("[data-ctl-root]");
    roots.forEach(function (root) {
      var widget = instances.get(root);
      if (widget) {
        widget.destroy();
        instances.delete(root);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      initRoots(document);
    });
  } else {
    initRoots(document);
  }

  document.addEventListener("shopify:section:load", function (event) {
    initRoots(event.target);
  });

  document.addEventListener("shopify:section:unload", function (event) {
    destroyRoots(event.target);
  });
})();

