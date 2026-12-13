import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Sparkles, Upload } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { useAliceChatStore } from "@/modules/ai/store/use-alice-chat-store";
import { useDataImportWizardStore } from "@/modules/data-import/store/data-import-wizard-store";
import {
  IMPORTABLE_MODULES,
  type ImportableModule,
} from "@/modules/data-import/types";
import {
  EMPTY_STATE_CATALOGUE,
  type EmptyStateDoneData,
  type EmptyStateModule,
} from "./catalogue";
import { EMPTY_STATE_ILLUSTRATIONS } from "./illustrations";
import "./module-empty-state.css";

export type ModuleEmptyStateKind =
  | "first-use"
  | "done"
  | "no-results"
  | "no-access"
  | "error";

type ModuleEmptyStateProps = {
  module: EmptyStateModule;
  /**
   * - `first-use`: the module has no records for this organisation
   * - `done`: records exist but nothing is open / due
   * - `no-results`: a search or filter returned nothing
   * - `no-access`: the user's role cannot see the module
   * - `error`: the list failed to load
   */
  state?: ModuleEmptyStateKind;
  /** Main call to action (create flow). Hidden when omitted. */
  onPrimary?: () => void;
  /** `data-tour` id for the primary button (setup guide). */
  primaryTourId?: string;
  /**
   * Import handler. Defaults to the Data Import wizard when the module is
   * supported there; pass `false` to hide the button.
   */
  onImport?: (() => void) | false;
  importLabel?: string;
  /** ALICE handler. Defaults to opening ALICE with the catalogue prompt. */
  onAlice?: () => void;
  onClearFilters?: () => void;
  onRetry?: () => void;
  onRequestAccess?: () => void;
  query?: string;
  admin?: string;
  doneData?: EmptyStateDoneData;
  compact?: boolean;
  /** Extra actions rendered after the standard ones. */
  extraActions?: ReactNode;
  className?: string;
};

/** Handover module key → Data Import wizard module key. */
const IMPORT_MODULE: Partial<Record<EmptyStateModule, ImportableModule>> = {
  risks: "risks",
  incidents: "incidents",
};

/**
 * Module empty state — replaces "No data available" with what the section is
 * for, the ISO clause it proves, one main action plus import and ALICE, and an
 * example preview. Copy lives in `EMPTY_STATE_CATALOGUE`.
 */
export function ModuleEmptyState({
  module,
  state = "first-use",
  onPrimary,
  primaryTourId,
  onImport,
  importLabel = "Import from a spreadsheet",
  onAlice,
  onClearFilters,
  onRetry,
  onRequestAccess,
  query,
  admin,
  doneData = {},
  compact = false,
  extraActions,
  className,
}: ModuleEmptyStateProps) {
  const entry = EMPTY_STATE_CATALOGUE[module];
  const navigate = useNavigate();
  const openFloat = useAliceChatStore((s) => s.openFloat);
  const queueSend = useAliceChatStore((s) => s.queueSend);
  const setImportModule = useDataImportWizardStore((s) => s.setModule);
  const [exampleOpen, setExampleOpen] = useState(false);

  const importTarget = IMPORT_MODULE[module];
  const importHandler =
    onImport === false
      ? undefined
      : (onImport ??
        (entry.import &&
        importTarget &&
        (IMPORTABLE_MODULES as readonly string[]).includes(importTarget)
          ? () => {
              setImportModule(importTarget);
              navigate("/data-import");
            }
          : undefined));

  const aliceHandler =
    onAlice ??
    (entry.alice
      ? () => {
          openFloat();
          queueSend(entry.alice!.prompt);
        }
      : undefined);

  const nameLower = entry.name.toLowerCase();
  let art = entry.art;
  let title: string;
  let line: string;
  let chip: ReactNode = null;
  let actions: ReactNode = null;

  if (state === "first-use") {
    title = entry.title;
    line = entry.line;
    if (entry.clause) {
      chip = (
        <div className="ims-es-clause">
          <span>{entry.clause}</span>
          <span className="ims-es-chip">Not started</span>
        </div>
      );
    }
    actions = (
      <>
        {onPrimary ? (
          <Button type="button" data-tour={primaryTourId} onClick={onPrimary}>
            <Plus />
            {entry.primary.label}
          </Button>
        ) : null}
        {importHandler ? (
          <Button type="button" variant="outline" onClick={importHandler}>
            <Upload />
            {importLabel}
          </Button>
        ) : null}
        {aliceHandler && entry.alice ? (
          <Button
            type="button"
            variant="outline"
            className="ims-es-btn-alice"
            onClick={aliceHandler}
          >
            <Sparkles />
            {entry.alice.label}
          </Button>
        ) : null}
        {entry.example ? (
          <Button
            type="button"
            variant="ghost"
            className="text-primary"
            aria-expanded={exampleOpen}
            onClick={() => setExampleOpen((open) => !open)}
          >
            {exampleOpen ? "Hide example" : "Show me an example"}
          </Button>
        ) : null}
      </>
    );
  } else if (state === "done") {
    art = "done";
    [title, line] = entry.done(doneData);
    if (entry.clause) {
      chip = (
        <div className="ims-es-clause">
          <span>{entry.clause}</span>
          <span className="ims-es-chip good">Up to date</span>
        </div>
      );
    }
  } else if (state === "no-results") {
    art = "noresults";
    title = query
      ? `No ${nameLower} match "${query}"`
      : `No ${nameLower} match these filters`;
    line = "Try a different word, or clear the filters to see everything.";
    actions = onClearFilters ? (
      <Button type="button" variant="outline" onClick={onClearFilters}>
        Clear filters
      </Button>
    ) : null;
  } else if (state === "no-access") {
    art = "noaccess";
    title = `You don't have access to ${entry.name}`;
    line = `Your role can't view this area.${admin ? ` ${admin} can give you access.` : " Ask an administrator for access."}`;
    actions = onRequestAccess ? (
      <Button type="button" variant="outline" onClick={onRequestAccess}>
        Request access
      </Button>
    ) : null;
  } else {
    art = "noresults";
    title = `${entry.name} didn't load`;
    line =
      "Something went wrong on our side. Your data is safe. Try again in a moment.";
    actions = onRetry ? (
      <Button type="button" onClick={onRetry}>
        Try again
      </Button>
    ) : null;
  }

  return (
    <div
      className={cn(
        "ims-es",
        compact && "compact",
        state === "done" && "ims-es-done-in",
        className
      )}
      role="region"
      aria-label={entry.name}
    >
      <div
        className="ims-es-art"
        aria-hidden="true"
        // Trusted, bundled artwork from the empty states handover.
        dangerouslySetInnerHTML={{ __html: EMPTY_STATE_ILLUSTRATIONS[art] }}
      />
      <div>
        <h3>{title}</h3>
        <p className="ims-es-line">{line}</p>
        {chip}
        {actions || extraActions ? (
          <div className="ims-es-actions">
            {actions}
            {extraActions}
          </div>
        ) : null}
      </div>
      {state === "first-use" && entry.example && exampleOpen ? (
        <div className="ims-es-example">
          <div className="lbl">Example: how this looks once set up</div>
          <table>
            <thead>
              <tr>
                {entry.example.cols.map((col) => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entry.example.rows.map((row) => (
                <tr key={row.join("|")}>
                  {row.map((cell, index) => (
                    <td key={`${index}-${cell}`}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
