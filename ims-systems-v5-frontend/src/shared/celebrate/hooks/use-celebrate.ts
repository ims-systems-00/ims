import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { relyableKeys } from "@/modules/relyable/hooks/use-relyable";
import { celebrate, type MediumOptions } from "../celebrate";

/**
 * `celebrate` bound to React Query: a medium moment with `points: true`
 * refetches the Relyable rating so the navbar chip can fly the real change.
 */
export function useCelebrate() {
  const queryClient = useQueryClient();
  return useMemo(() => {
    function medium(el: HTMLElement | null | undefined, options: MediumOptions = {}) {
      celebrate.medium(el, options);
      if (options.points) {
        void queryClient.invalidateQueries({
          queryKey: relyableKeys.dashboard(),
        });
      }
    }
    return {
      ...celebrate,
      medium,
      /**
       * Medium moment on `[data-celebrate-id={id}]` after the next paint (e.g.
       * once a sheet is back in view mode). A `[data-celebrate-status]` inside
       * it slides in, so a changed status badge reads as the change.
       */
      async mediumAt(id: string, options: MediumOptions = {}) {
        await celebrate.nextFrame();
        const el = celebrate.target(id);
        const status = el?.querySelector<HTMLElement>("[data-celebrate-status]");
        if (status) celebrate.slideIn(status);
        medium(el, options);
      },
    };
  }, [queryClient]);
}
