-- Canonical tender table from the Tender Portal API Integration Guide, section 5.2, plus the few columns the
-- Growth module needs for matching and renewals. PostgreSQL 13+. toRow() in canonical.js produces these columns.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS tenders (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ocid                VARCHAR(128),
  source_portal       VARCHAR(32)  NOT NULL,      -- fts, contracts_finder, pcs, sell2wales, ted, sam, aggregator
  external_notice_id  VARCHAR(128),
  dedup_hash          CHAR(64),
  notice_stage        VARCHAR(32)  NOT NULL,      -- planning, tender, award, contract, cancellation
  title               TEXT         NOT NULL,
  description         TEXT,
  buyer_name          VARCHAR(255),
  buyer_region        VARCHAR(128),
  cpv_codes           TEXT[]       NOT NULL DEFAULT '{}',
  value_min           NUMERIC(15,2),
  value_max           NUMERIC(15,2),
  currency            CHAR(3),
  published_at        TIMESTAMPTZ,
  deadline_at         TIMESTAMPTZ,
  source_url          TEXT,
  raw_payload_uri     TEXT,
  -- additions
  opportunity_id      VARCHAR(160) NOT NULL UNIQUE,   -- the Growth module's id, e.g. fts:ocds-h6vhtk-04a1b2
  also_on             TEXT[]       NOT NULL DEFAULT '{}',
  award_suppliers     TEXT[]       NOT NULL DEFAULT '{}',
  contract_end_at     DATE,
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
  search              TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(description,'') || ' ' || coalesce(buyer_name,''))) STORED
);
CREATE INDEX IF NOT EXISTS tenders_ocid_idx       ON tenders (ocid);
CREATE INDEX IF NOT EXISTS tenders_dedup_hash_idx ON tenders (dedup_hash);
CREATE INDEX IF NOT EXISTS tenders_deadline_idx   ON tenders (deadline_at) WHERE notice_stage = 'tender';
CREATE INDEX IF NOT EXISTS tenders_cpv_idx        ON tenders USING GIN (cpv_codes);
CREATE INDEX IF NOT EXISTS tenders_search_idx     ON tenders USING GIN (search);
CREATE INDEX IF NOT EXISTS tenders_contract_end   ON tenders (contract_end_at) WHERE notice_stage IN ('award','contract');

CREATE TABLE IF NOT EXISTS tender_saved_searches (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      VARCHAR(64) NOT NULL,
  user_id     VARCHAR(64) NOT NULL,
  name        VARCHAR(80) NOT NULL,
  criteria    JSONB       NOT NULL,                   -- cpv, regions, keywords, excludeKeywords, valueMin/Max, sources, stages, buyers, minDaysLeft
  frequency   VARCHAR(10) NOT NULL DEFAULT 'instant', -- instant | daily
  active      BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tender_saved_searches_org ON tender_saved_searches (org_id) WHERE active;

CREATE TABLE IF NOT EXISTS tender_alerts (
  key         TEXT PRIMARY KEY,                       -- search:opportunity:kind[:deadline] — makes alerts idempotent
  search_id   UUID NOT NULL REFERENCES tender_saved_searches(id) ON DELETE CASCADE,
  org_id      VARCHAR(64) NOT NULL,
  user_id     VARCHAR(64) NOT NULL,
  opportunity_id VARCHAR(160) NOT NULL,
  kind        VARCHAR(20) NOT NULL,                   -- new, stage:tender, deadline, cancelled, award, value
  headline    TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);

-- MongoDB equivalent (the Growth module's default store):
--   db.growth_opportunities.createIndex({ id: 1 }, { unique: true })
--   db.growth_opportunities.createIndex({ ocid: 1 })
--   db.growth_opportunities.createIndex({ dedupHash: 1 })
--   db.growth_opportunities.createIndex({ stage: 1, deadline: 1 })
--   db.growth_saved_searches.createIndex({ orgId: 1, active: 1 })
--   db.growth_alerts.createIndex({ key: 1 }, { unique: true })
--   db.growth_state.createIndex({ id: 1 }, { unique: true })
