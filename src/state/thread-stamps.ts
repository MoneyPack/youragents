import { movesThreadToTop } from "../../shared/wire";
import type { AppState, Message } from "./store";

export function mergeTaskStamps<T extends { threadId: string; updatedAt?: number; lastThreadOrderAt?: number }>(previous: T[] | undefined, incoming: T[] | undefined): T[] | undefined {
  if (!incoming) return previous;
  const prior = new Map((previous ?? []).map((task) => [task.threadId, task]));
  return incoming.map((task) => {
    const local = prior.get(task.threadId);
    if (!local) return task;
    const updatedAt = local.updatedAt === undefined ? task.updatedAt : Math.max(local.updatedAt, task.updatedAt ?? 0);
    const lastThreadOrderAt = local.lastThreadOrderAt === undefined ? task.lastThreadOrderAt : Math.max(local.lastThreadOrderAt, task.lastThreadOrderAt ?? 0);
    return updatedAt === task.updatedAt && lastThreadOrderAt === task.lastThreadOrderAt
      ? task : { ...task, updatedAt, lastThreadOrderAt };
  });
}

export function bumpThreadUpdatedAt(state: AppState, threadId: string, at: number, forOrder = false, orderAt = at): AppState {
  if (!Number.isFinite(at)) return state;
  const advance = <T extends { threadId: string; updatedAt?: number; lastThreadOrderAt?: number }>(tasks: T[] | undefined) => {
    if (!tasks) return tasks;
    let changed = false;
    const next = tasks.map((task) => {
      if (task.threadId !== threadId) return task;
      const nextUpdatedAt = Math.max(task.updatedAt ?? 0, at);
      const nextOrderAt = forOrder ? Math.max(task.lastThreadOrderAt ?? 0, orderAt) : task.lastThreadOrderAt;
      if (nextUpdatedAt === task.updatedAt && nextOrderAt === task.lastThreadOrderAt) return task;
      changed = true;
      return { ...task, updatedAt: nextUpdatedAt, ...(forOrder ? { lastThreadOrderAt: nextOrderAt } : {}) };
    });
    return changed ? next : tasks;
  };
  let botsChanged = false;
  const bots = state.bots.map((bot) => {
    const tasks = advance(bot.tasks);
    if (tasks === bot.tasks) return bot;
    botsChanged = true;
    return { ...bot, tasks };
  });
  let groupsChanged = false;
  const groups = state.groups.map((group) => {
    const tasks = advance(group.tasks);
    if (tasks === group.tasks) return group;
    groupsChanged = true;
    return { ...group, tasks };
  });
  if (!botsChanged && !groupsChanged) return state;
  return { ...state, bots: botsChanged ? bots : state.bots, groups: groupsChanged ? groups : state.groups };
}

export function rewindThreadUpdatedAt(state: AppState, threadId: string, messages: Pick<Message, "at" | "role" | "kind" | "peerAsk" | "turnId" | "turnTerminal" | "turnCompletedAt">[], createdAt: number, orderFloor = createdAt): AppState {
  const at = messages.reduce((max, message) => Math.max(max, message.at || 0), createdAt);
  const orderAt = messages.reduce((max, message) => movesThreadToTop(message) ? Math.max(max, message.turnCompletedAt ?? message.at ?? 0) : max, orderFloor);
  const apply = <T extends { threadId: string; updatedAt?: number; lastThreadOrderAt?: number }>(tasks: T[] | undefined) =>
    tasks?.map((task) => task.threadId === threadId ? { ...task, updatedAt: at, lastThreadOrderAt: orderAt } : task);
  return {
    ...state,
    bots: state.bots.map((bot) => bot.tasks?.some((task) => task.threadId === threadId) ? { ...bot, tasks: apply(bot.tasks) } : bot),
    groups: state.groups.map((group) => group.tasks?.some((task) => task.threadId === threadId) ? { ...group, tasks: apply(group.tasks) } : group),
  };
}
