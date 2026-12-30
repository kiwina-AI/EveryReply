// Moving focus never moves the page: a panel, dialog or editor opened by the
// operator takes the keyboard where the operator already is.

/** @param {Element|null|undefined} el */
export function focusQuietly(el) {
  /** @type {any} */ (el)?.focus?.({ preventScroll: true });
}
