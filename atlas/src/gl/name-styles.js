/* The names' looks and lines for the GL renderer (DESIGN-V2-G2B.md 1.2, 1.4, 2.5): a table per kind of name, copied
   from the CSS graph.js writes into its SVG (graph.js, constructor: the .tau-label-* rules), not shared with it (D13),
   with the computed result where its selectors compete (inventory 7.11); and graph.js's wrapText and normalizeText,
   copied, by which every name is cut into lines. A browser check (validate_gl_browser.py, names) compares this table
   with the computed style of each class combination in an SVG graph, so a CSS change not copied here fails the suite.
   Pure: no DOM, so that the Node tests read it too. */
(function () {
  'use strict';
  // graph.js: .tau-graph text, .tau-above text { font-family; paint-order: stroke fill; stroke: BACKGROUND; stroke-linejoin: round }
  const FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif";
  const HALO = '#0b1016';
  // One row per look: weight, italic, letter spacing (CSS px), upper case (text-transform), fill, fill while active (null:
  // the fill itself; graph.js's generic .is-active rule gives the rest #f0e4c8), halo width (the stroke's, CSS px; 0: none), opacity (the ring labels' group). The ring labels' halo is
  // left out (inventory 7.4: today's is k px wide in the background's colour, a declared difference).
  // A row's index is its place here (ROW), kept in the names' records and the text atlas's keys.
  const ROWS = [
    { name: 'core', weight: 600, italic: false, spacing: 2.5, upper: true, fill: '#efe3c8', active: '#f0e4c8', halo: 3 },
    { name: 'field', weight: 600, italic: false, spacing: 1.3, upper: false, fill: '#d3dae1', active: '#f0e4c8', halo: 3 },
    { name: 'galaxyField', weight: 600, italic: false, spacing: 1.3, upper: false, fill: '#d3dae1', active: '#f1f3f5', halo: 3 },
    { name: 'galaxy', weight: 500, italic: false, spacing: .2, upper: false, fill: '#b3bec9', active: '#f0e4c8', halo: 2.5 },
    { name: 'emptysector', weight: 600, italic: false, spacing: 1.2, upper: false, fill: '#6f7c8a', active: '#f0e4c8', halo: 3 },
    { name: 'disksector', weight: 600, italic: false, spacing: 1.1, upper: false, fill: '#93a4b5', active: '#f0e4c8', halo: 3 },
    { name: 'constellation', weight: 400, italic: false, spacing: 0, upper: false, fill: '#c9d2da', active: '#f0e4c8', halo: 2.5 },
    { name: 'star', weight: 500, italic: false, spacing: 0, upper: false, fill: '#dbe1e7', active: '#f0e4c8', halo: 3 },
    { name: 'artefact', weight: 500, italic: true, spacing: 0, upper: false, fill: '#aeb8c2', active: '#f0e4c8', halo: 2.5 },
    { name: 'mathlib', weight: 500, italic: false, spacing: 0, upper: false, fill: '#b9c5d0', active: '#f0e4c8', halo: 2.5 },
    { name: 'mathlibLandmark', weight: 500, italic: false, spacing: 0, upper: false, fill: '#e1e7ec', active: '#f0e4c8', halo: 2.5 },
    { name: 'planet', weight: 500, italic: false, spacing: 0, upper: false, fill: '#c9d2da', active: '#f0e4c8', halo: 2.5 },
    // A card's first line is its heading, 8 px whatever the card's size (the CSS's font-size on its first tspan).
    { name: 'card', weight: 400, italic: false, spacing: 0, upper: false, fill: '#8fa0b0', active: '#f0e4c8', halo: 2.5 },
    { name: 'cardHead', weight: 400, italic: false, spacing: .3, upper: true, fill: '#dfc186', active: null, halo: 2.5, size: 8 },
    { name: 'moon', weight: 400, italic: false, spacing: 0, upper: false, fill: '#9fabb8', active: '#f0e4c8', halo: 2 },
    // Rasterised in its colour (inColour): in white its light was .80 of the SVG's, in colour 1.003 (namepix, 2026-12-11).
    { name: 'ring', weight: 400, italic: false, spacing: 0, upper: false, fill: '#8a97a5', active: null, halo: 0, opacity: .75, inColour: true }
  ];
  const ROW = {};
  ROWS.forEach((row, index) => { ROW[row.name] = index; if (row.opacity === undefined) row.opacity = 1; });
  // The rows whose cells are rasterised in their own fill colour rather than white (1.2: Skia's glyph contrast depends
  // on the colour; for a kind whose light is off against the SVG's).
  const IN_COLOUR = ROWS.filter(row => row.inColour).map(row => row.name);

  // The row of a name: its kind, and for a galaxy whether it is a field's (is-field), for a Mathlib item whether it is a
  // landmark (is-landmark), for a card's first line the heading's.
  function rowOf(kind, field, landmark, line) {
    if (kind === 'galaxy') return field ? ROW.galaxyField : ROW.galaxy;
    if (kind === 'mathlib') return landmark ? ROW.mathlibLandmark : ROW.mathlib;
    if (kind === 'card') return line === 0 ? ROW.cardHead : ROW.card;
    return ROW[kind];
  }
  // The CSS font shorthand of a row at a size in pixels (the size the name is drawn at times the atlas's scale).
  function font(row, px) { const r = ROWS[row]; return (r.italic ? 'italic ' : '') + r.weight + ' ' + px + 'px ' + FAMILY; }
  // The text drawn for a line in a row (text-transform: uppercase, as Canvas has none: toUpperCase, as the names trial).
  function shown(row, line) { return ROWS[row].upper ? line.toUpperCase() : line; }

  // ----- lines: graph.js's normalizeText and wrapText (with wrapLines), copied (D13) -----------------------------------
  const normalizeText = value => String(value == null ? '' : value).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  function wrapLines(text, maxChars, maxLines) {
    const words = normalizeText(text).split(/\s+/).filter(Boolean), lines = [];
    let line = '';
    for (let word of words) {
      while (word.length > maxChars) { if (line) { lines.push(line); line = ''; } lines.push(word.slice(0, maxChars - 1) + '–'); word = word.slice(maxChars - 1); }
      if (line && line.length + word.length + 1 > maxChars) { lines.push(line); line = ''; }
      line += (line ? ' ' : '') + word;
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/[ .,;:–-]+$/, '') + '…'; }
    return lines.length ? lines : ['Untitled'];
  }
  // graph.js keeps the lines by text and width in a map, emptied at 20,000 (a cache only): the lines are the same.
  function wrapText(text, maxChars, maxLines) { return wrapLines(text, maxChars, maxLines); }

  window.TauGLNameStyles = { IN_COLOUR, FAMILY, HALO, ROWS, ROW, rowOf, font, shown, normalizeText, wrapText };
})();
