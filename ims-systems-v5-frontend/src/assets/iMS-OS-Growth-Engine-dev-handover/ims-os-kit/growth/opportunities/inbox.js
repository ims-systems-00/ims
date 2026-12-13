// The forwarding inbox: each organisation gets bids@<slug>.ims-os.com. Anything forwarded there (a buyer's
// invitation, a portal alert, a supplier questionnaire) becomes an opportunity. Works with any inbound-email
// service that posts { from, to, subject, text, html, attachments[] } (AWS SES + Lambda, Postmark, SendGrid).
import { createHash } from 'node:crypto';
import { extractRequirements } from './requirements.js';

export const inboxAddress = slug => `bids@${String(slug).toLowerCase().replace(/[^a-z0-9-]/g, '')}.ims-os.com`;
export const orgFromAddress = to => (String(to).match(/bids@([a-z0-9-]+)\.ims-os\.com/i) || [])[1] || null;

const PORTALS = [['proactis', 'Proactis'], ['delta-esourcing', 'Delta eSourcing'], ['in-tend', 'In-tend'], ['atamis', 'Atamis'], ['jaggaer', 'Jaggaer'], ['bravosolution', 'Jaggaer (Bravo)'],
  ['mytenders', 'MyTenders'], ['sell2wales', 'Sell2Wales'], ['publiccontractsscotland', 'Public Contracts Scotland'], ['eu-supply', 'EU-Supply'], ['ariba', 'SAP Ariba'], ['coupa', 'Coupa'], ['achilles', 'Achilles'], ['find-tender', 'Find a Tender'], ['contractsfinder', 'Contracts Finder']];
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function parseDate(s) {
  let m = s.match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/); if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return iso(y, +m[2], +m[1]); }
  m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})/i); if (m) return iso(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = s.match(/(\d{4})-(\d{2})-(\d{2})/); if (m) return iso(+m[1], +m[2], +m[3]); return null;
}
const iso = (y, mo, d) => (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null);
const timeNear = s => { const m = s.match(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?/i) || s.match(/\b(\d{1,2})\s*(am|pm)\b/i); if (!m) return null; let h = +m[1]; const mm = m[3] !== undefined && /\d/.test(m[2]) ? +m[2] : 0; const ap = (m[3] || m[2] || '').toLowerCase(); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; };

export function parseForwarded(msg = {}) {
  const subject = String(msg.subject || '').replace(/^\s*((fwd?|fw|re)\s*:\s*)+/i, '').trim();
  const body = String(msg.text || String(msg.html || '').replace(/<[^>]+>/g, ' ')).replace(/\r/g, '');
  const all = `${subject}\n${body}`;
  const origFrom = (body.match(/^\s*From:\s*(.+)$/im) || [])[1] || msg.from || '';
  const buyer = (origFrom.match(/^"?([^"<@]+?)"?\s*</) || [])[1]?.trim() || (origFrom.match(/@([a-z0-9-]+)\./i) || [])[1]?.replace(/-/g, ' ') || 'Unknown buyer';
  let deadline = null; const dl = all.match(/(deadline|closing date|close[sd]? (on|at)|return(ed)? by|submit(ted)? by|responses? (due|by)|no later than)[^\n]{0,80}/i);
  if (dl) { const d = parseDate(dl[0]); if (d) { const t = timeNear(dl[0]); deadline = t ? `${d}T${t}:00` : `${d}T12:00:00`; } }
  const money = all.match(/(estimated |contract |total )?value[^\n£]{0,30}£\s?([\d,.]+)\s*(m|million|k)?/i);
  let value = null; if (money) { value = parseFloat(money[2].replace(/,/g, '')); const u = (money[3] || '').toLowerCase(); if (u.startsWith('m')) value *= 1e6; else if (u === 'k') value *= 1e3; }
  const links = [...new Set((all.match(/https?:\/\/[^\s<>"')]+/g) || []))];
  const portal = PORTALS.find(([k]) => links.some(l => l.toLowerCase().includes(k)))?.[1] || null;
  const atts = (msg.attachments || []).map(a => ({ filename: a.filename, contentType: a.contentType, size: a.size, kind: /questionnaire|pqq|\bsq\b|selection|supplier (info|onboarding|form)/i.test(a.filename) ? 'questionnaire' : /itt|tender|specification|spec\b/i.test(a.filename) ? 'tender-pack' : 'other' }));
  const kind = atts.some(a => a.kind === 'questionnaire') || /questionnaire|onboarding|supplier (assessment|form)|\bPQQ\b|\bSQ\b/i.test(all) ? 'questionnaire' : 'tender';
  const id = 'inbox:' + createHash('sha256').update(`${subject}|${buyer}|${deadline}`).digest('hex').slice(0, 16);
  return { id, source: 'inbox', sourceName: portal ? `Email · ${portal}` : 'Forwarded email', stage: 'tender', kind, title: subject || 'Forwarded opportunity', description: body.slice(0, 4000),
    buyer: { name: buyer.replace(/\b\w/g, c => c.toUpperCase()), id: null, region: null }, value: value ? { amount: value, currency: 'GBP' } : null, deadline, published: msg.date || new Date().toISOString(),
    cpv: [], regions: [], lots: [], documents: atts, portal, links, url: links[0] || null, text: all, requirements: extractRequirements(all) };
}
