// ADDED: whole file. Supplies the ICE server list (STUN + optional TURN) that each player gets on call:join.
//
// Two ways to add a TURN relay:
//  1. Fixed credentials (e.g. Metered): set TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL. Used as-is.
//  2. Cloudflare TURN: set CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN. Cloudflare credentials
//     expire, so the server asks Cloudflare for fresh ones and renews them well before they run out.
//     The API token stays on the server; players only ever see the short-lived username/password.

const TTL_SECONDS = 24 * 60 * 60; // each Cloudflare credential lasts a day...
const RENEW_MS = 12 * 60 * 60 * 1000; // ...and is renewed after 12 hours, so a joining player always gets at least 12 hours
const RETRY_MS = 60 * 1000; // if Cloudflare cannot be reached, try again in a minute and keep using what we have

/** Cloudflare lists port 53 addresses, which many browsers block and then wait on, so those are dropped. */
const usable = (urls) => [urls].flat().filter((u) => typeof u === 'string' && !/:53(\?|$)/.test(u));

export function parseCloudflare(body) {
  const list = Array.isArray(body?.iceServers) ? body.iceServers : body?.iceServers ? [body.iceServers] : [];
  return list
    .map((s) => ({ ...s, urls: usable(s.urls) }))
    .filter((s) => s.urls.length && (s.username || s.urls.every((u) => u.startsWith('stun:'))));
}

export function iceServerSource(config, fetchImpl = globalThis.fetch) {
  const { keyId, apiToken } = config.cloudflareTurn ?? {};
  let fetched = []; // the latest Cloudflare servers
  let timer = null;
  let stopped = false;

  const renew = async () => {
    let next = RETRY_MS;
    try {
      const res = await fetchImpl(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TTL_SECONDS }),
      });
      if (!res.ok) throw new Error(`Cloudflare answered ${res.status}`);
      const servers = parseCloudflare(await res.json());
      if (!servers.length) throw new Error('Cloudflare sent no usable servers');
      fetched = servers;
      next = RENEW_MS;
    } catch (err) {
      console.warn(`TURN: could not get Cloudflare credentials (${err.message}). Calls use STUN${config.iceServers.length > 1 ? ' and TURN_URLS' : ''} until it works.`);
    }
    if (!stopped) { timer = setTimeout(renew, next); timer.unref?.(); }
  };

  const ready = keyId && apiToken ? renew() : Promise.resolve();

  return {
    ready,
    /** The list for one player: fixed servers from the environment plus the current Cloudflare ones. */
    get: () => [...config.iceServers, ...fetched],
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}
