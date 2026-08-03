"use client";

/**
 * `MessageBubble` — one message in a thread (Iteration 3 / D5; owner spec:
 * "day-grouped bubbles with sender avatar, `Sender · Role  time` attribution,
 * and read receipts. Serif message bodies per the typography rule"). Shared by
 * the owner thread view and the guest/contractor single-thread view (D9).
 *
 * State the bubble RENDERS:
 *  - edited  → an explicit "edited" marker in the attribution; a message that
 *              was edited can never present as pristine (AC-FN-2 mirrored in UI).
 *  - deleted → a tombstone in place ("Message removed"), preserving the slot in
 *              history rather than collapsing it (AC-FN-3 mirrored in UI).
 *  - sendState → an optimistic bubble the composer (D7) has not yet confirmed:
 *              `pending` shows "Sending…"; `failed` shows an explicit
 *              "Not delivered" with Retry/Dismiss, so a dropped send is NEVER
 *              silent (AC-UI-3). A confirmed record message leaves this unset
 *              and shows its read receipt instead.
 *
 * D8 — author-only edit + delete (AC-UI-4). When `management` is supplied (the
 * caller has confirmed this is the VIEWER'S OWN, non-deleted, confirmed message
 * by comparing `sender_ref` to the viewer), the bubble grows a per-message
 * overflow menu offering Edit and Delete. It is never rendered on another
 * party's messages, on a tombstone, or on an in-flight optimistic bubble.
 *  - Edit swaps the body for an inline editor and, on save, calls
 *    `management.onEdit` (wired to D2's `editMessage`); the returned record
 *    carries `edited_at`, so the "edited" marker appears on the next render.
 *  - Delete asks for confirmation, then calls `management.onDelete` (D2's
 *    soft-delete); the returned tombstone renders "Message removed" in place.
 *  A failed edit/delete surfaces an explicit inline error rather than a silent
 *  no-op — the same "never silently drop" rule the composer follows.
 *
 * The bubble body renders SERIF (`font-prose`) per the typography rule; the
 * attribution, markers, and controls are UI chrome and inherit the sans base
 * face. Every bubble carries `id="msg-<id>"` so a summary citation (D6) can
 * scroll to it.
 */
import { useState } from "react";
import {
  AlertCircleIcon,
  EllipsisIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { formatTimeOfDay } from "@/lib/format";

import { MessageAvatar } from "./MessageAvatar";
import type { SerializedMessage } from "./thread-model";

export type MessageReceipt = "Read" | "Sent" | null;

/** Delivery state of an OPTIMISTIC composer bubble (D7); unset on record
 * messages, which show a read receipt instead. */
export type MessageSendState = "pending" | "failed";

/**
 * Author-only lifecycle actions (D8). Supplied ONLY for the viewer's own,
 * non-deleted, confirmed message — the presence of this prop is what makes the
 * overflow menu render. Each handler performs the network write and resolves
 * once the record is updated, or rejects so the bubble can surface a failure.
 */
export interface MessageManagement {
  /** Persist an edited body (D2 `editMessage`); rejects on a failed write. */
  onEdit: (nextBody: string) => Promise<void>;
  /** Soft-delete the message (D2 `deleteMessage`); rejects on a failed write. */
  onDelete: () => Promise<void>;
}

export function MessageBubble({
  message,
  authorName,
  authorRole,
  isViewer,
  receipt = null,
  sendState,
  onRetry,
  onDismiss,
  management,
}: {
  message: SerializedMessage;
  authorName: string;
  authorRole: string;
  isViewer: boolean;
  receipt?: MessageReceipt;
  /** When set, this is an optimistic bubble mid-send (D7): overrides the
   * receipt line with a delivery status. */
  sendState?: MessageSendState;
  /** Retry a failed send (composer-owned); shown only when `sendState==="failed"`. */
  onRetry?: () => void;
  /** Drop a failed send from the outbox; shown only when `sendState==="failed"`. */
  onDismiss?: () => void;
  /** Author-only edit/delete affordances (D8); omitted on others' messages,
   * tombstones, and in-flight optimistic bubbles. */
  management?: MessageManagement;
}) {
  const deleted = message.deletedAt !== null;
  const edited = message.editedAt !== null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body ?? "");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function beginEdit(): void {
    setDraft(message.body ?? "");
    setError(null);
    setEditing(true);
  }

  function cancelEdit(): void {
    setEditing(false);
    setError(null);
  }

  async function saveEdit(): Promise<void> {
    if (!management) return;
    const next = draft.trim();
    if (next.length === 0 || next === (message.body ?? "")) {
      cancelEdit();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await management.onEdit(next);
      setEditing(false);
    } catch {
      setError("Edit didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!management) return;
    setBusy(true);
    setError(null);
    try {
      await management.onDelete();
      setConfirmingDelete(false);
    } catch {
      setError("Delete didn't apply. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function onEditKeyDown(
    event: React.KeyboardEvent<HTMLTextAreaElement>,
  ): void {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void saveEdit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelEdit();
    }
  }

  const showMenu = management !== undefined && !deleted && !editing;

  return (
    <li
      id={`msg-${message.id}`}
      data-message-id={message.id}
      data-viewer={isViewer ? "true" : undefined}
      className={cn(
        "group/bubble flex scroll-mt-24 items-start gap-2",
        // A summary citation (D6) toggles `data-highlighted` on this anchor after
        // scrolling here, so the eye lands on the cited message; a token-based
        // wash fades in and clears itself. Motion-reduce keeps the fade off.
        "rounded-xl transition-colors duration-500 motion-reduce:transition-none data-[highlighted]:bg-accent-tint",
        isViewer && "flex-row-reverse",
      )}
    >
      <MessageAvatar name={authorName} isViewer={isViewer} />

      <div
        className={cn(
          "flex min-w-0 max-w-[80%] flex-col gap-1",
          isViewer ? "items-end" : "items-start",
        )}
      >
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground">{authorName}</span>
          <span aria-hidden="true">·</span>
          <span>{authorRole}</span>
          <span aria-hidden="true">·</span>
          <time dateTime={message.createdAt}>
            {formatTimeOfDay(message.createdAt)}
          </time>
          {edited && !deleted ? (
            <span
              data-edited-marker
              className="inline-flex items-center gap-0.5 text-muted-foreground"
            >
              <span aria-hidden="true">·</span>
              <PencilIcon className="size-2.5" aria-hidden="true" />
              edited
            </span>
          ) : null}
        </p>

        {deleted ? (
          <p
            data-tombstone
            className="rounded-xl border border-dashed border-card-border px-3 py-2 font-prose text-sm text-muted-foreground italic"
          >
            Message removed
          </p>
        ) : editing ? (
          <div className="flex w-full flex-col gap-2">
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onEditKeyDown}
              rows={1}
              autoFocus
              aria-label="Edit message"
              disabled={busy}
              className={cn(
                "min-h-9 max-h-40 w-full resize-none rounded-xl bg-card px-3 py-2 ring-1 ring-card-border",
                "font-prose text-sm leading-relaxed text-foreground",
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "field-sizing-content disabled:opacity-60",
              )}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={cancelEdit}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void saveEdit()}
                disabled={busy || draft.trim().length === 0}
              >
                Save
              </Button>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              "flex items-center gap-1",
              isViewer && "flex-row-reverse",
            )}
          >
            <div
              className={cn(
                "rounded-xl px-3 py-2 font-prose text-sm leading-relaxed break-words",
                isViewer
                  ? "bg-accent-tint text-foreground"
                  : "bg-card text-card-foreground ring-1 ring-card-border",
              )}
            >
              {message.body}
            </div>

            {showMenu ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Message actions"
                    className="shrink-0 text-muted-foreground/60 opacity-0 transition-opacity group-hover/bubble:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                  >
                    <EllipsisIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align={isViewer ? "end" : "start"}>
                  <DropdownMenuItem onSelect={beginEdit}>
                    <PencilIcon aria-hidden="true" />
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setConfirmingDelete(true)}
                  >
                    <Trash2Icon aria-hidden="true" />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        )}

        {error ? (
          <p className="text-[11px] font-medium text-destructive">{error}</p>
        ) : null}

        {!editing && sendState === "pending" ? (
          <p
            data-send-state="pending"
            className="text-[11px] font-medium text-muted-foreground"
          >
            Sending…
          </p>
        ) : !editing && sendState === "failed" ? (
          <div
            data-send-state="failed"
            className="flex items-center gap-2 text-[11px] font-medium"
          >
            <span className="inline-flex items-center gap-1 text-destructive">
              <AlertCircleIcon className="size-3" aria-hidden="true" />
              Not delivered
            </span>
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="font-semibold text-accent-strong hover:underline"
              >
                Retry
              </button>
            ) : null}
            {onDismiss ? (
              <button
                type="button"
                onClick={onDismiss}
                className="text-muted-foreground hover:underline"
              >
                Dismiss
              </button>
            ) : null}
          </div>
        ) : !editing && receipt ? (
          <p
            data-message-receipt={receipt}
            className="text-[11px] font-medium text-muted-foreground"
          >
            {receipt}
          </p>
        ) : null}
      </div>

      {/* Delete confirmation — a soft delete leaves a permanent tombstone in the
          record and can't be undone from the UI, so it is a deliberate step. */}
      <Dialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
        <DialogContent showCloseButton={false} className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Delete this message?</DialogTitle>
            <DialogDescription>
              It will show as removed in the thread and can&apos;t be restored.
              The record keeps a tombstone in its place.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmingDelete(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={busy}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}
