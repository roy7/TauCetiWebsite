/* The GL renderer's keyboard stops (DESIGN-V2-G2C.md 5): a hidden layer of one element per focusable object of the
   settled scene, in the SVG's Tab order (the sun when the data has a disk, the roadmaps, the layers, the papers, each in
   the scene's order), each with the role, name and description of its SVG mark, placed over its object. The canvas owns
   the layer (aria-owns), so that the stops sit inside the map's group as the SVG's marks do.

   Two parts: order and plan are pure (Node-tested, gl-stops.test.mjs); create makes the layer and refreshes it, reusing
   elements by id and never moving the focused one, so that focus survives a refresh. */
(function () {
  'use strict';
  let serial = 0;

  // The stops of a frame, in Tab order. input: { disk (G4): the disk's items drawn, [{ id, label, box }], sun: { id, label, title, expanded } or null, ids: { roadmaps, stars,
  // artefacts } (scene ids), lists: the pass's lists (indices), textsOf(id) → { label, title }, boxOf(id) → { x, y, r }
  // or null, links (G3): the active object's links in drawn order, [{ id, label, box: { x, y, w, h } }] (the SVG's link
  // hit paths come after the roadmaps' groups and before the layers': DESIGN-V2-G3.md 7), test: { reversed,
  // linksFirst } (checks only) }. → [{ id, kind, label, title, expanded, box }]
  function order(input) {
    const out = [], test = input.test || {};
    // G4: the disk's items drawn, in its list's order, before the sun (the disk's layer precedes the sun's).
    (input.disk || []).forEach(d => out.push({ id: d.id, kind: 'mathlib', label: d.label, title: null, expanded: null, box: d.box }));
    if (input.sun) out.push({ id: input.sun.id, kind: 'core', label: input.sun.label, title: input.sun.title, expanded: input.sun.expanded, box: input.boxOf(input.sun.id) });
    const links = () => (input.links || []).forEach(l => out.push({ id: l.id, kind: 'link', label: l.label, title: null, expanded: null, box: l.box }));
    if (test.linksFirst) links();
    [['roadmaps', 'constellation'], ['stars', 'star'], ['artefacts', 'artefact']].forEach(([list, kind]) => {
      if (list === 'stars' && !test.linksFirst) links();
      const ids = input.ids[list];
      (input.lists[list] || []).forEach(i => { const id = ids[i], texts = input.textsOf(id); out.push({ id, kind, label: texts.label, title: texts.title, expanded: null, box: input.boxOf(id) }); });
    });
    if (test.reversed) out.reverse();
    return out;
  }

  // How to bring the layer's children (old ids, in DOM order, those absent from the new order already removed) into the
  // new order without moving the focused one: the longest run of old elements already in order (through the focused one)
  // stays, every other one is inserted before its successor, from the end. → [[id, beforeId or null], ...] in the order
  // to apply.
  function plan(oldIds, newIds, focusedId) {
    const at = new Map(oldIds.map((id, i) => [id, i])), pos = newIds.map(id => at.has(id) ? at.get(id) : -1);
    const f = focusedId != null && at.has(focusedId) ? newIds.indexOf(focusedId) : -1;
    const keep = new Set();
    // The longest increasing run of old positions among the indices given (those with old elements), as new indices.
    const lis = indices => {
      const tails = [], prev = new Array(indices.length).fill(-1), tailAt = [];
      indices.forEach((ni, j) => {
        const v = pos[ni];
        let lo = 0, hi = tails.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < v) lo = mid + 1; else hi = mid; }
        tails[lo] = v; tailAt[lo] = j; prev[j] = lo ? tailAt[lo - 1] : -1;
      });
      for (let j = tails.length ? tailAt[tails.length - 1] : -1; j >= 0; j = prev[j]) keep.add(indices[j]);
    };
    const all = newIds.map((id, i) => i).filter(i => pos[i] >= 0);
    if (f >= 0) {
      lis(all.filter(i => i < f && pos[i] < pos[f])); keep.add(f); lis(all.filter(i => i > f && pos[i] > pos[f]));
    } else lis(all);
    const ops = [];
    for (let i = newIds.length - 1; i >= 0; i--) if (!keep.has(i)) ops.push([newIds[i], i + 1 < newIds.length ? newIds[i + 1] : null]);
    return ops;
  }

  // A box written again only when an edge moved 1 px or more (5.2).
  const moved = (a, b) => !a || !b || Math.abs(a[0] - b[0]) >= 1 || Math.abs(a[1] - b[1]) >= 1 || Math.abs(a[0] + a[2] - b[0] - b[2]) >= 1 || Math.abs(a[1] + a[3] - b[1] - b[3]) >= 1;
  // A stop's box: a disc { x, y, r }, or a rectangle { x, y, w, h } (a link's, G3), at least a pixel; off the box with none.
  const boxOf = s => !s ? [-2, -2, 1, 1] : s.w !== undefined ? [s.x, s.y, Math.max(1, s.w), Math.max(1, s.h)] : [s.x - s.r, s.y - s.r, Math.max(1, 2 * s.r), Math.max(1, 2 * s.r)];

  // The layer in container, its handlers: focus(id, element), blur(id, element), key(id, event).
  function create(container, handlers) {
    const layer = document.createElement('div');
    layer.className = 'tau-gl-stops'; layer.id = 'tau-gl-stops-' + (++serial);
    Object.assign(layer.style, { position: 'absolute', inset: '0', pointerEvents: 'none', opacity: '0', overflow: 'clip', contain: 'strict' });
    container.appendChild(layer);
    // The stops' focus, blur and keys, listened for once on the layer (focusin, focusout and keydown bubble from a stop to
    // it): a refresh that makes thousands of stops (the open disk's items, G4) adds no listeners.
    const stopOf = event => { const el = event.target; return el && el.__stop && el.parentNode === layer ? el : null; };
    layer.addEventListener('focusin', event => { const el = stopOf(event); if (el) handlers.focus(el.__stop.id, el); });
    layer.addEventListener('focusout', event => { const el = stopOf(event); if (el) handlers.blur(el.__stop.id, el); });
    layer.addEventListener('keydown', event => { const el = stopOf(event); if (el) handlers.key(el.__stop.id, event); });
    const elements = new Map();
    // A stop: a copy of one made once (its class, tab index, role and style), then its node id and kind; a copy is much
    // cheaper than making the element and writing its style each time (thousands at once on the open disk; perf pass).
    let model = null;
    const make = entry => {
      if (!model) {
        model = document.createElement('div');
        model.className = 'tau-gl-stop'; model.tabIndex = 0; model.setAttribute('role', 'button');
        Object.assign(model.style, { position: 'absolute', outline: 'none', contain: 'strict', margin: '0', padding: '0' });
      }
      const el = model.cloneNode(false);
      el.setAttribute('data-node-id', entry.id); el.setAttribute('data-kind', entry.kind);
      el.__stop = { id: entry.id, kind: entry.kind };
      return el;
    };
    const attr = (el, name, value) => { if (value == null) { if (el.hasAttribute(name)) { el.removeAttribute(name); return true; } } else if (el.getAttribute(name) !== value) { el.setAttribute(name, value); return true; } return false; };
    const place = (el, box) => {
      if (!moved(el.__box, box)) return;
      el.__box = box;
      el.style.left = box[0] + 'px'; el.style.top = box[1] + 'px'; el.style.width = box[2] + 'px'; el.style.height = box[3] + 'px';
    };
    return {
      layer, elements,
      // The stops made to be entries (order): reused by id, made or removed, written where changed, ordered (plan).
      // rebuild (checks only): every element removed and made again.
      // unplaced: the boxes are left for the caller to place later (place), as the flush of thousands of stops does (G4).
      // A whole refresh of many stops with no stop focused runs on the layer taken out of the page and put back after
      // (perf pass: each element made, removed or moved in a layer in the page costs the page's bookkeeping; out of it,
      // the layer is one change). With a stop focused, in place, so that its focus stays.
      refresh(entries, rebuild, unplaced) {
        const parent = layer.parentNode, next = layer.nextSibling, focused = document.activeElement;
        const away = !!parent && window.TauGLStopsDetach !== false && entries.length + elements.size > 400 && !(focused && focused.__stop && elements.get(focused.__stop.id) === focused);
        if (away) layer.remove();
        try { const steps = this.steps(entries, rebuild, unplaced); let step; while (!(step = steps.next()).done); return step.value; } finally { if (away) parent.insertBefore(layer, next); }
      },
      // The same refresh in steps (a generator): each element made, written, removed or moved is a step, so that a caller
      // may spread the work over idle time and drop it for a newer one. The layer between steps is part old, part new;
      // a later refresh, whole or in steps, brings it to its entries from whatever state it is in. The focused element
      // is read again before the order is planned, so that focus survives a refresh spread over time.
      *steps(entries, rebuild, unplaced) {
        const want = new Set(entries.map(e => e.id));
        if (rebuild) { elements.forEach(el => el.remove()); elements.clear(); }
        // Each step yields whether it changed the layer's elements (made, removed, moved in the order, a name or state
        // written), which the accessibility tree must follow, or only placed one.
        for (const [id, el] of [...elements]) if (!want.has(id)) { el.remove(); elements.delete(id); yield true; }
        for (const entry of entries) {
          let el = elements.get(entry.id), changed = !el;
          if (!el) { el = make(entry); elements.set(entry.id, el); }
          changed = attr(el, 'aria-label', entry.label) | attr(el, 'title', entry.title) | attr(el, 'aria-expanded', entry.expanded) | changed;
          if (!unplaced) place(el, boxOf(entry.box));
          yield !!changed;
        }
        const focused = document.activeElement, focusedId = focused && focused.__stop && elements.get(focused.__stop.id) === focused ? focused.__stop.id : null;
        const old = [];
        for (let el = layer.firstElementChild; el; el = el.nextElementSibling) if (el.__stop) old.push(el.__stop.id);
        const ops = plan(old, entries.map(e => e.id), focusedId);
        for (const [id, before] of ops) {
          const el = elements.get(id), next = before == null ? null : elements.get(before);
          // The layer may have changed between steps (a newer refresh run whole): an element gone is passed over.
          if (el && (next === null || (next && next.parentNode === layer))) layer.insertBefore(el, next);
          yield true;
        }
        return ops.length;
      },
      // A stop's box during a camera move (the focused one: 5.2).
      place(id, screen) { const el = elements.get(id); if (el) place(el, boxOf(screen)); },
      label(id, label) { const el = elements.get(id); if (el) attr(el, 'aria-label', label); },
      list() { const out = []; for (let el = layer.firstElementChild; el; el = el.nextElementSibling) if (el.__stop) out.push({ id: el.__stop.id, kind: el.__stop.kind, label: el.getAttribute('aria-label') }); return out; },
      destroy() { layer.remove(); elements.clear(); }
    };
  }

  window.TauGLStops = { order, plan, create, boxOf };
})();
