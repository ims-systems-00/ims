import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { RelyableRefreshResult } from "@/modules/relyable/types";
import { AnimatedNumber, useCelebrate } from "@/shared/celebrate";
import { Button } from "@/shared/components/ui/button";
import { DialogDescription, DialogTitle } from "@/shared/components/ui/dialog";
import "./certificate-success.css";

export type SavedCertificate = {
  label: string;
  savedTo: string;
  href: string;
  /** undefined: the recompute failed and the next sync picks it up. */
  rating: RelyableRefreshResult["rating"] | undefined;
};

type Props = {
  saved: SavedCertificate;
  onAddAnother: () => void;
  onClose: () => void;
};

export function CertificateSuccess({ saved, onAddAnother, onClose }: Props) {
  const celebrate = useCelebrate();
  const seal = useRef<HTMLDivElement>(null);
  const played = useRef(false);
  const { rating } = saved;
  const [shown, setShown] = useState(rating?.before ?? 0);

  useEffect(() => {
    if (played.current) return;
    played.current = true;
    celebrate.confetti();
    celebrate.medium(seal.current, { points: true });
  }, [celebrate]);

  useEffect(() => {
    if (!rating) return;
    const timer = window.setTimeout(() => setShown(rating.after), 500);
    return () => window.clearTimeout(timer);
  }, [rating]);

  const delta = rating ? Math.round(rating.after - rating.before) : 0;

  return (
    <div className="flex flex-col items-center gap-4 px-2 py-6 text-center" role="status">
      <div ref={seal} className="rounded-full">
        <div className="cert-seal">
          <svg viewBox="0 0 48 48" className="size-14" fill="none" aria-hidden>
            <path
              d="M12 25l8 8 16-18"
              stroke="currentColor"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>
      <div className="cert-rise space-y-1" style={{ animationDelay: "0.35s" }}>
        <DialogTitle>Certificate uploaded</DialogTitle>
        <DialogDescription>
          {saved.label} is saved to {saved.savedTo}.
        </DialogDescription>
      </div>

      <div
        className="cert-rise w-full rounded-lg border border-border-subtle bg-muted/30 px-4 py-3"
        style={{ animationDelay: "0.5s" }}
      >
        {rating ? (
          <>
            <p className="ims-text-meta">Relyable rating</p>
            <p className="mt-1 flex items-center justify-center gap-2">
              <AnimatedNumber value={shown} className="text-3xl font-semibold" />
              {delta > 0 ? (
                <span className="rounded-full bg-success/15 px-2 py-0.5 text-sm font-semibold text-success">
                  +{delta}
                </span>
              ) : null}
            </p>
            <p className="ims-text-meta mt-1">
              {delta > 0
                ? `Band ${rating.band} · ${rating.bandName}`
                : "Your rating did not go up this time. This evidence may already count, not apply to your business, or be held by a cap."}
            </p>
          </>
        ) : (
          <p className="ims-text-meta">
            {rating === null
              ? "Your Relyable rating has been recalculated."
              : "The rating could not be recalculated now. It updates on the next Relyable sync."}
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="outline" onClick={onAddAnother}>
          Add another
        </Button>
        <Button type="button" variant="outline" asChild>
          <Link to="/documents/certificates" onClick={onClose}>
            All certificates
          </Link>
        </Button>
        <Button type="button" asChild>
          <Link to={saved.href} onClick={onClose}>
            View certificate
          </Link>
        </Button>
      </div>
    </div>
  );
}
