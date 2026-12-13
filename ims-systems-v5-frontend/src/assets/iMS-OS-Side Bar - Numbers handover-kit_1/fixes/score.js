// iMS OS · score display fixes (D2, D3, D7). Pure functions, no dependencies.
// Input: the object returned by GET /api/v1/relyable/dashboard -> data

/** D3 · Round module points so they add up exactly to the rating (largest remainder). */
export function roundModulePoints(modules, rating) {
  const rows = modules.map((m, i) => ({ i, floor: Math.floor(m.points), rem: m.points - Math.floor(m.points) }));
  let left = Math.round(rating) - rows.reduce((a, r) => a + r.floor, 0);
  rows.sort((a, b) => b.rem - a.rem);
  for (const r of rows) { if (left <= 0) break; if (r.rem > 0) { r.floor += 1; left -= 1; } }
  const out = modules.map(m => ({ ...m }));
  rows.forEach(r => { out[r.i].pointsShown = r.floor; });
  return out;
}

/** D2 · Turn cap reasons that carry type codes into named items, and keep every cap. */
export function capsWithItems(caps, modules) {
  const index = {};
  for (const m of modules) for (const it of m.items) index[it.type] = { type: it.type, label: it.label, module: m.name, moduleId: m.id, state: it.state };
  return caps.map(c => {
    const codes = (c.reason.split(':')[1] || '').split(',').map(s => s.trim()).filter(s => index[s]);
    return {
      limit: c.limit,
      title: codes.length ? 'Missing or expired mandatory evidence' : c.reason.replace('Verified-evidence ratio below 50%', 'Less than half of your evidence is verified at source'),
      items: codes.map(code => index[code])
    };
  }).sort((a, b) => a.limit - b.limit);
}

/** D7 · Every raise-it item, with the assumption stated. levelFactor: verification level -> share of max. */
export function explainRaiseIt(raiseIt, modules, levelFactor = { 1: 0.6, 2: 0.85, 3: 1 }) {
  const items = {};
  for (const m of modules) for (const it of m.items) items[it.type] = { ...it, module: m.name };
  return raiseIt.map(r => {
    const it = items[r.type] || {};
    const optional = it.state === 'optional';
    const full = it.max ? Math.round(it.max) : null;
    const how = r.level === 3 ? 'if sealed by an auditor' : r.level === 2 ? 'if verified by the issuer or certification body' : 'if uploaded';
    return {
      type: r.type, label: r.label, module: it.module || null, gain: r.delta,
      text: `+${r.delta} ${how}` + (full && full > r.delta ? ` (up to +${full})` : '') + (optional ? ' · optional, counts once added' : ''),
      afterCap: r.afterCap
    };
  });
}

/** Score = min(raw, active limits, 1000). Used for what-if previews. */
export function simulate(base, gains, limits = []) {
  const raw = base + gains.reduce((a, g) => a + g, 0);
  return Math.min(raw, ...limits, 1000);
}

/** Plain-language replacement for "Not synced yet". */
export function lastUpdatedText(lastSyncedAt, computedAt, now = new Date()) {
  const t = lastSyncedAt || computedAt;
  if (!t) return 'Not calculated yet';
  const mins = Math.round((now - new Date(t)) / 60000);
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
  return lastSyncedAt ? `Last updated ${ago}` : `Calculated ${ago} · module updates not connected yet`;
}
