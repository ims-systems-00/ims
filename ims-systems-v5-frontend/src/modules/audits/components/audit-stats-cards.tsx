import {
  ScheduleStatsCards,
  type ScheduleCardSelection,
} from "@/shared/components/schedule-stats-cards";
import type { AuditStats } from "../types";

type AuditStatsCardsProps = {
  stats: AuditStats;
  active?: ScheduleCardSelection;
  onSelect?: (next: ScheduleCardSelection) => void;
  /** Set on the internal audits page (N2 highlights). */
  metricPrefix?: string;
};

export function AuditStatsCards(props: AuditStatsCardsProps) {
  return <ScheduleStatsCards label="Audit summary" {...props} />;
}
