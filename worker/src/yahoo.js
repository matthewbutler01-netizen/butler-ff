// Yahoo Fantasy import, server side. Yahoo needs an OAuth sign-in, so the service holds each person's Yahoo tokens
// under a random session id that only their browser knows, calls Yahoo's Fantasy API for them (read only), and
// returns a small, normalized copy of the league. Needs YAHOO_CLIENT_ID and YAHOO_CLIENT_SECRET.
//
// Storage (KV namespace PUSH):
//   yst:<state>   {ret}                                  10-minute sign-in state (CSRF check)
//   yh:<sid>      {access, refresh, exp, guid, at}       a signed-in session; expires a year after last use

const AUTH = 'https://api.login.yahoo.com/oauth2/';
const API = 'https://fantasysports.yahooapis.com/fantasy/v2/';
const YEAR = 365 * 24 * 3600;

const rand = n => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const redirectUri = req => new URL('/yahoo/callback', req.url).href;
export const yahooReady = env => !!(env.YAHOO_CLIENT_ID && env.YAHOO_CLIENT_SECRET);

async function token(env, req, form){
  const r = await fetch(AUTH + 'get_token', {method: 'POST', headers: {
    authorization: 'Basic ' + btoa(env.YAHOO_CLIENT_ID + ':' + env.YAHOO_CLIENT_SECRET), 'content-type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams(Object.assign({redirect_uri: redirectUri(req)}, form))});
  if (!r.ok) throw Object.assign(new Error('token ' + r.status), {code: 'auth'});
  return r.json();
}

// /yahoo/start?return=<page>  ->  Yahoo's sign-in page
export async function yStart(env, req, allowed){
  const ret = new URL(req.url).searchParams.get('return') || allowed[0];
  if (!allowed.some(a => ret.startsWith(a))) return new Response('Unknown return address', {status: 400});
  const state = rand(18);
  await env.PUSH.put('yst:' + state, JSON.stringify({ret}), {expirationTtl: 600});
  const u = new URL(AUTH + 'request_auth');
  u.search = new URLSearchParams({client_id: env.YAHOO_CLIENT_ID, redirect_uri: redirectUri(req), response_type: 'code', state, language: 'en-us'});
  return Response.redirect(u.href, 302);
}

// /yahoo/callback?code&state  ->  back to fumble with #yahoo=<session id>
export async function yCallback(env, req, fallback){
  const q = new URL(req.url).searchParams, state = q.get('state') || '';
  const st = state && await env.PUSH.get('yst:' + state, 'json');
  if (st) await env.PUSH.delete('yst:' + state);
  const back = (st && st.ret) || fallback;
  if (!st) return Response.redirect(back + '#yahoo-error=expired', 302);
  if (q.get('error') || !q.get('code')) return Response.redirect(back + '#yahoo-error=' + encodeURIComponent(q.get('error') || 'denied'), 302);
  try {
    const t = await token(env, req, {grant_type: 'authorization_code', code: q.get('code')});
    const sid = rand(32);
    await env.PUSH.put('yh:' + sid, JSON.stringify({access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in || 3600) * 1000, guid: t.xoauth_yahoo_guid || '', at: Date.now()}), {expirationTtl: YEAR});
    return Response.redirect(back + '#yahoo=' + sid, 302);
  } catch (e) { return Response.redirect(back + '#yahoo-error=signin', 302); }
}

async function access(env, req, sid, force){
  const s = sid && await env.PUSH.get('yh:' + sid, 'json');
  if (!s) throw Object.assign(new Error('nosession'), {code: 'signin'});
  if (!force && Date.now() < s.exp - 60000) return s.access;
  const t = await token(env, req, {grant_type: 'refresh_token', refresh_token: s.refresh}).catch(() => null);
  if (!t) { await env.PUSH.delete('yh:' + sid); throw Object.assign(new Error('expired'), {code: 'signin'}); }
  Object.assign(s, {access: t.access_token, refresh: t.refresh_token || s.refresh, exp: Date.now() + (t.expires_in || 3600) * 1000, at: Date.now()});
  await env.PUSH.put('yh:' + sid, JSON.stringify(s), {expirationTtl: YEAR});
  return s.access;
}
async function yget(env, req, sid, path){
  for (let i = 0; i < 2; i++) {
    const tok = await access(env, req, sid, i > 0);
    const r = await fetch(API + path + (path.includes('?') ? '&' : '?') + 'format=json', {headers: {authorization: 'Bearer ' + tok}});
    if (r.status === 401 && i === 0) continue;
    if (r.status === 404) throw Object.assign(new Error('notfound'), {code: 'notfound'});
    if (!r.ok) throw Object.assign(new Error('yahoo ' + r.status), {code: 'yahoo'});
    return (await r.json()).fantasy_content;
  }
  throw Object.assign(new Error('auth'), {code: 'signin'});
}

// ---------- Yahoo's JSON: arrays of one-key objects and numbered collections ----------
export const merge = a => Array.isArray(a) ? a.reduce((o, x) => Array.isArray(x) ? Object.assign(o, merge(x)) : (x && typeof x === 'object' ? Object.assign(o, x) : o), {}) : (a || {});
export const coll = o => o && typeof o === 'object' ? Object.keys(o).filter(k => /^\d+$/.test(k)).sort((a, b) => a - b).map(k => o[k]) : [];
const TEAM = {LAR: 'LA', WSH: 'WAS', JAC: 'JAX', LVR: 'LV', OAK: 'LV', SD: 'LAC', STL: 'LA'};
const teamAbbr = t => { t = String(t || '').toUpperCase(); return TEAM[t] || t; };
const SLOT = {'QB': 'QB', 'RB': 'RB', 'WR': 'WR', 'TE': 'TE', 'W/R/T': 'FLEX', 'W/R': 'FLEX', 'W/T': 'FLEX', 'R/T': 'FLEX', 'Q/W/R/T': 'SFLEX', 'K': 'K', 'DEF': 'DST', 'BN': 'BENCH'};
const SLOT_LABEL = {FLEX: 'FLEX', SFLEX: 'SUPER_FLEX', DST: 'DEF'};

export function normLeagues(fc){
  const user = coll(fc.users)[0], games = user ? coll(merge(user.user).games) : [];
  return games.flatMap(g => coll(merge(g.game).leagues).map(l => merge(l.league)))
    .map(l => ({key: l.league_key, name: l.name, teams: +l.num_teams || 0, season: +l.season || 0, week: +l.current_week || 0, scoring: l.scoring_type}));
}
export function normLeague(meta, settingsFc, rosterFc, standFc, scoreFc){
  const L0 = merge(settingsFc.league[0] ? [settingsFc.league[0]] : []), set = merge((settingsFc.league[1] || {}).settings);
  const slots = {QB: 0, RB: 0, WR: 0, TE: 0, FLEX: 0, SFLEX: 0, K: 0, DST: 0, BENCH: 0};
  (set.roster_positions || []).forEach(x => { const rp = x.roster_position || x; const k = SLOT[rp.position]; if (k) slots[k] += +rp.count || 0; });
  const mod = {}; (((set.stat_modifiers || {}).stats) || []).forEach(x => { const s = x.stat || x; mod[+s.stat_id] = +s.value; });
  const players = r => coll(((coll(r)[0] || {}).players) || r.players).map(p => {
    const a = p.player || p, m = merge(a[0]), sel = merge(((a.find && a.find(x => x && x.selected_position)) || {}).selected_position);
    return {yid: m.player_key || m.player_id, name: (m.name && m.name.full) || '', team: teamAbbr(m.editorial_team_abbr), pos: m.display_position === 'DEF' || m.position_type === 'DT' ? 'DST' : String(m.primary_position || m.display_position || '').split(',')[0], slot: sel.position || 'BN'};
  });
  const teams = coll(((rosterFc.league[1] || {}).teams)).map(t => {
    const parts = t.team, m = merge(parts[0]), r = (parts.find(x => x && x.roster) || {}).roster;
    return {id: +m.team_id, key: m.team_key, name: m.name, mine: +m.is_owned_by_current_login === 1 || coll(m.managers).some(x => +((x.manager || x).is_current_login) === 1),
      faab: m.faab_balance != null ? +m.faab_balance : null, players: r ? players(r) : []};
  });
  const st = {}; coll((((standFc.league[1] || {}).standings || [])[0] || {}).teams).forEach(t => {
    const p = t.team, m = merge(p[0]), s = merge(p.slice(1)).team_standings || {}; const o = s.outcome_totals || {};
    st[+m.team_id] = {w: +o.wins || 0, l: +o.losses || 0, t: +o.ties || 0, f: +s.points_for || 0};
  });
  teams.forEach(t => Object.assign(t, st[t.id] || {w: 0, l: 0, t: 0, f: 0}));
  const sb = merge((scoreFc.league[1] || {}).scoreboard ? [scoreFc.league[1].scoreboard] : []);
  const mu = coll(((sb['0'] || {}).matchups) || sb.matchups).map((x, i) => coll(((x.matchup || x)['0'] || {}).teams).map(t => +merge(t.team[0]).team_id));
  return {key: meta.league_key || L0.league_key, name: L0.name || meta.name, week: +(L0.current_week || 0), size: +L0.num_teams || teams.length,
    slots, rec: mod[11] ?? 0, ptd: mod[5] ?? 4, int: mod[6] ?? -1, faab: String(set.uses_faab) === '1',
    keeper: String(set.uses_keeper || '0') !== '0' || +set.max_keepers > 0, teams, matchups: mu};
}

// One week: every team's points and the week's pairings, plus per-player points (with lineup slot) for the teams asked for.
export function normWeek(scoreFc, teamFcs){
  const sb = merge((scoreFc.league[1] || {}).scoreboard ? [scoreFc.league[1].scoreboard] : []);
  const teams = {}, matchups = [];
  coll(((sb['0'] || {}).matchups) || sb.matchups).forEach(x => {
    const pair = coll(((x.matchup || x)['0'] || {}).teams).map(t => { const m = merge(t.team[0]), rest = merge(t.team.slice(1));
      teams[+m.team_id] = {id: +m.team_id, pts: +((rest.team_points || {}).total) || 0}; return +m.team_id; });
    if (pair.length) matchups.push(pair);
  });
  teamFcs.forEach(fc => {
    const parts = fc.team, m = merge(parts[0]), r = (parts.find(x => x && x.roster) || {}).roster;
    const players = coll(((coll(r)[0] || {}).players) || (r || {}).players).map(p => {
      const a = p.player || p, pm = merge(a[0]), rest = merge(a.slice(1));
      return {yid: pm.player_key || pm.player_id, name: (pm.name && pm.name.full) || '', team: teamAbbr(pm.editorial_team_abbr),
        pos: pm.display_position === 'DEF' || pm.position_type === 'DT' ? 'DST' : String(pm.primary_position || pm.display_position || '').split(',')[0],
        slot: merge(rest.selected_position).position || 'BN', pts: +((rest.player_points || {}).total) || 0};
    });
    const t = teams[+m.team_id] || (teams[+m.team_id] = {id: +m.team_id, pts: 0});
    t.players = players;
  });
  return {teams: Object.values(teams), matchups};
}

// /yahoo/leagues, /yahoo/league?key= and /yahoo/week?key=&week=&teams=1,2   (Authorization: Bearer <session id>)
export async function yApi(env, req, path){
  const sid = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (path === '/yahoo/forget') { if (sid) await env.PUSH.delete('yh:' + sid); return {ok: true}; }
  if (path === '/yahoo/leagues') {
    const season = +(new URL(req.url).searchParams.get('season')) || new Date().getUTCFullYear();
    return {leagues: normLeagues(await yget(env, req, sid, `users;use_login=1/games;game_codes=nfl;seasons=${season}/leagues`))};
  }
  if (path === '/yahoo/league') {
    const key = new URL(req.url).searchParams.get('key') || '';
    if (!/^\d+\.l\.\d+$/.test(key)) throw Object.assign(new Error('badkey'), {code: 'notfound'});
    const [s, r, t, b] = await Promise.all(['settings', 'teams/roster', 'standings', 'scoreboard'].map(x => yget(env, req, sid, `league/${key}/${x}`)));
    return {league: normLeague({league_key: key}, s, r, t, b)};
  }
  if (path === '/yahoo/week') {
    const q = new URL(req.url).searchParams, key = q.get('key') || '', week = +q.get('week') || 0;
    if (!/^\d+\.l\.\d+$/.test(key) || week < 1 || week > 22) throw Object.assign(new Error('badkey'), {code: 'notfound'});
    const ids = (q.get('teams') || '').split(',').map(Number).filter(n => n > 0 && n < 40).slice(0, 4);
    const [score, ...tf] = await Promise.all([yget(env, req, sid, `league/${key}/scoreboard;week=${week}`),
      ...ids.map(id => yget(env, req, sid, `team/${key}.t.${id}/roster;week=${week}/players/stats;type=week;week=${week}`))]);
    return {week, ...normWeek(score, tf)};
  }
  throw Object.assign(new Error('nope'), {code: 'notfound'});
}
