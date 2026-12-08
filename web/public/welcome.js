const demo = document.querySelector('.relay');
const steps = [...demo.querySelectorAll('[data-relay-step]')];
const panels = [...demo.querySelectorAll('[data-relay-panel]')];
const next = demo.querySelector('[data-relay-next]');
const nextLabels = ['看驗收結果', '輪到你決定', '從頭再看'];
let current = 0;

function show(index) {
  if (current === index) return;
  current = index;
  const name = steps[index].dataset.relayStep;
  for (const step of steps) step.setAttribute('aria-pressed', String(step.dataset.relayStep === name));
  for (const panel of panels) panel.hidden = panel.dataset.relayPanel !== name;
  demo.dataset.step = String(index + 1);
  next.firstChild.textContent = nextLabels[index] + ' ';
  demo.classList.remove('pulse');
  requestAnimationFrame(() => demo.classList.add('pulse'));
}

for (const [index, step] of steps.entries()) step.addEventListener('click', () => show(index));
next.addEventListener('click', () => show((current + 1) % steps.length));
