// nekonode /welcome relay demo: drop-in replacement for /welcome.js (same markup, same manual steps),
// plus an autoplay that walks handoff → verify and stops where a person has to decide.
// Static asset: no inline code, no network, no storage. Without it the page shows the first panel.
(() => {
  const demo = document.querySelector<HTMLElement>('.relay');
  if (!demo) return;

  const steps = [...demo.querySelectorAll<HTMLElement>('[data-relay-step]')];
  const panels = [...demo.querySelectorAll<HTMLElement>('[data-relay-panel]')];
  const next = demo.querySelector('[data-relay-next]');
  const content = demo.querySelector('.relay-content');
  const progress = demo.querySelector<HTMLElement>('.relay-progress');
  const bars = progress ? [...progress.children] as HTMLElement[] : [];
  // The footer link is the manual path; at the end it goes back to scene 1 by hand (the header button replays).
  const nextLabels = ['看兩個版本', '輪到你決定', '回第一幕'];
  const DECIDE = steps.length - 1;
  const STEP_MS = 5200; // keep in step with --relay-ms in welcome-relay.css
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  // mode: 'playing' → the current step's progress bar runs and advances the demo;
  //       'paused'  → frozen in place by the visitor; resuming continues from the same point;
  //       'waiting' → autoplay reached the decision and stopped there for the visitor;
  //       'still'   → no autoplay (a step picked by hand, or reduced motion).
  // Separately, `away` holds playback while the tab is hidden or the demo is scrolled out of view,
  // so nothing advances unseen; it resumes from the same point when the demo is back.
  let current = 0;
  let mode = reduce.matches ? 'still' : 'playing';
  const io = 'IntersectionObserver' in window;
  const away = { hidden: document.hidden, offscreen: io, controlOff: io };
  let timer = 0;
  let timerLeft = STEP_MS;
  let timerStarted = 0;

  // ── Injected controls (only when this script runs, so a no-JS page has no dead buttons) ──
  // Play/pause sits in the header, next to 互動示範, so it is on screen whenever the show is;
  // the progress bars stay in the footer.
  const header = demo.querySelector('.relay-header');
  const tools = document.createElement('div');
  tools.className = 'relay-head-tools';
  const badge = header && header.querySelector('.simulation');
  if (badge) {
    badge.replaceWith(tools);
    tools.append(badge);
  } else if (header) {
    header.append(tools);
  }
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'relay-toggle';
  toggle.innerHTML = '<span class="relay-toggle-icon" aria-hidden="true"></span><span class="relay-toggle-text"></span>';
  const toggleText = toggle.querySelector('.relay-toggle-text');
  (header ? tools : next.parentElement).append(toggle);

  const decidePanel = panels[DECIDE];
  const choice = document.createElement('div');
  choice.className = 'relay-choice';
  choice.setAttribute('role', 'group');
  choice.setAttribute('aria-label', '選擇發布時段（示範）');
  choice.innerHTML = '<button type="button" data-relay-choice="now" aria-pressed="false">選 A 版</button>'
    + '<button type="button" data-relay-choice="later" aria-pressed="false">選 B 版</button>';
  const result = document.createElement('p');
  result.className = 'relay-choice-result';
  result.setAttribute('role', 'status');
  decidePanel.querySelector('p').after(choice, result);
  const RESULTS = {
    now: '示範：你選了「A 版」。決定記在白板這筆交接旁，簡報 Agent 接著改定稿。',
    later: '示範：你選了「B 版」。決定記在白板這筆交接旁，簡報 Agent 接著改定稿。',
  };

  // ── Clock ──
  // Normally the clock is the CSS fill of the current progress bar (pausing the CSS pauses it).
  // With reduced motion there is no fill animation, so a pausable timer advances instead.
  const running = () => mode === 'playing' && !away.hidden && !away.offscreen && !away.controlOff;

  function runTimer() {
    clearTimeout(timer);
    timer = 0;
    if (!running() || !reduce.matches) return;
    timerStarted = Date.now();
    timer = setTimeout(advance, timerLeft);
  }
  function holdTimer() {
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
    timerLeft = Math.max(0, timerLeft - (Date.now() - timerStarted));
  }

  function paint() {
    demo.classList.add('is-enhanced');
    demo.classList.toggle('is-autoplay', mode === 'playing' || mode === 'paused');
    demo.classList.toggle('is-running', running());
    demo.classList.toggle('is-waiting', mode === 'waiting');
    const label = { playing: '暫停', paused: '繼續播放', waiting: '自動重播', still: '自動播放' }[mode];
    const aria = {
      playing: '暫停交接示範（停在目前位置）',
      paused: '從目前位置繼續播放交接示範',
      waiting: '從第一幕重新播放交接示範',
      still: current === DECIDE ? '從第一幕自動播放交接示範' : '從這一幕自動播放交接示範',
    }[mode];
    toggleText.textContent = label;
    toggle.setAttribute('aria-label', aria);
    toggle.dataset.state = mode;
    // Autoplay should not read every panel aloud; manual changes are still announced.
    content.setAttribute('aria-live', mode === 'playing' ? 'off' : 'polite');
    bars.forEach((bar, k) => {
      bar.classList.toggle('is-done', k < current || (k === current && current === DECIDE));
      bar.classList.toggle('is-current', k === current && current !== DECIDE);
    });
  }

  function resetChoice() {
    for (const b of choice.children) b.setAttribute('aria-pressed', 'false');
    result.textContent = '';
    decidePanel.classList.remove('is-decided');
  }

  /** Show step `index`; `force` restarts the step even if it is already showing. */
  function show(index, { force = false } = {}) {
    if (current === index && !force) return;
    current = index;
    const name = steps[index].dataset.relayStep;
    for (const step of steps) step.setAttribute('aria-pressed', String(step.dataset.relayStep === name));
    for (const panel of panels) panel.hidden = panel.dataset.relayPanel !== name;
    demo.dataset.step = String(index + 1);
    next.firstChild.textContent = nextLabels[index] + ' ';
    if (index !== DECIDE) resetChoice();
    // Restart the current bar's fill from 0 even when the same element stays current.
    const bar = bars[index];
    if (bar) { bar.classList.remove('is-current'); void bar.offsetWidth; }
    timerLeft = STEP_MS;
    demo.classList.remove('pulse');
    requestAnimationFrame(() => demo.classList.add('pulse'));
  }

  function advance() {
    if (!running()) return;
    if (current + 1 >= DECIDE) {
      show(DECIDE);
      mode = 'waiting';          // a person decides here: autoplay ends and waits
    } else {
      show(current + 1);
    }
    paint();
    runTimer();
  }

  if (progress) {
    progress.addEventListener('animationend', e => {
      if (e.animationName === 'relay-fill') advance();
    });
  }

  function manual(index) {
    holdTimer();
    mode = 'still';
    show(index);
    paint();
  }

  for (const [index, step] of steps.entries()) step.addEventListener('click', () => manual(index));
  next.addEventListener('click', () => manual((current + 1) % steps.length));

  toggle.addEventListener('click', () => {
    if (mode === 'playing') {
      mode = 'paused';
      holdTimer();
    } else if (mode === 'paused') {
      mode = 'playing';
    } else {
      // still / waiting → play; from the decision it starts over, otherwise from this step's start.
      mode = 'playing';
      show(current === DECIDE ? 0 : current, { force: true });
    }
    paint();
    runTimer();
  });

  choice.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-relay-choice]');
    if (!b) return;
    const again = b.getAttribute('aria-pressed') === 'true';
    resetChoice();
    holdTimer();
    mode = 'still';
    paint();
    if (again) return;
    b.setAttribute('aria-pressed', 'true');
    decidePanel.classList.add('is-decided');
    result.textContent = RESULTS[b.dataset.relayChoice];
  });

  // ── Never advance unseen ──
  function setAway(key, value) {
    if (away[key] === value) return;
    if (value) holdTimer();
    away[key] = value;
    paint();
    runTimer();
  }
  document.addEventListener('visibilitychange', () => setAway('hidden', document.hidden));
  if ('IntersectionObserver' in window) {
    // "In view" = the demo reaches the middle half of the screen. (isIntersecting alone turns true at
    // the first visible pixel, which would start the show while it is still below the fold.)
    new IntersectionObserver(([entry]) => setAway('offscreen', !entry.isIntersecting),
      { rootMargin: '-25% 0px -25% 0px', threshold: 0 }).observe(demo);
    // …and the pause button itself must be fully on screen, so nobody watches a show they cannot stop.
    new IntersectionObserver(([entry]) => setAway('controlOff', entry.intersectionRatio < 0.99),
      { threshold: [0, 0.99] }).observe(toggle);
  }
  reduce.addEventListener('change', () => {
    if (reduce.matches && (mode === 'playing' || mode === 'paused')) { holdTimer(); mode = 'still'; paint(); }
  });

  paint();
  runTimer();
})();
