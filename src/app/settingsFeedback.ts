import { cloudText } from '../sync/copy';
import './settingsFeedback.css';

type Tone = 'error' | 'success' | 'info';
let dismiss: (() => void) | undefined;

// Mount in the active modal so the message is above the backdrop and not inert.
export function notifySettings(text: string, tone: Tone = 'info') {
  if (!text) return;
  dismiss?.();
  const host = document.querySelector<HTMLDialogElement>('dialog:modal') ?? document.body;
  const toast = document.createElement('div');
  toast.className = 'settings-toast';
  toast.dataset.tone = tone;
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = tone === 'error' ? '!' : tone === 'success' ? '✓' : 'i';
  const message = document.createElement('span');
  message.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '×';
  close.setAttribute('aria-label', cloudText('close'));
  toast.append(icon, message, close);
  host.append(toast);
  let timer = 0;
  const pause = () => clearTimeout(timer);
  const remove = () => {
    pause();
    host.removeEventListener('close', remove);
    toast.remove();
    if (dismiss === remove) dismiss = undefined;
  };
  const resume = () => {
    if (dismiss !== remove) return;
    pause();
    if (!toast.matches(':hover, :focus-within')) timer = window.setTimeout(remove, tone === 'error' ? 6000 : 3200);
  };
  dismiss = remove;
  close.onclick = remove;
  host.addEventListener('close', remove, { once: true });
  toast.onpointerenter = pause;
  toast.addEventListener('focusin', pause);
  toast.onpointerleave = resume;
  toast.addEventListener('focusout', () => queueMicrotask(resume));
  message.textContent = text;
  resume();
}

export function animateCard(card: HTMLElement, direction = 0) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const transform = direction
    ? `perspective(900px) translateX(${direction * 17}px) rotateY(${direction * 5}deg)`
    : 'translateY(10px) scale(.96)';
  card.animate([{ opacity: .25, transform }, { opacity: 1, transform: 'none' }],
    { duration: direction ? 175 : 215, easing: 'cubic-bezier(.2,.8,.24,1)' });
}

// Keep the modal in the top layer until the exit finishes. Account changes
// can still force an immediate close and must cancel any pending animation.
export function bindCardDismiss(dialog: HTMLDialogElement, isBusy: () => boolean) {
  let exit: Animation | undefined;
  let deadline = 0;
  function dismissCard() {
    if (exit || !dialog.open || isBusy()) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
      dialog.close();
      return;
    }
    exit = dialog.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px) scale(.98)' }],
      { duration: 120, easing: 'ease-in' });
    const animation = exit;
    const finish = () => {
      if (exit !== animation) return;
      clearTimeout(deadline);
      exit = undefined;
      animation.cancel();
      dialog.close();
    };
    // A throttled webview may not deliver a finish event for several frames.
    deadline = window.setTimeout(finish, 180);
    animation.onfinish = finish;
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismissCard();
  });
  dialog.addEventListener('close', () => {
    clearTimeout(deadline);
    exit?.cancel();
    exit = undefined;
  });
  dialog.addEventListener('click', event => {
    if (exit) event.stopImmediatePropagation();
  }, true);
  return dismissCard;
}
