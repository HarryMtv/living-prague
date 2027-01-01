import { describe, expect, it } from 'vite-plus/test';
import { cameraKey, isEscapeKey, isImeEvent, uiShortcut } from '../web/src/keys.ts';

describe('cameraKey', () => {
  it('maps physical letters regardless of layout (WASD, Q/E, R/V, C)', () => {
    expect(cameraKey({ code: 'KeyW' })).toBe('w');
    expect(cameraKey({ code: 'KeyA' })).toBe('a');
    expect(cameraKey({ code: 'KeyS' })).toBe('s');
    expect(cameraKey({ code: 'KeyD' })).toBe('d');
    expect(cameraKey({ code: 'KeyQ' })).toBe('q');
    expect(cameraKey({ code: 'KeyE' })).toBe('e');
    expect(cameraKey({ code: 'KeyR' })).toBe('r');
    expect(cameraKey({ code: 'KeyV' })).toBe('v');
    expect(cameraKey({ code: 'KeyC' })).toBe('c');
  });

  it('maps Space, Shift, Arrow keys, and zoom keys (including Numpad)', () => {
    expect(cameraKey({ code: 'Space' })).toBe('space');
    expect(cameraKey({ code: 'ShiftLeft' })).toBe('shift');
    expect(cameraKey({ code: 'ShiftRight' })).toBe('shift');
    expect(cameraKey({ code: 'ArrowUp' })).toBe('arrowup');
    expect(cameraKey({ code: 'ArrowDown' })).toBe('arrowdown');
    expect(cameraKey({ code: 'ArrowLeft' })).toBe('arrowleft');
    expect(cameraKey({ code: 'ArrowRight' })).toBe('arrowright');
    expect(cameraKey({ code: 'Minus' })).toBe('-');
    expect(cameraKey({ code: 'NumpadSubtract' })).toBe('-');
    expect(cameraKey({ code: 'Equal' })).toBe('=');
    expect(cameraKey({ code: 'NumpadAdd' })).toBe('=');
  });

  it('returns null for unused physical keys', () => {
    expect(cameraKey({ code: 'Enter' })).toBeNull();
    expect(cameraKey({ code: 'Tab' })).toBeNull();
    expect(cameraKey({ code: 'Slash' })).toBeNull();
    expect(cameraKey({ code: 'Digit1' })).toBeNull();
  });
});

describe('isEscapeKey', () => {
  it('matches by either code or key', () => {
    expect(isEscapeKey({ code: 'Escape', key: 'Escape' })).toBe(true);
    expect(isEscapeKey({ code: 'Escape', key: 'Unidentified' })).toBe(true);
    expect(isEscapeKey({ code: 'CapsLock', key: 'Escape' })).toBe(true);
    expect(isEscapeKey({ code: 'KeyA', key: 'a' })).toBe(false);
  });
});

describe('uiShortcut', () => {
  it('resolves all shortcuts in US English layout', () => {
    expect(uiShortcut({ code: 'Slash', key: '/' })).toBe('search');
    expect(uiShortcut({ code: 'Slash', key: '?', shiftKey: true })).toBe('about');
    expect(uiShortcut({ code: 'KeyL', key: 'l' })).toBe('layers');
    expect(uiShortcut({ code: 'KeyP', key: 'p' })).toBe('places');
    expect(uiShortcut({ code: 'KeyT', key: 't' })).toBe('time');
    expect(uiShortcut({ code: 'KeyM', key: 'm' })).toBe('ambient');
    expect(uiShortcut({ code: 'KeyH', key: 'h' })).toBe('bare');
    expect(uiShortcut({ code: 'KeyU', key: 'u' })).toBe('underground');
    expect(uiShortcut({ code: 'KeyN', key: 'n' })).toBe('north');
    expect(uiShortcut({ code: 'KeyF', key: 'f' })).toBe('fly');
    expect(uiShortcut({ code: 'KeyG', key: 'g' })).toBe('walk');
    expect(uiShortcut({ code: 'Escape', key: 'Escape' })).toBe('escape');
  });

  it('resolves all shortcuts in Russian Cyrillic layout via physical code fallback', () => {
    expect(uiShortcut({ code: 'KeyL', key: 'д' })).toBe('layers');
    expect(uiShortcut({ code: 'KeyP', key: 'з' })).toBe('places');
    expect(uiShortcut({ code: 'KeyT', key: 'е' })).toBe('time');
    expect(uiShortcut({ code: 'KeyM', key: 'ь' })).toBe('ambient');
    expect(uiShortcut({ code: 'KeyH', key: 'р' })).toBe('bare');
    expect(uiShortcut({ code: 'KeyU', key: 'г' })).toBe('underground');
    expect(uiShortcut({ code: 'KeyN', key: 'т' })).toBe('north');
    expect(uiShortcut({ code: 'KeyF', key: 'а' })).toBe('fly');
    expect(uiShortcut({ code: 'KeyG', key: 'п' })).toBe('walk');
    expect(uiShortcut({ code: 'Slash', key: '.' })).toBe('search');
    expect(uiShortcut({ code: 'Slash', key: ',', shiftKey: true })).toBe('about');
  });

  it('handles Czech QWERTZ layout without triggering search on physical Slash (- / _)', () => {
    expect(uiShortcut({ code: 'BracketLeft', key: '/', shiftKey: true })).toBe('search');
    expect(uiShortcut({ code: 'Comma', key: '?', shiftKey: true })).toBe('about');
    expect(uiShortcut({ code: 'Slash', key: '-' })).toBeNull();
    expect(uiShortcut({ code: 'Slash', key: '_', shiftKey: true })).toBeNull();
  });

  it('prefers typed Latin character on AZERTY and Dvorak without false physical collisions', () => {
    // AZERTY: M is on Semicolon, KeyM produces ',' or '?'
    expect(uiShortcut({ code: 'Semicolon', key: 'm' })).toBe('ambient');
    expect(uiShortcut({ code: 'KeyM', key: ',' })).toBeNull();
    expect(uiShortcut({ code: 'KeyM', key: '?', shiftKey: true })).toBe('about');
    // Dvorak: physical KeyL produces 'n' (north), physical KeyF produces 'u' (underground)
    expect(uiShortcut({ code: 'KeyL', key: 'n' })).toBe('north');
    expect(uiShortcut({ code: 'KeyF', key: 'u' })).toBe('underground');
    // Dvorak: physical KeyP produces 'l' (layers), physical KeyT produces 'y' (not a shortcut — must not trigger time)
    expect(uiShortcut({ code: 'KeyP', key: 'l' })).toBe('layers');
    expect(uiShortcut({ code: 'KeyT', key: 'y' })).toBeNull();
  });

  it('supports NumpadDivide for search', () => {
    expect(uiShortcut({ code: 'NumpadDivide', key: '/' })).toBe('search');
    expect(uiShortcut({ code: 'NumpadDivide', key: 'Divide' })).toBe('search');
  });

  it('ignores modified keys and IME composition events', () => {
    expect(uiShortcut({ code: 'KeyL', key: 'l', ctrlKey: true })).toBeNull();
    expect(uiShortcut({ code: 'KeyL', key: 'l', metaKey: true })).toBeNull();
    expect(uiShortcut({ code: 'KeyL', key: 'l', altKey: true })).toBeNull();
    expect(uiShortcut({ code: 'KeyL', key: 'Process', isComposing: true })).toBeNull();
    expect(uiShortcut({ code: 'KeyL', key: 'Process', isComposing: false })).toBeNull();
    expect(uiShortcut({ code: 'Escape', key: 'Escape', isComposing: true })).toBeNull();
    expect(isImeEvent({ key: 'Process', isComposing: false })).toBe(true);
    expect(isImeEvent({ key: 'a', isComposing: true })).toBe(true);
    expect(isImeEvent({ key: 'a', isComposing: false })).toBe(false);
  });
});
