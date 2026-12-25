'use strict';

(() => {
  const el = id => document.getElementById(id);
  const langStorageKey = 'cart-split.language';
  const stateStorageKey = 'cart-split.state';
  const SCHEMA_VERSION = 1;
  const Solver = window.CartSplitSolver;

  const PRESET_COUPONS = [
    { key: 'p999', type: 'amount', minSpend: 999, value: 100, cap: 0 },
    { key: 'p1500_9', type: 'percent', minSpend: 1500, value: 10, cap: 300 },
    { key: 'p2000', type: 'amount', minSpend: 2000, value: 250, cap: 0 },
    { key: 'p3000', type: 'amount', minSpend: 3000, value: 400, cap: 0 },
    { key: 'p1000_85', type: 'percent', minSpend: 1000, value: 15, cap: 250 }
  ];

  const defaultState = () => ({
    schemaVersion: SCHEMA_VERSION,
    items: [],
    coupons: [
      { id: 'c_def1', label: '', type: 'amount', minSpend: 999, value: 100, cap: 0, qty: 1, enabled: true },
      { id: 'c_def2', label: '', type: 'percent', minSpend: 1500, value: 10, cap: 300, qty: 1, enabled: true }
    ],
    shipping: { fee: 60, freeThreshold: 499, checkAfterDiscount: true }
  });

  // Global error escape hatch so users never face a silent broken screen.
  const showErrorBanner = () => {
    const banner = el('errorBanner');
    if (banner) banner.hidden = false;
  };
  window.addEventListener('error', showErrorBanner);
  window.addEventListener('unhandledrejection', showErrorBanner);

  // Language state
  const languageSelect = el('language');
  let langChoice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  try { langChoice ||= matchLanguage(localStorage.getItem(langStorageKey)); } catch {}

  const currentLang = () => langChoice || detectLanguage(navigator.languages, navigator.language);
  const tr = () => messages[currentLang()] || messages.en;
  const fmt = (template, vars) => String(template || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  const money = n => '$' + Number(n || 0).toLocaleString('en-US');

  // Render **bold** segments safely using DOM nodes (no innerHTML).
  function setEmphasisText(node, text) {
    if (!node) return;
    node.replaceChildren();
    const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(2, -2);
        node.append(strong);
      } else if (part) {
        node.append(document.createTextNode(part));
      }
    }
  }

  // Format fold label for Chinese locales (e.g. 10% off -> 9 折, 15% off -> 85 折).
  function formatFold(offPct) {
    const remain = 100 - offPct;
    if (remain % 10 === 0) return String(remain / 10);
    return String(remain);
  }

  function formatCouponLabel(coupon) {
    const t = tr();
    if (!coupon) return t.noCouponUsed;
    let base = '';
    if (coupon.type === 'percent') {
      base = fmt(t.couponRulePercent, {
        min: money(coupon.minSpend),
        pct: coupon.value,
        fold: formatFold(coupon.value)
      });
    } else {
      base = fmt(t.couponRuleAmount, {
        min: money(coupon.minSpend),
        val: money(coupon.value)
      });
    }
    if (coupon.cap > 0) base += fmt(t.couponRuleCap, { cap: money(coupon.cap) });
    return coupon.label ? coupon.label + ' · ' + base : base;
  }

  // Safe browser storage persistence with schemaVersion and corrupt-data fallback.
  function sanitizeLoadedState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const items = Array.isArray(raw.items)
      ? raw.items.map((it, idx) => Solver.sanitizeItem(it, idx + 1)).filter(Boolean).slice(0, Solver.MAX_ITEMS)
      : [];
    const coupons = Array.isArray(raw.coupons)
      ? raw.coupons.map((c, idx) => Solver.sanitizeCoupon(c, idx + 1)).slice(0, 30)
      : defaultState().coupons;
    const shipping = Solver.sanitizeShipping(raw.shipping);
    return { schemaVersion: SCHEMA_VERSION, items, coupons, shipping };
  }

  function loadInitialState() {
    // 1. Check shareable URL fragment (#state=...)
    const hashRaw = location.hash ? location.hash.slice(1) : '';
    if (hashRaw.includes('state=')) {
      const params = new URLSearchParams(hashRaw);
      const shared = Solver.decodeState(params.get('state'));
      if (shared) {
        if (location.protocol !== 'file:') {
          params.delete('state');
          const rest = params.toString();
          try {
            history.replaceState(null, '', location.pathname + location.search + (rest ? '#' + rest : ''));
          } catch {}
        }
        return { schemaVersion: SCHEMA_VERSION, ...shared };
      }
    }
    // 2. Fallback to safe saved storage
    try {
      const text = localStorage.getItem(stateStorageKey);
      if (text) {
        const parsed = JSON.parse(text);
        const cleaned = sanitizeLoadedState(parsed);
        if (cleaned) return cleaned;
      }
    } catch {}
    // 3. Default fresh cart (preloaded with helpful default coupons, ready in 1 second)
    return defaultState();
  }

  let state = loadInitialState();
  let undoBackup = null;
  let lastResult = null;
  let customCouponType = 'amount';
  let toastTimer = null;

  window.isDirtyInput = () => {
    const bulk = el('bulkInput');
    const name = el('itemName');
    const price = el('itemPrice');
    return Boolean(bulk?.value.trim() || name?.value.trim() || price?.value.trim());
  };

  function saveState() {
    try {
      localStorage.setItem(stateStorageKey, JSON.stringify({
        schemaVersion: SCHEMA_VERSION,
        items: state.items,
        coupons: state.coupons,
        shipping: state.shipping
      }));
    } catch {}
  }

  function showToast(text) {
    const node = el('toast');
    if (!node) return;
    node.textContent = text;
    node.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.hidden = true;
    }, 1850);
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function makePlanText(result) {
    const t = tr();
    if (!result || result.empty) return t.appTitle + ' — ' + t.emptyCartHint;
    const lines = [
      `${t.appTitle} (${RELEASE} · Beta)`,
      `${t.resultPayable}: ${money(result.totalPayable)} | ${t.resultSaved}: ${money(result.totalSavedVsRaw)} | ${t.resultDiscount}: -${money(result.totalDiscount)} | ${t.resultShipping}: ${money(result.totalShipping)}`
    ];
    if (result.savedVsSingleOrder > 0) {
      lines.push(fmt(t.vsSingleBetter, { diff: money(result.savedVsSingleOrder) }));
    }
    lines.push('');
    result.orders.forEach((o, idx) => {
      const title = fmt(t.orderLabel, { n: idx + 1 });
      const cLabel = o.coupon ? formatCouponLabel(o.coupon) : t.noCouponUsed;
      lines.push(`[${title}] ${cLabel}`);
      for (const it of o.items) {
        lines.push(`  - ${it.name || t.itemCountUnit} ${money(it.price)}`);
      }
      const shipTxt = o.shipping === 0 ? t.orderFreeShip : money(o.shipping);
      lines.push(`  ${t.orderSubtotal} ${money(o.subtotal)} / ${t.orderDiscount} -${money(o.discount)} / ${t.orderShipping} ${shipTxt} => ${t.orderPayable} ${money(o.payable)}`);
      for (const h of (o.hints || [])) {
        if (h.kind === 'shipping') {
          lines.push('  * ' + fmt(t.hintShipping, { gap: money(h.gap), gain: money(h.gain) }));
        } else {
          lines.push('  * ' + fmt(t.hintCoupon, { gap: money(h.gap), name: formatCouponLabel(h.coupon), gain: money(h.gain) }));
        }
      }
      lines.push('');
    });
    return lines.join('\n').trim();
  }

  // Rendering helpers
  function renderPresetChips() {
    const host = el('presetChips');
    host.replaceChildren();
    for (const preset of PRESET_COUPONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.textContent = '+ ' + formatCouponLabel({ ...preset, label: '' });
      btn.onclick = () => addOrIncrementCoupon(preset);
      host.append(btn);
    }
  }

  function renderCouponPreview() {
    const minSpend = Math.max(0, Math.round(Number(el('cMinSpend').value) || 0));
    const value = Math.max(1, Math.round(Number(el('cValue').value) || 1));
    const cap = Math.max(0, Math.round(Number(el('cCap').value) || 0));
    el('cValueLabel').textContent = customCouponType === 'percent' ? tr().valuePercentLabel : tr().valueAmountLabel;
    el('couponPreview').textContent = '→ ' + formatCouponLabel({
      type: customCouponType,
      minSpend,
      value: customCouponType === 'percent' ? Math.min(90, value) : value,
      cap,
      label: ''
    });
  }

  function renderItems() {
    const t = tr();
    const list = el('itemList');
    list.replaceChildren();
    const total = state.items.reduce((s, it) => s + it.price, 0);
    el('cartSummary').textContent = fmt(t.cartSummary, { n: state.items.length, total: money(total) });
    el('emptyCartHint').hidden = state.items.length > 0;
    el('undoClear').hidden = !undoBackup;
    el('clearItems').disabled = state.items.length === 0;

    state.items.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'item-chip';
      const label = document.createElement('span');
      label.className = 'item-text';
      if (item.name) {
        label.append(document.createTextNode(item.name + ' '));
      }
      const priceSpan = document.createElement('span');
      priceSpan.className = 'item-price';
      priceSpan.textContent = money(item.price);
      label.append(priceSpan);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'chip-remove';
      rm.setAttribute('aria-label', `${t.remove} ${item.name || ''} ${money(item.price)}`.trim());
      rm.textContent = '×';
      rm.onclick = () => {
        state.items.splice(index, 1);
        undoBackup = null;
        commit();
      };
      li.append(label, rm);
      list.append(li);
    });
  }

  function renderCoupons() {
    const t = tr();
    const list = el('couponList');
    list.replaceChildren();
    el('noCouponsHint').hidden = state.coupons.length > 0;

    state.coupons.forEach((c, index) => {
      const li = document.createElement('li');
      li.className = 'coupon-row' + (c.enabled ? '' : ' disabled');

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.className = 'coupon-toggle';
      toggle.checked = c.enabled !== false;
      toggle.setAttribute('aria-label', t.toggleCoupon + ' ' + formatCouponLabel(c));
      toggle.onchange = () => {
        c.enabled = toggle.checked;
        commit();
      };

      const desc = document.createElement('span');
      desc.className = 'coupon-desc';
      desc.textContent = formatCouponLabel(c);

      const qtyBox = document.createElement('div');
      qtyBox.className = 'qty-control';
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.className = 'qty-btn';
      minus.textContent = '−';
      minus.setAttribute('aria-label', '-1');
      minus.disabled = c.qty <= 1;
      minus.onclick = () => {
        if (c.qty > 1) {
          c.qty -= 1;
          commit();
        }
      };
      const qtyVal = document.createElement('span');
      qtyVal.className = 'qty-val';
      qtyVal.textContent = String(c.qty);
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.className = 'qty-btn';
      plus.textContent = '+';
      plus.setAttribute('aria-label', '+1');
      plus.disabled = c.qty >= 10;
      plus.onclick = () => {
        if (c.qty < 10) {
          c.qty += 1;
          commit();
        }
      };
      qtyBox.append(minus, qtyVal, plus);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'chip-remove';
      rm.setAttribute('aria-label', t.remove + ' ' + formatCouponLabel(c));
      rm.textContent = '×';
      rm.onclick = () => {
        state.coupons.splice(index, 1);
        commit();
      };

      li.append(toggle, desc, qtyBox, rm);
      list.append(li);
    });
  }

  function renderResults() {
    const t = tr();
    const res = Solver.optimizeCart(state.items, state.coupons, state.shipping);
    lastResult = res;

    el('totalPayable').textContent = money(res.totalPayable);
    el('totalSaved').textContent = money(res.totalSavedVsRaw);
    el('totalDiscount').textContent = res.totalDiscount > 0 ? '-' + money(res.totalDiscount) : '$0';
    el('totalShipping').textContent = money(res.totalShipping);

    const badge = el('solverBadge');
    if (res.empty) {
      badge.hidden = true;
    } else {
      badge.hidden = false;
      badge.textContent = res.exact ? t.modeExact : t.modeHeuristic;
      badge.className = 'badge' + (res.exact ? '' : ' heuristic');
    }

    const cmp = el('singleCompare');
    if (res.empty) {
      cmp.hidden = true;
    } else if (res.savedVsSingleOrder > 0) {
      cmp.hidden = false;
      cmp.className = 'compare-pill';
      cmp.textContent = fmt(t.vsSingleBetter, { diff: money(res.savedVsSingleOrder) });
    } else {
      cmp.hidden = false;
      cmp.className = 'compare-pill neutral';
      cmp.textContent = t.vsSingleSame;
    }

    el('copyPlan').disabled = res.empty;
    el('sharePlan').disabled = res.empty;
    el('downloadTxt').disabled = res.empty;

    const list = el('orderList');
    list.replaceChildren();
    res.orders.forEach((order, idx) => {
      const card = document.createElement('article');
      card.className = 'order-card';

      const head = document.createElement('div');
      head.className = 'order-head';
      const title = document.createElement('span');
      title.className = 'order-title';
      title.textContent = fmt(t.orderLabel, { n: idx + 1 });
      const tag = document.createElement('span');
      tag.className = 'order-coupon-tag' + (order.coupon ? '' : ' none');
      tag.textContent = order.coupon ? formatCouponLabel(order.coupon) : t.noCouponUsed;
      head.append(title, tag);

      const ul = document.createElement('ul');
      ul.className = 'order-items';
      order.items.forEach((it, itemIdx) => {
        const li = document.createElement('li');
        const nameSpan = document.createElement('span');
        nameSpan.className = 'name';
        nameSpan.textContent = it.name || `#${itemIdx + 1}`;
        const priceSpan = document.createElement('span');
        priceSpan.className = 'num-text';
        priceSpan.textContent = money(it.price);
        li.append(nameSpan, priceSpan);
        ul.append(li);
      });

      const meta = document.createElement('div');
      meta.className = 'order-meta num-text';
      const breakdown = document.createElement('span');
      const shipStr = order.shipping === 0 ? t.orderFreeShip : money(order.shipping);
      breakdown.textContent = `${t.orderSubtotal} ${money(order.subtotal)} · ${t.orderDiscount} -${money(order.discount)} · ${t.orderShipping} ${shipStr}`;
      const paySpan = document.createElement('span');
      paySpan.className = 'pay';
      paySpan.textContent = `${t.orderPayable} ${money(order.payable)}`;
      meta.append(breakdown, paySpan);

      card.append(head, ul, meta);

      if (order.hints && order.hints.length) {
        const hintsDiv = document.createElement('div');
        hintsDiv.className = 'order-hints';
        for (const h of order.hints) {
          const line = document.createElement('div');
          line.className = 'hint-line';
          if (h.kind === 'shipping') {
            line.textContent = fmt(t.hintShipping, { gap: money(h.gap), gain: money(h.gain) });
          } else {
            line.textContent = fmt(t.hintCoupon, {
              gap: money(h.gap),
              name: formatCouponLabel(h.coupon),
              gain: money(h.gain)
            });
          }
          hintsDiv.append(line);
        }
        card.append(hintsDiv);
      }

      list.append(card);
    });

    const unusedSec = el('unusedSection');
    const unusedList = el('unusedList');
    unusedList.replaceChildren();
    if (!res.empty && res.unusedCoupons.length) {
      unusedSec.hidden = false;
      for (const c of res.unusedCoupons) {
        const chip = document.createElement('span');
        chip.className = 'unused-tag';
        chip.textContent = formatCouponLabel(c);
        unusedList.append(chip);
      }
    } else {
      unusedSec.hidden = true;
    }
  }

  function commit() {
    saveState();
    renderItems();
    renderCoupons();
    renderResults();
  }

  function addOrIncrementCoupon(preset) {
    const existing = state.coupons.find(c =>
      c.type === preset.type &&
      c.minSpend === preset.minSpend &&
      c.value === preset.value &&
      (c.cap || 0) === (preset.cap || 0)
    );
    if (existing) {
      existing.enabled = true;
      existing.qty = Math.min(10, existing.qty + 1);
    } else {
      state.coupons.push(Solver.sanitizeCoupon({
        id: 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
        label: '',
        type: preset.type,
        minSpend: preset.minSpend,
        value: preset.value,
        cap: preset.cap || 0,
        qty: 1,
        enabled: true
      }, state.coupons.length + 1));
    }
    commit();
  }

  // Translation
  el('version').textContent = RELEASE + ' · Beta';
  languageSelect.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) languageSelect.add(new Option(text.name, code));

  function translate() {
    const code = currentLang();
    const t = messages[code] || messages.en;
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = t.appTitle;
    languageSelect.options[0].textContent = t.auto;
    languageSelect.value = langChoice || 'auto';
    for (const id of ['language', 'help', 'close']) el(id).setAttribute('aria-label', t[id]);
    el('bulkInput').setAttribute('placeholder', t.bulkPlaceholder);
    el('itemName').setAttribute('placeholder', t.itemNamePlaceholder);
    el('itemPrice').setAttribute('placeholder', t.itemPricePlaceholder);
    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (['helpIntro', 'helpAlgo', 'helpPrivacy'].includes(key)) {
        setEmphasisText(node, t[key]);
      } else if (t[key] !== undefined) {
        node.textContent = t[key];
      }
    }
    el('otherAppsLink').setAttribute('aria-label', t.otherApps);
    renderPresetChips();
    renderCouponPreview();
    renderItems();
    renderCoupons();
    renderResults();
  }

  languageSelect.onchange = () => {
    langChoice = matchLanguage(languageSelect.value);
    try {
      if (langChoice) localStorage.setItem(langStorageKey, langChoice);
      else localStorage.removeItem(langStorageKey);
    } catch {}
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      try { history.replaceState(null, '', url); } catch {}
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!langChoice) translate(); });

  // Event bindings
  const dialog = el('helpDialog');
  el('help').onclick = () => dialog.showModal();

  el('reloadPage').onclick = () => {
    try { location.replace(location.href.split('#')[0]); } catch { history.go(0); }
  };
  el('resetAllData').onclick = () => {
    try { localStorage.removeItem(stateStorageKey); } catch {}
    state = defaultState();
    undoBackup = null;
    el('errorBanner').hidden = true;
    syncInputsFromState();
    commit();
  };

  function syncInputsFromState() {
    el('freeThreshold').value = String(state.shipping.freeThreshold);
    el('shippingFee').value = String(state.shipping.fee);
    el('shipAfterDiscount').checked = state.shipping.checkAfterDiscount !== false;
  }

  el('addBulk').onclick = () => {
    const raw = el('bulkInput').value;
    const parsed = Solver.parseBulkItems(raw, state.items.length + 1);
    if (!parsed.length) {
      showToast(tr().invalidPriceToast);
      return;
    }
    const room = Solver.MAX_ITEMS - state.items.length;
    const toAdd = parsed.slice(0, Math.max(0, room));
    state.items.push(...toAdd);
    el('bulkInput').value = '';
    undoBackup = null;
    commit();
    showToast(fmt(tr().parsedToast, { n: toAdd.length }));
  };

  el('singleItemForm').onsubmit = event => {
    event.preventDefault();
    const item = Solver.sanitizeItem({
      id: 'i_' + Date.now().toString(36) + '_' + (state.items.length + 1),
      name: el('itemName').value,
      price: el('itemPrice').value
    }, state.items.length + 1);
    if (!item) {
      showToast(tr().invalidPriceToast);
      el('itemPrice').focus();
      return;
    }
    if (state.items.length < Solver.MAX_ITEMS) {
      state.items.push(item);
      el('itemName').value = '';
      el('itemPrice').value = '';
      undoBackup = null;
      commit();
    }
  };

  el('loadSample').onclick = () => {
    const sample = Solver.double11Sample();
    state = { schemaVersion: SCHEMA_VERSION, ...sample };
    undoBackup = null;
    syncInputsFromState();
    commit();
  };

  el('clearItems').onclick = () => {
    if (!state.items.length) return;
    undoBackup = state.items.slice();
    state.items = [];
    commit();
    showToast(tr().clearedToast);
  };

  el('undoClear').onclick = () => {
    if (!undoBackup) return;
    state.items = undoBackup.slice();
    undoBackup = null;
    commit();
  };

  // Shipping controls
  const onShippingChange = () => {
    state.shipping = Solver.sanitizeShipping({
      fee: el('shippingFee').value,
      freeThreshold: el('freeThreshold').value,
      checkAfterDiscount: el('shipAfterDiscount').checked
    });
    saveState();
    renderResults();
  };
  el('freeThreshold').oninput = onShippingChange;
  el('shippingFee').oninput = onShippingChange;
  el('shipAfterDiscount').onchange = onShippingChange;

  // Custom coupon form
  const setCouponType = type => {
    customCouponType = type === 'percent' ? 'percent' : 'amount';
    el('typeAmount').classList.toggle('active', customCouponType === 'amount');
    el('typeAmount').setAttribute('aria-pressed', String(customCouponType === 'amount'));
    el('typePercent').classList.toggle('active', customCouponType === 'percent');
    el('typePercent').setAttribute('aria-pressed', String(customCouponType === 'percent'));
    if (customCouponType === 'percent' && Number(el('cValue').value) > 90) el('cValue').value = '10';
    renderCouponPreview();
  };
  el('typeAmount').onclick = () => setCouponType('amount');
  el('typePercent').onclick = () => setCouponType('percent');
  for (const id of ['cMinSpend', 'cValue', 'cCap', 'cQty']) {
    el(id).oninput = renderCouponPreview;
  }

  el('couponForm').onsubmit = event => {
    event.preventDefault();
    const minSpend = Number(el('cMinSpend').value);
    const val = Number(el('cValue').value);
    const cap = Number(el('cCap').value || 0);
    const qty = Number(el('cQty').value || 1);
    if (!Number.isFinite(minSpend) || minSpend < 0 || !Number.isFinite(val) || val <= 0 ||
        (customCouponType === 'percent' && val > 90)) {
      showToast(tr().invalidCouponToast);
      return;
    }
    state.coupons.push(Solver.sanitizeCoupon({
      id: 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
      label: '',
      type: customCouponType,
      minSpend,
      value: val,
      cap: Math.max(0, cap),
      qty,
      enabled: true
    }, state.coupons.length + 1));
    commit();
  };

  // Output actions: copy, share, download .txt
  el('copyPlan').onclick = async () => {
    if (!lastResult || lastResult.empty) return;
    const ok = await copyText(makePlanText(lastResult));
    showToast(ok ? tr().copiedToast : makePlanText(lastResult).slice(0, 60));
  };

  el('sharePlan').onclick = async () => {
    if (!lastResult || lastResult.empty) return;
    const encoded = Solver.encodeState(state);
    const base = location.href.split('#')[0];
    const url = encoded ? base + '#state=' + encoded : base;
    if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try {
        await navigator.share({ title: tr().appTitle, url });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(url);
    showToast(ok ? tr().sharedToast : url.slice(0, 60));
  };

  el('downloadTxt').onclick = () => {
    if (!lastResult || lastResult.empty) return;
    const blob = new Blob([makePlanText(lastResult) + '\n'], { type: 'text/plain;charset=utf-8' });
    const a = Object.assign(document.createElement('a'), {
      download: 'cart-split-plan.txt',
      href: URL.createObjectURL(blob)
    });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // Global keyboard shortcuts: ? opens help when not typing in an input.
  document.addEventListener('keydown', event => {
    const tag = document.activeElement?.tagName;
    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey &&
        tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !dialog.open) {
      event.preventDefault();
      dialog.showModal();
    }
  });

  // Initialize
  syncInputsFromState();
  translate();
})();
