import { test, expect } from '@playwright/test';
import { trackErrors, expectIntroPreloadsGames } from './helpers.js';

const openSheet = async (page, route) => {
  await page.goto(`/${route}`);
  await page.locator('.m-sheet:not(.m-sheet-entering)').waitFor();
  await page.waitForTimeout(400);
};

for (const route of ['#general', '#games', '#3d-tech', '#3d-art', '#3d-tech/flesh', '#3d-tech/paint', '#3d-art/ardo']) {
  test(`route ${route} renders without errors`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`/${route}`);
    await expect(page.locator('.m-content > *').first()).toBeVisible();
    await expect(page.locator('.m-tab.is-active')).toHaveCount(1);
    await page.waitForTimeout(600);
    expect(errors).toEqual([]);
  });
}

test('notice and intro lead to the Games tab', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /continue/ }).click();
  const intro = page.locator('.m-intro');
  await intro.waitFor();
  await expect(async () => {
    // Only while the intro is up: the same spot on the feed could be a link.
    if (await intro.count()) await intro.click({ position: { x: 200, y: 400 }, timeout: 500 });
    await expect(page.locator('.m-game-card').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 25_000 });
  await expect(page.locator('.m-tab.is-active')).toHaveText('Games');
  // Same order as the desktop menu, top to bottom.
  await expect(page.locator('.m-tab')).toHaveText(['About', 'Games', 'Art', 'Tech']);

  // A URL without a section means the landing tab here too.
  await page.locator('.m-tab', { hasText: 'Art' }).click();
  await expect(page).toHaveURL(/#3d-art$/);
  await page.evaluate(() => { location.hash = ''; });
  await expect(page.locator('.m-tab.is-active')).toHaveText('Games');
});

test('the notice and intro preload the Games banners', async ({ page }) => {
  await expectIntroPreloadsGames(page);
});

test('feed videos pause behind an open sheet and resume after', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Windows WebKit build has no reliable media playback');
  await page.goto('/#3d-art');
  const playing = () => page.evaluate(() => [...document.querySelectorAll('.m-content video')].filter((v) => !v.paused).length);
  await page.locator('.m-content video').nth(1).scrollIntoViewIfNeeded();
  await expect.poll(playing).toBeGreaterThan(0);
  await page.evaluate(() => document.querySelectorAll('.m-card-hit')[1].click());
  await page.locator('.m-sheet').waitFor();
  await page.waitForTimeout(800);
  expect(await playing()).toBe(0);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect.poll(playing).toBeGreaterThan(0);
});

test('next item starts at the top', async ({ page }) => {
  await openSheet(page, '#3d-tech/flesh');
  const top = () => page.locator('.m-sheet-scroll').evaluate((e) => e.scrollTop);
  await page.locator('.m-sheet-scroll').evaluate((e) => { e.scrollTop = 600; });
  expect(await top()).toBeGreaterThan(500);
  await page.locator('.m-sheet').getByRole('button', { name: 'Next' }).click();
  await expect(page).toHaveURL(/ice$/);
  expect(await top()).toBe(0);
});

test('floated figures collapse to full width', async ({ page }) => {
  await openSheet(page, '#3d-tech/flesh');
  const fig = page.locator('.article-figure--left, .article-figure--right').first();
  await expect(fig).toHaveCSS('float', 'none');
  await expect(fig).toHaveCSS('max-width', '100%');
});

test('Back with a zoomed image removes the zoom too', async ({ page }) => {
  await page.goto('/#3d-tech');
  await page.locator('.m-card-hit').nth(1).click();
  await page.locator('.m-sheet:not(.m-sheet-entering)').waitFor();
  await page.waitForTimeout(400);
  await page.locator('.m-sheet .article-figure img').first().click();
  await expect(page.locator('.img-lightbox-overlay')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.m-sheet')).toHaveCount(0);
  await expect(page.locator('.img-lightbox-overlay, .img-lightbox-backdrop')).toHaveCount(0);
});

test('a sheet that is sliding shut takes no input', async ({ page }) => {
  await openSheet(page, '#3d-tech/ice');
  // Focusing right after the close, in the same task: the exit animation can't
  // have finished yet, and Enter on that button would zoom over nothing.
  const state = await page.evaluate(() => {
    const sheet = document.querySelector('.m-sheet');
    const zoom = sheet.querySelector('.figure-zoom');
    sheet.querySelector('[aria-label="Close"]').click();
    zoom.focus();
    return { attached: sheet.isConnected, focusable: document.activeElement === zoom };
  });
  expect(state).toEqual({ attached: true, focusable: false });
});

test('arrow keys stay inside a plain zoomed image', async ({ page }) => {
  await openSheet(page, '#3d-tech/ice');
  await page.locator('.m-sheet .article-figure img').first().click();
  await expect(page.locator('.img-lightbox-overlay')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/ice$/);
});

test('sheet exit animation runs to the end', async ({ page }) => {
  await openSheet(page, '#3d-tech/ice');
  // A child transition ending early must not count as the sheet's own.
  const ms = await page.evaluate(() => new Promise((resolve) => {
    const sheet = document.querySelector('.m-sheet');
    const btn = sheet.querySelector('[aria-label="Close"]');
    const t0 = performance.now();
    new MutationObserver((_, mo) => {
      if (!sheet.isConnected) { mo.disconnect(); resolve(performance.now() - t0); }
    }).observe(document.body, { childList: true });
    btn.click();
    setTimeout(() => btn.dispatchEvent(new TransitionEvent('transitionend', { bubbles: true, propertyName: 'background-color' })), 60);
  }));
  expect(ms).toBeGreaterThan(200);
});

test('video controls hide again after pause then play', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Windows WebKit build has no reliable media playback');
  await openSheet(page, '#3d-art/frenesi');
  const media = page.locator('.m-sheet-media');
  const bar = media.locator('.video-controls');
  await expect.poll(() => media.locator('video').evaluate((v) => !v.paused && v.readyState >= 3)).toBe(true);
  await media.click({ position: { x: 100, y: 60 } });
  await expect(bar).toHaveCSS('opacity', '1');
  await bar.locator('.vc-play').click(); // pause
  await expect(bar).toHaveClass(/vc-paused/);
  await bar.locator('.vc-play').click(); // play
  await expect(bar).not.toHaveClass(/vc-paused/);
  await page.waitForTimeout(3600);
  await expect(bar).toHaveCSS('opacity', '0');
});

test('tab content fades in', async ({ page }) => {
  await page.goto('/#3d-art');
  await expect(page.locator('.m-card').first()).toHaveCSS('animation-name', 'm-fade-in');
});

test('sheet and figures are named and keyboard-operable', async ({ page }) => {
  await openSheet(page, '#3d-tech/ice');
  await expect(page.getByRole('dialog', { name: 'Procedural Ice' })).toBeVisible();
  await page.locator('.m-sheet').getByRole('button', { name: /^Enlarge/ }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.img-lightbox-overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.img-lightbox-overlay')).toHaveCount(0);
  await expect(page.locator('.m-sheet')).toBeVisible();
});
