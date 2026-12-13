/**
 * Reduced-motion check, evaluated at call time so an OS setting change applies
 * without a reload. jsdom has no matchMedia, so a missing API means "full motion".
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Element.animate is missing in jsdom and very old browsers. */
export function canAnimate(el: Element | null | undefined): boolean {
  return Boolean(el && typeof (el as HTMLElement).animate === "function");
}
