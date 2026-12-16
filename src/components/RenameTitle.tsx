import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { Pencil } from "lucide-react";

import { nextRename } from "@/lib/rename";
import { imeComposing } from "@/lib/send-key";
import { cn } from "@/lib/cn";
import { BOT_PROFILE_LIMITS } from "../../shared/bot-profile";

export function RenameTitle({
  value,
  onCommit,
  onEditingChange,
  onActivate,
  showEditButton = false,
  interactiveLabel = true,
  editRequest = 0,
  title,
  className,
  editButtonClassName,
  inputClassName,
}: {
  value: string;
  onCommit: (next: string) => void;
  onEditingChange?: (editing: boolean) => void;
  onActivate?: () => void;
  showEditButton?: boolean;
  interactiveLabel?: boolean;
  editRequest?: number;
  title?: string;
  className?: string;
  editButtonClassName?: string;
  inputClassName?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const handledRequest = useRef(editRequest);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const pendingFocusRestore = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  useEffect(() => {
    if (editing || !pendingFocusRestore.current) return;
    pendingFocusRestore.current = false;
    const saved = restoreFocusRef.current;
    if (saved?.isConnected) saved.focus();
    else triggerRef.current?.focus();
  }, [editing]);

  const setMode = (next: boolean) => {
    if (next) {
      restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setEditing(next);
    onEditingChange?.(next);
  };

  useEffect(() => {
    if (editRequest === handledRequest.current) return;
    handledRequest.current = editRequest;
    if (editRequest === 0) return;
    setDraft(value);
    setMode(true);
  }, [editRequest]);

  const finish = (save: boolean, restoreFocus = false) => {
    const next = save ? nextRename(value, draft) : null;
    if (restoreFocus) pendingFocusRestore.current = true;
    setMode(false);
    if (next) onCommit(next);
    else setDraft(value);
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        maxLength={BOT_PROFILE_LIMITS.name}
        aria-label={t("rename.aria")}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (imeComposing(event.nativeEvent)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            finish(true, true);
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            finish(false, true);
          }
        }}
        className={cn("min-w-0 bg-transparent text-ink focus:outline-none", inputClassName)}
      />
    );
  }

  const startRename = (event: { preventDefault(): void; stopPropagation(): void }) => {
    event.preventDefault();
    event.stopPropagation();
    setDraft(value);
    setMode(true);
  };

  if (showEditButton) {
    return (
      <span className="flex min-w-0 items-center gap-0.5">
        {onActivate ? (
          <button
            type="button"
            onClick={onActivate}
            aria-label={t("chat.openProfileAria", { name: value })}
            className={cn("min-w-0 truncate text-left", className)}
            title={t("chat.openProfile")}
          >
            {value}
          </button>
        ) : (
          <span className={cn("min-w-0 truncate", className)}>{value}</span>
        )}
        <button
          ref={(el) => { triggerRef.current = el; }}
          type="button"
          onClick={startRename}
          aria-label={t("rename.named", { name: value })}
          title={t("rename.agent")}
          className={cn("flex size-10 shrink-0 items-center justify-center rounded text-ink-secondary opacity-70 hover:bg-raised hover:text-ink hover:opacity-100", editButtonClassName)}
        >
          <Pencil size={12} aria-hidden="true" />
        </button>
      </span>
    );
  }

  if (!interactiveLabel) {
    return (
      <span
        className={cn("cursor-text", className)}
        title={title ?? t("rename.doubleClick")}
        onDoubleClick={startRename}
      >
        {value}
      </span>
    );
  }

  return (
    <span
      ref={(el) => { triggerRef.current = el; }}
      className={cn("cursor-text", className)}
      title={title ?? t("rename.doubleClick")}
      tabIndex={0}
      role="button"
      aria-label={t("rename.named", { name: value })}
      onDoubleClick={startRename}
      onKeyDown={(event) => {
        if (imeComposing(event.nativeEvent)) return;
        if (event.key === "Enter" || event.key === " ") {
          startRename(event);
        }
      }}
    >
      {value}
    </span>
  );
}
