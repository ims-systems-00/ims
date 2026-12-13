import { useMemo, useState } from "react";
import { FileDropZone, type FileMetaInfo } from "@/modules/files";
import { useOfiQuery, useUpdateOfiMutation } from "@/modules/ofi/hooks/use-ofi";
import { useTenderCertificatesQuery, useUpsertTenderCertificateMutation } from "@/modules/tender/hooks/use-tender";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { Input } from "@/shared/components/ui/input";
import { notify } from "@/shared/lib/toast";
import { useSessionSubjectId } from "@/security";
import {
  DateField,
  FixFooter,
  FixSteps,
  HandoffLink,
  Prefilled,
  Suggestion,
  type FixerProps,
} from "./kit";
import { param, todayValue, day } from "./params";

function addYears(iso: string, years: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
}

/**
 * Renew one of the organisation's certificates: the new dates, number and
 * the certificate itself, saved over the library entry tenders use.
 */
export function CertificateRenewFixer({ issue, onDone, onHandoff }: FixerProps) {
  const id = param(issue, "certificateId");
  const name = param(issue, "name");
  const certs = useTenderCertificatesQuery();
  const save = useUpsertTenderCertificateMutation();
  const cert = certs.data?.find((c) => c.id === id);
  const today = todayValue();
  // Most certificates renew on the same cycle: suggest the old length.
  const cycleYears = useMemo(() => {
    if (!cert?.issued || !cert.expires) return 1;
    const years = Math.round(
      (Date.parse(cert.expires) - Date.parse(cert.issued)) / (365.25 * 86_400_000)
    );
    return Math.min(5, Math.max(1, years));
  }, [cert]);
  const [issued, setIssued] = useState(today);
  const [expires, setExpires] = useState<string | null>(null);
  const [number, setNumber] = useState<string | null>(null);
  const [file, setFile] = useState<{ meta: FileMetaInfo; size: number } | null>(null);
  const expiresValue = expires ?? addYears(issued || today, cycleYears);
  const numberValue = number ?? cert?.number ?? "";
  const bid = param(issue, "buyer");

  function submit() {
    if (!cert) return;
    const meta = file?.meta;
    const fileMeta = meta
      ? { Name: meta.Name, Bucket: meta.Bucket, Key: meta.Key || meta.key, key: meta.key || meta.Key, Size: file!.size }
      : undefined;
    save.mutate(
      {
        id: cert.id,
        name: cert.name,
        kind: cert.kind,
        coverType: cert.coverType,
        coverAmount: cert.coverAmount,
        currency: cert.currency,
        grade: cert.grade,
        body: cert.body,
        standard: cert.standard,
        scope: cert.scope,
        number: numberValue.trim() || undefined,
        issued,
        expires: expiresValue,
        ...(fileMeta
          ? { fileId: JSON.stringify(fileMeta), fileName: meta!.Name, fileMeta }
          : { fileId: cert.fileId ?? null, fileName: cert.fileName ?? null, fileMeta: cert.fileMeta ?? null }),
      },
      {
        onSuccess: () => onDone(`${name} renewed until ${day(expiresValue)}.`),
        onError: (error) => notify.fromError(error, "Unable to save the renewal"),
      }
    );
  }

  return (
    <div className="space-y-4">
      <FixSteps steps={["New dates", "Certificate", "Save"]} current={file ? 2 : expires ? 1 : 0} />
      <Prefilled
        rows={[
          ["Certificate", name],
          ["Issued by", cert?.body ?? null],
          ["Current expiry", day(param(issue, "expires"))],
          ["Needed for", bid ? `${bid} bid` : null],
        ]}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <DateField id="acx-cert-issued" label="Renewed on" value={issued} max={today} onChange={setIssued} />
        <DateField
          id="acx-cert-expires"
          label="New expiry"
          value={expiresValue}
          min={today}
          onChange={setExpires}
        />
      </div>
      <Suggestion>
        Expiry suggested from your last certificate's {cycleYears}-year cycle. Change it to match the new one.
      </Suggestion>
      <div className="space-y-1.5">
        <label htmlFor="acx-cert-number" className="ims-text-label block">
          Certificate number
        </label>
        <Input id="acx-cert-number" value={numberValue} onChange={(e) => setNumber(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <p className="ims-text-label">The new certificate (recommended)</p>
        <FileDropZone
          path="tender"
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          multiple={false}
          disabled={save.isPending || Boolean(file)}
          onUploaded={(meta, source) => setFile({ meta, size: source.size })}
          onRemoved={() => setFile(null)}
        />
        <p className="text-[0.6875rem] text-muted-foreground">
          Buyers and auditors ask to see it. Bids attach it from your library.
        </p>
      </div>
      {!certs.isLoading && !cert ? (
        <p className="text-xs text-destructive">This certificate is no longer in your library. Open the library to add it again.</p>
      ) : null}
      <FixFooter
        busy={save.isPending}
        disabled={!cert || !expiresValue || expiresValue <= today}
        label="Save renewal"
        onSubmit={submit}
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the certificate library" />}
      />
    </div>
  );
}

/** Give an improvement (OFI) an owner, so someone is accountable for it. */
export function OfiAssignFixer({ issue, onDone, onHandoff }: FixerProps) {
  const ofiId = param(issue, "ofiId");
  const ofi = useOfiQuery(ofiId);
  const users = useUsersQuery({ page: 1, pageSize: 100 });
  const update = useUpdateOfiMutation(ofiId);
  const me = useSessionSubjectId();
  const [ownerId, setOwnerId] = useState("");
  const options = (users.data?.items ?? []).map((row) => ({ id: row.user.id, name: row.user.name, email: row.user.email }));
  const chosen = options.find((o) => o.id === ownerId);

  return (
    <div className="space-y-4">
      <Prefilled
        rows={[
          ["Improvement", ofi.data ? `${ofi.data.reference} ${ofi.data.title}` : `${param(issue, "reference")} ${param(issue, "title")}`],
          ["What it is", ofi.data?.opportunityForImprovement ? <span className="line-clamp-3 font-normal">{ofi.data.opportunityForImprovement}</span> : null],
        ]}
      />
      <div className="space-y-1.5">
        <label htmlFor="acx-ofi-owner" className="ims-text-label block">
          Owner
        </label>
        <select
          id="acx-ofi-owner"
          className="ims-select"
          value={ownerId}
          disabled={users.isLoading}
          onChange={(e) => setOwnerId(e.target.value)}
        >
          <option value="">Choose who owns it</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
              {o.id === me ? " (you)" : ""}
            </option>
          ))}
        </select>
      </div>
      <Suggestion>The owner is accountable for it and sees it in their own Action Centre.</Suggestion>
      <FixFooter
        busy={update.isPending}
        disabled={!ownerId}
        label="Assign owner"
        onSubmit={() =>
          update.mutate(
            { ownerId },
            {
              onSuccess: () => onDone(`${chosen?.name ?? "The owner"} now owns this improvement.`),
              onError: (error) => notify.fromError(error, "Unable to assign the owner"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} />}
      />
    </div>
  );
}
