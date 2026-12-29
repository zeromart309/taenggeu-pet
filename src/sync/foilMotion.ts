import './foil.css';

export function attachFoil(canvas: HTMLCanvasElement): () => void {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ctx = canvas.getContext('2d')!;
  const print = document.createElement('canvas');
  print.width = canvas.width;
  print.height = canvas.height;
  print.getContext('2d')!.drawImage(canvas, 0, 0);
  let frame = 0;
  let active = false;

  function reset() {
    cancelAnimationFrame(frame);
    if (!active) return;
    active = false;
    canvas.style.removeProperty('--foil-pitch');
    canvas.style.removeProperty('--foil-yaw');
    ctx.drawImage(print, 0, 0);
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
      canvas.style.setProperty('--foil-pitch', (0.5 - vertical) * 15 + 'deg');
      canvas.style.setProperty('--foil-yaw', (horizontal - 0.5) * 17 + 'deg');

      const left = horizontal * print.width;
      const top = vertical * print.height;
      const offset = left * 1.4 + top * .3 - 380;
      const sweep = ctx.createLinearGradient(offset - 280, 0, offset + 300, 290);
      ['#ffffff00', '#ff87b642', '#ae9aff49', '#88ecff55', '#ffffff80', '#fff39660', '#ffbd8038', '#ffffff00']
        .forEach((color, index, colors) => sweep.addColorStop(index / (colors.length - 1), color));
      const light = ctx.createRadialGradient(left, top, 0, left, top, 430);
      light.addColorStop(0, '#ffffff66');
      light.addColorStop(1, '#ffffff00');
      ctx.save();
      ctx.drawImage(print, 0, 0);
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = sweep;
      ctx.fillRect(0, 0, print.width, print.height);
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, print.width, print.height);
      ctx.restore();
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
