import { useEffect, useRef, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { AliceDraftNotice, useAliceDraftStore, useInventoryDraft } from "@/modules/ai";
import { EmptyState } from "@/shared/components/empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { FormField } from "@/shared/components/form-field";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { cn } from "@/shared/lib/utils";
import {
  useCreateInventoryStockMutation,
  useInventoryStockQuery,
  useMoveInventoryStockMutation,
  useUpdateInventoryStockMutation,
} from "../hooks/use-inventory";
import {
  STOCK_MOVE_TYPES,
  type InventoryStockItem,
  type StockMoveType,
} from "../types";
import { PageLoader } from "@/shared/components/ims-loader";

type InventoryStockPanelProps = {
  canCreate?: boolean;
  /** Stock item from the link (`stock=<id>`): highlighted and scrolled to. */
  focusId?: string | null;
};

type StockDraft = ReturnType<typeof useInventoryDraft>;

export function InventoryStockPanel({
  canCreate = true,
  focusId,
}: InventoryStockPanelProps) {
  const stockQuery = useInventoryStockQuery();
  const createMutation = useCreateInventoryStockMutation();
  const action = useSheetAction();
  const [createOpen, setCreateOpen] = useState(false);
  const [adjustId, setAdjustId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const createDraft = useInventoryDraft(["create_stock_item"]);
  const editDraft = useInventoryDraft(["update_stock_item"]);
  const focusRow = useRef<HTMLSpanElement>(null);

  const items = stockQuery.data ?? [];

  // ALICE's drafts open the matching form once.
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    const d = createDraft ?? editDraft;
    if (!d || !canCreate || openedFor.current === d.key) return;
    openedFor.current = d.key;
    if (d.draft.kind === "create_stock_item") {
      setCreateOpen(true);
    } else if (d.draft.record?.id) {
      setEditId(d.draft.record.id);
      setAdjustId(null);
    }
  }, [createDraft, editDraft, canCreate]);

  // Scroll to the linked item once it has loaded (not on every refetch).
  const focusReady = Boolean(focusId && stockQuery.data?.some((i) => i.id === focusId));
  useEffect(() => {
    if (focusReady) {
      window.requestAnimationFrame(() => focusRow.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }));
    }
  }, [focusReady, focusId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            Consumables &amp; stock
          </h2>
          <p className="text-sm text-muted-foreground">
            Min/max levels, batch and expiry. Low stock can raise a purchase
            task.
          </p>
        </div>
        {canCreate ? (
          <Button type="button" onClick={() => setCreateOpen((v) => !v)}>
            <Plus className="size-4" /> Add item
          </Button>
        ) : null}
      </div>

      {createOpen && canCreate ? (
        <CreateStockForm
          key={createDraft?.key ?? "create"}
          draft={createDraft}
          pending={createMutation.isPending}
          onCancel={() => setCreateOpen(false)}
          onSubmit={async (body) => {
            const res = await action.run("inventory.stock.create", {
              save: () => createMutation.mutateAsync(body),
              fromSaved: (saved) => ({
                code: saved.code,
                name: saved.name,
                qty: String(saved.qty),
                min: String(saved.min),
              }),
              close: () => setCreateOpen(false),
              errorMessage: "Unable to create stock item",
            });
            if (res.status === "saved" && createDraft) {
              markDraftSaved(createDraft.key, {
                reference: res.saved.code,
                href: `/inventory?view=stock&stock=${encodeURIComponent(res.saved.id)}`,
              });
            }
          }}
        />
      ) : null}

      {stockQuery.isLoading ? (
        <PageLoader label="Loading stock…" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No stock items"
          description="Add consumables to track levels and expiry."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border-subtle">
          <table className="ims-table w-full min-w-[820px]">
            <thead>
              <tr>
                <th>Code</th>
                <th>Item</th>
                <th>Location</th>
                <th>On hand</th>
                <th>Min / max</th>
                <th>Batch · expiry</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <EntityTableRow
                  key={item.id}
                  className={cn(item.id === focusId && "bg-primary/[0.06] ring-1 ring-inset ring-primary/30")}
                >
                  <td className="whitespace-nowrap font-mono font-semibold">
                    <span ref={item.id === focusId ? focusRow : undefined} data-focused={item.id === focusId ? "true" : undefined}>
                      {item.code}
                    </span>
                  </td>
                  <td>{item.name}</td>
                  <td>{item.location || "—"}</td>
                  <td>{item.qty}</td>
                  <td>
                    {item.min} / {item.max}
                  </td>
                  <td>
                    {item.batch || "—"}
                    {item.expiry ? ` · ${item.expiry}` : ""}
                  </td>
                  <td>
                    <StockStateBadge state={item.state} />
                  </td>
                  <td className="whitespace-nowrap">
                    {canCreate ? (
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Edit ${item.code}`}
                          onClick={() => {
                            setEditId((id) => (id === item.id ? null : item.id));
                            setAdjustId(null);
                          }}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAdjustId((id) => (id === item.id ? null : item.id));
                            setEditId(null);
                          }}
                        >
                          Adjust
                        </Button>
                      </div>
                    ) : null}
                  </td>
                </EntityTableRow>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editId && items.some((i) => i.id === editId) ? (
        <EditStockForm
          key={`${editId}:${editDraft?.draft.record?.id === editId ? editDraft.key : ""}`}
          item={items.find((i) => i.id === editId)!}
          draft={editDraft?.draft.record?.id === editId ? editDraft : null}
          onClose={() => setEditId(null)}
          onSaved={(item) => {
            if (editDraft?.draft.record?.id === item.id) {
              markDraftSaved(editDraft.key, {
                reference: item.code,
                href: `/inventory?view=stock&stock=${encodeURIComponent(item.id)}`,
              });
            }
          }}
        />
      ) : null}

      {adjustId ? (
        <AdjustStockForm
          item={items.find((i) => i.id === adjustId)!}
          onClose={() => setAdjustId(null)}
        />
      ) : null}
    </div>
  );
}

function StockStateBadge({ state }: { state?: string }) {
  const tone =
    state === "ok"
      ? "success"
      : state === "expsoon" || state === "low"
        ? "warning"
        : state === "expired"
          ? "destructive"
          : "neutral";
  return <StatusBadge tone={tone}>{state ?? "—"}</StatusBadge>;
}

function CreateStockForm({
  draft,
  pending,
  onSubmit,
  onCancel,
}: {
  draft?: StockDraft;
  pending: boolean;
  onSubmit: (body: {
    code: string;
    name: string;
    location?: string;
    qty?: number;
    min?: number;
    max?: number;
    batch?: string;
    expiry?: string | null;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  // ALICE never fills the quantity: the user enters it (a stock movement in all but name).
  const f = draft?.draft.fields ?? {};
  const text = (k: string) => (typeof f[k] === "string" ? (f[k] as string) : "");
  const num = (k: string) => (typeof f[k] === "number" ? String(f[k]) : "0");
  const [code, setCode] = useState(text("code"));
  const [name, setName] = useState(text("name"));
  const [location, setLocation] = useState(text("location"));
  const [qty, setQty] = useState("0");
  const [min, setMin] = useState(num("min"));
  const [max, setMax] = useState(num("max"));
  const [batch, setBatch] = useState(text("batch"));
  const [expiry, setExpiry] = useState(text("expiry"));
  const anchor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (draft) window.requestAnimationFrame(() => anchor.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  }, [draft]);

  return (
    <form
      ref={anchor}
      className="space-y-3 rounded-xl border border-border-subtle p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit({
          code,
          name,
          location,
          qty: Number(qty) || 0,
          min: Number(min) || 0,
          max: Number(max) || 0,
          batch,
          expiry: expiry || null,
        });
      }}
    >
      {draft ? <AliceDraftNotice draft={draft.draft} compact /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Code" required>
          <input
            className="ims-field"
            value={code}
            disabled={pending}
            onChange={(e) => setCode(e.target.value)}
          />
        </FormField>
        <FormField label="Item" required>
          <input
            className="ims-field"
            value={name}
            disabled={pending}
            onChange={(e) => setName(e.target.value)}
          />
        </FormField>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormField label="Location">
          <input
            className="ims-field"
            value={location}
            disabled={pending}
            onChange={(e) => setLocation(e.target.value)}
          />
        </FormField>
        <FormField label="Qty">
          <input
            type="number"
            min={0}
            className="ims-field"
            value={qty}
            disabled={pending}
            onChange={(e) => setQty(e.target.value)}
          />
        </FormField>
        <FormField label="Min">
          <input
            type="number"
            min={0}
            className="ims-field"
            value={min}
            disabled={pending}
            onChange={(e) => setMin(e.target.value)}
          />
        </FormField>
        <FormField label="Max">
          <input
            type="number"
            min={0}
            className="ims-field"
            value={max}
            disabled={pending}
            onChange={(e) => setMax(e.target.value)}
          />
        </FormField>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Batch">
          <input
            className="ims-field"
            value={batch}
            disabled={pending}
            onChange={(e) => setBatch(e.target.value)}
          />
        </FormField>
        <FormField label="Expiry">
          <input
            type="date"
            className="ims-field"
            value={expiry}
            disabled={pending}
            onChange={(e) => setExpiry(e.target.value)}
          />
        </FormField>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          Create
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Edit a stock item's details. Quantity is not here: it changes only through movements (Adjust). */
function EditStockForm({
  item,
  draft,
  onClose,
  onSaved,
}: {
  item: InventoryStockItem;
  draft?: StockDraft;
  onClose: () => void;
  onSaved: (item: InventoryStockItem) => void;
}) {
  const updateMutation = useUpdateInventoryStockMutation(item.id);
  const action = useSheetAction();
  const f = draft?.draft.fields ?? {};
  const pick = <T,>(k: string, fallback: T): T => (k in f ? (f[k] as T) : fallback);
  const [name, setName] = useState(pick("name", item.name));
  const [location, setLocation] = useState(pick("location", item.location));
  const [min, setMin] = useState(String(pick("min", item.min)));
  const [max, setMax] = useState(String(pick("max", item.max)));
  const [batch, setBatch] = useState(pick("batch", item.batch));
  const [expiry, setExpiry] = useState(pick<string | null>("expiry", item.expiry) ?? "");
  const [error, setError] = useState<string | null>(null);
  const anchor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    window.requestAnimationFrame(() => anchor.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  }, []);
  const pending = updateMutation.isPending;

  return (
    <form
      ref={anchor}
      className="space-y-3 rounded-xl border border-border-subtle p-4"
      data-testid="edit-stock-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        const minN = Number(min) || 0;
        const maxN = Number(max) || 0;
        if (!name.trim()) {
          setError("Item name is required");
          return;
        }
        if (maxN > 0 && minN > maxN) {
          setError("Minimum cannot be above maximum");
          return;
        }
        void (async () => {
          const res = await action.run("inventory.stock.update", {
            save: () =>
              updateMutation.mutateAsync({
                name: name.trim(),
                location: location.trim(),
                min: minN,
                max: maxN,
                batch: batch.trim(),
                expiry: expiry || null,
              }),
            fromSaved: (saved) => ({ code: saved.code }),
            subtitle: `${item.code} ${name}`.trim(),
            close: onClose,
            errorMessage: "Unable to update stock item",
          });
          if (res.status === "saved") onSaved(res.saved);
        })();
      }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-sm font-semibold">
          Edit {item.code} · {item.name}
        </div>
        <span className="text-xs text-muted-foreground">On hand {item.qty}: use Adjust to change it</span>
      </div>
      {draft ? <AliceDraftNotice draft={draft.draft} currentUpdatedAt={item.updatedAt} compact /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Item" required>
          <input className="ims-field" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label="Location">
          <input className="ims-field" value={location} disabled={pending} onChange={(e) => setLocation(e.target.value)} />
        </FormField>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormField label="Min">
          <input type="number" min={0} className="ims-field" value={min} disabled={pending} onChange={(e) => setMin(e.target.value)} />
        </FormField>
        <FormField label="Max">
          <input type="number" min={0} className="ims-field" value={max} disabled={pending} onChange={(e) => setMax(e.target.value)} />
        </FormField>
        <FormField label="Batch">
          <input className="ims-field" value={batch} disabled={pending} onChange={(e) => setBatch(e.target.value)} />
        </FormField>
        <FormField label="Expiry">
          <input type="date" className="ims-field" value={expiry} disabled={pending} onChange={(e) => setExpiry(e.target.value)} />
        </FormField>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          Save changes
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function AdjustStockForm({
  item,
  onClose,
}: {
  item: InventoryStockItem;
  onClose: () => void;
}) {
  const moveMutation = useMoveInventoryStockMutation(item.id);
  const action = useSheetAction();
  const [type, setType] = useState<StockMoveType>("issue");
  const [qty, setQty] = useState("1");
  const [batch, setBatch] = useState("");
  const [expiry, setExpiry] = useState("");
  const [ref, setRef] = useState("");

  return (
    <form
      className="space-y-3 rounded-xl border border-border-subtle p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void (async () => {
          await action.run("inventory.stock.move", {
            save: () =>
              moveMutation.mutateAsync({
                type,
                qty: Number(qty) || 0,
                batch: batch || undefined,
                expiry: expiry || null,
                ref: ref || undefined,
              }),
            // Same rule as the server: crossing into "low" raises a reorder task.
            as: (saved) =>
              item.state !== "low" && saved.state === "low" ? "inventory.stock.low" : undefined,
            fromSaved: (saved) => ({
              name: saved.name,
              qty: String(saved.qty),
              min: String(saved.min),
            }),
            subtitle: `${item.code} ${item.name}`.trim(),
            close: onClose,
            errorMessage: "Unable to adjust stock",
          });
        })();
      }}
    >
      <div className="text-sm font-semibold">
        Adjust {item.code} · {item.name}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Movement" required>
          <select
            className="ims-select ims-field"
            value={type}
            disabled={moveMutation.isPending}
            onChange={(e) => setType(e.target.value as StockMoveType)}
          >
            {STOCK_MOVE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Quantity" required>
          <input
            type="number"
            min={0}
            className="ims-field"
            value={qty}
            disabled={moveMutation.isPending}
            onChange={(e) => setQty(e.target.value)}
          />
        </FormField>
      </div>
      {type === "receive" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Batch">
            <input
              className="ims-field"
              value={batch}
              disabled={moveMutation.isPending}
              onChange={(e) => setBatch(e.target.value)}
            />
          </FormField>
          <FormField label="Expiry">
            <input
              type="date"
              className="ims-field"
              value={expiry}
              disabled={moveMutation.isPending}
              onChange={(e) => setExpiry(e.target.value)}
            />
          </FormField>
        </div>
      ) : null}
      <FormField label="Reason / reference">
        <input
          className="ims-field"
          value={ref}
          disabled={moveMutation.isPending}
          onChange={(e) => setRef(e.target.value)}
        />
      </FormField>
      <div className="flex gap-2">
        <Button type="submit" disabled={moveMutation.isPending}>
          Record
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
