import { variantsFor, resolveThumbnail } from '../config/content.js';
import { getSaveData } from '../config/device.js';

/* ────────────────────────────────────────────────────────────────────────
 * Offscreen media manager
 *
 * One IntersectionObserver shared by every autoplaying <video> and every
 * spritesheet animation the site creates. Why: an autoplaying loop keeps a
 * full decode pipeline alive (CPU/GPU + battery) whether or not anyone can
 * see it — like ticking a particle system that's behind the camera. The
 * manager pauses media that leaves the viewport (or the tab) and resumes it
 * on re-entry.
 *
 * We use a PLAIN IntersectionObserver (v1) — viewport intersection only. The
 * v2 trackVisibility mode was tried and removed: it reports an element as not
 * visible whenever a CSS filter/transform "distorts" it, which includes the
 * brightness(1.2) the mosaic applies to a video on hover — so hovering a video
 * paused it. v2's only real benefit (detecting a video covered by an open
 * detail view) is already handled explicitly by the pauseManagedVideos() hooks
 * below, called on detail open/close/navigate; tab-hidden is handled by the
 * visibilitychange hook. So v1 + those hooks cover every case with no way for a
 * hover effect to ever pause a visible video.
 *
 * Play/pause ownership rules:
 *   - The manager only resumes videos IT paused (pausedByManager), never a
 *     video the user paused via controls (userPaused). A 'pause' event the
 *     manager didn't trigger marks userPaused; any 'play' clears both flags.
 * ──────────────────────────────────────────────────────────────────────── */

// element → handler state. WeakMap so removed elements don't leak state.
const managedHandlers = new WeakMap();
// Strong-ref registry for "pause everything" sweeps; pruned of disconnected
// elements on every registration so it can't grow across detail open/close.
const managedElements = new Set();

let mediaObserver = null;
let visibilityHooked = false;

function ensureObserver() {
  if (mediaObserver) return mediaObserver;

  const onEntries = (entries) => {
    for (const entry of entries) {
      const h = managedHandlers.get(entry.target);
      if (!h) continue;
      if (entry.target.isConnected) h.attached = true;
      // Plain viewport intersection — blind to CSS filters/transforms, so a
      // hover brightness can never flip this to paused.
      h.lastVisible = entry.isIntersecting;
      if (h.lastVisible) h.onEnter(); else h.onExit();
    }
  };

  mediaObserver = new IntersectionObserver(onEntries, { threshold: 0.05 });

  if (!visibilityHooked) {
    visibilityHooked = true;
    document.addEventListener('visibilitychange', () => {
      for (const el of managedElements) {
        const h = managedHandlers.get(el);
        if (!h) continue;
        if (document.hidden) h.onExit();
        else if (h.lastVisible) h.onEnter();
      }
    });
  }
  return mediaObserver;
}

function registerManagedElement(el, handler) {
  // Prune elements that were on the page and left it (e.g. media from a closed
  // detail view). Ones not attached yet are kept: a view builds its whole tree
  // detached, so its earlier videos are still disconnected when the next one
  // registers.
  for (const old of managedElements) {
    const h = managedHandlers.get(old);
    if (old.isConnected) h.attached = true;
    else if (h.attached) {
      mediaObserver?.unobserve(old);
      managedElements.delete(old);
    }
  }
  managedHandlers.set(el, handler);
  managedElements.add(el);
  ensureObserver().observe(el);
}

function registerManagedVideo(video, wantsAutoplay) {
  const h = {
    lastVisible: true,
    userPaused: false,
    pausedByManager: false,
    suppressPauseEvent: false,
    // Set by pauseManagedVideos (media covered by a detail view/sheet): the
    // video still intersects the viewport, so IO re-entry and tab-visible must
    // not restart it. Cleared by resumeManagedVideos.
    suppressed: false,
    // Start time set by deferManagedVideo; until then the video stays paused.
    holdUntil: 0,
    holdTimer: null,
    held: () => performance.now() < h.holdUntil,
    onEnter() {
      if (h.userPaused || h.suppressed || h.held()) return;
      if ((wantsAutoplay || h.pausedByManager) && video.paused) {
        h.pausedByManager = false;
        video.play().catch(() => { /* autoplay policy — user can tap */ });
      }
    },
    onExit() {
      if (!video.paused) {
        h.suppressPauseEvent = true;
        h.pausedByManager = true;
        video.pause();
      }
    },
  };
  // A pause the manager didn't cause = the user's choice; respect it.
  video.addEventListener('pause', () => {
    if (h.suppressPauseEvent) { h.suppressPauseEvent = false; return; }
    h.userPaused = true;
    h.pausedByManager = false;
  });
  video.addEventListener('play', () => {
    h.userPaused = false;
    h.pausedByManager = false;
    // Autoplay can kick in after the manager already judged the video
    // offscreen (race with data loading) — re-pause immediately.
    if (!h.lastVisible || document.hidden || h.suppressed || h.held()) h.onExit();
  });
  registerManagedElement(video, h);
}

/**
 * Pauses `animation` (one Animation or an array, e.g. every layer of a
 * ParallaxBanner) while `el` is offscreen or the tab is hidden.
 */
export function registerManagedAnimation(el, animation) {
  const list = Array.isArray(animation) ? animation : [animation];
  registerManagedElement(el, {
    lastVisible: true,
    onEnter() { for (const a of list) if (a.playState === 'paused') a.play(); },
    onExit() { for (const a of list) if (a.playState === 'running') a.pause(); },
  });
}

/**
 * Pauses every manager-registered video (optionally filtered). Use when a
 * layer visually covers media that still intersects the viewport in browsers
 * without IO-v2 — e.g. opening a detail view over the mosaic.
 * `filter(video)` → return false to leave that video playing.
 */
export function pauseManagedVideos(filter = () => true) {
  for (const el of managedElements) {
    if (el.tagName !== 'VIDEO' || !filter(el)) continue;
    const h = managedHandlers.get(el);
    if (!h) continue;
    h.suppressed = true;
    h.onExit();
  }
}

/**
 * Delays a managed video's start by `ms` (replaces any earlier delay), then
 * plays it if it's still in view. Used to start grid videos one by one as
 * their tiles appear: in Chrome, 4 grid videos (re)starting together during a
 * category switch or detail close dropped ~40% of frames.
 */
export function deferManagedVideo(video, ms) {
  const h = managedHandlers.get(video);
  if (!h) return;
  video.autoplay = false; // the manager starts it; no early browser autoplay
  if (!video.paused) {
    h.suppressPauseEvent = true;
    h.pausedByManager = true;
    video.pause();
  }
  h.holdUntil = performance.now() + ms;
  clearTimeout(h.holdTimer);
  h.holdTimer = setTimeout(() => {
    h.holdTimer = null;
    if (h.lastVisible && !document.hidden) h.onEnter();
  }, ms);
}

/**
 * Resumes videos previously paused by the manager (not by the user) that are
 * still in view. Counterpart of pauseManagedVideos(); same optional filter.
 */
export function resumeManagedVideos(filter = () => true) {
  for (const el of managedElements) {
    if (el.tagName !== 'VIDEO' || !filter(el)) continue;
    const h = managedHandlers.get(el);
    if (!h) continue;
    h.suppressed = false;
    if (h.pausedByManager && h.lastVisible && !document.hidden) h.onEnter();
  }
}

/**
 * Stops and unloads every <video> under `root` and drops managed media there
 * from the registry. Call before discarding a subtree (innerHTML = ''):
 * detached videos otherwise keep downloading until GC.
 */
export function releaseMedia(root) {
  for (const el of managedElements) {
    if (!root.contains(el)) continue;
    clearTimeout(managedHandlers.get(el)?.holdTimer); // no deferred start on a discarded video
    mediaObserver?.unobserve(el);
    managedElements.delete(el);
  }
  for (const video of root.querySelectorAll('video')) {
    video.pause();
    video.removeAttribute('src');
    for (const source of video.querySelectorAll('source')) source.removeAttribute('src');
    video.load(); // aborts the in-flight fetch
  }
}

/**
 * Builds a <picture> (images) or <video> (videos) element with the full
 * fallback chain wired up — browsers pick the best format they can decode.
 *
 * Why <picture>: the modern sources (AVIF, WebP) are listed first as <source>
 * elements; the universal <img src="...png"> lives inside as the last resort.
 * Browsers that can't decode any <source> fall back to <img>, and every CSS
 * selector written against `img` keeps matching (the <img> is still in the DOM).
 *
 * Responsive selection: when the optimizer emitted width tiers, each <source>
 * carries a srcset with `w` descriptors and a `sizes` hint (opts.sizes,
 * default '100vw'). Pass a tighter sizes value wherever the rendered slot is
 * known — e.g. a 2-column mosaic card — and the browser downloads the
 * smallest tier that covers it at the device's pixel ratio.
 *
 * Layout stability: width/height attributes come from the dimension manifest
 * so the browser knows the aspect ratio before any bytes arrive and reserves
 * the space (no layout shift when lazy images decode mid-scroll).
 *
 * Data saver: when navigator.connection.saveData is on, videos don't
 * autoplay or preload — a tap starts them. Respecting an explicit user
 * signal beats any heuristic.
 *
 * Why no src on <video>: when multiple <source> children are present, the
 * browser walks them in order and picks the first it can play. Setting
 * `src` too would short-circuit that selection.
 *
 * Returns null when the path isn't in the asset glob (mirrors the
 * `if (url)` guards that existed before this helper was introduced).
 */
// WebKit (Safari, and every iOS browser) decodes VP9 WebM but ignores its
// alpha plane, so a transparent .alpha.webm would render on black. No
// canPlayType() query distinguishes alpha support, hence the UA check:
// AppleWebKit without a Chromium token. iOS Chrome/Firefox (CriOS/FxiOS)
// carry no "Chrome/" token and are WebKit underneath, so they match too.
const IS_WEBKIT = typeof navigator !== 'undefined'
  && /AppleWebKit/.test(navigator.userAgent)
  && !/Chrome\/|Chromium\/|Edg\/|Android/.test(navigator.userAgent);

export function createMediaElement(relativePath, opts = {}) {
  const {
    alt = '',
    className = '',
    lazy = true,
    sizes = '100vw',
    fetchPriority = null,
    video: videoOpts = {},
  } = opts;

  const variants = variantsFor(relativePath);
  if (!variants) return null;
  const dims = variants.dims;

  if (variants.kind === 'image') {
    const picture = document.createElement('picture');
    for (const src of variants.sources) {
      const source = document.createElement('source');
      source.type = src.type;
      source.srcset = src.srcset;
      source.sizes = sizes;
      picture.appendChild(source);
    }
    const img = document.createElement('img');
    img.alt = alt;
    if (dims) {
      img.width = dims.width;
      img.height = dims.height;
    }
    if (className) img.className = className;
    if (lazy) {
      img.loading = 'lazy';
      img.decoding = 'async';
    }
    if (fetchPriority) img.fetchPriority = fetchPriority;
    picture.appendChild(img);
    // Last, once it's inside the <picture>: WebKit starts loading a non-lazy
    // img the moment src is set, and outside it would fetch the JPEG fallback
    // as well as the chosen <source>.
    img.src = variants.fallback.url;
    return picture;
  }

  // variants.kind === 'video'
  const {
    autoplay = true,
    loop = true,
    muted = true,
    playsInline = true,
    preload = 'metadata',
  } = videoOpts;

  const saveData = getSaveData();
  const effectiveAutoplay = autoplay && !saveData;

  const video = document.createElement('video');
  if (className) video.className = className;
  if (dims) {
    video.width = dims.width;
    video.height = dims.height;
  }
  // Muted must be set before autoplay to satisfy browser autoplay policies.
  video.muted = muted;
  video.autoplay = effectiveAutoplay;
  video.loop = loop;
  video.playsInline = playsInline;
  video.preload = saveData ? 'none' : preload;
  if (variants.poster) video.poster = variants.poster;
  for (const src of variants.sources) {
    if (src.alpha && IS_WEBKIT) continue;
    // Transparent media drop the figure frame (article.css); WebKit gets the
    // flattened mp4 instead, which keeps it.
    if (src.alpha) video.classList.add('media-alpha');
    const source = document.createElement('source');
    source.type = src.type;
    source.src = src.url;
    video.appendChild(source);
  }
  if (saveData && autoplay) {
    // Tap-to-play stand-in for the suppressed autoplay.
    video.style.cursor = 'pointer';
    video.addEventListener('click', () => {
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    });
  }
  if (autoplay) registerManagedVideo(video, effectiveAutoplay);
  return video;
}

/**
 * Tells the browser an image is now shown `cssWidth` px wide, so it can pick a
 * larger srcset tier (a grid thumbnail opened as a detail view). Only grows:
 * the bigger file is already cached when the slot shrinks back.
 */
export function growImageSizes(root, cssWidth) {
  for (const source of root.querySelectorAll('picture source')) {
    const w = Math.ceil(cssWidth);
    if (w <= (parseFloat(source.dataset.sizesPx) || 0)) continue;
    source.dataset.sizesPx = w;
    source.sizes = `${w}px`;
  }
}

/**
 * Makes a document figure click-to-zoom. The whole <figure> is the pointer
 * target (floated figures wrap text + a caption, so the bare <img> is an
 * unreliable one); a visually hidden button carries keyboard and screen
 * reader access. Its click bubbles to the figure, so there is one handler.
 */
export function makeFigureZoomable(fig, open) {
  const media = fig.querySelector('img, video');
  if (!media) return;
  fig.classList.add('zoomable');
  fig.addEventListener('click', () => open(media));
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'figure-zoom';
  const label = media.getAttribute('alt') || fig.querySelector('figcaption')?.textContent;
  btn.setAttribute('aria-label', label ? `Enlarge: ${label}` : 'Enlarge');
  fig.appendChild(btn);
}

/**
 * Copy of a rendered <img> or <video> for a click-to-zoom overlay.
 *
 * Uses currentSrc, the variant the browser already picked (avif/webp, or the
 * alpha webm), so nothing is refetched. A video copy starts at the source's
 * current time and only plays if the source is playing, so a video the user
 * paused stays on the same frame. The copy is not registered with the
 * offscreen manager: it lives only while the overlay is open.
 */
export function cloneMediaForZoom(el) {
  if (el.tagName !== 'VIDEO') {
    const img = document.createElement('img');
    img.src = el.currentSrc || el.src;
    img.alt = el.alt || '';
    img.decoding = 'async';
    return img;
  }
  const video = document.createElement('video');
  video.muted = true;
  video.loop = el.loop;
  video.playsInline = true;
  if (el.poster) video.poster = el.poster;
  if (el.currentSrc) {
    video.src = el.currentSrc;
  } else {
    // Not loaded yet (preload none under Save-Data): let the copy pick a source.
    for (const s of el.querySelectorAll('source')) video.appendChild(s.cloneNode());
  }
  const playing = !el.paused;
  video.addEventListener('loadedmetadata', () => {
    video.currentTime = el.currentTime;
    if (playing) video.play().catch(() => {});
  }, { once: true });
  return video;
}

/**
 * Builds a looping CSS-sprite thumbnail from a horizontal spritesheet.
 *
 * Renders a solid-colour box (matching the banner aspect ratio via `className`)
 * with the title sprite centered on top. A single inner <div> shows one frame at
 * a time: the sheet is `frames`× wider than the frame, and the Web Animations API
 * steps `background-position` across the chosen sub-range so no CSS keyframes are
 * needed — one code path works on desktop and mobile, card and detail.
 *
 * Frame `i` (0-based) of a horizontal strip sits at
 * `background-position-x = i/(frames-1) * 100%` when `background-size` width is
 * `frames*100%`. We animate from `first` to `first+count` under `steps(count)`,
 * so the displayed frames are exactly `first … first+count-1`, then it loops.
 *
 * The animation steps background-position, which is paint-side work (the
 * browser re-rasterizes each frame) — fine for one visible banner, wasteful
 * for one scrolled past. The offscreen manager pauses it out of view.
 *
 * Options (`opts`):
 *   className   classes for the box (banner slot styling: aspect, size)
 *   alt         accessible label
 *   responsive  fill the container instead of the fixed pixel-perfect box
 *   managed     register with the offscreen manager (default true)
 *   fit         'contain' (responsive only): the caller's CSS sizes the box
 *               and the whole frame is fitted inside it (containSprite),
 *               instead of the sprite's width setting the height
 *   bannerScale responsive, non-contain only: sprite width as a fraction of
 *               the box (default 1). Article detail banners pass the config's
 *               `spritesheet.bannerScale`; cards and the mobile sheet don't.
 *
 * Returns null when the sheet path can't be resolved (mirrors createMediaElement).
 */
export function createSpritesheetElement(config, opts = {}) {
  const {
    file, frames, first, count, fps, background, frameAspect = '4 / 1',
    // Pixel-perfect mode: when `scale` + native frame dims are given, the sprite
    // is sized to an exact integer multiple of the native frame, so every source
    // pixel maps to a uniform scale×scale block (no fractional scaling artifacts).
    scale, frameWidth, frameHeight,
    // Pixel-perfect only: vertical offset in native px (× scale on screen),
    // for a frame taller than its slot with uneven empty rows.
    shiftY = 0,
  } = config;
  // managed:false leaves play/pause to the caller (the portfolio deck runs
  // only the centred card's sprite; the offscreen manager would restart any
  // sprite that peeks into view).
  const { className = '', alt = '', responsive = false, managed = true, fit = null, bannerScale = 1 } = opts;

  const url = resolveThumbnail(file);
  if (!url) return null;

  // Pixel-perfect = fixed integer-scaled box (small thumbnail). `responsive`
  // callers (e.g. the full-width detail banner) opt out and fill their container.
  const pixelPerfect = !responsive && scale && frameWidth && frameHeight;

  const container = document.createElement('div');
  if (className) container.className = className;
  container.style.backgroundColor = background;
  container.style.display = 'flex';
  container.style.alignItems = 'center';
  container.style.justifyContent = 'center';
  container.style.overflow = 'hidden';
  container.setAttribute('role', 'img');
  if (alt) container.setAttribute('aria-label', alt);

  // Pixel-perfect: the box itself is sized by the caller's CSS slot (desktop
  // .game-card, a fixed 2:1 px box); the sprite is an exact integer multiple of
  // the native frame, centered by the flex centering above with the box
  // background as breathing room. Keep the slot's px dims so (box - sprite)/2
  // stays integer, or the sprite lands on half pixels.
  const sprite = document.createElement('div');
  if (pixelPerfect) {
    sprite.style.width = `${frameWidth * scale}px`;
    sprite.style.height = `${frameHeight * scale}px`;
    // Fixed px: flex-centred in an overflowing slot, it would shrink instead.
    sprite.style.flexShrink = '0';
    if (shiftY) sprite.style.translate = `0 ${shiftY * scale}px`;
  } else if (fit === 'contain') {
    const [aw, ah] = frameAspect.split('/').map(parseFloat);
    containSprite(container, sprite, frameWidth || aw, frameHeight || ah, !!(frameWidth && frameHeight));
  } else {
    sprite.style.width = `${bannerScale * 100}%`;
    sprite.style.aspectRatio = frameAspect;
  }
  sprite.style.backgroundImage = `url("${url}")`;
  sprite.style.backgroundRepeat = 'no-repeat';
  sprite.style.backgroundSize = `${frames * 100}% 100%`;
  sprite.style.imageRendering = 'pixelated';
  container.appendChild(sprite);

  const fromPct = (first / (frames - 1)) * 100;
  const toPct = ((first + count) / (frames - 1)) * 100;
  const anim = sprite.animate(
    [{ backgroundPosition: `${fromPct}% 0` }, { backgroundPosition: `${toPct}% 0` }],
    { duration: (count / fps) * 1000, iterations: Infinity, easing: `steps(${count})` }
  );
  if (managed) registerManagedAnimation(container, anim);

  return container;
}

/**
 * The item's title sprite on a transparent background, for a markdown
 * call-to-action button (parseMarkdown's `ctaArt`). Sized by CSS
 * (.article-cta-art), so the fixed pixel-perfect box is dropped (no `scale`).
 * Null when the item has no spritesheet.
 */
export function createTitleArt(spritesheet) {
  if (!spritesheet) return null;
  return createSpritesheetElement(
    { ...spritesheet, background: 'transparent', scale: undefined },
  );
}

/**
 * Detail-banner setup for a sprite title: clears the wrap's photo dimming,
 * and for `spritesheet.crt` puts the sprite through the terminal CRT preset
 * (.crt blur + brightness, on a transparent box) with masked .scanlines;
 * see article.css.
 */
export function styleSpriteBanner(wrap, media, spritesheet) {
  wrap.style.filter = 'none';
  if (!spritesheet?.crt) return;
  media.classList.add('crt', 'scanlines');
  // The inline 'transparent' would beat .crt's under-fill, and without the
  // fill the brightness lands before compositing (pale, dim).
  media.style.backgroundColor = '';
}

// One observer for every contain-fit sprite box; each box maps to its resize fn.
let spriteBoxObserver = null;
const spriteBoxFits = new WeakMap();

/**
 * Sizes `sprite` to the largest fw×fh rectangle that fits inside `box`, and
 * keeps it fitted on resize / rotation. With native frame dims (`snap`), the
 * scale is floored to a whole number of device pixels per source pixel, so
 * pixel art keeps uniform columns; it only goes fractional when even 1 device
 * pixel per source pixel doesn't fit.
 */
function containSprite(box, sprite, fw, fh, snap) {
  sprite.style.flex = '0 0 auto';
  spriteBoxFits.set(box, (w, h) => {
    const fitScale = Math.min(w / fw, h / fh);
    const dpr = window.devicePixelRatio || 1;
    const devScale = Math.floor(fitScale * dpr);
    const s = snap && devScale >= 1 ? devScale / dpr : fitScale;
    sprite.style.width = `${fw * s}px`;
    sprite.style.height = `${fh * s}px`;
  });
  spriteBoxObserver ??= new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      // Detached boxes report 0×0 once; drop them so the observer doesn't pin them.
      if (!target.isConnected) { spriteBoxObserver.unobserve(target); continue; }
      if (contentRect.width && contentRect.height) {
        spriteBoxFits.get(target)?.(contentRect.width, contentRect.height);
      }
    }
  });
  spriteBoxObserver.observe(box);
}
