import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { CircleHelp, FileText, History, LayoutGrid, Loader2, Sparkles, type LucideIcon } from "lucide-react";
import { apiRequest } from "@/shared/lib/http";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/components/ui/dialog";
import { flattenNavItems } from "@/shared/navigation";
import { prefersReducedMotion } from "@/shared/celebrate";
import { useAliceChatStore } from "@/modules/ai";
import { useSetupGuideStore } from "@/modules/setup-guide";
import { useTimeMachineStore } from "@/modules/time-machine";
import { useRelyableDashboardQuery } from "@/modules/relyable";
import { isTyping } from "./use-sidebar-preferences";
import { useVisibleNavigation } from "./use-visible-navigation";

type SearchItem = {
  type: string;
  id: string;
  title: string;
  subtitle: string | null;
  route: string;
};

type Command = {
  id: string;
  group: "ALICE" | "Go to" | "Actions" | "Records";
  icon: LucideIcon;
  title: string;
  sub: string;
  run: () => void;
};

const SUGGESTIONS = [
  "Are we ready for our ISO 45001 audit?",
  "What would lift our rating fastest?",
  "Which documents are due for review?",
  "Who needs refresher training?",
];

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Suggested questions, typed out while the bar is idle. */
function Typewriter({ paused }: { paused: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (paused || prefersReducedMotion() || import.meta.env.MODE === "test") {
      el.textContent = "";
      return;
    }
    let suggestion = 0;
    let length = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const text = SUGGESTIONS[suggestion % SUGGESTIONS.length]!;
      length += 1;
      el.textContent = text.slice(0, length);
      if (length < text.length) {
        timer = setTimeout(tick, 35);
      } else {
        suggestion += 1;
        length = 0;
        timer = setTimeout(tick, 2200);
      }
    };
    timer = setTimeout(tick, 1200);
    return () => clearTimeout(timer);
  }, [paused]);
  // Written straight to the DOM: no re-render per character.
  return <span ref={ref} className="deck-typed" />;
}

/** Ask ALICE, search records, jump to pages and run actions (Ctrl/⌘ K or /). */
export function CommandBar() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      const combo =
        (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k";
      const slash =
        event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !isTyping(event.target);
      if (!combo && !slash) return;
      // Never stack on top of another dialog or sheet.
      const palette = document.querySelector(".deck-palette");
      if (!palette && document.querySelector('[role="dialog"][data-state="open"]')) return;
      event.preventDefault();
      setOpen((value) => (combo ? !value : true));
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        className="deck-cmd"
        aria-haspopup="dialog"
        aria-label="Search or ask ALICE"
        onClick={() => setOpen(true)}
      >
        <span className="deck-orb" aria-hidden />
        <span className="deck-ph" aria-hidden>
          <span className="deck-ph-lead">Ask ALICE or search</span> <Typewriter paused={open} />
          <i className="deck-caret" />
        </span>
        <kbd className="deck-kbd">{IS_MAC ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showClose={false} className="deck-palette">
          <DialogTitle className="sr-only">Search or ask ALICE</DialogTitle>
          <DialogDescription className="sr-only">
            Ask ALICE a question, search records, or jump to a page.
          </DialogDescription>
          <Palette onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const listId = useId();
  const sections = useVisibleNavigation();
  const hasRating = Boolean(useRelyableDashboardQuery().data);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [debounced, setDebounced] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const term = query.trim();

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 180);
    return () => clearTimeout(timer);
  }, [term]);

  const search = useQuery({
    queryKey: ["global-search", debounced],
    queryFn: () =>
      apiRequest<{ query: string; items: SearchItem[] }>(`/search?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
    staleTime: 30_000,
  });
  const settled = debounced === term;
  const records = settled && term.length >= 2 ? search.data?.items : undefined;
  const searching = term.length >= 2 && (!settled || search.isFetching);

  const commands = useMemo<Command[]>(() => {
    const match = (text: string) => text.toLowerCase().includes(term.toLowerCase());
    const go = (route: string) => () => {
      onClose();
      navigate(route);
    };
    const ask = (question: string): Command => ({
      id: `ask:${question}`,
      group: "ALICE",
      icon: Sparkles,
      title: term ? `Ask ALICE: “${question}”` : question,
      sub: "Opens the chat with this question",
      run: () => {
        onClose();
        const alice = useAliceChatStore.getState();
        alice.queueSend(question);
        alice.openFloat();
      },
    });
    const pages = flattenNavItems(sections)
      .filter((item) => item.href && !item.disabled && match(item.label))
      .map<Command>((item) => ({
        id: `page:${item.id}`,
        group: "Go to",
        icon: item.icon ?? LayoutGrid,
        title: item.label,
        sub: "Page",
        run: go(item.href!),
      }));
    const actions: Command[] = [
      ...(hasRating
        ? [
            {
              id: "action:time-machine",
              group: "Actions" as const,
              icon: History,
              title: "Open Time machine",
              sub: "Shortcut: T",
              run: () => {
                onClose();
                if (!useTimeMachineStore.getState().open) useTimeMachineStore.getState().toggle();
              },
            },
          ]
        : []),
      {
        id: "action:setup",
        group: "Actions" as const,
        icon: CircleHelp,
        title: "Open setup guide",
        sub: "Help getting started",
        run: () => {
          onClose();
          useSetupGuideStore.getState().openChecklist();
        },
      },
    ].filter((action) => match(action.title));
    const found = (records ?? []).map<Command>((item) => ({
      id: `record:${item.type}:${item.id}`,
      group: "Records",
      icon: FileText,
      title: item.title,
      sub: [item.type, item.subtitle].filter(Boolean).join(" · "),
      run: go(item.route),
    }));
    if (!term) return [...SUGGESTIONS.slice(0, 2).map(ask), ...pages.slice(0, 6), ...actions];
    // A question goes to ALICE first; anything else is most likely a lookup.
    return term.endsWith("?")
      ? [ask(term), ...found, ...pages, ...actions]
      : [...pages.slice(0, 6), ...found, ...actions, ask(term)];
  }, [term, sections, records, hasRating, navigate, onClose]);

  const active = Math.min(selected, commands.length - 1);

  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setSelected((active + step + commands.length) % commands.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      commands[active]?.run();
    }
  }

  return (
    <>
      <div className="deck-pin">
        <span className="deck-orb" aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={commands[active] ? `${listId}-${active}` : undefined}
          aria-label="Search or ask ALICE"
          autoComplete="off"
          placeholder="Ask ALICE, search records, or jump to…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        {searching ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden /> : null}
        <button type="button" className="deck-kbd" aria-label="Close" onClick={onClose}>
          Esc
        </button>
      </div>
      <div ref={listRef} id={listId} role="listbox" aria-label="Results" className="deck-results">
        {commands.map((command, index) => (
          <div key={command.id} role="presentation">
            {commands[index - 1]?.group !== command.group ? (
              <p className="deck-group" role="presentation">
                {command.group}
              </p>
            ) : null}
            <div
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className="deck-item"
              onPointerMove={() => setSelected(index)}
              onClick={command.run}
            >
              <span className="deck-item-icon" aria-hidden>
                <command.icon />
              </span>
              <span className="min-w-0">
                <span className="block truncate">{command.title}</span>
                <small>{command.sub}</small>
              </span>
            </div>
          </div>
        ))}
        {search.isError && settled && term.length >= 2 ? (
          <p className="deck-group" role="alert">
            Record search is unavailable. Try again.
          </p>
        ) : null}
      </div>
      <div className="deck-foot" aria-hidden>
        <span>↑↓ to move</span>
        <span>↵ to open</span>
        <span>End with ? to ask ALICE</span>
      </div>
    </>
  );
}
