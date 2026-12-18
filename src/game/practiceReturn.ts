/**
 * The notebook practice page a player left for Infinity (the full dictionary)
 * or a co-op room, so those pages can offer the way back. Kept per tab.
 */
const KEY = 'zvs-practice-return-v1';

export function rememberPracticeReturn(url = location.href): void {
  try { sessionStorage.setItem(KEY, url); } catch { /* The way back is optional. */ }
}

export function practiceReturnUrl(): string | null {
  try {
    const value = sessionStorage.getItem(KEY);
    if (!value) return null;
    const url = new URL(value);
    return url.origin === location.origin && url.searchParams.has('practice') ? url.toString() : null;
  } catch { return null; }
}
