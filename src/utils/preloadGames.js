/**
 * Warms what the Games list's banners load, so the list the intro lands on
 * (DEFAULT_SECTION in route.js) doesn't assemble piece by piece.
 */

import { GAMES, resolveThumbnail } from '../config/content.js';
import { getSaveData } from '../config/device.js';
import { preloadParallaxLayers } from '../components/ParallaxBanner.js';
import { preloadLandingBanner } from '../components/LandingBanner.js';

// References keep the files in the browser's in-memory image cache. The HTTP
// cache alone would expire: GitHub Pages sends max-age=600, and an intro can
// sit in a background tab longer than that.
const held = [];

/**
 * Fire and forget; call it when the browser is idle.
 *
 * @param {string} sizes  the `sizes` the list passes to its parallax banners.
 *   Must be the same value, or the browser picks another width tier and the
 *   list downloads everything a second time.
 */
export function preloadGameBanners(sizes) {
  if (getSaveData() || held.length) return;
  for (const game of GAMES) {
    if (game.type === 'spritesheet') {
      const url = resolveThumbnail(game.spritesheet.file);
      if (!url) continue;
      const img = new Image();
      img.src = url;
      held.push(img);
    } else if (game.type === 'parallax') {
      held.push(...preloadParallaxLayers(game.parallax, sizes));
    } else if (game.type === 'landing') {
      preloadLandingBanner();
    }
  }
}

/** Runs `fn` when the browser is idle (Safari has no requestIdleCallback). */
export function whenIdle(fn) {
  if ('requestIdleCallback' in window) requestIdleCallback(() => fn());
  else setTimeout(fn, 100);
}
