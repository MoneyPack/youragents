// Engines and gateways may end a turn by saying only that its request was cancelled or aborted (Claude Code's
// "Request was aborted.", a gateway's "context canceled"). After a Stop that sentence is the stop. When nothing asked
// this engine to stop, it is a failure, and the person must read that in words, not see "Stopped" as if they had.
import { clientCancellation } from "../../shared/client-cancel.ts";
import type { ProviderInstance, RuntimeEvent } from "../contracts.ts";
import { noticeFailure } from "../chat-notices.ts";

const SAID_CHARS = 120;

export function unaskedStopFailure(said: string) {
  const quoted = said.replace(/\s+/g, " ").trim().slice(0, SAID_CHARS).replaceAll('"', "'");
  return noticeFailure("chat.notice.unaskedStop", { said: quoted });
}

export function unaskedStopMessage(said: string): string {
  return unaskedStopFailure(said).message;
}

export function withUnaskedStops(instance: ProviderInstance): ProviderInstance {
  const adapter = instance.adapter;
  const running = new Set<string>();
  const inFlight = new Set<string>();
  const asked = new Set<string>();
  const clear = (threadId: string) => {
    running.delete(threadId);
    inFlight.delete(threadId);
    asked.delete(threadId);
  };
  const shown = (item: RuntimeEvent): RuntimeEvent => {
    if (item.type === "turn.started") running.add(item.threadId);
    if (item.type === "turn.completed" || item.type === "session.exited") clear(item.threadId);
    if (item.type !== "runtime.error" || asked.has(item.threadId)) return item;
    const said = clientCancellation(item.message);
    return said === null ? item : { ...item, ...unaskedStopFailure(said) };
  };
  (instance as { adapter: ProviderInstance["adapter"] }).adapter = {
    ...adapter,
    onEvent: (listener) => adapter.onEvent((item) => listener(shown(item))),
    sendTurn: (turn) => {
      asked.delete(turn.threadId);
      inFlight.add(turn.threadId);
      return Promise.resolve(adapter.sendTurn(turn)).catch((error) => {
        inFlight.delete(turn.threadId);
        throw error;
      });
    },
    interruptTurn: (threadId, turnId) => {
      if (running.has(threadId) || inFlight.has(threadId)) asked.add(threadId);
      return adapter.interruptTurn(threadId, turnId);
    },
    stopAll: () => {
      for (const threadId of running) asked.add(threadId);
      for (const threadId of inFlight) asked.add(threadId);
      return adapter.stopAll();
    },
  };
  return instance;
}
