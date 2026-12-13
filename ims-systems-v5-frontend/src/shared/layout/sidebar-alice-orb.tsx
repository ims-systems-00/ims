import { useAliceChatStore } from "@/modules/ai";
import { signalSetupEvent } from "@/modules/setup-guide";
import { cn } from "@/shared/lib/utils";

/** Opens the org-wide ALICE chat. Animates faster while ALICE is answering. */
export function SidebarAliceOrb({ collapsed }: { collapsed: boolean }) {
  const open = useAliceChatStore((s) => s.surface === "float");
  const streaming = useAliceChatStore((s) => s.streaming);
  const toggleFloat = useAliceChatStore((s) => s.toggleFloat);
  const sub = streaming ? "Answering…" : open ? "Chat is open" : "Type a question";

  return (
    <button
      type="button"
      className={cn(
        "ims-sb-alice focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-primary",
        streaming && "is-busy"
      )}
      aria-label="Ask ALICE"
      aria-expanded={open}
      data-alice-float="orb"
      data-tour="alice.fab"
      data-nav-label={collapsed ? "Ask ALICE" : undefined}
      data-nav-sub={collapsed ? sub : undefined}
      onClick={() => {
        toggleFloat();
        if (!open) signalSetupEvent("alice.opened");
      }}
    >
      <span className="ims-sb-orb" aria-hidden>
        <span className="ims-sb-orb-glass" />
        <span className="ims-sb-wave">
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
      </span>
      {collapsed ? null : (
        <span className="ims-sb-label min-w-0 flex-1 text-left" aria-hidden>
          <span className="block truncate font-medium leading-tight">Ask ALICE</span>
          <span className="ims-sb-sub">{sub}</span>
        </span>
      )}
    </button>
  );
}
