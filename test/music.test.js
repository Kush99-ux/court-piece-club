import test from 'node:test';
import assert from 'node:assert/strict';
import { Music, lookUp, videoIdOf } from '../server/music.js';
import { Room } from '../server/room.js';
import { config } from '../server/config.js';

const ID = 'dQw4w9WgXcQ';

test('video ids come only from real YouTube links', () => {
  for (const link of [`https://www.youtube.com/watch?v=${ID}&t=3`, `youtu.be/${ID}?si=x`, `https://music.youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?list=a&v=${ID}`, `https://youtube.com/shorts/${ID}`, `https://youtube.com/live/${ID}`]) assert.equal(videoIdOf(link), ID, link);
  for (const link of ['', ID, 'song name', `https://evil.com/watch?v=${ID}`, `https://youtube.com.evil.com/watch?v=${ID}`,
    'https://youtube.com/watch?v=short', 'https://youtube.com/playlist?list=1', 'javascript:alert(1)', {}, null]) assert.equal(videoIdOf(link), null, String(link));
});

test('look-up cleans titles and refuses missing or blocked videos', async () => {
  const answer = (status, body) => async () => ({ status, ok: status === 200, json: async () => body });
  assert.equal(await lookUp(ID, answer(200, { title: '<b>Song</b>' })), 'b Song /b');
  await assert.rejects(lookUp(ID, answer(401)), /does not allow/);
  await assert.rejects(lookUp(ID, answer(404)), /could not find/);
  assert.equal(await lookUp(ID, async () => { throw new Error('offline'); }), 'YouTube video');
});

test('the shared clock survives pausing, and stale skips do nothing', async () => {
  let now = 1_000_000;
  const m = new Music(() => now);
  for (const title of ['A', 'B']) m.add({ videoId: ID, title, by: 'x', byName: 'X' });
  const { key } = m.current;
  now += 11_500;
  assert.equal(m.elapsed(), 10_000);
  m.setPlaying(key, false);
  now += 60_000;
  assert.equal(m.elapsed(), 10_000);
  m.setPlaying(key, true);
  now += 5_000;
  assert.equal(m.elapsed(), 15_000);
  await Promise.all([m.moveOn(key), m.moveOn(key)]);
  assert.equal(m.current.title, 'B');
  await m.moveOn(m.current.key);
  assert.deepEqual([m.current, m.playing], [null, false]);
});

test('room permissions: players, host only, off, and removing songs', async () => {
  let now = 0;
  const room = new Room('ABC234', { emit: () => {}, config, now: () => now });
  for (const n of ['a', 'b', 'c', 'd', 'watcher']) room.join(n, n, `s-${n}`);
  room.addSong('b', ID, 'One');
  room.addSong('b', ID, 'Two');
  const [two] = room.music.queue;
  assert.throws(() => room.controlMusic('c', 'remove', two.key), /Only the host or/);
  room.controlMusic('a', 'remove', two.key);
  assert.equal(room.music.queue.length, 0);
  const { key } = room.music.current;
  await room.songEnded('c', key);
  assert.ok(room.music.current, 'a report straight after the start is ignored');
  now = 60_000;
  await room.songEnded('watcher', key);
  assert.ok(room.music.current, 'spectators cannot end a song');
  await room.songEnded('c', key);
  assert.equal(room.music.current, null);
  // ADDED: a spectator can add songs and remove their own, but not control playback
  room.addSong('watcher', ID, 'Theirs');
  room.addSong('watcher', ID, 'Queued');
  assert.throws(() => room.controlMusic('watcher', 'pause', room.music.current.key), /seated/);
  room.controlMusic('watcher', 'remove', room.music.queue[0].key);
  assert.equal(room.music.queue.length, 0);
  room.updateSettings('a', { music: 'host' });
  assert.throws(() => room.addSong('b', ID, 'T'), /host/);
  assert.throws(() => room.addSong('watcher', ID, 'T'), /host/); // ADDED
  room.addSong('a', ID, 'T');
  room.updateSettings('a', { music: 'off' });
  assert.equal(room.stateFor('b').music.current, null);
  assert.throws(() => room.addSong('a', ID, 'T'), /turned music off/);
  room.destroy();
});

test('autoplay picks a similar song that is new and playable, and people come first', async () => {
  const id = (c) => c.repeat(11);
  const m = new Music(() => 0);
  const find = async (v) => { if (v === id('b')) throw new Error('blocked'); return `Title ${v[0]}`; };
  m.add({ videoId: id('a'), title: 'A', by: 'x', byName: 'X' });
  await m.moveOn(m.current.key, [id('a'), id('b'), 'bad id', {}, id('c'), id('d'), id('e')], find);
  assert.deepEqual([m.current.videoId, m.current.byName, m.playing], [id('c'), null, true]);
  assert.equal(m.view().fresh, true);
  await m.moveOn(m.current.key, undefined, find);
  assert.equal(m.current.videoId, id('d'), 'carries on from the same suggestions');

  // Someone adds a song while the next one is being looked up: theirs plays.
  const slow = async (v) => { m.add({ videoId: id('z'), title: 'Z', by: 'x', byName: 'X' }); return find(v); };
  await m.moveOn(m.current.key, undefined, slow);
  assert.equal(m.current.title, 'Z');
  assert.equal(m.view().fresh, false);

  m.auto = false;
  await m.moveOn(m.current.key, [id('f')], find);
  assert.equal(m.current, null);
});
