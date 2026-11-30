/**
 * Demo-mode comic pages: simple drawn panels as SVG, so the comic reader can be tried and
 * screenshotted without a server. One left-to-right comic and one right-to-left manga, each
 * with a wide double-page scan in the middle to show how spreads handle it.
 */

export const DEMO_COMICS: Record<string, { pages: number; rightToLeft: boolean; wide: number[]; hue: number; title: string }> = {
  f18: { pages: 16, rightToLeft: false, wide: [7], hue: 205, title: "Starlight Couriers" },
  f19: { pages: 18, rightToLeft: true, wide: [9], hue: 350, title: "Paper Moon Ronin" },
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function panel(x: number, y: number, w: number, h: number, hue: number, seed: number, caption: string): string {
  const sky = `hsl(${(hue + seed * 23) % 360} 55% ${78 - (seed % 3) * 8}%)`;
  const ground = `hsl(${(hue + 140 + seed * 11) % 360} 35% 45%)`;
  const cx = x + w * (0.3 + ((seed * 37) % 40) / 100);
  const r = Math.min(w, h) * 0.16;
  return `
  <g>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${sky}" stroke="#111" stroke-width="6"/>
    <rect x="${x + 3}" y="${y + h * 0.68}" width="${w - 6}" height="${h * 0.32 - 3}" fill="${ground}"/>
    <circle cx="${cx}" cy="${y + h * 0.5}" r="${r}" fill="#fbe3c8" stroke="#111" stroke-width="4"/>
    <rect x="${cx - r * 0.8}" y="${y + h * 0.5 + r * 0.9}" width="${r * 1.6}" height="${h * 0.28}" rx="${r * 0.4}" fill="hsl(${hue} 60% 45%)" stroke="#111" stroke-width="4"/>
    <circle cx="${cx - r * 0.35}" cy="${y + h * 0.48}" r="${r * 0.1}" fill="#111"/>
    <circle cx="${cx + r * 0.35}" cy="${y + h * 0.48}" r="${r * 0.1}" fill="#111"/>
    <g transform="translate(${x + w * 0.55} ${y + 22})">
      <rect width="${w * 0.4}" height="70" rx="30" fill="#fff" stroke="#111" stroke-width="4"/>
      <text x="${w * 0.2}" y="44" font-family="Comic Sans MS, Chalkboard, sans-serif" font-size="24" text-anchor="middle" fill="#111">${esc(caption)}</text>
    </g>
  </g>`;
}

const LINES = ["Look!", "Hurry!", "Over here", "Hmm…", "Whoa!", "Let's go", "Quiet…", "Got it!", "Again?", "Ha!"];

/** One page as an SVG data URL. Page numbers are drawn in the corner so the order is easy to check. */
export function demoComicPage(fileId: string, n: number): string {
  const c = DEMO_COMICS[fileId];
  if (!c) return "";
  const wide = c.wide.includes(n);
  const W = wide ? 1600 : 800;
  const H = 1200;
  let body = "";
  if (n === 0) {
    body = `
    <rect width="${W}" height="${H}" fill="hsl(${c.hue} 60% 30%)"/>
    <circle cx="${W / 2}" cy="${H * 0.45}" r="260" fill="hsl(${c.hue + 40} 80% 70%)" stroke="#111" stroke-width="10"/>
    <text x="${W / 2}" y="170" font-family="Impact, Arial Black, sans-serif" font-size="78" text-anchor="middle" fill="#fff" stroke="#111" stroke-width="3">${esc(c.title)}</text>
    <text x="${W / 2}" y="${H - 90}" font-family="Arial, sans-serif" font-size="40" text-anchor="middle" fill="#fff">Volume 1</text>`;
  } else if (wide) {
    body = `<rect width="${W}" height="${H}" fill="#fff"/>${panel(30, 30, W - 60, H - 60, c.hue, n, "Two-page spread!")}`;
  } else {
    const m = 30;
    const g = 18;
    const rowH = (H - 2 * m - 2 * g) / 3;
    const half = (W - 2 * m - g) / 2;
    const order = c.rightToLeft ? [1, 0] : [0, 1];
    const cells: [number, number, number, number][] = [
      [m, m, W - 2 * m, rowH],
      [m + order[0]! * (half + g), m + rowH + g, half, rowH],
      [m + order[1]! * (half + g), m + rowH + g, half, rowH],
      [m, m + 2 * (rowH + g), W - 2 * m, rowH],
    ];
    body = `<rect width="${W}" height="${H}" fill="#fff"/>` + cells.map((r, i) => panel(...r, c.hue, n * 4 + i, LINES[(n * 4 + i) % LINES.length]!)).join("");
  }
  const corner = c.rightToLeft ? 40 : W - 40;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}
    <text x="${corner}" y="${H - 8}" font-family="Arial, sans-serif" font-size="22" text-anchor="middle" fill="#555">${n + 1}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
