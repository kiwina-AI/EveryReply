// The foreground of the Appearance preview's header, apart from the screen that draws it.
import { bestOn, WHITE } from '../../../core/src/accent-contrast.js';

/** The foreground the widget draws on the accent, by the widget's own rule. @param {string} hex */
export function onAccent(hex) {
  return /^#[0-9a-f]{6}$/i.test(hex) ? bestOn(hex) : WHITE;
}
