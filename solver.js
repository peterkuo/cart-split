'use strict';

// Pure optimization and parsing logic for Cart Split (拆單算券機).
// Zero DOM or network dependencies so Node tests can verify invariants directly.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CartSplitSolver = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const EXACT_LIMIT = 14;
  const MAX_ITEMS = 80;
  const MAX_PRICE = 10000000;

  // Deterministic PRNG (Mulberry32) for reproducible heuristic multi-start runs.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clampInt(value, min, max, fallback) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function sanitizePrice(value) {
    const cleaned = String(value ?? '').replace(/[,\s$NTnt元¥￥]/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    if (!Number.isFinite(n) || n <= 0) return null;
    const rounded = Math.round(n);
    if (rounded <= 0 || rounded > MAX_PRICE) return null;
    return rounded;
  }

  function sanitizeItem(raw, fallbackIndex) {
    const price = sanitizePrice(raw?.price);
    if (!price) return null;
    const name = String(raw?.name ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 32);
    return {
      id: String(raw?.id || ('i' + fallbackIndex)),
      name,
      price
    };
  }

  function sanitizeCoupon(raw, fallbackIndex) {
    const type = raw?.type === 'percent' ? 'percent' : 'amount';
    const minSpend = clampInt(raw?.minSpend, 0, MAX_PRICE, 0);
    const qty = clampInt(raw?.qty ?? 1, 1, 10, 1);
    const enabled = raw?.enabled !== false;
    const cap = clampInt(raw?.cap ?? 0, 0, MAX_PRICE, 0);
    let value;
    if (type === 'percent') {
      // value stores discount percentage off (e.g., 10 = 10% off = 9折, 15 = 15% off = 85折).
      value = clampInt(raw?.value, 1, 90, 10);
    } else {
      value = clampInt(raw?.value, 1, MAX_PRICE, 100);
    }
    const label = String(raw?.label ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 36);
    return {
      id: String(raw?.id || ('c' + fallbackIndex)),
      label,
      type,
      minSpend,
      value,
      cap,
      qty,
      enabled
    };
  }

  function sanitizeShipping(raw) {
    return {
      fee: clampInt(raw?.fee ?? 60, 0, 10000, 60),
      freeThreshold: clampInt(raw?.freeThreshold ?? 499, 0, MAX_PRICE, 499),
      checkAfterDiscount: raw?.checkAfterDiscount !== false
    };
  }

  // Parse bulk pasted items:
  // Supports "1290 650 390", "藍牙耳機 1290\n護手霜 650", "1290, 650, 390",
  // "650 護手霜", "耳機 1290 滑鼠 890", "耳機: 1,290元", and "咖啡 250*2" / "250x2".
  function parseBulkItems(text, startIndex = 1) {
    const raw = String(text ?? '').trim();
    if (!raw) return [];
    const results = [];
    const lines = raw.split(/[\r\n;；、]+/).map(s => s.trim()).filter(Boolean);
    let idx = startIndex;

    const pushItem = (name, priceToken, qty = 1) => {
      const price = sanitizePrice(priceToken);
      if (!price) return false;
      const count = clampInt(qty, 1, 20, 1);
      const cleanName = String(name || '').replace(/^[:：\-–—,\s]+|[:：\-–—,\s]+$/g, '').trim().slice(0, 32);
      let pushed = false;
      for (let q = 0; q < count && results.length < MAX_ITEMS; q++) {
        results.push({ id: 'i' + Date.now().toString(36) + '_' + (idx++), name: cleanName, price });
        pushed = true;
      }
      return pushed;
    };

    const PRICE_TOK_RE = /^\$?(?:NT\$?)?(\d+(?:\.\d+)?)(?:[*xX×](\d{1,2}))?元?$/i;

    for (const line of lines) {
      // Unlabelled prices accept arbitrary runs of commas and whitespace.
      // Recognise thousands groups before splitting only when they carry a
      // currency marker, zero group, or are a separate grouped token after
      // comma + whitespace (the original spreadsheet paste format).
      const numeric = line.replace(/，/g, ',')
        .replace(/(\d)\s*([*xX×])\s*(\d)/g, '$1$2$3')
        .replace(/(?:NT\$?|\$)\s*\d{1,3}(?:,\d{3})(?:,\d{3}(?!,\d{3}))?|\b\d{1,3}(?:,\d{3})+元/gi, s => s.replace(/[,\s]/g, ''))
        .replace(/,\s+(\d{1,2}),(\d{3})(?=\s|$)/g, ', $1$2')
        .replace(/(\d),000(?=\s|,|$)/g, '$1000');
      const pureTokens = numeric.split(/[\s,]+/).filter(Boolean);
      if (pureTokens.length && pureTokens.every(tok => PRICE_TOK_RE.test(tok))) {
        for (const tok of pureTokens) {
          const m = tok.match(PRICE_TOK_RE);
          const qty = m[2] ? Number(m[2]) : 1;
          if (qty < 1 || qty > 20 || results.length + qty > MAX_ITEMS || !pushItem('', m[1], qty)) return [];
        }
        continue;
      }

      // Case 2: comma-separated segments each possibly containing one or more "name price" pairs
      const normalizedNums = numeric.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
      const commaParts = normalizedNums.split(',').map(s => s.trim()).filter(Boolean);
      for (const part of commaParts) {
        // Case 2a: single line with multiple alternating "name price" pairs (e.g. "耳機 1290 滑鼠 890")
        const tokens = part.split(/\s+/).filter(Boolean);
        const priceIdx = [];
        for (let i = 0; i < tokens.length; i++) {
          if (PRICE_TOK_RE.test(tokens[i])) priceIdx.push(i);
        }
        if (priceIdx.length >= 2) {
          // Check alternating "name... price" pattern (every price has at least one non-price before it)
          const allHaveNameBefore = priceIdx.every((pi, k) => pi > (k === 0 ? 0 : priceIdx[k - 1] + 1));
          const endsWithPrice = priceIdx[priceIdx.length - 1] === tokens.length - 1;
          if (allHaveNameBefore && endsWithPrice) {
            let cursor = 0;
            for (const pi of priceIdx) {
              const name = tokens.slice(cursor, pi).join(' ');
              const m = tokens[pi].match(PRICE_TOK_RE);
              pushItem(name, m[1], m[2] ? Number(m[2]) : 1);
              cursor = pi + 1;
            }
            continue;
          }
          // Check alternating "price name..." pattern (starts with price, every price followed by non-price)
          const startsWithPrice = priceIdx[0] === 0;
          const allHaveNameAfter = priceIdx.every((pi, k) => {
            const nextPi = k + 1 < priceIdx.length ? priceIdx[k + 1] : tokens.length;
            return nextPi > pi + 1;
          });
          if (startsWithPrice && allHaveNameAfter) {
            for (let k = 0; k < priceIdx.length; k++) {
              const pi = priceIdx[k];
              const nextPi = k + 1 < priceIdx.length ? priceIdx[k + 1] : tokens.length;
              const name = tokens.slice(pi + 1, nextPi).join(' ');
              const m = tokens[pi].match(PRICE_TOK_RE);
              pushItem(name, m[1], m[2] ? Number(m[2]) : 1);
            }
            continue;
          }
        }

        const trailingMatch = part.match(/^(.+?)\s*[:：\-]?\s*\$?(?:NT\$?)?(\d+(?:\.\d+)?)(?:[*xX×](\d{1,2}))?\s*元?$/i);
        if (trailingMatch && !/^\d+$/.test(trailingMatch[1].trim())) {
          pushItem(trailingMatch[1], trailingMatch[2], trailingMatch[3] ? Number(trailingMatch[3]) : 1);
          continue;
        }
        const leadingMatch = part.match(/^\$?(?:NT\$?)?(\d+(?:\.\d+)?)(?:[*xX×](\d{1,2}))?\s*元?\s+(.+)$/i);
        if (leadingMatch) {
          pushItem(leadingMatch[3], leadingMatch[1], leadingMatch[2] ? Number(leadingMatch[2]) : 1);
          continue;
        }
        // Fallback: extract any numeric tokens from the segment
        const numMatches = part.match(/\d+(?:\.\d+)?(?:[*xX×]\d{1,2})?/g);
        if (numMatches && numMatches.length === 1) {
          const m = numMatches[0].match(/^(\d+(?:\.\d+)?)(?:[*xX×](\d{1,2}))?$/);
          const name = part.replace(numMatches[0], '').replace(/[$元]|NT\$/gi, '');
          pushItem(name, m[1], m[2] ? Number(m[2]) : 1);
        } else if (numMatches) {
          for (const tok of numMatches) {
            const m = tok.match(/^(\d+(?:\.\d+)?)(?:[*xX×](\d{1,2}))?$/);
            pushItem('', m[1], m[2] ? Number(m[2]) : 1);
          }
        }
      }
    }
    return results;
  }

  function calcDiscount(subtotal, coupon) {
    if (!coupon || subtotal < coupon.minSpend || subtotal <= 0) return 0;
    let disc = 0;
    if (coupon.type === 'percent') {
      // Conservative rounding down to integer TWD.
      disc = Math.floor(subtotal * coupon.value / 100);
    } else {
      disc = coupon.value;
    }
    if (coupon.cap > 0) disc = Math.min(disc, coupon.cap);
    return Math.max(0, Math.min(subtotal, Math.floor(disc)));
  }

  function calcShipping(subtotal, discount, shipping) {
    if (!shipping || shipping.fee <= 0) return 0;
    if (shipping.freeThreshold <= 0) return 0;
    const base = shipping.checkAfterDiscount ? (subtotal - discount) : subtotal;
    return base >= shipping.freeThreshold ? 0 : shipping.fee;
  }

  function orderMetrics(subtotal, coupon, shipping) {
    const discount = calcDiscount(subtotal, coupon);
    const shipFee = calcShipping(subtotal, discount, shipping);
    const payable = subtotal - discount + shipFee;
    return { subtotal, discount, shipping: shipFee, payable };
  }

  function expandCoupons(coupons) {
    const slots = [];
    for (const c of coupons) {
      if (!c.enabled) continue;
      for (let q = 0; q < c.qty; q++) {
        slots.push({
          ...c,
          slotKey: c.id + '#' + q,
          signature: [c.type, c.minSpend, c.value, c.cap].join(':')
        });
      }
    }
    // Sort stronger / higher-threshold coupons first to speed pruning.
    slots.sort((a, b) => {
      const valA = a.type === 'amount' ? a.value : a.minSpend * a.value / 100 + (a.cap || 500);
      const valB = b.type === 'amount' ? b.value : b.minSpend * b.value / 100 + (b.cap || 500);
      return valB - valA || b.minSpend - a.minSpend;
    });
    return slots;
  }

  function bestSingleOrderBaseline(totalSubtotal, slots, shipping) {
    let best = orderMetrics(totalSubtotal, null, shipping);
    let bestCoupon = null;
    for (const c of slots) {
      if (totalSubtotal < c.minSpend) continue;
      const m = orderMetrics(totalSubtotal, c, shipping);
      if (m.payable < best.payable || (m.payable === best.payable && m.discount > best.discount)) {
        best = m;
        bestCoupon = c;
      }
    }
    return { ...best, coupon: bestCoupon };
  }

  // Exact subset-partition DP over coupons (array size is always 2^n, independent of coupon count!).
  function solveExact(items, slots, shipping) {
    const n = items.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;

    // Precompute subset sums in O(2^n).
    const size = new Uint8Array(totalMasks);
    const sums = new Int32Array(totalMasks);
    for (let mask = 1; mask < totalMasks; mask++) {
      const lsb = mask & -mask;
      const bit = 31 - Math.clz32(lsb);
      sums[mask] = sums[mask ^ lsb] + items[bit].price;
      size[mask] = size[mask ^ lsb] + 1;
    }

    // Filter out coupons whose minSpend exceeds the whole cart (they can never apply).
    const usable = slots.filter(c => c.minSpend <= sums[fullMask]);
    // An order with k items leaves at most n-k other orders. Among the best
    // n-k+1 eligible slots for this order, at least one must remain available.
    // Rank by payable (including shipping), then discount, then stable slot.
    // Replacing a lower-ranked slot preserves or improves all tie breakers.
    const candidates = usable.map(() => []);
    const ranks = new Map();
    for (let sub = 1; sub < totalMasks && usable.length; sub++) {
      const subtotal = sums[sub];
      let ranked = ranks.get(subtotal);
      if (!ranked) {
        ranked = [];
        for (let i = 0; i < usable.length; i++) {
          const coupon = usable[i];
          if (coupon.minSpend > subtotal) continue;
          const discount = calcDiscount(subtotal, coupon);
          if (!discount) continue;
          const cost = subtotal - discount + calcShipping(subtotal, discount, shipping);
          // A coupon that increases cost can always be omitted.
          if (cost > subtotal + calcShipping(subtotal, 0, shipping)) continue;
          ranked.push({ i, cost, discount });
        }
        ranked.sort((a,b) => a.cost - b.cost || b.discount - a.discount || a.i - b.i);
        ranked.length = Math.min(n, ranked.length);
        ranks.set(subtotal, ranked);
      }
      for (let i = 0; i < Math.min(ranked.length, n - size[sub] + 1); i++) {
        candidates[ranked[i].i].push(sub);
      }
    }

    const INF = 0x3fffffff;
    const dpCost = new Int32Array(totalMasks).fill(INF);
    const dpOrders = new Int16Array(totalMasks).fill(0);
    const dpDisc = new Int32Array(totalMasks).fill(0);
    dpCost[0] = 0;

    // Record transitions per coupon layer for exact reconstruction.
    const layers = [];

    for (let ci = 0; ci < usable.length; ci++) {
      if (!candidates[ci].length) continue;
      const coupon = usable[ci];
      const nextCost = new Int32Array(dpCost);
      const nextOrders = new Int16Array(dpOrders);
      const nextDisc = new Int32Array(dpDisc);
      const chosenSub = new Int32Array(totalMasks).fill(0);
      let anyImproved = false;

      for (const sub of candidates[ci]) {
        const { payable, discount } = orderMetrics(sums[sub], coupon, shipping);
        const rest = fullMask ^ sub;
        for (let prev = rest; ; prev = (prev - 1) & rest) {
          const mask = prev | sub;
          const cost = dpCost[prev] + payable;
          if (cost <= nextCost[mask] && dpCost[prev] !== INF) {
            const orders = dpOrders[prev] + 1;
            const disc = dpDisc[prev] + discount;
            if (cost < nextCost[mask] || disc > nextDisc[mask] ||
                (disc === nextDisc[mask] && orders < nextOrders[mask])) {
              nextCost[mask] = cost;
              nextOrders[mask] = orders;
              nextDisc[mask] = disc;
              chosenSub[mask] = sub;
              anyImproved = true;
            }
          }
          if (!prev) break;
        }
      }
      if (anyImproved) {
        dpCost.set(nextCost);
        dpOrders.set(nextOrders);
        dpDisc.set(nextDisc);
        layers.push({ coupon, chosenSub });
      }
    }

    // Choose best split adding at most one no-coupon leftover order (merging no-coupon orders is always <= separate).
    let bestTotal = INF;
    let bestOrdersCount = 0;
    let bestTotalDisc = 0;
    let bestCoveredMask = 0;

    for (let mask = 0; mask < totalMasks; mask++) {
      if (dpCost[mask] >= INF) continue;
      const rem = fullMask ^ mask;
      let total = dpCost[mask];
      let ordersCount = dpOrders[mask];
      const totalDisc = dpDisc[mask];
      if (rem !== 0) {
        total += sums[rem] + calcShipping(sums[rem], 0, shipping);
        ordersCount += 1;
      }
      if (
        total < bestTotal ||
        (total === bestTotal && totalDisc > bestTotalDisc) ||
        (total === bestTotal && totalDisc === bestTotalDisc && ordersCount < bestOrdersCount)
      ) {
        bestTotal = total;
        bestOrdersCount = ordersCount;
        bestTotalDisc = totalDisc;
        bestCoveredMask = mask;
      }
    }

    // Reconstruct orders.
    const orders = [];
    let cur = bestCoveredMask;
    for (let li = layers.length - 1; li >= 0; li--) {
      const sub = layers[li].chosenSub[cur];
      if (sub !== 0) {
        const orderItems = [];
        for (let b = 0; b < n; b++) {
          if (sub & (1 << b)) orderItems.push(items[b]);
        }
        orders.push({ items: orderItems, coupon: layers[li].coupon });
        cur ^= sub;
      }
    }
    const leftover = fullMask ^ bestCoveredMask;
    if (leftover !== 0) {
      const orderItems = [];
      for (let b = 0; b < n; b++) {
        if (leftover & (1 << b)) orderItems.push(items[b]);
      }
      orders.push({ items: orderItems, coupon: null });
    }
    orders.reverse();
    return { orders, exact: true };
  }

  // Greedy subset selection for heuristic initialization: find subset >= minSpend with smallest overshoot.
  function pickSubsetForCoupon(pool, minSpend, shipping, rng) {
    const total = pool.reduce((s, it) => s + it.price, 0);
    if (total < minSpend) return null;
    if (minSpend <= 0) return pool.length ? [0] : null;

    // Sort indices by price descending (with tiny deterministic jitter when rng provided).
    const order = pool.map((_, idx) => idx);
    if (rng) {
      order.sort((a, b) => (pool[b].price * (0.92 + rng() * 0.16)) - (pool[a].price * (0.92 + rng() * 0.16)));
    } else {
      order.sort((a, b) => pool[b].price - pool[a].price);
    }

    // Try fast constructive fill targeting threshold.
    const chosen = [];
    let sum = 0;
    const minTarget = shipping?.freeThreshold > minSpend ? minSpend : minSpend;
    for (const idx of order) {
      if (sum < minTarget) {
        chosen.push(idx);
        sum += pool[idx].price;
      }
    }
    if (sum < minSpend) return null;

    // Prune redundant items that keep sum >= minSpend to minimize wasted spend.
    chosen.sort((a, b) => pool[a].price - pool[b].price);
    const kept = [];
    for (let i = 0; i < chosen.length; i++) {
      const idx = chosen[i];
      if (sum - pool[idx].price >= minSpend) {
        sum -= pool[idx].price;
      } else {
        kept.push(idx);
      }
    }
    return kept;
  }

  // Assign available coupon slots to non-empty order subtotals using best greedy/exact matching.
  function assignBestCoupons(groups, slots, shipping) {
    const activeGroups = groups.filter(g => g.length > 0);
    const k = activeGroups.length;
    const m = slots.length;
    if (k === 0) return { orders: [], payable: 0, discount: 0 };

    const subtotals = activeGroups.map(g => g.reduce((s, it) => s + it.price, 0));

    // When both groups and coupons are small, do exact DP bitmask assignment?
    // Or if k <= 8 and m <= 12, use quick DFS with upper bound. Otherwise greedy saving assignment.
    const baseCost = subtotals.map(st => st + calcShipping(st, 0, shipping));
    let bestAssign = new Array(k).fill(null);
    let bestTotal = baseCost.reduce((s, c) => s + c, 0);
    let bestDisc = 0;

    if (k <= 7 && m <= 14) {
      // Precompute saving table: gain(gi, ci) = baseCost[gi] - metric(gi, ci).payable
      const gains = subtotals.map((st, gi) =>
        slots.map(c => {
          if (st < c.minSpend) return null;
          const met = orderMetrics(st, c, shipping);
          return { gain: baseCost[gi] - met.payable, disc: met.discount };
        })
      );
      const maxGainPerGroup = subtotals.map((_, gi) => {
        let mg = 0;
        for (let ci = 0; ci < m; ci++) {
          if (gains[gi][ci] && gains[gi][ci].gain > mg) mg = gains[gi][ci].gain;
        }
        return mg;
      });
      const suffixMax = new Array(k + 1).fill(0);
      for (let gi = k - 1; gi >= 0; gi--) suffixMax[gi] = suffixMax[gi + 1] + maxGainPerGroup[gi];

      const used = new Uint8Array(m);
      const cur = new Array(k).fill(null);
      let maxGain = 0;
      let maxDisc = 0;
      const baseSum = bestTotal;

      const dfs = (gi, accGain, accDisc) => {
        if (accGain + suffixMax[gi] < maxGain) return;
        if (gi === k) {
          if (accGain > maxGain || (accGain === maxGain && accDisc > maxDisc)) {
            maxGain = accGain;
            maxDisc = accDisc;
            bestAssign = cur.slice();
            bestTotal = baseSum - maxGain;
            bestDisc = maxDisc;
          }
          return;
        }
        // Try usable coupons sorted by gain descending, deduplicating identical signatures.
        const seenSig = new Set();
        const opts = [];
        for (let ci = 0; ci < m; ci++) {
          if (used[ci]) continue;
          const entry = gains[gi][ci];
          if (!entry || entry.gain < 0) continue;
          const sig = slots[ci].signature;
          if (seenSig.has(sig)) continue;
          seenSig.add(sig);
          opts.push({ ci, gain: entry.gain, disc: entry.disc });
        }
        opts.sort((a, b) => b.gain - a.gain || b.disc - a.disc);
        for (const opt of opts) {
          used[opt.ci] = 1;
          cur[gi] = slots[opt.ci];
          dfs(gi + 1, accGain + opt.gain, accDisc + opt.disc);
          used[opt.ci] = 0;
        }
        cur[gi] = null;
        dfs(gi + 1, accGain, accDisc);
      };
      dfs(0, 0, 0);
    } else {
      // Fast greedy max-saving matching for large coupon pools.
      const pairs = [];
      for (let gi = 0; gi < k; gi++) {
        for (let ci = 0; ci < m; ci++) {
          const st = subtotals[gi];
          const c = slots[ci];
          if (st < c.minSpend) continue;
          const met = orderMetrics(st, c, shipping);
          const gain = baseCost[gi] - met.payable;
          if (gain >= 0) pairs.push({ gi, ci, gain, disc: met.discount });
        }
      }
      pairs.sort((a, b) => b.gain - a.gain || b.disc - a.disc);
      const usedG = new Uint8Array(k);
      const usedC = new Uint8Array(m);
      let totalGain = 0;
      let totalDisc = 0;
      for (const p of pairs) {
        if (usedG[p.gi] || usedC[p.ci]) continue;
        usedG[p.gi] = 1;
        usedC[p.ci] = 1;
        bestAssign[p.gi] = slots[p.ci];
        totalGain += p.gain;
        totalDisc += p.disc;
      }
      bestTotal -= totalGain;
      bestDisc = totalDisc;
    }

    const orders = activeGroups.map((g, gi) => ({ items: g, coupon: bestAssign[gi] }));
    return { orders, payable: bestTotal, discount: bestDisc };
  }

  function isBetter(a, b) {
    if (a.payable !== b.payable) return a.payable < b.payable;
    if (a.discount !== b.discount) return a.discount > b.discount;
    return a.orders.length < b.orders.length;
  }

  function localRefine(initialGroups, slots, shipping) {
    let groups = initialGroups.map(g => g.slice()).filter(g => g.length > 0);
    let best = assignBestCoupons(groups, slots, shipping);

    const maxIters = initialGroups.length > 8 ? 6 : 10;
    for (let iter = 0; iter < maxIters; iter++) {
      let improved = false;

      // 1. Merge any two orders if it improves or ties with fewer orders.
      for (let i = 0; i < groups.length && !improved; i++) {
        for (let j = i + 1; j < groups.length; j++) {
          const merged = groups.filter((_, idx) => idx !== i && idx !== j);
          merged.push(groups[i].concat(groups[j]));
          const cand = assignBestCoupons(merged, slots, shipping);
          if (isBetter(cand, best)) {
            groups = merged;
            best = cand;
            improved = true;
            break;
          }
        }
      }
      if (improved) continue;

      // 2. Move one item to another order (or into a new order if we have unused coupons).
      const maxGroups = Math.min(groups.length + 1, slots.length + 1);
      for (let i = 0; i < groups.length && !improved; i++) {
        for (let ii = 0; ii < groups[i].length && !improved; ii++) {
          const item = groups[i][ii];
          const srcRest = groups[i].slice(0, ii).concat(groups[i].slice(ii + 1));
          const targetLimit = groups.length < maxGroups ? groups.length + 1 : groups.length;
          for (let j = 0; j < targetLimit; j++) {
            if (j === i) continue;
            if (j === groups.length && srcRest.length === 0) continue;
            const nextGroups = groups.map((g, idx) => {
              if (idx === i) return srcRest;
              if (idx === j) return g.concat(item);
              return g;
            });
            if (j === groups.length) nextGroups.push([item]);
            const cleaned = nextGroups.filter(g => g.length > 0);
            const cand = assignBestCoupons(cleaned, slots, shipping);
            if (isBetter(cand, best)) {
              groups = cleaned;
              best = cand;
              improved = true;
              break;
            }
          }
        }
      }
      if (improved) continue;

      // 3. Swap two items across different orders.
      for (let i = 0; i < groups.length && !improved; i++) {
        for (let j = i + 1; j < groups.length && !improved; j++) {
          for (let ii = 0; ii < groups[i].length && !improved; ii++) {
            for (let jj = 0; jj < groups[j].length; jj++) {
              const gi = groups[i].slice();
              const gj = groups[j].slice();
              const tmp = gi[ii];
              gi[ii] = gj[jj];
              gj[jj] = tmp;
              const nextGroups = groups.slice();
              nextGroups[i] = gi;
              nextGroups[j] = gj;
              const cand = assignBestCoupons(nextGroups, slots, shipping);
              if (isBetter(cand, best)) {
                groups = nextGroups;
                best = cand;
                improved = true;
                break;
              }
            }
          }
        }
      }

      if (!improved) break;
    }

    return best;
  }

  function solveHeuristic(items, slots, shipping) {
    const usable = slots.filter(c => c.minSpend <= items.reduce((s, it) => s + it.price, 0));
    const starts = [];

    // Start 0: all in one order.
    starts.push([items.slice()]);

    // Start 1..2: greedy threshold packing with coupons sorted by discount-per-threshold and by raw value.
    const couponOrders = [
      usable.slice(),
      usable.slice().sort((a, b) => b.minSpend - a.minSpend),
      usable.slice().sort((a, b) => {
        const ra = (a.type === 'amount' ? a.value : a.minSpend * a.value / 100) / Math.max(1, a.minSpend);
        const rb = (b.type === 'amount' ? b.value : b.minSpend * b.value / 100) / Math.max(1, b.minSpend);
        return rb - ra;
      })
    ];

    for (const cOrd of couponOrders) {
      let pool = items.slice();
      const groups = [];
      for (const c of cOrd) {
        if (!pool.length) break;
        const picked = pickSubsetForCoupon(pool, c.minSpend, shipping, null);
        if (!picked) continue;
        const pickSet = new Set(picked);
        groups.push(pool.filter((_, idx) => pickSet.has(idx)));
        pool = pool.filter((_, idx) => !pickSet.has(idx));
      }
      if (pool.length) groups.push(pool);
      if (groups.length) starts.push(groups);
    }

    // Multi-start deterministic randomized packing.
    const rng = mulberry32(20261111 + items.length * 131 + usable.length * 17);
    const numRandom = items.length > 24 ? 6 : 14;
    for (let s = 0; s < numRandom; s++) {
      let pool = items.slice();
      const cOrd = usable.slice().sort(() => rng() - 0.5);
      const groups = [];
      for (const c of cOrd) {
        if (!pool.length) break;
        const picked = pickSubsetForCoupon(pool, c.minSpend, shipping, rng);
        if (!picked) continue;
        const pickSet = new Set(picked);
        groups.push(pool.filter((_, idx) => pickSet.has(idx)));
        pool = pool.filter((_, idx) => !pickSet.has(idx));
      }
      if (pool.length) groups.push(pool);
      if (groups.length) starts.push(groups);
    }

    let globalBest = assignBestCoupons([items.slice()], slots, shipping);
    for (const g of starts) {
      const refined = localRefine(g, usable, shipping);
      if (isBetter(refined, globalBest)) globalBest = refined;
    }

    return { orders: globalBest.orders, exact: false };
  }

  function buildHintsForOrder(order, unusedCoupons, shipping) {
    const hints = [];
    // 1. Free shipping gap hint.
    if (shipping.fee > 0 && shipping.freeThreshold > 0 && order.shipping > 0) {
      const base = shipping.checkAfterDiscount ? (order.subtotal - order.discount) : order.subtotal;
      const rawGap = shipping.freeThreshold - base;
      if (rawGap > 0) {
        let gap = rawGap;
        if (shipping.checkAfterDiscount && order.coupon && order.coupon.type === 'percent') {
          const c = order.coupon;
          const cap = c.cap > 0 ? c.cap : Infinity;
          const meets = extra => {
            const sub = order.subtotal + extra;
            return (sub - calcDiscount(sub, c)) >= shipping.freeThreshold;
          };
          // Estimate minimum extra spend accounting for percentage discount and optional cap.
          let est = Math.ceil(rawGap / Math.max(0.01, 1 - c.value / 100));
          if (cap < Infinity) {
            const capExtra = Math.max(1, shipping.freeThreshold + cap - order.subtotal);
            est = Math.min(est, capExtra);
          }
          gap = Math.max(1, est);
          while (gap > 1 && meets(gap - 1)) gap -= 1;
          while (!meets(gap) && gap < MAX_PRICE) gap += 1;
        }
        hints.push({
          kind: 'shipping',
          gap,
          gain: shipping.fee,
          threshold: shipping.freeThreshold
        });
      }
    }

    // 2. Coupon upgrade / unused coupon gap hints (top 1–2 most relevant).
    const seen = new Set();
    const cHints = [];
    for (const c of unusedCoupons) {
      if (seen.has(c.signature)) continue;
      seen.add(c.signature);
      const gap = c.minSpend - order.subtotal;
      if (gap <= 0) continue;
      // Hypothetical net savings (discount + shipping change) if user adds `gap` to reach c.minSpend.
      const projectedMetrics = orderMetrics(c.minSpend, c, shipping);
      const netGain = (projectedMetrics.discount - order.discount) + (order.shipping - projectedMetrics.shipping);
      if (netGain > 0) {
        cHints.push({
          kind: 'coupon',
          gap,
          gain: netGain,
          coupon: c
        });
      }
    }
    cHints.sort((a, b) => a.gap - b.gap || b.gain - a.gain);
    if (cHints.length) hints.push(cHints[0]);
    if (cHints.length > 1 && cHints[1].gain > cHints[0].gain * 1.4 && cHints[1].gap <= cHints[0].gap + 1000) {
      hints.push(cHints[1]);
    }
    return hints;
  }

  function optimizeCart(rawItems, rawCoupons, rawShipping) {
    const items = (rawItems || []).map((it, idx) => sanitizeItem(it, idx + 1)).filter(Boolean).slice(0, MAX_ITEMS);
    const coupons = (rawCoupons || []).map((c, idx) => sanitizeCoupon(c, idx + 1));
    const shipping = sanitizeShipping(rawShipping);
    const slots = expandCoupons(coupons);

    if (!items.length) {
      return {
        empty: true,
        exact: true,
        itemCount: 0,
        subtotal: 0,
        totalDiscount: 0,
        totalShipping: 0,
        totalPayable: 0,
        totalSavedVsRaw: 0,
        savedVsSingleOrder: 0,
        singleOrder: { subtotal: 0, discount: 0, shipping: 0, payable: 0, coupon: null },
        orders: [],
        unusedCoupons: slots,
        solverMode: 'exact'
      };
    }

    const totalSubtotal = items.reduce((s, it) => s + it.price, 0);
    const singleOrder = bestSingleOrderBaseline(totalSubtotal, slots, shipping);

    const canExact = items.length <= EXACT_LIMIT;
    const rawResult = canExact
      ? solveExact(items, slots, shipping)
      : solveHeuristic(items, slots, shipping);

    // Enrich orders with metrics and sort coupon orders first, highest subtotal first.
    const usedKeys = new Set();
    const orders = rawResult.orders.map(o => {
      const subtotal = o.items.reduce((s, it) => s + it.price, 0);
      const metrics = orderMetrics(subtotal, o.coupon, shipping);
      if (o.coupon?.slotKey) usedKeys.add(o.coupon.slotKey);
      return {
        items: o.items.slice().sort((a, b) => b.price - a.price),
        coupon: o.coupon,
        ...metrics
      };
    });

    orders.sort((a, b) => {
      if (Boolean(a.coupon) !== Boolean(b.coupon)) return a.coupon ? -1 : 1;
      return b.subtotal - a.subtotal;
    });

    const unusedCoupons = slots.filter(c => !usedKeys.has(c.slotKey));

    // Attach upsell hints for each order.
    for (const order of orders) {
      order.hints = buildHintsForOrder(order, unusedCoupons, shipping);
    }

    const totalDiscount = orders.reduce((s, o) => s + o.discount, 0);
    const totalShipping = orders.reduce((s, o) => s + o.shipping, 0);
    const totalPayable = orders.reduce((s, o) => s + o.payable, 0);
    const rawWithSingleShip = totalSubtotal + calcShipping(totalSubtotal, 0, shipping);
    const totalSavedVsRaw = Math.max(0, rawWithSingleShip - totalPayable);
    const savedVsSingleOrder = Math.max(0, singleOrder.payable - totalPayable);

    return {
      empty: false,
      exact: rawResult.exact,
      solverMode: rawResult.exact ? 'exact' : 'heuristic',
      itemCount: items.length,
      subtotal: totalSubtotal,
      totalDiscount,
      totalShipping,
      totalPayable,
      rawWithSingleShip,
      totalSavedVsRaw,
      savedVsSingleOrder,
      singleOrder,
      orders,
      unusedCoupons
    };
  }

  // Safe URL fragment encoder/decoder (#state=...) for shareable calculation links.
  function encodeState(state) {
    try {
      const compact = {
        v: 1,
        i: (state.items || []).slice(0, MAX_ITEMS).map(it => [it.name || '', it.price]),
        c: (state.coupons || []).slice(0, 30).map(c => [
          c.type === 'percent' ? 1 : 0,
          c.minSpend,
          c.value,
          c.cap || 0,
          c.qty || 1,
          c.enabled === false ? 0 : 1,
          c.label || ''
        ]),
        s: [state.shipping?.fee ?? 60, state.shipping?.freeThreshold ?? 499, state.shipping?.checkAfterDiscount === false ? 0 : 1]
      };
      const json = JSON.stringify(compact);
      const bytes = new TextEncoder().encode(json);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    } catch {
      return '';
    }
  }

  function decodeState(encoded) {
    try {
      if (!encoded || encoded.length > 16000 || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
      const padded = encoded.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((encoded.length + 3) % 4);
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const data = JSON.parse(new TextDecoder().decode(bytes));
      if (!data || data.v !== 1 || !Array.isArray(data.i) || !Array.isArray(data.c) || !Array.isArray(data.s)) {
        return null;
      }
      const items = data.i.slice(0, MAX_ITEMS).map((arr, idx) =>
        Array.isArray(arr) ? sanitizeItem({ name: arr[0], price: arr[1], id: 'si' + (idx + 1) }, idx + 1) : null
      ).filter(Boolean);
      const coupons = data.c.slice(0, 30).map((arr, idx) =>
        Array.isArray(arr) ? sanitizeCoupon({
          id: 'sc' + (idx + 1),
          type: arr[0] === 1 ? 'percent' : 'amount',
          minSpend: arr[1],
          value: arr[2],
          cap: arr[3],
          qty: arr[4],
          enabled: arr[5] !== 0,
          label: arr[6] || ''
        }, idx + 1) : null
      ).filter(Boolean);
      const shipping = sanitizeShipping({
        fee: data.s[0],
        freeThreshold: data.s[1],
        checkAfterDiscount: data.s[2] !== 0
      });
      return { items, coupons, shipping };
    } catch {
      return null;
    }
  }

  // Format a Taiwan Double 11 preset scenario showcasing multi-order optimization clearly.
  function double11Sample() {
    return {
      items: [
        { id: 'd1', name: '藍牙耳機', price: 1290 },
        { id: 'd2', name: '機械鍵盤', price: 1680 },
        { id: 'd3', name: '快充行動電源', price: 690 },
        { id: 'd4', name: '咖啡濾掛禮盒', price: 420 },
        { id: 'd5', name: '保暖刷毛外套', price: 980 },
        { id: 'd6', name: '護手霜組', price: 320 }
      ],
      coupons: [
        { id: 'dc1', label: '', type: 'amount', minSpend: 999, value: 100, cap: 0, qty: 2, enabled: true },
        { id: 'dc2', label: '', type: 'percent', minSpend: 1500, value: 10, cap: 300, qty: 1, enabled: true },
        { id: 'dc3', label: '', type: 'amount', minSpend: 2500, value: 300, cap: 0, qty: 1, enabled: true }
      ],
      shipping: { fee: 60, freeThreshold: 499, checkAfterDiscount: true }
    };
  }

  return {
    EXACT_LIMIT,
    MAX_ITEMS,
    sanitizeItem,
    sanitizeCoupon,
    sanitizeShipping,
    parseBulkItems,
    calcDiscount,
    calcShipping,
    orderMetrics,
    optimizeCart,
    encodeState,
    decodeState,
    double11Sample
  };
});
