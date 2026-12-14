/**
 * Zero-dependency binary Protobuf wire encoder/decoder for modl.v1.RealtimeEnvelope
 * over /v1/realtime/ws:
 * - RealtimeEnvelope:
 *   field 2 (varint): protocol_version = 1
 *   field 10 (bytes): client_hello
 *   field 11 (bytes): server_hello
 *   field 12 (bytes): heartbeat { field 1 (varint): sequence }
 *   field 30 (bytes): ticket_changed
 *   field 60 (bytes): panel_invalidated { field 1 (varint): resource, field 2 (string): resource_id }
 */

const PANEL_TOPICS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 18, 19, 20, 21, 22, 23];

function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeTag(fieldNumber: number, wireType: number): number[] {
  return encodeVarint((fieldNumber << 3) | wireType);
}

function encodeBytesField(fieldNumber: number, payload: Uint8Array): number[] {
  return [...encodeTag(fieldNumber, 2), ...encodeVarint(payload.length), ...Array.from(payload)];
}

function encodeStringField(fieldNumber: number, text: string): number[] {
  const enc = new TextEncoder().encode(text);
  return encodeBytesField(fieldNumber, enc);
}

export function buildClientHelloEnvelope(tenantDomain: string): Uint8Array {
  // ClientHello:
  // field 1 (varint): client_kind = 1 (CLIENT_KIND_PANEL)
  // field 2 (varint): protocol_version = 1
  // field 5 (string): tenant_id = tenantDomain
  // field 6 (packed varints): supported_topics
  const packedTopics: number[] = [];
  for (const t of PANEL_TOPICS) {
    packedTopics.push(...encodeVarint(t));
  }
  const helloBytes = new Uint8Array([
    ...encodeTag(1, 0),
    ...encodeVarint(1),
    ...encodeTag(2, 0),
    ...encodeVarint(1),
    ...encodeStringField(5, tenantDomain),
    ...encodeBytesField(6, new Uint8Array(packedTopics)),
  ]);

  return new Uint8Array([
    ...encodeTag(2, 0),
    ...encodeVarint(1),
    ...encodeBytesField(10, helloBytes),
  ]);
}

export function buildHeartbeatEnvelope(seq: number): Uint8Array {
  const hb = new Uint8Array([...encodeTag(1, 0), ...encodeVarint(seq)]);
  return new Uint8Array([
    ...encodeTag(2, 0),
    ...encodeVarint(1),
    ...encodeBytesField(12, hb),
  ]);
}

export interface DecodedRealtimeEvent {
  type: 'server_hello' | 'heartbeat' | 'panel_invalidated' | 'ticket_changed' | 'other';
  resource?: number;
  resourceId?: string;
}

function readVarint(buf: Uint8Array, offset: number): [number, number] {
  let result = 0;
  let shift = 0;
  let pos = offset;
  let count = 0;
  while (pos < buf.length && count < 10) {
    const b = buf[pos++];
    if (shift < 32) {
      result |= (b & 0x7f) << shift;
    }
    count++;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return [result >>> 0, pos];
}

function decodePanelInvalidated(buf: Uint8Array): { resource: number; resourceId?: string } {
  let pos = 0;
  let resource = 0;
  let resourceId: string | undefined;
  const dec = new TextDecoder();
  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const field = tag >>> 3;
    const wire = tag & 0x07;
    if (wire === 0) {
      const [val, p2] = readVarint(buf, pos);
      pos = p2;
      if (field === 1) resource = val;
    } else if (wire === 2) {
      const [len, p2] = readVarint(buf, pos);
      pos = p2;
      const slice = buf.subarray(pos, pos + len);
      pos += len;
      if (field === 2) resourceId = dec.decode(slice);
    } else if (wire === 5) {
      pos += 4;
    } else if (wire === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  return { resource, resourceId };
}

export function decodeRealtimeEnvelope(data: ArrayBuffer): DecodedRealtimeEvent {
  const buf = new Uint8Array(data);
  let pos = 0;
  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const field = tag >>> 3;
    const wire = tag & 0x07;
    if (wire === 0) {
      const [, p2] = readVarint(buf, pos);
      pos = p2;
    } else if (wire === 2) {
      const [len, p2] = readVarint(buf, pos);
      pos = p2;
      const slice = buf.subarray(pos, pos + len);
      pos += len;
      if (field === 11) return { type: 'server_hello' };
      if (field === 12) return { type: 'heartbeat' };
      if (field === 30 || field === 31) return { type: 'ticket_changed' };
      if (field === 60) {
        const inv = decodePanelInvalidated(slice);
        return { type: 'panel_invalidated', ...inv };
      }
    } else if (wire === 5) {
      pos += 4;
    } else if (wire === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  return { type: 'other' };
}
