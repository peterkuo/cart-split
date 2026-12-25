// Original minimalist split-receipt icon for cart-split (Cart Split / 拆單算券機).
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function insideRoundedRect(px, py, x, y, w, h, r) {
  const cx = Math.max(x + r, Math.min(px, x + w - r));
  const cy = Math.max(y + r, Math.min(py, y + h - r));
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

// Color helper with simple 2x2 supersampling for crisp edges.
const BG = [0x2f, 0x5a, 0x47];      // Muji forest green
const CARD = [0xf6, 0xf4, 0xee];    // Warm ivory paper
const CARD_BACK = [0xc9, 0xd8, 0xcf]; // Muted sage secondary slip
const LINE = [0x2f, 0x5a, 0x47];    // Cutout line / mark
const ACCENT = [0x8f, 0x5a, 0x22];  // Subtle warm ochre coupon notch

function samplePixel(u, v) {
  // Back slip (upper-right offset order card)
  if (insideRoundedRect(u, v, 0.37, 0.18, 0.42, 0.46, 0.06)) {
    // Notch cutouts on left/right sides
    const dl = Math.hypot(u - 0.37, v - 0.34);
    const dr = Math.hypot(u - 0.79, v - 0.34);
    if (dl < 0.04 || dr < 0.04) return BG;
    // Two clean text-like lines inside back card
    if (u >= 0.46 && u <= 0.70 && ((v >= 0.28 && v <= 0.315) || (v >= 0.40 && v <= 0.435))) {
      return LINE;
    }
    return CARD_BACK;
  }
  // Front slip (lower-left primary coupon receipt)
  if (insideRoundedRect(u, v, 0.21, 0.36, 0.44, 0.46, 0.065)) {
    const dl = Math.hypot(u - 0.21, v - 0.56);
    const dr = Math.hypot(u - 0.65, v - 0.56);
    if (dl < 0.045 || dr < 0.045) return BG;
    // Subtle perforated divider dashes
    if (v >= 0.55 && v <= 0.57 && u >= 0.28 && u <= 0.58) {
      const seg = Math.floor((u - 0.28) / 0.05);
      if (seg % 2 === 0 && (u - 0.28) - seg * 0.05 < 0.032) return ACCENT;
    }
    // Receipt line bars
    if (u >= 0.29 && u <= 0.53 && v >= 0.45 && v <= 0.488) return LINE;
    if (u >= 0.29 && u <= 0.47 && v >= 0.64 && v <= 0.678) return LINE;
    if (u >= 0.51 && u <= 0.58 && v >= 0.64 && v <= 0.705) return ACCENT;
    return CARD;
  }
  // Diagonal split tick between the two cards (minimal scissor/cut cue)
  const dDiag = Math.abs((u - 0.32) - (0.31 - v));
  if (dDiag < 0.015 && u >= 0.24 && u <= 0.36 && v >= 0.20 && v <= 0.32) {
    return CARD;
  }
  return BG;
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  const sub = n >= 512 ? 2 : 3;
  for (let y = 0; y < n; y++) {
    const rowOff = y * (n * 3 + 1) + 1;
    for (let x = 0; x < n; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const c = samplePixel((x + (sx + 0.5) / sub) / n, (y + (sy + 0.5) / sub) / n);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const denom = sub * sub;
      const off = rowOff + x * 3;
      data[off] = Math.round(r / denom);
      data[off + 1] = Math.round(g / denom);
      data[off + 2] = Math.round(b / denom);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png, { flag: 'w' });
}
console.log('Generated icons/app-180.png, app-192.png, app-512.png');
