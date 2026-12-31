// Which attachment a curated answer's editor shows.

/**
 * The attachment the answer will carry once saved: a file chosen and not yet saved first, then the
 * stored one unless it is to be removed. The attachment area and the preview both show this one.
 */
export function shownAttachment(ed, row) {
  if (ed.staged) return { staged: true, file: { name: ed.staged.name, mime: ed.staged.type, size: ed.staged.size } };
  if (row?.attachment && !ed.remove) return { staged: false, file: row.attachment };
  return null;
}
