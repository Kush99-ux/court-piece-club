// ADDED: whole file. Small helpers for push to talk: which keys may be used, what to call them on screen,
// and when a key press belongs to something else (typing in the chat, a shortcut such as Ctrl+V).
export const DEFAULT_KEY = { code: 'KeyV', label: 'V' };

// Keys the browser, the menu itself or keyboard users need.
const RESERVED = new Set(['Escape', 'Enter', 'NumpadEnter', 'Tab', 'ContextMenu', 'MetaLeft', 'MetaRight', 'F5', 'F11', 'F12']);
const NAMES = {
  Space: 'Space', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  AltLeft: 'Left Alt', AltRight: 'Right Alt', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
};

/** The key to save for this key press ({ code, label }), or null when it cannot be used. */
export function keyFrom(e) {
  if (!e.code || e.code === 'Unidentified' || RESERVED.has(e.code)) return null;
  const numpad = e.code.startsWith('Numpad') ? 'Num ' : '';
  const shown = e.key?.length === 1 && e.key.trim() ? e.key.toUpperCase() : e.code.replace(/^(Key|Digit|Numpad)/, '');
  return { code: e.code, label: NAMES[e.code] ?? numpad + shown };
}

const NOT_TEXT = ['button', 'checkbox', 'radio', 'range', 'submit'];
/** Is the player typing here? Then the key is a letter for the message, not push to talk. */
export const isTyping = (el) => !!el && (el.isContentEditable === true || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !NOT_TEXT.includes(el.type)));

/** Does this key press mean "talk"? Shortcuts such as Ctrl+V do not, unless the chosen key is itself Ctrl, Alt… */
export function isTalkKey(e, key) {
  if (e.code !== key.code || isTyping(e.target)) return false;
  return /^(Control|Alt|Shift)/.test(key.code) || !(e.ctrlKey || e.altKey || e.metaKey);
}
