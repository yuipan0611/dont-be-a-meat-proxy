// Pawprint onboarding tour controller. Static asset, no inline code, no network, no audio.
// Without this file the login controls still work; the tour shows step 1 as a still frame.
(() => {
  // The browser keeps #item across the redirect to sign-in, but never sends it
  // to the server. Carry only a board item ID into the team OAuth flow.
  const item = new URLSearchParams(location.hash.slice(1)).get('item');
  if (item && /^[A-Za-z0-9_.:-]{1,160}$/.test(item)) {
    for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="/auth/team-login/"]')) {
      const login = new URL(link.href);
      const target = login.searchParams.get('returnTo');
      if (target && /\/board(?:\?layout=(?:canvas|classic))?$/.test(target)) {
        login.searchParams.set('returnTo', target + '#item=' + item);
        link.href = login.href;
      }
    }
  }
  const tour = document.querySelector<HTMLElement>('[data-pp-tour]');
  if (!tour) return;

  const steps = [...tour.querySelectorAll<HTMLElement>('[data-pp-step]')];
  const scenes = [...tour.querySelectorAll('[data-pp-scene]')];
  const toggle = tour.querySelector<HTMLElement>('[data-pp-toggle]');
  const toggleText = toggle.querySelector('.pp-toggle-text');
  const status = tour.querySelector('[data-pp-status]');
  const join = tour.querySelector('[data-pp-join]');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const STEP_MS = 6500; // keep in step with --pp-dur in the CSS

  // mode: 'playing'  → scene animations and progress bar run;
  //       'paused'   → same animations, frozen in place (resume continues from the same frame);
  //       'still'    → no animation, finished frame (reduced motion, or a step picked by hand).
  let index = 0;
  let mode = reduce.matches ? 'still' : 'playing';
  let timer = 0;
  let timerLeft = STEP_MS;
  let timerStarted = 0;
  let chosen = null; // { scene, buttons } of the last demo decision, reset when the step changes
  let peek = null;   // { scene, panel, hash } of the open demo commit summary

  const say = text => { status.textContent = text; };
  const caption = i => scenes[i].querySelector('.pp-caption b').textContent;

  function restart(el) {
    // Re-adding the class after a reflow restarts its CSS animations from 0%.
    el.classList.remove('is-active');
    void el.offsetWidth;
    el.classList.add('is-active');
  }

  function setJoined(on) {
    const scene = join && join.closest('[data-pp-scene]');
    if (!scene) return;
    scene.classList.toggle('is-joined', on);
    join.setAttribute('aria-pressed', String(on));
  }

  // With reduced motion the CSS progress bar never runs, so a plain timer (pausable) advances instead.
  function runTimer() {
    clearTimeout(timer);
    if (mode !== 'playing' || !reduce.matches) return;
    timerStarted = Date.now();
    timer = setTimeout(next, timerLeft);
  }
  function holdTimer() {
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
    timerLeft = Math.max(0, timerLeft - (Date.now() - timerStarted));
  }

  function paint() {
    tour.classList.toggle('is-animated', mode !== 'still');
    tour.classList.toggle('is-playing', mode === 'playing');
    tour.classList.toggle('is-paused', mode === 'paused');
    const play = mode === 'playing';
    toggleText.textContent = play ? '暫停示範' : '播放示範';
    toggle.setAttribute('aria-label', play ? '暫停操作示範（停在目前畫面）' : '從目前位置繼續播放操作示範');
  }

  function resetChoice() {
    if (!chosen) return;
    chosen.scene.classList.remove('is-chose-approve', 'is-chose-reject');
    chosen.buttons.forEach(b => b.setAttribute('aria-pressed', 'false'));
    chosen = null;
  }

  // Demo commit summary: opened from a version card, the note's citation or the commit chip.
  function setExpanded(scene, hash, on) {
    scene.querySelectorAll(`[data-pp-commit="${hash}"]`).forEach(b => b.setAttribute('aria-expanded', String(on)));
    const card = scene.querySelector(`[data-pp-vcard="${hash}"]`);
    if (card) card.classList.toggle('is-peeked', on);
  }
  function closePeek({ back = false } = {}) {
    if (!peek) return;
    const { scene, panel, hash } = peek;
    peek = null;
    panel.hidden = true;
    scene.classList.remove('is-peeking');
    setExpanded(scene, hash, false);
    if (!back) return;
    // "回版本線": land on the same commit's card in the version line.
    const card = scene.querySelector(`[data-pp-vcard="${hash}"]`);
    const target = (card && card.querySelector('[data-pp-commit]')) || scene.querySelector('[data-pp-commit]');
    if (card) { card.classList.remove('is-returned'); void card.offsetWidth; card.classList.add('is-returned'); }
    if (target) target.focus();
    say(`回到版本線：${card ? card.querySelector('b').textContent + ' ・' : ''}提交 ${hash}。`);
  }
  function openPeek(scene, hash) {
    const panel = scene.querySelector(`[data-pp-peek="${hash}"]`);
    if (!panel) return;
    closePeek();
    holdTimer();
    mode = 'still';
    paint();
    peek = { scene, panel, hash };
    panel.hidden = false;
    scene.classList.add('is-peeking');
    setExpanded(scene, hash, true);
    panel.focus();
    say(`示範提交 ${hash}：${panel.querySelector('.pp-peek-msg').textContent}。按「回版本線」返回。`);
  }

  /** Show step `i` from its first frame (or as a still frame when mode is 'still'). */
  function show(i) {
    index = i;
    setJoined(false);
    resetChoice();
    closePeek();
    // Lets the CSS highlight the chapter/task the current step belongs to.
    const chapter = steps[index].getAttribute('data-pp-chapter');
    if (chapter != null) tour.setAttribute('data-pp-chapter', chapter);
    paint();
    steps.forEach((b, k) => (k === index ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
    scenes.forEach((s, k) => (k === index ? restart(s) : s.classList.remove('is-active')));
    timerLeft = STEP_MS;
    runTimer();
  }

  function next() {
    show((index + 1) % scenes.length);
  }

  // Autoplay clock = the active step's progress bar. Pausing the CSS pauses the clock too.
  tour.addEventListener('animationend', e => {
    if (mode === 'playing' && e.animationName === 'pp-progress') next();
  });

  // Picking a step: go there, stay there as a still frame, wait for the user to press play.
  function select(i, { focus = false } = {}) {
    holdTimer();
    mode = 'still';
    show(i);
    if (focus) steps[i].focus();
    say(`已停在第 ${i + 1} 步：${caption(i)}。按「播放示範」從這一步開頭播放。`);
  }

  steps.forEach((b, i) => {
    b.addEventListener('click', () => select(i));
    b.addEventListener('keydown', e => {
      const last = steps.length - 1;
      const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: last }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      select(Math.max(0, Math.min(last, to)), { focus: true });
    });
  });

  toggle.addEventListener('click', () => {
    if (mode === 'playing') {
      mode = 'paused';            // freeze in place: progress and decoration stop where they are
      holdTimer();
      paint();
      say(`已暫停在第 ${index + 1} 步。`);
    } else if (mode === 'paused') {
      mode = 'playing';           // continue from the same frame
      paint();
      runTimer();
      say(`從第 ${index + 1} 步目前位置繼續播放。`);
    } else {
      mode = 'playing';           // still frame → play this step from its start
      show(index);
      say(`從第 ${index + 1} 步開頭播放。`);
    }
  });

  if (join) {
    join.addEventListener('click', () => {
      // Demo only: flips a class. No request, no invite, no account change.
      const on = join.getAttribute('aria-pressed') !== 'true';
      holdTimer();
      mode = 'still';
      paint();
      setJoined(on);
      say(on ? '示範：隊友已確認加入，範例小組成員變成 2 人。' : '示範已重設：隊友尚未確認加入。');
    });
  }

  // Delegated: task buttons jump to their first step; decision buttons change only the demo picture.
  tour.addEventListener('click', e => {
    const el = e.target && (e.target as Element).closest && (e.target as Element).closest('[data-pp-goto], [data-pp-choice], [data-pp-commit], [data-pp-peek-close]');
    if (!el) return;
    if (el.hasAttribute('data-pp-peek-close')) { closePeek({ back: true }); return; }
    if (el.hasAttribute('data-pp-commit')) {
      const hash = el.getAttribute('data-pp-commit');
      if (peek && peek.hash === hash) closePeek({ back: true });
      else openPeek(el.closest('[data-pp-scene]'), hash);
      return;
    }
    if (el.hasAttribute('data-pp-goto')) {
      const i = Number(el.getAttribute('data-pp-goto'));
      if (steps[i]) select(i);
      return;
    }
    const scene = el.closest('[data-pp-scene]');
    const value = el.getAttribute('data-pp-choice');
    const buttons = [...el.parentElement.querySelectorAll('[data-pp-choice]')];
    const again = el.getAttribute('aria-pressed') === 'true';
    resetChoice();
    holdTimer();
    mode = 'still';
    paint();
    if (again) { say('示範已重設：還沒有人做決定。'); return; }
    scene.classList.add(`is-chose-${value}`);
    el.setAttribute('aria-pressed', 'true');
    chosen = { scene, buttons };
    say(el.getAttribute('data-pp-say'));
  });

  tour.addEventListener('keydown', e => {
    if (e.key === 'Escape' && peek) { e.preventDefault(); closePeek({ back: true }); }
  });

  reduce.addEventListener('change', () => {
    if (reduce.matches && mode !== 'still') { holdTimer(); mode = 'still'; paint(); }
  });

  toggle.hidden = false;
  tour.classList.add('is-ready');
  show(0);
})();
