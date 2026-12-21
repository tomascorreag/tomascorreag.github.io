/* ────────────────────────────────────────────────────────────────────────
 * Image lightbox — click an image, it FLIP-zooms to fill the screen; click
 * the backdrop / the image / Escape to animate back.
 *
 * Standalone and view-agnostic: it positions a `fixed` overlay relative to the
 * viewport, so it works inside any scroll container (the desktop detail view has
 * its own scroll-space variant in desktop.js; this one is used by the portfolio
 * deck, which scrolls its own overlay, and by the mobile article sheet). "FLIP" = First/Last/Invert/Play: snapshot
 * the image's current rect, drop a copy there, then transition it to the target
 * rect — the browser tweens the gap. Same idea as a tween between two transforms.
 * ──────────────────────────────────────────────────────────────────────── */

import { prefersReducedMotion } from '../config/device.js';
import { cloneMediaForZoom } from './media.js';
import { galleryOf, slideMedia, revealSlide, mountMediaCompare, createZoomArrows } from './galleryZoom.js';

const MARGIN = 24;       // gap (px) between the zoomed image and the viewport edge
const ANIM_MS = 300;      // keep in sync with .img-lightbox-overlay transition (src/article.css)

// Only one lightbox at a time. Also lets the Escape handler know it's the owner
// of the key press (so it can stop the event before a host view's own Escape).
let activeClose = null;

/** Closes the open lightbox, if any. Host views call it when they close or
 *  swap content: the overlay lives on <body>, so it would outlive them. */
export function closeImageLightbox() {
  activeClose?.();
}

/** AR-preserved rect that fills the viewport minus a uniform margin. */
function containRect(ar, vw, vh) {
  const cw = vw - MARGIN * 2;
  const ch = vh - MARGIN * 2;
  let w, h;
  if (cw / ch > ar) { h = ch; w = h * ar; } else { w = cw; h = w / ar; }
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}

/**
 * Opens the lightbox for `imgEl` (the rendered <img> or <video> in the
 * document). No-op if a lightbox is already open or it has no measurable size.
 */
export function openImageLightbox(firstImgEl) {
  if (activeClose) return;

  // Both change when the gallery arrows step to another slide.
  let imgEl = firstImgEl;
  const from = imgEl.getBoundingClientRect();
  if (!from.width || !from.height) return;

  let ar = from.width / from.height;
  const to = containRect(ar, window.innerWidth, window.innerHeight);

  const backdrop = document.createElement('div');
  backdrop.className = 'img-lightbox-backdrop';

  const overlay = document.createElement('div');
  overlay.className = 'img-lightbox-overlay';
  overlay.style.left = `${from.left}px`;
  overlay.style.top = `${from.top}px`;
  overlay.style.width = `${from.width}px`;
  overlay.style.height = `${from.height}px`;

  overlay.appendChild(cloneMediaForZoom(imgEl));

  document.body.appendChild(backdrop);
  document.body.appendChild(overlay);

  const placeAt = (r) => {
    overlay.style.left = `${r.x}px`;
    overlay.style.top = `${r.y}px`;
    overlay.style.width = `${r.w}px`;
    overlay.style.height = `${r.h}px`;
  };

  // FLIP: commit the "from" rect, then animate to the "to" rect. The backdrop
  // starts transparent (CSS) and fades in over the same reflow.
  void overlay.offsetWidth;
  backdrop.style.opacity = '1';
  overlay.classList.add('shown'); // fade-in under reduced motion (article.css)
  placeAt(to);

  // Before/after slider (figure names a compare image) and, inside a
  // :::gallery strip, side arrows that step through it. A step swaps the
  // media, scrolls the strip so the close animation returns to the new slide,
  // and refits the overlay to the new aspect ratio (its transition animates).
  const intro = { ms: ANIM_MS }; // plays alongside the zoom / refit
  let compare = mountMediaCompare(overlay, imgEl, null, { loupe: true, intro });
  const gallery = galleryOf(imgEl);
  let index = gallery?.index ?? 0;
  function step(dir) {
    if (!gallery || closing) return;
    const next = slideMedia(gallery, index + dir);
    if (!next) return;
    index += dir;
    revealSlide(gallery, index);
    imgEl = next;
    const r = next.getBoundingClientRect();
    if (r.width && r.height) ar = r.width / r.height;
    compare?.destroy();
    overlay.replaceChildren(cloneMediaForZoom(next));
    compare = mountMediaCompare(overlay, next, null, { loupe: true, intro });
    placeAt(containRect(ar, window.innerWidth, window.innerHeight));
    arrows.update(index, gallery.slides.length);
  }
  const arrows = gallery ? createZoomArrows(step, 'zoom-nav-btn--fixed') : null;
  if (arrows) {
    arrows.update(index, gallery.slides.length);
    document.body.append(arrows.prev, arrows.next);
  }

  // Follow window resize / rotation while open: refit instantly (transition
  // off for the write, flushed, then restored) once per frame.
  let resizeFrame = 0;
  function onResize() {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      overlay.style.transition = 'none';
      placeAt(containRect(ar, window.innerWidth, window.innerHeight));
      void overlay.offsetWidth;
      overlay.style.transition = '';
    });
  }
  window.addEventListener('resize', onResize);

  let closing = false;
  function close() {
    if (closing) return;
    closing = true;
    activeClose = null;
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    cancelAnimationFrame(resizeFrame);
    compare?.leave(ANIM_MS); // slides back out alongside the fly-back
    arrows?.destroy();

    // Re-read the source rect at close time so the reverse FLIP lands on the
    // image even if the page scrolled while the lightbox was open. Reduced
    // motion fades out in place instead.
    backdrop.style.opacity = '0';
    overlay.classList.remove('shown');
    // A detached source (its view was swapped out) has no rect to fly back to.
    if (!prefersReducedMotion() && imgEl.isConnected) {
      const back = imgEl.getBoundingClientRect();
      placeAt({ x: back.left, y: back.top, w: back.width, h: back.height });
    }

    const cleanup = () => {
      overlay.remove();
      backdrop.remove();
    };
    // Own transition only: the compare slider inside has transitions that bubble.
    overlay.addEventListener('transitionend', (e) => { if (e.target === overlay) cleanup(); });
    setTimeout(cleanup, ANIM_MS + 50); // fallback if transitionend never fires
  }

  function onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // browser shortcuts (Alt+← = Back)
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // A focused compare handle moves its line instead.
      if (e.target.closest?.('.compare-handle')) return;
      // Capture phase: keep the host view (deck slides, mobile sheet) from
      // navigating behind the zoom, whether or not there is a gallery to step.
      e.stopPropagation();
      if (!gallery) return;
      e.preventDefault();
      step(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (e.key !== 'Escape') return;
    // Pre-empt any host-view Escape handler (e.g. the deck's close-doc) so the
    // first Escape only dismisses the lightbox.
    e.stopPropagation();
    e.preventDefault();
    close();
  }

  backdrop.addEventListener('click', close);
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true); // capture phase → runs first

  activeClose = close;
}
