import { z } from "zod";

import { CLOUD_COMPUTER_BUSY_ERROR } from "../../shared/computer-contention.ts";
import * as boat from "../boat.ts";
import type { ComputerControl } from "../computer-control.ts";
import type { AppConfig } from "../config.ts";
import { isJsonRequest } from "../harness/http.ts";
import type { BotRecord, Store } from "../store.ts";
import { teamComputerOwner, type TeamComputerRecord } from "../team-computers.ts";
import * as vps from "../vps-computer.ts";
import { vpsConfigForBot } from "../vps-hosts.ts";
import { desktopViewerUrl } from "./desktop-viewer.ts";
import { PASS, type RouteHandler } from "./table.ts";

export type RemoteComputerProvider = "box" | "vps";

const controlLeaseIdSchema = z.string().min(16).max(120).regex(/^[A-Za-z0-9_-]+$/);

export interface BotComputerRoutesDeps {
  cfg: () => AppConfig;
  store: Pick<Store, "bot">;
  computerControl: ComputerControl;
  cloudComputerPower: { renew(key: string): void; used(key: string): void };
  boatLifecycleBusyBots: Set<string>;
  vpsJoinRequests: Map<string, Promise<void>>;
  activeVpsThreads: { has(botId: string): boolean };
  computerProviderConfigTransitions: Set<RemoteComputerProvider>;
  providerTransitionMessage: (provider: RemoteComputerProvider) => string;
  capturePreview: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  closeDesktopViewers: (sessionId: string, botId: string) => number;
  computerPreviewBot: (botId: string, url: URL) => BotRecord | null;
  computerPreviewSurface: (bot: BotRecord, threadId?: string) => Promise<string>;
  inheritedTeamComputer: (bot: Pick<BotRecord, "section" | "computer" | "cloudBackend">) => TeamComputerRecord | undefined;
  botComputerControlSnapshot: (botId: string) => unknown;
  botComputerControlKey: (bot: BotRecord) => string;
  claimTeamComputerLifecycle: (computer: TeamComputerRecord) => () => void;
  claimBotComputerLifecycle: (botId: string, allowPreview?: boolean) => () => void;
  botHasActiveTurn: (botId: string) => boolean;
}

export function createBotComputerRoutes(deps: BotComputerRoutesDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    const cfg = deps.cfg();

    let m = path.match(/^\/api\/bots\/([\w-]+)\/computer$/);
    if (m && method === "GET") {
      const bot = deps.computerPreviewBot(m[1]!, url);
      if (!bot) return json(res, 404, { error: "no such bot" });
      const surface = url.searchParams.has("threadId") ? await deps.computerPreviewSurface(bot, bot.threadId) : "cloud";
      if (surface !== "cloud") return json(res, 200, { surface, configured: false, backend: bot.cloudBackend === "vps" ? "vps" : "box" });
      const teamComputer = deps.inheritedTeamComputer(bot);
      if (teamComputer) return json(res, 200, { surface, backend: "box", teamComputer: { id: teamComputer.id, name: teamComputer.name }, ...(await boat.boatStatus(cfg, teamComputerOwner(teamComputer.id))) });
      return bot.cloudBackend === "vps"
        ? json(res, 200, { surface, backend: "vps", ...(await vps.vpsComputerStatus(vpsConfigForBot(cfg, bot), bot.id)) })
        : json(res, 200, { surface, backend: "box", ...(await boat.boatStatus(cfg, bot.id)) });
    }

    // The person's take and release; the bot has no verb here, only a sign-in request its card settles.
    m = path.match(/^\/api\/bots\/([\w-]+)\/computer\/control$/);
    if (m) {
      const bot = deps.store.bot(m[1]!);
      if (!bot) return json(res, 404, { error: "no such bot" });
      if (method === "GET") return json(res, 200, deps.botComputerControlSnapshot(bot.id));
      if (method === "POST") {
        if (!isJsonRequest(req)) return json(res, 415, { error: "content-type must be application/json" });
        const body = await readBody(req);
        const action = String(body.action ?? "");
        const currentBot = deps.store.bot(bot.id);
        if (!currentBot) return json(res, 404, { error: "no such bot" });
        const controlKey = deps.botComputerControlKey(currentBot);
        const leaseResult =
          body.controlLeaseId === undefined
            ? null
            : controlLeaseIdSchema.safeParse(body.controlLeaseId);
        if (leaseResult && !leaseResult.success) {
          return json(res, 400, { error: "controlLeaseId is invalid" });
        }
        const controlLeaseId = leaseResult?.data;
        if (action === "release") deps.cloudComputerPower.renew(controlKey);
        if (action === "take" && (deps.boatLifecycleBusyBots.has(bot.id) || deps.boatLifecycleBusyBots.has(controlKey))) {
          return json(res, 409, { error: "this bot's cloud computer is being changed — wait before taking control" });
        }
        if (action === "take" && controlLeaseId) {
          const result = deps.computerControl.acquireLease(controlKey, controlLeaseId);
          return json(res, 200, {
            ...result.snapshot,
            owned: result.owned,
            acquired: result.acquired,
          });
        }
        if (action === "release" && controlLeaseId) {
          const result = deps.computerControl.releaseLease(controlKey, controlLeaseId);
          return json(res, 200, { ...result.snapshot, released: result.released });
        }
        if (action === "check" && controlLeaseId) {
          return json(res, 200, { ...deps.computerControl.snapshot(controlKey), owned: deps.computerControl.ownsLease(controlKey, controlLeaseId) });
        }
        if (action === "take") return json(res, 200, deps.computerControl.take(controlKey));
        if (action === "release") return json(res, 200, deps.computerControl.release(controlKey));
        return json(res, 400, { error: "action must be take, release, or check" });
      }
      return json(res, 405, { error: "method not allowed" });
    }

    m = path.match(/^\/api\/bots\/([\w-]+)\/computer\/viewer-close$/);
    if (m && method === "POST") {
      const bot = deps.computerPreviewBot(m[1]!, url);
      if (!bot) return json(res, 404, { error: "no such bot" });
      if (!isJsonRequest(req)) return json(res, 415, { error: "content-type must be application/json" });
      const closedViewers = auth.kind === "session" ? deps.closeDesktopViewers(auth.session.id, bot.id) : 0;
      if (bot.cloudBackend === "vps") return json(res, 200, vps.closeVpsDesktopTunnel(bot.id));
      return json(res, 200, { closed: closedViewers > 0 });
    }

    m = path.match(/^\/api\/bots\/([\w-]+)\/computer\/(provision|join|sleep|exec|screenshot|remove)$/);
    if (!m || method !== "POST") return PASS;

    const botId = m[1]!;
    const verb = m[2]!;
    const previewOnly = verb === "screenshot" || verb === "join";
    const bot = previewOnly ? deps.computerPreviewBot(botId, url) : deps.store.bot(botId);
    if (!bot) return json(res, 404, { error: "no such bot" });
    const threadPreview = previewOnly && url.searchParams.has("threadId");
    if (threadPreview && await deps.computerPreviewSurface(bot, bot.threadId) !== "cloud") {
      return json(res, 409, { error: "This conversation is not using the cloud computer" });
    }
    // JSON only makes every computer mutation a non-simple request: a hostile page cannot submit it with a form.
    if (!isJsonRequest(req)) return json(res, 415, { error: "content-type must be application/json" });
    if (verb === "join" && bot.cloudBackend === "vps") {
      for (let pending; (pending = deps.vpsJoinRequests.get(botId));) await pending;
    }
    const remoteProvider: RemoteComputerProvider = bot.cloudBackend === "vps" ? "vps" : "box";
    if (deps.computerProviderConfigTransitions.has(remoteProvider)) {
      return json(res, 409, { error: deps.providerTransitionMessage(remoteProvider) });
    }
    if (deps.boatLifecycleBusyBots.has(botId)) {
      return json(res, 409, { error: "this bot's cloud computer is being changed — wait for it to finish" });
    }
    const teamComputer = deps.inheritedTeamComputer(bot);
    if (teamComputer) {
      const key = teamComputerOwner(teamComputer.id);
      if (deps.boatLifecycleBusyBots.has(key)) return json(res, 409, { error: "This team computer is being changed; wait for it to finish" });
      if (verb === "provision" || verb === "remove") return json(res, 409, { error: "Manage this shared computer from the Team map" });
      if (verb === "exec") return json(res, 409, { error: "Use the bot's scoped computer tools for this shared desktop" });
      if (verb === "join" && !deps.computerControl.snapshot(key).held) return json(res, 409, { error: "Take control before opening this shared desktop" });
      if (verb === "screenshot") {
        res.setHeader("cache-control", "private, no-store");
        try { return json(res, 200, await deps.capturePreview(key, () => boat.screenshotBoat(cfg, key))); }
        finally { deps.cloudComputerPower.used(key); }
      }
      const release = verb === "sleep" ? deps.claimTeamComputerLifecycle(teamComputer) : deps.claimBotComputerLifecycle(key, true);
      try {
        if (verb === "join") return json(res, 200, await boat.joinReadyBoat(cfg, key));
        return json(res, 200, await boat.sleepBoat(cfg, key));
      } finally { release(); if (verb !== "sleep") deps.cloudComputerPower.used(key); }
    }
    if (bot.cloudBackend === "vps") {
      if (verb === "screenshot") {
        res.setHeader("cache-control", "private, no-store");
        return json(res, 200, await deps.capturePreview(botId, () => vps.vpsComputerScreenshot(vpsConfigForBot(cfg, bot), botId)));
      }
      const releaseComputerLifecycle = deps.claimBotComputerLifecycle(botId, verb === "join");
      // Settles only after the lane is released, so a waiter can claim it.
      let joinSettled: (() => void) | undefined;
      if (verb === "join") deps.vpsJoinRequests.set(botId, new Promise((resolve) => { joinSettled = resolve; }));
      try {
        if (verb === "exec") {
          return json(res, 409, { error: "the VPS console is available to the bot through its scoped computer tools" });
        }
        if (verb === "provision" && bot.computer !== "cloud" && !bot.autoStartVps) {
          return json(res, 409, { error: "Auto may start this VPS only after Start VPS automatically is enabled" });
        }
        if ((verb === "sleep" || verb === "remove") && (bot.busy || deps.activeVpsThreads.has(botId))) {
          return json(res, 409, { error: "the VPS computer is being used by this bot — interrupt the turn first" });
        }
        if (verb === "join") {
          const remote = auth.kind !== "loopback";
          const result = await vps.vpsComputerJoin(vpsConfigForBot(cfg, bot), botId, undefined, remote);
          return json(res, 200, { ...result, joinUrl: remote
            ? desktopViewerUrl(`vps/${botId}`, bot.threadId) : result.joinUrl });
        }
        const action = verb === "provision" ? "provision" : verb === "remove" ? "remove" : "stop";
        return json(res, 200, await vps.vpsComputerAction(action, vpsConfigForBot(cfg, bot), botId));
      } finally {
        releaseComputerLifecycle();
        if (joinSettled) {
          deps.vpsJoinRequests.delete(botId);
          joinSettled();
        }
      }
    }
    const activeBoatTurn = deps.botHasActiveTurn(botId);
    if (["provision", "sleep"].includes(verb) && activeBoatTurn) {
      return json(res, 409, {
        error: CLOUD_COMPUTER_BUSY_ERROR,
      });
    }
    let boatCommand: string | undefined;
    if (verb === "exec") {
      const body = await readBody(req);
      boatCommand = String(body?.command ?? "");
      if (boatCommand.length > boat.MAX_REMOTE_COMMAND_LENGTH) {
        return json(res, 400, {
          error: `command is too long (maximum ${boat.MAX_REMOTE_COMMAND_LENGTH} characters)`,
        });
      }
    }
    if (bot.computer !== "cloud" && !threadPreview) {
      return json(res, 409, {
        error: "Choose Cloud computer before changing or opening this cloud computer. Auto only checks existing computer state.",
      });
    }
    if (verb === "remove") {
      return json(res, 409, { error: "a cloud computer has no container to remove — put it to sleep instead" });
    }
    if (verb === "screenshot") {
      res.setHeader("cache-control", "private, no-store");
      try { return json(res, 200, await deps.capturePreview(botId, () => boat.screenshotBoat(cfg, botId))); }
      finally { deps.cloudComputerPower.used(botId); }
    }
    const releaseComputerLifecycle = deps.claimBotComputerLifecycle(botId, verb === "join");
    try {
      switch (verb) {
        case "provision":
          return json(res, 200, await boat.provisionBoat(cfg, botId, bot.name));
        case "join":
          return json(res, 200, await (activeBoatTurn || (threadPreview && bot.computer !== "cloud") ? boat.joinReadyBoat(cfg, botId) : boat.joinBoat(cfg, botId)));
        case "sleep":
          return json(res, 200, await boat.sleepBoat(cfg, botId));
        case "exec":
          return json(res, 200, await boat.execOnBoat(cfg, botId, boatCommand ?? ""));
      }
    } finally {
      releaseComputerLifecycle();
      if (verb !== "sleep") deps.cloudComputerPower.used(botId);
    }
  };
}
