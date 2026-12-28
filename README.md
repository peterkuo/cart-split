# Cart Split · 拆單算券機

[Open Cart Split](https://peterkuo.github.io/cart-split/) · [Public App Directory](https://peterkuo.github.io/webApps/)

A minimalist, offline-first order-splitting optimizer for combining multiple minimum-spend coupons and free-shipping thresholds. Built primarily in Traditional Chinese (Taiwan) with full English and 18-language interface support for iPhone, iPad, Android phones and tablets, and desktop browsers.

## Features

1. **Fast cart entry**: Paste multiple prices at once (spaces, commas, or newlines) or `Item Name Price` lines, plus quick single-item entry and a one-tap **Double 11 demo**. In a plain list, `550,250` means two prices. Enter a single grouped price as `1250`, `$1,250` or `Headphones 1,250`.
2. **Coupons & free shipping**: Quick Taiwan e-commerce presets (`999 - 100`, `1500 · 10% off`, `2000 - 250`, `3000 - 400`, `1000 · 15% off`), custom amount/percent coupons with optional discount cap and quantity, and configurable shipping fee / free-shipping threshold.
3. **Optimal split plan**: Up to **14 items** use exact dynamic programming for a guaranteed global minimum payable total; larger carts automatically switch to a deterministic multi-start heuristic with local search so the UI stays responsive. Also shows savings versus a single order and “add $X more” hints for free shipping or unused coupons.
4. **Export & share**: Copy a clean text checklist, download `cart-split-plan.txt`, or share a `#state=` URL fragment that restores the calculation completely client-side.

## Privacy & page views

All cart items, coupon settings, calculations, and shared `#state=` URL fragments stay **100% on your device** with zero server uploads. Preferences and your own cart use browser `localStorage`. A shared cart stays separate in its own browser history entry. Reload that page to continue editing, or use the button above the inputs to return to your own cart.

On the official GitHub Pages site (`https://peterkuo.github.io/cart-split/`), [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/cart-split/` with a fixed title and a random cache buster. URL parameters, `#state=` fragments, user inputs, and actions are never sent. Local previews, offline launches, and downloaded HTML files do not trigger counting.

## Updates and offline use

- Browser tabs automatically check for updates on open or reload.
- Installed Home Screen apps keep an isolated cached copy and update only when you tap **? → Check for updates and install**.
- Press `Ctrl+S` / `⌘S` or open **? → Download offline HTML** to save a standalone single-file copy that works offline without auto-updating.
- On iPhone/iPad Safari, tap **Share → Add to Home Screen**. On Android Chrome, open **⋮ → Install / Add to Home screen**.

## Calculation notes & limitations

- Prices are rounded to integer units (TWD-style).
- Percentage discounts round down conservatively (`Math.floor`).
- By default, free shipping is checked against the **after-discount** subtotal; you can toggle this in **? → Calculation preferences**.
- Each coupon slot may be used on at most one order, and each order may apply at most one coupon.

## Development

Requires Node.js 22.15+ (or 24+) and Git. Run from the project root:

```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

Open `http://127.0.0.1:4173/`. Run `node tools/icons.mjs` only if regenerating the app icons. After release authorization, run `node tools/publish.mjs` on clean `main`.

## Author and license

I write under the pen name **TaiOne**, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md)
