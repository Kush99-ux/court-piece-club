// ADDED: whole file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_KEY, isTalkKey, isTyping, keyFrom } from '../client/src/pushToTalk.js';

test('push to talk: keys get readable names, and keys the browser needs are refused', () => {
  assert.deepEqual(keyFrom({ code: 'KeyV', key: 'v' }), DEFAULT_KEY);
  assert.equal(keyFrom({ code: 'KeyQ', key: 'a' }).label, 'A', 'shows the letter printed on this keyboard');
  assert.equal(keyFrom({ code: 'Space', key: ' ' }).label, 'Space');
  assert.equal(keyFrom({ code: 'ControlRight', key: 'Control' }).label, 'Right Ctrl');
  assert.equal(keyFrom({ code: 'Numpad0', key: '0' }).label, 'Num 0');
  assert.equal(keyFrom({ code: 'F8', key: 'F8' }).label, 'F8');
  for (const code of ['Escape', 'Enter', 'Tab', 'MetaLeft', 'F5', '', undefined]) assert.equal(keyFrom({ code, key: 'x' }), null);
});

test('push to talk: typing and shortcuts do not open the microphone', () => {
  const page = { tagName: 'BODY' };
  const press = (more) => ({ code: 'KeyV', target: page, ...more });
  assert.equal(isTalkKey(press(), DEFAULT_KEY), true);
  assert.equal(isTalkKey(press({ code: 'KeyB' }), DEFAULT_KEY), false);
  assert.equal(isTalkKey(press({ ctrlKey: true }), DEFAULT_KEY), false, 'Ctrl+V is paste');
  assert.equal(isTalkKey(press({ target: { tagName: 'INPUT', type: 'text' } }), DEFAULT_KEY), false);
  assert.equal(isTyping({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTalkKey({ code: 'ControlRight', ctrlKey: true, target: page }, { code: 'ControlRight' }), true);
});
