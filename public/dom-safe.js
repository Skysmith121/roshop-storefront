// RoShop StoreFront — null-safe DOM helpers for the marketplace / landing page.
// A mount point that is missing from the page is reported by its exact selector instead of the raw
// "Cannot read properties of null (reading 'replaceChildren')" error.
import { nodesOnly } from "./core.js";

export class MissingMountError extends Error {
  constructor(selector) {
    super(`The page is missing its "${selector}" container. Reload the page; if this keeps happening, tell support that "${selector}" is missing.`);
    this.name = "MissingMountError";
    this.selector = selector;
  }
}

/** Resolves a selector (or passes an element through). Returns null when the container is absent. */
export const mountPoint = target => (typeof target === "string" ? document.querySelector(target) : target) || null;

/**
 * replaceChildren that never runs on null.
 * - optional: false (default) -> throws MissingMountError naming the selector, which the router shows with "Try again".
 * - optional: true            -> logs the selector with console.warn and returns false, so a nicety (e.g. the section links) never blocks the page.
 * Returns true when the children were replaced.
 */
export function setChildren(target, nodes = [], { optional = false } = {}) {
  const el = mountPoint(target);
  if (!el) {
    const sel = typeof target === "string" ? target : "(unnamed element)";
    if (optional) { console.warn(`[marketplace] optional container "${sel}" is missing; skipped.`); return false; }
    throw new MissingMountError(sel);
  }
  el.replaceChildren(...nodesOnly([nodes]));
  return true;
}
