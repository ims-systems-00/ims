// The canonical tender record, as the integration guide's `tenders` table (section 5.2). The Growth module stores
// the richer Opportunity document (camelCase, used by matching and bids); toRow() gives the guide's columns for a
// relational copy (reporting, a data warehouse, or a Postgres-backed service). schema.sql creates the table.
export const STAGE_TO_GUIDE = { pipeline: 'planning', tender: 'tender', award: 'award', contract: 'contract', cancelled: 'cancellation', other: 'other' };
export const PORTAL_TO_GUIDE = { fts: 'fts', cf: 'contracts_finder', pcs: 'pcs', s2w: 'sell2wales', ted: 'ted', sam: 'sam', agg: 'aggregator' };

export function toRow(o) {
  return {
    id: o.uuid || null,                                     // UUID assigned by the database on insert
    ocid: o.ocid || null,
    source_portal: PORTAL_TO_GUIDE[String(o.source).split(':')[0]] || String(o.source),
    external_notice_id: o.releaseId || o.externalId || null,
    dedup_hash: o.dedupHash || null,
    notice_stage: STAGE_TO_GUIDE[o.stage] || o.stage || null,
    title: o.title || null,
    description: o.description || null,
    buyer_name: o.buyer?.name || null,
    buyer_region: o.buyer?.region || o.regions?.[0] || o.buyer?.postcode || null,
    cpv_codes: o.cpv || [],
    value_min: o.valueMin ?? null,
    value_max: o.valueMax ?? o.value?.amount ?? null,
    currency: o.value?.currency || null,
    published_at: o.published || o.releaseDate || null,
    deadline_at: o.deadline || null,
    source_url: o.url || null,
    raw_payload_uri: o.rawPayloadUri || null,
    // Additions beyond the guide, kept because matching and alerts need them
    opportunity_id: o.id,
    also_on: (o.alsoOn || []).map(a => a.source),
    award_suppliers: o.award?.suppliers || [],
    contract_end_at: o.award?.endDate || null,
    updated_at: o.ingestedAt || null,
  };
}
