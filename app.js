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
    { key: 'p2000', type: 'amount', minSpend: 2000, value: 250, cap: 0 }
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

  function isFoldLocale() {
    const code = currentLang();
    return code === 'zh-TW' || code === 'zh-CN';
  }

  // Convert Chinese fold input (e.g. 9 -> 10% off, 85 -> 15% off, 8.5 -> 15% off) to off%.
  function parsePercentInput(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return null;
    if (isFoldLocale()) {
      if (num < 10) {
        const off = Math.round((10 - num) * 10);
        return off >= 1 && off <= 90 ? off : null;
      }
      if (num >= 10 && num <= 99) {
        const off = Math.round(100 - num);
        return off >= 1 && off <= 90 ? off : null;
      }
      return null;
    }
    const off = Math.round(num);
    return off >= 1 && off <= 90 ? off : null;
  }

  function cloneStateSnapshot(src) {
    return {
      items: src.items.map(it => ({ ...it })),
      coupons: src.coupons.map(c => ({ ...c })),
      shipping: { ...src.shipping }
    };
  }

  function formatCouponLabel(coupon) {
    const t = tr();
    if (!coupon) return t.noCouponUsed;
    let base = '';
    if (coupon.type === 'percent') {
      const tpl = t.couponRulePercent;
      base = fmt(tpl, {
        min: money(coupon.minSpend),
        pct: isFoldLocale() ? formatFold(coupon.value) : coupon.value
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

  // A shared calculation belongs to this navigation entry. It is never a
  // baseline for merging changes into the user's independent local cart.
  let sharedCart = false;
  function publicCartUrl() {
    const publicUrl = new URL(location.href);
    publicUrl.hash = '';
    publicUrl.searchParams.delete('__launch');
    return publicUrl.href;
  }
  function saveSharedCart(cart) {
    const url = new URL(location.href);
    // The worker's initial launch page calls location.replace(), which
    // discards history.state. Pin only its cache mode on a shared draft,
    // never the cart itself. Reload can then open the cached app directly.
    if (url.protocol !== 'file:' && typeof document !== 'undefined' && document.querySelector('link[rel=manifest]')) {
      const installed = navigator.standalone ||
        matchMedia('(display-mode: standalone), (display-mode: minimal-ui)').matches;
      url.searchParams.set('__launch', installed ? 'installed' : 'browser');
    }
    const params = new URLSearchParams(url.hash.slice(1));
    params.delete('state');
    url.hash = params.toString();
    try {
      history.replaceState({ cartSplitDraft: cart }, '', url);
    } catch {
      const encoded = Solver.encodeState(cart);
      if (encoded) location.replace(location.href.split('#')[0] + '#state=' + encoded);
    }
  }

  function loadInitialState() {
    // 1. Check shareable URL fragment (#state=...)
    const hashRaw = location.hash ? location.hash.slice(1) : '';
    if (hashRaw.includes('state=')) {
      const params = new URLSearchParams(hashRaw);
      const shared = Solver.decodeState(params.get('state'));
      if (shared) {
        sharedCart = true;
        const draft = { schemaVersion: SCHEMA_VERSION, ...shared };
        saveSharedCart(draft);
        return draft;
      }
    }
    const restored = sanitizeLoadedState(history.state?.cartSplitDraft);
    if (restored) {
      sharedCart = true;
      saveSharedCart(restored);
      return restored;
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
  let inputMode = 'single';
  let toastTimer = null;

  window.isDirtyInput = () => {
    const bulk = el('bulkInput');
    const name = el('itemName');
    const price = el('itemPrice');
    return Boolean(bulk?.value.trim() || name?.value.trim() || price?.value.trim());
  };

  function uniqueItemId() {
    return 'i_' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '_' + Math.random().toString(36).slice(2));
  }

  // Compare only fields this tab actually edited. IDs distinguish equal prices
  // and equal names. A row removed elsewhere stays removed on unrelated saves.
  function mergeChanges(base, edited, latest, decide) {
    const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
    function merge(a, b, c, path) {
      if (equal(a,b) || equal(b,c)) return c;
      if (equal(a,c)) return b;
      if ([a,b,c].every(v => v && typeof v === 'object' && !Array.isArray(v))) {
        const output = { ...c };
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (k === '__proto__') continue;
          const value = merge(a[k], b[k], c[k], path + '.' + k);
          if (value === undefined) delete output[k];
          else output[k] = value;
        }
        return output;
      }
      if ([a,b,c].every(v => Array.isArray(v) && v.every(r => r && r.id))) {
        const index = rows => new Map(rows.map(r => [r.id, r]));
        const old = index(a), local = index(b), result = index(c);
        for (const id of new Set([...old.keys(), ...local.keys()])) {
          const row = merge(old.get(id), local.get(id), result.get(id), path + '/' + id);
          if (row === undefined) result.delete(id);
          else result.set(id, row);
        }
        return [...result.values()];
      }
      return decide(path, c, b) ? b : c;
    }
    return merge(base, edited, latest, '');
  }

  function copyState(value) { return JSON.parse(JSON.stringify(value)); }

  function chooseChange(field, other, mine) {
    const modal = el('storageConflict');
    el('changeQuestion').textContent = tr().otherTab;
    const [group, id, prop] = field.slice(1).split(/[/.]/);
    const row = state[group]?.find?.(r => r.id === id);
    const t = tr();
    const label = group === 'shipping' ? t.shippingTitle
      : group === 'coupons' ? (row ? formatCouponLabel(row) : t.step2Title)
      : row?.name || (row ? money(row.price) : t.step1Title);
    const describe = value => {
      if (value == null) return t.remove;
      if (typeof value === 'boolean') return value ? '✓' : '✕';
      if (typeof value !== 'object') return prop === 'price' ? money(value) : String(value);
      return group === 'coupons' ? formatCouponLabel(value) : [value.name, money(value.price)].join(' ');
    };
    el('changeField').textContent = label;
    el('keepStored').textContent = '✕  ' + describe(other);
    el('keepMine').textContent = '✓  ' + describe(mine);
    modal.returnValue = '';
    return new Promise(resolve => {
      modal.addEventListener('close', () => resolve(modal.returnValue === 'mine'), { once: true });
      modal.showModal();
    });
  }

  function makeWriter(key, initial, decode, apply, empty, fits) {
    let cursor = copyState(initial);
    let pending = 0;
    let saved = false;
    try { saved = localStorage.getItem(key) !== null; } catch {}
    // Different renderer processes can see cached storage even when the
    // writer lock has changed hands. Detect sibling commits by revision.
    let last = null;
    window.addEventListener('storage', reconcile);
    function reconcile(event) {
      if (event.key !== key && event.key !== null) return;
      if (!event.newValue) { last = null; return; }
      if (!last || event.newValue !== localStorage.getItem(key)) return;
      if (pending) {
        setTimeout(() => reconcile(event), 35);
        return;
      }
      try {
        const incoming = JSON.parse(event.newValue);
        const own = last;
        last = null;
        if (incoming.revision && incoming.revision !== own.id && incoming.parent === own.parent) {
          writeChange(own.next, own.base);
        }
      } catch { /* Ignore malformed records from earlier versions. */ }
    }
    function writeChange(value, undoFrom) {
      const base = undoFrom || cursor;
      const next = copyState(value);
      cursor = next;
      pending++;
      async function commitChange() {
        let accepted = next;
        try {
          // Yield to pending storage notifications before reading the shared record.
          await new Promise(resolve => setTimeout(resolve, 12));
          const raw = localStorage.getItem(key);
          const current = raw ? decode(JSON.parse(raw)) : (saved ? empty() : base);
          const choices = new Map();
          for (;;) {
            let question;
            accepted = mergeChanges(base, next, current || base, (field, other, mine) => {
              if (!choices.has(field)) question ??= [field, other, mine];
              return choices.get(field);
            });
            if (!question) break;
            choices.set(question[0], await chooseChange(...question));
          }
          if (!fits(accepted)) {
            accepted = current || base;
            showToast(tr().maxItemsToast);
          } else {
            let stored = accepted;
            if (!Array.isArray(accepted)) {
              const parent = raw && JSON.parse(raw)?.revision || '';
              const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
              last = { parent, id, base, next };
              stored = { ...accepted, parent, revision: id };
            }
            localStorage.setItem(key, JSON.stringify(stored));
            await new Promise(resolve => setTimeout(resolve, 12));
            saved = true;
          }
        } catch { /* A restricted browser still supports in-memory edits. */ }
        if (--pending === 0 && JSON.stringify(next) !== JSON.stringify(accepted)) {
          cursor = copyState(accepted);
          apply(accepted);
        }
      }
      if (navigator.locks?.request) navigator.locks.request(key, commitChange).catch(() => {
        if (pending > 0) commitChange();
      });
      else commitChange();
    }
    return writeChange;
  }

  const openOwnCart = () => makeWriter(stateStorageKey, state, sanitizeLoadedState, incoming => {
    state = incoming;
    syncInputsFromState();
    renderItems();
    renderCoupons();
    renderResults();
  }, defaultState, row => row.items.length <= Solver.MAX_ITEMS && row.coupons.length <= 30);
  let writeCart = sharedCart ? saveSharedCart : openOwnCart();
  function saveState(from) { writeCart(state, from); }

  function hideToast() {
    const node = el('toast');
    if (!node) return;
    try {
      if (typeof node.hidePopover === 'function' && node.matches(':popover-open')) node.hidePopover();
    } catch {}
    node.hidden = true;
  }

  function showToast(text, options = {}) {
    const node = el('toast');
    const txt = el('toastText');
    const undoBtn = el('toastUndo');
    if (!node || !txt) return;
    txt.textContent = text;
    if (undoBtn) undoBtn.hidden = !options.withUndo;
    node.hidden = false;
    try {
      if (typeof node.showPopover === 'function' && !node.matches(':popover-open')) node.showPopover();
    } catch {}
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, options.withUndo ? 4200 : 1850);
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
    const cap = customCouponType === 'percent' ? Math.max(0, Math.round(Number(el('cCap').value) || 0)) : 0;
    const isPct = customCouponType === 'percent';
    el('cValueLabel').textContent = isPct ? tr().valuePercentLabel : tr().valueAmountLabel;
    el('cCapField').hidden = !isPct;
    el('cValue').step = isPct && isFoldLocale() ? 'any' : '1';
    const offVal = isPct
      ? (parsePercentInput(el('cValue').value) ?? 10)
      : Math.max(1, Math.round(Number(el('cValue').value) || 1));
    el('couponPreview').textContent = '→ ' + formatCouponLabel({
      type: customCouponType,
      minSpend,
      value: offVal,
      cap,
      label: ''
    });
  }

  function renderItems() {
    const t = tr();
    const list = el('itemList');
    list.replaceChildren();
    const total = state.items.reduce((s, it) => s + it.price, 0);
    el('cartSummary').textContent = fmt(currentLang() === 'en' && state.items.length === 1 ? t.cartSummary.replace('items', 'item') : t.cartSummary, { n: state.items.length, total: money(total) });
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
      label.title = t.editPriceHint;
      label.append(priceSpan);
      label.onclick = () => {
        if (li.querySelector('.item-price-input')) return;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '1';
        input.max = '10000000';
        input.step = '1';
        input.inputMode = 'numeric';
        input.className = 'item-price-input';
        input.value = String(item.price);
        input.setAttribute('aria-label', t.itemPricePlaceholder);
        priceSpan.replaceWith(input);
        input.focus();
        input.select();
        let done = false;
        const finish = save => {
          if (done) return;
          done = true;
          if (save) {
            const nextPrice = Solver.sanitizeItem({ name: item.name, price: input.value }, index + 1);
            if (nextPrice && nextPrice.price !== item.price) {
              item.price = nextPrice.price;
              undoBackup = null;
              commit();
              return;
            }
          }
          renderItems();
        };
        input.onblur = () => finish(true);
        input.onkeydown = e => {
          if (e.key === 'Enter') { e.preventDefault(); finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        };
      };

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'chip-remove';
      rm.setAttribute('aria-label', `${t.remove} ${item.name || ''} ${money(item.price)}`.trim());
      rm.textContent = '×';
      rm.onclick = () => {
        removeRow('items', index);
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
        removeRow('coupons', index);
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

    const mobileBar = el('mobileResultBar');
    if (mobileBar) {
      mobileBar.hidden = res.empty;
      if (!res.empty) {
        el('mobileResultSummary').textContent = fmt(t.mobileBarSummary, {
          pay: money(res.totalPayable),
          saved: money(res.totalSavedVsRaw)
        });
      }
    }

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

  function commit(from) {
    saveState(from);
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
      if (existing.qty >= 10) {
        showToast(tr().maxQtyToast);
        return;
      }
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
    el('sharedCart').hidden = !sharedCart;
    el('sharedCart').onclick = () => {
      if (!sharedCart) return;
      history.replaceState(null, '', publicCartUrl());
      sharedCart = false;
      state = loadInitialState();
      writeCart = openOwnCart();
      undoBackup = null;
      hideToast();
      syncInputsFromState();
      translate();
    };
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
    el('moreApps').setAttribute('aria-label', t.otherApps);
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
      try { history.replaceState(history.state, '', url); } catch {}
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
    if (!sharedCart) { try { localStorage.removeItem(stateStorageKey); } catch {} }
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

  function setInputMode(mode) {
    inputMode = mode === 'bulk' ? 'bulk' : 'single';
    const isBulk = inputMode === 'bulk';
    el('bulkBox').hidden = !isBulk;
    el('singleItemForm').hidden = isBulk;
    el('modeSingleBtn').classList.toggle('active', !isBulk);
    el('modeSingleBtn').setAttribute('aria-pressed', String(!isBulk));
    el('modeBulkBtn').classList.toggle('active', isBulk);
    el('modeBulkBtn').setAttribute('aria-pressed', String(isBulk));
  }
  el('modeSingleBtn').onclick = () => { setInputMode('single'); el('itemPrice').focus(); };
  el('modeBulkBtn').onclick = () => { setInputMode('bulk'); el('bulkInput').focus(); };

  el('jumpToResult').onclick = () => {
    const target = el('step3Heading');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  el('bulkInput').addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      el('addBulk').click();
    }
  });

  el('addBulk').onclick = () => {
    const raw = el('bulkInput').value;
    const parsed = Solver.parseBulkItems(raw, state.items.length + 1);
    if (!parsed.length) {
      showToast(tr().invalidPriceToast);
      return;
    }
    const room = Solver.MAX_ITEMS - state.items.length;
    if (room < parsed.length) {
      showToast(tr().maxItemsToast);
      return;
    }
    const toAdd = parsed.slice(0, room).map(it => ({ ...it, id: uniqueItemId() }));
    state.items.push(...toAdd);
    el('bulkInput').value = '';
    undoBackup = null;
    commit();
    showToast(fmt(currentLang() === 'en' && toAdd.length === 1 ? tr().parsedToast.replace('items', 'item') : tr().parsedToast, { n: toAdd.length }));
  };

  el('singleItemForm').onsubmit = event => {
    event.preventDefault();
    const item = Solver.sanitizeItem({
      id: uniqueItemId(),
      name: el('itemName').value,
      price: el('itemPrice').value
    }, state.items.length + 1);
    if (!item) {
      showToast(tr().invalidPriceToast);
      el('itemPrice').focus();
      return;
    }
    if (state.items.length >= Solver.MAX_ITEMS) {
      showToast(tr().maxItemsToast);
      return;
    }
    state.items.push(item);
    el('itemName').value = '';
    el('itemPrice').value = '';
    undoBackup = null;
    commit();
  };

  function removeRow(group, index) {
    undoBackup = cloneStateSnapshot(state);
    state[group].splice(index, 1);
    undoBackup.applied = cloneStateSnapshot(state);
    commit();
    showToast(tr().clearedToast, { withUndo: true });
  }

  function restoreUndo() {
    if (!undoBackup) return;
    const applied = undoBackup.applied;
    const previous = cloneStateSnapshot(undoBackup);
    state = { schemaVersion: SCHEMA_VERSION,
      ...mergeChanges(applied, previous, cloneStateSnapshot(state), () => false) };
    undoBackup = null;
    hideToast();
    syncInputsFromState();
    commit(applied);
  }

  el('loadSample').onclick = () => {
    undoBackup = cloneStateSnapshot(state);
    const sample = Solver.double11Sample();
    state = { schemaVersion: SCHEMA_VERSION, ...sample };
    syncInputsFromState();
    undoBackup.applied = cloneStateSnapshot(state);
    commit();
    showToast(tr().sampleLoadedToast, { withUndo: true });
  };

  el('clearItems').onclick = () => {
    if (!state.items.length) return;
    undoBackup = cloneStateSnapshot(state);
    state.items = [];
    undoBackup.applied = cloneStateSnapshot(state);
    commit();
    showToast(tr().clearedToast, { withUndo: true });
  };

  el('undoClear').onclick = restoreUndo;
  el('toastUndo').onclick = restoreUndo;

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
    if (customCouponType === 'percent') {
      const cur = Number(el('cValue').value);
      if (isFoldLocale()) {
        if (!Number.isFinite(cur) || cur <= 0 || cur > 99 || cur > 90) el('cValue').value = '9';
      } else if (cur > 90) {
        el('cValue').value = '10';
      }
    }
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
    const rawVal = Number(el('cValue').value);
    const val = customCouponType === 'percent' ? parsePercentInput(rawVal) : rawVal;
    const cap = customCouponType === 'percent' ? Number(el('cCap').value || 0) : 0;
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
    const base = publicCartUrl();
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
