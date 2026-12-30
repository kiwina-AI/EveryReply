// The way to let go of a response whose body will not be read: the
// connection is released at once instead of waiting for the body to drain.

/** Discard a response body without reading it. @param {any} res */
export function discardBody(res) {
  try {
    if (res?.discard) return res.discard();
    const b = res?.body;
    if (b && typeof b.cancel === 'function') b.cancel().catch(() => { /* already closed */ });
    else if (b && typeof b.destroy === 'function') b.destroy();
  } catch { /* the body is already released */ }
}
