const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v']);

const HEADING_RE = /^(###?)\s+(.+)$/;
const DIVIDER_RE = /^-{3,}$/;
const IMAGE_RE = /^!\[([^\]]*)\]\(([^)]+)\)(?:\{(left|right|center)\})?$/;
const LINK_LINE_RE = /^\[([^\]]+)\]\(([^)]+)\)$/;
// Call-to-action button: [[PLAY NOW]](url) or [[STEAM|steam]](url) (icon key
// from opts.iconMap). Its art comes from opts.ctaArt.
const CTA_RE = /^\[\[([^\]]+)\]\]\(([^)]+)\)$/;
const CAPTION_RE = /^\*([^*]+)\*$/;
// Horizontal gallery: image lines between `:::gallery` and `:::`. A line with
// several images is one slide, its images stacked top to bottom.
const GALLERY_OPEN_RE = /^:::gallery$/;
const GALLERY_CLOSE_RE = /^:::$/;
const GALLERY_IMAGE_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;

/**
 * Scrollable strip of slides with prev/next arrows. A slide is a column of
 * one or more plain .article-figure elements, so every host view's figure
 * click-to-zoom binding applies to each image on its own. Native scroll-snap
 * does the paging; the arrows only call scrollBy, so touch swipe and trackpad
 * scroll keep working.
 * @param {Array<Array<[string, string]>>} slides - per slide, its [alt, spec] images
 */
function buildGallery(slides, createMediaElement) {
  const root = document.createElement('div');
  root.className = 'article-gallery article-reveal';

  const track = document.createElement('div');
  track.className = 'article-gallery-track';
  track.tabIndex = 0;
  track.setAttribute('role', 'group');
  track.setAttribute('aria-label', 'Image gallery');

  for (const images of slides) {
    const slide = document.createElement('div');
    slide.className = 'article-gallery-slide';
    if (images.length > 1) slide.classList.add('article-gallery-slide--stack');
    for (const [alt, spec] of images) {
      // `painted.jpg|source.jpg`: the second path is the "before" image the
      // zoom views show under a comparison slider (utils/galleryZoom.js).
      const [src, compare] = spec.split('|').map((s) => s.trim());
      const fig = document.createElement('figure');
      fig.className = 'article-figure article-gallery-fig';
      if (compare) fig.dataset.compare = compare;
      fig.dataset.src = src; // the loupe looks up an optional `<name>_hires` copy
      const cls = isVideoPath(src) ? 'article-block-video' : 'article-block-image';
      const m = createMediaElement(src, { alt, className: cls });
      if (m) fig.appendChild(m);
      slide.appendChild(fig);
    }
    track.appendChild(slide);
  }

  const makeBtn = (dir, label, text) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `article-gallery-btn article-gallery-btn--${dir < 0 ? 'prev' : 'next'}`;
    b.setAttribute('aria-label', label);
    // Face takes the CRT preset; the button keeps scanlines + scale (as CTAs).
    const face = document.createElement('span');
    face.className = 'article-gallery-btn-face crt';
    face.textContent = text;
    b.appendChild(face);
    b.addEventListener('click', (e) => {
      // The host views bind clicks on their panels (close, zoom); keep the
      // arrow click to the gallery.
      e.stopPropagation();
      const slide = track.querySelector('.article-gallery-slide');
      const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
      const step = slide ? slide.getBoundingClientRect().width + gap : track.clientWidth;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      track.scrollBy({ left: dir * step, behavior: reduce ? 'auto' : 'smooth' });
    });
    return b;
  };
  const prev = makeBtn(-1, 'Previous image', '<');
  const next = makeBtn(1, 'Next image', '>');

  // Disable an arrow at its end. 1px slack absorbs subpixel scroll positions.
  const sync = () => {
    const max = track.scrollWidth - track.clientWidth;
    prev.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= max - 1;
  };
  track.addEventListener('scroll', sync, { passive: true });
  // Widths are 0 until the slide images load and the panel is laid out.
  new ResizeObserver(sync).observe(track);
  track.addEventListener('load', sync, true);

  track.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { prev.click(); e.preventDefault(); e.stopPropagation(); }
    else if (e.key === 'ArrowRight') { next.click(); e.preventDefault(); e.stopPropagation(); }
  });

  root.append(prev, track, next);
  return root;
}

/**
 * The page's `[[LABEL|icon]](url)` CTA lines, in order, as [labelPart, url].
 * Lets a view repeat a page's own buttons elsewhere (e.g. under the banner)
 * without a second copy of the labels/URLs to keep in sync.
 */
export function extractCtas(mdString = '') {
  return mdString
    .split('\n')
    .map((l) => l.trim().match(CTA_RE))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]);
}

/**
 * Row of CTA buttons (.article-ctas). `specs`: [labelPart, url] pairs, where
 * labelPart is `LABEL` or `LABEL|iconKey`. `ctaArt` (optional) supplies the
 * title art, used only on a lone button. `reveal` adds the scroll-reveal class
 * (markdown body); a header copy shows immediately.
 */
export function buildCtaRow(specs, { iconMap, ctaArt, reveal = true } = {}) {
  const row = document.createElement('div');
  row.className = reveal ? 'article-ctas article-reveal' : 'article-ctas';
  for (const [labelPart, url] of specs) {
    // `[[LABEL|icon]](url)`: the icon replaces the ▶ arrow.
    const pipeIdx = labelPart.indexOf('|');
    const label = pipeIdx >= 0 ? labelPart.slice(0, pipeIdx) : labelPart;
    const icon = pipeIdx >= 0 ? iconMap?.[labelPart.slice(pipeIdx + 1)] : null;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'article-cta';
    // The face carries the CRT filter (.crt); the link itself keeps the
    // scale animation and the scanline layer, which must sit outside the
    // blur or it smears into flat grey.
    const face = document.createElement('span');
    face.className = 'article-cta-face crt';
    // Title art only on a lone CTA: repeated in a row it would just echo.
    const art = specs.length === 1 ? ctaArt?.() : null;
    if (art) {
      // Decorative: the label carries the accessible name.
      art.removeAttribute('role');
      art.removeAttribute('aria-label');
      art.setAttribute('aria-hidden', 'true');
      art.classList.add('article-cta-art');
      face.appendChild(art);
    }
    const text = document.createElement('span');
    text.className = 'article-cta-label';
    text.innerHTML = icon
      ? `<span class="article-cta-arrow article-cta-icon" aria-hidden="true">${icon}</span>`
      : `<span class="article-cta-arrow" aria-hidden="true">▶</span>`;
    text.append(label);
    face.appendChild(text);
    a.appendChild(face);
    row.appendChild(a);
  }
  return row;
}

function isVideoPath(src) {
  const ext = src.split('.').pop().toLowerCase();
  return VIDEO_EXTS.has(ext);
}

// Bare URL / domain matcher. Two alternatives: a full http(s) URL, or a bare
// domain whose final label is a whitelisted TLD (so "README.md" / "Three.js"
// don't get linked). The leading (^|[^@/\w]) skips emails (@) and pieces of an
// already-matched URL (/), and avoids latching onto a word. It is captured and
// put back because the tidier lookbehind is a syntax error in Safari < 16.4,
// where it stopped the whole site from loading.
const BARE_TLDS = 'com|org|net|io|art|gg|dev|co|edu|gov|app|games';
const URL_RE = new RegExp(
  String.raw`(^|[^@/\w])((?:https?:\/\/)[^\s<]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:${BARE_TLDS})(?:\/[^\s<]*)?)`,
  'gi',
);

// Linkify bare URLs in the gaps between existing <a>…</a> tags. Splitting on
// the anchor tag (captured group → kept in the array at odd indices) means we
// never touch URLs that the explicit [label](url) syntax already linked.
function autolinkBareUrls(html) {
  return html
    .split(/(<a\b[^>]*>.*?<\/a>)/gis)
    .map((seg, i) => {
      if (i % 2 === 1) return seg; // an <a>…</a> segment — leave untouched
      return seg.replace(URL_RE, (_, before, url) => {
        const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
        return `${before}<a href="${href}" target="_blank" rel="noopener noreferrer">${url}</a>`;
      });
    })
    .join('');
}

export function applyInline(text) {
  const tmp = document.createElement('span');
  tmp.textContent = text;
  let html = tmp.innerHTML;
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );
  html = autolinkBareUrls(html);
  return html;
}

/**
 * `ctaArt` (optional): () => Element|null, the art shown inside a
 * [[LABEL]](url) call-to-action (e.g. the item's title sprite). Called once
 * per CTA; null or absent → a text-only button.
 */
export function parseMarkdown(mdString, { createMediaElement, iconMap, ctaArt }) {
  const fragment = document.createDocumentFragment();
  const lines = mdString.split('\n');

  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

  let paraLines = [];
  let i = 0;

  // Where new blocks land. Normally `fragment` (a flex column). When a
  // left/right image opens a float group, this points at that group's <div>
  // (a block-flow BFC) so following content (paragraphs, headings, lists)
  // wraps the float. A `---` divider, another image, or a link row clears the
  // float via closeFloatGroup() and resets it back to `fragment`.
  let container = fragment;

  function closeFloatGroup() {
    container = fragment;
  }

  function flushParagraph() {
    if (!paraLines.length) return;
    const p = document.createElement('p');
    p.className = 'article-text article-reveal';
    p.innerHTML = applyInline(paraLines.join(' '));
    container.appendChild(p);
    paraLines = [];
  }

  while (i < lines.length) {
    const line = lines[i].trim();

    if (!line) {
      flushParagraph();
      i++;
      continue;
    }

    let match = line.match(HEADING_RE);
    if (match) {
      flushParagraph();
      const isSub = match[1] === '###';
      const heading = document.createElement(isSub ? 'h4' : 'h3');
      heading.className = `${isSub ? 'article-subheading' : 'article-heading'} article-reveal`;
      heading.innerHTML = applyInline(match[2]);
      container.appendChild(heading);
      i++;
      continue;
    }

    if (GALLERY_OPEN_RE.test(line)) {
      flushParagraph();
      closeFloatGroup();
      const items = [];
      i++;
      while (i < lines.length && !GALLERY_CLOSE_RE.test(lines[i].trim())) {
        const images = [...lines[i].matchAll(GALLERY_IMAGE_RE)].map((m) => [m[1], m[2]]);
        if (images.length) items.push(images);
        i++;
      }
      i++; // past the closing :::
      if (items.length) {
        const gallery = buildGallery(items, createMediaElement);
        container.appendChild(gallery);
        const capMatch = i < lines.length && lines[i].trim().match(CAPTION_RE);
        if (capMatch) {
          const cap = document.createElement('p');
          cap.className = 'article-row-caption';
          cap.textContent = `> ${capMatch[1]}`;
          container.appendChild(cap);
          i++;
        }
      }
      continue;
    }

    if (DIVIDER_RE.test(line)) {
      flushParagraph();
      closeFloatGroup();
      const hr = document.createElement('hr');
      hr.className = 'article-divider';
      container.appendChild(hr);
      i++;
      continue;
    }

    match = line.match(IMAGE_RE);
    if (match) {
      flushParagraph();
      // A new image always ends any prior float group: a center image must not
      // land inside one, and a left/right image starts a fresh group below.
      closeFloatGroup();
      const [, alt, src, align = 'center'] = match;

      // Side-by-side row: 2+ CONSECUTIVE center image lines (no blank line and
      // no caption between them) lay out next to each other. Floated (left/right)
      // images are never grouped — they keep their text-wrap behaviour.
      if (align === 'center') {
        const run = [match];
        let j = i + 1;
        while (j < lines.length) {
          const t = lines[j].trim();
          if (t === '') break; // a blank line ends the run
          const m = t.match(IMAGE_RE);
          if (!m || (m[3] && m[3] !== 'center')) break;
          run.push(m);
          j++;
        }
        if (run.length >= 2) {
          const row = document.createElement('div');
          row.className = 'article-figure-row article-reveal';
          for (const rm of run) {
            const fig = document.createElement('figure');
            fig.className = 'article-figure';
            const cls = isVideoPath(rm[2]) ? 'article-block-video' : 'article-block-image';
            const m = createMediaElement(rm[2], { alt: rm[1], className: cls });
            if (m) fig.appendChild(m);
            row.appendChild(fig);
          }
          container.appendChild(row);
          i = j;
          // An optional caption line applies to the whole row.
          const capMatch = i < lines.length && lines[i].trim().match(CAPTION_RE);
          if (capMatch) {
            const cap = document.createElement('p');
            cap.className = 'article-row-caption';
            cap.textContent = `> ${capMatch[1]}`;
            container.appendChild(cap);
            i++;
          }
          continue;
        }
      }

      const figure = document.createElement('figure');
      figure.className = 'article-figure article-reveal';
      if (align === 'left' || align === 'right') {
        figure.classList.add(`article-figure--${align}`);
      }

      const className = isVideoPath(src) ? 'article-block-video' : 'article-block-image';
      const media = createMediaElement(src, { alt, className });
      if (media) figure.appendChild(media);

      if (i + 1 < lines.length) {
        const capMatch = lines[i + 1].trim().match(CAPTION_RE);
        if (capMatch) {
          const cap = document.createElement('figcaption');
          cap.textContent = `> ${capMatch[1]}`;
          figure.appendChild(cap);
          i++;
        }
      }

      if (align === 'left' || align === 'right') {
        // Wrap the float + following text in a BFC div so paragraphs wrap the
        // image. Append the group now (order preserved), then redirect.
        const group = document.createElement('div');
        group.className = 'article-float-group';
        group.appendChild(figure);
        fragment.appendChild(group);
        container = group;
      } else {
        container.appendChild(figure);
      }
      i++;
      continue;
    }

    match = line.match(CTA_RE);
    if (match) {
      flushParagraph();
      closeFloatGroup();
      // Consecutive CTA lines share one centred, wrapping row.
      const run = [];
      while (i < lines.length) {
        const m = lines[i].trim().match(CTA_RE);
        if (!m) break;
        run.push([m[1], m[2]]);
        i++;
      }
      container.appendChild(buildCtaRow(run, { iconMap, ctaArt }));
      continue;
    }

    match = line.match(LINK_LINE_RE);
    if (match) {
      flushParagraph();
      closeFloatGroup();
      const div = document.createElement('div');
      div.className = 'article-links article-reveal';

      while (i < lines.length) {
        const linkMatch = lines[i].trim().match(LINK_LINE_RE);
        if (!linkMatch) break;

        const [, labelPart, url] = linkMatch;
        const pipeIdx = labelPart.indexOf('|');
        const label = pipeIdx >= 0 ? labelPart.slice(0, pipeIdx) : labelPart;
        const iconKey = pipeIdx >= 0 ? labelPart.slice(pipeIdx + 1) : 'website';

        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'article-link';
        const icon = iconMap[iconKey] ?? iconMap.website;
        // Face carries the CRT filter; scanlines stay on the link (see .article-cta).
        a.innerHTML = `<span class="article-link-face crt">${icon}<span>${label}</span></span>`;
        div.appendChild(a);
        i++;
      }

      container.appendChild(div);
      continue;
    }

    if (line.startsWith('- ')) {
      flushParagraph();
      const ul = document.createElement('ul');
      ul.className = 'article-list article-reveal';
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        const li = document.createElement('li');
        li.innerHTML = applyInline(lines[i].trim().slice(2));
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }

    paraLines.push(line);
    i++;
  }

  flushParagraph();
  closeFloatGroup();
  return fragment;
}
