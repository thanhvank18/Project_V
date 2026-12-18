import { describe, expect, it } from 'vitest';
import { decodePracticeDeck } from './practiceDeck';

const encode = (value: unknown) => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const deck = {
  title: 'Luyện từ tuần 1',
  language: 'vi',
  entries: [
    { answer: 'bustling', meaning: 'nhộn nhịp, tấp nập', partOfSpeech: 'unspecified', level: 1, type: 'mixed' },
    { answer: 'invigorating', meaning: 'làm sảng khoái', partOfSpeech: 'unspecified', level: 1, type: 'fill', sentence: 'The sea air was ___ after a long week.' },
  ],
};

describe('decodePracticeDeck', () => {
  it('reads the deck the Elite Pathway notebook sends, Vietnamese included', () => {
    const result = decodePracticeDeck(encode(deck), 1000);
    expect(result).toMatchObject({ id: 'practice', practice: true, title: 'Luyện từ tuần 1', language: 'vi', damageMode: 'health', createdAt: 1000 });
    expect(result?.entries.map(entry => entry.answer)).toEqual(['bustling', 'invigorating']);
    expect(result!.expiresAt).toBeGreaterThan(1000);
  });

  it('refuses missing, garbled or invalid decks', () => {
    expect(decodePracticeDeck(null)).toBeNull();
    expect(decodePracticeDeck('not-base64-json')).toBeNull();
    expect(decodePracticeDeck(encode({ ...deck, entries: [] }))).toBeNull();
    expect(decodePracticeDeck(encode({ ...deck, entries: [{ ...deck.entries[0], answer: 'two words' }] }))).toBeNull();
  });
});
