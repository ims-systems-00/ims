import { useState } from "react";
import { PageLoader } from "@/shared/components/ims-loader";
import { officeOnlineEmbedUrl } from "../../lib/office-online";

type OfficeOnlineViewerProps = {
  /** A signed URL that Microsoft's servers can fetch. */
  url: string;
  fileName: string;
  fill?: boolean;
};

/** Word documents in Microsoft's Office Online viewer (view-only embed). */
export function OfficeOnlineViewer({ url, fileName, fill = false }: OfficeOnlineViewerProps) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div
      className={
        fill
          ? "relative flex h-full min-h-0 w-full flex-1"
          : "relative flex min-h-[32rem] w-full flex-1"
      }
    >
      <iframe
        title={`Preview of ${fileName}`}
        src={officeOnlineEmbedUrl(url)}
        className="h-full min-h-0 w-full flex-1 border-0 bg-white"
        onLoad={() => setLoaded(true)}
      />
      {loaded ? null : (
        <PageLoader
          label="Preparing your document…"
          className="absolute inset-0 bg-muted/30"
        />
      )}
    </div>
  );
}
