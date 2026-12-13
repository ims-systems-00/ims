import { useEffect } from "react";
import { ConfirmDialog } from "./confirm-dialog";
import { useConfirmStore } from "./confirm-store";

/** Mount once (AppProviders). Renders whatever `askConfirm` is waiting on. */
export function ConfirmHost() {
  const current = useConfirmStore((s) => s.current);

  useEffect(() => {
    useConfirmStore.setState((s) => ({ hosts: s.hosts + 1 }));
    return () => useConfirmStore.setState((s) => ({ hosts: Math.max(0, s.hosts - 1) }));
  }, []);

  function settle(ok: boolean) {
    const pending = useConfirmStore.getState().current;
    if (!pending) return;
    useConfirmStore.setState({ current: null });
    pending.resolve(ok);
  }

  return (
    <ConfirmDialog
      open={Boolean(current)}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
      title={current?.title ?? ""}
      description={current?.description ?? ""}
      confirmLabel={current?.confirmLabel ?? "Confirm"}
      cancelLabel={current?.cancelLabel ?? "Cancel"}
      tone={current?.tone ?? "warning"}
      onConfirm={() => settle(true)}
    />
  );
}
