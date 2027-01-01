export interface KeyLike {
  code: string;
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

export type UiShortcut =
  | 'search'
  | 'about'
  | 'layers'
  | 'places'
  | 'time'
  | 'ambient'
  | 'bare'
  | 'underground'
  | 'north'
  | 'fly'
  | 'walk'
  | 'escape';

const ARROW_CODES: Record<string, string> = {
  ArrowUp: 'arrowup',
  ArrowDown: 'arrowdown',
  ArrowLeft: 'arrowleft',
  ArrowRight: 'arrowright',
};

const LETTER_KEY_SHORTCUTS: Record<string, UiShortcut> = {
  l: 'layers',
  p: 'places',
  t: 'time',
  m: 'ambient',
  h: 'bare',
  u: 'underground',
  n: 'north',
  f: 'fly',
  g: 'walk',
};

const LETTER_CODE_SHORTCUTS: Record<string, UiShortcut> = {
  KeyL: 'layers',
  KeyP: 'places',
  KeyT: 'time',
  KeyM: 'ambient',
  KeyH: 'bare',
  KeyU: 'underground',
  KeyN: 'north',
  KeyF: 'fly',
  KeyG: 'walk',
};

const PRINTABLE_ASCII = /^[\x20-\x7e]$/;

export function isImeEvent(e: Pick<KeyLike, 'key' | 'isComposing'>): boolean {
  return Boolean(e.isComposing || e.key === 'Process');
}

export function isEscapeKey(e: Pick<KeyLike, 'code' | 'key'>): boolean {
  return e.code === 'Escape' || e.key === 'Escape';
}

/**
 * Normalize physical camera navigation keys strictly from `KeyboardEvent.code`
 * so movement, tilt, rotation, and zoom work identically across all keyboard layouts.
 */
export function cameraKey(e: Pick<KeyLike, 'code'>): string | null {
  const c = e.code;
  if (c === 'Space') return 'space';
  if (c === 'ShiftLeft' || c === 'ShiftRight') return 'shift';
  if (c === 'Minus' || c === 'NumpadSubtract') return '-';
  if (c === 'Equal' || c === 'NumpadAdd') return '=';
  const arrow = ARROW_CODES[c];
  if (arrow) return arrow;
  if (/^Key[A-Z]$/.test(c)) return c[3].toLowerCase();
  return null;
}

/**
 * Resolve a UI shortcut: prefers the typed character (`e.key`) for local Latin layouts,
 * and falls back to physical US-QWERTY `e.code` for non-Latin layouts and Numpad.
 */
export function uiShortcut(e: KeyLike): UiShortcut | null {
  if (isImeEvent(e) || e.metaKey || e.ctrlKey || e.altKey) return null;
  if (isEscapeKey(e)) return 'escape';

  const k = e.key;
  if (k === '/') return 'search';
  if (k === '?') return 'about';

  const kl = k.toLowerCase();
  const byChar = LETTER_KEY_SHORTCUTS[kl];
  if (byChar) return byChar;

  const c = e.code;
  if (c === 'NumpadDivide') return 'search';
  if (c === 'Slash' && k !== '-' && k !== '_') {
    return e.shiftKey ? 'about' : 'search';
  }
  if (!PRINTABLE_ASCII.test(k)) {
    return LETTER_CODE_SHORTCUTS[c] ?? null;
  }
  return null;
}
