/** ALICE chat session: what is shown when the daily limit is reached. */
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/shared/lib/http/errors";
import { streamAliceChat } from "@/modules/ai/api/ai";
import { useAliceChatSession } from "@/modules/ai/hooks/use-alice-chat-session";
import { useAliceChatStore } from "@/modules/ai/store/use-alice-chat-store";

vi.mock("@/modules/ai/api/ai", async (original) => ({
  ...(await original<typeof import("@/modules/ai/api/ai")>()),
  streamAliceChat: vi.fn(),
}));

const stream = vi.mocked(streamAliceChat);
const session = () =>
  renderHook(() => useAliceChatSession("general"), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    ),
  });
const ask = async (hook: ReturnType<typeof session>, text: string) =>
  act(() => hook.result.current.sendMessage(text, { pathname: "/" }));

beforeEach(() => {
  stream.mockReset();
  useAliceChatStore.getState().resetConversation();
});
afterEach(cleanup);

describe("useAliceChatSession", () => {
  it("shows the daily limit as a calm answer, not a failure", async () => {
    const message = "You've reached today's ALICE limit. You can use her again tomorrow.";
    stream.mockRejectedValue(new ApiClientError({ message, status: 429, code: "AI_DAILY_LIMIT" }));
    await ask(session(), "What is overdue?");
    const state = useAliceChatStore.getState();
    expect(state.messages.map((m) => m.content)).toEqual(["What is overdue?", message]);
    expect(state.error).toBeNull();
    expect(state.streaming).toBe(false);
  });

  it("still reports a real failure", async () => {
    stream.mockRejectedValue(new ApiClientError({ message: "Server error", status: 500, code: "SERVER_ERROR" }));
    await ask(session(), "What is overdue?");
    expect(useAliceChatStore.getState().error).toBe("Server error");
    expect(useAliceChatStore.getState().messages.at(-1)!.content).toContain("could not complete");
  });
});
