const tiltEl = document.getElementById('badge-tilt');
const badgeEl = document.getElementById('zm-badge');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

if (badgeEl) {
  badgeEl.addEventListener('click', () => {
    const flipped = badgeEl.classList.toggle('is-flipped');
    badgeEl.setAttribute('aria-pressed', String(flipped));
  });
}

if (tiltEl && badgeEl) {
  tiltEl.addEventListener('pointermove', (event) => {
    if (reduceMotion.matches || event.pointerType === 'touch') return;
    const rect = tiltEl.getBoundingClientRect();
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    tiltEl.classList.add('is-tracking');
    tiltEl.style.setProperty('--rx', `${(-ny * 7).toFixed(2)}deg`);
    tiltEl.style.setProperty('--ry', `${(nx * 9).toFixed(2)}deg`);
    badgeEl.style.setProperty('--gx', `${((nx + 0.5) * 100).toFixed(1)}%`);
    badgeEl.style.setProperty('--gy', `${((ny + 0.5) * 100).toFixed(1)}%`);
  });

  tiltEl.addEventListener('pointerleave', () => {
    tiltEl.classList.remove('is-tracking');
    tiltEl.style.setProperty('--rx', '0deg');
    tiltEl.style.setProperty('--ry', '0deg');
    badgeEl.style.setProperty('--gx', '28%');
    badgeEl.style.setProperty('--gy', '18%');
  });
}
