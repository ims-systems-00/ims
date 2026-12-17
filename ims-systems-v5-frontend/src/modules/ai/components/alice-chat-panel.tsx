import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import {
  GripHorizontal,
  History,
  Loader2,
  Pin,
  PinOff,
  Plus,
  SendHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";
import aliceLauncherIdle from "@/assets/images/alice-launcher-idle.gif";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { Button } from "@/shared/components/ui/button";
import { Textarea } from "@/shared/components/ui/textarea";
import { cn } from "@/shared/lib/utils";
import { notify } from "@/shared/lib/toast";
import { TaskSheet, type TaskSheetMode } from "@/modules/tasks";
import {
  ALICE_MONDAY_QUESTION,
  signalSetupEvent,
} from "@/modules/setup-guide";
import {
  useAiChatThreadsQuery,
  useDeleteAiChatThreadMutation,
} from "../hooks/use-ai";
import { useAliceChatSession } from "../hooks/use-alice-chat-session";
import {
  buildPageContext,
  suggestedPromptsGeneral,
} from "../lib/page-context";
import { useAliceChatStore } from "../store/use-alice-chat-store";
import {
  ALICE_FLOAT_Z_INDEX,
  clampPanelHeight,
  clampPanelPosition,
  clampPanelWidth,
  initialPanelPosition,
  useAliceFloatLayoutStore,
} from "../store/use-alice-float-layout-store";
import type { AiChatProposal } from "../types-chat";
import { AliceCitationChip } from "./alice-citation-chip";
import { AliceMarkdown } from "./alice-markdown";
import { AliceProposalCard } from "./alice-proposal-card";

/**
 * Floating general-purpose Alice chat (org-wide).
 */
export function AliceChatPanel() {
  const location = useLocation();
  const navigate = useNavigate();
  const surface = useAliceChatStore((s) => s.surface);
  const open = surface === "float";
  const closeChat = useAliceChatStore((s) => s.closeChat);
  const threadId = useAliceChatStore((s) => s.threadId);
  const messages = useAliceChatStore((s) => s.messages);
  const pinnedRecords = useAliceChatStore((s) => s.pinnedRecords);
  const streaming = useAliceChatStore((s) => s.streaming);
  const pendingCitations = useAliceChatStore((s) => s.pendingCitations);
  const pendingProposals = useAliceChatStore((s) => s.pendingProposals);
  const error = useAliceChatStore((s) => s.error);
  const historyOpen = useAliceChatStore((s) => s.historyOpen);
  const setHistoryOpen = useAliceChatStore((s) => s.setHistoryOpen);
  const setThreadId = useAliceChatStore((s) => s.setThreadId);
  const setMessages = useAliceChatStore((s) => s.setMessages);
  const pinRecord = useAliceChatStore((s) => s.pinRecord);
  const unpinRecord = useAliceChatStore((s) => s.unpinRecord);
  const pinnedPrompts = useAliceChatStore((s) => s.pinnedPrompts);
  const pinPrompt = useAliceChatStore((s) => s.pinPrompt);
  const unpinPrompt = useAliceChatStore((s) => s.unpinPrompt);
  const pendingSend = useAliceChatStore((s) => s.pendingSend);
  const clearPendingSend = useAliceChatStore((s) => s.clearPendingSend);
  const dismissProposal = useAliceChatStore((s) => s.dismissProposal);
  const resetConversation = useAliceChatStore((s) => s.resetConversation);

  const { sendMessage, stopStreaming } = useAliceChatSession("general");

  const [draft, setDraft] = useState("");
  const [pendingDeleteThreadId, setPendingDeleteThreadId] = useState<
    string | null
  >(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskMode, setTaskMode] = useState<TaskSheetMode>("create");
  const [taskSeed, setTaskSeed] = useState<{
    name?: string;
    description?: string;
  }>({});
  const [pendingTaskText, setPendingTaskText] = useState<string | null>(null);
  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    edge: "left" | "right" | "top" | "bottom";
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    originWidth: number;
    originHeight: number;
  } | null>(null);

  const fab = useAliceFloatLayoutStore((s) => s.fab);
  const panelPos = useAliceFloatLayoutStore((s) => s.panel);
  const panelWidth = useAliceFloatLayoutStore((s) => s.panelWidth);
  const setPanel = useAliceFloatLayoutStore((s) => s.setPanel);
  const setPanelWidth = useAliceFloatLayoutStore((s) => s.setPanelWidth);
  const panelHeight = useAliceFloatLayoutStore((s) => s.panelHeight);
  const setPanelHeight = useAliceFloatLayoutStore((s) => s.setPanelHeight);

  const pageContext = useMemo(
    () => buildPageContext(location.pathname, location.search),
    [location.pathname, location.search]
  );
  const suggestions = useMemo(() => suggestedPromptsGeneral(), []);
  const mondayPinned = pinnedPrompts.includes(ALICE_MONDAY_QUESTION);

  const threadsQuery = useAiChatThreadsQuery(open && historyOpen);

  useEffect(() => {
    if (!open || !pendingSend || streaming) return;
    const text = pendingSend;
    clearPendingSend();
    void sendMessage(text, pageContext).then(() => {
      signalSetupEvent("alice.asked");
    });
  }, [
    open,
    pendingSend,
    streaming,
    clearPendingSend,
    sendMessage,
    pageContext,
  ]);
  const deleteThreadMutation = useDeleteAiChatThreadMutation();

  const resolvedWidth = clampPanelWidth(panelWidth);
  const panelHeightCap = Math.min(
    typeof window !== "undefined" ? window.innerHeight * 0.72 : 600,
    608
  );
  const resolvedHeight =
    panelHeight == null ? null : clampPanelHeight(panelHeight);
  const resolvedPosition =
    panelPos ??
    initialPanelPosition(resolvedWidth, panelHeightCap, fab);

  useEffect(() => {
    if (open) {
      setRendered(true);
      const frame = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => setEntered(true));
      });
      return () => window.cancelAnimationFrame(frame);
    }
    setEntered(false);
    const timer = window.setTimeout(() => setRendered(false), 260);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open, entered, pendingProposals]);

  useEffect(() => {
    if (!open) return;
    function keepInViewport() {
      const el = panelRef.current;
      const storedHeight = useAliceFloatLayoutStore.getState().panelHeight;
      const height =
        storedHeight == null
          ? (el?.offsetHeight ?? panelHeightCap)
          : clampPanelHeight(storedHeight);
      if (storedHeight != null) setPanelHeight(height);
      const width = clampPanelWidth(
        useAliceFloatLayoutStore.getState().panelWidth
      );
      setPanelWidth(width);
      const current =
        useAliceFloatLayoutStore.getState().panel ??
        initialPanelPosition(
          width,
          height,
          useAliceFloatLayoutStore.getState().fab
        );
      setPanel(clampPanelPosition(current.x, current.y, width, height));
    }
    keepInViewport();
    window.addEventListener("resize", keepInViewport);
    return () => window.removeEventListener("resize", keepInViewport);
  }, [open, panelHeightCap, setPanel, setPanelWidth, setPanelHeight]);

  function onDragHandlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const el = panelRef.current;
    const height = el?.offsetHeight ?? panelHeightCap;
    const origin =
      panelPos ?? initialPanelPosition(resolvedWidth, height, fab);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: origin.x,
      originY: origin.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function onDragHandlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const el = panelRef.current;
    const height = el?.offsetHeight ?? panelHeightCap;
    setPanel(
      clampPanelPosition(
        drag.originX + (event.clientX - drag.startX),
        drag.originY + (event.clientY - drag.startY),
        resolvedWidth,
        height
      )
    );
  }

  function onDragHandlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
  }

  function onResizePointerDown(
    edge: "left" | "right" | "top" | "bottom",
    event: ReactPointerEvent<HTMLDivElement>
  ) {
    if (event.button !== 0) return;
    const el = panelRef.current;
    const height = el?.offsetHeight ?? panelHeightCap;
    const origin =
      panelPos ?? initialPanelPosition(resolvedWidth, height, fab);
    resizeRef.current = {
      pointerId: event.pointerId,
      edge,
      startX: event.clientX,
      startY: event.clientY,
      originX: origin.x,
      originY: origin.y,
      originWidth: resolvedWidth,
      originHeight: height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  function onResizePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    const el = panelRef.current;
    const height = el?.offsetHeight ?? panelHeightCap;
    const dx = event.clientX - resize.startX;
    const dy = event.clientY - resize.startY;
    if (resize.edge === "top" || resize.edge === "bottom") {
      const nextHeight = clampPanelHeight(
        resize.originHeight + (resize.edge === "bottom" ? dy : -dy)
      );
      const nextY =
        resize.edge === "top"
          ? resize.originY - (nextHeight - resize.originHeight)
          : resize.originY;
      setPanelHeight(nextHeight);
      setPanel(
        clampPanelPosition(resize.originX, nextY, resolvedWidth, nextHeight)
      );
      return;
    }
    const currentY = panelPos?.y ?? resolvedPosition.y;
    if (resize.edge === "right") {
      const nextWidth = clampPanelWidth(resize.originWidth + dx);
      setPanelWidth(nextWidth);
      setPanel(
        clampPanelPosition(resize.originX, currentY, nextWidth, height)
      );
      return;
    }
    const nextWidth = clampPanelWidth(resize.originWidth - dx);
    const widthDelta = nextWidth - resize.originWidth;
    setPanelWidth(nextWidth);
    setPanel(
      clampPanelPosition(
        resize.originX - widthDelta,
        currentY,
        nextWidth,
        height
      )
    );
  }

  function onResizePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
  }

  function handleCreateTaskFromListItem(text: string) {
    setPendingTaskText(text);
  }

  function confirmCreateTask() {
    if (!pendingTaskText) return;
    setTaskSeed({ description: pendingTaskText });
    setPendingTaskText(null);
    setTaskMode("create");
    setTaskOpen(true);
  }

  function confirmProposal(proposal: AiChatProposal, index: number) {
    if (proposal.action === "create_task") {
      const notes = proposal.payload.notes
        ? String(proposal.payload.notes)
        : "";
      const priority = proposal.payload.priority
        ? `Priority: ${String(proposal.payload.priority)}`
        : "";
      setTaskSeed({
        name: String(proposal.payload.name ?? ""),
        description: [notes, priority].filter(Boolean).join("\n"),
      });
      setTaskMode("create");
      setTaskOpen(true);
      dismissProposal(index);
      return;
    }
    const params = new URLSearchParams({
      create: "1",
      title: String(proposal.payload.title ?? "").slice(0, 200),
      description: String(proposal.payload.description ?? "").slice(0, 1500),
    });
    dismissProposal(index);
    closeChat();
    navigate(`/ofi?${params.toString()}`);
  }

  async function loadThread(id: string) {
    try {
      const { getAiChatThread } = await import("../api/ai");
      const thread = await getAiChatThread(id);
      setThreadId(thread.id);
      setMessages(
        thread.messages.map((row) => ({
          id: row.id,
          role: row.role,
          content: row.content,
          citations: row.citations,
        }))
      );
      setHistoryOpen(false);
    } catch (err) {
      notify.fromError(err, "Unable to load chat");
    }
  }

  if (!rendered) return null;

  const panel = (
      <div
        ref={panelRef}
        className={cn(
          "pointer-events-auto fixed flex flex-col overflow-hidden",
          "max-h-[min(72dvh,38rem)] rounded-2xl border border-border/80",
          "bg-surface/95 shadow-[0_24px_64px_-12px_rgb(0_0_0_/0.35)] backdrop-blur-xl",
          "ring-1 ring-border/60",
          // Dark: elevated indigo so the float panel separates from tables/surfaces (#121535 / #1A1F4A)
          "dark:border-[#8C7DFF]/40 dark:bg-[#252B63]/96 dark:ring-[#8C7DFF]/30",
          "dark:shadow-[0_28px_72px_-16px_rgb(0_0_0_/0.7)]"
        )}
        style={{
          zIndex: ALICE_FLOAT_Z_INDEX,
          pointerEvents: "auto",
          left: resolvedPosition.x,
          top: resolvedPosition.y,
          width: resolvedWidth,
          ...(resolvedHeight != null && {
            height: resolvedHeight,
            maxHeight: resolvedHeight,
          }),
          right: "auto",
          bottom: "auto",
          animation: entered
            ? "ims-alice-panel-in 320ms cubic-bezier(0.16, 1, 0.3, 1) both"
            : "ims-alice-panel-out 240ms cubic-bezier(0.4, 0, 1, 1) both",
        }}
        role="dialog"
        aria-label="Alice AI org-wide chat"
        aria-hidden={!open}
        data-alice-float="panel"
        data-tour="alice.panel"
      >
        <div
          className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-ew-resize touch-none hover:bg-primary/30"
          aria-label="Resize Alice chat width from left"
          onPointerDown={(e) => onResizePointerDown("left", e)}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
        />
        <div
          className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-ew-resize touch-none hover:bg-primary/30"
          aria-label="Resize Alice chat width from right"
          onPointerDown={(e) => onResizePointerDown("right", e)}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
        />
        <div
          className="absolute inset-x-0 top-0 z-20 h-1.5 cursor-ns-resize touch-none hover:bg-primary/30"
          aria-label="Resize Alice chat height from top"
          onPointerDown={(e) => onResizePointerDown("top", e)}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
        />
        <div
          className="absolute inset-x-0 bottom-0 z-20 h-1.5 cursor-ns-resize touch-none hover:bg-primary/30"
          aria-label="Resize Alice chat height from bottom"
          onPointerDown={(e) => onResizePointerDown("bottom", e)}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
        />

        <div
          className={cn(
            "flex shrink-0 cursor-grab touch-none select-none items-center justify-center gap-1.5",
            "border-b border-border-subtle/60 bg-muted/40 px-3 py-2.5 active:cursor-grabbing"
          )}
          aria-label="Drag Alice chat"
          title="Drag to move"
          onPointerDown={onDragHandlePointerDown}
          onPointerMove={onDragHandlePointerMove}
          onPointerUp={onDragHandlePointerUp}
          onPointerCancel={onDragHandlePointerUp}
        >
          <GripHorizontal className="size-4 text-muted-foreground" />
          <span className="text-[0.7rem] font-medium tracking-wide text-muted-foreground">
            Drag to move
          </span>
        </div>

        <header className="relative flex shrink-0 items-center gap-2.5 border-b border-border-subtle/80 px-4 py-3">
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
          <div className="min-w-0 flex-1">
            <img
              src={aliceLauncherIdle}
              alt="Alice"
              className="h-12 w-auto max-w-[14rem] object-contain object-left"
              draggable={false}
            />
            {/* <p className="mt-0.5 text-[0.65rem] text-muted-foreground">
            Alice adapts using your organisation’s knowledge in a secure, private environment within iMS OS.
            </p> */}
            <p className="mt-2 text-[0.6rem] leading-snug text-muted-foreground/90">
            Alice adapts using your organisation’s knowledge in a secure, private environment within iMS OS.
            </p>
          </div>
          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              aria-label="Chat history"
              onClick={() => setHistoryOpen(!historyOpen)}
            >
              <History className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              aria-label="New chat"
              onClick={() => resetConversation()}
            >
              <Plus className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              aria-label="Close Alice"
              onClick={() => closeChat()}
            >
              <X className="size-4" />
            </Button>
          </div>
        </header>

        {historyOpen ? (
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">
            {threadsQuery.isLoading ? (
              <p className="ims-text-meta flex items-center gap-2 justify-center py-6">
                <Loader2 className="size-3.5 animate-spin" /> Loading history…
              </p>
            ) : null}
            {(threadsQuery.data ?? []).length === 0 ? (
              <p className="ims-text-meta py-6 text-center">No saved chats yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {(threadsQuery.data ?? []).map((thread) => (
                  <li
                    key={thread.id}
                    className="flex items-center gap-1 rounded-xl border border-border-subtle/80 bg-muted/20 px-2.5 py-2"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-sm hover:text-primary"
                      onClick={() => void loadThread(thread.id)}
                    >
                      {thread.title}
                    </button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Delete chat"
                      onClick={() => setPendingDeleteThreadId(thread.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-border-subtle/80 px-3 py-2.5">
              {pinnedRecords.map((pin) => (
                <span
                  key={`${pin.module}:${pin.id}`}
                  className="inline-flex max-w-[9rem] items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-[0.65rem] text-primary"
                >
                  <Pin className="size-3 shrink-0" />
                  <span className="truncate">
                    {pin.label ?? `${pin.module}:${pin.id.slice(0, 6)}`}
                  </span>
                  <button
                    type="button"
                    aria-label="Unpin"
                    className="shrink-0 opacity-70 hover:opacity-100"
                    onClick={() => unpinRecord(pin.module, pin.id)}
                  >
                    <PinOff className="size-3" />
                  </button>
                </span>
              ))}
            </div>

            <div
              ref={listRef}
              className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-3 py-3"
            >
              {messages.length === 0 ? (
                <div className="space-y-4 px-1 py-2">
                  <div className="rounded-2xl bg-gradient-to-br from-primary/[0.08] via-transparent to-transparent px-3.5 py-3.5">
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Ask anything across your organisation — risks, incidents,
                      tasks, compliance, documents, and more. Answers stay
                      grounded in live IMS records.
                    </p>
                  </div>
                  {pinnedPrompts.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                        Pinned questions
                      </p>
                      <div className="flex flex-col gap-2">
                        {pinnedPrompts.map((prompt) => (
                          <button
                            key={`pin-${prompt}`}
                            type="button"
                            className="rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-2.5 text-left text-xs leading-snug text-foreground transition hover:bg-primary/10"
                            onClick={() => {
                              void sendMessage(prompt, pageContext).then(() => {
                                signalSetupEvent("alice.asked");
                              });
                            }}
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-2">
                    {suggestions.map((prompt) => {
                      const isMonday = prompt === ALICE_MONDAY_QUESTION;
                      return (
                        <div
                          key={prompt}
                          className="flex items-stretch gap-1.5"
                          data-tour={isMonday ? "alice.monday" : undefined}
                        >
                          <button
                            type="button"
                            className="min-w-0 flex-1 rounded-xl border border-border-subtle/90 bg-muted/15 px-3 py-2.5 text-left text-xs leading-snug text-foreground/90 transition hover:border-primary/25 hover:bg-primary/[0.06]"
                            onClick={() => {
                              void sendMessage(prompt, pageContext).then(() => {
                                signalSetupEvent("alice.asked");
                              });
                            }}
                          >
                            {prompt}
                          </button>
                          {isMonday ? (
                            <Button
                              type="button"
                              size="icon"
                              variant={mondayPinned ? "secondary" : "outline"}
                              className="size-9 shrink-0 rounded-xl"
                              data-tour="alice.pin-monday"
                              aria-label={
                                mondayPinned
                                  ? "Unpin Monday question"
                                  : "Pin Monday question"
                              }
                              title={
                                mondayPinned
                                  ? "Unpin Monday question"
                                  : "Pin as Monday question"
                              }
                              onClick={() => {
                                if (mondayPinned) {
                                  unpinPrompt(ALICE_MONDAY_QUESTION);
                                  return;
                                }
                                pinPrompt(ALICE_MONDAY_QUESTION);
                                signalSetupEvent("alice.pinned");
                              }}
                            >
                              {mondayPinned ? (
                                <PinOff className="size-3.5" />
                              ) : (
                                <Pin className="size-3.5" />
                              )}
                            </Button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {messages.map((message, index) => {
                const isLast = index === messages.length - 1;
                const showThinking =
                  message.role === "assistant" &&
                  !message.content &&
                  streaming &&
                  isLast;
                const proposals =
                  isLast && message.role === "assistant"
                    ? message.proposals?.length
                      ? message.proposals
                      : pendingProposals
                    : message.proposals;
                return (
                  <div
                    key={message.id}
                    className={cn(
                      "max-w-full min-w-0 overflow-hidden rounded-2xl px-3 py-2.5 text-sm",
                      message.role === "user"
                        ? "ml-8 bg-primary text-primary-foreground shadow-sm"
                        : "mr-1 bg-muted/45 ring-1 ring-border-subtle/70"
                    )}
                  >
                    {message.role === "assistant" ? (
                      showThinking ? (
                        <p className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" />
                          Thinking…
                        </p>
                      ) : (
                        <AliceMarkdown
                          onCreateTaskFromListItem={
                            handleCreateTaskFromListItem
                          }
                        >
                          {message.content}
                        </AliceMarkdown>
                      )
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-[0.8125rem] leading-relaxed">
                        {message.content}
                      </p>
                    )}
                    {message.role === "assistant" &&
                    (message.citations?.length ?? 0) > 0 ? (
                      <div className="mt-2.5 flex max-w-full flex-wrap gap-1.5">
                        {message.citations!.map((cite) => (
                          <AliceCitationChip
                            key={`${cite.module}:${cite.id}`}
                            cite={cite}
                            onOpen={() => {
                              signalSetupEvent("alice.record.opened");
                            }}
                            onPin={(c) => {
                              pinRecord({
                                module: c.module,
                                id: c.id,
                                label: c.reference ?? c.title,
                                href: c.href,
                              });
                              signalSetupEvent("alice.pinned");
                            }}
                          />
                        ))}
                      </div>
                    ) : null}
                    {message.role === "assistant" && proposals?.length
                      ? proposals.map((proposal, pIndex) => (
                          <AliceProposalCard
                            key={`${proposal.action}-${pIndex}`}
                            proposal={proposal}
                            onConfirm={() => confirmProposal(proposal, pIndex)}
                            onDismiss={() => dismissProposal(pIndex)}
                          />
                        ))
                      : null}
                  </div>
                );
              })}

              {streaming &&
              pendingCitations.length > 0 &&
              !messages.at(-1)?.citations?.length ? (
                <div className="flex max-w-full flex-wrap gap-1.5 px-1">
                  {pendingCitations.map((cite) => (
                    <AliceCitationChip
                      key={`${cite.module}:${cite.id}`}
                      cite={cite}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            {error ? (
              <p
                className="shrink-0 px-4 pb-1 text-xs text-destructive"
                role="alert"
              >
                {error}
              </p>
            ) : null}

            <form
              className="flex shrink-0 items-end gap-2 border-t border-border-subtle/80 bg-muted/10 p-3"
              onSubmit={(event) => {
                event.preventDefault();
                const text = draft;
                setDraft("");
                void sendMessage(text, pageContext).then(() => {
                  signalSetupEvent("alice.asked");
                });
              }}
            >
              <Textarea
                data-tour="alice.composer"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Ask Alice across your organisation…"
                rows={2}
                className="min-h-[2.75rem] max-h-28 resize-none rounded-xl border-border-subtle bg-surface text-sm shadow-none focus-visible:ring-primary/30"
                disabled={streaming}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    const text = draft;
                    setDraft("");
                    void sendMessage(text, pageContext).then(() => {
                      signalSetupEvent("alice.asked");
                    });
                  }
                }}
              />
              {streaming ? (
                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  className="size-10 shrink-0 rounded-xl"
                  aria-label="Stop"
                  onClick={() => stopStreaming()}
                >
                  <Square className="size-3.5 fill-current" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon"
                  className="size-10 shrink-0 rounded-xl"
                  data-tour="alice.send"
                  disabled={!draft.trim()}
                  aria-label="Send"
                >
                  <SendHorizontal className="size-4" />
                </Button>
              )}
            </form>
          </>
        )}
      </div>
  );

  return (
    <>
      {typeof document !== "undefined"
        ? createPortal(panel, document.body)
        : null}

      <ConfirmDialog
        open={Boolean(pendingDeleteThreadId)}
        onOpenChange={(next) => {
          if (!next) setPendingDeleteThreadId(null);
        }}
        title="Delete chat?"
        description="This removes the saved Alice conversation."
        confirmLabel="Delete"
        pending={deleteThreadMutation.isPending}
        onConfirm={async () => {
          if (!pendingDeleteThreadId) return;
          try {
            await deleteThreadMutation.mutateAsync(pendingDeleteThreadId);
            if (threadId === pendingDeleteThreadId) resetConversation();
            setPendingDeleteThreadId(null);
            notify.success("Chat deleted");
          } catch (err) {
            notify.fromError(err, "Unable to delete chat");
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingTaskText)}
        onOpenChange={(next) => {
          if (!next) setPendingTaskText(null);
        }}
        title="Create task from Alice?"
        description="This opens the task form pre-filled with Alice's suggestion. Nothing is saved until you confirm in the form."
        confirmLabel="Open task form"
        destructive={false}
        onConfirm={() => confirmCreateTask()}
      />

      <TaskSheet
        open={taskOpen}
        mode={taskMode}
        taskId={undefined}
        onOpenChange={setTaskOpen}
        onModeChange={setTaskMode}
        createDefaults={{
          name: taskSeed.name,
          description: taskSeed.description,
        }}
      />
    </>
  );
}
