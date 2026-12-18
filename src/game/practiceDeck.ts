import { validateCustomDeck, type CustomDeck } from './customDeck';

/** A notebook practice deck stays playable for this long in an open tab; it is never stored. */
const PRACTICE_SESSION_MS = 12 * 60 * 60 * 1000;

/**
 * `?practice=` carries a whole deck from the Elite Pathway notebook: base64url
 * of UTF-8 JSON in the Create Mode shape ({ title, language, entries }). It is
 * played solo on this device, with no room, leaderboard or saved history.
 * Returns null when the value is missing, malformed or fails deck validation.
 */
export function decodePracticeDeck(param: string | null, now = Date.now()): CustomDeck | null {
  if (!param || param.length > 200_000) return null;
  let input: unknown;
  try {
    const base64 = param.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
    input = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0))));
  } catch { return null; }
  const { data } = validateCustomDeck(input);
  if (!data) return null;
  return { ...data, id: 'practice', createdAt: now, expiresAt: now + PRACTICE_SESSION_MS, practice: true };
}
