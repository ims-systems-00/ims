// Sidebar numbers: one rule for every badge, one count shared with the module pages, and the breakdown the hover
// card shows. Pure ES module. The server builds each module's counts with the SAME function the module's tiles use,
// then calls summarise() for /nav-summary (v2). The browser renders the result; it never recounts.
//
// Line tones:  bad  = overdue, expired, lapsed, missing mandatory evidence, P1, a bid deadline today or passed
//              soon = due within 30 days, waiting on someone, or a risk to manage (high risk, quarantined kit)
//              info = context only, never counted
// Badge:       sum of bad lines (red); if none, sum of soon lines (amber); if none, no badge. Always a number.

export const MODULE_ORDER = ['dashboard', 'documents', 'compliance', 'tender', 'inventory', 'training', 'risks', 'incidents', 'audits', 'reviews', 'ofi', 'suppliers', 'tasks'];
const L = (key, label, tone, href, one) => ({ key, label, tone, href, one });

// What each module counts, in the order the card lists it. `one` is the singular label.
export const DEFINITIONS = {
  dashboard:  { label: 'Live Dashboard', href: '/', lines: [L('overdue', 'items overdue', 'bad', '/?brief=overdue', 'item overdue'), L('dueThisWeek', 'due this week', 'soon', '/?brief=week'), L('comingUp', 'coming up', 'info', '/?brief=all')] },
  documents:  { label: 'Documents', href: '/documents', lines: [L('reviewsOverdue', 'reviews overdue', 'bad', '/documents/review?status=overdue', 'review overdue'), L('signaturesOverdue', 'signatures overdue', 'bad', '/documents/signatures?status=overdue', 'signature overdue'),
    L('awaitingApproval', 'versions awaiting approval', 'soon', '/documents/review?status=awaiting-approval', 'version awaiting approval'), L('reviewsDueSoon', 'reviews due in 30 days', 'soon', '/documents/review?status=due-soon', 'review due in 30 days'), L('signaturesWaiting', 'signatures waiting', 'soon', '/documents/signatures?status=waiting', 'signature waiting')] },
  compliance: { label: 'Compliance', href: '/compliance/live', lines: [L('lapsed', 'clauses lapsed', 'bad', '/compliance/live?status=lapsed', 'clause lapsed'), L('atRisk', 'clauses at risk', 'soon', '/compliance/live?status=at-risk', 'clause at risk'), L('inPlace', 'in place', 'info', '/compliance/live?status=in-place')] },
  tender:     { label: 'Tender', href: '/tender', lines: [L('dueToday', 'bids due today or late', 'bad', '/tender?due=today', 'bid due today or late'), L('dueThisWeek', 'bids due in 7 days', 'soon', '/tender?due=week', 'bid due in 7 days'), L('open', 'open bids', 'info', '/tender?status=open', 'open bid')] },
  inventory:  { label: 'Inventory', href: '/inventory', lines: [L('overdueChecks', 'checks overdue', 'bad', '/inventory/inspections?status=overdue', 'check overdue'), L('quarantined', 'quarantined', 'soon', '/inventory/assets?status=quarantined'), L('dueSoon', 'checks due in 30 days', 'soon', '/inventory/inspections?status=due-soon', 'check due in 30 days')] },
  training:   { label: 'Training', href: '/training', lines: [L('expired', 'expired', 'bad', '/training/matrix?status=expired'), L('dueSoon', 'due in 30 days', 'soon', '/training/matrix?status=due-soon'), L('missing', 'not yet trained', 'info', '/training/matrix?status=missing')] },
  risks:      { label: 'Risks', href: '/risks', lines: [L('high', 'high', 'soon', '/risks?score=high'), L('reviewOverdue', 'reviews overdue', 'bad', '/risks?review=overdue', 'review overdue'), L('open', 'open', 'info', '/risks?status=open'), L('escalated', 'escalated', 'info', '/risks?status=escalated')] },
  incidents:  { label: 'Incidents', href: '/incidents', lines: [L('p1Open', 'P1 open', 'bad', '/incidents?priority=P1&status=open'), L('notInvestigated', 'not investigated', 'soon', '/incidents?investigation=none'), L('open', 'open', 'info', '/incidents?status=open'), L('escalated', 'escalated', 'info', '/incidents?status=escalated')] },
  audits:     { label: 'Audits', href: '/audits/internal', lines: [L('overdue', 'audits overdue', 'bad', '/audits/internal?status=overdue', 'audit overdue'), L('needsDate', 'need a date', 'soon', '/audits/internal?status=needs-date', 'needs a date'), L('scheduled', 'scheduled', 'info', '/audits/internal?status=scheduled')] },
  reviews:    { label: 'Reviews', href: '/management-reviews', lines: [L('overdue', 'reviews overdue', 'bad', '/management-reviews?status=overdue', 'review overdue'), L('upcoming', 'upcoming', 'info', '/management-reviews?status=upcoming')] },
  ofi:        { label: 'OFI', href: '/ofi', lines: [L('unowned', 'have no owner', 'soon', '/ofi?owner=none', 'has no owner'), L('open', 'open', 'info', '/ofi?status=open')] },
  suppliers:  { label: 'Suppliers', href: '/suppliers', lines: [L('docsExpired', 'documents expired', 'bad', '/suppliers/documents?status=expired', 'document expired'), L('docsMissing', 'documents missing', 'bad', '/suppliers/documents?status=missing', 'document missing'),
    L('evalsOverdue', 'evaluations overdue', 'bad', '/suppliers/evaluations?status=overdue', 'evaluation overdue'), L('docsExpiring', 'documents expiring in 30 days', 'soon', '/suppliers/documents?status=expiring', 'document expiring in 30 days')] },
  tasks:      { label: 'Tasks', href: '/tasks', lines: [L('overdue', 'overdue', 'bad', '/tasks?status=overdue'), L('dueThisWeek', 'due this week', 'soon', '/tasks?status=due-week'), L('unassigned', 'with no assignee', 'info', '/tasks?assignee=none')] },
};

// Product or an organisation can change what counts without a code change, e.g. count untrained people in the
// Training badge, or every open incident: configure({ training: { missing: 'bad' }, incidents: { open: 'bad' } })
let OVERRIDES = {};
export function configure(overrides = {}) { OVERRIDES = overrides || {}; }
const toneOf = (id, l) => OVERRIDES[id]?.[l.key] || l.tone;

const word = (line, n) => (n === 1 && line.one ? line.one : line.label);

// counts: { overdueChecks: 2, quarantined: 1, ... }  extra: { clause?: {ref, status, text}, updatedAt? }
export function summarise(id, counts = {}, extra = {}) {
  const def = DEFINITIONS[id]; if (!def) throw new Error(`No sidebar definition for ${id}`);
  const lines = def.lines.map(l => ({ key: l.key, count: Math.max(0, +counts[l.key] || 0), label: word(l, +counts[l.key] || 0), tone: toneOf(id, l), href: l.href }));
  const sum = t => lines.filter(l => l.tone === t).reduce((n, l) => n + l.count, 0);
  const bad = sum('bad'), soon = sum('soon');
  const badge = bad ? { value: bad, tone: 'bad' } : soon ? { value: soon, tone: 'soon' } : null;
  const shown = lines.filter(l => l.count > 0);
  // Grey line: what the badge counts first, then one piece of context. Nothing to do -> say so.
  const lead = shown.filter(l => l.tone === (badge?.tone || 'info')); const rest = shown.filter(l => !lead.includes(l));
  const sub = [...lead, ...rest].slice(0, 2).map(l => `${l.count} ${l.label}`).join(' · ') || 'Nothing to do';
  const status = badge?.tone === 'bad' ? 'Needs action' : badge ? 'Due soon' : 'Up to date';
  return { id, label: def.label, href: def.href, badge, sub, status, lines: shown, clause: extra.clause || null, updatedAt: extra.updatedAt || null,
    aria: `${def.label}. ${status}. ${shown.map(l => `${l.count} ${l.label}`).join(', ') || 'Nothing to do'}.` };
}

// The whole sidebar from every module's counts
export function navSummary(all = {}, clauses = {}, updatedAt = null) { return MODULE_ORDER.filter(id => all[id]).map(id => summarise(id, all[id], { clause: clauses[id] || null, updatedAt })); }

// Which items changed between two summaries (for the flash): old and new badge value, better or worse
export function changes(before = [], after = []) {
  const prev = Object.fromEntries(before.map(x => [x.id, x]));
  return after.filter(x => prev[x.id] && (prev[x.id].badge?.value || 0) !== (x.badge?.value || 0) || prev[x.id] && prev[x.id].sub !== x.sub)
    .map(x => { const a = prev[x.id].badge?.value || 0, b = x.badge?.value || 0; return { id: x.id, from: a, to: b, better: b < a ? true : b > a ? false : null }; });
}

// Honest freshness for the card footer and the collapsed tooltip
export function freshness(updatedAt, now = new Date(), live = true) {
  const s = Math.max(0, Math.round((now - new Date(updatedAt)) / 1000));
  const ago = s < 5 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
  return live ? { live: true, text: `Live · updated ${ago}` } : { live: false, text: `Updated ${ago} · live feed off, checking every minute` };
}

// Today's live numbers (Blue Manufacturing, 4 Dec 2026 13:50), read from each module page
export const SAMPLE_COUNTS = {
  dashboard: { overdue: 8, dueThisWeek: 4, comingUp: 64 },
  documents: { reviewsOverdue: 2, awaitingApproval: 0, signaturesWaiting: 0 },
  compliance: { lapsed: 5, atRisk: 3, inPlace: 4 },
  tender: { dueToday: 1, dueThisWeek: 0, open: 2 },
  inventory: { overdueChecks: 2, quarantined: 1, dueSoon: 2 },
  training: { expired: 4, dueSoon: 10, missing: 81 },
  risks: { high: 1, reviewOverdue: 0, open: 28, escalated: 3 },
  incidents: { p1Open: 7, notInvestigated: 3, open: 13, escalated: 3 },
  audits: { overdue: 1, needsDate: 5, scheduled: 6 },
  reviews: { overdue: 35, upcoming: 2 },
  ofi: { unowned: 3, open: 13 },
  suppliers: { docsExpired: 2, docsMissing: 1, evalsOverdue: 1, docsExpiring: 2 },
  tasks: { overdue: 8, dueThisWeek: 0, unassigned: 1 },
};
export const SAMPLE_CLAUSES = {
  inventory: { ref: 'ISO 9001 8.1', status: 'lapsed', text: 'ISO 9001 8.1 has lapsed because of the 2 overdue checks. 7.1.5 is not started.' },
  training: { ref: 'ISO 9001 7.2', status: 'lapsed', text: 'ISO 9001 7.2 has lapsed because of the 4 expired competences.' },
  audits: { ref: 'ISO 9001 9.2', status: 'lapsed', text: 'ISO 9001 9.2 has lapsed: the last internal audit was completed 10 Oct 2024. One is booked for 11 Dec.' },
  reviews: { ref: 'ISO 9001 9.3', status: 'at risk', text: 'ISO 9001 9.3 should be at risk with 35 reviews overdue. The page currently says 100% compliant (L22).' },
  incidents: { ref: 'ISO 9001 9.1', status: 'at risk', text: 'ISO 9001 9.1 is at risk: 3 incidents have no investigation.' },
  compliance: { ref: 'ISO 9001', status: '50%', text: 'ISO 9001 is 50% in place today. ISO 14001 47%, ISO 45001 44%.' },
};
// What the sidebar shows today, for comparison (from GET /api/v1/nav-summary, 13:50)
export const TODAY = [
  { id: 'dashboard', label: 'Live Dashboard', sub: 'Rating 366 · Unverified' }, { id: 'documents', label: 'Documents', sub: '2 past review', badge: { kind: 'count', value: 2, tone: 'warn' } },
  { id: 'compliance', label: 'Compliance', sub: 'ISO 9001 · 21% sustained', badge: { kind: 'count', value: 6, tone: 'bad' } }, { id: 'tender', label: 'Tender', sub: '2 bids in progress', badge: { kind: 'dot', tone: 'warn' } },
  { id: 'inventory', label: 'Inventory', sub: '2 checks overdue', badge: { kind: 'dot', tone: 'warn' } }, { id: 'training', label: 'Training', sub: '54% in date', badge: { kind: 'count', value: 4, tone: 'warn' } },
  { id: 'risks', label: 'Risks', sub: '31 open · 1 high' }, { id: 'incidents', label: 'Incidents', sub: '16 open · 7 P1', badge: { kind: 'count', value: 16, tone: 'bad' } },
  { id: 'audits', label: 'Audits', sub: '6 need a date' }, { id: 'reviews', label: 'Reviews', sub: '35 overdue', badge: { kind: 'dot', tone: 'warn' } },
  { id: 'ofi', label: 'OFI', sub: '13 open' }, { id: 'suppliers', label: 'Suppliers', sub: '5 docs expired or expiring', badge: { kind: 'count', value: 5, tone: 'warn' } },
  { id: 'tasks', label: 'Tasks', sub: '1 due this week', badge: { kind: 'count', value: 1, tone: 'warn' } }];

// ---------- Non-breaking: v2 items keep every field the current sidebar reads ----------
// Today's front end reads { id, sub, health?, badge?: { kind: 'count'|'dot', value?, tone: 'warn'|'bad' } }.
// toLegacyItem() returns exactly that shape (so the current sidebar renders the clearer numbers with NO front-end
// change), plus extra optional fields the new hover card reads. Unknown fields are ignored by the current code.
export function toLegacyItem(s, { keepHealth } = {}) {   // health is dropped: today 4 modules already have none, so the sidebar handles its absence
  const item = { id: s.id, sub: s.sub };
  if (keepHealth != null) item.health = keepHealth;
  if (s.badge) item.badge = { kind: 'count', value: s.badge.value, tone: s.badge.tone === 'bad' ? 'bad' : 'warn' };
  return { ...item, v: 2, status: s.status, lines: s.lines, clause: s.clause, updatedAt: s.updatedAt, aria: s.aria };
}

// ---------- Live first: which sidebar items a save touches ----------
// Front end: in the global MutationCache.onSuccess, call the existing nrt().refresh(modulesTouched(url)) so the person
// who saved sees the sidebar change within a second, even if the live stream is down.
// Server: after the write commits, publish module.summary.changed { modules: modulesTouched(path) } for that org.
const TOUCH = [
  [/\/inventory/, ['inventory', 'compliance', 'dashboard']], [/\/training/, ['training', 'compliance', 'dashboard']], [/\/risks/, ['risks', 'compliance', 'dashboard']],
  [/\/incidents/, ['incidents', 'compliance', 'dashboard']], [/\/audits/, ['audits', 'compliance', 'dashboard']], [/\/management-reviews/, ['reviews', 'compliance', 'dashboard']],
  [/\/ofi/, ['ofi', 'compliance']], [/\/supplier/, ['suppliers', 'compliance', 'dashboard']], [/\/tasks/, ['tasks', 'dashboard']], [/\/tender/, ['tender', 'dashboard']],
  [/\/document/, ['documents', 'compliance', 'dashboard']], [/\/compliance|\/live-compliance\/clauses/, ['compliance', 'dashboard']]];
export function modulesTouched(url = '') { const path = String(url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/api\/v1/, ''); const hit = TOUCH.find(([re]) => re.test(path)); return hit ? hit[1] : []; }
