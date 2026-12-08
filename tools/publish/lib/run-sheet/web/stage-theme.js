// The RunSheet's look: dark by default (the approved prototype's stage palette, page-base.css), light when the GM picks it
// with the top bar's toggle (#themeBtn). The choice is kept in this browser under one localStorage key, `stage:theme`
// ('light' or 'dark'); a browser that keeps nothing stays dark. Loaded in <head>, before the page paints, so a light
// choice never flashes dark first. The page's CSP refuses inline script, hence a file of its own.
(function () {
  'use strict';
  const KEY = 'stage:theme';
  const root = document.documentElement;
  const kept = () => { try { return window.localStorage.getItem(KEY); } catch (e) { return null; } };
  const keep = (v) => { try { window.localStorage.setItem(KEY, v); } catch (e) { /* not kept */ } };
  const now = () => (root.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  function apply(mode) {
    if (mode === 'light') root.setAttribute('data-theme', 'light');
    else root.removeAttribute('data-theme');
    const b = document.getElementById('themeBtn');
    if (!b) return;
    const light = mode === 'light';
    b.textContent = light ? '☾' : '☀';
    b.title = light ? 'Dark look' : 'Light look';
    b.setAttribute('aria-label', light ? 'Switch to the dark look' : 'Switch to the light look');
    b.setAttribute('aria-pressed', String(light));
  }
  apply(kept() === 'light' ? 'light' : 'dark');
  function wire() {
    apply(now());
    const b = document.getElementById('themeBtn');
    if (b) b.addEventListener('click', () => { const next = now() === 'light' ? 'dark' : 'light'; keep(next); apply(next); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
  window.StageTheme = { now };
}());
