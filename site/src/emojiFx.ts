const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
import { emojiSpan } from '../../src/emojiFx';
export { burstAtElement, burstEmojis, emojiSpan } from '../../src/emojiFx';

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
