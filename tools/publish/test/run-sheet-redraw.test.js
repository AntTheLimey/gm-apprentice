'use strict';
// redraw.js (the run sheet's redraw loop, shared by `/` and the Stage) loaded into a stub window with stub options, no
// browser: what a second page relies on. The real input is exercised by the browser suites; this pins the contract that is
// easy to break unseen: nothing draws before the page is ready; a press holds the redraws until its click; the owed redraw
// runs once, after the click; a commit-on-change box commits once (its own `change`, then isEcho for the browser's second);
// an unready page draws nothing; the drawing flag is up inside draw; parts' afterPress runs after a release.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'lib', 'run-sheet', 'web', 'redraw.js'), 'utf8');

// a stub page: listeners recorded by type, a box that is the focused element, and a clock-free setTimeout
function stub() {
  const listeners = { document: {}, window: {} };
  const add = (where) => (type, fn) => { (listeners[where][type] = listeners[where][type] || []).push(fn); };
  const fire = (where, type, ev = {}) => (listeners[where][type] || []).forEach((fn) => fn({ type, ...ev }));
  const timers = [];
  class El {
    constructor(attrs = {}, value = '') {
      this.attrs = attrs; this.value = value; this.defaultValue = value; this.dataset = {}; this.tagName = 'INPUT';
      this.sel = attrs.sel || ''; this.handlers = {}; this.isConnected = true;
    }
    getAttribute(a) { return this.attrs[a] === undefined ? null : this.attrs[a]; }
    matches(s) { return s === this.sel; }
    // the nearest of this element and its ancestors that carries the asked attribute (`[data-x]` selectors only), else null
    closest(s) {
      const m = /^\[([^\]=]+)\]$/.exec(s);
      for (let e = this; e; e = e.parent) if (m && e.attrs[m[1]] !== undefined) return e;
      return null;
    }
    addEventListener(t, fn) { this.handlers[t] = fn; }
    dispatchEvent(ev) { if (this.handlers[ev.type]) this.handlers[ev.type](ev); else if (page.onChange) page.onChange(ev, this); return true; }
    focus() { page.document.activeElement = this; }
    setSelectionRange() {}
    get selectionStart() { return this.value.length; }
    get selectionEnd() { return this.value.length; }
  }
  const page = { listeners, timers, El, fire };
  page.document = {
    body: { tagName: 'BODY' },
    activeElement: null,
    addEventListener: add('document'),
    querySelector: (s) => page.dom.find((e) => e.sel === s || (s.startsWith('[') && s.includes(String(e.attrs['data-k'])))) || null,
    querySelectorAll: () => [],
  };
  page.document.activeElement = page.document.body;
  page.dom = [];
  page.window = { addEventListener: add('window') };
  const ctx = {
    window: page.window, document: page.document, CSS: { escape: (s) => String(s) }, Event: class { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }, setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
  };
  ctx.self = ctx;
  vm.runInNewContext(SRC, ctx);
  page.create = (o) => ctx.window.RunSheetRedraw.create(o);
  return page;
}

describe('redraw.js on a stub window', () => {
  it('does nothing without a window (a browser-free load)', () => {
    const ctx = {};
    ctx.self = ctx;
    assert.doesNotThrow(() => vm.runInNewContext(SRC, ctx));
    assert.strictEqual(ctx.window, undefined);
  });

  it('create() returns the page seam: update, render, focusTo, focusKey, isEcho, drawing, pressing', () => {
    const pg = stub();
    const rd = pg.create({ draw() {} });
    for (const k of ['update', 'render', 'focusTo', 'focusKey', 'isEcho', 'drawing', 'pressing']) assert.strictEqual(typeof rd[k], 'function', k);
    assert.ok(!('drafts' in rd), 'no drafts() reader: nothing used it');
  });

  it('update() runs beforeUpdate then draw once the page is ready, and draws nothing before', () => {
    const pg = stub();
    const order = [];
    let ready = false;
    const rd = pg.create({ ready: () => ready, beforeUpdate: () => order.push('before'), draw: () => order.push('draw') });
    rd.update();
    assert.deepStrictEqual(order, ['before'], 'not ready: the prunes run, nothing is drawn');
    ready = true;
    rd.update();
    assert.deepStrictEqual(order, ['before', 'before', 'draw']);
  });

  it('drawing() is up inside draw, and an update asked for from inside it waits for after', () => {
    const pg = stub();
    let n = 0;
    let rd;
    const seen = [];
    rd = pg.create({ draw() { n++; seen.push(rd.drawing()); if (n === 1) rd.update(); } });
    rd.update();
    assert.deepStrictEqual(seen, [true]);
    assert.strictEqual(rd.drawing(), false);
    assert.strictEqual(pg.timers.length, 1, 'the asked-for redraw is queued, not run inside the draw');
    pg.timers.shift().fn();
    assert.strictEqual(n, 2);
  });

  it('a press holds the redraws until its click; the owed one runs once, after it; afterPress comes last', () => {
    const pg = stub();
    const log = [];
    const part = { afterPress: () => log.push('afterPress') };
    const rd = pg.create({ draw: () => log.push('draw'), parts: [part] });
    pg.fire('document', 'pointerdown', { button: 0 });
    assert.strictEqual(rd.pressing(), true);
    rd.update();
    rd.update();
    assert.deepStrictEqual(log, [], 'nothing drawn while the button is down');
    pg.fire('window', 'click'); // the capture listener ends the press, the bubble one runs what was owed
    assert.strictEqual(rd.pressing(), false);
    assert.deepStrictEqual(log, ['draw', 'afterPress'], 'one redraw for two requests, then afterPress');
  });

  it('a release that never comes is cut off after 2 s; the owed redraw then runs', () => {
    const pg = stub();
    let draws = 0;
    const rd = pg.create({ draw: () => { draws++; } });
    pg.fire('document', 'pointerdown', { button: 0 });
    rd.update();
    const cut = pg.timers.find((t) => t.ms === 2000);
    assert.ok(cut, 'a 2 s cut-off is set');
    cut.fn();
    assert.strictEqual(draws, 1);
    assert.strictEqual(rd.pressing(), false);
  });

  it('a press of another button holds nothing', () => {
    const pg = stub();
    const rd = pg.create({ draw() {} });
    pg.fire('document', 'pointerdown', { button: 2 });
    assert.strictEqual(rd.pressing(), false);
  });

  it('a commit-on-change box commits once: its own change is sent, the browser\'s second is recognised by isEcho', () => {
    const pg = stub();
    const box = new pg.El({ sel: '.cc' }, 'old');
    box.sel = '.cc';
    box.value = 'new';
    pg.dom.push(box);
    pg.document.activeElement = box;
    const changes = [];
    let rd;
    pg.onChange = (ev, el) => { changes.push(el.value); };
    rd = pg.create({ draw() { /* the redraw removes the box, and the browser fires its change */ box.isConnected = false; changes.push(`echo:${rd.isEcho({ target: box })}`); }, commitOnChange: '.cc' });
    rd.update();
    // its own change first (the page's handler sends it), then the draw; the browser's second change reads as an echo
    assert.deepStrictEqual(changes, ['new', 'echo:true']);
    assert.strictEqual(box.dataset.sent, 'new', 'the commit marks the box');
    // a box that is not commit-on-change, or whose words were changed since, is never an echo
    assert.strictEqual(rd.isEcho({ target: box }), false, 'outside a redraw nothing is an echo');
  });

  it('a commit whose change handler redraws is not redrawn a second time', () => {
    const pg = stub();
    const box = new pg.El({}, 'old');
    box.sel = '.cc';
    box.value = 'typed';
    pg.dom.push(box);
    pg.document.activeElement = box;
    let draws = 0;
    let rd;
    pg.onChange = () => rd.update(); // the page's handler sends the write and redraws
    rd = pg.create({ draw: () => { draws++; }, commitOnChange: '.cc' });
    rd.update();
    assert.strictEqual(draws, 1, 'one draw for the change and the update together');
  });

  it('an unchanged commit-on-change box is not committed', () => {
    const pg = stub();
    const box = new pg.El({}, 'same');
    box.sel = '.cc';
    pg.dom.push(box);
    pg.document.activeElement = box;
    let sent = 0;
    pg.onChange = () => { sent++; };
    const rd = pg.create({ draw() {}, commitOnChange: '.cc' });
    rd.update();
    assert.strictEqual(sent, 0);
  });

  it('focusKey names a control by the page\'s attributes, then a part\'s, then its id', () => {
    const pg = stub();
    const rd = pg.create({ draw() {}, focusAttrs: ['data-a'], parts: [{ focusAttrs: ['data-b'] }] });
    assert.strictEqual(rd.focusKey(new pg.El({ 'data-a': 'x' })), '[data-a="x"]');
    assert.strictEqual(rd.focusKey(new pg.El({ 'data-b': 'y' })), '[data-b="y"]');
    assert.strictEqual(rd.focusKey(new pg.El({ id: 'z' })), null, 'getAttribute only: ids are read from el.id');
    const withId = new pg.El({});
    withId.id = 'z';
    assert.strictEqual(rd.focusKey(withId), '#z');
  });

  it('focusKey names a control inside a data-fscope pane with its pane, and one outside any pane plainly', () => {
    const pg = stub();
    const rd = pg.create({ draw() {}, focusAttrs: ['data-a'] });
    const pane = new pg.El({ 'data-fscope': 'cut' });
    const inPane = new pg.El({ 'data-a': 'x' });
    inPane.parent = pane;
    assert.strictEqual(rd.focusKey(inPane), '[data-fscope="cut"] [data-a="x"]');
    const loose = new pg.El({ 'data-a': 'x' });
    loose.parent = new pg.El({});
    assert.strictEqual(rd.focusKey(loose), '[data-a="x"]');
  });
});
