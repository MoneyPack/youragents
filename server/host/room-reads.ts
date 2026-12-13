// A Team Cloud's group chats are read per person: each person's own "read up to" line in each room
// (`room-reads.json`), so one person opening a room clears its unread mark for nobody else.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { WireGroup } from "../../shared/wire.ts";
import { writeFileAtomic } from "../atomic.ts";
import { personKey } from "../person-key.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { GroupRecord } from "../store.ts";

const ROOM_READS_FILE = "room-reads.json";
const threadStateSchema = z.object({ status: z.enum(["read", "unread"]), messageId: z.string().optional() });
type ThreadReadState = z.infer<typeof threadStateSchema>;
const fileSchema = z.object({
  version: z.literal(1),
  reads: z.record(z.string(), z.record(z.string(), z.string())),
  threadReads: z.record(z.string(), z.record(z.string(), z.record(z.string(), threadStateSchema))).optional(),
});

type PathMessage = { id: string; role: string; kind?: string; at?: number };

const NOT_A_REPLY = new Set(["activity", "screen", "digest", "compaction"]);
const isReply = (message: PathMessage) => message.role === "bot" && !NOT_A_REPLY.has(message.kind ?? "text");

/** Unread for a person: a bot replied after where they read up to; with no line yet, the room's own mark. A line no
 * longer on the path (an edit or a retry moved it) reads up to the last message at or before it; `atOf` gives its time. */
export function roomUnreadFor(path: readonly PathMessage[], readUpTo: string | undefined, roomUnread: boolean, atOf?: (id: string) => number | undefined): boolean {
  if (readUpTo === undefined) return roomUnread;
  let from = path.findIndex((message) => message.id === readUpTo) + 1;
  if (from === 0) {
    const readAt = atOf?.(readUpTo);
    if (readAt === undefined) return false;
    from = path.findLastIndex((message) => (message.at ?? 0) <= readAt) + 1;
  }
  return path.slice(from).some(isReply);
}

export function createRoomReads(dataDir: string) {
  const file = join(dataDir, ROOM_READS_FILE);
  let reads: Record<string, Record<string, string>> = {};
  let threadReads: Record<string, Record<string, Record<string, ThreadReadState>>> = {};
  try {
    const parsed = fileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    if (parsed.success) {
      reads = parsed.data.reads;
      threadReads = parsed.data.threadReads ?? {};
    } else console.warn(`room reads: ${file} is not a room reads file; starting fresh`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`room reads: ${file} is unreadable; starting fresh`);
  }
  const save = () => {
    try {
      const payload = Object.keys(threadReads).length ? { version: 1, reads, threadReads } : { version: 1, reads };
      writeFileAtomic(file, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
    } catch (error) {
      console.warn(`room reads: could not save ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const threadState = (groupId: string, person: string, threadId?: string): ThreadReadState | undefined => {
    if (threadId) {
      const scoped = threadReads[groupId]?.[threadId]?.[person];
      if (scoped) return scoped;
      // Only migrate a legacy room-level cursor if no per-thread state exists yet for this person in this room.
      const roomThreads = threadReads[groupId];
      if (roomThreads && Object.values(roomThreads).some((byPerson) => byPerson[person] !== undefined)) return undefined;
    }
    const legacy = reads[groupId]?.[person];
    return legacy !== undefined ? { status: "read", messageId: legacy } : undefined;
  };
  const setThreadState = (groupId: string, threadId: string, person: string, next: ThreadReadState) => {
    const prev = threadReads[groupId]?.[threadId]?.[person];
    const hadLegacy = reads[groupId]?.[person] !== undefined;
    if (!hadLegacy && prev?.status === next.status && prev.messageId === next.messageId) return;
    if (hadLegacy) delete reads[groupId]![person];
    ((threadReads[groupId] ??= {})[threadId] ??= {})[person] = next;
    save();
  };
  return {
    readUpTo: (groupId: string, person: string, threadId?: string): string | undefined => {
      const entry = threadState(groupId, person, threadId);
      return entry?.status === "read" ? entry.messageId : undefined;
    },
    threadState,
    read(groupId: string, person: string, messageId: string, threadId?: string): void {
      if (threadId) {
        setThreadState(groupId, threadId, person, { status: "read", messageId });
        return;
      }
      if (reads[groupId]?.[person] === messageId) return;
      (reads[groupId] ??= {})[person] = messageId;
      save();
    },
    markReadEmpty(groupId: string, person: string, threadId: string): void {
      setThreadState(groupId, threadId, person, { status: "read" });
    },
    markUnread(groupId: string, person: string, threadId: string): void {
      setThreadState(groupId, threadId, person, { status: "unread" });
    },
    forget(groupId: string, person: string, threadId?: string): void {
      let changed = false;
      if (threadId) {
        if (threadReads[groupId]?.[threadId]?.[person] !== undefined) {
          delete threadReads[groupId]![threadId]![person];
          changed = true;
        }
      } else {
        if (reads[groupId]?.[person] !== undefined) {
          delete reads[groupId]![person];
          changed = true;
        }
        for (const byPerson of Object.values(threadReads[groupId] ?? {})) {
          if (byPerson[person] !== undefined) {
            delete byPerson[person];
            changed = true;
          }
        }
      }
      if (changed) save();
    },
    forgetRoom(groupId: string): void {
      if (!reads[groupId] && !threadReads[groupId]) return;
      delete reads[groupId];
      delete threadReads[groupId];
      save();
    },
    forgetPerson(person: string): void {
      let changed = false;
      for (const room of Object.values(reads)) {
        if (room[person] !== undefined) {
          delete room[person];
          changed = true;
        }
      }
      for (const roomThreads of Object.values(threadReads)) {
        for (const byPerson of Object.values(roomThreads)) {
          if (byPerson[person] !== undefined) {
            delete byPerson[person];
            changed = true;
          }
        }
      }
      if (changed) save();
    },
  };
}

export type RoomReads = ReturnType<typeof createRoomReads>;

/** One stream frame's `group` payload as a person's own room, built once per person for that frame; null: theirs is the
 * room as it is. */
export type OwnGroupFrames = Map<string, { payload: Record<string, unknown>; frame: string } | null>;

export interface PersonRoomsDeps {
  /** Each person's own read line in each room, on a Team Cloud; null anywhere else, where a room reads the same for all. */
  reads: RoomReads | null;
  store(): { activePath(threadId: string): readonly PathMessage[]; messagesFor(threadId: string): readonly PathMessage[] };
  /** The newest message on a conversation's path, the line a room is read up to. */
  newestMessageId(threadId: string): string | undefined;
  publicGroupState(room: GroupRecord): WireGroup;
  broadcast(payload: Record<string, unknown>, options: { person: string }): void;
}

/** Each person's view of a room (server/index.ts): its unread mark and read line as they read it, on a Team Cloud. */
export function createPersonRooms(deps: PersonRoomsDeps) {
  const { reads } = deps;
  /** A room's unread mark and read line as this person has read it, on a Team Cloud; the room as it is anywhere else. */
  function groupForPerson(group: WireGroup, person: string | null): WireGroup {
    if (!reads || !person) return group;
    const state = reads.threadState(group.id, person, group.threadId);
    const readUpTo = state?.status === "read" ? state.messageId : undefined;
    const path = deps.store().activePath(group.threadId);
    const unread = state?.status === "unread"
      ? true
      : state?.status === "read" && state.messageId === undefined
        ? path.some(isReply)
        : roomUnreadFor(path, readUpTo, group.unread, (id) => deps.store().messagesFor(group.threadId).find((message) => message.id === id)?.at);
    if (unread === group.unread && readUpTo === group.lastReadMessageId) return group;
    const { lastReadMessageId: _shared, ...rest } = group;
    return { ...rest, unread, ...(readUpTo ? { lastReadMessageId: readUpTo } : {}) };
  }
  return {
    reads,
    groupForPerson,
    groupForAuth: (auth: RequestAuth, group: WireGroup): WireGroup => groupForPerson(group, auth.kind === "session" ? personKey(auth.session) : null),
    /** A `group` frame as `person`'s own room (`frameOf` writes the stream's frame for a payload), kept in `ownGroups` for
     * the rest of that frame's streams; null when it is the room as it is. */
    ownGroupFrame(ownGroups: OwnGroupFrames, person: string, payload: Record<string, unknown>, frameOf: (payload: Record<string, unknown>) => string) {
      if (!reads || payload.kind !== "group") return null;
      if (!ownGroups.has(person)) {
        const group = payload.group as WireGroup;
        const own = groupForPerson(group, person);
        const ownPayload = { ...payload, group: own };
        ownGroups.set(person, own === group ? null : { payload: ownPayload, frame: frameOf(ownPayload) });
      }
      return ownGroups.get(person) ?? null;
    },
    /** Marks a room read or unread for the person signed in (server/routes/channels.ts `personMarkRoom`), told to their
     * streams alone; absent anywhere but a Team Cloud. */
    ...(reads ? { personMarkRoom: (auth: RequestAuth, room: GroupRecord, unread: boolean): WireGroup | null => {
      if (auth.kind !== "session") return null;
      const person = personKey(auth.session);
      const newest = deps.newestMessageId(room.threadId);
      if (unread) reads.markUnread(room.id, person, room.threadId);
      else if (newest) reads.read(room.id, person, newest, room.threadId);
      else reads.markReadEmpty(room.id, person, room.threadId);
      const group = deps.publicGroupState(room);
      deps.broadcast({ kind: "group", group }, { person });
      return groupForPerson(group, person);
    } } : {}),
  };
}
