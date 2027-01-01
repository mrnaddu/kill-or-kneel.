/** Small things remembered in the browser between visits. Where storage is blocked, nothing is remembered and nothing breaks. */
const NOW = 'wager-of-battle.';
/** What the game was called at first: choices saved then still count. */
const BEFORE = 'steelbound.';

export function recall(key: string): string | null {
  try {
    return localStorage.getItem(NOW + key) ?? localStorage.getItem(BEFORE + key);
  } catch {
    return null;
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(NOW + key, value);
  } catch { /* storage blocked */ }
}
