import { Award, Plus, ShieldCheck } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { useCertificateAreas } from "../hooks/use-certificate-areas";

/** Overview card: what a certificate upload does, and the way in. */
export function CertificateUploadCard({ onAdd }: { onAdd: () => void }) {
  const canAdd = useCertificateAreas().length > 0;

  return (
    <section className="relative overflow-hidden rounded-xl border border-border-subtle bg-gradient-to-br from-success/[0.08] via-surface to-surface px-5 py-5 sm:px-6 sm:py-6">
      <div className="pointer-events-none absolute -right-10 -top-12 size-40 rounded-full bg-success/10 blur-2xl" />

      <div className="relative flex h-full flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle/80 bg-surface/80 px-2.5 py-1 text-[0.6875rem] font-medium text-muted-foreground backdrop-blur">
            <ShieldCheck className="size-3.5 text-success" />
            Counts towards your Relyable rating
          </div>
          <div>
            <p className="text-[0.75rem] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              Certificates
            </p>
            <p className="mt-1 flex h-10 items-center gap-2 text-2xl font-semibold tracking-tight text-foreground">
              <Award className="size-6 text-success" aria-hidden />
              Upload a certificate
            </p>
          </div>
          <p className="max-w-xl text-[0.8125rem] leading-relaxed text-muted-foreground">
            Add a company, training or equipment certificate. It is filed with
            the record it belongs to, saved as a controlled document, and used
            as evidence for your rating.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={!canAdd}
          title={canAdd ? undefined : "You do not have permission to add certificates"}
          onClick={onAdd}
        >
          <Plus className="size-3.5" />
          Add certificate
        </Button>
      </div>
    </section>
  );
}
