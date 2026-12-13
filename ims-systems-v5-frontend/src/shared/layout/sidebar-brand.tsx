import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { SidebarEmblem } from "./sidebar-emblem";

/** Fresh-URL retries before the brand gives up on the logo (L32). */
const LOGO_MAX_RETRIES = 2;

type SidebarBrandProps = {
  /** Resolved organisation logo URL (fresh view URL or stored src). */
  logoUrl?: string | null;
  organisationName?: string | null;
  /** Icon-only rail: show just the emblem. */
  collapsed?: boolean;
  /** Replays the emblem's navigation pulse when it changes (the pathname). */
  pulseKey?: string;
  onNavigate?: () => void;
  /**
   * Signs a fresh logo URL (L32). On a load error the brand asks for one
   * before hiding the logo: a signed URL may simply have expired.
   */
  onLogoError?: () => void;
};

/**
 * Sidebar header branding: the animated iMS OS emblem, with the
 * organisation's logo below it. Without a logo — or if it still fails to
 * load after a fresh URL — the product name and tagline are shown instead.
 */
export function SidebarBrand({
  logoUrl,
  organisationName,
  collapsed = false,
  pulseKey,
  onNavigate,
  onLogoError,
}: SidebarBrandProps) {
  const [logoBroken, setLogoBroken] = useState(false);
  const retries = useRef(0);

  useEffect(() => {
    setLogoBroken(false);
  }, [logoUrl]);

  const showOrgLogo = Boolean(logoUrl) && !logoBroken && !collapsed;
  const orgName = organisationName?.trim() || "Organisation";

  return (
    <Link
      to="/"
      className="ims-sb-brand flex min-w-0 flex-col items-center gap-3.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-primary"
      onClick={onNavigate}
      aria-label={showOrgLogo ? `${orgName} — home` : "iMS OS — home"}
    >
      <SidebarEmblem pulseKey={pulseKey} />
      {showOrgLogo ? (
        <img
          src={logoUrl!}
          alt={`${orgName} logo`}
          className="ims-sb-label h-10 w-auto max-w-48 shrink-0 rounded-sm object-contain"
          onLoad={() => {
            retries.current = 0;
          }}
          onError={() => {
            if (onLogoError && retries.current < LOGO_MAX_RETRIES) {
              retries.current += 1;
              onLogoError();
              return;
            }
            setLogoBroken(true);
          }}
        />
      ) : collapsed ? null : (
        <span className="ims-sb-label whitespace-nowrap text-center">
          <b className="block text-xl font-bold leading-tight tracking-tight">
            iMS OS
          </b>
          <span className="ims-sb-tagline block text-[0.78125rem] text-sidebar-muted">
            The Operating System for Compliance
          </span>
        </span>
      )}
    </Link>
  );
}
