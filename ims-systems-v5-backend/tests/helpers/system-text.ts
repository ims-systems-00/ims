import type { GptCompleteTurnInput } from "../../src/modules/ai/types";

/** Everything the model is told as instructions: the fixed rules, then today's situation. */
export function systemText(input: Pick<GptCompleteTurnInput, "messages">): string {
  return input.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content ?? "")
    .join("\n\n");
}
