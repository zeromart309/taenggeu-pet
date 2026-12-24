const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let liveBursts = 0;

export function emojiSpan(char: string, className = 'emoji') {
  const span = document.createElement('span');
  span.className = className;
  span.setAttribute('aria-hidden', 'true');
  span.textContent = char;
  return span;
}

/** Lightweight one-shot emoji confetti anchored to viewport coordinates. */
export function burstEmojis(x: number, y: number, chars: string[], count = 12) {
  if (reducedMotion.matches || document.hidden) return;
  const room = Math.max(0, 90 - liveBursts);
  const total = Math.min(count, room);
  for (let i = 0; i < total; i++) {
    const node = document.createElement('span');
    node.className = 'fx-emoji';
    node.setAttribute('aria-hidden', 'true');
    node.textContent = chars[i % chars.length];
    const size = 15 + Math.random() * 11;
    node.style.cssText = `left:${x}px;top:${y}px;font-size:${size}px`;
    document.body.append(node);
    liveBursts++;
    const angle = (Math.PI * 2 * i) / total + (Math.random() - .5) * .6;
    const distance = 48 + Math.random() * 78;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance - 28;
    const spin = (Math.random() - .5) * 160;
    const animation = node.animate([
      { transform: 'translate(-50%, -50%) scale(.5) rotate(0deg)', opacity: 0 },
      { transform: `translate(calc(-50% + ${dx * .45}px), calc(-50% + ${dy * .6}px)) scale(1.1) rotate(${spin * .4}deg)`, opacity: 1, offset: .22 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 96}px)) scale(.85) rotate(${spin}deg)`, opacity: 0 },
    ], { duration: 950 + Math.random() * 450, easing: 'cubic-bezier(.2,.7,.3,1)' });
    animation.onfinish = () => { node.remove(); liveBursts--; };
  }
}

export function burstAtElement(target: Element, chars: string[], count = 12) {
  const box = target.getBoundingClientRect();
  burstEmojis(box.left + box.width / 2, box.top + box.height / 2, chars, count);
}

/** Floating pill button for long pages (privacy, feedback). */
export function mountBackToTop(label: () => string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'to-top';
  button.hidden = true;
  button.append(emojiSpan('🎈', 'to-top-icon'));
  document.body.append(button);
  const onScroll = () => { button.hidden = window.scrollY <= 520; };
  button.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  });
  window.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    button.setAttribute('aria-label', label());
    button.title = label();
  };
}
