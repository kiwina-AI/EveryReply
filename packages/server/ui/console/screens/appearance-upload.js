// Turns a chosen picture into the 96 x 96 centre-cropped PNG the bubble uses.
// Refuses anything but PNG or JPEG, and files over 8 MB.
import { t } from '../lib/t.js';

/** @param {File} file @returns {Promise<string>} a PNG data URL */
export async function toSquarePng(file) {
  if (!['image/png', 'image/jpeg'].includes(file.type)) throw new Error(t('console.appearance.bubble.error.type'));
  if (file.size > 8 * 1024 * 1024) throw new Error(t('console.appearance.bubble.error.size'));
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (err) { throw new Error(t('console.appearance.bubble.error.unreadable')); }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 96, 96);
  return canvas.toDataURL('image/png');
}
