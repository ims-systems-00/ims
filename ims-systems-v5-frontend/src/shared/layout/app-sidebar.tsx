import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import {
  useCurrentOrganisationQuery,
  useOrganisationLogo,
} from "@/modules/organisation/hooks/use-organisations";
import { useNavStatuses } from "@/modules/nav-summary";
import { SetupSidebarEntry } from "@/modules/setup-guide";
import { SidebarAliceOrb } from "./sidebar-alice-orb";
import { SidebarProfile } from "./sidebar-profile";
import { useIsDesktop } from "./use-is-desktop";
import { SidebarBrand } from "./sidebar-brand";
import { SidebarMark } from "./sidebar-mark";
import { useVisibleNavigation } from "./use-visible-navigation";
import { SidebarTooltip } from "./sidebar-tooltip";
import { SidebarNavCard } from "./sidebar-nav-card";
import { SidebarNavItem } from "./sidebar-nav-item";
import { SidebarGrowthGroup } from "./sidebar-growth-group";
import "./sidebar.css";

type AppSidebarProps = {
  pathname: string;
  collapsed: boolean;
  mobileOpen: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onMobileOpenChange: (open: boolean) => void;
};

/** Left out of the sidebar for now; their pages and links still work. */
const HIDDEN_ITEMS = new Set<string>([]);

export function AppSidebar({
  pathname,
  collapsed,
  mobileOpen,
  onCollapsedChange,
  onMobileOpenChange,
}: AppSidebarProps) {
  const brandOrgQuery = useCurrentOrganisationQuery();
  const orgLogo = useOrganisationLogo(brandOrgQuery.data);
  const sections = useVisibleNavigation()
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !HIDDEN_ITEMS.has(item.id)),
    }))
    .filter((section) => section.items.length > 0);

  const isDesktop = useIsDesktop();
  const asideRef = useRef<HTMLElement>(null);
  const statuses = useNavStatuses();

  const navRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const trailRef = useRef<HTMLDivElement>(null);
  useActivePill({ trackRef, pillRef, trailRef, collapsed });

  let itemOrder = 0;

  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-foreground/25 backdrop-blur-[2px] md:hidden"
          aria-label="Close navigation overlay"
          onClick={() => onMobileOpenChange(false)}
        />
      ) : null}

      <aside
        ref={asideRef}
        className={cn(
          "ims-sb fixed inset-y-0 left-0 z-50 flex h-dvh shrink-0 flex-col bg-sidebar text-sidebar-foreground",
          "border-r border-sidebar-border md:relative md:my-3 md:ml-3 md:h-auto md:translate-x-0 md:rounded-[1.75rem] md:border",
          collapsed
            ? "md:w-[var(--sidebar-width-collapsed)]"
            : "md:w-[var(--sidebar-width)]",
          mobileOpen
            ? "w-[var(--sidebar-width)] translate-x-0"
            : "-translate-x-full md:translate-x-0"
        )}
        data-collapsed={collapsed ? "true" : "false"}
        aria-label="Application"
      >
        <SidebarBackdrop />

        <div
          className={cn(
            "ims-sb-header relative flex shrink-0 flex-col items-center gap-2.5 px-3",
            "border-b border-sidebar-border",
            collapsed && "md:px-2"
          )}
        >
          <SidebarBrand
            logoUrl={orgLogo.url}
            onLogoError={orgLogo.refresh}
            organisationName={brandOrgQuery.data?.name}
            collapsed={collapsed}
            pulseKey={pathname}
            onNavigate={() => onMobileOpenChange(false)}
          />
          <button
            type="button"
            className={cn(
              "ims-sb-toggle hidden h-9 w-11 items-center justify-center rounded-xl md:inline-flex",
              "border border-sidebar-border text-sidebar-foreground",
              "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-primary"
            )}
            data-collapsed={collapsed ? "true" : "false"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => onCollapsedChange(!collapsed)}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
        </div>

        <nav
          ref={navRef}
          onPointerMove={trackSpotlight}
          onKeyDown={moveFocus}
          className="ims-sb-nav relative flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          aria-label="Primary"
        >
          <div ref={trackRef} className="relative">
            <div ref={trailRef} className="ims-sb-trail" aria-hidden />
            <div ref={pillRef} className="ims-sb-indicator" aria-hidden>
              <span className="ims-sb-sheen" />
            </div>

            {sections.map((section) => {
              const renderItems = (hidden: boolean) =>
                section.items.map((item) => {
                  const order = itemOrder++;
                  return (
                    <div
                      key={item.id}
                      className="ims-sb-enter"
                      style={
                        {
                          "--d": `${0.12 + Math.min(order, 24) * 0.022}s`,
                          "--n": order,
                        } as CSSProperties
                      }
                    >
                      <SidebarNavItem
                        item={item}
                        pathname={pathname}
                        status={statuses[item.id]}
                        collapsed={collapsed}
                        hidden={hidden}
                        onNavigate={() => onMobileOpenChange(false)}
                      />
                    </div>
                  );
                });

              if (section.id === "growth") {
                return (
                  <SidebarGrowthGroup
                    key={section.id}
                    label={section.label}
                    pathname={pathname}
                    items={section.items}
                    collapsed={collapsed}
                    renderItems={renderItems}
                  />
                );
              }

              return (
                <div
                  key={section.id}
                  role="group"
                  aria-label={section.label}
                  className="mt-1"
                >
                  <div className="space-y-1">{renderItems(false)}</div>
                </div>
              );
            })}
          </div>
        </nav>

        {collapsed ? <SidebarTooltip rootRef={asideRef} /> : null}
        {/* Hover needs a pointer; the phone drawer keeps the grey line. */}
        {isDesktop ? <SidebarNavCard rootRef={asideRef} statuses={statuses} /> : null}

        <SetupSidebarEntry collapsed={collapsed} />

        <div className="ims-sb-footer">
          {/* Phones keep the floating button: the drawer is usually closed. */}
          {isDesktop ? <SidebarAliceOrb collapsed={collapsed} /> : null}
          <SidebarProfile
            collapsed={collapsed}
            onNavigate={() => onMobileOpenChange(false)}
          />
        </div>

        {!collapsed ? (
          <div className="relative shrink-0 border-t border-sidebar-border px-3 py-2.5">
            <div
              className="ims-sb-label flex items-center gap-2 px-1 py-0.5"
              aria-label="Powered by iMS OS"
            >
              <span className="shrink-0 text-[0.6875rem] text-sidebar-muted">
                Powered by
              </span>
              <SidebarMark wordmark className="h-[1.125rem] w-auto opacity-90" />
            </div>
          </div>
        ) : null}
      </aside>
    </>
  );
}

/** Cursor spotlight: CSS variables only, so moving never re-renders. */
function trackSpotlight(event: PointerEvent<HTMLElement>) {
  if (!(event.target instanceof Element)) return;
  const item = event.target.closest<HTMLElement>(".ims-sb-item");
  if (!item) return;
  const rect = item.getBoundingClientRect();
  item.style.setProperty("--mx", `${event.clientX - rect.left}px`);
  item.style.setProperty("--my", `${event.clientY - rect.top}px`);
}

/** Up / Down / Home / End between visible items. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const nav = event.currentTarget;
  // React bubbles events out of flyout portals; those are not ours.
  if (!nav.contains(event.target as Node)) return;
  const items = [
    ...nav.querySelectorAll<HTMLElement>("a.ims-sb-item, button.ims-sb-item"),
  ].filter((el) => !el.closest("[inert]"));
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const next = {
    ArrowDown: Math.min(index + 1, items.length - 1),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: items.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  items[next]?.focus();
}

/** Faint orbit system and glows behind the nav: the logo, at rest. */
function SidebarBackdrop() {
  return (
    <div
      className="ims-sb-backdrop pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      aria-hidden
    >
      <svg
        viewBox="-122 -122 244 244"
        className="absolute -bottom-28 -right-28 size-80 opacity-[0.07]"
      >
        <g className="ims-sb-bd-orbit">
          <circle r="94" fill="none" stroke="currentColor" strokeWidth="1" />
          <circle cx="0" cy="-94" r="4" fill="currentColor" />
          <circle cx="-81.41" cy="47" r="4" fill="currentColor" />
          <circle cx="81.41" cy="47" r="4" fill="currentColor" />
        </g>
        <g className="ims-sb-bd-orbit is-reverse">
          <circle r="70" fill="none" stroke="currentColor" strokeWidth="1" />
          <circle
            r="70"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray="64 376"
          />
        </g>
        <circle r="118" fill="none" stroke="currentColor" strokeWidth=".6" strokeDasharray="2 6" />
      </svg>
    </div>
  );
}

type PillRefs = {
  trackRef: RefObject<HTMLDivElement | null>;
  pillRef: RefObject<HTMLDivElement | null>;
  trailRef: RefObject<HTMLDivElement | null>;
  collapsed: boolean;
};

const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Top of `el` within `track`, ignoring transforms (entrance animations). */
function offsetWithin(el: HTMLElement, track: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = el;
  while (node && node !== track) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  if (node === track) return top;
  return el.getBoundingClientRect().top - track.getBoundingClientRect().top;
}

/**
 * Glides the active pill to whichever item carries data-nav-target. On a
 * real move (a different item), a comet trail streaks from the old spot
 * and a sheen sweeps the pill on arrival.
 */
function useActivePill({
  trackRef,
  pillRef,
  trailRef,
  collapsed,
}: PillRefs) {
  const last = useRef<{ el: HTMLElement | null; y: number; h: number }>({
    el: null,
    y: 0,
    h: 0,
  });

  useLayoutEffect(() => {
    const track = trackRef.current;
    const pill = pillRef.current;
    if (!track || !pill) return;

    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let raf = 0;

    const comet = (fromY: number, fromH: number, toY: number, toH: number) => {
      const trail = trailRef.current;
      if (!trail?.animate) return;
      const top = Math.min(fromY, toY);
      const span = Math.abs(toY - fromY) + Math.max(fromH, toH);
      trail.animate(
        [
          { transform: `translateY(${fromY}px)`, height: `${fromH}px`, opacity: 0 },
          {
            transform: `translateY(${top}px)`,
            height: `${span}px`,
            opacity: 0.9,
            offset: 0.35,
          },
          { transform: `translateY(${toY}px)`, height: `${toH}px`, opacity: 0 },
        ],
        { duration: 700, easing: EASE_OUT }
      );
    };

    const arrive = () => {
      pill.classList.remove("is-arriving");
      void pill.offsetWidth; // restart the sheen
      pill.classList.add("is-arriving");
    };

    const place = () => {
      const target = track.querySelector<HTMLElement>(
        '[data-nav-target="true"]'
      );
      if (!target) {
        pill.dataset.visible = "false";
        last.current.el = null;
        return;
      }

      const y = offsetWithin(target, track);
      const h = target.offsetHeight;
      const prev = last.current;
      const moved = prev.el !== target;
      const ready = pill.dataset.ready === "true";

      pill.style.transform = `translateY(${y}px)`;
      pill.style.height = `${h}px`;
      pill.dataset.visible = "true";

      if (moved && ready && !reduce) {
        if (prev.el && Math.abs(prev.y - y) > 4) comet(prev.y, prev.h, y, h);
        arrive();
      }
      // Keep the active item in view, scrolling only the nav itself.
      const nav = track.parentElement;
      if (moved && nav) {
        const top = y + track.offsetTop;
        const pad = 24;
        if (
          top < nav.scrollTop + pad ||
          top + h > nav.scrollTop + nav.clientHeight - pad
        ) {
          nav.scrollTo({
            top: top - nav.clientHeight / 2 + h / 2,
            behavior: reduce || !ready ? "auto" : "smooth",
          });
        }
      }

      last.current = { el: target, y, h };
      if (!ready) {
        requestAnimationFrame(() => {
          pill.dataset.ready = "true";
        });
      }
    };

    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    };

    place();
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(schedule);
    resize?.observe(track);
    const mutations = new MutationObserver(schedule);
    mutations.observe(track, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-nav-target"],
    });

    return () => {
      cancelAnimationFrame(raf);
      resize?.disconnect();
      mutations.disconnect();
    };
  }, [trackRef, pillRef, trailRef, collapsed]);
}
