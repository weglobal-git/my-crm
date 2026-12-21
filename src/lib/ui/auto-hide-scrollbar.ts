/**
 * Global Show-Only-While-Scrolling Scrollbar Controller:
 * Attaches ONE passive capture-phase `scroll` listener on `window` so every scrollable
 * container, textarea, drawer, modal, and Kanban column across the ENTIRE app stays
 * visually clean (transparent thumb) at rest and reveals a sleek thin dark thumb ONLY
 * while the user is actively scrolling that element (auto-hides 750ms after idle).
 */

const SCROLL_IDLE_HIDE_MS = 750;
let isInstalled = false;

export function installAutoHideScrollbars(): void {
  if (isInstalled || typeof window === "undefined") return;
  isInstalled = true;

  const timers = new WeakMap<Element, number>();

  const handleScrollCapture = (event: Event) => {
    const rawTarget = event.target;
    const el =
      rawTarget === document || rawTarget === window
        ? document.documentElement
        : rawTarget instanceof Element
          ? rawTarget
          : null;
    if (!el || el.classList.contains("hide-scrollbar")) return;

    if (el.getAttribute("data-scrolling") !== "true") {
      el.setAttribute("data-scrolling", "true");
    }

    const prevTimer = timers.get(el);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }

    const nextTimer = window.setTimeout(() => {
      el.removeAttribute("data-scrolling");
      timers.delete(el);
    }, SCROLL_IDLE_HIDE_MS);

    timers.set(el, nextTimer);
  };

  window.addEventListener("scroll", handleScrollCapture, {
    capture: true,
    passive: true,
  });
}
