import { useQuery } from "@tanstack/react-query";
import { listRisks, type Risk } from "@/modules/risks";
import { statsKeys } from "./use-dashboard";

const PAGE_SIZE = 100;
const MAX_PAGES = 5;

/** Open and escalated risks, for the heat map. */
export function useOpenRisksQuery() {
  return useQuery({
    queryKey: [...statsKeys.all, "open-risks"],
    queryFn: async (): Promise<{ risks: Risk[]; truncated: boolean }> => {
      const params = { pageSize: PAGE_SIZE, sort: "score", sortDir: "desc" } as const;
      const first = await listRisks({ ...params, page: 1 });
      const pages = Math.min(first.totalPages, MAX_PAGES);
      const rest = await Promise.all(
        Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
          listRisks({ ...params, page: i + 2 })
        )
      );
      return {
        risks: [first, ...rest]
          .flatMap((page) => page.items)
          .filter((r) => r.displayStatus === "Open" || r.displayStatus === "Escalated"),
        truncated: first.totalPages > MAX_PAGES,
      };
    },
  });
}
