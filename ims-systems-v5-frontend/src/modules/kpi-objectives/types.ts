/**
 * KPI Objective frontend types — aligned with `/api/v1/kpi-objectives`.
 * Spec: docs/module-specifications/kpi-objective.md
 */

export const KPI_PRIVACY = ["Organisational", "Business unit"] as const;
export type KpiPrivacy = (typeof KPI_PRIVACY)[number];

export type KpiObjective = {
  id: string;
  organizationId: string;
  reference: string;
  value: string;
  privacy: KpiPrivacy;
  businessUnitId?: string;
  targetValue: number;
  currentValue: number;
  progressPercentage: number;
  unit: string;
  moduleType?: string;
  moduleId?: string;
  createdBy: string;
  createdOn: string;
  updatedBy: string | null;
  updatedOn: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateKpiObjectiveInput = {
  value: string;
  privacy?: KpiPrivacy;
  businessUnitId?: string | null;
  /** Optional; the current value starts at 0 and is recorded on the card. */
  targetValue?: number;
  unit?: string;
};

/** Send only what changed. The server refuses a current value above the target. */
export type UpdateKpiObjectiveInput = {
  value?: string;
  targetValue?: number;
  currentValue?: number;
  unit?: string;
};

/** "12 of 20 incidents closed": how the page shows a target and current. Never a percentage. */
export function kpiMeasureText(kpi: Pick<KpiObjective, "targetValue" | "currentValue" | "unit">): string | null {
  if (!(kpi.targetValue > 0)) return null;
  return `${kpi.currentValue} of ${kpi.targetValue}${kpi.unit ? ` ${kpi.unit}` : ""}`;
}

export type ListKpiObjectivesParams = {
  page?: number;
  pageSize?: number;
  search?: string;
  privacy?: KpiPrivacy;
  businessUnitId?: string;
  sort?: "createdOn" | "reference" | "updatedAt";
  sortDir?: "asc" | "desc";
};

export type PaginatedKpiObjectives = {
  items: KpiObjective[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};
