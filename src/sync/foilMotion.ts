import './foil.css';

export function attachFoil(canvas: HTMLCanvasElement): () => void {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let active = false;

  function reset() {
    cancelAnimationFrame(frame);
    if (!active) return;
    active = false;
    canvas.style.removeProperty('--foil-pitch');
    canvas.style.removeProperty('--foil-yaw');
  }

  function move(event: PointerEvent) {
    if (motion.matches || event.pointerType === 'touch') return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      active = true;
      const horizontal = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
      const vertical = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height));
      canvas.style.setProperty('--foil-pitch', (0.5 - vertical) * 6 + 'deg');
      canvas.style.setProperty('--foil-yaw', (horizontal - 0.5) * 7 + 'deg');

    });
  }

  canvas.classList.add('passport-foil');
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', reset);
  canvas.addEventListener('pointercancel', reset);
  motion.addEventListener('change', reset);
  window.addEventListener('blur', reset);
  return () => {
    reset();
    canvas.classList.remove('passport-foil');
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerleave', reset);
    canvas.removeEventListener('pointercancel', reset);
    motion.removeEventListener('change', reset);
    window.removeEventListener('blur', reset);
  };
}
