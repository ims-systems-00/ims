// The portal registry. Every connector has the same shape (the adapter pattern from the integration guide):
//   { id, name, kind, needsKey, keyEnv?, defaultIntervalMin, attribution, licence,
//     fetchSince({ from, to, stages, key, settings, fetchImpl, sleep }) -> { opportunities, raw, pages, errors, rateLimited, checkpoint } }
// Portal-specific polling and parsing stay here; dedup, archive, matching and alerts never know which portal it was.
import { ingest } from '../ingest.js';
import { pcs, s2w } from './ocds-monthly.js';
import { ted } from './ted.js';
import { sam } from './sam.js';
import { OGL_ATTRIBUTION } from '../ocds.js';

// Find a Tender and Contracts Finder keep the original ingester (cursor paging, one stage per request on FTS,
// Contracts Finder's 403 stop); this wrapper only adds the raw pages for the archive.
const STAGE_NAMES = { pipeline: 'planning', tender: 'tender', award: 'award' };
function govUk(id, name, intervalMin) {
  return {
    id, name, kind: 'ocds', needsKey: false, defaultIntervalMin: intervalMin, attribution: OGL_ATTRIBUTION, licence: 'OGL-UK-3.0',
    async fetchSince({ from, to = new Date(), stages = ['pipeline', 'tender', 'award'], fetchImpl, sleep }) {
      const raw = [];
      const run = await ingest(id, { from, to, stages: stages.map(s => STAGE_NAMES[s] || s), fetchImpl, sleep, onRaw: (body, url) => raw.push({ url, body }) });
      return { ...run, raw, errors: run.errors.map(e => ({ ...e, message: e.message || `HTTP ${e.status}` })) };
    },
  };
}
export const fts = govUk('fts', 'Find a Tender', 15);
// Contracts Finder: no new opportunities since the Procurement Act (24 Feb 2025); still publishes awards for
// procurements started under the 2015 regulations. Daily, awards only, for renewal tracking.
export const cf = { ...govUk('cf', 'Contracts Finder', 1440), defaultStages: ['award'] };

export const PORTALS = { fts, cf, pcs, s2w, ted, sam };

// Rollout phases from the guide, with what the Procurement Act changed.
export const PHASES = {
  1: { label: 'UK national', portals: ['fts', 'cf'] },
  2: { label: 'UK devolved', portals: ['pcs', 's2w'] },
  3: { label: 'International', portals: ['ted', 'sam'] },
};

// Default schedule per portal. Settings can override interval, stages and on/off per portal.
export const DEFAULT_SCHEDULE = {
  fts: { on: true, intervalMin: 15, stages: ['pipeline', 'tender', 'award'] },
  cf: { on: true, intervalMin: 1440, stages: ['award'] },
  pcs: { on: true, intervalMin: 30, stages: ['pipeline', 'tender'], awardsEveryMin: 1440 },
  s2w: { on: true, intervalMin: 30, stages: ['pipeline', 'tender'], awardsEveryMin: 1440 },
  ted: { on: false, intervalMin: 360, stages: ['pipeline', 'tender', 'award'] },
  sam: { on: false, intervalMin: 360, stages: ['pipeline', 'tender', 'award'] },
};
