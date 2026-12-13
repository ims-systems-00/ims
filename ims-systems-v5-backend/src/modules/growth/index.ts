/** ALICE Growth. Spec: docs/module-specifications/alice-growth.md */
export { createGrowthModule, type GrowthModuleDeps } from "./routes/growth.routes";
export { createGrowthAliceAdapter } from "./adapters/alice";
export { createGrowthPassportAdapter, type PassportComplianceSource } from "./adapters/passport";
export { createGrowthEngineTenderAdapter, createGrowthTenderAdapter } from "./adapters/tender";
export { GROWTH_RESOURCE } from "./types";
