// Fourth & Flex (formerly fumble) push notifications.
// Remembers each subscriber's roster and, every hour, compares the app's injury report (injuries.json, published by the
// hourly site build) with what that subscriber last heard about. New statuses go out as one Web Push notification.
// Quiet hours (11 PM to 8 AM in the subscriber's time zone) hold notifications until morning.
//
// Storage (KV namespace PUSH):
//   vapid            {pub, jwk}            the service's own signing key pair, made on first use; the private half never leaves Cloudflare
//   sub:<hash>       {sub, roster, starters, names, tz, seen, created, updated}
//   last-run         {built, held}: the last injury file processed, and whether any news is waiting out quiet hours

import {yStart, yCallback, yApi, yahooReady} from './yahoo.js';
const SITE = 'https://fourthandflex.com/';
const CONTACT = 'https://github.com/matthewbutler01-netizen/butler-ff';
const ORIGINS = ['https://matthewbutler01-netizen.github.io', 'https://ff.butlersbbq.com', 'https://fourthandflex.com', 'https://www.fourthandflex.com', 'http://localhost:8765', 'http://127.0.0.1:8765'];
const OUT = ['O', 'D', 'IR', 'SUSP'];
const WORD = {Q: 'questionable', D: 'doubtful', O: 'out', IR: 'on injured reserve', SUSP: 'suspended', '': 'healthy'};

// ---------- small helpers ----------
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const concat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { out.set(x, i); i += x.length; }); return out; };
const sha256hex = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const json = (body, status, origin) => new Response(JSON.stringify(body), {status: status || 200, headers: Object.assign({'content-type': 'application/json'}, cors(origin))});
function cors(origin){ return ORIGINS.includes(origin) ? {'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type, authorization', 'vary': 'origin'} : {}; }

// ---------- VAPID (RFC 8292) ----------
async function vapid(env){
  let v = await env.PUSH.get('vapid', 'json');
  if (!v) {
    const kp = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
    v = {pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), jwk: await crypto.subtle.exportKey('jwk', kp.privateKey)};
    await env.PUSH.put('vapid', JSON.stringify(v));
  }
  return v;
}
async function vapidHeader(env, endpoint){
  const v = await vapid(env);
  const key = await crypto.subtle.importKey('jwk', v.jwk, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({typ: 'JWT', alg: 'ES256'})));
  const body = b64u(enc.encode(JSON.stringify({aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT})));
  const sig = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, key, enc.encode(head + '.' + body));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.pub}`;
}

// ---------- payload encryption (RFC 8291, aes128gcm per RFC 8188) ----------
async function hkdf(salt, ikm, info, bytes){
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info}, k, bytes * 8));
}
async function encrypt(sub, text){
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const as = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const ua = await crypto.subtle.importKey('raw', uaPub, {name: 'ECDH', namedCurve: 'P-256'}, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({name: 'ECDH', public: ua}, as.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv: nonce}, key, concat(enc.encode(text), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);   // record size 4096
  return concat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}
async function send(env, sub, msg){
  const r = await fetch(sub.endpoint, {method: 'POST', body: await encrypt(sub, JSON.stringify(msg)), headers: {
    'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400',
    urgency: msg.urgent ? 'high' : 'normal', topic: 'injuries', authorization: await vapidHeader(env, sub.endpoint)}});
  return r.status;   // 201 sent; 404/410 subscription gone
}

// ---------- what to tell each subscriber ----------
function localHour(tz){ try { return +new Intl.DateTimeFormat('en-US', {hour: 'numeric', hourCycle: 'h23', timeZone: tz || 'America/Chicago'}).format(new Date()); } catch (e) { return 12; } }
function changesFor(rec, P){
  const out = [];
  rec.roster.forEach(id => {
    const p = P[id]; if (!p) return;
    const now = p[3] || '', was = rec.seen[id] ?? now;
    if (now === was) return;
    const starter = rec.starters.includes(id);
    out.push({id, name: p[0], now, was, starter, ruledOut: starter && OUT.includes(now) && !OUT.includes(was), better: (OUT.includes(was) && !OUT.includes(now)) || (was && !now), detail: p[4]});
  });
  return out.sort((a, b) => (b.ruledOut - a.ruledOut) || (b.starter - a.starter));
}
function message(ch){
  const line = c => `${c.name}: ${WORD[c.was] || c.was} → ${c.now ? (WORD[c.now] || c.now) : 'off the injury report'}${c.detail && !c.better ? ` (${c.detail})` : ''}`;
  const lead = ch[0];
  const outs = ch.filter(c => c.ruledOut);
  const title = outs.length === 1 ? `Starter ruled out: ${outs[0].name}`
    : outs.length > 1 ? `${outs.length} starters ruled out`
    : ch.length === 1 ? (lead.now ? `${lead.name} is ${WORD[lead.now] || lead.now}` : `${lead.name} is off the injury report`)
    : `${ch.length} injury updates for your team`;
  const body = (ch.length === 1 ? (lead.ruledOut ? `${line(lead)}. Open 4&F to fix your lineup.` : line(lead) + '.') : ch.slice(0, 4).map(line).join('\n') + (ch.length > 4 ? `\n+${ch.length - 4} more` : ''));
  return {title, body, url: SITE + (ch.some(c => c.ruledOut) ? '#startsit' : '#week'), tag: 'fumble-injuries', urgent: ch.some(c => c.ruledOut)};
}

async function run(env, force){
  const r = await fetch(SITE + 'injuries.json', {cf: {cacheTtl: 0}});
  if (!r.ok) return {skipped: 'no injury file'};
  const inj = await r.json();
  const last = await env.PUSH.get('last-run', 'json') || {};
  if (!force && last.built === inj.built && !last.held) return {skipped: 'no new injury report'};
  let sent = 0, held = 0, gone = 0, checked = 0, cursor;
  do {
    const page = await env.PUSH.list({prefix: 'sub:', cursor});
    for (const k of page.keys) {
      const rec = await env.PUSH.get(k.name, 'json'); if (!rec) continue;
      checked++;
      const ch = changesFor(rec, inj.p);
      if (!ch.length) continue;
      const h = localHour(rec.tz);
      if (h >= 23 || h < 8) { held++; continue; }             // quiet hours: keep it for the morning
      const status = await send(env, rec.sub, message(ch));
      if (status === 404 || status === 410) { await env.PUSH.delete(k.name); gone++; continue; }
      if (status >= 200 && status < 300) { ch.forEach(c => { rec.seen[c.id] = c.now; }); rec.updated = Date.now(); await env.PUSH.put(k.name, JSON.stringify(rec)); sent++; }
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  await env.PUSH.put('last-run', JSON.stringify({built: inj.built, held, at: Date.now()}));
  return {built: inj.built, checked, sent, held, gone};
}

// ---------- reliable hourly site update ----------
// GitHub's own schedule skips or delays most hourly runs, so the service starts the update itself at :17.
// Needs GH_TOKEN: a fine-grained token for this repository with Actions read and write (deployed from GH_DISPATCH_TOKEN).
const REPO = 'matthewbutler01-netizen/butler-ff';
async function dispatch(env){
  if (!env.GH_TOKEN) return {skipped: 'no GH_TOKEN'};
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/update.yml/dispatches`, {method: 'POST',
    headers: {authorization: 'Bearer ' + env.GH_TOKEN, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'fumble-push', 'content-type': 'application/json'},
    body: JSON.stringify({ref: 'main'})});
  const out = {at: Date.now(), status: r.status, ok: r.status === 204};
  // GitHub reports a fine-grained token's expiry on every reply ("2027-12-13 00:00:00 -0600"); keep it for /status
  const exp = r.headers.get('github-authentication-token-expiration');
  if (exp) { const t = Date.parse(exp.replace(' ', 'T').replace(/ ([+-]\d\d)(\d\d)$/, '$1:$2').replace(' UTC', 'Z')); if (!isNaN(t)) out.tokenExpires = t; }
  if (!out.ok) out.error = (await r.text()).slice(0, 200);
  await env.PUSH.put('dispatch', JSON.stringify(out));
  return out;
}

// ---------- HTTP ----------
async function subscribe(env, body){
  const s = body && body.sub;
  if (!s || typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || !s.keys || !s.keys.p256dh || !s.keys.auth) return [{error: 'bad subscription'}, 400];
  const ids = a => Array.isArray(a) ? a.filter(x => typeof x === 'string' && x.length < 40).slice(0, 80) : [];
  const key = 'sub:' + await sha256hex(s.endpoint);
  const prev = await env.PUSH.get(key, 'json');
  const roster = ids(body.roster), seen = Object.assign({}, prev && prev.seen);
  const tags = body.tags && typeof body.tags === 'object' ? body.tags : {};
  roster.forEach(id => { if (!(id in seen)) seen[id] = typeof tags[id] === 'string' ? tags[id] : ''; });   // new players: start from what the app shows now
  Object.keys(seen).forEach(id => { if (!roster.includes(id)) delete seen[id]; });
  const rec = {sub: {endpoint: s.endpoint, keys: {p256dh: s.keys.p256dh, auth: s.keys.auth}}, roster, starters: ids(body.starters),
    tz: typeof body.tz === 'string' ? body.tz.slice(0, 64) : 'America/Chicago', seen, created: prev ? prev.created : Date.now(), updated: Date.now()};
  await env.PUSH.put(key, JSON.stringify(rec));
  return [{ok: true, players: roster.length}, 200];
}

export default {
  async fetch(req, env){
    const url = new URL(req.url), origin = req.headers.get('origin');
    if (req.method === 'OPTIONS') return new Response(null, {headers: cors(origin)});
    try {
      if (url.pathname === '/key') return json({key: (await vapid(env)).pub}, 200, origin);
      if (url.pathname === '/status') {   // health check: no secrets, no subscriber data
        const [d, r] = await Promise.all([env.PUSH.get('dispatch', 'json'), env.PUSH.get('last-run', 'json')]);
        return json({hourlyUpdate: d ? {lastTriggered: new Date(d.at).toISOString(), ok: d.ok, status: d.status, error: d.error,
            tokenExpires: d.tokenExpires ? new Date(d.tokenExpires).toISOString() : null} : (env.GH_TOKEN ? 'not run yet' : 'no token'),
          injuryCheck: r ? {lastFile: r.built, at: new Date(r.at).toISOString(), heldForMorning: r.held} : 'not run yet'}, 200, origin);
      }
      if (url.pathname.startsWith('/yahoo/')) {
        const RETURNS = [SITE, 'https://matthewbutler01-netizen.github.io/butler-ff/', 'https://ff.butlersbbq.com/', 'https://www.fourthandflex.com/', 'http://localhost:8765/', 'http://127.0.0.1:8765/'];
        if (url.pathname === '/yahoo/ready') return json({ready: yahooReady(env)}, 200, origin);
        if (!yahooReady(env)) return json({error: 'yahoo not set up'}, 503, origin);
        if (url.pathname === '/yahoo/start') return yStart(env, req, RETURNS);
        if (url.pathname === '/yahoo/callback') return yCallback(env, req, SITE);
        try { return json(await yApi(env, req, url.pathname), 200, origin); }
        catch (e) { return json({error: e.code || 'yahoo'}, e.code === 'signin' ? 401 : e.code === 'notfound' ? 404 : 502, origin); }
      }
      if (req.method !== 'POST') return json({service: 'Fourth & Flex push'}, 200, origin);
      const body = await req.json().catch(() => null);
      if (url.pathname === '/subscribe') { const [b, st] = await subscribe(env, body); return json(b, st, origin); }
      if (url.pathname === '/unsubscribe') { if (body && body.endpoint) await env.PUSH.delete('sub:' + await sha256hex(body.endpoint)); return json({ok: true}, 200, origin); }
      if (url.pathname === '/test') {
        const rec = body && body.endpoint && await env.PUSH.get('sub:' + await sha256hex(body.endpoint), 'json');
        if (!rec) return json({error: 'not subscribed'}, 404, origin);
        const st = await send(env, rec.sub, {title: 'Fourth & Flex alerts are on', body: `You'll hear about injury news for your ${rec.roster.length} players, held overnight until 8 AM.`, url: SITE + '#week', tag: 'fumble-test'});
        return json({ok: st >= 200 && st < 300, status: st}, 200, origin);
      }
      return json({error: 'not found'}, 404, origin);
    } catch (e) { return json({error: 'server'}, 500, origin); }
  },
  async scheduled(ev, env, ctx){ ctx.waitUntil(ev.cron === '17 * * * *' ? dispatch(env) : run(env)); },
};
export const _test = {encrypt, changesFor, message, b64u, unb64u, run, subscribe, vapidHeader, dispatch};
