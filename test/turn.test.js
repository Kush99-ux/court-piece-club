// ADDED: whole file. Tests the ICE server list, including Cloudflare TURN, with a fake Cloudflare (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { iceServerSource, parseCloudflare } from '../server/turn.js';

const stun = [{ urls: ['stun:stun.example.com:3478'] }];

test('ice servers: without Cloudflare keys, the fixed list is used and nothing is fetched', async () => {
  let calls = 0;
  const ice = iceServerSource({ iceServers: stun, cloudflareTurn: { keyId: '', apiToken: '' } }, () => { calls++; });
  await ice.ready;
  assert.deepEqual(ice.get(), stun);
  assert.equal(calls, 0);
  ice.stop();
});

test('ice servers: Cloudflare credentials are fetched with the token and added to the list', async () => {
  let request;
  const fake = async (url, init) => {
    request = { url, init };
    return {
      ok: true,
      json: async () => ({
        iceServers: [
          { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
          { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' },
        ],
      }),
    };
  };
  const ice = iceServerSource({ iceServers: stun, cloudflareTurn: { keyId: 'key1', apiToken: 'secret' } }, fake);
  await ice.ready;
  assert.match(request.url, /\/v1\/turn\/keys\/key1\/credentials\/generate-ice-servers$/);
  assert.equal(request.init.headers.Authorization, 'Bearer secret');
  assert.equal(JSON.parse(request.init.body).ttl, 86400);
  const list = ice.get();
  assert.deepEqual(list[0], stun[0]);
  const turn = list.find((s) => s.username === 'u');
  assert.deepEqual(turn.urls, ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], 'port 53 addresses are dropped');
  assert.ok(!JSON.stringify(list).includes('secret'), 'the API token never reaches players');
  ice.stop();
});

test('ice servers: if Cloudflare fails, calls still get the fixed list', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const ice = iceServerSource({ iceServers: stun, cloudflareTurn: { keyId: 'k', apiToken: 't' } }, async () => ({ ok: false, status: 401 }));
  await ice.ready;
  assert.deepEqual(ice.get(), stun);
  ice.stop();
});

test('ice servers: the older single-object Cloudflare reply is understood too', () => {
  const out = parseCloudflare({ iceServers: { urls: ['turn:turn.cloudflare.com:3478'], username: 'u', credential: 'c' } });
  assert.equal(out.length, 1);
  assert.deepEqual(parseCloudflare({}), []);
});
