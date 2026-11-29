/* =========================================================
   resistor.js — Resistance Calculator
   Two modes:
     • Color → Value : click colours on 4 / 5 / 6 band columns, read the resistance
     • Value → Color : type a resistance, pick tolerance (and TCR), read the colour bands
   Everything is drawn into <main id="ws-resistor">.
   Sections: 1. colour tables  2. maths  3. state  4. resistor drawing  5. Colour→Value view
             6. Value→Colour view  7. page shell + events
   ========================================================= */
(function () {
  'use strict';
  const h = window.UI.h;
  const ICONS = window.ICONS;
  const NS = 'http://www.w3.org/2000/svg';

  /* ---------------------------------------------------------
     1. Colour tables (hex values taken from the design)
     --------------------------------------------------------- */
  const HEX = {
    Black: '#1B1B1B', Brown: '#7B3F00', Red: '#D32F2F', Orange: '#F57C00', Yellow: '#FBC02D', Green: '#388E3C',
    Blue: '#1976D2', Violet: '#7B1FA2', Grey: '#757575', White: '#FFFFFF', Gold: '#D4AF37', Silver: '#BDBDBD', None: '#6FA3F0'
  };
  const DIGITS = ['Black', 'Brown', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet', 'Grey', 'White'];   // colour index = digit
  /* multiplier: colour → exponent of ten, and its label in the lists */
  const MULT = [['Black', 0], ['Brown', 1], ['Red', 2], ['Orange', 3], ['Yellow', 4], ['Green', 5], ['Blue', 6], ['Violet', 7], ['Grey', 8], ['White', 9], ['Gold', -1], ['Silver', -2]];
  const MULT_EXP = Object.fromEntries(MULT);
  const EXP_COLOR = Object.fromEntries(MULT.map(([c, e]) => [e, c]));
  /* tolerance: colour → percent */
  const TOL = { Brown: 1, Red: 2, Green: 0.5, Blue: 0.25, Violet: 0.1, Grey: 0.05, Gold: 5, Silver: 10, None: 20 };
  const TOL_COLOR = Object.fromEntries(Object.entries(TOL).map(([c, p]) => [p, c]));
  /* temperature coefficient: colour → ppm/K */
  const TCR = { Black: 250, Brown: 100, Red: 50, Orange: 15, Yellow: 25, Green: 20, Blue: 10, Violet: 5, Grey: 1 };
  const TCR_COLOR = Object.fromEntries(Object.entries(TCR).map(([c, p]) => [p, c]));
  const TOL_ORDER = ['Brown', 'Red', 'Green', 'Blue', 'Violet', 'Grey', 'Gold', 'Silver', 'None'];
  const TCR_ORDER = ['Black', 'Brown', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet', 'Grey'];

  /* standard value series, used for the "Exact … Standard E96 Precision Series" line */
  const E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
  const E96 = [1.00, 1.02, 1.05, 1.07, 1.10, 1.13, 1.15, 1.18, 1.21, 1.24, 1.27, 1.30, 1.33, 1.37, 1.40, 1.43, 1.47, 1.50, 1.54, 1.58, 1.62, 1.65, 1.69, 1.74,
    1.78, 1.82, 1.87, 1.91, 1.96, 2.00, 2.05, 2.10, 2.15, 2.21, 2.26, 2.32, 2.37, 2.43, 2.49, 2.55, 2.61, 2.67, 2.74, 2.80, 2.87, 2.94, 3.01, 3.09,
    3.16, 3.24, 3.32, 3.40, 3.48, 3.57, 3.65, 3.74, 3.83, 3.92, 4.02, 4.12, 4.22, 4.32, 4.42, 4.53, 4.64, 4.75, 4.87, 4.99, 5.11, 5.23, 5.36, 5.49,
    5.62, 5.76, 5.90, 6.04, 6.19, 6.34, 6.49, 6.65, 6.81, 6.98, 7.15, 7.32, 7.50, 7.68, 7.87, 8.06, 8.25, 8.45, 8.66, 8.87, 9.09, 9.31, 9.53, 9.76];
  function inSeries(ohms, list) {
    if (!(ohms > 0)) return false;
    const m = ohms / Math.pow(10, Math.floor(Math.log10(ohms) + 1e-9));
    return list.some(v => Math.abs(v - m) / v < 0.002);
  }

  /* ---------------------------------------------------------
     2. Maths helpers
     --------------------------------------------------------- */
  const UNITS = [['Ω', 1, 'Ω (Ohms)'], ['kΩ', 1e3, 'kΩ (Kilo)'], ['MΩ', 1e6, 'MΩ (Mega)'], ['GΩ', 1e9, 'GΩ (Giga)']];
  const nice = (v, digits = 4) => String(parseFloat(v.toPrecision(digits)));           // 10.395000001 → "10.395"
  /* 10500 → "10.5 kΩ" */
  function fmt(ohms, digits = 4) {
    const a = Math.abs(ohms);
    const u = a >= 1e9 ? UNITS[3] : a >= 1e6 ? UNITS[2] : a >= 1e3 ? UNITS[1] : UNITS[0];
    return nice(ohms / u[1], digits) + ' ' + u[0];
  }
  const withCommas = v => Number(nice(v, 10)).toLocaleString('en-US', { maximumFractionDigits: 6 });
  const pm = p => '±' + p + '%';

  /* the resistance written by a set of bands: { digits:[..], mult: colour, tol: colour, tcr: colour } */
  function valueOf(digits, multColor) { return Number(digits.join('')) * Math.pow(10, MULT_EXP[multColor]); }

  /* Value → colour bands.  n = number of significant digits (2 for 4-band, 3 otherwise).
     Returns { digits, exp, mult, exact, ohms } or null when the value cannot be shown (zero / too small / too big). */
  function encode(ohms, n) {
    if (!(ohms > 0)) return null;
    let exp = Math.floor(Math.log10(ohms) + 1e-9) - (n - 1);
    let d = Math.round(ohms / Math.pow(10, exp));
    if (d >= Math.pow(10, n)) { d = Math.round(d / 10); exp++; }
    if (exp < -2) { exp = -2; d = Math.round(ohms / 0.01); if (d >= Math.pow(10, n)) return null; }
    if (exp > 9) return null;
    const out = d * Math.pow(10, exp);
    const str = String(d).padStart(n, '0').split('').map(Number);
    return { digits: str, exp, mult: EXP_COLOR[exp], ohms: out, exact: Math.abs(out - ohms) <= ohms * 1e-9 };
  }

  /* ---------------------------------------------------------
     3. State
     --------------------------------------------------------- */
  const DEFAULTS = {
    4: { colors: ['Yellow', 'Violet', 'Red', 'Gold'], value: '4.7', unit: 1, tol: 5 },
    5: { colors: ['Brown', 'Black', 'Green', 'Red', 'Brown'], value: '10.5', unit: 1, tol: 1 },
    6: { colors: ['Brown', 'Black', 'Green', 'Red', 'Brown', 'Brown'], value: '10.5', unit: 1, tol: 1 }
  };
  const state = {
    mode: 'c2v',                                   // 'c2v' (colour → value) | 'v2c' (value → colour)
    bands: 6,                                      // 4 | 5 | 6
    focus: 0,                                      // focused band column (colour → value)
    colors: { 4: DEFAULTS[4].colors.slice(), 5: DEFAULTS[5].colors.slice(), 6: DEFAULTS[6].colors.slice() },
    value: { 4: '4.7', 5: '10.5', 6: '10.5' },     // typed value per band count (value → colour)
    unit: { 4: 1, 5: 1, 6: 1 },                    // index into UNITS
    tol: { 4: 5, 5: 1, 6: 1 },                     // percent
    tcr: 100                                       // ppm/K
  };

  /* what each band means, per band count */
  const ROLE = {
    4: ['digit', 'digit', 'mult', 'tol'],
    5: ['digit', 'digit', 'digit', 'mult', 'tol'],
    6: ['digit', 'digit', 'digit', 'mult', 'tol', 'tcr']
  };
  const ROLE_NAME = { digit: ['1st', '2nd', '3rd'], mult: 'Mult', tol: 'Tol', tcr: 'TCR' };

  /* reads the colour selection and returns everything the Colour → Value view shows */
  function readColors() {
    const n = state.bands, c = state.colors[n], nd = n === 4 ? 2 : 3;
    const digits = c.slice(0, nd).map(x => DIGITS.indexOf(x));
    const mult = c[nd], tol = TOL[c[nd + 1]], tcr = n === 6 ? TCR[c[5]] : null;
    return { digits, mult, tol, tcr, ohms: valueOf(digits, mult) };
  }
  /* reads the typed value and returns everything the Value → Colour view shows (or an error) */
  function readValue() {
    const n = state.bands, nd = n === 4 ? 2 : 3;
    const raw = parseFloat(state.value[n]);
    const ohms = raw * UNITS[state.unit[n]][1];
    const enc = encode(ohms, nd);
    return { raw, ohms, enc, nd, tol: state.tol[n], tcr: state.tcr };
  }

  /* ---------------------------------------------------------
     4. Resistor drawing (SVG).  Body is a "dog-bone"; bands are clipped to its outline.
     --------------------------------------------------------- */
  const svg = (tag, attrs = {}, ...kids) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    kids.forEach(k => k && el.append(k));
    return el;
  };
  let uid = 0;

  /* centres of the bands inside the 420px-wide body (positions read from the design) */
  const BAND_X = { 4: [62, 130, 198, 350], 5: [52, 124, 188, 252, 368], 6: [42, 110, 164, 218, 272, 373] };

  /* colours: array of band colours; style: 'blue' | 'tan'; opts: { focus, onPick, labels:[[top,bottom]], width }
     Returns { el }. */
  function drawResistor(colors, style, opts = {}) {
    const id = 'rz' + (++uid), n = colors.length;
    const BW = 420, BH = 124, LEAD = 140, W = BW + LEAD * 2, PADT = opts.focus != null ? 10 : 4;
    const hh = BH + PADT * 2;
    const [c1, c2, c3] = style === 'tan' ? ['#F3E2BD', '#EEDAB1', '#CBAD7A'] : ['#5B97E7', '#437BC9', '#2D5B9E'];
    // body outline: two fat ends joined by a slimmer neck
    const body = `M24 0H86C100 0 106 12 122 12H298C314 12 320 0 334 0H396A24 24 0 0 1 420 24V100A24 24 0 0 1 396 124H334C320 124 314 112 298 112H122C106 112 100 124 86 124H24A24 24 0 0 1 0 100V24A24 24 0 0 1 24 0Z`;
    const root = svg('svg', { viewBox: `0 0 ${W} ${hh}`, class: 'rz', role: 'img', 'aria-label': 'Resistor' });
    root.append(svg('defs', {},
      svg('linearGradient', { id: id + 'b', x1: 0, y1: 0, x2: 0, y2: 1 },
        svg('stop', { offset: 0, 'stop-color': c1 }), svg('stop', { offset: .45, 'stop-color': c2 }), svg('stop', { offset: 1, 'stop-color': c3 })),
      svg('linearGradient', { id: id + 'l', x1: 0, y1: 0, x2: 0, y2: 1 },
        svg('stop', { offset: 0, 'stop-color': '#D3D8E4' }), svg('stop', { offset: .5, 'stop-color': '#BCC2D1' }), svg('stop', { offset: 1, 'stop-color': '#8E97AE' })),
      svg('linearGradient', { id: id + 's', x1: 0, y1: 0, x2: 0, y2: 1 },
        svg('stop', { offset: 0, 'stop-color': '#fff', 'stop-opacity': .45 }), svg('stop', { offset: .35, 'stop-color': '#fff', 'stop-opacity': 0 }),
        svg('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': .12 })),
      svg('clipPath', { id: id + 'c' }, svg('path', { d: body }))));
    const cy = PADT + BH / 2;
    // leads
    root.append(svg('rect', { x: 0, y: cy - 6, width: W, height: 12, rx: 6, fill: `url(#${id}l)` }));
    const g = svg('g', { transform: `translate(${LEAD},${PADT})` });
    g.append(svg('path', { d: body, fill: `url(#${id}b)` }));
    const clip = svg('g', { 'clip-path': `url(#${id}c)` });
    const xs = BAND_X[n], hit = [];
    colors.forEach((col, i) => {
      if (col === 'None') return;                                         // "no tolerance band": nothing is painted
      const bw = n === 4 ? 24 : 21;
      clip.append(svg('rect', { x: xs[i] - bw / 2, y: 0, width: bw, height: BH, fill: HEX[col] }));
    });
    g.append(clip);
    g.append(svg('path', { d: body, fill: `url(#${id}s)` }), svg('path', { d: body, fill: 'none', stroke: 'rgba(0,0,0,.08)' }));
    // click targets + focus frame
    xs.forEach((x, i) => {
      const r = svg('rect', { x: x - 16, y: -6, width: 32, height: BH + 12, fill: 'transparent', class: 'rz-hit', 'data-i': i });
      if (opts.onPick) { r.style.cursor = 'pointer'; r.addEventListener('click', () => opts.onPick(i)); }
      hit.push(r);
    });
    if (opts.focus != null && xs[opts.focus] != null)
      g.append(svg('rect', { x: xs[opts.focus] - 15, y: -8, width: 30, height: BH + 16, rx: 3, fill: 'none', stroke: '#00084D', 'stroke-width': 2, 'stroke-dasharray': '5 3' }));
    g.append(...hit);
    root.append(g);

    // labels under the bands (HTML would not follow the SVG scale, so they are SVG text)
    const wrap = h('div', { class: 'rz-wrap' }, root);
    const lab = h('div', { class: 'rz-labels' });
    xs.forEach((x, i) => {
      const L = opts.labels && opts.labels[i];
      if (!L) return;
      lab.append(h('div', { class: 'rz-lab', style: { left: ((LEAD + x) / W * 100) + '%' } }, h('b', { text: L[0] }), L[1] ? h('span', { text: L[1] }) : null));
    });
    wrap.append(lab);
    return wrap;
  }

  /* ---------------------------------------------------------
     5. Colour → Value view
     --------------------------------------------------------- */
  function columnSpec(i) {
    const n = state.bands, role = ROLE[n][i];
    if (role === 'digit') return { title: `Band ${i + 1} • ${ROLE_NAME.digit[i]}${n === 4 ? '' : ' Digit'}`.replace(/^(Band \d • \dst|Band \d • \dnd|Band \d • \drd)$/, '$1'), colors: DIGITS, right: c => String(DIGITS.indexOf(c)), sel: c => String(DIGITS.indexOf(c)) };
    if (role === 'mult') return { title: `Band ${i + 1} • Mult`, colors: MULT.map(m => m[0]), right: c => multLabel(MULT_EXP[c]), sel: c => '×' + multShort(MULT_EXP[c]) };
    if (role === 'tol') return { title: `Band ${i + 1} • Tol`, colors: TOL_ORDER, right: c => '±' + TOL[c] + '%', sel: c => '±' + TOL[c] + '%' };
    return { title: `Band ${i + 1} • TCR`, colors: TCR_ORDER, right: c => TCR[c] + ' ppm', sel: c => String(TCR[c]) };
  }
  /* "×100 Ω", "×1 kΩ" … for the option lists */
  function multLabel(e) {
    const v = Math.pow(10, e);
    const u = v >= 1e9 ? ['GΩ', 1e9] : v >= 1e6 ? ['MΩ', 1e6] : v >= 1e3 ? ['kΩ', 1e3] : ['Ω', 1];
    return '×' + nice(v / u[1]) + ' ' + u[0];
  }
  const multShort = e => nice(Math.pow(10, e));

  function viewC2V() {
    const n = state.bands, r = readColors(), colors = state.colors[n];
    const style = n === 4 ? 'tan' : 'blue';
    const nd = n === 4 ? 2 : 3;

    // --- preview labels: "1st / Brown", …
    const labels = colors.map((c, i) => {
      const role = ROLE[n][i];
      const nm = role === 'digit' ? ROLE_NAME.digit[i] : ROLE_NAME[role];
      let sub = c;
      if (n === 5 || n === 4 || n === 6) {
        if (n === 5) sub = role === 'digit' ? `${c} (${DIGITS.indexOf(c)})` : role === 'mult' ? `${c} (×${multShort(MULT_EXP[c])})` : `${c} (±${TOL[c]}%)`;
        if (n === 6) sub = role === 'tcr' ? `${TCR[c]} ppm` : c;
        if (n === 4) sub = c;
      }
      return [n === 5 ? (role === 'digit' ? 'Band ' + (i + 1) : nm === 'Mult' ? 'Multiplier' : 'Tolerance') : nm, sub];
    });
    const preview = drawResistor(colors, style, { focus: state.focus, labels, onPick: i => { state.focus = i; render(); } });

    // --- result panel
    const lo = r.ohms * (1 - r.tol / 100), hi = r.ohms * (1 + r.tol / 100);
    const series = n === 4 ? (inSeries(r.ohms, E24) ? 'Standard E24 Series' : 'Non-standard value')
      : (inSeries(r.ohms, E96) ? 'Standard E96 Precision Series' : 'Non-standard value');
    const cards = [
      h('div', { class: 'rc-mini' }, h('small', { text: `MINIMUM (-${r.tol}%)` }), h('div', { class: 'rc-mono', text: fmt(lo, 6) })),
      h('div', { class: 'rc-mini' }, h('small', { text: `MAXIMUM (+${r.tol}%)` }), h('div', { class: 'rc-mono', text: fmt(hi, 6) }))
    ];
    if (n === 6) cards.push(h('div', { class: 'rc-mini' }, h('small', { text: 'TEMP COEFF' }), h('div', { class: 'rc-mono', text: r.tcr + ' ppm/K' })));
    const exact = n === 6
      ? `Exact: <b>${withCommas(r.ohms)} Ω</b> • Thermal drift: <b>±${nice(r.ohms * r.tcr / 1e6)} Ω/°C</b>`
      : `Exact: <b>${withCommas(r.ohms)} Ω</b> • ${series}`;
    const copy = h('button', { class: 'rc-copy', type: 'button', text: 'Copy', onclick: () => copyText(`${fmt(r.ohms)} ±${r.tol}%` + (n === 6 ? ` ${r.tcr} ppm/K` : ''), copy, 'Copy') });
    const result = h('div', { class: 'rc-result' },
      h('div', { class: 'rc-cap', text: n === 6 ? 'CALCULATED RESISTANCE & TCR' : 'CALCULATED RESISTANCE' }),
      h('div', { class: 'rc-big-row' },
        h('div', { class: 'rc-big rc-mono', text: fmt(r.ohms) }),
        h('div', { class: 'rc-chip', text: '± ' + r.tol + '%' }), copy),
      h('div', { class: 'rc-minis' }, ...cards),
      h('div', { class: 'rc-exact', html: exact }));

    const top = h('section', { class: 'rc-card rc-top' },
      h('div', { class: 'rc-prev' }, h('div', { class: 'rc-cap', text: `INTERACTIVE ${n}-BAND RESISTOR PREVIEW (CLICK ANY BAND TO FOCUS)` }), preview), result);

    // --- band columns
    const reset = h('button', { class: 'rc-reset', type: 'button', onclick: () => { state.colors[n] = DEFAULTS[n].colors.slice(); render(); } },
      h('span', { class: 'rc-reset-ico', html: ICONS.reset || '' }), `Reset to Default (${fmt(valueOf(DEFAULTS[n].colors.slice(0, nd).map(x => DIGITS.indexOf(x)), DEFAULTS[n].colors[nd]))})`);
    const tabs = h('div', { class: 'rc-tabs' }, ...colors.map((c, i) => h('button', {
      class: 'rc-tab' + (i === state.focus ? ' on' : ''), type: 'button', onclick: () => { state.focus = i; render(); }
    }, h('i', { style: { background: c === 'None' ? 'transparent' : HEX[c] } }), 'B' + (i + 1))));
    const cols = h('div', { class: 'rc-cols n' + n }, ...colors.map((cur, i) => {
      const spec = columnSpec(i);
      const head = h('div', { class: 'rc-col-head' }, h('span', { text: spec.title }), h('b', { class: 'rc-mono', text: spec.sel(cur) }));
      const list = h('div', { class: 'rc-opts' }, ...spec.colors.map(c => h('button', {
        class: 'rc-opt' + (c === cur ? ' on' : ''), type: 'button',
        onclick: () => { state.colors[n][i] = c; state.focus = i; render(); }
      }, h('i', { class: 'rc-sw' + (c === 'White' ? ' white' : '') + (c === 'None' ? ' none' : ''), style: { background: HEX[c] } }),
        h('span', { text: c }), h('em', { class: 'rc-mono', text: spec.right(c) }))));
      return h('div', { class: 'rc-col' + (i === state.focus ? ' focus' : ''), onclick: () => { if (state.focus !== i) { state.focus = i; render(); } } }, head, list);
    }));
    return [top,
      h('div', { class: 'rc-sec-head' }, h('h2', { text: 'Select Band Colors' }), reset),
      tabs, cols];
  }

  /* ---------------------------------------------------------
     6. Value → Colour view
     --------------------------------------------------------- */
  const PRESETS = {
    4: [['100 Ω', 100], ['220 Ω', 220], ['330 Ω', 330], ['1 kΩ', 1e3], ['4.7 kΩ', 4.7e3], ['10 kΩ', 1e4], ['47 kΩ', 4.7e4], ['100 kΩ', 1e5]],
    5: [['1.21 kΩ', 1210], ['2.49 kΩ', 2490], ['4.75 kΩ', 4750], ['4.99 kΩ', 4990], ['10.5 kΩ', 10500], ['22.1 kΩ', 22100], ['47.5 kΩ', 47500], ['100 kΩ', 1e5]]
  };
  const TOL_GRID = {
    4: [1, 2, 5, 10, 0.5, 0.25, 0.1, 20],
    5: [1, 2, 5, 10, 0.5, 0.25, 0.1, 0.05],
    6: [1, 2, 0.5, 0.25, 0.1, 0.05, 5, 10]
  };
  const SUBTITLE = {
    c2v: { 4: 'Pick, calculate & check — standard 4-band resistor', 5: 'Pick, calculate & check — 5-band precision resistor', 6: 'Pick, calculate & check — 6-band precision resistor with TCR' },
    v2c: { 4: 'Pick, calculate & check — enter any resistance value to find its color bands', 5: 'Pick, calculate & check — enter any 3-significant-digit value for 5-band color codes', 6: 'Pick, calculate & check — enter value, tolerance & TCR for 6-band color codes' }
  };
  const BAND_TITLE = ['1st Significant Digit', '2nd Significant Digit', '3rd Significant Digit'];

  function viewV2C() {
    const n = state.bands, r = readValue(), style = n === 4 ? 'tan' : 'blue';
    const key = n;

    // ---------- left: inputs
    const input = h('input', { class: 'rc-input rc-mono', type: 'text', inputmode: 'decimal', value: state.value[key], 'aria-label': 'Target resistance', spellcheck: 'false' });
    input.addEventListener('input', () => {
      state.value[key] = input.value.replace(/[^0-9.]/g, '');
      if (input.value !== state.value[key]) input.value = state.value[key];
      refreshV2C();
    });
    const select = h('select', { class: 'rc-unit', 'aria-label': 'Unit' }, ...UNITS.map((u, i) => h('option', { value: i, text: u[0], selected: i === state.unit[key] })));
    select.addEventListener('change', () => { state.unit[key] = +select.value; render(); });
    const pills = h('div', { class: 'rc-pills' }, ...UNITS.map((u, i) => h('button', {
      class: 'rc-pill rc-mono' + (i === state.unit[key] ? ' on' : ''), type: 'button', text: u[2], onclick: () => { state.unit[key] = i; render(); }
    })));
    const step1 = h('div', {},
      h('div', { class: 'rc-cap', text: 'STEP 1 • ENTER RESISTANCE VALUE' }), h('h3', { text: 'Target Resistance' }),
      h('div', { class: 'rc-in-row' }, input, h('div', { class: 'rc-unit-wrap' }, select, h('span', { class: 'rc-chev', html: ICONS.chevd || '' }))), pills);

    const tolBtns = TOL_GRID[n].map(p => {
      const col = TOL_COLOR[p];
      return h('button', { class: 'rc-tol rc-mono' + (state.tol[key] === p ? ' on' : ''), type: 'button', onclick: () => { state.tol[key] = p; render(); } },
        h('i', { class: 'rc-dot', style: { background: col === 'None' ? '#EBD3A6' : HEX[col] } }), '±' + p + '%');
    });
    const step2 = h('div', { class: 'rc-step' },
      h('div', { class: 'rc-cap', text: 'STEP 2 • SELECT TOLERANCE' }), h('h3', { text: n === 5 ? 'Precision Tolerance Rating' : 'Tolerance Rating' }),
      h('div', { class: 'rc-tol-grid' }, ...tolBtns));

    let step3 = null;
    if (n === 6) {
      step3 = h('div', { class: 'rc-step' },
        h('div', { class: 'rc-cap', text: 'STEP 3 • TEMPERATURE COEFFICIENT (TCR)' }), h('h3', { text: 'Thermal Stability (ppm/K)' }),
        h('div', { class: 'rc-tcr-grid' }, ...TCR_ORDER.filter(c => c !== 'Violet' && c !== 'Grey').map(c => h('button', {
          class: 'rc-tol rc-mono' + (state.tcr === TCR[c] ? ' on' : ''), type: 'button', onclick: () => { state.tcr = TCR[c]; render(); }
        }, h('i', { class: 'rc-dot', style: { background: HEX[c] } }), TCR[c] + ' ppm/K'))));
    }

    let extra;
    if (n === 6) {
      const ohms = r.enc ? r.enc.ohms : 0;
      extra = h('div', { class: 'rc-note', id: 'rcExtra' },
        h('b', { text: 'Thermal Drift Summary (6th Band)' }),
        h('p', { html: `At <b>${state.tcr} ppm/K</b>, a <b>${fmt(ohms)}</b> resistor shifts by:` }),
        h('div', { class: 'rc-drift' },
          h('div', { class: 'rc-mono', text: `±${nice(ohms * state.tcr / 1e6)} Ω / °C` }),
          h('div', { class: 'rc-mono', text: `±${nice(ohms * state.tcr / 1e6 * 50)} Ω (Δ50°C)` })),
        h('small', { text: 'Used in precision instrumentation, ADCs & medical sensors.' }));
    } else {
      const list = PRESETS[n === 4 ? 4 : 5];
      extra = [
        h('div', { class: 'rc-step' },
          h('div', { class: 'rc-cap', text: n === 4 ? 'QUICK LAB PRESETS (E12 STANDARD VALUES)' : 'PRECISION PRESETS (E96 1% STANDARD VALUES)' }),
          h('p', { class: 'rc-sub', text: n === 4 ? 'Click a common resistor value to preview its color code instantly:' : 'Click a standard 3-digit precision value to preview its 5-band code:' }),
          h('div', { class: 'rc-presets' }, ...list.map(([label, ohms]) => h('button', {
            class: 'rc-preset rc-mono' + (r.ohms && Math.abs(r.ohms - ohms) < 1e-6 ? ' on' : ''), type: 'button', text: label,
            onclick: () => { const u = ohms >= 1e3 ? 1 : 0; state.unit[key] = u; state.value[key] = nice(ohms / UNITS[u][1]); render(); }
          })))),
        h('div', { class: 'rc-note', id: 'rcExtra' }, ...noteV2C(n, r))
      ];
    }
    const left = h('section', { class: 'rc-card rc-left' }, step1, step2, step3, extra);

    // ---------- right: output
    const right = h('section', { class: 'rc-card rc-right', id: 'rcOut' }, ...outputV2C(n, r, style));
    return [left, right];
  }

  /* tip box under the presets */
  function noteV2C(n, r) {
    if (n === 4) {
      const warn = r.enc && !r.enc.exact;
      return [h('b', { text: 'Auto-Snap & Precision Tip' }),
        h('p', { html: warn ? `<b>${fmt(r.ohms)}</b> needs 3 significant digits. The closest 4-band value is <b>${fmt(r.enc.ohms)}</b> — or switch to <b>5-Band mode</b> for an exact code.`
          : '4-band resistors support 2 significant digits. If you enter a 3-digit value like <b>4.75 kΩ</b>, we will suggest the closest standard E24 value or switch you to <b>5-Band mode</b>.' })];
    }
    return [h('b', { text: '5-Band Precision Encoding' }),
      h('p', { html: '5-band metal-film resistors encode <b>3 significant digits</b> plus a multiplier and tolerance band, allowing exact representation of E48, E96, and E192 precision values.' })];
  }

  /* right column of Value → Colour: title, resistor, breakdown, calculation check */
  function outputV2C(n, r, style) {
    const enc = r.enc;
    if (!enc) {
      return [h('div', { class: 'rc-cap', text: 'GENERATED COLOR CODE OUTPUT' }),
        h('div', { class: 'rc-empty' }, h('b', { text: 'Enter a resistance to see its colour bands' }),
          h('p', { text: 'Values from 0.01 Ω up to about 99 GΩ can be shown as colour bands.' }))];
    }
    const tolCol = TOL_COLOR[r.tol], tcrCol = TCR_COLOR[state.tcr];
    const colors = [...enc.digits.map(d => DIGITS[d]), enc.mult, tolCol];
    if (n === 6) colors.push(tcrCol);
    const names = colors.slice();
    const title = `${fmt(enc.ohms)} ±${r.tol}%` + (n === 6 ? ` (${state.tcr} ppm/K)` : '') + ' Resistor';
    const copy = h('button', { class: 'rc-copyseq', type: 'button', text: 'Copy Color Sequence', onclick: () => copyText(names.join(', '), copy, 'Copy Color Sequence') });
    const head = h('div', { class: 'rc-out-head' },
      h('div', {}, h('div', { class: 'rc-cap', text: n === 4 ? 'GENERATED COLOR CODE OUTPUT' : `GENERATED ${n}-BAND COLOR CODE OUTPUT` }), h('h2', { text: title })), copy);
    const prev = h('div', { class: 'rc-prev2' }, drawResistor(colors, style, { labels: colors.map(c => [c === 'None' ? 'None' : c]) }));

    const rows = [];
    enc.digits.forEach((d, i) => rows.push(row(DIGITS[d], `Band ${i + 1} — ${BAND_TITLE[i]}`, `Color: <b>${DIGITS[d]}</b>`, String(d))));
    const mi = enc.digits.length + 1;
    rows.push(row(enc.mult, `Band ${mi} — Multiplier`, `Color: <b>${enc.mult}</b> (10${sup(enc.exp)})`, '× ' + multLabel(enc.exp).slice(1), true));
    const lo = enc.ohms * (1 - r.tol / 100), hi = enc.ohms * (1 + r.tol / 100);
    rows.push(row(tolCol, `Band ${mi + 1} — Tolerance`, `Color: <b>${tolCol}</b> (Range: ${fmt(lo, 6)} – ${fmt(hi, 6)})`, '± ' + r.tol + '%', true));
    if (n === 6) rows.push(row(tcrCol, `Band 6 — Temperature Coefficient (TCR)`, `Color: <b>${tcrCol}</b> (Thermal drift: ±${nice(enc.ohms * state.tcr / 1e6)} Ω/°C)`, state.tcr + ' ppm/K', true, true));
    const digitStr = enc.digits.join('').replace(/^0+(?=\d)/, '');
    const calc = n === 6
      ? ['Summary:', `(${digitStr}) × ${multShort(enc.exp)} Ω = ${fmt(enc.ohms)} | ±${r.tol}% | ${state.tcr} ppm/K`]
      : ['Calculation Check:', `(${digitStr}) × ${multShort(enc.exp)} Ω = ${withCommas(enc.ohms)} Ω = ${fmt(enc.ohms)} (±${r.tol}%)`];
    const warn = !enc.exact ? h('div', { class: 'rc-warn', text: `Rounded to the nearest value a ${n}-band code can show (${fmt(enc.ohms)}).` }) : null;
    return [head, prev, h('div', { class: 'rc-cap rc-cap2', text: 'BAND-BY-BAND BREAKDOWN (READ LEFT TO RIGHT)' }), h('div', { class: 'rc-rows' }, ...rows), warn,
      h('div', { class: 'rc-calc' }, h('b', { text: calc[0] }), h('span', { class: 'rc-mono', text: calc[1] }))];

    function row(color, t, sub, val, mono, shade) {
      return h('div', { class: 'rc-row' + (shade ? ' shade' : '') },
        h('i', { class: 'rc-sw big' + (color === 'White' ? ' white' : '') + (color === 'None' ? ' none' : ''), style: { background: HEX[color] } }),
        h('div', { class: 'rc-row-t' }, h('b', { text: t }), h('small', { html: sub })),
        h('span', { class: 'rc-row-v' + (mono ? ' rc-mono' : ' rc-mono d'), text: val }));
    }
  }
  const sup = e => String(e).split('').map(ch => ({ '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' }[ch])).join('');

  /* typing in the value box: only the right column / extras change, so the input keeps focus */
  function refreshV2C() {
    const n = state.bands, r = readValue(), style = n === 4 ? 'tan' : 'blue';
    const out = document.getElementById('rcOut');
    if (out) out.replaceChildren(...outputV2C(n, r, style));
    const ex = document.getElementById('rcExtra');
    if (ex && n === 4) ex.replaceChildren(...noteV2C(n, r));
    if (ex && n === 6) { const fresh = viewV2C()[0].querySelector('#rcExtra'); if (fresh) ex.replaceWith(fresh); }
    if (n === 6 || n === 5 || n === 4) document.querySelectorAll('.rc-preset').forEach(b => b.classList.remove('on'));
  }

  /* ---------------------------------------------------------
     7. Page shell, events
     --------------------------------------------------------- */
  function copyText(text, btn, original) {
    const done = () => { btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = original; }, 1200); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done);
    else done();
  }

  let root = null;
  function render() {
    if (!root) return;
    const n = state.bands;
    const seg = (items, cur, cls, on) => h('div', { class: cls }, ...items.map(([id, label]) => h('button', { class: id === cur ? 'on' : '', type: 'button', text: label, onclick: () => on(id) })));
    const head = h('header', { class: 'rc-head' },
      h('div', { class: 'rc-brand' },
        h('button', { class: 'rc-burger', type: 'button', 'aria-label': 'Open menu', 'data-open-sidebar': '', html: ICONS.burger || '' }),
        h('div', { class: 'rc-omega', html: ICONS.omega || 'Ω' }),
        h('div', { class: 'rc-titles' }, h('h1', { text: 'Resistance Calculator' }), h('p', { text: SUBTITLE[state.mode][n] }))),
      h('div', { class: 'rc-switches' },
        seg([[4, '4-Band'], [5, '5-Band'], [6, '6-Band']], n, 'rc-seg bands', v => { state.bands = v; state.focus = Math.min(state.focus, v - 1); render(); }),
        seg([['c2v', 'Color → Value'], ['v2c', 'Value → Color']], state.mode, 'rc-seg modes', v => { state.mode = v; state.focus = 0; render(); })));
    head.querySelector('[data-open-sidebar]').addEventListener('click', () => document.body.classList.add('sb-open'));
    const body = h('div', { class: 'rc-body ' + state.mode + ' n' + n }, ...(state.mode === 'c2v' ? viewC2V() : viewV2C()));
    const keep = root.scrollTop;
    root.replaceChildren(h('div', { class: 'rc' }, head, body));
    root.scrollTop = keep;
  }

  window.Resistor = {
    show() {
      root = document.getElementById('ws-resistor');
      render();
    }
  };
})();
