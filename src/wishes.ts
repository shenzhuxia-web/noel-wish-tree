export const WISH_COLORS = {
  gold: { name: '鎏金', hex: '#ffd27a' },
  rose: { name: '绯粉', hex: '#ff8fae' },
  ice: { name: '冰蓝', hex: '#8fe6ff' },
  mint: { name: '松绿', hex: '#6ff2c0' },
} as const;

export type WishColorKey = keyof typeof WISH_COLORS;

export interface Wish {
  id: string;
  name: string;
  text: string;
  color: WishColorKey;
  createdAt: number;
}

export const MAX_WISHES = 48;
export const MAX_WISH_LENGTH = 48;
export const MAX_NAME_LENGTH = 12;

const STORAGE_KEY = 'noel-wish-tree:wishes:v1';

function isColorKey(value: unknown): value is WishColorKey {
  return typeof value === 'string' && value in WISH_COLORS;
}

export function loadWishes(): Wish[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const wishes: Wish[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      if (typeof record.text !== 'string' || !record.text.trim()) continue;
      wishes.push({
        id: typeof record.id === 'string' && record.id ? record.id : makeId(),
        name: typeof record.name === 'string' ? record.name.slice(0, MAX_NAME_LENGTH) : '',
        text: record.text.trim().slice(0, MAX_WISH_LENGTH),
        color: isColorKey(record.color) ? record.color : 'gold',
        createdAt: typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
      });
    }
    return wishes.slice(-MAX_WISHES);
  } catch {
    return [];
  }
}

export function saveWishes(wishes: Wish[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(wishes.slice(-MAX_WISHES)));
  } catch {
    /* private mode or full quota — the wish still lives in this session */
  }
}

export function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}
