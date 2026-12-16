// ADDED: whole file. Unit tests for the hand order (client/src/handOrder.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { handOrder, suitOrder } from '../client/src/handOrder.js';

const card = (id) => {
  const [r, s] = [id.slice(0, -1), id.slice(-1)];
  return { id, s, r, n: { J: 11, Q: 12, K: 13, A: 14 }[r] ?? Number(r) };
};
const ids = (hand) => hand.map((c) => c.id);

test('hand order: without a known trump the cycle starts from Hearts: Hearts, Spades, Diamonds, Clubs', () => {
  assert.deepEqual(suitOrder(['C', 'D', 'S', 'H']), ['H', 'S', 'D', 'C']);
  assert.deepEqual(suitOrder(['C', 'D', 'S'], null), ['S', 'D', 'C'], 'no hearts: the first held suit in the cycle');
});

test('hand order: a known trump goes leftmost, then colours alternate round the cycle', () => {
  assert.deepEqual(suitOrder(['H', 'S', 'D', 'C'], 'D'), ['D', 'C', 'H', 'S']);
  assert.deepEqual(suitOrder(['H', 'S', 'D', 'C'], 'S'), ['S', 'D', 'C', 'H']);
  assert.deepEqual(suitOrder(['H', 'S', 'D', 'C'], 'C'), ['C', 'H', 'S', 'D']);
  assert.deepEqual(suitOrder(['H', 'S', 'D', 'C'], 'H'), ['H', 'S', 'D', 'C']);
});

test('hand order: colours still alternate when a suit is missing', () => {
  // Spades missing: Hearts then (not Diamonds, same colour) Clubs, then Diamonds.
  assert.deepEqual(suitOrder(['H', 'D', 'C']), ['H', 'C', 'D']);
  // Clubs missing with Diamonds trump: Diamonds, Spades, Hearts.
  assert.deepEqual(suitOrder(['H', 'S', 'D'], 'D'), ['D', 'S', 'H']);
});

test('hand order: two suits of one colour sit together only when nothing else is left', () => {
  assert.deepEqual(suitOrder(['H', 'D']), ['H', 'D']);
  assert.deepEqual(suitOrder(['S', 'C'], 'C'), ['C', 'S']);
  assert.deepEqual(suitOrder(['H', 'D', 'S']), ['H', 'S', 'D']);
});

test('hand order: a trump the player does not hold changes nothing', () => {
  assert.deepEqual(suitOrder(['S', 'D', 'C'], 'H'), ['S', 'D', 'C']);
});

test('hand order: within a suit Ace high down to 2, and the input is not changed', () => {
  const hand = ['2H', 'KS', 'AH', '10H', 'JH', '3C', 'QD', 'AS'].map(card);
  const before = ids(hand);
  assert.deepEqual(ids(handOrder(hand)), ['AH', 'JH', '10H', '2H', 'AS', 'KS', 'QD', '3C']);
  assert.deepEqual(ids(hand), before);
  assert.deepEqual(ids(handOrder(hand, 'C')), ['3C', 'AH', 'JH', '10H', '2H', 'AS', 'KS', 'QD']);
});

test('hand order: the order changes when trump becomes known (chosen or revealed)', () => {
  const hand = ['5H', '9S', 'KD', '4C'].map(card);
  assert.deepEqual(ids(handOrder(hand, null)), ['5H', '9S', 'KD', '4C']);
  assert.deepEqual(ids(handOrder(hand, 'D')), ['KD', '4C', '5H', '9S']);
  assert.deepEqual(handOrder([], 'S'), []);
});
