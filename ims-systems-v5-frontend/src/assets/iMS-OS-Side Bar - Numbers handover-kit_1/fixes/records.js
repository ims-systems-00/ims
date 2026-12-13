// D8 audits/reviews dates, D9 journey state, D10 clause de-duplication, D11 test records.

/** D8 · One rule for status, used by the sidebar and the page. */
export function scheduleStatus(item, now = new Date(), soonDays = 30) {
  if (item.completed && item.completed.status) return 'Completed';
  const d = item.startDate || item.date || item.dueDate;
  if (!d) return 'Needs a date';
  const days = (new Date(d) - now) / 864e5;
  if (days < 0) return 'Overdue';
  if (days <= soonDays) return 'Due in 30 days';
  return 'Planned';
}
export function scheduleStats(items, now = new Date()) {
  const s = { total: items.length, Planned: 0, 'Due in 30 days': 0, Overdue: 0, 'Needs a date': 0, Completed: 0 };
  for (const it of items) s[scheduleStatus(it, now)]++;
  return s;
}

/** D9 · A journey step is done when all its clauses are implemented for the chosen standards. */
export function stepDone(step, clauseStates, standards) {
  const relevant = step.clauses.filter(c => standards.includes(c.standard));
  if (!relevant.length) return !!step.manualDone;       // steps without a clause check keep the manual flag
  return relevant.every(c => ['Implemented', 'In place', 'Sustained'].includes(clauseStates[`${c.standard}:${c.id}`]));
}

/** D10 · De-duplicate clauses before asking ALICE to explain them. */
export function uniqueClauses(clauses) {
  const seen = new Map();
  for (const c of clauses) {
    const k = c.id;
    if (!seen.has(k)) seen.set(k, { id: c.id, title: c.title, standards: [], status: c.status });
    seen.get(k).standards.push(c.standard);
  }
  return [...seen.values()].map(c => ({ ...c, label: `ISO ${c.id} (${[...new Set(c.standards)].join(', ')})` }));
}

/** D11 · Flag records that look like tests so they can be moved or hidden. */
export function looksLikeTest(title = '') {
  const t = title.trim().toLowerCase();
  return /\b(test|testing|chek|check test|dummy|asdf|lorem)\b/.test(t) || /^(n+|x+|a+|task one)$/.test(t) || t.length < 3;
}
