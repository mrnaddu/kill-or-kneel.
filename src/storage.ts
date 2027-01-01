/** Small things remembered in the browser between visits. Where storage is blocked, nothing is remembered and nothing breaks. */
const NOW = 'kill-or-kneel.';
/** What the game was called before, newest first: choices saved then still count. */
const BEFORE = ['all-comers.', 'wager-of-battle.', 'steelbound.'];

export function recall(key: string): string | null {
  try {
    for (const name of [NOW, ...BEFORE]) {
      const value = localStorage.getItem(name + key);
      if (value !== null) return value;
    }
    return null;
  } catch {
    return null;
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(NOW + key, value);
  } catch { /* storage blocked */ }
}
