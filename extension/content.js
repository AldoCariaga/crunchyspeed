// CrunchySpeed for desktop Chrome: a playback-speed menu for the Crunchyroll web player, whose
// own menu stops at 1x.
//  - speed button in the player's control bar, in place of the player's own (hidden) one
//  - keyboard shortcuts: ] faster, [ slower (0.25 steps), \ back to 1x
//  - the speed is saved in chrome.storage.sync and kept across episodes, tabs and restarts
// Runs at document start in every *.crunchyroll.com frame. Content scripts share the DOM
// (including <video> elements) with the page, but not its JavaScript.
(() => {
  // The player's own 0.5x–1x, plus 1.25x–2x.
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const MIN = SPEEDS[0], MAX = SPEEDS[SPEEDS.length - 1], STEP = 0.25;
  const DEFAULT_RATE = 1.5;
  const KEYS = { ']': 1, '[': -1, '\\': 0 }; // step up / step down / reset to 1x

  const ROOT = '[data-testid="player-controls-root"]';
  const STACK = '[data-testid="bottom-right-controls-stack"]';
  const NATIVE_BTN = '[data-testid="playback-speed-button"]';

  // null until the saved speed is loaded; until then the player is left alone.
  let rate = null;

  const $ = (sel) => document.querySelector(sel);
  const label = (r) => r + 'x';
  const videos = () => Array.from(document.getElementsByTagName('video'));
  const round = (r) => Math.round(r * 100) / 100;
  const validRate = (r) => typeof r === 'number' && r >= 0.25 && r <= 4;

  function mainVideo() {
    let best = null, bestArea = 0;
    for (const v of videos()) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) { best = v; bestArea = area; }
    }
    return best;
  }

  /* ------------------------------------------------------------------------------------------
   * Page styles
   * ------------------------------------------------------------------------------------------ */

  const style = document.createElement('style');
  style.textContent =
    // Our menu lives inside this element; keep its z-index local so the site header stays on top.
    ROOT + ' { isolation: isolate; }\n' +
    // The player's own speed button (max 1x) is replaced by ours...
    NATIVE_BTN + ' { display: none !important; }\n' +
    // ...and so is its wrapper (the stack's direct child), so no empty slot is left behind, but
    // only when the wrapper holds no other control.
    STACK + ' > :has(' + NATIVE_BTN + ')' +
    ':not(:has(:is(button, [role="button"]):not(' + NATIVE_BTN + ', ' + NATIVE_BTN + ' *)))' +
    ' { display: none !important; }';
  (document.head || document.documentElement).appendChild(style);

  /* ------------------------------------------------------------------------------------------
   * Playback speed
   * ------------------------------------------------------------------------------------------ */

  // The player resets the speed on new episodes, ads and seeks, so keep enforcing it.
  function applyRate() {
    if (rate === null) return;
    for (const v of videos()) {
      if (v.defaultPlaybackRate !== rate) v.defaultPlaybackRate = rate;
      if (v.playbackRate !== rate) v.playbackRate = rate;
    }
  }

  function setRate(r, { toast = false } = {}) {
    rate = round(r);
    applyRate();
    refreshUi();
    save();
    if (toast) showToast();
  }

  // Next step up or down from the current speed. A speed between steps (e.g. 1.1x) goes to the
  // nearest step in that direction.
  function stepRate(dir) {
    const cur = rate ?? 1;
    const next = dir > 0
      ? Math.floor(cur / STEP + 1e-9) * STEP + STEP
      : Math.ceil(cur / STEP - 1e-9) * STEP - STEP;
    return Math.min(MAX, Math.max(MIN, round(next)));
  }

  // Storage writes are rate-limited (chrome.storage.sync allows about 2 per second), so holding
  // a shortcut key down saves only the speed it ends on.
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { chrome.storage.sync.set({ rate }); } catch (_) { /* extension reloaded: context gone */ }
    }, 400);
  }

  try {
    chrome.storage.sync.get({ rate: DEFAULT_RATE }, (items) => {
      if (rate !== null) return; // already picked before storage answered
      rate = validRate(items.rate) ? items.rate : DEFAULT_RATE;
      applyRate();
      refreshUi();
    });
    // A speed picked in another tab or frame.
    chrome.storage.onChanged.addListener((changes, area) => {
      const r = area === 'sync' && changes.rate && changes.rate.newValue;
      if (!validRate(r) || r === rate) return;
      rate = r;
      applyRate();
      refreshUi();
    });
  } catch (_) {}

  // Crunchyroll's own speed button is normally hidden (see the style above), but that CSS can
  // miss if the site renames its test ids.
  function nativeSpeedButtonShown() {
    const b = $(NATIVE_BTN);
    return !!b && b.getClientRects().length > 0;
  }

  // When the user last clicked or pressed a key outside our UI (see noteGesture).
  const GESTURE_MS = 500;
  let lastGestureAt = -Infinity;

  // A speed change that isn't ours is usually the player resetting itself (new episode, ad,
  // seek) and gets undone. A change the user made some other way is adopted (and saved)
  // instead: one that follows right after a click or key press (a settings submenu, another
  // extension's shortcut), or any pick while the player's own speed button is showing.
  // 1x is what the player resets to, so it is always undone; use our menu or \ to choose 1x.
  function isDeliberate(r) {
    if (r === 1 || !validRate(r)) return false;
    return performance.now() - lastGestureAt < GESTURE_MS || nativeSpeedButtonShown();
  }

  // If something puts its own rate back every time we undo it (the player, or another speed
  // extension), the two would bounce ratechange events back and forth. Undo at most a few
  // times per second from events; the 500 ms tick keeps enforcing our rate after that.
  const MAX_REVERTS_PER_SEC = 5;
  let revertsSince = 0, reverts = 0;
  function revertRate() {
    if (videos().every((v) => v.playbackRate === rate && v.defaultPlaybackRate === rate)) return;
    const now = performance.now();
    if (now - revertsSince > 1000) { revertsSince = now; reverts = 0; }
    if (++reverts <= MAX_REVERTS_PER_SEC) applyRate();
  }

  function onRateChange(e) {
    if (rate === null) return;
    const r = e.target.playbackRate;
    if (r !== rate && isDeliberate(r)) setRate(r);
    else revertRate();
  }

  /* ------------------------------------------------------------------------------------------
   * Our UI: speed button (in the control bar), its menu and a speed toast (over the video)
   * ------------------------------------------------------------------------------------------ */

  let btnHost = null, btn = null, menuHost = null, menu = null, toastHost = null, toast = null;

  // Keep clicks on our UI away from the player (a click on the video area toggles play/pause).
  // Mouse moves still go through, so the player keeps its controls shown while we're used.
  function isolateEvents(el) {
    for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup']) {
      el.addEventListener(type, (e) => e.stopPropagation());
    }
  }

  function build() {
    btnHost = document.createElement('div');
    btnHost.style.cssText = 'display:flex;align-items:center;justify-content:center;';
    let shadow = btnHost.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        button { all: unset; box-sizing: border-box; display: flex; align-items: center; justify-content: center;
                 width: var(--size, 44px); height: var(--size, 44px); border-radius: 4px; cursor: pointer;
                 user-select: none; white-space: nowrap; }
        button:hover, button.open { color: #fff; background: rgba(255,255,255,.12); }
        button:focus-visible { outline: 2px solid #f47521; }
      </style>
      <button aria-label="Playback speed" aria-haspopup="menu" aria-expanded="false"></button>`;
    btn = shadow.querySelector('button');
    btn.addEventListener('click', () => (menu.classList.contains('open') ? closeMenu() : openMenu()));
    isolateEvents(btnHost);

    menuHost = document.createElement('div');
    menuHost.style.cssText = 'position:absolute;z-index:2147483647;';
    shadow = menuHost.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        .menu { display: none; flex-direction: column; min-width: 164px; max-height: var(--max, 70vh);
                overflow-y: auto; padding: 6px 0; background: #23252b; border-radius: 8px;
                box-shadow: 0 8px 24px rgba(0,0,0,.5); color: #dadada;
                font: 400 14px/1 Lato, "Helvetica Neue", system-ui, sans-serif; }
        .menu.open { display: flex; }
        .title { padding: 12px 16px 10px; color: #fff; font-weight: 700; font-size: 15px; }
        button { all: unset; box-sizing: border-box; display: flex; justify-content: space-between;
                 align-items: center; gap: 16px; padding: 11px 16px; cursor: pointer; }
        button:hover, button:focus-visible { color: #fff; background: rgba(255,255,255,.08); }
        button.on { color: #fff; font-weight: 700; }
        button.on::after { content: "\\2713"; color: #f47521; }
      </style>
      <div class="menu" role="menu"><div class="title">Playback Speed</div></div>`;
    menu = shadow.querySelector('.menu');
    for (const s of SPEEDS) menu.appendChild(makeSpeedOption(s));
    isolateEvents(menuHost);

    toastHost = document.createElement('div');
    toastHost.style.cssText = 'position:absolute;inset:0;z-index:2147483646;pointer-events:none;';
    shadow = toastHost.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        .t { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); padding: 12px 20px;
             border-radius: 999px; color: #fff; background: rgba(0,0,0,.65);
             font: 700 22px/1 Lato, "Helvetica Neue", system-ui, sans-serif; opacity: 0; transition: opacity .2s; }
        .t.on { opacity: 1; }
      </style>
      <div class="t"></div>`;
    toast = shadow.querySelector('.t');

    refreshUi();
  }

  function makeSpeedOption(s) {
    const opt = document.createElement('button');
    opt.className = 'opt';
    opt.setAttribute('role', 'menuitemradio');
    opt.textContent = label(s);
    opt.dataset.speed = String(s);
    opt.addEventListener('click', () => { setRate(Number(opt.dataset.speed)); closeMenu(); });
    return opt;
  }

  function refreshUi() {
    if (!btn) return;
    const shown = rate ?? (mainVideo() || {}).playbackRate ?? 1;
    btn.textContent = label(shown);
    // A speed set some other way (e.g. 1.1x) isn't one of ours: list it as an extra option, in
    // order, so the current speed is marked.
    let extra = menu.querySelector('.opt.extra');
    if (SPEEDS.includes(shown)) {
      if (extra) extra.remove();
    } else {
      if (!extra) { extra = makeSpeedOption(shown); extra.classList.add('extra'); }
      extra.textContent = label(shown);
      extra.dataset.speed = String(shown);
      const next = Array.from(menu.querySelectorAll('.opt')).find((o) => o !== extra && Number(o.dataset.speed) > shown);
      menu.insertBefore(extra, next || null);
    }
    for (const opt of menu.querySelectorAll('.opt')) {
      const on = Number(opt.dataset.speed) === shown;
      opt.classList.toggle('on', on);
      opt.setAttribute('aria-checked', String(on));
    }
  }

  // The menu opens above our button, inside the controls root (so the player counts the mouse
  // as still over it and doesn't hide its controls).
  function placeMenu() {
    const root = menuHost.parentElement;
    if (!root || !btnHost.isConnected) return;
    const rr = root.getBoundingClientRect(), br = btnHost.getBoundingClientRect();
    menuHost.style.right = Math.max(8, Math.round(rr.right - br.right)) + 'px';
    menuHost.style.bottom = Math.max(8, Math.round(rr.bottom - br.top + 8)) + 'px';
    menuHost.style.setProperty('--max', Math.max(120, Math.round(br.top - rr.top - 16)) + 'px');
  }

  function openMenu() {
    placeMenu();
    menu.classList.add('open');
    btn.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
  }
  function closeMenu() {
    if (!menu) return;
    menu.classList.remove('open');
    btn.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  }

  let toastTimer = 0;
  function showToast() {
    if (!toast || !toastHost.isConnected) return;
    toast.textContent = label(rate);
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('on'), 700);
  }

  // Our button goes where the player's own speed button was, in the control bar's right-hand
  // stack; the menu and toast go in the controls root. React may re-create these elements (e.g.
  // on episode change), so the periodic tick re-mounts.
  function mount() {
    const root = $(ROOT), stack = $(STACK);
    if (!root || !stack || !mainVideo()) {
      if (btnHost) { closeMenu(); btnHost.remove(); menuHost.remove(); toastHost.remove(); }
      return;
    }
    if (!btnHost) build();

    const native = $(NATIVE_BTN);
    const slot = native && native.closest(STACK + ' > *');
    if (slot && slot.parentNode === stack) {
      if (btnHost.parentNode !== stack || btnHost.nextSibling !== slot) stack.insertBefore(btnHost, slot);
    } else if (btnHost.parentNode !== stack) {
      stack.insertBefore(btnHost, stack.lastElementChild); // before fullscreen, normally the last
    }
    if (menuHost.parentNode !== root) root.appendChild(menuHost);
    if (toastHost.parentNode !== root) root.appendChild(toastHost);

    // Look like the neighbouring buttons: their size, the player's own speed button's text style.
    const ref = Array.from(stack.querySelectorAll('button')).find((b) => b.getClientRects().length > 0);
    if (ref) btnHost.style.setProperty('--size', Math.round(ref.getBoundingClientRect().height) + 'px');
    const text = getComputedStyle(native || ref || stack);
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'color']) {
      if (btnHost.style[p] !== text[p]) btnHost.style[p] = text[p];
    }

    if (menu.classList.contains('open')) placeMenu();
  }

  /* ------------------------------------------------------------------------------------------
   * Wiring
   * ------------------------------------------------------------------------------------------ */

  // Media events don't bubble, but capture-phase listeners on document still see them.
  document.addEventListener('ratechange', onRateChange, true);
  document.addEventListener('loadedmetadata', applyRate, true);
  document.addEventListener('play', applyRate, true);

  // Clicks and keys on our own UI are not someone else's speed change.
  function noteGesture(e) {
    const path = e.composedPath();
    if (btnHost && (path.includes(btnHost) || path.includes(menuHost))) return;
    lastGestureAt = performance.now();
  }
  for (const type of ['pointerdown', 'click', 'keydown']) document.addEventListener(type, noteGesture, true);

  // Click outside closes the menu.
  document.addEventListener('pointerdown', (e) => {
    if (!btnHost) return;
    const path = e.composedPath();
    if (!path.includes(btnHost) && !path.includes(menuHost)) closeMenu();
  }, true);

  function isTyping(e) {
    const t = e.composedPath()[0];
    return !!t && t.nodeType === 1 &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu && menu.classList.contains('open')) { closeMenu(); return; }
    if (!(e.key in KEYS) || e.ctrlKey || e.metaKey || e.altKey || isTyping(e) || !mainVideo()) return;
    e.preventDefault();
    e.stopPropagation();
    const dir = KEYS[e.key];
    setRate(dir === 0 ? 1 : stepRate(dir), { toast: true });
  }, true);

  document.addEventListener('fullscreenchange', mount);
  addEventListener('resize', mount);
  setInterval(() => { applyRate(); mount(); }, 500);
})();
