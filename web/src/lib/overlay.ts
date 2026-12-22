import { useLayoutEffect, useRef } from 'react';

// Portalled menus consume Escape first. Among dialogs only the top layer
// handles dismissal and tab traversal, even when the palette is open.
export function useOverlay<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !open) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(node.querySelectorAll<HTMLElement>(
      'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]'
    )).filter(el => el.getClientRects().length);
    if (!node.contains(previous)) (node.querySelector<HTMLElement>('[autofocus]') ?? node).focus({preventScroll:true});
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const layers = [...document.querySelectorAll<HTMLElement>('[data-overlay]')];
      const top = layers.sort((a,b) => Number(a.dataset.overlay) - Number(b.dataset.overlay)).at(-1);
      if (top !== node) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss.current();
      } else if (event.key === 'Tab') {
        const items = focusable();
        const active = document.activeElement;
        if (!items.length || active === node || !node.contains(active) ||
          (event.shiftKey ? active === items[0] : active === items.at(-1))) {
          event.preventDefault();
          (event.shiftKey ? items.at(-1) : items[0])?.focus();
        }
      }
    };
    window.addEventListener('keydown', keyDown);
    return () => {
      window.removeEventListener('keydown', keyDown);
      if (previous?.isConnected) previous.focus({preventScroll:true});
    };
  }, [open]);
  return ref;
}

export function exitOverlay(node: HTMLElement | null, done: () => void) {
  if (!node || matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
  if (node.dataset.leaving) return;
  node.dataset.leaving = 'true';
  node.animate([{opacity:1}, {opacity:0, transform:node.tagName === 'ASIDE' ? 'translateX(32px)' : 'translateY(5px)'}],
    {duration:125, easing:'ease-out',fill:'forwards'}).finished.then(() => {
      if (node.isConnected) done();
    }, () => {});
}
