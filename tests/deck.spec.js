import { test, expect } from '@playwright/test';
import { trackErrors, keyPrevented } from './helpers.js';

// Links already sent out (see src/config/portfolio.js).
const DECKS = { '65f2': 5, '65f2v': 5, '0c3d': 3, '2b86': 4, '92a8': 5 };
for (const [slug, count] of Object.entries(DECKS)) {
  test(`?p=${slug} mounts, and every document opens and closes`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`/?p=${slug}`);
    await expect(page.locator('.deck-slide .deck-card-media')).toHaveCount(count);
    for (let i = 0; i < count; i++) {
      await page.locator('.deck-dot').nth(i).click();
      await page.waitForTimeout(650);
      await page.locator('.deck-slide.is-active .deck-card').click();
      await expect(page.locator('.deck-doc-overlay.open .article-title')).toBeVisible();
      await page.waitForTimeout(500);
      await page.keyboard.press('Escape');
      await expect(page.locator('.deck-doc-overlay')).not.toHaveClass(/open/);
    }
    expect(errors).toEqual([]);
  });
}

test('slug survives case changes and trailing punctuation', async ({ page }) => {
  for (const p of ['65F2', '65f2.', '92A8,']) {
    await page.goto(`/?p=${p}`);
    await expect(page.locator('.deck-slide').first()).toBeVisible();
  }
  await page.goto('/?p=nope');
  await expect(page.locator('.deck-slide')).toHaveCount(0);
  await expect(page.locator('body')).not.toBeEmpty();
});

test('a deck that fails once recovers by itself', async ({ page }) => {
  let failed = 0;
  await page.route(/PortfolioDeck-[^/]*\.js/, (r) => (failed++ === 0 ? r.abort() : r.continue()));
  await page.goto('/?p=65f2');
  await expect(page.locator('.deck-slide').first()).toBeVisible();
});

test('a deck that keeps failing shows a message, not a blank page', async ({ page }) => {
  await page.route(/PortfolioDeck-[^/]*\.js/, (r) => r.abort());
  await page.goto('/?p=65f2');
  await expect(page.getByRole('link', { name: /try again/i })).toBeVisible();
});

test('the deck mounts without the cosmetic CRT config', async ({ page }) => {
  await page.route(/\/crt-[^/]*\.js/, (r) => r.abort());
  await page.goto('/?p=65f2');
  await expect(page.locator('.deck-slide').first()).toBeVisible();
});

test('Back with a zoomed figure removes the zoom too', async ({ page }) => {
  await page.goto('/?p=92a8');
  await page.locator('.deck-dot').nth(3).click();
  await page.waitForTimeout(700);
  await page.locator('.deck-slide.is-active .deck-card').click();
  await expect(page).toHaveURL(/#flesh$/);
  await page.waitForTimeout(600);
  await page.locator('.article-figure.zoomable').first().click();
  await expect(page.locator('.img-lightbox-overlay')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.img-lightbox-overlay, .img-lightbox-backdrop')).toHaveCount(0);
  await expect(page.locator('.deck-doc-overlay')).not.toHaveClass(/open/);
});

test('the live-map card is as wide as the other 2:1 card', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/?p=0c3d'); // slide 1 = map, slide 3 = ARBO, both 2:1
  await page.waitForTimeout(1500);
  const [map, , arbo] = await page.locator('.deck-card').evaluateAll((c) => c.map((x) => x.offsetWidth));
  expect(Math.abs(map - arbo)).toBeLessThan(arbo * 0.08);
});

for (const [width, height] of [[900, 600], [1024, 600], [1024, 768]]) {
  test(`arrows stay clear of the header and dots at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?p=65f2');
    await expect(page.locator('.deck-nav-next')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const box = (sel) => page.locator(sel).boundingBox();
    const [header, dots, prev, next] = await Promise.all(['.deck-header', '.deck-dots', '.deck-nav-prev', '.deck-nav-next'].map(box));
    for (const rail of [prev, next]) {
      expect(rail.y).toBeGreaterThanOrEqual(header.y + header.height);
      expect(rail.y + rail.height).toBeLessThanOrEqual(dots.y);
    }
  });
}

// Firefox painted a color-mix() gradient as one flat tint, and a tiled one
// blurs at fractional display scaling (125% is the usual Windows laptop).
for (const scale of [1, 1.25]) {
  test(`the deck floor shows crisp scanlines at ${scale * 100}% scaling`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1600, height: 900 }, deviceScaleFactor: scale });
    const page = await context.newPage();
    await page.goto('/?p=65f2');
    await expect(page.locator('.deck')).toBeVisible();
    const png = await page.screenshot({ clip: { x: 0, y: 200, width: 8, height: 400 } });
    const greens = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: img.height });
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, -4, 0);
      return [...ctx.getImageData(0, 0, 1, img.height).data].filter((_, i) => i % 4 === 1);
    }, `data:image/png;base64,${png.toString('base64')}`);
    await context.close();
    const lo = Math.min(...greens);
    const range = Math.max(...greens) - lo;
    expect(range).toBeGreaterThan(8);
    const blurred = greens.filter((g) => g > lo + range * 0.2 && g < lo + range * 0.8);
    expect(blurred.length / greens.length).toBeLessThan(0.05);
  });
}

const running = (page, i) => page.locator('.deck-card-media').nth(i).evaluate((el) =>
  el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && !('transitionProperty' in a) && !('animationName' in a)).length);

test('only the centred card animates', async ({ page }) => {
  await page.goto('/?p=92a8');
  await expect(page.locator('.landing-banner.is-live')).toHaveCount(1);
  expect(await running(page, 1)).toBe(0);
  await page.locator('.deck-dot').nth(1).click();
  await expect.poll(() => running(page, 1)).toBeGreaterThan(0);
  expect(await running(page, 0)).toBe(0);
});

test('the card scene rests under a deep-linked document', async ({ page }) => {
  await page.goto('/?p=2b86#scars-of-violence');
  await expect(page.locator('.landing-banner.is-live')).toHaveCount(2);
  expect(await running(page, 0)).toBe(0);
});

test('Alt+arrows are left to the browser', async ({ page }) => {
  await page.goto('/?p=65f2');
  await expect(page.locator('.deck-slide').first()).toBeVisible();
  expect(await keyPrevented(page, { key: 'ArrowRight', altKey: true })).toBe(false);
  expect(await keyPrevented(page, { key: 'ArrowRight' })).toBe(true);
});

test.describe('reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('a closed document stops running', async ({ page }) => {
    await page.goto('/?p=0c3d');
    await page.locator('.deck-slide.is-active .deck-card').click();
    await expect(page.locator('.deck-doc-overlay.open .article-page')).toBeVisible();
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await expect(page.locator('.deck-doc-overlay .article-page')).toHaveCount(0);
  });
  test('hidden article blocks are not offset', async ({ page }) => {
    await page.goto('/?p=0c3d#arbo');
    await page.locator('.article-page').waitFor();
    const t = await page.evaluate(() => {
      const d = document.createElement('div');
      d.className = 'article-reveal';
      document.querySelector('.article-page').append(d);
      return getComputedStyle(d).transform;
    });
    expect(t).toBe('none');
  });
  test('reopening quickly keeps the document', async ({ page }) => {
    await page.goto('/?p=0c3d');
    const card = page.locator('.deck-slide.is-active .deck-card');
    await card.click();
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await card.click();
    await page.waitForTimeout(900);
    await expect(page.locator('.deck-doc-overlay.open .article-page')).toBeVisible();
  });
});
