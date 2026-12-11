/* The GL renderer's tooltip (DESIGN-V2-G2C.md 6): what a native tooltip shows over an SVG mark from its <title>, drawn
   by the page, as the canvas has no titles. One div.tau-gl-tooltip on the body (the box clips), fixed, taking no pointer,
   hidden from assistive technology (the text is already the stop's description). It shows TOOLTIP_DELAY ms after the
   mouse came to rest over a titled object (the timer restarts on every move over it), at the mouse and 20 px below,
   kept inside the viewport, and stays put while the mouse moves within that object. A change of object, the mouse
   leaving, a wheel, a key, the window's blur hide it; a press hides it until the next move. Never on a coarse pointer.
   The look, the delay and the place are the page's (declared, D5). */
(function () {
  'use strict';
  const TOOLTIP_DELAY = 500;
  const STYLE = '.tau-gl-tooltip { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; display: none; white-space: pre-line; max-width: 320px; box-sizing: border-box;'
    + ' font: 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1b1f23; background: #f7f7f2; border: 1px solid #8f959b; padding: 4px; border-radius: 0; animation: none; transition: none; }'
    + ' @media print { .tau-gl-tooltip { display: none !important; } }';

  // options: { delay } (checks only: another delay).
  function create(options) {
    const delay = options && options.delay != null ? options.delay : TOOLTIP_DELAY;
    let el = null, style = null, timer = 0, owner = '', text = null, at = null, shown = false, held = false;
    const element = () => {
      if (el) return el;
      style = document.createElement('style'); style.textContent = STYLE; document.head.appendChild(style);
      el = document.createElement('div'); el.className = 'tau-gl-tooltip'; el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(el);
      return el;
    };
    const show = () => {
      timer = 0;
      if (!text || !at) return;
      const e = element();
      e.textContent = text; e.style.display = 'block';
      const w = e.offsetWidth, h = e.offsetHeight, vw = document.documentElement.clientWidth || window.innerWidth, vh = document.documentElement.clientHeight || window.innerHeight;
      let x = at[0], y = at[1] + 20;
      if (x + w > vw) x = Math.max(0, vw - w);
      if (y + h > vh) y = Math.max(0, at[1] - h - 4);
      e.style.left = x + 'px'; e.style.top = y + 'px';
      shown = true;
    };
    const start = () => { clearTimeout(timer); timer = text && at && !held ? setTimeout(show, delay) : 0; };
    const hide = () => { clearTimeout(timer); timer = 0; if (shown && el) el.style.display = 'none'; shown = false; };
    return {
      // What is under the mouse after a move (moved: true, at client x, y) or a drawn frame (moved: false): its key (''
      // for nothing) and its tooltip text (null: none); coarse: never shown.
      update(key, title, moved, x, y, coarse) {
        if (coarse) { hide(); owner = key; text = null; return; }
        if (moved) { held = false; at = [x, y]; }
        if (key !== owner) { hide(); owner = key; text = title; start(); return; }
        text = title;
        if (!title) { hide(); return; }
        if (moved && !shown) start();
      },
      // A press: hidden until the next move.
      press() { hide(); held = true; },
      // The mouse left, a wheel, a key, the window's blur.
      hide() { hide(); },
      out() { hide(); owner = ''; text = null; },
      state() { return { shown, owner, text: shown ? text : null, pending: !!timer, box: shown && el ? [el.style.left, el.style.top] : null }; },
      destroy() { hide(); if (el) el.remove(); if (style) style.remove(); el = style = null; }
    };
  }

  window.TauGLTooltip = { create, TOOLTIP_DELAY };
})();
