/* The GL renderer's hover, click and press rules: what the DOM's events do to the SVG renderer's
   handlers (graph.js: bindInteractions, renderLabels' name handlers, drawCore's sun, the background and the box's
   listeners), as a pure machine over picks. No DOM: graph-gl.js feeds it the events and applies what it returns, and
   the Node fixtures replay recorded SVG paths through it (atlas/tests/gl-hover.test.mjs).

   The machine holds the DOM's notion of what is under the mouse (under), the mouse's last place (lastMouse), and the
   press's picks (down, up). A pick is { id, kind, tier, index } (pick.js); a link's also has source and target. */
(function () {
  'use strict';
  // The tiers whose element is a .tau-node group with data-node-id (graph.js, bindInteractions): their owner is their id.
  const NODE = new Set(['roadmap', 'star', 'artefact', 'planet', 'disk']);
  // The tiers that have a keyboard stop (stops.js): a press there focuses it.
  const STOP = new Set(['roadmap', 'star', 'artefact', 'core', 'planet', 'disk', 'link']);
  // A different child of the same group is the same key: no boundary event between them.
  const key = p => p ? p.tier + '|' + p.id : '';
  // A layer's or a roadmap's dot and its area are two elements (pick.js, dot): crossing from one to the other leaves and
  // enters, though both are the same object to a click.
  const element = p => p && p.dot ? key(p) + '|dot' : key(p);
  // The [data-node-id] owner of a pick (keepsHover): node tiers, the sun's group, a card's end; names have none.
  const owner = p => p && (NODE.has(p.tier) || p.tier === 'core' || (p.tier === 'card' && p.id)) ? p.id : null;

  // test (checks only, each a mutation that the Node controls must catch): noResting (pointerResting always false),
  // keepOnNames (keepsHover applied to a name's leave), namesIgnoreCoarse (a name's leave without the !coarse test),
  // noPeekClose (the sun's leave never closes a peek), removalLeaves (a mark removed by cull or scale gets a leave);
  // Links, card, live stars: linkLeaveNoKeep (a link's leave without keepsHover), liveSuppressed (an open pull request's click suppressed
  // after a pinch), cardAsOut (a move over the card taken as leaving the chart), noBoxCancel (a click on the box keeps
  // the canvas's press); dragRepick (a pan drag's moves picked against the last drawn frame, as before).
  function create(test) { return { under: null, lastMouse: null, down: undefined, up: undefined, test: test || {} }; }

  // g: the graph's state as the handlers read it: { hoveredId, hoveredLinkId, diskState, isCoarse, pointerAtTravel,
  // dragging, stale (the drawn frame's camera is not the camera now), focusHover (the hover is a keyboard stop's focus) }. A working copy is changed by the rules and returned:
  // { hoveredId, hoveredLinkId, disk: the state setDisk is asked for, or null, focusHover, changed }.
  function begin(g) { return { hoveredId: g.hoveredId, hoveredLinkId: g.hoveredLinkId === undefined ? null : g.hoveredLinkId, diskState: g.diskState, disk: null, focusHover: !!g.focusHover, changed: false }; }
  function finish(g, w) { w.changed = w.hoveredId !== g.hoveredId || w.hoveredLinkId !== (g.hoveredLinkId === undefined ? null : g.hoveredLinkId) || w.disk !== null || w.focusHover !== !!g.focusHover; return w; }
  // The mouse sets the hover: it is then no keyboard stop's focus, even on the object the focus had hovered.
  const hover = (w, id) => { w.hoveredId = id; w.focusHover = false; };
  const setDisk = (w, state) => { w.diskState = state; w.disk = state; };

  // graph.js, pointerResting: the mouse within 1.5 px of where it rested when the camera last travelled.
  function resting(m, g, x, y) {
    if (m.test.noResting) return false;
    const at = g.pointerAtTravel;
    return !!(at && x != null && Math.abs(x - at[0]) < 1.5 && Math.abs(y - at[1]) < 1.5);
  }
  // graph.js, keepsHover: the element left for is a link of the hovered object, or lies in its own group.
  function keepsHover(w, to) {
    const id = w.hoveredId;
    if (!id || !to) return false;
    if (to.tier === 'link') return to.source === id || to.target === id;
    return owner(to) === id;
  }

  // The mouseleave of from's element, the mouse going to `to` (its relatedTarget; null: outside the chart).
  function leave(m, g, w, from, to) {
    const coarse = g.isCoarse;
    if (NODE.has(from.tier)) { if (!coarse && !keepsHover(w, to)) hover(w, null); }
    else if (from.tier === 'name') { if ((!coarse || m.test.namesIgnoreCoarse) && !(m.test.keepOnNames && keepsHover(w, to))) hover(w, null); }
    else if (from.tier === 'core') { if (w.diskState === 'peek' && !m.test.noPeekClose) setDisk(w, 'closed'); }
    else if (from.tier === 'link') { if (!coarse) { w.hoveredLinkId = null; if (m.test.linkLeaveNoKeep || !keepsHover(w, to)) hover(w, null); } }
  }
  // The mouseenter of to's element at (x, y).
  function enter(m, g, w, to, x, y) {
    if (NODE.has(to.tier) || to.tier === 'name') { if (!g.isCoarse && !resting(m, g, x, y)) hover(w, to.id); }
    else if (to.tier === 'core') { if (!g.isCoarse && w.diskState === 'closed') setDisk(w, 'peek'); }
  }
  // The boundary events from what is under the mouse to `to`: leave, then enter.
  function transition(m, g, w, to, x, y) {
    const from = m.under;
    if (element(from) === element(to)) { if (to) m.under = to; return; }
    if (from) leave(m, g, w, from, to);
    if (to) enter(m, g, w, to, x, y);
    m.under = to;
  }
  // A mark no longer in the frame (dropped by scale or cull; present: pick.js's) was removed from the DOM: no leave, so
  // the next transition starts from nothing. test.removalLeaves: a leave instead.
  function removal(m, g, w, present, to) {
    if (!m.under || !present || present(m.under)) return;
    if (m.test.removalLeaves) leave(m, g, w, m.under, to);
    m.under = null;
  }

  // A mousemove over the canvas at client (x, y), where pick is what it reaches; present(pick) tells whether a pick is in
  // the present frame. A link's own mousemove rule runs on every move over it, not during a drag.
  function move(m, g, pick, x, y, present) {
    m.lastMouse = [x, y];
    if (m.test.cardAsOut && pick && pick.tier === 'card') pick = null;
    const w = begin(g);
    removal(m, g, w, present, pick);
    // During a pan drag the map moves with the pointer, so on the SVG page the element under it stays the same and no
    // boundary event comes; here the move is picked against the last drawn frame, which lags the camera when no frame
    // came since the last move (g.stale): then no transition (the next frame's re-pick, frame(), reads the moved map at
    // the mouse's place). A frame in step with the camera is what the SVG page's DOM shows at the move: picked as usual
    // (so a press that does not pan, as on a name, moves on as before).
    if (!(g.dragging && g.stale) || m.test.dragRepick) transition(m, g, w, pick, x, y);
    if (pick && pick.tier === 'link' && !g.dragging && !g.isCoarse && !resting(m, g, x, y)) w.hoveredLinkId = pick.id;
    return finish(g, w);
  }
  // The mouse left the chart (the box, or onto something over it): what was under it is left. outside: it left the
  // box (no frame re-picks at its last place until it moves again).
  function out(m, g, outside) {
    const w = begin(g);
    transition(m, g, w, null, null, null);
    if (outside) m.lastMouse = null;
    return finish(g, w);
  }
  // A drawn frame changed what lies under the resting mouse: Chrome's hover update, at the mouse's last place.
  function frame(m, g, pick, present) {
    if (!m.lastMouse) return null;
    const w = begin(g);
    removal(m, g, w, present, pick);
    transition(m, g, w, pick, m.lastMouse[0], m.lastMouse[1]);
    return finish(g, w);
  }
  // The marks of these tiers were made afresh (setUniverse: all; setProgress: roadmap, star, artefact): the element
  // under the mouse is gone without a leave, and its successor is entered at the next frame.
  function reset(m, tiers) { if (m.under && (!tiers || tiers.includes(m.under.tier))) m.under = null; }

  // ----- clicks -----
  function press(m, pick) { m.down = pick; m.up = undefined; }
  function release(m, pick, onCanvas) { m.up = onCanvas ? pick : undefined; }
  function cancel(m) { m.down = undefined; m.up = undefined; }
  // A click on the canvas at pick, suppressed (within 700 ms of a pinch): the action, from the press's picks as the DOM
  // takes the click's target (the common ancestor of the press's and release's elements). A click with no press
  // of its own (a script's) uses its own pick for both. The press's picks are used up.
  function click(m, pick, suppressed) {
    let down = m.down, up = m.up;
    m.down = m.up = undefined;
    if (down === undefined) down = up = pick;
    else if (up === undefined) up = pick;
    return clickAction(down, up, suppressed, m.test);
  }
  // A click whose target is the box itself (a press and a release not both on the canvas or both on the card,
  // their common ancestor the box): with a press or release of the pointer it clears the selection, as the SVG's map
  // does; a script's click (neither) does nothing. Either way the canvas's kept press is let go, so that it does not
  // reach a later script click.
  function boxClick(m, pointed) {
    if (!m.test.noBoxCancel) cancel(m);
    return pointed ? { clear: true } : null;
  }
  // { select: id } (onSelect of the node), { zoomTo: id } (a field's name), { toggleDisk: true } (the sun), { clear: true }
  // (the map's background or the box: select(null, true)), { toggleLink: id } (a link), { open: url } (an open pull
  // request's star: not suppressed by a pinch, graph.js 537), or null (a layer or the viewport: nothing). The card's
  // clicks are its own (its DOM's handlers): none reaches the canvas.
  function clickAction(down, up, suppressed, test) {
    if (down && up && key(down) === key(up)) {
      if (suppressed && (down.tier !== 'live' || (test && test.liveSuppressed))) return null;
      if (NODE.has(down.tier)) return { select: down.id };
      if (down.tier === 'name') return down.kind === 'field' ? { zoomTo: down.id } : { select: down.id };
      if (down.tier === 'core') return { toggleDisk: true };
      if (down.tier === 'link') return { toggleLink: down.id };
      if (down.tier === 'live') return { open: down.url };
      return null;
    }
    if (!down || !up) return { clear: true };
    return null;
  }
  // A press on pick moves focus there if it has a keyboard stop (its id), else to the body (null).
  function pressFocus(pick) { return pick && STOP.has(pick.tier) ? pick.id : null; }
  // The cursor over pick: every tier that takes the pointer shows the pointer cursor.
  function cursorOf(pick) { return pick ? 'pointer' : ''; }

  // ----- drag, no hover (graph-gl.js, dragNoHover) -----
  // Whether a held press has become a drag: the camera moved since the press, or the pointer went past d3-zoom's click
  // distance (camera.js, clickDistance 6) from the press's place.
  function pressDragged(press, x, y, cameraMoved, distance = 6) {
    return !!cameraMoved || (!!press && (x - press[0]) * (x - press[0]) + (y - press[1]) * (y - press[1]) > distance * distance);
  }

  // Whether a move shows the held press over though no release came (one lost: a context menu, a dialog opened on the
  // press, a release outside the window): the move's buttons known (a number) and the main button not among them.
  function heldLost(buttons) { return typeof buttons === 'number' && !(buttons & 1); }

  // ----- the selection's rules (graph-gl.js, stickyFocus) -----
  // graph.js, linkOwnerId. s (the graph itself): { stickyFocus, focusHover, isCoarse, hoveredId, selectedId,
  // selectedLinkId, linkPin }. The object whose links are drawn: a stop's while it has the focus (focusHover), so that Tab
  // reaches them; else that of the list a selected link was chosen from (linkPin); else the selected object; else the
  // hovered one. So the mouse passing over other objects never swaps a selected object's links. With the option off, the
  // active object.
  function linkOwner(s) {
    if (!s.stickyFocus || s.focusHover) return s.isCoarse ? (s.selectedId || s.hoveredId) : (s.hoveredId || s.selectedId);
    if (s.selectedLinkId && s.linkPin != null) return s.linkPin;
    return s.selectedId || s.hoveredId;
  }
  // graph.js, choose: an object chosen on the map: 'pick' (selected where the camera is, the page's onPick) if it is not
  // the selected one, else 'select' (opened: onSelect). With the option off, or a page without onPick, always 'select'.
  function chooseAction(sticky, id, selectedId, canPick) { return sticky && canPick && id !== selectedId ? 'pick' : 'select'; }

  window.TauGLHover = { pressDragged, heldLost, chooseAction, linkOwner, create, move, out, frame, reset, press, release, cancel, click, boxClick, clickAction, pressFocus, cursorOf, key, element, owner, keepsHover, NODE, STOP };
})();
