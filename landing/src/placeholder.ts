const TYPE_MS = 45;
const ERASE_MS = 18;
const HOLD_MS = 1800;
const SWAP_MS = 3000;

/**
 * Cycles the input's placeholder through texts, typing each one out and erasing it. It waits while the
 * person is typing or the input has focus, and only swaps whole texts when they prefer reduced motion.
 * Returns a function that stops it.
 */
export function rotatePlaceholder(input: HTMLInputElement, texts: readonly string[], win: Window): () => void {
  if (texts.length === 0) return () => undefined;
  input.placeholder = texts[0];
  if (texts.length === 1) return () => undefined;

  let stopped = false;
  let timer: number | undefined;
  const schedule = (fn: () => void, ms: number) => {
    timer = win.setTimeout(() => {
      if (!stopped) fn();
    }, ms);
  };
  const busy = () => input.value !== '' || win.document.activeElement === input;

  if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    let index = 0;
    const swap = () => {
      if (!busy()) {
        index = (index + 1) % texts.length;
        input.placeholder = texts[index];
      }
      schedule(swap, SWAP_MS);
    };
    schedule(swap, SWAP_MS);
  } else {
    let index = 0;
    let shown = texts[0].length;
    let erasing = true;
    const step = () => {
      if (busy()) {
        input.placeholder = texts[index];
        shown = texts[index].length;
        erasing = true;
        schedule(step, HOLD_MS);
        return;
      }
      if (erasing) {
        shown -= 1;
        if (shown <= 0) {
          erasing = false;
          index = (index + 1) % texts.length;
          shown = 0;
        }
      } else {
        shown += 1;
        if (shown >= texts[index].length) {
          erasing = true;
          input.placeholder = texts[index];
          schedule(step, HOLD_MS);
          return;
        }
      }
      input.placeholder = texts[index].slice(0, shown) || ' ';
      schedule(step, erasing ? ERASE_MS : TYPE_MS);
    };
    schedule(step, HOLD_MS);
  }

  return () => {
    stopped = true;
    if (timer !== undefined) win.clearTimeout(timer);
  };
}
