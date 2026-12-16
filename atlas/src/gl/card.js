/* The selected link's card in the GL renderer (DESIGN-V2-G3.md 4): the SVG renderer's card (graph.js, renderLinkCard),
   ported (D13), as the same DOM: an SVG over the canvas in the box's view units, its g.tau-link-card with the same
   children, classes and data attributes, and the same CSS (copied, scoped to svg.tau-gl-card). Its text is real SVG
   text, so its widths, pixels, hover look and the checks' locators are the SVG renderer's. Its children are made again
   only when its content changes (update); its place is written when it moves (place). */
(function () {
  'use strict';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let serial = 0;
  // graph.js 210 (the .tau-above text font stack, its stroke not drawn on the card: 249) and 248-253.
  const CSS = `
svg.tau-gl-card text { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif; pointer-events: none; paint-order: stroke fill; stroke: #0b1016; stroke-linejoin: round; }
svg.tau-gl-card .tau-link-card-box { fill: #0f151c; stroke: #3a4652; }
svg.tau-gl-card .tau-link-card text { fill: #dbe1e7; stroke: none; }
svg.tau-gl-card .tau-link-card .tau-link-card-caption { fill: #dfc186; letter-spacing: .4px; text-transform: uppercase; }
svg.tau-gl-card .tau-link-card [data-end] { cursor: pointer; }
svg.tau-gl-card .tau-link-card [data-end] rect { fill: transparent; pointer-events: all; }
svg.tau-gl-card .tau-link-card [data-end]:hover text { fill: #f0e4c8; text-decoration: underline; }
`;

  // container: the box; select(id): an end clicked (graph.js 2314: the link let go, onSelect of the end's node).
  function create(container, select) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'tau-gl-card'); svg.id = 'tau-gl-card-' + (++serial); svg.setAttribute('role', 'none');
    Object.assign(svg.style, { position: 'absolute', left: '0px', top: '0px', width: '100%', height: '100%', pointerEvents: 'none' });
    const style = document.createElementNS(SVG_NS, 'style');
    style.textContent = CSS;
    svg.appendChild(style);
    container.appendChild(svg);
    let g = null, key = null, size = null, placed = null, content = null, rect = null;
    const el = (parent, tag, attrs) => { const e = document.createElementNS(SVG_NS, tag); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); parent.appendChild(e); return e; };
    return {
      svg,
      // The view (graph.js's chart size, its viewBox: under 160 px the default preserveAspectRatio fits it in the box).
      view(width, height) { svg.setAttribute('viewBox', `0 0 ${width} ${height}`); rect = null; },
      // The card for a link (content: { linkId, caption, ends: [[id, prefix, name], [id, prefix, name]], coarse }), or none
      // (null). Made again only when the content's key (with the fonts' version) changed. Returns its size { w, h }.
      update(next, fontsVersion) {
        if (!next) { if (g) { g.remove(); g = null; } key = null; size = null; placed = null; content = null; rect = null; return null; }
        const k = [next.linkId, next.coarse, next.caption, next.ends[0][0], next.ends[0][1], next.ends[0][2], next.ends[1][0], next.ends[1][1], next.ends[1][2], fontsVersion].join('\u0001');
        if (g && k === key) return size;
        key = k; content = next; rect = null;
        if (!g) { g = el(svg, 'g', { class: 'tau-link-card' }); g.style.pointerEvents = 'auto'; placed = null; }
        while (g.firstChild) g.firstChild.remove();
        const font = next.coarse ? 13 : 12, pad = 8, line = font + 7;
        const box = el(g, 'rect', { class: 'tau-link-card-box', rx: 4 });
        const caption = el(g, 'text', { class: 'tau-link-card-caption', x: pad, y: pad + 9, 'font-size': 9 });
        caption.textContent = next.caption;
        let width = next.caption.length * 6.2;
        next.ends.forEach(([id, prefix, name], index) => {
          const label = prefix + name, y = pad + 14 + (index + 1) * line - 6;
          const end = el(g, 'g', { 'data-end': index ? 'target' : 'source', 'data-node-id': id });
          end.addEventListener('click', event => { event.stopPropagation(); select(id); });
          const hit = el(end, 'rect', { x: pad - 3, y: y - font, height: line });
          const text = el(end, 'text', { x: pad, y, 'font-size': font });
          text.textContent = label;
          let measured = label.length * font * .6;
          try { measured = text.getComputedTextLength(); } catch (_) { /* detached */ }
          hit.setAttribute('width', measured + 6);
          width = Math.max(width, measured);
        });
        const w = Math.ceil(width + pad * 2), h = pad * 2 + 14 + 2 * line - 4;
        box.setAttribute('width', w); box.setAttribute('height', h);
        size = { w, h };
        return size;
      },
      // Its place in view units (graph.js 2325-2327), written only when it changed; its rect then read once and kept
      // (hover and pick read it, not the layout).
      place(x, y) {
        if (!g || (placed && placed[0] === x && placed[1] === y)) return false;
        g.setAttribute('transform', `translate(${x},${y})`); placed = [x, y]; rect = null;
        return true;
      },
      // The card's box's rect relative to the box's corner (CSS px, as the box's points), kept until the card changes,
      // moves or the view changes. Relative to the box, not the viewport: a scroll of the page or a layout shift above
      // the box moves both together, so the kept rect stays true (the card lies in the box).
      rect() {
        if (!g) return null;
        if (!rect) {
          const r = g.querySelector('.tau-link-card-box').getBoundingClientRect(), o = container.getBoundingClientRect();
          rect = { left: r.left - o.left, top: r.top - o.top, right: r.right - o.left, bottom: r.bottom - o.top };
        }
        return rect;
      },
      forget() { rect = null; },
      contains(node) { return !!g && !!node && g.contains(node); },
      // The card as debugState().card gives it, in the box's px through fit (graph.js's boxFit).
      state(fit) {
        if (!g || !content || !placed || !size) return null;
        const at = (px, py, w, h) => ({ x: fit.x + px * fit.fit, y: fit.y + py * fit.fit, w: w * fit.fit, h: h * fit.fit }), [x, y] = placed;
        const ends = Array.from(g.querySelectorAll('[data-end]')).map((end, i) => {
          const r = end.querySelector('rect');
          return { id: end.getAttribute('data-node-id'), prefix: content.ends[i][1], label: content.ends[i][2],
            box: at(x + +r.getAttribute('x'), y + +r.getAttribute('y'), +r.getAttribute('width'), +r.getAttribute('height')) };
        });
        return { linkId: content.linkId, ...at(x, y, size.w, size.h), caption: content.caption, ends };
      },
      get shown() { return !!g; },
      destroy() { svg.remove(); g = null; }
    };
  }
  // What a pointer on an element of the card acts on (graph.js, pickOf): an end's node, or the card itself.
  function pickOf(element) {
    const end = element && element.closest ? element.closest('[data-end]') : null;
    return { id: end ? end.getAttribute('data-node-id') : null, kind: 'card', tier: 'card', index: -1 };
  }

  window.TauGLCard = { create, pickOf, CSS };
})();
