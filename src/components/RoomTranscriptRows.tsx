import { createContext, memo, useContext, useEffect, useMemo, useState, type Dispatch } from "react";
import { formattedReplyWidth, isFormattedReply, splitReplyBlocks } from "@/lib/formatted-reply";
import { intlLocale, t } from "@/lib/i18n";
import { useReactor } from "@/lib/cloud-guest";
import { otherSpeaker } from "@/lib/own-profile";
import {
  useStore,
  formatTime,
  openRoomThread,
  type Action,
  type Bot,
  type ConfigStatus,
  type Group,
  type InstanceInfo,
  type Message,
} from "@/state/store";
import { BotAvatar } from "./Avatar";
import { ThreadChip } from "./ThreadChip";
import { ToolActivity } from "./ToolActivity";
import { ThreadRefText } from "./ThreadRefs";
import { BugReportNote } from "@/components/BugReportNote";
import { ChatMarkdown } from "./ChatMarkdown";
import { FailedTurnRow, MessageBoundary } from "./ChatView";
import { SIMPLE_BOT_BUBBLE, SIMPLE_BUBBLE_MAX, SIMPLE_BUBBLE_TEXT, SIMPLE_USER_BUBBLE } from "./chat-bubble";
import { ReplyBlocks } from "./ReplyBlocks";
import { useAdvancedMode } from "@/lib/interface-mode";
import { CopyButton, MESSAGE_ROW, MessageActions, messageActionClass, ReplyAction } from "./MessageActions";
import { ReactAction, ReactionChips } from "./Reactions";
import { roomPin, useBotMessageMenu, userMessageMenu } from "./message-menu";
import { RawMarkdownView, RawToggleAction } from "./RawMarkdownToggle";
import { SpeakButton } from "./SpeakButton";
import { useIsSpeaking } from "@/lib/tts/useSpeech";
import { localSystemVoiceActive } from "@/lib/local-voice";
import { botEngine, failedTurnCause } from "@/lib/failed-turn";
import { SentCitations } from "./CitationUI";
import { isPureLeakedSystemHarnessMessage, stripLeakedSystemHarnessMessages } from "../../shared/system-message-guard.ts";
import { ReplyQuote } from "./ReplyQuote";
import { AttachmentGallery, MessageAttachmentGallery, replyAttachmentGroup } from "./AttachmentGallery";
import { VoiceNoteBubble, type VoiceNoteAttachment } from "./VoiceNoteBubble";
import { cn } from "@/lib/cn";
import { splitTranscriptAttachments } from "@/lib/composer-attachments";
import { splitTranscriptCitations, type CitationAttachment } from "@/lib/citations";
import { highlightCitationSource } from "@/lib/citations-dom";
import { RoutedByLine } from "./RoomQueueList";
import { HandoffChip } from "./HandoffReply";
import { TeammateChip } from "./TeammateChip";
import { useTeammates } from "@/state/team-people";

export { isPureLeakedSystemHarnessMessage };

export interface RoomRows {
  bots: readonly Bot[];
  groups: readonly Group[];
  instances: readonly InstanceInfo[];
  tts: ConfigStatus["tts"];
  localVoice: boolean;
  profileName?: string;
  team: boolean;
  dispatch: Dispatch<Action>;
  replyById: ReadonlyMap<string, Message>;
}

export const RoomRowsContext = createContext<RoomRows | null>(null);

interface RoomToolChipProps {
  message: Message;
  roomId?: string;
  threadId?: string;
  live?: boolean;
}

function RoomToolChipInner({ message, roomId, threadId, live = false, rows }: RoomToolChipProps & { rows: Pick<RoomRows, "bots" | "groups" | "instances" | "dispatch"> }) {
  const tool = message.tool;
  if (!tool) return null;
  if (message.threadRef) return <ThreadChip message={message} />;
  if (message.relay) return <TeammateChip message={message} />;
  if (failedTurnCause(tool.name) !== null) {
    return <FailedTurnRow tool={tool} engine={botEngine(rows.bots.find((b) => b.id === message.from?.botId), rows.instances)} botId={message.from?.botId} />;
  }
  const comm = message.comm;
  if (comm && comm.groupId !== roomId) {
    return <HandoffChip message={message} bots={rows.bots} title={t("room.openBot", { name: comm.withName })} onClick={() => openRoomThread(rows.dispatch, comm, rows.groups)} />;
  }
  if (!comm) return <ToolActivity tool={tool} live={live} source={threadId ? { threadId, messageId: message.id } : undefined} />;
  return (
    <div className="flex justify-start">
      <div
        className={cn(
          "ui-pill",
          tool.ok === false && "text-danger",
        )}
      >
        {comm && <BotAvatar bot={rows.bots.find((b) => b.id === comm.withBotId) ?? { name: comm.withName, color: comm.withColor }} state="happy" size={16} animated={false} />}
        <span className={cn("max-w-[480px] truncate", !comm && "font-mono")}>{tool.name}</span>
      </div>
    </div>
  );
}

function StandaloneRoomToolChip(props: RoomToolChipProps) {
  const { state, dispatch } = useStore();
  return <RoomToolChipInner {...props} rows={{ bots: state.bots, groups: state.groups, instances: state.instances, dispatch }} />;
}

export const RoomToolChip = memo(function RoomToolChip(props: RoomToolChipProps) {
  const rows = useContext(RoomRowsContext);
  return rows ? <RoomToolChipInner {...props} rows={rows} /> : <StandaloneRoomToolChip {...props} />;
});

const USER_COLLAPSE_CHARS = 600;
const USER_COLLAPSE_LINES = 8;

export const RoomTextMessage = memo(function RoomTextMessage({
  group,
  message: m,
  members,
  emerging,
  eager,
  focusedSearch = false,
  focusNonce,
  onReply,
  canReact,
}: {
  group: Group;
  message: Message;
  members: Bot[];
  emerging: boolean;
  eager: boolean;
  focusedSearch?: boolean;
  focusNonce?: number;
  onReply: (message: Message) => void;
  canReact: boolean;
}) {
  const rows = useContext(RoomRowsContext);
  if (!rows) throw new Error("RoomTextMessage must render inside RoomRowsContext");
  const { dispatch, tts, localVoice, profileName, team, replyById } = rows;
  const user = m.role === "user";
  const reactor = useReactor();
  const speaker = otherSpeaker(m, team && reactor !== "user" ? reactor : null);
  const rawText = user ? (m.text ?? "") : stripLeakedSystemHarnessMessages(m.text ?? "");
  const cited = user && m.text ? splitTranscriptCitations(m.text) : null;
  const attachments = user && m.text ? splitTranscriptAttachments(cited?.display ?? m.text) : null;
  const display = attachments?.display ?? rawText;
  const [expanded, setExpanded] = useState(false);
  const [viewRaw, setViewRaw] = useState(false);
  const speaking = useIsSpeaking(m.id);
  const collapsible = user && !expanded && (display.length > USER_COLLAPSE_CHARS || display.split("\n").length > USER_COLLAPSE_LINES);
  useEffect(() => { if (focusedSearch && collapsible) setExpanded(true); }, [focusedSearch, collapsible, focusNonce]);
  const simple = !useAdvancedMode();
  const speakerBot = members.find((member) => member.id === m.from?.botId);
  const botText = rawText;
  const teammates = useTeammates();
  const peers = useMemo(() => [...members, ...teammates.peers], [members, teammates]);
  const mentionPerson = useMemo(() => ({ profileName }), [profileName]);
  const pin = roomPin(group, m, dispatch);
  const botMenu = useBotMessageMenu({
    text: botText,
    botId: speakerBot?.id,
    messageId: m.id,
    voiceId: speakerBot?.voice,
    tts,
    localVoice,
    canSpeak: true,
    viewRaw,
    onToggleRaw: () => setViewRaw((raw) => !raw),
    pin,
  });
  const replyGroup = useMemo(() => !user && botText.trim() ? replyAttachmentGroup(botText, m.attachments) : null, [user, botText, m.attachments]);
  const blocks = useMemo(() => simple && !user && !viewRaw && botText.trim() ? splitReplyBlocks(botText) : null, [simple, user, viewRaw, botText]);
  const tabled = Boolean(blocks?.some((block) => block.kind === "table"));
  const botActions = !user && (
    <MessageActions side="bot" forceOpen={viewRaw || speaking} menu={botMenu}>
      <ReplyAction onReply={() => onReply(m)} />
      {canReact && m.from && <ReactAction threadId={group.threadId} message={m} />}
      {botText && <CopyButton text={botText} className={messageActionClass} />}
      {botText && viewRaw && <RawToggleAction active onToggle={() => setViewRaw(false)} className={messageActionClass} />}
      {botText && speaking && <SpeakButton text={botText} botId={speakerBot?.id} messageId={m.id} voiceId={speakerBot?.voice} tts={tts} localVoice={localVoice} className={cn(messageActionClass, "text-accent")} />}
    </MessageActions>
  );
  const replyTarget = m.replyToId ? replyById.get(m.replyToId) : undefined;
  return (
    <div {...{ [MESSAGE_ROW]: "" }} className={cn("group flex w-full flex-col", user ? "items-end" : "items-start")}>
      {speaker && <div className="mb-0.5 px-1 text-[12px] font-medium text-ink-secondary">{speaker}</div>}
      <div className={cn("flex w-full items-end gap-1.5", user ? "justify-end" : "justify-start")}>
        {user && (
          <MessageActions side="user" menu={userMessageMenu({ messageId: m.id, pin })}>
            <ReplyAction onReply={() => onReply(m)} />
            {Boolean(display.trim()) && <CopyButton text={display} className={messageActionClass} />}
          </MessageActions>
        )}
        <div
          data-chat-bubble={simple ? "simple" : ""}
          className={cn(
            tabled ? "w-full" : "w-fit",
            simple ? cn(!tabled && SIMPLE_BUBBLE_MAX, SIMPLE_BUBBLE_TEXT) : "max-w-[min(var(--chat-bubble-max),var(--chat-bubble-pct))] rounded-2xl text-[15px] leading-relaxed",
            !user && emerging && "turn-answer",
            tabled || (!user && !m.text?.trim() && !m.replyToId && m.attachments?.length)
              ? "text-ink"
              : !simple && !user && isFormattedReply(m.text ?? "")
                ? cn(formattedReplyWidth(m.text ?? ""), "px-1 text-ink")
                : user
                  ? cn("chat-text whitespace-pre-wrap [overflow-wrap:anywhere] text-ink", simple ? SIMPLE_USER_BUBBLE : "bg-bubble-user px-4 py-2.5")
                  : simple ? SIMPLE_BOT_BUBBLE : "bg-card px-4 py-2.5 text-ink",
          )}
          title={new Date(m.at).toLocaleString(intlLocale())}
        >
          {replyTarget && (
            <div className="mb-2">
              <ReplyQuote
                message={replyTarget}
                fallbackName={t("room.fallbackBot")}
                compact
                onJump={() =>
                  dispatch({ type: "focusMessage", threadId: group.threadId, messageId: replyTarget.id })
                }
              />
            </div>
          )}
          {user ? (
            <>
              {attachments && <AttachmentGallery images={attachments.images} files={attachments.files} message={{ threadId: group.threadId, messageId: m.id }} eager={eager} className={!attachments.display ? "mb-0" : undefined} />}
              <div
                className={cn(collapsible && "max-h-40 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]")}
                data-citation-source={m.id}
                data-citation-owner-type="group"
                data-citation-owner={group.id}
                data-citation-thread={group.threadId}
              >
                <ThreadRefText text={display} peers={peers} everyone={!group.dm} />
              </div>{m.bugReport && <BugReportNote report={m.bugReport} />}
              {cited && <SentCitations
                citations={cited.citations}
                onNavigate={async (citation: CitationAttachment) => {
                  if (citation.source.ownerType !== "group" || !replyById.has(citation.source.messageId)) return false;
                  dispatch({ type: "focusMessage", threadId: group.threadId, messageId: citation.source.messageId });
                  return highlightCitationSource(citation);
                }}
              />}
              {m.via === "api" && (
                <div className="mt-1 text-[11px] text-ink-secondary">{t("room.viaApi")}</div>
              )}
              {collapsible && (
                <button type="button" onClick={() => setExpanded(true)} className="mt-1 text-[13px] text-ink-secondary hover:text-ink">
                  {t("chat.showFull")}
                </button>
              )}
              {expanded && (
                <button type="button" onClick={() => setExpanded(false)} className="mt-1 text-[13px] text-ink-secondary hover:text-ink">
                  {t("chat.showLess")}
                </button>
              )}
            </>
          ) : (
            <MessageBoundary key={viewRaw ? "raw" : "rendered"} fallbackText={botText || t("chat.generatedImage")}>
              {(m.attachments ?? []).some((attachment) => attachment.kind === "audio") && (
                <div className={cn("flex flex-col", (m.text || (m.attachments ?? []).some((attachment) => attachment.kind === "image")) && "mb-2")}>
                  {m.attachments!.filter((attachment): attachment is VoiceNoteAttachment => attachment.kind === "audio").map((note) => (
                    <VoiceNoteBubble key={note.path} attachment={note} />
                  ))}
                </div>
              )}
              {!botText.trim() && <MessageAttachmentGallery text={botText} attachments={m.attachments} message={{ threadId: group.threadId, messageId: m.id }} className={m.text ? undefined : "mb-0"} eager={eager} />}
              {viewRaw && botText ? (
                <div data-citation-source={m.id} data-citation-owner-type="group" data-citation-owner={group.id} data-citation-thread={group.threadId}><RawMarkdownView text={botText} /></div>
              ) : tabled && blocks ? (
                <ReplyBlocks blocks={blocks} tray={botActions} citation={{ messageId: m.id, ownerType: "group", ownerId: group.id, threadId: group.threadId }}
                  render={(block) => <ChatMarkdown text={block} mentionPeers={peers} everyone={!group.dm} mentionPerson={mentionPerson} message={{ threadId: group.threadId, messageId: m.id }} delivered={replyGroup?.delivered} originals={replyGroup?.originals} />} />
              ) : botText ? (
                <div data-citation-source={m.id} data-citation-owner-type="group" data-citation-owner={group.id} data-citation-thread={group.threadId}><ChatMarkdown text={botText} mentionPeers={peers} everyone={!group.dm} mentionPerson={mentionPerson} message={{ threadId: group.threadId, messageId: m.id }} delivered={replyGroup?.delivered} originals={replyGroup?.originals} /></div>
              ) : null}
              {replyGroup && <AttachmentGallery images={replyGroup.images} files={replyGroup.files} originals={replyGroup.originals} message={{ threadId: group.threadId, messageId: m.id }} eager={eager} beneath />}
            </MessageBoundary>
          )}
        </div>
        {!tabled && botActions}
        <span className="self-end pb-1 text-[11px] tabular-nums text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {formatTime(m.at)}
        </span>
      </div>
      <ReactionChips threadId={group.threadId} message={m} bots={members} align={user ? "end" : "start"} canReact={canReact} />
      {!user && m.routedBy && <RoutedByLine routedBy={m.routedBy} />}
    </div>
  );
});

export function localRoomVoiceActive(): boolean {
  return localSystemVoiceActive();
}
