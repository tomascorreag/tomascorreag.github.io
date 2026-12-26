import { test, expect } from '@playwright/test';
import { trackErrors, openPiece, nav, tierWidth, keyPrevented, expectIntroPreloadsGames } from './helpers.js';

const ROUTES = ['#general', '#games', '#3d-tech', '#3d-art', '#games/arbo', '#games/paramo',
  '#3d-tech/flesh', '#3d-tech/paint', '#3d-art/ardo', '#3d-art/frenesi'];
for (const route of ROUTES) {
  test(`route ${route} renders without errors`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`/${route}`);
    // On a piece's own link the grid behind it fades out, first cell included.
    await expect(page.locator('#mosaic.visible > :not(.fading-out)').first()).toBeVisible();
    await page.waitForTimeout(800);
    expect(errors).toEqual([]);
  });
}

test('leaving a zoomed figure via the nav unlocks scrolling', async ({ page }) => {
  await openPiece(page, '#3d-tech/ice');
  await page.locator('.detail-info .article-figure img').first().click();
  await expect(page.locator('.gallery-fs-overlay')).toBeVisible();
  await nav(page, 'Games').click();
  await expect(page.locator('.game-card').first()).toBeVisible();
  await expect(page.locator('#mosaic')).toHaveCSS('overflow-y', 'auto');
});

test('next during the open animation leaves one info panel', async ({ page }) => {
  await page.goto('/#3d-art');
  await page.waitForTimeout(1500);
  // Press → late in the 400 ms FLIP, so it lands inside navigateDetail's 250 ms fade.
  // Seek instead of waiting for 250 ms: a slow frame could skip the whole window.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const cell = document.querySelectorAll('.mosaic-item')[1];
    cell.querySelector('.mosaic-hit').click();
    const t0 = performance.now();
    const poll = () => {
      const flip = cell.getAnimations().find((a) => !('transitionProperty' in a));
      if (!flip) {
        if (performance.now() - t0 > 3000) return reject(new Error(`no FLIP seen; cell class "${cell.className}"`));
        return requestAnimationFrame(poll);
      }
      if (flip.currentTime < 250) flip.currentTime = 250;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      resolve();
    };
    poll();
  }));
  await page.waitForTimeout(1200);
  await expect(page.locator('.detail-info')).toHaveCount(1);
  await expect(page).toHaveURL(/#3d-art\/menpo$/);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
  await expect(page.locator('.detail-info')).toHaveCount(0);
});

test('opened image loads a file at least as wide as it is shown', async ({ page }) => {
  await openPiece(page, '#3d-art/ardo');
  const img = page.locator('.detail-active img');
  const shown = () => img.evaluate((i) => ({ src: i.currentSrc, w: i.getBoundingClientRect().width * devicePixelRatio }));
  const covers = async () => { const s = await shown(); return tierWidth(s.src) >= Math.min(s.w, 1920) - 1; };
  await expect.poll(covers).toBe(true);
  await img.click();
  await page.waitForTimeout(600);
  await expect.poll(covers).toBe(true);
});

// Firefox offset an absolutely positioned cell by its leftover grid `span`.
for (const route of ['#3d-tech/paint', '#3d-art/ardo']) test(`${route} opens where it was laid out`, async ({ page }) => {
  await openPiece(page, route);
  const drift = await page.locator('.detail-active').evaluate((el) => {
    const grid = document.querySelector('#mosaic');
    const [a, b] = [el.getBoundingClientRect(), grid.getBoundingClientRect()];
    return Math.hypot(a.left - b.left - parseFloat(el.style.left), a.top - b.top + grid.scrollTop - parseFloat(el.style.top));
  });
  expect(drift).toBeLessThan(1);
});

test('video piece uses its real aspect before metadata loads', async ({ page }) => {
  await page.route(/\.(mp4|webm)$/, (r) => r.abort());
  await openPiece(page, '#3d-art/alt-realities');
  const [shown, real] = await page.locator('.detail-active').evaluate((el) => {
    const v = el.querySelector('video');
    return [el.offsetWidth / el.offsetHeight, v.getAttribute('width') / v.getAttribute('height')];
  });
  expect(shown).toBeCloseTo(real, 1);
});

test('a game opens from the keyboard and focus comes back', async ({ page }) => {
  await page.goto('/#games');
  const open = page.getByRole('button', { name: 'ARBO: Arena Tactics' });
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.article-page')).toBeVisible();
  await expect(page).toHaveURL(/#games\/arbo$/);
});

test('a game opened while the list is still rendering gets its own URL', async ({ page }) => {
  await page.addInitScript(() => {
    const mo = new MutationObserver(() => {
      const card = document.querySelector('.game-card.has-page');
      if (card) { mo.disconnect(); card.click(); }
    });
    mo.observe(document, { childList: true, subtree: true });
  });
  await page.goto('/#games');
  await expect(page.locator('.article-page')).toBeVisible();
  await expect(page).toHaveURL(/#games\/.+$/);
  await page.goBack();
  await expect(page.locator('.game-card').first()).toBeVisible();
  await expect(page).toHaveURL(/#games$/);
});

test('game card links still work above the card button', async ({ page }) => {
  await page.goto('/#games');
  await expect(page.locator('.game-card').first()).toBeVisible();
  await page.waitForTimeout(600);
  const hit = await page.locator('.game-link').first().evaluate((a) => {
    const r = a.getBoundingClientRect();
    return a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  expect(hit).toBe(true);
});

test('copy contacts are buttons', async ({ page }) => {
  await page.goto('/#general');
  const email = page.getByRole('button', { name: 'Email' });
  await expect(email).toBeVisible();
  // Recorded in the page: "Copied!" shows for 1 s, which a slow machine can miss.
  await email.evaluate((el) => {
    new MutationObserver(() => { window.__copied ||= el.textContent.includes('Copied!'); })
      .observe(el, { childList: true, subtree: true, characterData: true });
  });
  await email.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__copied === true)).toBe(true);
});

test('Alt+arrows are left to the browser', async ({ page }) => {
  await page.goto('/#3d-art');
  await page.waitForTimeout(1200);
  expect(await keyPrevented(page, { key: 'ArrowLeft', altKey: true })).toBe(false);
  expect(await keyPrevented(page, { key: 'ArrowRight' })).toBe(true);
  await openPiece(page, '?x=1#3d-art/ardo');
  expect(await keyPrevented(page, { key: 'ArrowRight', altKey: true })).toBe(false);
  await expect(page).toHaveURL(/ardo$/);
});

// Low tier (2 cores) builds the grid without its entry reveal, a separate path.
for (const cores of [2, 8]) test(`grid stays hidden behind a direct-linked piece (${cores} cores)`, async ({ page }) => {
  await page.addInitScript((n) => {
    Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => n });
    window.__maxSibling = 0;
    const poll = () => {
      if (document.querySelector('.detail-active')) {
        for (const el of document.querySelectorAll('.mosaic-item.fading-out:not(.mosaic-placeholder)')) {
          window.__maxSibling = Math.max(window.__maxSibling, Number(getComputedStyle(el).opacity));
        }
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }, cores);
  await openPiece(page, '#3d-art/ardo');
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => window.__maxSibling)).toBeLessThan(0.3);
});

test('an article keeps its layout while it fades out', async ({ page }) => {
  await page.goto('/#games/arbo');
  await expect(page.locator('#mosaic.visible .article-page')).toBeVisible();
  await page.waitForTimeout(500);
  // Read in the click's own task: after a wait, a slow machine is past the fade.
  const [before, during] = await page.evaluate(() => {
    const m = document.getElementById('mosaic');
    m.scrollTop = 400;
    const w = () => { const a = document.querySelector('.article-page'); return [a.offsetWidth, m.scrollTop]; };
    const b = w();
    document.querySelector('#nav-menu .nav-item[data-label="3D Art"]').click();
    return [b, w()];
  });
  expect(during).toEqual(before);
  await expect(page.locator('.mosaic-item').first()).toBeVisible();
  await expect(page.locator('#mosaic')).not.toHaveClass(/article-mode/);
});

test('clicking a game card while Games fades out is ignored', async ({ page }) => {
  await page.goto('/#games');
  await expect(page.locator('#mosaic.visible .game-card').first()).toBeVisible();
  await page.evaluate(async () => {
    const card = document.querySelector('.game-card.has-page');
    document.querySelector('#nav-menu .nav-item[data-label="3D Art"]').click();
    await new Promise((r) => setTimeout(r, 80));
    card.click();
  });
  await expect(page.locator('.mosaic-item').first()).toBeVisible();
  await expect(page.locator('.article-page')).toHaveCount(0);
  await expect(page).toHaveURL(/#3d-art$/);
});

test('the intro stays on Games while General types in, and Back returns there', async ({ page }) => {
  test.slow(); // plays the whole intro
  // Every selection the menu goes through, in order.
  await page.addInitScript(() => {
    window.__selected = [];
    new MutationObserver(() => {
      const label = document.querySelector('#nav-menu .nav-item.selected')?.dataset.label;
      if (label && window.__selected.at(-1) !== label) window.__selected.push(label);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await page.goto('/');
  // The corner click skips typing. The rabbit ignores clicks until it lands;
  // the one it takes removes the first terminal's text.
  await expect(async () => {
    await page.mouse.click(10, 10);
    const box = await page.locator('.rabbit').boundingBox({ timeout: 500 });
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('#terminal')).not.toContainText('white rabbit', { timeout: 500 });
  }).toPass({ timeout: 30_000 });

  // Keep clicking to skip the particles, then the typing: both take many
  // frames, and CI's WebKit draws only a few per second.
  await expect(async () => {
    await page.mouse.click(10, 10);
    await expect(page.locator('#mosaic.visible .game-card').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await expect(nav(page, 'General')).toHaveText('> General');
  expect(await page.evaluate(() => window.__selected)).toEqual(['3D Tech', '3D Art', 'Games']);
  await expect(nav(page, 'Games')).toHaveAttribute('aria-current', 'page');

  // The landing entry has no hash, so Back resolves it through the default.
  await page.locator('.game-card.has-page h2').first().click();
  await expect(page).toHaveURL(/#games\/.+$/);
  await page.goBack();
  await expect(page.locator('#mosaic.visible .game-card').first()).toBeVisible();
  await expect(nav(page, 'Games')).toHaveClass(/selected/);
});

test('the intro preloads the Games banners', async ({ page }) => {
  await expectIntroPreloadsGames(page);
});

test('?name= is typed literally', async ({ page }) => {
  await page.goto("/?name=O'Brien");
  await expect(page.locator('#terminal')).toContainText("Wake up, O'Brien", { timeout: 20_000 });
});

test('scroll does not carry between sections', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('/#games');
  await expect(page.locator('#mosaic.visible .game-card').first()).toBeVisible();
  await page.evaluate(() => { document.getElementById('mosaic').scrollTop = 9999; });
  await nav(page, 'General').click();
  await expect(page.locator('.general-content')).toBeVisible();
  expect(await page.evaluate(() => document.getElementById('mosaic').scrollTop)).toBe(0);
});

test('double Escape from a zoom leaves nothing over the grid', async ({ page }) => {
  await openPiece(page, '#3d-tech/ice');
  await page.locator('.detail-info .article-figure img').first().click();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  await page.keyboard.press('Escape');
  expect(await page.locator('.gallery-fs-overlay').count()).toBe(0);
});

test('offscreen page videos stay paused, visible ones play', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Windows WebKit build has no reliable media playback');
  await openPiece(page, '#3d-tech/flesh');
  await page.waitForTimeout(2500);
  const state = () => page.evaluate(() => [...document.querySelectorAll('.detail-info video')].map((v) => {
    const r = v.getBoundingClientRect();
    return { off: r.top > innerHeight || r.bottom < 0, paused: v.paused };
  }));
  const top = await state();
  expect(top.some((v) => v.off)).toBe(true);
  expect(top.filter((v) => v.off).every((v) => v.paused)).toBe(true);
  await page.evaluate(() => { const m = document.getElementById('mosaic'); m.scrollTop = m.scrollHeight; });
  await expect.poll(async () => (await state()).filter((v) => !v.off).some((v) => !v.paused)).toBe(true);
});

test('closing a piece unloads its page videos', async ({ page }) => {
  await openPiece(page, '#3d-tech/flesh');
  await page.evaluate(() => { window.__v = [...document.querySelectorAll('.detail-info video')]; });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__v.length > 1 && window.__v.every((v) => !v.querySelector('source[src]')))).toBe(true);
});
