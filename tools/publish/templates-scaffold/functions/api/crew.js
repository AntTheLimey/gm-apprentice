// Cloudflare Pages Function: /api/crew
//   GET  ?key=crew:<campaign>:<crew>&note=<hash>   → { state, stamps, stale } | {}
//   PUT  { key, code, patch }                       → { ok, state, stamps, dropped? }   (field-by-field, server-stamped;
//                                                     dropped: the paths of values ignored as not the field's kind)
//   PUT  { key, code, seed, note, gen }             → { ok, state, stamps }   (only with no record, or an unknown note
//                                                     from a build no older than the record's: else 409 with the state)
// KV namespace bound as env.INBOX. Logic lives in crew-core.mjs; the session code is inbox-core's.
import * as core from './crew-core.mjs';
import { codeMatches } from './inbox-core.mjs';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const key = url.searchParams.get('key');
  if (!core.isValidCrewKey(key)) return json({}, 400);
  const record = await core.readRecord(env.INBOX, key);
  if (!record) return json({});
  const note = url.searchParams.get('note');
  return json({ state: core.toState(record), stamps: core.stamps(record), stale: !!note && !core.isKnown(record, note) });
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const kv = env.INBOX;
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad' }, 400); }
  if (!body || !core.isValidCrewKey(body.key)) return json({ error: 'bad' }, 400);
  const hasPatch = body.patch !== undefined;
  const hasSeed = body.seed !== undefined;
  const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (hasPatch === hasSeed) return json({ error: 'bad' }, 400);
  if (hasPatch && !object(body.patch)) return json({ error: 'bad' }, 400);
  if (hasSeed && (!object(body.seed) || typeof body.note !== 'string' || !body.note)) return json({ error: 'bad' }, 400);
  if (JSON.stringify(hasPatch ? body.patch : body.seed).length > core.MAX_PATCH_BYTES) return json({ error: 'big' }, 413);
  if (!(await codeMatches(kv, body.code))) return json({ error: 'code' }, 403);

  const now = Date.now();
  const record = await core.readRecord(kv, body.key);
  let next;
  const dropped = [];
  if (hasSeed) {
    const answer = (error) => json({ ok: false, error, state: core.toState(record), stamps: core.stamps(record) }, 409);
    if (record && core.isKnown(record, body.note)) return answer('known');
    // A page from an older build than the one that last seeded the crew (left open across a GM's republish)
    // never replaces the newer record.
    if (core.isOlder(record, body.gen)) return answer('older');
    next = core.seedRecord(body.seed, now, body.note, record, body.gen, dropped);
  } else {
    // A patch to a crew nobody has seeded has no sheet to change.
    if (!record) return json({ error: 'noseed' }, 409);
    next = core.applyPatch(record, body.patch, now, dropped);
  }
  await core.writeRecord(kv, body.key, next);
  // what was ignored as not the field's kind (text too long, a number out of range), so the phone can say so
  return json({ ok: true, state: core.toState(next), stamps: core.stamps(next), ...(dropped.length ? { dropped } : {}) });
}
