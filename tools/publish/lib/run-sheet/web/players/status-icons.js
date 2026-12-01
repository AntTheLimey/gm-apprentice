'use strict';
// The statuses as icons (#922): one original drawing per status the run sheet sets, each coloured by its kind
// (injury, mind, body, strain, support, prompt), on the GM's fight rows and the players' turn order. A status with
// no drawing (one the GM typed) keeps its words. UMD like render.js: `module.exports` under node,
// `window.RunSheetStatusIcons` in a page; the GM page and the players' screen both load it.
//
// `chip(label, opts)` -> the markup for one status, or null when it has no drawing. The label stays whole as the
// chip's screen-reader text and its title; a figure the status carries (Exhaustion 3, Shock −2, crippled (arm), a
// bout's rounds) is drawn after the icon by CSS from `data-v`, so the chip's text is the status's name alone.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RunSheetStatusIcons = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC[c]);
  // name -> [kind, svg]. Drawn for gm-apprentice (no outside icon set, nothing to credit).
  const ICONS = {
    "Blinded": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M1 12Q6 5 14 6L11 9Q7 9 5 12L7 14 5 16ZM23 12Q18 19 10 18L13 15Q17 15 19 12L17 10 19 8ZM3 19 19 3 21 5 5 21Z\"/></svg>"],
    "Charmed": ["mind", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M12 5.1C8.4 .7 1 2 1 8.4C1 13.8 6.8 19 12 22.5C17.2 19 23 13.8 23 8.4C23 2 15.6 .7 12 5.1ZM4.1 10.4L6.5 8.4L9.7 8.9L7.9 10.8Q6.7 12.1 8 13.5Q9.5 15 11.3 13.6L13 12.2L16.4 15.5Q17.2 16.3 16.4 17.1Q15.7 17.7 14.9 17L12.9 15.3L12 16.3L13.8 18Q14.4 18.7 13.7 19.3Q13 19.9 12.3 19.3L7 14.9ZM9.1 11.7L11.9 8.9Q13.2 7.7 14.8 8.3L19.9 10.4L17.6 14.3L13.8 10.7Q13 10 12.2 10.7L10.4 12.2Q9.6 12.9 9.1 12.4Q8.8 12.1 9.1 11.7Z\"/></svg>"],
    "Deafened": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M4 12V9A8 8 0 0 1 16 3L13 6A4 4 0 0 0 8 10V12ZM20 8C22 14 14 15 14 19Q11 25 6 21L9 18Q10 20 11 17L12 15ZM2 20 20 2 22 4 4 22Z\"/></svg>"],
    "Frightened": ["mind", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M3 22V10C3 5 7 2 12 2S21 5 21 10V22L17 19 12 22 7 19ZM6.5 10A2 2 0 1 0 10.5 10 2 2 0 1 0 6.5 10ZM13.5 10A2 2 0 1 0 17.5 10 2 2 0 1 0 13.5 10Z\"/></svg>"],
    "Grappled": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M4 5Q6 3 8 5V10H9V3Q11 1 13 3V9H14V4Q16 2 18 4V10H19V7Q21 5 23 7V13Q23 18 18 21H10L2 14Q0 11 3 11L7 13 4 9Z\"/></svg>"],
    "Incapacitated": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M12 1A11 11 0 1 1 12 23 11 11 0 1 1 12 1ZM6 16 16 6A7.2 7.2 0 0 0 6 16ZM8 18 18 8A7.2 7.2 0 0 1 8 18Z\"/></svg>"],
    "Invisible": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M1 12Q6 5 12 5V8Q8 8 5 12 8 16 12 16V19Q6 19 1 12ZM9 12Q9 10 12 10V14Q9 14 9 12ZM15 5H18V8H15ZM20 10H23V14H20ZM15 16H18V19H15Z\"/></svg>"],
    "Paralyzed": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M9 2H15V7H9ZM7 9H17V12H14V15L17 22H13.5L12 18.5 10.5 22H7L10 15V12H7ZM2 8H5V19H2ZM19 8H22V19H19Z\"/></svg>"],
    "Petrified": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M1 21 10 3 15 10 18 7 23 21ZM6 17 11 14 13 16 10 9Z\"/></svg>"],
    "Poisoned": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M7 1H17V4H15V6L21 9V21Q21 23 19 23H5Q3 23 3 21V9L9 6V4H7ZM7 12Q7 8 12 8T17 12Q17 14 15 15V17H9V15Q7 14 7 12ZM9 12H11V14H9ZM13 12H15V14H13ZM8 18 7 20 10 21 12 20 14 21 17 20 16 18 12 19Z\"/></svg>"],
    "Prone": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M1 11A3.3 3.3 0 1 1 7.6 11 3.3 3.3 0 1 1 1 11ZM9 10H16L22 13V15H9ZM1 18H23V21H1Z\"/></svg>"],
    "Restrained": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M11 4Q16 -1 21 4T21 13L17 17 14 14 18 10Q20 8 18 6T14 6L11 9 8 6ZM13 20Q8 25 3 20T3 11L7 7 10 10 6 14Q4 16 6 18T10 18L13 15 16 18ZM8 13 13 8 16 11 11 16Z\"/></svg>"],
    "Stunned": ["mind", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M9 8A4.4 4.4 0 1 1 16 13L11 16A4.4 4.4 0 0 1 9 8ZM3 18C-1 12 12 5 19 5L18 8C12 8 3 14 6 16 8 18 18 13 19 10L22 11C20 17 7 23 3 18ZM19 2H23V6H19Z\"/></svg>"],
    "Unconscious": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M15 2C9 7 12 16 22 14A10.5 10.5 0 1 1 15 2Z\"/></svg>"],
    "Down": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M8 2H16V10H21L12 18 3 10H8ZM3 19H21V22H3Z\"/></svg>"],
    "Stable": ["support", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M12 1 21 5V12Q21 18 12 23 3 18 3 12V5ZM6 12 10 16 18 8 16 6 10 12 8 10Z\"/></svg>"],
    "Concentrating": ["support", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M3 2H21V5H19V7L15 12 19 17V19H21V22H3V19H5V17L9 12 5 7V5H3ZM8 5V6L12 10 16 6V5ZM8 18H16L12 14Z\"/></svg>"],
    "Exhaustion": ["strain", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M1 5H20V9H23V15H20V19H1ZM4 8V16H17V8ZM6 9H9V15H6Z\"/></svg>"],
    "Bloodied": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M8 2C6 6 1 10 1 14A7 7 0 0 0 15 14C15 10 10 6 8 2ZM19 8C18 11 16 13 17 16A3 3 0 1 0 23 15C23 12 20 10 19 8Z\"/></svg>"],
    "Kneeling": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M9 4A3.3 3.3 0 1 1 15.6 4 3.3 3.3 0 1 1 9 4ZM10 9H14L16 13H21V16H16L14 14V16H20V22H17V19H13L10 22H3V19H8L10 15Z\"/></svg>"],
    "Mortal wound": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M11 5 8 12H12L9 20 3 14C-2 8 4 1 11 5ZM14 5C20 1 26 8 21 14L12 22 17 10H12Z\"/></svg>"],
    "Reeling": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M9 4A3 3 0 1 1 15 4 3 3 0 1 1 9 4ZM10 9 15 7 18 12H22V15H16L14 13 12 16 17 19V22H14L9 18 6 22H1L6 16ZM2 4 5 2 7 4 4 7ZM18 4H23V7H18Z\"/></svg>"],
    "0 or less": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M9 2Q17 2 17 12T9 22 1 12 9 2ZM9 6Q5 6 5 12T9 18 13 12 9 6ZM18 10H23V14H18Z\"/></svg>"],
    "Tired": ["strain", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M4 4H20V8L10 16H20V20H4V16L14 8H4Z\"/></svg>"],
    "Shock": ["strain", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M13 1H20L15 9H22L5 23 9 14H2Z\"/></svg>"],
    "crippled": ["body", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M2 7Q0 4 3 3 5 0 8 3L13 8 9 9 10 13 5 10Q2 11 2 7ZM13 12 17 11 20 15Q24 15 22 19 23 23 19 22 16 24 15 20L11 16 14 16Z\"/></svg>"],
    "Major wound": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M9 2H15L16 3V8H21L22 9V15L21 16H16V21L15 22H9L8 21V16H3L2 15V9L3 8H8V3Z\"/></svg>"],
    "Dying": ["injury", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M2 10C2 4 6 1 12 1S22 4 22 10V14L18 17V22H15V19H13V22H11V19H9V22H6V17L2 14ZM5 10Q5 14 10 13V9Q5 7 5 10ZM19 10Q19 14 14 13V9Q19 7 19 10Z\"/></svg>"],
    "Temporary insanity": ["mind", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M7 2H17V7L14 12 17 17V22H7V17L10 12 7 7ZM9.5 5V6L12 10 14.5 6V5ZM10 19H14L12 15ZM1 10H4V14H1ZM20 10H23V14H20Z\"/></svg>"],
    "Indefinite insanity": ["mind", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M1 12C1 5 8 3 12 9 16 3 23 5 23 12S16 21 12 15C8 21 1 19 1 12ZM5 12C5 16 8 16 10 12 8 8 5 8 5 12ZM14 12C16 16 19 16 19 12S16 8 14 12Z\"/></svg>"],
    "bout of madness": ["mind", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M12 1 15 6 21 4 20 10 23 13 18 16 18 22 12 19 6 22 5 16 1 13 5 9 4 4 9 6ZM10 7 11 14H13L14 7ZM10.5 16V19H13.5V16Z\"/></svg>"],
    "card waiting": ["prompt", "<svg focusable=\"false\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path fill-rule=\"evenodd\" d=\"M4 1H15L21 7V23H4ZM14 4V8H18ZM10 7 11 14H13L14 7ZM10.5 16V19H13.5V16Z\"/></svg>"],
  };
  // the kinds' colours, light (the GM sheet's light theme) and dark (its dark theme and the players' screen); the CSS
  // carries the same values as custom properties (gm.css, players.css)
  const KINDS = { injury: {"light": "#a3302a", "dark": "#e0796f"}, mind: {"light": "#715093", "dark": "#c9a7ef"}, body: {"light": "#2c5a7a", "dark": "#8cb8d6"}, strain: {"light": "#8a4d0e", "dark": "#e7a65a"}, support: {"light": "#2f6b3a", "dark": "#7cc48a"}, prompt: {"light": "#465362", "dark": "#bdc9d5"} };
  const byName = new Map(Object.keys(ICONS).map((k) => [k.toLowerCase(), k]));
  // a status that carries a figure: its drawing's name and the figure
  // (the bout's whole words as CoC's fight writes them, so a typed "bout: 3 rounds until dawn" stays words)
  const WITH_FIGURE = [
    [/^Exhaustion (\d+)$/i, 'Exhaustion'],
    [/^Shock\s*([\u2212-]\s*\d+)$/i, 'Shock'],
    [/^crippled \((.+)\)$/i, 'crippled'],
    [/^bout: (\d+) rounds?$/i, 'bout of madness'],
  ];
  // { name, kind, svg, figure } for a label with a drawing, else null
  function iconFor(label) {
    const s = String(label == null ? '' : label).trim();
    if (!s) return null;
    let name = byName.get(s.toLowerCase());
    let figure = '';
    if (!name) {
      for (const [re, base] of WITH_FIGURE) {
        const m = re.exec(s);
        // Shock's minus as the page writes it, its gap gone; a limb keeps its words (crippled (left arm): "left arm")
        if (m) { name = base; figure = base === 'Shock' ? m[1].replace(/\s+/g, '').replace(/^-/, '\u2212') : m[1].trim(); break; }
      }
    }
    if (!name || !ICONS[name]) return null;
    const [kind, svg] = ICONS[name];
    return { name, kind, svg, figure };
  }
  // the inside of a status chip: the drawing, the figure (by CSS) and the label for a screen reader
  function inner(label) {
    const ic = iconFor(label);
    if (!ic) return null;
    return { kind: ic.kind, figure: ic.figure, html: `${ic.svg}<span class="sr">${esc(label)}</span>` };
  }
  return { ICONS, KINDS, iconFor, inner, esc };
}));
