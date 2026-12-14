export function persistedPin<T extends { pinned?: boolean }>(task: T): T {
  if (task.pinned === true) return task;
  if (!("pinned" in task)) return task;
  const { pinned: _pinned, ...rest } = task;
  return rest as T;
}

export function taskCountsAsBotUnread(task: { unread?: boolean; routineRunId?: string }): boolean {
  return Boolean(task.unread) && !task.routineRunId;
}

/** Makes `target` equal to `next` in place, dropping keys that `next` leaves out or unset. */
export function replaceRecordInPlace<T extends object>(target: T, next: T): void {
  const source = next as Record<string, unknown>;
  const live = target as Record<string, unknown>;
  for (const key of Object.keys(live)) {
    if (source[key] === undefined) delete live[key];
  }
  Object.assign(target, next);
}

type MirroredTaskFields = { threadId: string; resumeCursors?: unknown; rewound?: boolean; pinnedMessageId?: string };

export function activeTaskMirror<T extends MirroredTaskFields>(task: T): Pick<T, keyof MirroredTaskFields> {
  return {
    threadId: task.threadId,
    resumeCursors: structuredClone(task.resumeCursors),
    rewound: task.rewound,
    pinnedMessageId: task.pinnedMessageId,
  } as Pick<T, keyof MirroredTaskFields>;
}
