/* Listen together, tried without the internet: the server's own Room (worker/cyren-worker.js) runs here, with a stand-in for what Cloudflare gives it, and the pages'
   WebSocket is one that talks to it. */
const path = require('path');
let turn = 0; /* every test a server of its own: the limits (20 rooms an hour) are counted in it */
module.exports = async () => {
  globalThis.WebSocketPair = globalThis.WebSocketPair || function () { const mk = () => ({ L: {}, readyState: 1, addEventListener(t, f) { (this.L[t] = this.L[t] || []).push(f); }, serializeAttachment(x) { this.x = x; }, deserializeAttachment() { return this.x; } }), a = mk(), b = mk();
    for (const [x, y] of [[a, b], [b, a]]) { let f = 0; const wait = []; Object.defineProperty(y, 'onmsg', { get: () => f, set: g => { f = g; for (const d of wait.splice(0)) g(d); } }); x.send = d => { if (y.readyState !== 1) return; if (f) f(String(d)); else wait.push(String(d)); }; x.close = (code, r) => { if (x.readyState !== 1) return; x.readyState = 3; y.onend(code || 1005); }; } return { 0: a, 1: b }; };
  const W = await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js') + '?n=' + ++turn), rooms = new Map(), down = { on: 0 }, socks = [], store = new Map();
  const RealR = globalThis.Response;
  /* node's Response knows no 101 */
  globalThis.Response = class extends RealR { constructor(b, o) { if (o && o.status === 101) { super(null, { status: 200 }); this.webSocket = o.webSocket; } else super(b, o); } };
  const mk = id => { const data = new Map(), S = []; let R; const st = { getWebSockets: () => S.filter(w => w.readyState === 1), setWebSocketAutoResponse() {}, acceptWebSocket(w) { S.push(w); w.onmsg = d => { if (d === 'ping') { w.send('pong'); return; } R.webSocketMessage(w, d); }; w.onend = c => { w.readyState = 3; R.webSocketClose(w, c); }; },
      storage: { get: async k => data.has(k) ? JSON.parse(data.get(k)) : undefined, put: async (k, v) => { data.set(k, JSON.stringify(v)); }, deleteAll: async () => { data.clear(); }, setAlarm: async t => { st.alarm = t; } } };
    globalThis.WebSocketRequestResponsePair = globalThis.WebSocketRequestResponsePair || class {}; R = new W.Room(st, env); return { R, st, data }; };
  const env = { ROOM: { idFromName: n => n, get: n => { if (!rooms.has(n)) rooms.set(n, mk(n)); return { fetch: (u, o) => rooms.get(n).R.fetch(u instanceof Request ? u : new Request(u, o)) }; } },
    CY: { get: async (k, t) => { const v = store.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); } } };
  const call = async (p, body, tok) => { const r = await W.default.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: 'POST', headers: { 'x-cyren-token': tok || '' }, body: JSON.stringify(body) }), env); return { status: r.status, body: await r.text() }; };
  const tok = JSON.parse((await call('acct', { op: 'setup', u: 'alex', p: 'longpassword', dev: 'd1' })).body).t;
  /* before the page loads */
  const join = async ctx => {
    await ctx.exposeBinding('__room', async (_, b) => { if (down.on) return { status: 0, data: {} }; const x = await call('room', b, tok); return { status: x.status, data: JSON.parse(x.body) }; });
    await ctx.exposeBinding('__wsOpen', async ({ page }, n, url, pr) => { const tell = (k, v) => page.evaluate(([n, k, v]) => window.__wsGot && window.__wsGot(n, k, v), [n, k, v]).catch(() => {}); if (down.on) { tell('close', 1006); return; }
      const u = new URL(url.replace(/^ws/, 'http')), r = await W.default.fetch(new Request(u.href, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': pr.join(', ') } }), env); if (!r.webSocket) { tell('close', 1006); return; }
      const w = r.webSocket; let q = Promise.resolve(); const say = (k, v) => { q = q.then(() => tell(k, v)); }; w.onmsg = d => say('message', d); w.onend = c => say('close', c); page.__ws = page.__ws || {}; page.__ws[n] = w; socks.push([w, say]); say('open', 0); });
    await ctx.exposeBinding('__wsSend', ({ page }, n, d) => { const w = page.__ws && page.__ws[n]; if (w && w.readyState === 1) w.send(d); });
    await ctx.exposeBinding('__wsEnd', ({ page }, n, c) => { const w = page.__ws && page.__ws[n]; if (w) w.close(c || 1000); });
    await ctx.addInitScript(() => { const A = {}; let n = 0; window.__wsGot = (i, k, v) => { const w = A[i]; if (!w || w.readyState > 1) return; if (k === 'open') { w.readyState = 1; w.onopen && w.onopen({}); } else if (k === 'message') w.onmessage && w.onmessage({ data: v }); else { w.readyState = 3; w.onclose && w.onclose({ code: v }); } };
      window.WebSocket = class { constructor(u, p) { this.n = ++n; this.readyState = 0; A[n] = this; window.__wsOpen(this.n, String(u), p); } send(d) { window.__wsSend(this.n, d); } close(c) { this.readyState = 3; window.__wsEnd(this.n, c); } }; }); };
  /* a phone without a page, for the tests of the server alone */
  const conn = async (k, r) => { const x = await W.default.fetch(new Request('https://cypressreader.com/Cyren/api/room/ws?r=' + r, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': 'cyren, ' + k } }), env); if (!x.webSocket) return x.status;
    const w = x.webSocket, c = { w, L: [], ev: [], send: o => w.send(JSON.stringify(o)) }; w.onmsg = d => { if (d === 'pong') { c.pong = 1; return; } const m = JSON.parse(d); c.L.push(m); c[m.t] = m; if (m.t === 's' && m.ev) c.ev.push(m.ev); }; w.onend = n => { c.closed = n; }; await new Promise(r => setTimeout(r, 20)); return c; };
  return { W, rooms, call, tok, join, down, conn, cut: () => { down.on = 1; for (const [w, say] of socks.splice(0)) if (w.readyState === 1) { w.close(1006); say('close', 1006); } }, back: () => { down.on = 0; } };
};
