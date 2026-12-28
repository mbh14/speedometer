const allowedOrigin = 'https://mbh14.github.io';
const fields = new Set(['speed','location','heading','elevation','acceleration','trip','average','odometer','eta']);
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function send(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type':'application/json', 'Cache-Control':'no-store',
      'Access-Control-Allow-Origin':allowedOrigin
    }
  });
}
function readingsOnly(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const entries = Object.entries(input);
  if (entries.some(([field,value]) => !fields.has(field) ||
    (value !== null && (typeof value !== 'string' || value.length > 160)))) return null;
  return Object.fromEntries(entries);
}
async function limitedBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error('Missing body');
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const item = await reader.read();
    if (item.done) break;
    size += item.value.byteLength;
    if (size > 4096) {
      await reader.cancel();
      throw Error('Body too large');
    }
    text += decoder.decode(item.value,{stream:true});
  }
  const input = JSON.parse(text + decoder.decode());
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid body');
  return input;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (origin && origin !== allowedOrigin) return send({ error:'Unsupported origin.' },403);
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && path === '/health') return send({ ok:true });
    if (path !== '/live') return send({ error:'Not found.' },404);
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers:{
      'Access-Control-Allow-Origin':allowedOrigin,
      'Access-Control-Allow-Methods':'POST',
      'Access-Control-Allow-Headers':'Content-Type',
      'Access-Control-Max-Age':'600'
    }});
    if (request.method !== 'POST') return send({ error:'Not found.' },404);
    let input;
    try { input = await limitedBody(request); }
    catch { return send({error:'Invalid sharing request.'},400); }
    const singleton = env.LIVE_SESSIONS.get(env.LIVE_SESSIONS.idFromName('speedometer'));
    return singleton.fetch(new Request('https://relay.internal/session',{
      method:'POST', body:JSON.stringify(input)
    }));
  }
};

export class SpeedometerSessions {
  constructor() { this.sessions = new Map(); }

  async fetch(request) {
    const input = await request.json();
    const now = Date.now();
    for (const [code, session] of this.sessions) {
      if (now - session.at >= 30000) this.sessions.delete(code);
      else if (now - session.at >= 5000) session.readings = null;
    }
    if (input.action === 'create') {
      const readings = readingsOnly(input.readings);
      if (!readings || !Object.keys(readings).length) return send({error:'Choose at least one reading.'},400);
      if (this.sessions.size >= 64) return send({error:'Sharing is busy. Try again shortly.'},503);
      let code;
      do {
        code = Array.from(crypto.getRandomValues(new Uint8Array(12)), n => alphabet[n & 31]).join('');
      } while (this.sessions.has(code));
      const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2,'0')).join('');
      this.sessions.set(code,{token,at:now,readings});
      return send({code,token});
    }
    const session = this.sessions.get(input.code);
    if (!session) return send({error:'Session ended or code not found.'},404);
    if (input.action === 'read') return send({readings:session.readings,ageMs:now-session.at});
    if (input.token !== session.token) return send({error:'Sender access required.'},403);
    if (input.action === 'stop') {
      this.sessions.delete(input.code);
      return send({stopped:true});
    }
    if (input.action === 'publish') {
      const readings = readingsOnly(input.readings);
      if (!readings) return send({error:'Invalid readings.'},400);
      session.at = now;
      session.readings = readings;
      return send({ok:true});
    }
    return send({error:'Invalid sharing action.'},400);
  }
}
