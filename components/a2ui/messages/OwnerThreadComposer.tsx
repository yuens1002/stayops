"use client";

/**
 * `OwnerThreadComposer` — the owner's write/send box for a `kind=direct` thread
 * (Iteration 3 / D7, AC-UI-3). Mounts through `ThreadView`'s `composerSlot`, so
 * it renders at the foot of the record and reaches the view's message state via
 * {@link useThreadOutbox}.
 *
 * Send flow (optimistic, never silently dropping):
 *  1. On submit, the draft appends as an OPTIMISTIC bubble (state `pending`) and
 *     the input clears — the message appears in the thread immediately.
 *  2. The body POSTs to the owner send endpoint (D2's `sendDirectMessage`,
 *     stamping the owner as `sender_ref`).
 *  3. On success, the endpoint returns the REAL message; `appendConfirmed` folds
 *     it into the record and the optimistic bubble is dropped in the same flush —
 *     a clean swap, no refetch, and the next poll de-dupes by id.
 *  4. On failure, the optimistic bubble flips to an EXPLICIT `failed` state with
 *     Retry / Dismiss (AC-UI-3) — a dropped send is always visible, never lost.
 *
 * Typography: the input is SERIF (`font-prose`) per the rule; labels and buttons
 * stay sans. The attach affordance is a STUB — visibly disabled, so it never
 * presents as working while uploads are deferred (AC-UI-3).
 */
import { useState } from "react";
import { PaperclipIcon, SendHorizontalIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { MessageBubble } from "./MessageBubble";
import type { SerializedMessage } from "./thread-model";
import { useThreadOutbox, type ThreadParticipant } from "./ThreadView";

/** A message the owner has sent but the server has not yet confirmed. Body and
 * send time are captured once at submit so the optimistic bubble is stable and a
 * retry re-sends the exact original text. */
interface OutboxItem {
  tempId: string;
  body: string;
  createdAt: string;
  state: "pending" | "failed";
}

let tempSeq = 0;
/** A process-unique id for an optimistic bubble. Never a UUID, so it can never
 * collide with a real message id in `appendConfirmed`'s de-dupe. */
function nextTempId(): string {
  tempSeq += 1;
  return `optimistic-${Date.now()}-${tempSeq}`;
}

export function OwnerThreadComposer({
  conversationId,
  viewer,
  apiBasePath,
}: {
  conversationId: string;
  viewer: ThreadParticipant;
  /**
   * Send endpoint for this thread. Defaults to the owner's conversation-keyed
   * route; the guest/contractor view (D9) passes its token-keyed base
   * (`/api/messages/link/{kind}/{token}`), which stamps the party as
   * `sender_ref` server-side — so the SAME composer drives both surfaces.
   */
  apiBasePath?: string;
}) {
  const sendUrl = apiBasePath ?? `/api/messages/${conversationId}`;
  const { appendConfirmed } = useThreadOutbox();
  const [draft, setDraft] = useState("");
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);

  async function deliver(tempId: string, body: string): Promise<void> {
    setOutbox((prev) =>
      prev.map((i) =>
        i.tempId === tempId ? { ...i, state: "pending" as const } : i,
      ),
    );
    try {
      const res = await fetch(sendUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: body }),
      });
      if (!res.ok) throw new Error(`send failed: ${res.status}`);
      const data = (await res.json()) as { message: SerializedMessage };
      // Swap optimistic → confirmed: the record gains the real message and the
      // pending bubble is dropped together, so the thread never double-shows it.
      appendConfirmed(data.message);
      setOutbox((prev) => prev.filter((i) => i.tempId !== tempId));
    } catch {
      // NEVER silently drop: surface an explicit failed state the owner can act on.
      setOutbox((prev) =>
        prev.map((i) =>
          i.tempId === tempId ? { ...i, state: "failed" as const } : i,
        ),
      );
    }
  }

  function submit(): void {
    const body = draft.trim();
    if (body.length === 0) return;
    const tempId = nextTempId();
    setOutbox((prev) => [
      ...prev,
      { tempId, body, createdAt: new Date().toISOString(), state: "pending" },
    ]);
    setDraft("");
    void deliver(tempId, body);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    // Enter sends; Shift+Enter inserts a newline (messaging convention).
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  const canSend = draft.trim().length > 0;

  return (
    <div className="flex flex-col gap-4">
      {outbox.length > 0 ? (
        <ul className="flex flex-col gap-4">
          {outbox.map((item) => {
            const failed = item.state === "failed";
            const optimistic: SerializedMessage = {
              id: item.tempId,
              role: "owner",
              senderRef: viewer.ref,
              body: item.body,
              createdAt: item.createdAt,
              editedAt: null,
              deletedAt: null,
            };
            return (
              <MessageBubble
                key={item.tempId}
                message={optimistic}
                authorName={viewer.name}
                authorRole={viewer.roleLabel}
                isViewer
                sendState={item.state}
                onRetry={
                  failed
                    ? () => void deliver(item.tempId, item.body)
                    : undefined
                }
                onDismiss={
                  failed
                    ? () =>
                        setOutbox((prev) =>
                          prev.filter((i) => i.tempId !== item.tempId),
                        )
                    : undefined
                }
              />
            );
          })}
        </ul>
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex items-end gap-2 rounded-2xl bg-surface-paper p-2 ring-1 ring-card-border"
      >
        {/* Attach — STUB: disabled so it never presents as working (AC-UI-3). */}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled
          aria-disabled="true"
          title="Attachments coming soon"
          aria-label="Attach a file (coming soon)"
          className="shrink-0 self-end text-muted-foreground"
        >
          <PaperclipIcon aria-hidden="true" />
        </Button>

        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          aria-label="Message"
          placeholder="Write a message…"
          className={cn(
            "min-h-9 max-h-40 flex-1 resize-none bg-transparent px-1.5 py-1.5",
            "font-prose text-sm leading-relaxed text-foreground",
            "placeholder:text-muted-foreground focus:outline-none",
            "field-sizing-content",
          )}
        />

        <Button
          type="submit"
          size="icon"
          disabled={!canSend}
          aria-label="Send message"
          className="shrink-0 self-end"
        >
          <SendHorizontalIcon aria-hidden="true" />
        </Button>
      </form>
    </div>
  );
}
