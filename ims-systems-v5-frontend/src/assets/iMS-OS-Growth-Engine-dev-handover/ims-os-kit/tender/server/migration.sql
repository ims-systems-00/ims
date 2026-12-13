-- iMS OS Tender v2: additive migration. Creates new tables only. Does not alter or drop anything that exists,
-- so the classic Tender Hub keeps working unchanged. Postgres syntax; adjust types for your database.
-- Rollback: DROP the tables below (no other table references them).

CREATE TABLE IF NOT EXISTS tender_v2_tender (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL,                 -- same tenant key the rest of iMS OS uses
  title           text NOT NULL,
  buyer           text NOT NULL,
  deadline        timestamptz NOT NULL,
  clarification   timestamptz,
  contract_start  timestamptz,
  value_pence     bigint,
  status          text NOT NULL DEFAULT 'drafting' CHECK (status IN ('drafting','submitted','won','lost','withdrawn')),
  bid             jsonb NOT NULL,                -- bidNoBid() result at last change
  signoff         jsonb,                         -- { by, userId, at }
  snapshot_hash   text NOT NULL,                 -- snapshotHash(): the evidence this bid used
  snapshot        jsonb NOT NULL,                -- frozen copy of the records used (for audit and "what backed this claim")
  imported_from   text,                          -- classic questionnaire id, when copied from the Tender Hub (the original is never changed)
  pack_key        text,                          -- storage key of the uploaded pack (UK region bucket, private)
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tender_v2_tender_tenant ON tender_v2_tender (tenant_id, deadline);

CREATE TABLE IF NOT EXISTS tender_v2_requirement (
  tender_id   uuid NOT NULL REFERENCES tender_v2_tender(id) ON DELETE CASCADE,
  ref         text NOT NULL,
  section     text,
  text        text NOT NULL,
  type        text NOT NULL CHECK (type IN ('pass_fail','scored','price','info')),
  weight      numeric,
  limit_kind  text, limit_n integer,
  tags        text[] NOT NULL DEFAULT '{}',
  rule        jsonb,
  match       jsonb NOT NULL,                    -- { status, links[], issues[], fix }
  PRIMARY KEY (tender_id, ref)
);

CREATE TABLE IF NOT EXISTS tender_v2_answer (
  tender_id   uuid NOT NULL REFERENCES tender_v2_tender(id) ON DELETE CASCADE,
  ref         text NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  text        text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('empty','draft','accepted','approved')),
  engine      text,                              -- alice | rules | classic | human
  confidence  numeric,
  sources     text[] NOT NULL DEFAULT '{}',      -- evidence record ids
  unverified  text[] NOT NULL DEFAULT '{}',      -- figures not traced to evidence
  assignee    uuid,
  accepted_by uuid, accepted_at timestamptz,
  PRIMARY KEY (tender_id, ref, version)
);

CREATE TABLE IF NOT EXISTS tender_v2_gap (
  id          uuid PRIMARY KEY,
  tender_id   uuid NOT NULL REFERENCES tender_v2_tender(id) ON DELETE CASCADE,
  ref         text NOT NULL,
  severity    text NOT NULL CHECK (severity IN ('blocker','major','minor')),
  issue       text NOT NULL,
  fix         jsonb NOT NULL,                    -- fixRoute(): { kind, label, module, owner, days, upsell }
  owner       text, owner_user uuid,
  due         timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','accepted_risk')),
  closed_by   uuid, closed_at timestamptz
);

CREATE TABLE IF NOT EXISTS tender_v2_outcome (
  tender_id   uuid PRIMARY KEY REFERENCES tender_v2_tender(id) ON DELETE CASCADE,
  result      text NOT NULL CHECK (result IN ('won','lost')),
  value_pence bigint,
  feedback    text,
  scores      jsonb,                             -- { ref: { score, max, comment } }
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tender_v2_library (
  id            text PRIMARY KEY,
  tenant_id     uuid NOT NULL,
  tag           text NOT NULL,
  question      text NOT NULL,
  answer        text NOT NULL,
  kind          text NOT NULL DEFAULT 'answer' CHECK (kind IN ('answer','case')),
  won           boolean,
  outcome_score numeric,
  buyer         text,
  approved_at   timestamptz NOT NULL,
  review_by     timestamptz
);
CREATE INDEX IF NOT EXISTS tender_v2_library_tag ON tender_v2_library (tenant_id, tag);

CREATE TABLE IF NOT EXISTS tender_v2_audit (
  tender_id   uuid NOT NULL REFERENCES tender_v2_tender(id) ON DELETE CASCADE,
  seq         integer NOT NULL,
  event       text NOT NULL,                     -- created, answer_accepted, gap_closed, signed_off, exported, submitted, outcome
  actor       jsonb NOT NULL,
  detail      jsonb,
  at          timestamptz NOT NULL,
  prev_hash   text,
  hash        text NOT NULL,                     -- auditEvent(): sha256 chain, verify with verifyAudit()
  PRIMARY KEY (tender_id, seq)
);

CREATE TABLE IF NOT EXISTS tender_v2_facts (
  tenant_id   uuid PRIMARY KEY,
  facts       jsonb NOT NULL,                    -- legalName, companyNumber, cdpSupplierId, turnover, turnoverYear, employees, officers, accountsFiled ...
  updated_by  uuid, updated_at timestamptz NOT NULL DEFAULT now()
);

-- Feature flag: add 'tender_v2' (off) wherever your flags live. Not created here, so this migration cannot fail on a
-- missing flags table. Example only:
--   INSERT INTO feature_flags (key, enabled, org_ids) VALUES ('tender_v2', false, '{}') ON CONFLICT (key) DO NOTHING;
