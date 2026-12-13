import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import type { WireGroup } from "../../shared/wire.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { GroupRecord } from "../store.ts";
import { createPersonRooms, createRoomReads, roomUnreadFor } from "./room-reads.ts";

const path = [{ id: "m1", role: "user" }, { id: "m2", role: "bot" }, { id: "m3", role: "user" }];

it("is unread for a person only while a bot's line follows where they read up to", () => {
  expect(roomUnreadFor(path, "m2", true)).toBe(false);
  expect(roomUnreadFor(path, "m1", false)).toBe(true);
  expect(roomUnreadFor(path, undefined, true), "never opened: the room's own mark").toBe(true);
});

it("counts only a bot's replies, not its tool or status lines", () => {
  const working = [{ id: "m1", role: "user", kind: "text" }, { id: "m2", role: "bot", kind: "activity" }, { id: "m3", role: "bot", kind: "screen" }];
  expect(roomUnreadFor(working, "m1", true)).toBe(false);
  expect(roomUnreadFor([...working, { id: "m4", role: "bot", kind: "text" }], "m1", false)).toBe(true);
});

it("reads a line no longer on the path as read up to the last message at or before it", () => {
  const timed = [{ id: "m1", role: "user", at: 1 }, { id: "m2", role: "bot", at: 2 }, { id: "m4", role: "bot", at: 4 }];
  expect(roomUnreadFor(timed, "edited", true, () => 3), "only the reply after it is unread").toBe(true);
  expect(roomUnreadFor(timed, "edited", true, () => 5)).toBe(false);
  expect(roomUnreadFor(timed, "gone", true, () => undefined), "a line gone from the room reads as read").toBe(false);
});

it("keeps each person's line apart and across a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "room-reads-"));
  const reads = createRoomReads(dir);
  reads.read("room", "p_ada", "m2");
  expect(reads.readUpTo("room", "p_ada")).toBe("m2");
  expect(reads.readUpTo("room", "p_ben")).toBeUndefined();
  expect(createRoomReads(dir).readUpTo("room", "p_ada")).toBe("m2");
  reads.forgetRoom("room");
  expect(createRoomReads(dir).readUpTo("room", "p_ada")).toBeUndefined();
});

it("forgets a person's lines in every room, and one person's line in one room", () => {
  const dir = mkdtempSync(join(tmpdir(), "room-reads-"));
  const reads = createRoomReads(dir);
  reads.read("a", "p_ada", "m1");
  reads.read("b", "p_ada", "m2");
  reads.read("b", "p_ben", "m3");
  reads.forget("b", "p_ben");
  expect(reads.readUpTo("b", "p_ben")).toBeUndefined();
  reads.forgetPerson("p_ada");
  const reloaded = createRoomReads(dir);
  expect([reloaded.readUpTo("a", "p_ada"), reloaded.readUpTo("b", "p_ada")]).toEqual([undefined, undefined]);
});

it("keeps per-thread unread states independent and handles Mark as unread and empty-room reads", () => {
  const dir = mkdtempSync(join(tmpdir(), "room-reads-threads-"));
  const reads = createRoomReads(dir);
  const threads: Record<string, Array<{ id: string; role: string; kind?: string; at?: number }>> = {
    t1: [{ id: "m1", role: "bot", kind: "text", at: 1 }],
    t2: [{ id: "m2", role: "bot", kind: "text", at: 2 }],
    tEmpty: [],
  };
  const room = { id: "room", threadId: "t1", unread: true } as unknown as GroupRecord;
  const authAda = { kind: "session", session: { email: "ada@example.test" } } as unknown as RequestAuth;
  const rooms = createPersonRooms({
    reads,
    store: () => ({
      activePath: (tid) => threads[tid] ?? [],
      messagesFor: (tid) => threads[tid] ?? [],
    }),
    newestMessageId: (tid) => threads[tid]?.at(-1)?.id,
    publicGroupState: (r) => ({ id: r.id, threadId: r.threadId, unread: r.unread }) as unknown as WireGroup,
    broadcast: () => {},
  });

  const afterReadT1 = rooms.personMarkRoom!(authAda, room, false)!;
  expect(afterReadT1.unread).toBe(false);

  room.threadId = "t2";
  room.unread = true;
  expect(rooms.groupForAuth(authAda, rooms.groupForPerson({ id: "room", threadId: "t2", unread: true } as unknown as WireGroup, null)).unread).toBe(true);

  room.unread = false;
  const markedUnread = rooms.personMarkRoom!(authAda, room, true)!;
  expect(markedUnread.unread).toBe(true);
  expect(rooms.groupForAuth(authAda, { id: "room", threadId: "t2", unread: false } as unknown as WireGroup).unread).toBe(true);

  room.threadId = "tEmpty";
  room.unread = true;
  const markedEmptyRead = rooms.personMarkRoom!(authAda, room, false)!;
  expect(markedEmptyRead.unread).toBe(false);
  threads.tEmpty.push({ id: "m3", role: "bot", kind: "text", at: 3 });
  expect(rooms.groupForAuth(authAda, { id: "room", threadId: "tEmpty", unread: false } as unknown as WireGroup).unread).toBe(true);
});
