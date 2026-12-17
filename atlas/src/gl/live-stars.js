/* The open pull requests' stars in the GL renderer (DESIGN-V2-G3.md 8.1): where each is placed and how it looks at a
   time, as graph.js's drawLive and starLook have it, from clocks rather than CSS. Pure: no DOM, no GL, so that the Node
   tests run it against graph.js's own functions (atlas/tests/gl-live.test.mjs).

   A star's look: its circles' opacity and scale and its group's opacity. Open ones twinkle (TWINKLE, eased in and out
   per interval, CSS's ease-in-out) at their own period and phase from when they appeared; a new one twinkles while it
   appears (its group 0 to 1 in 3 s, ease-out); a merged one flares (8 s, ease-out per keyframe interval: .9 and 1,
   then 1 and 2.3 at 12%, then 0 and 1.5) and holds its end; a closed one twinkles with no phase while its group fades
   (4 s, ease-in) to 0. With reduced motion all stand at .85 (the page's style.css stops the CSS animations too). */
(function () {
  'use strict';
  const LIVE_STAR = [[0, '#fffbe8', 1], [.14, '#ffe27a', .95], [.36, '#ffa13b', .62], [.66, '#ff5a2b', .24], [1, '#ff3a1e', 0]];
  const LIVE_HALO = 5.5, LIVE_CORE = 1.15, LIVE_CORE_FILL = '#fff3c4', LIVE_STILL = .85, LIVE_FPS = 15;
  // graph.js's, copied (D13).
  const TWINKLE = [[0, .55, .86], [.09, 1, 1.08], [.14, .64, .9], [.23, .92, 1], [.35, .46, .82], [.48, .86, 1.02], [.57, .6, .9], [.66, 1, 1.1], [.78, .5, .85], [.89, .82, .97], [1, .55, .86]];
  const easeX = t => 3 * .42 * t * (1 - t) * (1 - t) + 3 * .58 * t * t * (1 - t) + t * t * t, easeY = t => 3 * t * t * (1 - t) + t * t * t;
  const easeInOut = x => {
    let t = x;
    for (let i = 0; i < 8; i++) { const e = easeX(t) - x, d = 3 * .42 * (1 - t) * (1 - 3 * t) + 3 * .58 * t * (2 - 3 * t) + 3 * t * t; if (Math.abs(e) < 1e-7 || !d) break; t = Math.min(1, Math.max(0, t - e / d)); }
    if (Math.abs(easeX(t) - x) > 1e-6) { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { t = (lo + hi) / 2; if (easeX(t) < x) lo = t; else hi = t; } }
    return easeY(t);
  };
  // easeInOut sampled at 4096 steps, read with linear interpolation (look's twinkle, 15 times a second for every star
  // in view): within 2e-7 of the exact solve (Node-tested), far under a level of 8-bit colour; easeInOut and twinkle
  // themselves stay exact (graph.js's own).
  const EASE_STEPS = 4096, EASE = (() => { const t = new Float64Array(EASE_STEPS + 1); for (let i = 0; i <= EASE_STEPS; i++) t[i] = easeInOut(i / EASE_STEPS); return t; })();
  const easeFast = x => { const f = Math.min(1, Math.max(0, x)) * EASE_STEPS, i = Math.min(EASE_STEPS - 1, f | 0), u = f - i; return EASE[i] + (EASE[i + 1] - EASE[i]) * u; };
  const twinkleFast = (p, look) => { let i = 0; while (i < TWINKLE.length - 2 && p >= TWINKLE[i + 1][0]) i++; const a = TWINKLE[i], b = TWINKLE[i + 1], e = easeFast((p - a[0]) / (b[0] - a[0])); look.opacity = a[1] + (b[1] - a[1]) * e; look.scale = a[2] + (b[2] - a[2]) * e; };
  const twinkle = (p, look) => { let i = 0; while (i < TWINKLE.length - 2 && p >= TWINKLE[i + 1][0]) i++; const a = TWINKLE[i], b = TWINKLE[i + 1], e = easeInOut((p - a[0]) / (b[0] - a[0])); look.opacity = a[1] + (b[1] - a[1]) * e; look.scale = a[2] + (b[2] - a[2]) * e; };
  // A CSS cubic-bezier(x1, y1, x2, y2) timing function: y at progress x (Newton from t = x, bisection if it stalls).
  function bezier(x1, y1, x2, y2) {
    const X = t => 3 * x1 * t * (1 - t) * (1 - t) + 3 * x2 * t * t * (1 - t) + t * t * t, Y = t => 3 * y1 * t * (1 - t) * (1 - t) + 3 * y2 * t * t * (1 - t) + t * t * t;
    const dX = t => 3 * x1 * (1 - t) * (1 - 3 * t) + 3 * x2 * t * (2 - 3 * t) + 3 * t * t;
    return x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) { const e = X(t) - x, d = dX(t); if (Math.abs(e) < 1e-7 || !d) break; t = Math.min(1, Math.max(0, t - e / d)); }
      if (Math.abs(X(t) - x) > 1e-6) { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { t = (lo + hi) / 2; if (X(t) < x) lo = t; else hi = t; } }
      return Y(t);
    };
  }
  const easeOut = bezier(0, 0, .58, 1), easeIn = bezier(.42, 0, 1, 1);
  // The nova's keyframes (graph.js 274): [at, opacity, scale], each interval eased out.
  const NOVA = [[0, .9, 1], [.12, 1, 2.3], [1, 0, 1.5]], NOVA_MS = 8000, APPEAR_MS = 3000, FADE_MS = 4000;
  const liveState = d => d.state === 'merged' ? 'merged' : d.state === 'closed' ? 'closed' : d.fresh ? 'new' : 'open';

  // test (checks only, graph.testLive): { noPhase } open stars' phase ignored, { novaPeak } the nova's peak scale,
  // { linear } linear easing in place of ease-in-out for the twinkle, { mergedAsClosed } a merged star drawn as closed.
  function look(star, clock, now, still, out, test) {
    const t = test || {}, o = out || {};
    o.opacity = LIVE_STILL; o.scale = 1; o.group = 1; o.change = 0;
    if (still) return o;
    const state = t.mergedAsClosed && clock.state === 'merged' ? 'closed' : clock.state, age = Math.max(0, now - clock.since);
    if (state === 'merged') {
      const p = Math.min(1, age / NOVA_MS), i = p >= NOVA[1][0] ? 1 : 0, a = NOVA[i], b = NOVA[i + 1], e = easeOut((p - a[0]) / (b[0] - a[0]));
      const peak = t.novaPeak || 2.3, sa = i === 1 ? peak : a[2], sb = i === 0 ? peak : b[2];
      o.opacity = a[1] + (b[1] - a[1]) * e; o.scale = sa + (sb - sa) * e;
      o.change = age < NOVA_MS ? 2 : 0;
      return o;
    }
    // As a CSS animation of that period, delayed by the phase (an open one's: a closed one's is cleared), from when it appeared.
    // (A period not above 0, never made by place, would give NaN: the interval's start then.)
    const period = star.period * 1000, local = now - clock.born - (star.itemState === 'open' && !t.noPhase ? star.phase * 1000 : 0), p = period > 0 ? ((local % period) + period) % period / period : 0;
    if (t.linear) { let i = 0; while (i < TWINKLE.length - 2 && p >= TWINKLE[i + 1][0]) i++; const a = TWINKLE[i], b = TWINKLE[i + 1], e = (p - a[0]) / (b[0] - a[0]); o.opacity = a[1] + (b[1] - a[1]) * e; o.scale = a[2] + (b[2] - a[2]) * e; }
    else twinkleFast(p, o);
    if (state === 'new') { o.group = easeOut(Math.min(1, age / APPEAR_MS)); o.change = age < APPEAR_MS ? 2 : 1; }
    else if (state === 'closed') { o.group = 1 - easeIn(Math.min(1, age / FADE_MS)); o.change = age < FADE_MS ? 2 : 0; }
    else o.change = 1;
    return o;
  }
  // What to ask for after a frame (8.3): the next animation frame while something appears, flares or fades, a timer at
  // LIVE_FPS while they only twinkle, nothing when still, hidden, with no stars changing or under a test clock.
  function wake(change, hidden, still, testClock) {
    if (hidden || still || testClock != null || !change) return null;
    return change > 1 ? 'frame' : 'timer';
  }

  // The stars' places and texts (graph.js, drawLive 510-551): items from live.js, owners (roadmap id → landed count,
  // the clouds'), children (umbrella id → its sub-roadmaps with layers), normalize (name-styles.js, normalizeText).
  function place(items, universe, owners, children, normalize) {
    const S = window.TauGLScene, byId = universe.byId, out = [];
    (items || []).forEach(item => {
      let node = byId.get(item.roadmapId), umbrella = null;
      if (node && !(node.starIds || []).length && children.has(node.id)) { const kids = children.get(node.id); umbrella = node; node = kids[S.nameHash(String(item.number)) % kids.length]; }
      if (!node || !Number.isFinite(node.x)) return;
      const h = S.nameHash(item.key), [x, y] = S.cloudStar(node, S.cloudShape(node, (owners && owners.get(node.id)) || 0), S.seededRandom(h), true);
      const um = umbrella ? normalize(umbrella.label) : null;
      const title = `#${item.number} ${item.title}\n${item.state === 'merged' ? 'Merged just now' : item.state === 'closed' ? 'Closed' : 'Open pull request'}` +
        `${item.user ? ' by ' + item.user : ''}` + (um ? `\nLabelled for ${um} as a whole, so shown beside one of its sub-roadmaps` : '') + '\nClick to open it on GitHub';
      out.push({ key: item.key, roadmapId: node.id, x, y, period: 5 + ((h >>> 8) % 4000) / 1000, phase: -((h >>> 4) % 9000) / 1000, state: liveState(item), itemState: item.state, fresh: !!item.fresh, url: item.url, title });
    });
    return out;
  }
  // A star's size at the camera's scale (graph.js, liveGrow).
  const grow = k => Math.max(1, Math.min(3, Math.sqrt(k / .5)));

  window.TauGLLiveStars = { place, look, wake, grow, twinkle, twinkleFast, easeInOut, easeFast, bezier, easeOut, easeIn, liveState, TWINKLE, NOVA, LIVE_STAR, LIVE_HALO, LIVE_CORE, LIVE_CORE_FILL, LIVE_STILL, LIVE_FPS };
})();
