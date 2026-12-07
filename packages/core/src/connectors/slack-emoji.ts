import { createRequire } from 'node:module';

// Slack names emoji with the iamcal/emoji-data short names (":package:",
// ":+1::skin-tone-2:"); emoji-datasource is that same data set.

interface EmojiEntry {
  unified: string;
  short_names: string[];
}

let table: Map<string, string> | undefined;

const toChars = (unified: string) => String.fromCodePoint(...unified.split('-').map((h) => parseInt(h, 16)));

function emojiTable() {
  if (!table) {
    const data = createRequire(import.meta.url)('emoji-datasource/emoji.json') as EmojiEntry[];
    table = new Map();
    for (const e of data) for (const name of e.short_names) table.set(name, toChars(e.unified));
  }
  return table;
}

/** The emoji for a Slack short name, or undefined (e.g. a workspace's custom emoji). */
export const emojiFor = (name: string) => emojiTable().get(name);

/** Replaces :short_name: codes with Unicode emoji; unknown (custom) codes stay as text. */
export function replaceEmoji(text: string): string {
  if (!text.includes(':')) return text;
  return text.replace(/:([a-z0-9_+'-]+):(?::(skin-tone-[2-6]):)?/g, (whole, name: string, tone?: string) => {
    const base = emojiFor(name);
    if (!base) return whole;
    const modifier = tone ? emojiFor(tone) ?? '' : '';
    return base + modifier;
  });
}
