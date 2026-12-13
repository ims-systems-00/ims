import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApplicationShell } from "@/shared/layout";
import { SecurityProvider } from "@/security";
import { useSidebarPreferences } from "@/shared/layout/use-sidebar-preferences";
import { ThemeProvider } from "@/shared/theme";

const openNotifications = vi.hoisted(() => vi.fn());

vi.mock("@/modules/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/notifications")>()),
  useOpenNotifications: () => openNotifications,
  NotificationBell: () => (
    <button type="button" aria-label="Notifications">
      Notifications
    </button>
  ),
  NotificationPopupQueue: () => null,
}));

vi.mock("@/modules/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/users/hooks/use-users")>()),
  useUserQuery: () => ({
    data: {
      id: "u1",
      name: "Test User",
      email: "test@example.com",
    },
    isLoading: false,
    isError: false,
  }),
}));

beforeEach(() => {
  // jsdom has no element scrolling.
  Element.prototype.scrollTo = () => undefined;
  useSidebarPreferences.getState().setCollapsed(false);
});

afterEach(() => {
  cleanup();
});

const sidebar = () => screen.getByRole("navigation", { name: /primary/i });

function renderShell(initialPath = "/") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SecurityProvider>
      <ThemeProvider>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route element={<ApplicationShell />}>
              <Route index element={<div>Dashboard content</div>} />
              <Route
                path="functional-units"
                element={<div>Functional units content</div>}
              />
              <Route path="users" element={<div>Users content</div>} />
              <Route path="risks" element={<div>Risks content</div>} />
              <Route path="documents/*" element={<div>Documents content</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
      </SecurityProvider>
    </QueryClientProvider>
  );
}

describe("ApplicationShell", () => {
  it("renders primary navigation and outlet content", () => {
    renderShell("/");
    const primaryNav = screen.getByRole("navigation", { name: /primary/i });
    expect(primaryNav).toBeInTheDocument();
    expect(
      within(primaryNav).getByRole("link", { name: /live dashboard/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Dashboard content")).toBeInTheDocument();
  });

  it("keeps the shell viewport-locked so only main content scrolls", () => {
    const { container } = renderShell("/");
    const shell = container.firstElementChild as HTMLElement;
    expect(shell.className).toMatch(/h-dvh/);
    expect(shell.className).toMatch(/overflow-hidden/);
    expect(screen.getByRole("main").className).toMatch(/overflow-y-auto/);
  });

  it("auto-expands organisation for nested routes and shows breadcrumbs", () => {
    renderShell("/functional-units");

    const primaryNav = screen.getByRole("navigation", { name: /primary/i });
    expect(
      within(primaryNav).getByRole("link", { name: /functional units/i })
    ).toBeInTheDocument();
    expect(
      within(primaryNav).getByRole("link", { name: /^users$/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Functional units content")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: /breadcrumb/i })
    ).toHaveTextContent(/Organisation.*Functional Units/i);
  });

  it("marks only the most specific Documents sub-item as current", () => {
    renderShell("/documents/signatures");
    const current = within(sidebar()).getAllByRole("link", { current: "page" });
    expect(current.map((link) => link.textContent)).toEqual(["Signature requests"]);
    expect(within(sidebar()).getByRole("link", { name: "Overview" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("shows Users under Organisation", () => {
    renderShell("/users");
    const primaryNav = screen.getByRole("navigation", { name: /primary/i });
    expect(
      within(primaryNav).getByRole("link", { name: /^users$/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Users content")).toBeInTheDocument();
  });

  it("shows Risks as a top-level nav item", () => {
    renderShell("/risks");
    const primaryNav = screen.getByRole("navigation", { name: /primary/i });
    expect(
      within(primaryNav).getByRole("link", { name: /^risks$/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Risks content")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: /breadcrumb/i })
    ).toHaveTextContent(/^DashboardRisks$|Dashboard.*Risks/i);
  });

  it("exposes the theme selector in the navbar account menu", async () => {
    const user = userEvent.setup();
    renderShell("/");
    await user.click(screen.getByRole("button", { name: /open account menu/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Appearance and accent" }));
    expect(await screen.findByRole("dialog", { name: "Colour theme" })).toBeInTheDocument();
  });

  it("opens the command bar with Ctrl K and jumps to a page", async () => {
    const user = userEvent.setup();
    renderShell("/");
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    await user.type(await screen.findByRole("combobox", { name: "Search or ask ALICE" }), "risks{Enter}");
    expect(await screen.findByText("Risks content")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Search or ask ALICE" })).toBeNull();
  });

  it("remembers the collapsed state", () => {
    renderShell("/");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(localStorage.getItem("ims.sidebar.collapsed")).toBe("1");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  it("toggles with [ but not while typing", () => {
    renderShell("/");
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const input = document.createElement("input");
    document.body.append(editor, input);
    fireEvent.keyDown(editor, { key: "[" });
    fireEvent.keyDown(input, { key: "[" });
    fireEvent.keyDown(document.body, { key: "[", ctrlKey: true });
    expect(useSidebarPreferences.getState().collapsed).toBe(false);
    fireEvent.keyDown(document.body, { key: "[" });
    expect(useSidebarPreferences.getState().collapsed).toBe(true);
    editor.remove();
    input.remove();
  });

  it("reaches sub-pages from a flyout when collapsed", () => {
    useSidebarPreferences.getState().setCollapsed(true);
    renderShell("/");
    const trigger = within(sidebar()).getByRole("button", { name: "Organisation" });
    fireEvent.click(trigger);
    const flyout = screen.getByRole("dialog", { name: "Organisation" });
    fireEvent.click(within(flyout).getByRole("link", { name: "Users" }));
    expect(screen.getByText("Users content")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Organisation" })).toBeNull();
  });

  it("closes the flyout on Escape and keeps names on collapsed links", () => {
    useSidebarPreferences.getState().setCollapsed(true);
    renderShell("/");
    expect(within(sidebar()).getByRole("link", { name: "Risks" })).toBeInTheDocument();
    fireEvent.click(within(sidebar()).getByRole("button", { name: "Documents" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Documents" })).toBeNull();
  });

  it("moves focus with arrow keys, skipping closed sub-menus", () => {
    renderShell("/");
    expect(within(sidebar()).queryByRole("link", { name: "ALICE Growth" })).toBeNull();
    const first = within(sidebar()).getByRole("link", { name: "Live Dashboard" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toHaveTextContent("Organisation");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toHaveTextContent("Partnership");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toHaveTextContent("Documents");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toHaveTextContent("Report Bug");
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(first);
  });

  it("opens notifications from the sidebar", () => {
    renderShell("/");
    fireEvent.click(within(sidebar()).getByRole("button", { name: "Notifications" }));
    expect(openNotifications).toHaveBeenCalledTimes(1);
  });

  it("opens ALICE from the orb, with one tour target and no floating button", () => {
    renderShell("/");
    expect(document.querySelectorAll("[data-tour='alice.fab']")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Alice org-wide chat/ })).toBeNull();
    const orb = screen.getByRole("button", { name: "Ask ALICE" });
    expect(orb).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(orb);
    expect(orb).toHaveAttribute("aria-expanded", "true");
    expect(orb).toHaveTextContent("Chat is open");
    fireEvent.click(orb);
    expect(orb).toHaveAttribute("aria-expanded", "false");
  });

  it("brings the floating button back while a sheet covers the sidebar", async () => {
    renderShell("/");
    const overlay = document.createElement("div");
    overlay.className = "ims-sheet-overlay";
    document.body.append(overlay);
    expect(await screen.findByRole("button", { name: /Alice org-wide chat/ })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-tour='alice.fab']")).toHaveLength(1);
    overlay.remove();
    await vi.waitFor(() =>
      expect(screen.queryByRole("button", { name: /Alice org-wide chat/ })).toBeNull()
    );
  });

  it("on phones keeps the floating button and drops the orb", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: !query.includes("min-width"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    renderShell("/");
    expect(screen.queryByRole("button", { name: "Ask ALICE" })).toBeNull();
    expect(screen.getByRole("button", { name: /Alice org-wide chat/ })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-tour='alice.fab']")).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("shows the profile with its own menu", () => {
    renderShell("/");
    const profile = screen.getByRole("button", { name: /, account menu/ });
    fireEvent.keyDown(profile, { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: "My Profile" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Logout" })).toBeInTheDocument();
  });
});
