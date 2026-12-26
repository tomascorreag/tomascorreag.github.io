import { expect } from '@playwright/test';

/** Collects uncaught errors and console errors for the life of the page. */
export function trackErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  return errors;
}

/** Desktop: open a direct link and wait for its detail panel. */
export async function openPiece(page, route) {
  await page.goto(`/${route}`);
  await page.locator('.detail-info.visible').waitFor();
}

export const nav = (page, label) => page.locator(`#nav-menu .nav-item[data-label="${label}"]`);

/** File width a chosen srcset candidate has: `foo-960w-hash.avif` → 960, no tier → full size. */
export const tierWidth = (url) => Number(url.match(/-(\d+)w-/)?.[1] ?? 1920);

/**
 * Opens `/`, leaves the intro alone, and checks it fetches every file the Games
 * banners use: the same width tiers a direct link to the list picks.
 */
export async function expectIntroPreloadsGames(page) {
  const fetched = new Set();
  page.on('request', (r) => fetched.add(r.url()));
  await page.goto('/');

  const list = await page.context().newPage();
  await list.goto('/#games');
  await list.locator('.parallax-banner.is-ready').waitFor();
  const used = await list.locator('.game-card, .m-game-card').evaluateAll((cards) => cards.flatMap((card) => [
    ...[...card.querySelectorAll('.parallax-banner img')].map((img) => img.currentSrc),
    ...[...card.querySelectorAll('[style*="background-image"]')]
      .map((el) => new URL(el.style.backgroundImage.slice(5, -2), location.href).href),
  ]));
  await list.close();
  expect(used.length).toBeGreaterThan(10);

  await expect.poll(() => used.filter((url) => !fetched.has(url))).toEqual([]);
  // The Memory of the Land banner: its scene chunk and two fonts.
  await expect.poll(() => [...fetched].filter((url) => /landingBannerScene.*\.js|Spectral.*\.woff2/.test(url)).length).toBe(3);
  // The JPEG fallbacks are for browsers without AVIF/WebP.
  expect([...fetched].filter((url) => /(Archon|Ground_|Reaver_|Logo_).*\.jpg/.test(url))).toEqual([]);
}

/** Dispatches a cancelable keydown and reports whether the page swallowed it. */
export const keyPrevented = (page, init) => page.evaluate((i) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...i });
  document.body.dispatchEvent(e);
  return e.defaultPrevented;
}, init);
