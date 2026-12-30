// Native <dialog> elements opened with showModal() whenever state says they
// are open, and closed when it says they are not. The browser supplies the
// focus trap, the inert background and Escape.
import { ref } from '../lib/lit.js';

/**
 * A ref directive keeping a dialog's open state equal to `open`.
 * @param {boolean} open @param {(el: HTMLDialogElement) => void} [onOpen]
 */
export function modal(open, onOpen) {
  return ref((el) => {
    if (!(el instanceof HTMLDialogElement)) return;
    if (open && !el.open) { el.showModal(); if (onOpen) onOpen(el); }
    if (!open && el.open) el.close();
  });
}
