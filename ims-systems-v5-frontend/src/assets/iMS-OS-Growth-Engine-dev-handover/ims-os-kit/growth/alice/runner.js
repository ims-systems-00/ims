// Runs one Growth Engine ALICE task on the existing ALICE runner, safely.
//
//   import { runAlice } from './growth/alice/runner.js';
//   const out = await runAlice('growth_trust_extract', { fileName, text }, { call, tenant: 'Blue Manufacturing Ltd', log });
//   // out = { value, engine: 'alice' | 'fallback', reason? }   never throws
//
// `call({ task, system, user, schema, timeoutMs })` is your adapter to the live runner
// (POST /api/v1/live-compliance/alice/tasks/{task}/run). It returns ALICE's JSON (object or string).
// Order: build prompt -> call (timeout) -> parse -> schema check -> task guard -> value. Any failure -> the task's fallback.
// Logging records task, engine, latency and reason only; never the document text or the answer.
import { TASKS, SYSTEM, fill } from './tasks.js';

export function validate(schema, v, path = '$') {
  if (!schema) return null;
  const t = [].concat(schema.type || []);
  const typeOf = x => (x === null ? 'null' : Array.isArray(x) ? 'array' : Number.isInteger(x) ? 'integer' : typeof x);
  if (schema.enum && !schema.enum.includes(v)) return `${path}: not one of the allowed values`;
  if (t.length && !t.some(x => x === typeOf(v) || (x === 'number' && typeOf(v) === 'integer'))) return `${path}: expected ${t.join('|')}`;
  if (typeof v === 'string' && schema.maxLength && v.length > schema.maxLength) return `${path}: too long`;
  if (typeof v === 'string' && schema.pattern && !new RegExp(schema.pattern).test(v)) return `${path}: bad format`;
  if (typeof v === 'number' && ((schema.minimum != null && v < schema.minimum) || (schema.maximum != null && v > schema.maximum))) return `${path}: out of range`;
  if (Array.isArray(v)) { if (schema.maxItems && v.length > schema.maxItems) return `${path}: too many items`; for (let i = 0; i < v.length; i++) { const e = validate(schema.items, v[i], `${path}[${i}]`); if (e) return e; } }
  if (v && typeof v === 'object' && !Array.isArray(v)) { for (const k of schema.required || []) if (!(k in v)) return `${path}.${k}: missing`; for (const [k, s] of Object.entries(schema.properties || {})) if (k in v && v[k] !== undefined) { const e = validate(s, v[k], `${path}.${k}`); if (e) return e; } }
  return null;
}

export async function runAlice(taskId, input, { call, tenant = 'the organisation', timeoutMs = 20000, log = console, enabled = true } = {}) {
  const task = TASKS[taskId]; if (!task) throw new Error(`Unknown ALICE task ${taskId}`);
  const t0 = Date.now(); const done = (value, engine, reason) => { try { log?.info?.('alice', { task: taskId, engine, ms: Date.now() - t0, reason: reason || null }); } catch {} return { value, engine, reason }; };
  const fallback = reason => { let v; try { v = task.fallback(input); } catch (e) { v = null; reason += `; fallback failed: ${e.message}`; } return done(v, 'fallback', reason); };
  if (!enabled || typeof call !== 'function') return fallback('ALICE not configured');
  let prompt; try { prompt = task.build(input); } catch (e) { return fallback(`build failed: ${e.message}`); }
  let raw; try {
    raw = await Promise.race([call({ task: taskId, system: fill(SYSTEM, { tenant }), user: prompt.user, schema: task.schema, timeoutMs }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]);
  } catch (e) { return fallback(e.message === 'timeout' ? 'timeout' : `call failed: ${e.message}`); }
  let out; try { out = typeof raw === 'string' ? JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')) : raw; } catch { return fallback('invalid JSON'); }
  const bad = validate(task.schema, out); if (bad) return fallback(`schema: ${bad}`);
  let g; try { g = task.guard(out, input); } catch (e) { return fallback(`guard failed: ${e.message}`); }
  return g.ok ? done(g.value, 'alice') : fallback(`guard: ${g.reason}`);
}
