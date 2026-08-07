/**
 * SSE envelope parser — M1 / D3 (the live client transport's decode half).
 *
 * The mirror of the server's encoder (`lib/agent/transport.ts` `encodeSseEvent`):
 * the server writes one SSE event per envelope as `event: a2ui.<type>\n` +
 * `data: <JSON>\n\n`. This reads that wire format back into
 * {@link ServerEnvelope}s, in order, tolerant of chunk boundaries that fall in
 * the middle of a frame (or the middle of the JSON).
 *
 * It is deliberately framework-free and imports NOTHING from `lib/agent/*` —
 * that half pulls in the db + pipe + Clerk and must never reach a client bundle
 * or a DB-less test. The only shared source of truth it leans on is the frozen
 * protocol contract (`lib/a2ui/protocol.ts`), which is client-safe.
 *
 * Envelopes are re-validated with `serverEnvelopeSchema` even though the server
 * validated them at its emit choke point: a live client must never hand an
 * off-contract shape to a renderer. A frame that fails to parse or validate is
 * skipped with a warning rather than aborting the stream.
 */
import {
  serverEnvelopeSchema,
  type ServerEnvelope,
} from "@/lib/a2ui/protocol";

/** SSE frames are separated by a blank line. */
const FRAME_DELIMITER = "\n\n";
const DATA_FIELD = "data:";

/**
 * Extracts the `data:` payload from one SSE frame. Per the SSE spec a frame may
 * carry several `data:` lines joined by `\n`; the server emits one, but joining
 * keeps this honest. `event:` and comment (`:`) lines are ignored — the
 * envelope's own `type` is the discriminant we validate against.
 */
function frameData(frame: string): string | null {
  const parts: string[] = [];
  for (const rawLine of frame.split("\n")) {
    if (!rawLine.startsWith(DATA_FIELD)) continue;
    // Strip the field name and an optional single leading space after the colon.
    let value = rawLine.slice(DATA_FIELD.length);
    if (value.startsWith(" ")) value = value.slice(1);
    parts.push(value);
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

/** Parses + validates one frame's data payload into an envelope, or null. */
function frameEnvelope(frame: string): ServerEnvelope | null {
  const data = frameData(frame);
  if (data === null || data.length === 0) return null;

  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    console.warn("[sse transport] unparseable frame data", data);
    return null;
  }

  const parsed = serverEnvelopeSchema.safeParse(json);
  if (!parsed.success) {
    console.warn("[sse transport] off-contract envelope", json);
    return null;
  }
  return parsed.data;
}

/**
 * Decodes an SSE byte stream into validated envelopes, in wire order.
 *
 * Chunk boundaries are handled by buffering: bytes are decoded in streaming
 * mode (so a multi-byte char split across chunks is not corrupted), and only
 * whole frames — everything up to a blank-line delimiter — are emitted; the
 * trailing partial frame stays buffered for the next chunk. Any final frame
 * without a trailing blank line is flushed when the stream ends.
 */
export async function* parseSseEnvelopes(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<ServerEnvelope> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      // `stream: true` keeps a partial multi-byte sequence for the next decode.
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

      let delimiter = buffer.indexOf(FRAME_DELIMITER);
      while (delimiter !== -1) {
        const frame = buffer.slice(0, delimiter);
        buffer = buffer.slice(delimiter + FRAME_DELIMITER.length);
        const envelope = frameEnvelope(frame);
        if (envelope) yield envelope;
        delimiter = buffer.indexOf(FRAME_DELIMITER);
      }
    }

    // Flush any decoder tail, then any final frame the server closed without a
    // trailing blank line.
    buffer += decoder.decode();
    const tail = frameEnvelope(buffer);
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}
