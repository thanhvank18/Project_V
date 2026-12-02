import type { PartOfSpeech, Word } from './types';

const parts = new Set<PartOfSpeech>(['noun', 'verb', 'adjective', 'adverb', 'preposition', 'pronoun', 'conjunction', 'interjection', 'determiner', 'numeral', 'prefix', 'suffix', 'abbreviation', 'unspecified']);
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const validText = (value: unknown, limit: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= limit && !/[\u0000-\u001f\u007f]/u.test(value);

/** Merge a reproducible, separately attributed review layer without rewriting the supplied CSV. */
export function mergeEnglishDefinitions(words: readonly Word[], value: unknown): Word[] {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.source) || !validText(value.source.name, 300)
    || !validText(value.source.license, 1000) || !validText(value.source.snapshot, 300) || !isRecord(value.entries)) {
    throw new Error('Unsupported English dictionary format');
  }
  const entries = new Map<string, { meaning: string; partOfSpeech: PartOfSpeech; vietnameseMeaning?: string }>();
  for (const [answer, entry] of Object.entries(value.entries)) {
    if (!/^[a-z]{3,18}$/.test(answer) || !isRecord(entry) || !validText(entry.meaning, 240)
      || !parts.has(entry.partOfSpeech as PartOfSpeech)
      || (entry.vietnameseMeaning !== undefined && !validText(entry.vietnameseMeaning, 120))) {
      throw new Error('Invalid English dictionary entry');
    }
    entries.set(answer, entry as { meaning: string; partOfSpeech: PartOfSpeech; vietnameseMeaning?: string });
  }
  const excluded = new Set<string>();
  const renames = new Map<string, string>();
  const quarantined = new Set<string>();
  if (value.excluded !== undefined) {
    if (!Array.isArray(value.excluded)) throw new Error('Invalid dictionary exclusions');
    for (const item of value.excluded) {
      if (!isRecord(item) || typeof item.answer !== 'string' || !/^[a-z]{3,18}$/.test(item.answer)
        || !validText(item.reason, 500) || entries.has(item.answer)
        || (item.canonical !== undefined && (typeof item.canonical !== 'string' || !/^[a-z]{3,18}$/.test(item.canonical) || item.canonical === item.answer))) throw new Error('Invalid dictionary exclusions');
      excluded.add(item.answer);
      if (typeof item.canonical === 'string') renames.set(item.answer, item.canonical);
    }
  }
  if (value.quarantined !== undefined) {
    if (!Array.isArray(value.quarantined)) throw new Error('Invalid dictionary quarantine');
    for (const item of value.quarantined) {
      if (!isRecord(item) || typeof item.answer !== 'string' || !/^[a-z]{3,18}$/.test(item.answer)
        || !validText(item.reason, 500) || entries.has(item.answer) || excluded.has(item.answer)) throw new Error('Invalid dictionary quarantine');
      quarantined.add(item.answer);
    }
  }
  const original = new Map(words.map(word => [word.answer, word]));
  const reviewed = new Map(words.filter(word => !excluded.has(word.answer) && !quarantined.has(word.answer)).map(word => [word.answer, { ...word }]));
  for (const [from, to] of renames) {
    if (excluded.has(to)) throw new Error('Chained dictionary rename is not supported');
    if (quarantined.has(to)) continue;
    const retired = original.get(from);
    // Already merged API catalogs do not contain the retired headword.
    if (!retired) continue;
    const existing = reviewed.get(to);
    if (!existing && !entries.get(to)?.vietnameseMeaning) throw new Error(`Missing corrected dictionary entry: ${to}`);
    reviewed.set(to, { ...(existing ?? { ...retired, answer: to }),
      historyAliases: [...new Set([...(existing?.historyAliases ?? []), ...(retired.historyAliases ?? []), from])].filter(alias => alias !== to) });
  }
  return [...reviewed.values()].map(word => {
    const entry = entries.get(word.answer);
    if (!entry) {
      if (value.quarantined !== undefined) throw new Error(`Incomplete bilingual dictionary: ${word.answer}`);
      return { ...word };
    }
    // A POS change must be accompanied by the corrected Vietnamese sense, not applied silently.
    if (word.partOfSpeech !== entry.partOfSpeech && !entry.vietnameseMeaning) throw new Error(`Definition part of speech mismatch: ${word.answer}`);
    return { ...word, englishMeaning: entry.meaning, partOfSpeech: entry.partOfSpeech,
      ...(entry.vietnameseMeaning ? { meaning: entry.vietnameseMeaning, translationHint: undefined } : {}) };
  });
}

const FORM_NOTE = /\((?:dạng -ing|dạng hiện tại|quá khứ|phân từ|ngôi thứ ba|số nhiều) của [a-z]+/u;
const IRREGULAR: Record<string, string> = { been: 'be', was: 'be', were: 'be', are: 'be', had: 'have', has: 'have',
  said: 'say', saw: 'see', seen: 'see', took: 'take', taken: 'take', gave: 'give', given: 'give', told: 'tell', knew: 'know',
  known: 'know', heard: 'hear', brought: 'bring', thought: 'think', bought: 'buy', caught: 'catch', taught: 'teach', made: 'make',
  went: 'go', gone: 'go', came: 'come', got: 'get', won: 'win', ran: 'run', ate: 'eat', eaten: 'eat', wrote: 'write',
  written: 'write', spoke: 'speak', spoken: 'speak', found: 'find', left: 'leave', felt: 'feel', kept: 'keep', held: 'hold',
  stood: 'stand', sat: 'sit', lost: 'lose', paid: 'pay', sold: 'sell', sent: 'send', spent: 'spend', built: 'build',
  children: 'child', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth', mice: 'mouse' };
const clue = (meaning: string) => meaning.toLowerCase().replace(/\s*\([^)]*\)\s*/gu, ' ').replace(/[.,;:!?\s]+/gu, ' ').trim();

/** Grammatical forms (went, working, children) restate a lemma's clue, so the typed answer would be a guess. */
export function isGrammaticalForm(word: Word, bank: ReadonlyMap<string, Word>): boolean {
  const note = FORM_NOTE.exec(word.meaning);
  if (note && bank.has(note[0].split(' ').at(-1)!)) return true;
  const a = word.answer;
  const bases = [IRREGULAR[a], a.endsWith('ing') && a.slice(0, -3), a.endsWith('ing') && `${a.slice(0, -3)}e`,
    a.endsWith('ing') && a.at(-4) === a.at(-5) && a.slice(0, -4), a.endsWith('ed') && a.slice(0, -2), a.endsWith('ed') && a.slice(0, -1),
    a.endsWith('ied') && `${a.slice(0, -3)}y`, a.endsWith('s') && a.slice(0, -1), a.endsWith('es') && a.slice(0, -2), a.endsWith('ies') && `${a.slice(0, -3)}y`];
  return bases.some(base => {
    const lemma = base && base !== a ? bank.get(base) : undefined;
    // Keep the more common spelling: "morning" outranks the rare lemma "morn" with the same clue.
    return !!lemma && clue(lemma.meaning) === clue(word.meaning) && (lemma.learningLevel ?? 10) <= (word.learningLevel ?? 10);
  });
}

/** Both modes retain the same canonical history keys. Never serve untranslated clues in English. */
export function vocabularyForLanguage(words: readonly Word[], language: 'vi' | 'en'): Word[] {
  const byAnswer = new Map(words.map(word => [word.answer, word]));
  const bank = words.filter(word => (language === 'vi' || word.englishMeaning) && !isGrammaticalForm(word, byAnswer)).map(word => ({ ...word,
    meaning: language === 'en' ? word.englishMeaning! : word.meaning, translationHint: undefined as string | undefined }));
  const groups = new Map<string, Word[]>();
  for (const word of bank) {
    const key = `${word.meaning.toLowerCase().trim().replace(/[.,;:!?]+$/, '')}|${word.partOfSpeech}|${word.answer.length}|${word.answer[0]}|${word.answer.at(-1)}`;
    const group = groups.get(key) ?? []; group.push(word); groups.set(key, group);
  }
  for (const group of groups.values()) if (group.length > 1) for (const word of group) {
    const visible = new Set([0, word.answer.length - 1]);
    for (const other of group) if (other !== word && ![...visible].some(index => word.answer[index] !== other.answer[index])) {
      const difference = [...word.answer].findIndex((letter, index) => letter !== other.answer[index]);
      if (difference >= 0) visible.add(difference);
    }
    word.translationHint = [...word.answer].map((letter, index) => visible.has(index) ? letter : '_').join(' ');
  }
  return bank;
}
