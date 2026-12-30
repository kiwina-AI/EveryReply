// The rules of a visitor's upload that do not touch the disk: the stored
// filename, and the acknowledgement's language. The model never
// sees an upload; the reply is a fixed sentence promising a person.
import { t } from './strings.js';

export const CAPTION_MAX = 500;
export const SESSION_MAX = 64;
export const NAME_MAX = 80;
export const ACK_RECENT_TURNS = 40;
const HEBREW = /[֐-׿]/;

/**
 * The name a stored file is shown under: control characters removed, slashes to
 * underscores, dot runs collapsed, cut to 80, the sniffed extension.
 * @param {unknown} name @param {string} ext
 */
export function storedFilename(name, ext) {
  let s = String(name ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/[\\/]/g, '_').replace(/\.{2,}/g, '.');
  s = Array.from(s.replace(/^[. ]+|[. ]+$/g, '')).slice(0, NAME_MAX).join('');
  const dot = s.lastIndexOf('.');
  let stem = (dot > 0 ? s.slice(0, dot) : s).replace(/^[. ]+|[. ]+$/g, '');
  if (!stem) stem = 'file';
  return `${stem}.${ext}`;
}

/**
 * The acknowledgement: Hebrew when the sample has a Hebrew letter. The sample is
 * the caption, else this session's questions among the recent turns, else the
 * greeting, else the site's name.
 * @param {{caption:string, sessionQuestions:string[], greeting?:string|null, name?:string|null}} s
 */
export function acknowledgement(s) {
  const sample = [s.caption, s.sessionQuestions.join(' '), s.greeting ?? '', s.name ?? ''].find((x) => typeof x === 'string' && x.trim() !== '') ?? '';
  return t(HEBREW.test(sample) ? 'answer.he.attachment-received' : 'answer.en.attachment-received');
}
