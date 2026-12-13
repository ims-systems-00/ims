import { Sparkles } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { useDocumentKnowledgeStatusQuery } from "../hooks/use-ai";
import { useAliceChatStore } from "../store/use-alice-chat-store";
import type { AiDocumentKnowledgeStatus } from "../types-chat";

type AskAliceDocumentProps = {
  nodeId: string;
  reference: string;
  name: string;
  href: string;
};

/** Quiet line: whether ALICE can read this file. Null while loading or when off. */
export function AliceReadabilityHint({ nodeId, className }: { nodeId: string; className?: string }) {
  const query = useDocumentKnowledgeStatusQuery(nodeId);
  const data = query.data;
  if (!data || !data.enabled) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[0.75rem]",
        data.status === "indexed" ? "text-muted-foreground" : "text-muted-foreground/90",
        className
      )}
      title={hintTitle(data)}
      data-testid="alice-readability"
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", dotClass(data.status))} aria-hidden />
      {data.label}
      {data.status === "indexed" && data.pages ? ` (${data.pages} page${data.pages === 1 ? "" : "s"})` : ""}
    </span>
  );
}

function dotClass(status: AiDocumentKnowledgeStatus["status"]): string {
  if (status === "indexed") return "bg-success";
  if (status === "pending") return "animate-pulse bg-info";
  if (status === "failed") return "bg-destructive";
  return "bg-warning";
}

function hintTitle(data: AiDocumentKnowledgeStatus): string {
  if (data.status === "indexed") return "ALICE answers questions from this file's text, with page references.";
  if (data.status === "pending") return "ALICE is reading this file. It is usually ready within a minute.";
  if (data.status === "scan_unreadable") {
    return "This file is a scan with no text layer. ALICE answers from its details only (title, owner, review date).";
  }
  return data.reason ?? "ALICE answers from this document's details only.";
}

/**
 * "Ask ALICE" for one document: opens the chat with the document pinned, so
 * questions are answered from its content. Next to it, whether ALICE can
 * read the file.
 */
export function AskAliceAboutDocument({ nodeId, reference, name, href }: AskAliceDocumentProps) {
  const pinRecord = useAliceChatStore((s) => s.pinRecord);
  const openSidebar = useAliceChatStore((s) => s.openSidebar);
  return (
    <div className="flex items-center gap-3">
      <AliceReadabilityHint nodeId={nodeId} className="hidden sm:inline-flex" />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          pinRecord({ module: "documents", id: nodeId, label: `${reference} ${name}`, href });
          openSidebar();
        }}
      >
        <Sparkles className="size-3.5" />
        Ask ALICE
      </Button>
    </div>
  );
}
