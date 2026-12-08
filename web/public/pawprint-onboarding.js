// Pawprint onboarding tour controller. Static asset, no inline code, no network, no audio.
// Without this file the login controls still work; the tour shows step 1 as a still frame.
(() => {
  const tour = document.querySelector('[data-pp-tour]');
  if (!tour) return;

  const steps = [...tour.querySelectorAll('[data-pp-step]')];
  const scenes = [...tour.querySelectorAll('[data-pp-scene]')];
  const toggle = tour.querySelector('[data-pp-toggle]');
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

  /** Show step `i` from its first frame (or as a still frame when mode is 'still'). */
  function show(i) {
    index = i;
    setJoined(false);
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

  reduce.addEventListener('change', () => {
    if (reduce.matches && mode !== 'still') { holdTimer(); mode = 'still'; paint(); }
  });

  toggle.hidden = false;
  tour.classList.add('is-ready');
  show(0);
})();
