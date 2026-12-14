import { chmodSync, unlinkSync } from "node:fs";
import { createServer as createNetServer, type Socket } from "node:net";

import { newId } from "../contracts.ts";

export interface Ask {
  id: string;
  kind: "permission" | "question";
  tool: string;
  input: Record<string, unknown>;
  at: number;
}

export type AskBehavior = "allow" | "deny" | "answer";
export type AskResolutionSource = "user" | "timeout" | "system";

const DENY_TIMEOUT_NOTE =
  "YourAgents: nobody answered this permission request in time. Skip this action and finish what you can without it.";
const DUPLICATE_ASK_ID_NOTE = "YourAgents: duplicate ask id — skipping this request.";

function systemEndedReply(kind: Ask["kind"]): { behavior: AskBehavior; message: string } {
  return kind === "question"
    ? { behavior: "answer", message: "YourAgents: the turn is ending — wrap up." }
    : { behavior: "deny", message: "YourAgents: the turn ended" };
}

export async function createPermissionBroker(opts: {
  socketPaths: string[];
  onAsk: (ask: Ask) => void;
  onResolve: (resolved: Ask & { behavior: AskBehavior; source: AskResolutionSource }) => void;
  isActive?: () => boolean;
  timeoutMs?: number;
}) {
  const timeoutMs = opts.timeoutMs ?? 15 * 60_000;
  const pending = new Map<
    string,
    { ask: Ask; finish: (behavior: AskBehavior, message: string | undefined, source: AskResolutionSource, always?: boolean) => boolean }
  >();
  // server.close() leaves open connections wired: asks after close must never become cards.
  let closed = false;
  let boundPath = opts.socketPaths[0] ?? "";
  const connectionHandler = (conn: Socket) => {
    const connAsks = new Set<string>();
    conn.on("error", () => {});
    conn.once("close", () => {
      for (const askId of Array.from(connAsks)) {
        const entry = pending.get(askId);
        if (!entry) continue;
        const { behavior, message } = systemEndedReply(entry.ask.kind);
        entry.finish(behavior, message, "system");
      }
    });
    conn.setEncoding("utf8");
    let buf = "";
    conn.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (msg.t !== "ask") continue;
        const askId = String(msg.id ?? newId());
        const kind = msg.kind === "question" ? ("question" as const) : ("permission" as const);
        if (closed) {
          // Always answer: permission-proxy.ts resolves only on an answer, so a drop hangs the tool.
          try {
            conn.write(JSON.stringify({ t: "answer", id: askId, ...systemEndedReply(kind) }) + "\n");
          } catch {}
          continue;
        }
        // A retained process keeps its proxy connection between turns; late asks fail closed.
        if (opts.isActive && !opts.isActive()) {
          try {
            conn.write(JSON.stringify({ t: "answer", id: askId, ...systemEndedReply(kind) }) + "\n");
          } catch {}
          continue;
        }
        // `pending` is server-scoped: a duplicate id would orphan the first ask.
        if (pending.has(askId)) {
          // askId is client-controlled; JSON.stringify keeps it from corrupting the log line.
          console.error(`permission broker on ${boundPath}: duplicate ask id ${JSON.stringify(askId)} — denying`);
          try {
            conn.write(JSON.stringify({ t: "answer", id: askId, behavior: "deny", message: DUPLICATE_ASK_ID_NOTE }) + "\n");
          } catch {}
          continue;
        }
        const tool = typeof msg.tool === "string" ? msg.tool : "tool";
        const input = msg.input && typeof msg.input === "object" && !Array.isArray(msg.input)
          ? (msg.input as Record<string, unknown>)
          : {};
        const ask: Ask = { id: askId, kind, tool, input, at: Date.now() };
        const finish = (behavior: AskBehavior, message: string | undefined, source: AskResolutionSource, always?: boolean): boolean => {
          if (!pending.delete(askId)) return false;
          connAsks.delete(askId);
          clearTimeout(timer);
          if (source === "user" && (conn.destroyed || !conn.writable)) {
            const ended = systemEndedReply(kind);
            opts.onResolve({ ...ask, behavior: ended.behavior, source: "system" });
            return false;
          }
          try {
            // On `always` the proxy returns the CLI's own suggested rules, so Claude, not the
            // harness, remembers the allow. `source` keeps a timeout note from passing as human words.
            conn.write(
              JSON.stringify({ t: "answer", id: askId, behavior, message, source, ...(always ? { always: true } : {}) }) + "\n",
            );
          } catch {
            if (source === "user") {
              const ended = systemEndedReply(kind);
              opts.onResolve({ ...ask, behavior: ended.behavior, source: "system" });
              return false;
            }
          }
          opts.onResolve({ ...ask, behavior, source });
          return true;
        };
        const timer = kind === "question" ? undefined : setTimeout(() => finish("deny", DENY_TIMEOUT_NOTE, "timeout"), timeoutMs);
        timer?.unref?.();
        connAsks.add(askId);
        pending.set(askId, { ask, finish });
        opts.onAsk(ask);
      }
    });
  };
  let server: ReturnType<typeof createNetServer> | null = null;
  for (const [index, candidate] of opts.socketPaths.entries()) {
    const attempt = createNetServer(connectionHandler);
    try {
      unlinkSync(candidate);
    } catch {}
    let outcome = await new Promise<"listening" | (Error & { code?: string })>((resolve) => {
      attempt.once("listening", () => resolve("listening"));
      attempt.once("error", (error) => resolve(error as Error & { code?: string }));
      attempt.listen(candidate);
    });
    // A fallback under the shared OS temp root must not be connectable by another local account.
    if (outcome === "listening" && process.platform !== "win32") {
      try {
        chmodSync(candidate, 0o600);
      } catch (error) {
        try {
          attempt.close();
        } catch {}
        try {
          unlinkSync(candidate);
        } catch {}
        outcome = error as Error & { code?: string };
      }
    }
    if (outcome === "listening") {
      if (index > 0) {
        console.error(`permission broker: ${opts.socketPaths[0]} is still held — bound fallback ${candidate}`);
      }
      boundPath = candidate;
      server = attempt;
      attempt.on("error", (error) => {
        console.error(`permission broker error on ${candidate}: ${error.message}`);
      });
      break;
    }
    try {
      attempt.close();
    } catch {}
    if (index === opts.socketPaths.length - 1) {
      console.error(`permission broker unavailable on ${candidate}: ${outcome.message}`);
      break;
    }
  }
  // Fail closed: an unbound candidate could connect the proxy to a stale or unrelated listener.
  if (!server) throw new Error("claude: permission broker could not bind a local socket");
  const drain = () => {
    for (const p of Array.from(pending.values())) {
      const { behavior, message } = systemEndedReply(p.ask.kind);
      p.finish(behavior, message, "system");
    }
  };
  return {
    answer(askId: string, behavior: AskBehavior, message?: string, always?: boolean): boolean {
      const p = pending.get(askId);
      if (!p) return false;
      if (p.ask.kind === "question" ? behavior !== "answer" : behavior === "answer") return false;
      return p.finish(behavior, message, "user", always && behavior === "allow");
    },
    pause() {
      drain();
    },
    close() {
      closed = true;
      drain();
      try {
        server?.close();
      } catch {}
      try {
        unlinkSync(boundPath);
      } catch {}
    },
    socketPath: boundPath,
  };
}
