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

/** Dispatches a cancelable keydown and reports whether the page swallowed it. */
export const keyPrevented = (page, init) => page.evaluate((i) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...i });
  document.body.dispatchEvent(e);
  return e.defaultPrevented;
}, init);
