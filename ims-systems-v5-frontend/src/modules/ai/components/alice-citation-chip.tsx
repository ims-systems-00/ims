import { Link } from "react-router-dom";
import { FileText, Paperclip } from "lucide-react";
import type { AiChatCitation } from "../types-chat";

type AliceCitationChipProps = {
  cite: AiChatCitation;
  onPin?: (cite: AiChatCitation) => void;
  onOpen?: (cite: AiChatCitation) => void;
};

/** "DOC-012 · v3 · §4.2 · p.7" for a document passage; null for other records. */
export function citationLocationLabel(cite: AiChatCitation): string | null {
  const loc = cite.cite;
  if (!loc) return null;
  const head =
    loc.kind === "document"
      ? cite.reference ?? cite.title
      : [cite.reference, loc.fileName ?? cite.title].filter(Boolean).join(" · ");
  return [
    head,
    loc.kind === "document" && loc.version ? `v${loc.version}` : null,
    loc.section ? `§${loc.section}` : null,
    loc.page ? `p.${loc.page}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function tooltip(cite: AiChatCitation): string {
  const loc = cite.cite;
  if (!loc) return cite.title;
  return [
    loc.kind === "document" ? cite.title : loc.fileName ?? cite.title,
    loc.kind === "attachment" && loc.parentLabel ? `Attached to ${loc.parentLabel}` : null,
    loc.section ? `Section ${loc.section}` : null,
    loc.page ? `Page ${loc.page}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Clickable citation linking to a grounded IMS record. Document passages
 * show where in the file the answer came from.
 */
export function AliceCitationChip({
  cite,
  onPin,
  onOpen,
}: AliceCitationChipProps) {
  const location = citationLocationLabel(cite);
  const Icon = cite.cite?.kind === "attachment" ? Paperclip : FileText;
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <Link
        to={cite.href}
        data-tour="alice.citation"
        className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-primary/15 bg-primary/[0.06] px-2 py-0.5 text-[0.65rem] text-primary transition hover:bg-primary/10"
        title={tooltip(cite)}
        onClick={() => onOpen?.(cite)}
      >
        {location ? <Icon className="size-3 shrink-0 opacity-70" aria-hidden /> : null}
        <span className="truncate">
          {location ?? [cite.reference, cite.title].filter(Boolean).join(" — ")}
        </span>
      </Link>
      {onPin ? (
        <button
          type="button"
          className="rounded-full px-1.5 text-[0.6rem] text-muted-foreground hover:text-primary"
          onClick={() => onPin(cite)}
        >
          Pin
        </button>
      ) : null}
    </span>
  );
}
