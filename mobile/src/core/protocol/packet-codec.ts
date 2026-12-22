export const BLE_MFG_COMPANY_ID = 0xffff;

export const PROTO_MAGIC_MASK = 0xf0;
export const PROTO_MAGIC_VALUE = 0xa0;

export const MSG_TYPE_V2P_PROXIMITY = 0x00;
export const MSG_TYPE_SOS_CRASH = 0x01;
export const MSG_TYPE_SOS_CANCEL = 0x02;

export const V2P_PACKET_BYTES = 22;
export const SOS_PACKET_BYTES = 21;

export const VruClass = {
  PEDESTRIAN: 0,
  BICYCLE: 1,
  TWO_WHEELER: 2,
  THREE_WHEELER: 3,
  STATIONARY_HAZARD: 4,
  HARDWARE_TAG: 5,
} as const;
export type VruClassValue = (typeof VruClass)[keyof typeof VruClass];

export const AccuracyBucket = {
  LT_5M: 0,
  M5_TO_15: 1,
  M15_TO_40: 2,
  INVALID_OR_GT_40: 3,
} as const;
export type AccuracyBucketValue = (typeof AccuracyBucket)[keyof typeof AccuracyBucket];

export const SosTriggerSource = {
  AUTO_DETECTOR: 0,
  MANUAL_BUTTON: 1,
} as const;
export type SosTriggerSourceValue = (typeof SosTriggerSource)[keyof typeof SosTriggerSource];

export interface V2pProximityPacket {
  kind: 'proximity';
  vruClass: VruClassValue;
  gpsValid: boolean;
  lowVisibility: boolean;
  isMoving: boolean;
  accuracyBucket: AccuracyBucketValue;
  /** 6-byte (12 hex char) rotating ephemeral ID */
  ephemeralIdHex: string;
  /** Privacy-quantized latitude (~5.5m grid) in degrees */
  latitude: number;
  /** Privacy-quantized longitude (~5.5m grid) in degrees */
  longitude: number;
  /** Compass heading 0..360 deg, or null if stationary/unknown */
  headingDeg: number | null;
  /** Speed in km/h (0..254), or null if unknown */
  speedKmh: number | null;
  /** Calibrated RSSI at 1m (signed int8, e.g. -59) */
  txRssi1m: number;
  /** Rolling sequence counter 0..255 */
  seqNum: number;
}

export interface SosPacket {
  kind: 'sos_crash' | 'sos_cancel';
  vruClass: VruClassValue;
  severity: number; // 0..7
  triggerSource: SosTriggerSourceValue;
  /** Unsigned 32-bit deduplication event ID */
  eventId: number;
  /** Exact unquantized latitude in degrees */
  crashLatitude: number;
  /** Exact unquantized longitude in degrees */
  crashLongitude: number;
  /** Seconds elapsed since impact (0..65535) */
  ageSeconds: number;
  /** DTN relay hop count (0 at victim, max 6) */
  hopCount: number;
  /** Peak impact acceleration in G (0.2G steps, 0..51.0G) */
  peakG: number;
  /** Victim battery 0..100% */
  batteryPct: number;
}

export type DecodedBlePacket = V2pProximityPacket | SosPacket;

/**
 * CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF).
 */
export function crc16CcittFalse(bytes: Uint8Array, length = bytes.length): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

/**
 * Quantizes a coordinate to ~5.5m (5e-5 degree) steps in 1e-7 degree int32 units.
 */
export function quantizeCoordE7(deg: number): number {
  const clamped = Math.max(-180, Math.min(180, deg));
  return Math.round(clamped / 5e-5) * 500;
}

export function accuracyToBucket(accuracyMeters: number | null | undefined): AccuracyBucketValue {
  if (accuracyMeters == null || !Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return AccuracyBucket.INVALID_OR_GT_40;
  }
  if (accuracyMeters < 5) return AccuracyBucket.LT_5M;
  if (accuracyMeters < 15) return AccuracyBucket.M5_TO_15;
  if (accuracyMeters <= 40) return AccuracyBucket.M15_TO_40;
  return AccuracyBucket.INVALID_OR_GT_40;
}

export function generateEphemeralIdHex(): string {
  const out = new Uint8Array(6);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out);
  } else {
    for (let i = 0; i < 6; i++) {
      out[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(out);
}

export function generateEventId(): number {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return arr[0] >>> 0;
  }
  return (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex string length');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function writeInt32BE(buf: Uint8Array, offset: number, value: number): void {
  const v = value | 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function readInt32BE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] << 24) |
    (buf[offset + 1] << 16) |
    (buf[offset + 2] << 8) |
    buf[offset + 3]
  );
}

function writeUint32BE(buf: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function writeUint16BE(buf: Uint8Array, offset: number, value: number): void {
  const v = Math.max(0, Math.min(0xffff, Math.round(value)));
  buf[offset] = (v >>> 8) & 0xff;
  buf[offset + 1] = v & 0xff;
}

function readUint16BE(buf: Uint8Array, offset: number): number {
  return ((buf[offset] << 8) | buf[offset + 1]) & 0xffff;
}

export function encodeV2pProximity(pkt: Omit<V2pProximityPacket, 'kind'>): Uint8Array {
  const buf = new Uint8Array(V2P_PACKET_BYTES);
  buf[0] = PROTO_MAGIC_VALUE | (MSG_TYPE_V2P_PROXIMITY << 2);

  const vruBits = (pkt.vruClass & 0x07) << 5;
  const gpsBit = pkt.gpsValid ? 0x10 : 0;
  const nightBit = pkt.lowVisibility ? 0x08 : 0;
  const movingBit = pkt.isMoving ? 0x04 : 0;
  const accBits = pkt.accuracyBucket & 0x03;
  buf[1] = vruBits | gpsBit | nightBit | movingBit | accBits;

  const idBytes = hexToBytes(pkt.ephemeralIdHex.padEnd(12, '0').slice(0, 12));
  buf.set(idBytes, 2);

  const latE7 = pkt.gpsValid ? quantizeCoordE7(pkt.latitude) : 0;
  const lonE7 = pkt.gpsValid ? quantizeCoordE7(pkt.longitude) : 0;
  writeInt32BE(buf, 8, latE7);
  writeInt32BE(buf, 12, lonE7);

  if (pkt.headingDeg == null || !Number.isFinite(pkt.headingDeg)) {
    buf[16] = 0xff;
  } else {
    const normalized = ((pkt.headingDeg % 360) + 360) % 360;
    const encoded = Math.round((normalized * 256) / 360) & 0xff;
    // Reserve 0xFF for invalid/stationary; map 255 -> 254 (~357.2 deg)
    buf[16] = encoded === 0xff ? 0xfe : encoded;
  }

  if (pkt.speedKmh == null || !Number.isFinite(pkt.speedKmh)) {
    buf[17] = 0xff;
  } else {
    buf[17] = Math.max(0, Math.min(254, Math.round(pkt.speedKmh)));
  }

  const txSigned = Math.max(-128, Math.min(127, Math.round(pkt.txRssi1m)));
  buf[18] = txSigned & 0xff;
  buf[19] = pkt.seqNum & 0xff;

  const crc = crc16CcittFalse(buf, 20);
  writeUint16BE(buf, 20, crc);
  return buf;
}

export function encodeSosPacket(pkt: SosPacket): Uint8Array {
  const buf = new Uint8Array(SOS_PACKET_BYTES);
  const msgType = pkt.kind === 'sos_cancel' ? MSG_TYPE_SOS_CANCEL : MSG_TYPE_SOS_CRASH;
  buf[0] = PROTO_MAGIC_VALUE | (msgType << 2);

  const vruBits = (pkt.vruClass & 0x07) << 5;
  const sevBits = (Math.max(0, Math.min(7, pkt.severity)) & 0x07) << 2;
  const srcBits = pkt.triggerSource & 0x03;
  buf[1] = vruBits | sevBits | srcBits;

  writeUint32BE(buf, 2, pkt.eventId);
  writeInt32BE(buf, 6, Math.round(pkt.crashLatitude * 1e7));
  writeInt32BE(buf, 10, Math.round(pkt.crashLongitude * 1e7));
  writeUint16BE(buf, 14, pkt.ageSeconds);
  buf[16] = Math.max(0, Math.min(255, pkt.hopCount));
  buf[17] = Math.max(0, Math.min(255, Math.round(pkt.peakG * 5)));
  buf[18] = Math.max(0, Math.min(100, Math.round(pkt.batteryPct)));

  const crc = crc16CcittFalse(buf, 19);
  writeUint16BE(buf, 19, crc);
  return buf;
}

export function decodeBlePayload(buf: Uint8Array): DecodedBlePacket | null {
  if (buf.length < 4) return null;
  if ((buf[0] & PROTO_MAGIC_MASK) !== PROTO_MAGIC_VALUE) return null;

  const msgType = (buf[0] >> 2) & 0x03;

  if (msgType === MSG_TYPE_V2P_PROXIMITY) {
    if (buf.length < V2P_PACKET_BYTES) return null;
    const expectedCrc = crc16CcittFalse(buf, 20);
    const actualCrc = readUint16BE(buf, 20);
    if (expectedCrc !== actualCrc) return null;

    const flags = buf[1];
    const vruClass = ((flags >> 5) & 0x07) as VruClassValue;
    const gpsValid = (flags & 0x10) !== 0;
    const lowVisibility = (flags & 0x08) !== 0;
    const isMoving = (flags & 0x04) !== 0;
    const accuracyBucket = (flags & 0x03) as AccuracyBucketValue;

    const ephemeralIdHex = bytesToHex(buf.subarray(2, 8));
    const latitude = readInt32BE(buf, 8) / 1e7;
    const longitude = readInt32BE(buf, 12) / 1e7;
    const headingRaw = buf[16];
    const headingDeg = headingRaw === 0xff ? null : (headingRaw * 360) / 256;
    const speedRaw = buf[17];
    const speedKmh = speedRaw === 0xff ? null : speedRaw;
    const txRaw = buf[18];
    const txRssi1m = txRaw > 127 ? txRaw - 256 : txRaw;
    const seqNum = buf[19];

    return {
      kind: 'proximity',
      vruClass,
      gpsValid,
      lowVisibility,
      isMoving,
      accuracyBucket,
      ephemeralIdHex,
      latitude,
      longitude,
      headingDeg,
      speedKmh,
      txRssi1m,
      seqNum,
    };
  }

  if (msgType === MSG_TYPE_SOS_CRASH || msgType === MSG_TYPE_SOS_CANCEL) {
    if (buf.length < SOS_PACKET_BYTES) return null;
    const expectedCrc = crc16CcittFalse(buf, 19);
    const actualCrc = readUint16BE(buf, 19);
    if (expectedCrc !== actualCrc) return null;

    const flags = buf[1];
    const vruClass = ((flags >> 5) & 0x07) as VruClassValue;
    const severity = (flags >> 2) & 0x07;
    const triggerSource = (flags & 0x03) as SosTriggerSourceValue;

    return {
      kind: msgType === MSG_TYPE_SOS_CANCEL ? 'sos_cancel' : 'sos_crash',
      vruClass,
      severity,
      triggerSource,
      eventId: readUint32BE(buf, 2),
      crashLatitude: readInt32BE(buf, 6) / 1e7,
      crashLongitude: readInt32BE(buf, 10) / 1e7,
      ageSeconds: readUint16BE(buf, 14),
      hopCount: buf[16],
      peakG: buf[17] / 5,
      batteryPct: buf[18],
    };
  }

  return null;
}

export function vruClassLabel(vruClass: VruClassValue): string {
  switch (vruClass) {
    case VruClass.PEDESTRIAN:
      return 'Pedestrian';
    case VruClass.BICYCLE:
      return 'Cyclist';
    case VruClass.TWO_WHEELER:
      return 'Two-wheeler';
    case VruClass.THREE_WHEELER:
      return 'Three-wheeler';
    case VruClass.STATIONARY_HAZARD:
      return 'Roadside hazard';
    case VruClass.HARDWARE_TAG:
      return 'Safety tag';
    default:
      return 'Road user';
  }
}
