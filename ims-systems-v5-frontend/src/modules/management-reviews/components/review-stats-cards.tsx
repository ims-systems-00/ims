import {
  ScheduleStatsCards,
  type ScheduleCardSelection,
} from "@/shared/components/schedule-stats-cards";
import type { ManagementReviewStats } from "../types";

type ReviewStatsCardsProps = {
  stats: ManagementReviewStats;
  active?: ScheduleCardSelection;
  onSelect?: (next: ScheduleCardSelection) => void;
};

export function ReviewStatsCards(props: ReviewStatsCardsProps) {
  return <ScheduleStatsCards label="Management review summary" metricPrefix="reviews" {...props} />;
}
