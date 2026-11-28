// Adapted in part (poll parsing) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

const POLL_CONJUNCTION = /\bor\b/i;
const POLL_INTERROGATIVE = /^(how|why|when|what|where)\b/i;
const POLL_TIME = /\b([0-9]+(?:m|s))$/i;
export const POLL_DEFAULT_TIME = 30_000;
export const POLL_MAX_TIME = 10 * 60 * 1000;
export const POLL_MIN_TIME = 5_000;

export function parsePollFlags(parts: string[]): { hidden: boolean; weighted: boolean; parts: string[] } {
  const flags = { hidden: false, weighted: false };
  let i = 0;
  for (; i < parts.length; i += 1) {
    const flag = parts[i]!.toLowerCase();
    if (flag === '--hidden') flags.hidden = true;
    else if (flag === '--weighted') flags.weighted = true;
    else break;
  }
  return { ...flags, parts: parts.slice(i) };
}

function parseQuestion(msg: string): { question: string; options: string[] } {
  if (msg.indexOf('?') === -1) throw new Error('Must contain a ?');
  const parts = msg.split('?');
  const question = `${parts[0]}?`;
  if (parts[1]!.trim() !== '') {
    const options = parts[1]!.split(POLL_CONJUNCTION).map((a) => a.trim());
    if (options.length < 2 && question.match(POLL_INTERROGATIVE)) {
      throw new Error('question needs at least 2 available answers');
    }
    return { question, options };
  }
  return { question, options: ['Yes', 'No'] };
}

export function parseQuestionAndTime(raw: string): { question: string; options: string[]; time: number } {
  let time = POLL_DEFAULT_TIME;
  const match = raw.match(POLL_TIME);
  if (match && match[0]) {
    const unit = match[0].replace(/[0-9]+/, '').toLowerCase();
    if (unit === 's') time = parseInt(match[0], 10) * 1000;
    else if (unit === 'm') time = parseInt(match[0], 10) * 60 * 1000;
  }
  const q = parseQuestion(raw.replace(POLL_TIME, '').trim());
  return { ...q, time: Math.max(POLL_MIN_TIME, Math.min(time, POLL_MAX_TIME)) };
}
