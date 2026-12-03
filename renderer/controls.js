const $ = (id) => document.getElementById(id);
const slider = $('opacity');

function showOpacity() { $('opacityVal').textContent = `${slider.value}%`; }

// Live preview while dragging; the file is only written when the slider is released.
slider.addEventListener('input', () => {
  showOpacity();
  window.controls.setOpacity(Number(slider.value) / 100, false);
});
slider.addEventListener('change', () => window.controls.setOpacity(Number(slider.value) / 100, true));

$('smaller').addEventListener('click', () => window.controls.scaleStep(-0.1));
$('larger').addEventListener('click', () => window.controls.scaleStep(0.1));
$('lock').addEventListener('click', () => window.controls.lock());

window.controls.onState((s) => {
  slider.value = String(Math.round(s.opacity * 100));
  showOpacity();
  $('scaleVal').textContent = `${Math.round(s.scale * 100)}%`;
});

// The window height follows the content (same approach as the overlay).
new ResizeObserver(() => window.controls.height($('bar').offsetHeight)).observe($('bar'));

window.controls.ready();
