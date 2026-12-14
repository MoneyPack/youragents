import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import { isApprovalMode } from "../shared/approval-mode.ts";
import { AVATAR_FOCUS_CENTER, AVATAR_ZOOM_MIN, botAvatarProfile, clampAvatarFocus, clampAvatarZoom } from "../shared/bot-avatar.ts";
import { chiefScope } from "../shared/bot-owner.ts";
import { grantScopedApps } from "../shared/connector-scopes.ts";
import { sameModelSelection } from "../shared/thread-model.ts";
import { soulFile, soulHash, writeSoulMirror } from "./bot-folder.ts";
import { peerAllowKey, type PeerAction } from "./peer-approval-key.ts";
import type { BotRecord, GroupRecord, GroupTaskRecord, TaskRecord } from "./store.ts";
import {
  isProjectEmoji,
  normalizeGroupDefaultResponder,
  pruneRoomHolds,
  taskCountsAsBotUnread,
  UNTITLED_TASK,
} from "./store-helpers.ts";

export function migrateLoadedBots(
  bots: BotRecord[],
  options: {
    browserProfileAliases: ReadonlyMap<string, string>;
    clearModelCopies: boolean;
    firstUserLine: (threadId: string) => string | null;
    mirrorActiveTask: (bot: BotRecord, task: TaskRecord) => void;
  },
): boolean {
  let botsMigrated = false;
  const chiefSectionsSeen = new Set<string>();

  for (const b of bots) {
    if (b.busy || (b.activity !== undefined && b.activity !== "idle")) botsMigrated = true;
    b.busy = false;
    b.activity = "idle";
    if (grantScopedApps(b)) botsMigrated = true;
    if (typeof b.soul !== "string") {
      b.soul = "";
      botsMigrated = true;
    }
    if (b.soulHash !== soulHash(b.soul)) {
      b.soulHash = soulHash(b.soul);
      botsMigrated = true;
    }
    if (!existsSync(soulFile(b.id))) {
      try { writeSoulMirror(b.id, b.soul); } catch (e) {
        console.warn(`[bot-folder] could not create SOUL.md for ${b.id}: ${(e as Error).message}`);
      }
    }
    if (b.browserProfile) {
      const browserProfile = options.browserProfileAliases.get(b.browserProfile);
      if (browserProfile && browserProfile !== b.browserProfile) {
        b.browserProfile = browserProfile;
        botsMigrated = true;
      }
    }
    if (b.cloudBackend !== undefined && b.cloudBackend !== "box" && b.cloudBackend !== "vps") {
      delete b.cloudBackend;
      botsMigrated = true;
    }
    if (b.autoStartVps !== undefined && b.autoStartVps !== true && b.autoStartVps !== false) {
      delete b.autoStartVps;
      botsMigrated = true;
    }
    if (b.managedSections !== undefined && (!b.chiefOfStaff || !Array.isArray(b.managedSections) ||
        b.managedSections.length > 100 || b.managedSections.some((section) => typeof section !== "string" || section.length > 60))) {
      delete b.managedSections;
      botsMigrated = true;
    }
    if (b.approvalMode !== undefined && !isApprovalMode(b.approvalMode)) {
      delete b.approvalMode;
      botsMigrated = true;
    }
    // Revoke an unactivated elevation before schedulers, listeners or HTTP can start any new work.
    if (b.approvalGrant !== undefined) {
      const threadOnly = b.approvalGrant.threadOnly === true;
      if (threadOnly) {
        const target = b.tasks?.find((task) => task.threadId === b.approvalGrant?.threadId);
        if (target) { target.approvalMode = "ask"; target.autoApprove = false; }
      } else {
        b.approvalMode = "ask";
        b.autoApprove = false;
        for (const task of b.tasks ?? []) {
          if (task.approvalMode === "full" || task.approvalMode === "custom") {
            task.approvalMode = "ask";
            task.autoApprove = false;
          }
        }
      }
      delete b.approvalGrant;
      botsMigrated = true;
    }
    const avatar = botAvatarProfile(b);
    if (b.avatarUrl !== undefined && avatar.avatarUrl !== b.avatarUrl) {
      delete b.avatarUrl;
      botsMigrated = true;
    }
    if (b.avatarCrop !== undefined && avatar.avatarCrop !== b.avatarCrop) {
      delete b.avatarCrop;
      botsMigrated = true;
    }
    if (b.avatarZoom !== undefined) {
      const zoom = clampAvatarZoom(b.avatarZoom);
      if (zoom === AVATAR_ZOOM_MIN) {
        delete b.avatarZoom;
        botsMigrated = true;
      } else if (b.avatarZoom !== zoom) {
        b.avatarZoom = zoom;
        botsMigrated = true;
      }
    }
    for (const key of ["avatarFocusX", "avatarFocusY"] as const) {
      if (b[key] === undefined) continue;
      const focus = clampAvatarFocus(b[key]);
      if (focus === AVATAR_FOCUS_CENTER) {
        delete b[key];
        botsMigrated = true;
      } else if (b[key] !== focus) {
        b[key] = focus;
        botsMigrated = true;
      }
    }
  }

  for (const b of bots) {
    if (!b.chiefOfStaff) continue;
    const key = chiefScope(b);
    if (!chiefSectionsSeen.has(key)) {
      chiefSectionsSeen.add(key);
      if (b.hidden) {
        b.hidden = false;
        botsMigrated = true;
      }
      continue;
    }
    b.chiefOfStaff = false;
    delete b.managedSections;
    botsMigrated = true;
  }

  // A legacy ask_bot:@Name grant converts only when the name is unique; an ambiguous one stays inert.
  for (const b of bots) {
    if (!b.alwaysAllow?.length) continue;
    let changed = false;
    const migrated = b.alwaysAllow.map((key) => {
      const match = key.match(/^(ask_bot|delegate_bot):@(.+)$/);
      if (!match) return key;
      const candidates = bots.filter((candidate) => candidate.name === match[2]);
      if (candidates.length !== 1) return key;
      changed = true;
      return peerAllowKey(match[1] as PeerAction, candidates[0]!.id);
    });
    if (changed) {
      b.alwaysAllow = [...new Set(migrated)];
      botsMigrated = true;
    }
  }

  // Recover only app-issued provider-tool grants into bot defaults, never task/session grants such as shell commands.
  for (const b of bots) {
    const taskProviderGrants = (b.tasks ?? []).flatMap((task) =>
      (task.alwaysAllow ?? []).filter((key) => key.startsWith("provider-tool:")),
    );
    if (!taskProviderGrants.length) continue;
    const migrated = [...new Set([...(b.alwaysAllow ?? []), ...taskProviderGrants])].slice(0, 200);
    if (isDeepStrictEqual(migrated, b.alwaysAllow ?? [])) continue;
    b.alwaysAllow = migrated;
    botsMigrated = true;
  }

  for (const b of bots) {
    if (b.projects?.some((project) => "modelSelection" in project)) {
      b.projects = b.projects.map(({ id, name, emoji }) => ({ id, name, ...(isProjectEmoji(emoji) ? { emoji } : {}) }));
      botsMigrated = true;
    }
    if (!b.tasks?.length) {
      b.tasks = [{
        threadId: b.threadId,
        title: options.firstUserLine(b.threadId) ?? UNTITLED_TASK,
        createdAt: b.createdAt,
        updatedAt: b.createdAt,
        resumeCursors: b.resumeCursors ?? {},
      }];
      botsMigrated = true;
    }
    let active = b.tasks.find((task) => task.threadId === b.threadId);
    if (!active) {
      active = {
        threadId: b.threadId,
        title: options.firstUserLine(b.threadId) ?? UNTITLED_TASK,
        createdAt: b.createdAt,
        updatedAt: b.createdAt,
        resumeCursors: b.resumeCursors ?? {},
      };
      b.tasks.unshift(active);
      botsMigrated = true;
    }
    for (const task of b.tasks) {
      if (options.clearModelCopies && task.modelSelection !== undefined && sameModelSelection(task.modelSelection, b.modelSelection)) {
        delete task.modelSelection;
        botsMigrated = true;
      }
      if (!task.resumeCursors) {
        task.resumeCursors = task === active ? (b.resumeCursors ?? {}) : {};
        botsMigrated = true;
      }
      if (task.unread === undefined) {
        task.unread = task === active && b.unread;
        botsMigrated = true;
      }
      if (task.routineRunId && task.unread) {
        task.unread = false;
        botsMigrated = true;
      }
      if (task === active) {
        if (task.rewound === undefined && b.rewound !== undefined) {
          task.rewound = b.rewound;
          botsMigrated = true;
        }
        if (task.pinnedMessageId === undefined && b.pinnedMessageId !== undefined) {
          task.pinnedMessageId = b.pinnedMessageId;
          botsMigrated = true;
        }
      }
      if (task.approvalMode !== undefined && !isApprovalMode(task.approvalMode)) {
        delete task.approvalMode;
        botsMigrated = true;
      }
      if (task.busy !== undefined || task.activity !== undefined || task.turnStartedAt !== undefined) botsMigrated = true;
      task.busy = false;
      task.activity = "idle";
      task.turnStartedAt = undefined;
    }
    options.mirrorActiveTask(b, active);
    b.unread = b.tasks.some(taskCountsAsBotUnread);
  }

  return botsMigrated;
}

export function migrateLoadedGroups(
  groups: GroupRecord[],
  options: {
    botIds: ReadonlySet<string>;
    botsLoaded: boolean;
    firstUserLine: (threadId: string) => string | null;
  },
): boolean {
  let groupsMigrated = false;
  for (const g of groups) {
    g.busyBotId = null;
    delete g.turnStartedAt;
    if (options.botsLoaded && !g.dm && g.memberIds.some((id) => !options.botIds.has(id))) {
      g.memberIds = g.memberIds.filter((id) => options.botIds.has(id));
      groupsMigrated = true;
    }
    const normalized = normalizeGroupDefaultResponder(g.defaultResponder, g.memberIds, Boolean(g.dm));
    if (!isDeepStrictEqual(normalized, g.defaultResponder)) groupsMigrated = true;
    g.defaultResponder = normalized;
    if ((g.holds !== undefined || g.heldMessages !== undefined) && pruneRoomHolds(g)) groupsMigrated = true;
    if (g.dm) {
      if (g.tasks !== undefined) {
        delete g.tasks;
        groupsMigrated = true;
      }
      continue;
    }
    if (!g.tasks?.length) {
      const initialTask: GroupTaskRecord = {
        threadId: g.threadId,
        title: options.firstUserLine(g.threadId) ?? UNTITLED_TASK,
        createdAt: g.createdAt,
        updatedAt: g.createdAt,
      };
      if (g.pinnedCwd !== undefined) initialTask.pinnedCwd = g.pinnedCwd;
      if (g.pinnedMessageId) initialTask.pinnedMessageId = g.pinnedMessageId;
      g.tasks = [initialTask];
      groupsMigrated = true;
    }
    let active = g.tasks.find((task) => task.threadId === g.threadId);
    if (!active) {
      active = g.tasks[0]!;
      g.threadId = active.threadId;
      groupsMigrated = true;
    }
    g.pinnedCwd = active.pinnedCwd;
    g.pinnedMessageId = active.pinnedMessageId;
  }
  return groupsMigrated;
}
