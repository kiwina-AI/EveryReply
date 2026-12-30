// The AI provider readout every screen shows (GET /api/llm), read in one place.
import { api } from './net.js';
import { update } from './store.js';

export const refreshLlm = () => api('/api/llm').then((llm) => update((s) => { s.llm = llm; })).catch(() => null);

/** Whether a provider side lacks a key it needs: an OpenAI-compatible server runs without one. @param {any} side */
export const keyMissing = (side) => !side?.key_set && side?.provider !== 'compat';
