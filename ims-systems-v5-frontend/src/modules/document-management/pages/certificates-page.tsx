import { useMemo, useState } from "react";
import { ArrowLeft, Award, Plus, type LucideIcon } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { EmptyState } from "@/shared/components/empty-state";
import { PageLoader } from "@/shared/components/ims-loader";
import { SearchInput } from "@/shared/components/search-input";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { PageHeader } from "@/shared/layout";
import { cn } from "@/shared/lib/utils";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { CertificateUploadDialog } from "../components/certificate-upload-dialog";
import { FileTypeIcon } from "../components/file-type-icon";
import { useCertificateAreas } from "../hooks/use-certificate-areas";
import { useCertificatesQuery } from "../hooks/use-document-management";
import { CERTIFICATE_CATEGORY_META } from "../lib/certificate-categories";
import { formatDocumentDate } from "../lib/format";
import {
  DOCUMENT_EVIDENCE_LABELS,
  DOCUMENT_SOURCE_MODULE_LABELS,
  type CertificateCategory,
  type CertificateDocumentRow,
} from "../types";

const CATEGORIES: CertificateCategory[] = ["company", "training", "equipment"];
const EXPIRING_DAYS = 60;

type ExpiryState = "expired" | "soon" | "valid" | null;

function expiryState(expires: string | null, now: number): ExpiryState {
  if (!expires) return null;
  const at = new Date(expires).getTime();
  if (Number.isNaN(at)) return null;
  if (at < now) return "expired";
  if (at - now <= EXPIRING_DAYS * 24 * 60 * 60 * 1000) return "soon";
  return "valid";
}

function certificateType(row: CertificateDocumentRow): string {
  if (row.evidenceType && row.evidenceType !== "none") {
    return DOCUMENT_EVIDENCE_LABELS[row.evidenceType];
  }
  return CERTIFICATE_CATEGORY_META[row.category].noun;
}

/**
 * Every certificate uploaded so far, wherever it is filed: company
 * certificates (Tender), training certificates (Training) and equipment
 * certificates (Inventory), from the modules or the "Upload a certificate"
 * card. Each opens as its controlled document.
 */
export function CertificatesPage() {
  const query = useCertificatesQuery();
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const canAdd = useCertificateAreas().length > 0;
  const [adding, setAdding] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const fromUrl = searchParams.get("category");
  const category: CertificateCategory | "all" = (
    CATEGORIES as string[]
  ).includes(fromUrl ?? "")
    ? (fromUrl as CertificateCategory)
    : "all";
  function setCategory(next: CertificateCategory | "all") {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        if (next === "all") params.delete("category");
        else params.set("category", next);
        return params;
      },
      { replace: true }
    );
  }
  const [search, setSearch] = useState("");

  const userNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of usersQuery.data?.items ?? []) {
      map.set(row.user.id, row.user.name?.trim() || row.user.email);
    }
    return map;
  }, [usersQuery.data?.items]);

  const now = Date.now();
  const items = query.data?.items ?? [];
  const expired = items.filter((row) => expiryState(row.expires, now) === "expired").length;
  const soon = items.filter((row) => expiryState(row.expires, now) === "soon").length;

  const term = search.trim().toLowerCase();
  const visible = items.filter((row) => {
    if (category !== "all" && row.category !== category) return false;
    if (!term) return true;
    return [row.name, row.fileName, row.sourceLabel, row.reference, certificateType(row)]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(term));
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Certificates"
        description="Every certificate uploaded so far: where it is filed, what it is, and when it expires."
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" asChild>
              <Link to="/documents">
                <ArrowLeft className="size-3.5" />
                Back to documents
              </Link>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canAdd}
              title={canAdd ? undefined : "You do not have permission to add certificates"}
              onClick={() => setAdding(true)}
            >
              <Plus className="size-3.5" />
              Add certificate
            </Button>
          </div>
        }
      />

      {query.isLoading ? (
        <PageLoader label="Loading certificates…" />
      ) : query.isError || !query.data ? (
        <EmptyState
          title="Unable to load certificates"
          description="Certificates could not be loaded. Try again shortly."
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No certificates yet"
          description="Upload a company, training or equipment certificate and it will appear here, with where it is filed."
          action={
            canAdd ? (
              <Button type="button" size="sm" onClick={() => setAdding(true)}>
                <Plus className="size-3.5" />
                Add certificate
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <CategoryTile
              label="All certificates"
              hint={
                expired + soon > 0
                  ? [
                      expired ? `${expired} expired` : null,
                      soon ? `${soon} expiring in ${EXPIRING_DAYS} days` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Across every module"
              }
              count={items.length}
              icon={Award}
              accent="text-success"
              soft="bg-success/10"
              selected={category === "all"}
              onClick={() => setCategory("all")}
            />
            {CATEGORIES.map((key) => {
              const meta = CERTIFICATE_CATEGORY_META[key];
              return (
                <CategoryTile
                  key={key}
                  label={meta.label}
                  hint={meta.hint}
                  count={query.data.counts[key] ?? 0}
                  icon={meta.icon}
                  accent={meta.accent}
                  soft={meta.soft}
                  selected={category === key}
                  onClick={() => setCategory(key)}
                />
              );
            })}
          </div>

          <SearchInput
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name, type, person or asset…"
          />

          {visible.length === 0 ? (
            <EmptyState
              title="No matching certificates"
              description="Try another search or category."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border-subtle bg-card">
              <table className="w-full min-w-[52rem] text-sm">
                <thead>
                  <tr className="border-b border-border-subtle text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Certificate</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Saved in</th>
                    <th className="px-4 py-3 font-medium">Expires</th>
                    <th className="px-4 py-3 font-medium">Uploaded</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const meta = CERTIFICATE_CATEGORY_META[row.category];
                    const state = expiryState(row.expires, now);
                    const moduleLabel = row.sourceModule
                      ? DOCUMENT_SOURCE_MODULE_LABELS[row.sourceModule]
                      : null;
                    const uploader = userNames.get(row.createdBy);
                    return (
                      <tr
                        key={row.id}
                        className="border-b border-border-subtle align-top last:border-0 hover:bg-muted/30"
                      >
                        <td className="px-4 py-3">
                          <Link
                            to={`/documents/repositories/${row.repositoryId}/nodes/${row.id}`}
                            className="group flex min-w-0 items-start gap-2.5"
                          >
                            <FileTypeIcon
                              type="document"
                              fileName={row.fileName}
                              className="mt-0.5 shrink-0"
                            />
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-foreground group-hover:underline">
                                {row.name}
                              </span>
                              <span className="block truncate text-[0.6875rem] text-muted-foreground">
                                {row.sourceLabel && row.sourceLabel !== row.name
                                  ? `${row.sourceLabel} · `
                                  : ""}
                                {row.reference}
                              </span>
                            </span>
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={cn(
                                "flex size-6 shrink-0 items-center justify-center rounded-md",
                                meta.soft,
                                meta.accent
                              )}
                            >
                              <meta.icon className="size-3.5" aria-hidden />
                            </span>
                            <span className="text-[0.8125rem] text-foreground">
                              {certificateType(row)}
                            </span>
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {row.sourceModule ? (
                            <Link
                              to={`/documents/modules/${row.sourceModule}`}
                              className="block text-[0.8125rem] font-medium text-primary hover:underline"
                            >
                              {moduleLabel}
                            </Link>
                          ) : null}
                          <span className="block text-[0.6875rem] text-muted-foreground">
                            {[row.repositoryName, row.path].filter(Boolean).join(" / ")}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {row.expires ? (
                            <span className="inline-flex flex-col items-start gap-1">
                              <span className="text-[0.8125rem] text-foreground">
                                {formatDocumentDate(row.expires)}
                              </span>
                              {state === "expired" ? (
                                <StatusBadge tone="destructive">Expired</StatusBadge>
                              ) : state === "soon" ? (
                                <StatusBadge tone="warning">Expiring soon</StatusBadge>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-[0.8125rem] text-muted-foreground">
                          {formatDocumentDate(row.createdOn)}
                          {uploader ? (
                            <span className="block text-[0.6875rem]">by {uploader}</span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <CertificateUploadDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}

function CategoryTile({
  label,
  hint,
  count,
  icon: Icon,
  accent,
  soft,
  selected,
  onClick,
}: {
  label: string;
  hint: string;
  count: number;
  icon: LucideIcon;
  accent: string;
  soft: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "rounded-xl border bg-card p-4 text-left transition-[border-color,box-shadow] duration-150",
        selected
          ? "border-primary/50 shadow-sm ring-1 ring-primary/20"
          : "border-border-subtle hover:border-primary/30"
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className={cn("flex size-9 items-center justify-center rounded-lg", soft, accent)}>
          <Icon className="size-4" />
        </div>
        <span className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
          {count}
        </span>
      </div>
      <p className="mt-3 text-sm font-medium text-foreground">{label}</p>
      <p className="text-[0.6875rem] text-muted-foreground">{hint}</p>
    </button>
  );
}
