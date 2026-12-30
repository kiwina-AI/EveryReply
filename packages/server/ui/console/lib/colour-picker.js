// Coloris on #accenthex: alpha off, hex, close
// button, the accent options as swatches, labels from the strings table. Only the
// light theme is ever selected, so the dark theme and its detection never apply.
// The swatches are put in when the picker opens, after Coloris has placed it, so
// a picker opened above the field grows downward over the field.
import Coloris from '../../../vendor/coloris/esm/coloris.js';
import { t } from './t.js';

let current = [];
let applied = null;

/** Puts the latest swatches in the open picker; the same swatches again do nothing. */
function onOpen(e) {
  if (!(e.target instanceof HTMLElement) || e.target.id !== 'accenthex') return;
  const key = current.join(',');
  if (key === applied) return;
  applied = key;
  Coloris({ swatches: current });
}

/** Configures the picker once and records the swatches for its next opening. */
export function colourPicker(swatches) {
  current = swatches;
  if (applied !== null) return;
  applied = '';
  Coloris.init();
  document.addEventListener('open', onOpen, true);
  Coloris({
    el: '#accenthex', themeMode: 'light', theme: 'default', alpha: false, format: 'hex', formatToggle: false,
    closeButton: true, closeLabel: t('console.color-picker.close'), clearButton: false, swatches: [],
    a11y: {
      open: t('console.color-picker.open'), close: t('console.color-picker.close.aria-label'), clear: t('console.color-picker.clear.aria-label'),
      marker: t('console.color-picker.marker'), hueSlider: t('console.color-picker.hue-slider'), alphaSlider: t('console.color-picker.opacity-slider'),
      input: t('console.color-picker.input'), format: t('console.color-picker.format'), swatch: t('console.color-picker.swatch'),
      instruction: t('console.color-picker.area'),
    },
  });
}
