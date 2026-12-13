// Turn OCDS releases from Find a Tender (Central Digital Platform, ocid prefix ocds-h6vhtk) and Contracts Finder
// (ocds-b5fd17) into one Opportunity shape. Defensive: notices vary a lot, every field is optional.
// Data is Crown copyright under the Open Government Licence v3.0: show OGL_ATTRIBUTION wherever notices are shown.
export const OGL_ATTRIBUTION = 'Contains public sector information licensed under the Open Government Licence v3.0.';
export const SOURCES = {
  fts: { name: 'Find a Tender', prefix: 'ocds-h6vhtk', web: ocid => `https://www.find-tender.service.gov.uk/Procurement/${encodeURIComponent(ocid)}` },
  cf: { name: 'Contracts Finder', prefix: 'ocds-b5fd17', web: (ocid, r) => r?.id ? `https://www.contractsfinder.service.gov.uk/Notice/${encodeURIComponent(String(r.id).replace(/^ocds-b5fd17-/, '').split('-').slice(0, 5).join('-'))}` : 'https://www.contractsfinder.service.gov.uk/' },
};
export const sourceOf = ocid => (String(ocid).startsWith('ocds-b5fd17') ? 'cf' : 'fts');

const first = (...xs) => xs.find(x => x !== undefined && x !== null && x !== '');
const num = v => (v === undefined || v === null || v === '' || isNaN(+v) ? null : +v);
const clean = s => (s ? String(s).replace(/\s+/g, ' ').trim() : '');
const asArr = v => (Array.isArray(v) ? v : v ? [v] : []);

// Stage: pipeline (planning), tender (open opportunity), award (who won, when the contract ends)
export function stageOf(r) {
  const tags = asArr(r.tag).map(String);
  if (tags.some(t => /award|contract|implementation/i.test(t)) || r.awards?.length) return 'award';
  if (tags.some(t => /^tender/i.test(t)) || r.tender?.tenderPeriod?.endDate) return 'tender';
  if (tags.some(t => /planning/i.test(t))) return 'pipeline';
  return 'tender';
}

export function normalise(r) {
  if (!r || !r.ocid) return null;
  const t = r.tender || {}, src = sourceOf(r.ocid);
  const buyerParty = asArr(r.parties).find(p => asArr(p.roles).includes('buyer')) || asArr(r.parties).find(p => p.id === r.buyer?.id) || {};
  const cpv = [...new Set([t.classification, ...asArr(t.items).flatMap(i => [i.classification, ...asArr(i.additionalClassifications)]), ...asArr(t.lots).flatMap(l => asArr(l.classification))]
    .filter(c => c && /cpv/i.test(c.scheme || 'CPV') && c.id).map(c => String(c.id).replace(/-\d$/, '')))];
  const regions = [...new Set([...asArr(t.items).flatMap(i => asArr(i.deliveryAddresses).map(a => a.region)), ...asArr(t.deliveryAddresses).map(a => a.region), buyerParty.address?.region]
    .filter(Boolean).map(x => String(x).toUpperCase().replace(/^TL/, 'UK')))];          // ITL (TLx) and NUTS (UKx) treated alike
  const value = num(first(t.value?.amountGross, t.value?.amount, r.planning?.budget?.amount?.amount, t.minValue?.amount));
  const award = asArr(r.awards).find(a => a.status !== 'cancelled') || null;
  const contract = asArr(r.contracts)[0] || null;
  const text = [t.title, t.description, ...asArr(t.lots).map(l => `${l.title || ''} ${l.description || ''}`), t.otherRequirements && JSON.stringify(t.otherRequirements),
    ...asArr(t.selectionCriteria?.criteria).map(c => c.description), t.eligibilityCriteria].filter(Boolean).join('\n');
  return {
    id: `${src}:${r.ocid}`, source: src, sourceName: SOURCES[src].name, ocid: r.ocid, releaseId: r.id || null, releaseDate: r.date || null,
    stage: stageOf(r), status: t.status || null,
    title: clean(first(t.title, r.title, 'Untitled notice')), description: clean(t.description).slice(0, 4000),
    buyer: { id: buyerParty.id || r.buyer?.id || null, name: clean(first(buyerParty.name, r.buyer?.name, 'Unknown buyer')), region: buyerParty.address?.region || null, postcode: buyerParty.address?.postalCode || null },
    value: value == null ? null : { amount: value, currency: first(t.value?.currency, 'GBP') },
    deadline: first(t.tenderPeriod?.endDate, t.submissionDeadline) || null,
    published: first(t.datePublished, r.date) || null,
    futureNoticeDate: t.communication?.futureNoticeDate || null,
    category: t.mainProcurementCategory || null, cpv, regions,
    lots: asArr(t.lots).map(l => ({ id: l.id, title: clean(l.title), value: num(l.value?.amount) })),
    documents: asArr(t.documents).filter(d => d.url).map(d => ({ title: clean(first(d.title, d.documentType, 'Document')), url: d.url, format: d.format || null })),
    award: award ? { date: award.date || null, value: num(first(award.value?.amountGross, award.value?.amount)), suppliers: asArr(award.suppliers).map(s => clean(s.name)).filter(Boolean),
      endDate: first(contract?.period?.endDate, award.contractPeriod?.endDate) || null, startDate: first(contract?.period?.startDate, award.contractPeriod?.startDate) || null } : null,
    url: SOURCES[src].web(r.ocid, r), text,
  };
}

// A package from either API: { releases: [...], links?: { next } }. Duplicate releases of one procurement collapse
// to the newest (compiled view per ocid).
export function fromPackage(pkg) {
  const out = new Map();
  for (const r of asArr(pkg?.releases)) { const o = normalise(r); if (!o) continue; const prev = out.get(o.id); if (!prev || String(o.releaseDate) >= String(prev.releaseDate)) out.set(o.id, o); }
  return [...out.values()];
}
