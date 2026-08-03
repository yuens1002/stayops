/**
 * Public single-thread resolver — the server half of the guest/contractor
 * Messages view (Iteration 3 / D9, AC-UI-5).
 *
 * Resolves a token to ITS OWN `kind=direct` thread and serializes it into the
 * plain-JSON {@link PublicThreadData} the client `<PublicThread />` renders.
 * Isolation is structural and already enforced by the service: a guest token
 * resolves only to its booking's thread, a contact token only to its contact's
 * thread ({@link getGuestThreadByToken} / {@link getContactThreadByToken}) — a
 * foreign token yields a different (or empty) thread, never another party's
 * history.
 *
 * Server-only (imports the DB service + Clerk owner resolution). Fails soft: any
 * resolution error (DB unavailable in local dev, invalid token) returns an empty
 * single conversation so the Messages chip still opens a legible, sendable view.
 */
import type {
  PublicThreadData,
  SerializedParticipant,
  ThreadHistoryPayload,
} from "@/components/a2ui/messages/thread-model";
import {
  serializeMessage,
  serializeReadState,
} from "@/components/a2ui/messages/thread-model";
import { resolveOwnerRef } from "@/lib/auth/ownerRef";
import {
  getContactThreadByToken,
  getGuestThreadByToken,
  listThreadReadState,
  type TokenizedThread,
} from "@/lib/services/messageService";
import { verifyContactToken, verifyGuestToken } from "@/lib/tokens";

export type PublicThreadKind = "guest" | "contractor";

/** Resolve a token to its OWN thread — the single isolation-enforcing hop the
 * page, poll route, and send route all funnel through. */
function loadThread(
  kind: PublicThreadKind,
  token: string,
  now?: Date,
): Promise<TokenizedThread | null> {
  return kind === "guest"
    ? getGuestThreadByToken(token, now)
    : getContactThreadByToken(token, now);
}

/** Display labels the DB thread can't supply on its own (the counterparty is the
 * host; the viewer is the token holder). */
export interface PublicThreadLabels {
  /** The token holder's display name (guest name / contractor name). */
  viewerName: string;
  /** The token holder's role label ("Guest" / "Contractor"). */
  viewerRole: string;
  /** How the host reads in the party's thread ("Harbor House", "Your host"). */
  hostName: string;
}

const HOST_ROLE_LABEL = "Host";
/** Placeholder counterparty ref used only when a thread has no host message yet
 * to derive the real one from. */
const HOST_REF_FALLBACK = "host";

/** The host's participant ref for THIS thread: the sender_ref carried by the
 * first non-viewer message (the host's real ref, whatever it is), else the
 * signed-in owner ref, else a placeholder. This is what lets the shared view
 * label host messages as the counterparty rather than "System". */
function resolveHostRef(
  messages: { senderRef: string | null }[],
  viewerRef: string,
  ownerRef: string | null,
): string {
  const fromMessages = messages.find(
    (m) => m.senderRef !== null && m.senderRef !== viewerRef,
  )?.senderRef;
  return fromMessages ?? ownerRef ?? HOST_REF_FALLBACK;
}

function emptyThread(labels: PublicThreadLabels): PublicThreadData {
  const viewer: SerializedParticipant = {
    ref: "",
    name: labels.viewerName,
    roleLabel: labels.viewerRole,
  };
  const counterparty: SerializedParticipant = {
    ref: HOST_REF_FALLBACK,
    name: labels.hostName,
    roleLabel: HOST_ROLE_LABEL,
  };
  return {
    conversationId: null,
    messages: [],
    readState: [],
    viewer,
    counterparty,
  };
}

export async function resolvePublicThread(
  kind: PublicThreadKind,
  token: string,
  labels: PublicThreadLabels,
): Promise<PublicThreadData> {
  try {
    const thread = await loadThread(kind, token);

    // Invalid/unknown/expired token → no thread to show. Still render one empty
    // conversation so the chip opens a legible view (send stays blocked without a
    // resolved participant).
    if (!thread) return emptyThread(labels);

    const messages = thread.messages.map(serializeMessage);
    const readState = thread.conversation
      ? (await listThreadReadState(thread.conversation.id)).map(
          serializeReadState,
        )
      : [];
    const ownerRef = await resolveOwnerRef();

    const viewer: SerializedParticipant = {
      ref: thread.participantRef,
      name: labels.viewerName,
      roleLabel: labels.viewerRole,
    };
    const counterparty: SerializedParticipant = {
      ref: resolveHostRef(messages, thread.participantRef, ownerRef),
      name: labels.hostName,
      roleLabel: HOST_ROLE_LABEL,
    };

    return {
      conversationId: thread.conversation?.id ?? null,
      messages,
      readState,
      viewer,
      counterparty,
    };
  } catch {
    // DB unreachable (local dev without DATABASE_URL) or any resolution failure:
    // never break the landing — fall back to an empty conversation.
    return emptyThread(labels);
  }
}

/**
 * The poll payload for the token-keyed history route: the party's own thread as
 * plain JSON, or null when the token does not resolve (route answers 401). Same
 * isolation as {@link resolvePublicThread}, without the display labels the poll
 * doesn't need (the client already holds them from first render).
 */
export async function getPublicThreadPayload(
  kind: PublicThreadKind,
  token: string,
): Promise<ThreadHistoryPayload | null> {
  const thread = await loadThread(kind, token);
  if (!thread) return null;
  const readState = thread.conversation
    ? await listThreadReadState(thread.conversation.id)
    : [];
  return {
    messages: thread.messages.map(serializeMessage),
    readState: readState.map(serializeReadState),
  };
}

/** Where a token-scoped send is filed: the party's `kind=direct` thread subject.
 * `participantRef` doubles as the `sender_ref` authorship stamp. */
export interface PublicSendTarget {
  subjectType: PublicThreadKind;
  participantRef: string;
}

/**
 * Resolve a token to its own send target (booking id for a guest, contact id for
 * a contractor), or null when the token does not verify. The send route stamps
 * the returned ref as both the thread subject and the message's `sender_ref`, so
 * a party can only ever author into — and as — itself.
 */
export async function resolvePublicSendTarget(
  kind: PublicThreadKind,
  token: string,
  now?: Date,
): Promise<PublicSendTarget | null> {
  if (kind === "guest") {
    const resolved = await verifyGuestToken(token, now);
    return resolved
      ? { subjectType: "guest", participantRef: resolved.booking.id }
      : null;
  }
  const resolved = await verifyContactToken(token, now);
  return resolved
    ? { subjectType: "contractor", participantRef: resolved.contact.id }
    : null;
}
