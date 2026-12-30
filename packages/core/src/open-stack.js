// The open elements of a document being scanned, by name. An end tag closes the
// nearest open element of its name and every element opened after it; an end tag
// naming no open element costs one lookup, never a walk down the stack, and each
// element is removed at most once, which keeps any document linear.

/** @template {{name:string}} T */
export class OpenStack {
  constructor() {
    /** @type {T[]} */
    this.items = [];
    /** @type {Map<string, number>} */
    this.count = new Map();
  }

  get length() { return this.items.length; }

  /** @returns {T|undefined} */
  top() { return this.items[this.items.length - 1]; }

  /** @param {T} item */
  push(item) {
    this.items.push(item);
    this.count.set(item.name, (this.count.get(item.name) ?? 0) + 1);
  }

  /** Close the nearest open element named name, and every element opened after it. @param {string} name */
  close(name) {
    if (!this.count.get(name)) return;
    for (;;) {
      const item = /** @type {T} */ (this.items.pop());
      this.count.set(item.name, /** @type {number} */ (this.count.get(item.name)) - 1);
      if (item.name === name) return;
    }
  }
}
