(function() {
  var overlay = document.createElement('div');
  overlay.className = 'lightbox-overlay';
  overlay.innerHTML = '<button class="lightbox-close" aria-label="Close">&times;</button>'
    + '<div class="lightbox-map"><img src="" alt=""><img class="lightbox-layer" src="" alt="" hidden></div>';
  document.body.appendChild(overlay);

  var img = overlay.querySelector('.lightbox-map > img');
  var layer = overlay.querySelector('.lightbox-layer');
  var mapBox = overlay.querySelector('.lightbox-map');
  var closeBtn = overlay.querySelector('.lightbox-close');
  // A map opened from a map card pans and zooms; a plain picture does not.
  var view = { s: 1, x: 0, y: 0 };
  var panning = null;
  var justPanned = false;
  var toggle = null;
  var frame = null;

  function paint() {
    mapBox.style.transform = 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.s + ')';
  }
  function resetView() { view = { s: 1, x: 0, y: 0 }; mapBox.style.transform = ''; }

  // A picture with no size of its own (an SVG with only a viewBox) would collapse to nothing in the flex box: it is given
  // the window to fit into instead.
  // Judged by the box it is given with the class off, since a browser may invent a natural size for it. Run when the
  // picture loads, and at once when it is already loaded (a cached one fires no load event we can count on).
  function judgeSize() {
    mapBox.classList.remove('lightbox-unsized');
    if (!img.getAttribute('src') || !overlay.classList.contains('open') || !img.complete) return;
    var r = img.getBoundingClientRect();
    if (!r.width || !r.height) mapBox.classList.add('lightbox-unsized');
  }
  img.addEventListener('load', judgeSize);

  function open(src, alt) {
    mapBox.classList.remove('lightbox-unsized');
    img.src = src;
    img.alt = alt || '';
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    judgeSize();
  }

  function close() {
    overlay.classList.remove('open', 'lightbox-is-map', 'lightbox-is-page');
    document.body.style.overflow = '';
    img.src = '';
    mapBox.classList.remove('lightbox-unsized');
    layer.hidden = true;
    layer.removeAttribute('src');
    img.style.visibility = '';
    if (toggle) { toggle.remove(); toggle = null; }
    if (frame) { frame.remove(); frame = null; }
    resetView();
    if (opener) { opener.focus(); opener = null; }
  }

  // The GM layer (the GM site only: the card carries data-gm-layer only there) lies over the map at the map's own size,
  // or, for a twin, takes its place at that size.
  function addToggle(onChange) {
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'lightbox-gm-toggle';
    toggle.setAttribute('aria-pressed', 'false');
    toggle.textContent = 'GM layer';
    toggle.addEventListener('click', function(e) {
      e.stopPropagation();
      var on = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
      onChange(on);
    });
    overlay.appendChild(toggle);
  }
  function addPictureToggle(kind, src) {
    layer.src = src;
    addToggle(function(on) {
      layer.hidden = !on;
      img.style.visibility = on && kind === 'twin' ? 'hidden' : '';
    });
  }

  var opener = null;
  function openMap(card) {
    // Focus goes back to what opened it: an interactive card's Open link (the card itself takes no focus).
    opener = (card.getAttribute('data-map-interactive') === 'true' && card.querySelector('.map-open')) || card;
    var src = card.getAttribute('data-map-src');
    var title = (card.querySelector('figcaption') || {}).textContent || '';
    resetView();
    mapBox.classList.remove('lightbox-unsized');
    if (card.getAttribute('data-map-interactive') === 'true') {
      // An interactive map is a page of its own: scripts may run in it (three.js from a CDN), but it is an opaque
      // origin, so it can reach nothing of the site's (storage, cookies, the parent page).
      frame = document.createElement('iframe');
      frame.className = 'lightbox-frame';
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.title = title.trim();
      frame.src = src;
      overlay.appendChild(frame);
      overlay.classList.add('lightbox-is-page');
      // The GM layer of an interactive map is the GM half's page: the toggle swaps the frame between the two pages.
      var gmPage = card.getAttribute('data-gm-layer');
      if (gmPage) addToggle(function(on) { frame.src = on ? gmPage : src; });
    } else {
      img.src = src;
      img.alt = title.trim();
      overlay.classList.add('lightbox-is-map');
      var gm = card.getAttribute('data-gm-layer');
      if (gm) addPictureToggle(card.getAttribute('data-gm-kind') === 'overlay' ? 'overlay' : 'twin', gm);
    }
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    judgeSize();
    closeBtn.focus();
  }

  overlay.addEventListener('wheel', function(e) {
    if (!overlay.classList.contains('lightbox-is-map')) return;
    e.preventDefault();
    var next = Math.min(16, Math.max(1, view.s * Math.exp(-e.deltaY * 0.0015)));
    var r = overlay.getBoundingClientRect();
    var px = e.clientX - (r.left + r.width / 2);
    var py = e.clientY - (r.top + r.height / 2);
    var k = next / view.s;
    view = { s: next, x: px - k * (px - view.x), y: py - k * (py - view.y) };
    if (next === 1) { view.x = 0; view.y = 0; }
    paint();
  }, { passive: false });

  overlay.addEventListener('pointerdown', function(e) {
    if (!overlay.classList.contains('lightbox-is-map') || e.button || e.target.closest('button')) return;
    panning = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    justPanned = false;
  });
  overlay.addEventListener('pointermove', function(e) {
    if (!panning || e.pointerId !== panning.id) return;
    var dx = e.clientX - panning.x;
    var dy = e.clientY - panning.y;
    if (!panning.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    panning.moved = true;
    panning.x = e.clientX;
    panning.y = e.clientY;
    view.x += dx;
    view.y += dy;
    paint();
  });
  function endPan(e) {
    if (!panning || e.pointerId !== panning.id) return;
    justPanned = panning.moved;
    panning = null;
  }
  overlay.addEventListener('pointerup', endPan);
  overlay.addEventListener('pointercancel', endPan);

  // An unsized map's img box is the window, with the picture fitted inside it: a click in the empty part of the box is a
  // click on the backdrop.
  function outsideDrawn(e) {
    if (!mapBox.classList.contains('lightbox-unsized') || (e.target !== img && e.target !== layer)) return false;
    if (!img.naturalWidth || !img.naturalHeight) return false;
    var r = img.getBoundingClientRect();
    var a = img.naturalWidth / img.naturalHeight;
    var w = Math.min(r.width, r.height * a);
    var h = w / a;
    var x = r.left + (r.width - w) / 2;
    var y = r.top + (r.height - h) / 2;
    return e.clientX < x || e.clientX > x + w || e.clientY < y || e.clientY > y + h;
  }
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', function(e) {
    if (justPanned) { justPanned = false; return; }
    if (e.target === overlay || outsideDrawn(e)) close();
  });
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && overlay.classList.contains('open')) close();
  });

  // A map card opens its map full screen (pan, zoom; the GM layer on the GM site; an interactive map in a sandboxed frame).
  document.addEventListener('click', function(e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    var card = e.target.closest && e.target.closest('.map-card[data-map-src]');
    if (!card || overlay.contains(e.target)) return;
    e.preventDefault();
    openMap(card);
  });
  // By keyboard too: a picture card takes focus and Enter or Space opens it (an interactive card has its Open link).
  document.querySelectorAll('.map-card[data-map-src]').forEach(function(card) {
    card.style.cursor = 'pointer';
    if (card.getAttribute('data-map-interactive') === 'true') return;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.addEventListener('keydown', function(e) {
      if (e.target !== card || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      openMap(card);
    });
  });

  document.querySelectorAll('.content img:not(.story-figure img):not(.map-card img), .hero-banner-img, .hero-cinematic-img').forEach(function(el) {
    el.style.cursor = 'pointer';
    el.addEventListener('click', function() {
      open(el.src, el.alt);
    });
  });

  // A Story page picture is a link to the full image: with this script on, the link opens the lightbox instead.
  // A click with a modifier key or another button is left to the browser (a new tab or window).
  document.addEventListener('click', function(e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    var a = e.target.closest && e.target.closest('a.story-figure__open');
    if (!a) return;
    e.preventDefault();
    var pic = a.querySelector('img');
    open(a.href, pic ? pic.alt : '');
  });

  window._lightbox = { open: open, close: close, openMap: openMap };
})();
