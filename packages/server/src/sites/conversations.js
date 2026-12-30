// The conversation record as the console reads it: one rule for "unanswered"
//, grouping by session with times compared as times
//, newest-ended conversation first.
import { matchCurated, prepareCurated } from '../../../core/src/answer-match.js';

export const CHATS_READ = 500;
export const WEEK_MS = 7 * 24 * 3600 * 1000;
export const WEEK_READ = 5000;

/** Trimmed, whitespace collapsed, lower-cased. @param {unknown} q */
export function normQuestion(q) {
  return typeof q === 'string' ? q.replace(/\s+/g, ' ').trim().toLowerCase() : '';
}

/** @param {any} turn */
function at(turn) {
  const ms = Date.parse(turn?.created_at ?? '');
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Whether a turn declared it found nothing: trace.found false; before that
 * field existed, no source cited and not curated. An upload is not a question.
 * @param {any} turn
 */
export function declaredUnanswered(turn) {
  const tr = turn?.trace && typeof turn.trace === 'object' ? turn.trace : {};
  if (tr.attachment === true || turn?.attachment) return false;
  if (turn?.override_hit) return false;
  if (tr.found === false) return true;
  if (tr.found === true) return false;
  return !(Array.isArray(turn?.sources) && turn.sources.length > 0);
}

/**
 * Whether a curated answer now covers a question: the assistant's own matcher.
 * @param {any[]} overrides
 * @returns {(question:string) => boolean}
 */
export function coveredBy(overrides) {
  const prepared = prepareCurated(overrides);
  return (q) => matchCurated(q, prepared) !== null;
}

/** @param {any} turn @param {(q:string) => boolean} covered */
export function isUnanswered(turn, covered) {
  return declaredUnanswered(turn) && !covered(turn.question);
}

/** The conversation id of a turn. @param {any} turn */
export function conversationIdOf(turn) {
  return typeof turn.session_id === 'string' && turn.session_id !== '' ? turn.session_id : `solo:${turn.id}`;
}

/**
 * Group turns (any order) into conversations: messages oldest first, the
 * conversations newest-ended first.
 * @param {any[]} turns @param {(q:string) => boolean} covered
 */
export function groupConversations(turns, covered) {
  // turns arrive newest first; position breaks a tie of equal times (same millisecond).
  const position = new Map(turns.map((tr, i) => [tr, i]));
  const groups = new Map();
  for (const tr of turns) {
    const id = conversationIdOf(tr);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(tr);
  }
  const out = [];
  for (const [id, list] of groups) {
    list.sort((a, b) => at(a) - at(b) || position.get(b) - position.get(a));
    const messages = list.map((tr) => messageOf(tr, covered));
    out.push({
      id,
      started_at: list[0].created_at,
      ended_at: list[list.length - 1].created_at,
      turns: list.length,
      opener: list[0].question,
      unanswered: messages.filter((m) => m.unanswered).length,
      curated: messages.filter((m) => m.override_hit).length,
      messages,
      _end: at(list[list.length - 1]),
    });
  }
  out.sort((a, b) => b._end - a._end);
  return out.map(({ _end, ...rest }) => rest);
}

/** @param {any} tr @param {(q:string) => boolean} covered */
function messageOf(tr, covered) {
  const trace = tr.trace && typeof tr.trace === 'object' ? tr.trace : {};
  const a = tr.attachment;
  return {
    id: tr.id,
    question: tr.question,
    answer: tr.answer,
    sources: Array.isArray(tr.sources) ? tr.sources : [],
    override_hit: tr.override_hit === true,
    unanswered: isUnanswered(tr, covered),
    provider: typeof trace.provider === 'string' ? trace.provider : null,
    degraded: trace.degraded === true,
    budget_backup: trace.budget_backup === true,
    attachment: a && typeof a === 'object' ? { name: a.name, size: a.size, inline: a.inline === true } : null,
    closed: tr.closed === true,
    created_at: tr.created_at,
  };
}

/** @param {any[]} turns */
export function byTime(turns) { return turns.slice().sort((a, b) => at(b) - at(a)); }

export { at as turnTime };
