import { useSyncExternalStore } from 'react';
import { DEFAULT_KEY } from './pushToTalk.js'; // ADDED

/** Browser storage can be blocked entirely, so every access is guarded. */
export const storage = {
  get(key, area = 'localStorage') { try { return window[area].getItem(key); } catch { return null; } },
  set(key, value, area = 'localStorage') { try { window[area].setItem(key, value); } catch { /* private mode */ } },
  remove(key, area = 'localStorage') { try { window[area].removeItem(key); } catch { /* private mode */ } },
};

const touch = window.matchMedia?.('(pointer: coarse)').matches;
const load = () => {
  const defaults = { theme: 'dark', sound: true, confirm: !!touch, felt: 'green', musicVolume: 50, ptt: false, pttKey: DEFAULT_KEY, follow: 'open' }; // CHANGED: + felt, push to talk and its key, who may follow your cards
  try { return { ...defaults, ...JSON.parse(storage.get('cpc-prefs') || '{}') }; } catch { return defaults; }
};

let prefs = load();
const listeners = new Set();
// CHANGED: also applies the table felt colour (green, blue or burgundy)
const apply = () => { document.documentElement.dataset.theme = prefs.theme; document.documentElement.dataset.felt = prefs.felt; };
apply();

export const getPrefs = () => prefs;
export function setPref(key, value) {
  prefs = { ...prefs, [key]: value };
  storage.set('cpc-prefs', JSON.stringify(prefs));
  apply();
  listeners.forEach((l) => l());
}
/** ADDED: lets non-React code (the sound player) follow preference changes. */
export const onPrefs = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const usePrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getPrefs);
