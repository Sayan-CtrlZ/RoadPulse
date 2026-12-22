import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AccuracyBucket,
  SOS_PACKET_BYTES,
  SosTriggerSource,
  V2P_PACKET_BYTES,
  VruClass,
  crc16CcittFalse,
  decodeBlePayload,
  encodeSosPacket,
  encodeV2pProximity,
  quantizeCoordE7,
} from './packet-codec.ts';

test('encodes and decodes 22-byte V2P_PROXIMITY packet with 5m grid quantization', () => {
  const bytes = encodeV2pProximity({
    vruClass: VruClass.TWO_WHEELER,
    gpsValid: true,
    lowVisibility: true,
    isMoving: true,
    accuracyBucket: AccuracyBucket.LT_5M,
    ephemeralIdHex: 'deadbeef1234',
    latitude: 12.991623,
    longitude: 80.233642,
    headingDeg: 90,
    speedKmh: 42,
    txRssi1m: -59,
    seqNum: 7,
  });

  assert.equal(bytes.length, V2P_PACKET_BYTES);

  const decoded = decodeBlePayload(bytes);
  if (!decoded || decoded.kind !== 'proximity') {
    throw new Error('Expected decoded proximity packet');
  }
  assert.equal(decoded.vruClass, VruClass.TWO_WHEELER);
  assert.equal(decoded.gpsValid, true);
  assert.equal(decoded.lowVisibility, true);
  assert.equal(decoded.isMoving, true);
  assert.equal(decoded.ephemeralIdHex, 'deadbeef1234');
  assert.equal(decoded.speedKmh, 42);
  assert.equal(decoded.txRssi1m, -59);
  assert.equal(decoded.seqNum, 7);
  assert.ok(Math.abs(decoded.headingDeg! - 90) < 1.5);
  assert.equal(Math.round(decoded.latitude * 1e7), quantizeCoordE7(12.991623));
});

test('rejects corrupted CRC-16 payloads', () => {
  const bytes = encodeV2pProximity({
    vruClass: VruClass.PEDESTRIAN,
    gpsValid: true,
    lowVisibility: false,
    isMoving: true,
    accuracyBucket: AccuracyBucket.M5_TO_15,
    ephemeralIdHex: '001122334455',
    latitude: 20.296059,
    longitude: 85.824539,
    headingDeg: 180,
    speedKmh: 5,
    txRssi1m: -61,
    seqNum: 1,
  });

  bytes[10] ^= 0xff; // Flip byte in latitude
  assert.equal(decodeBlePayload(bytes), null);
});

test('encodes and decodes 21-byte SOS_CRASH and SOS_CANCEL packets', () => {
  const sosBytes = encodeSosPacket({
    kind: 'sos_crash',
    vruClass: VruClass.TWO_WHEELER,
    severity: 7,
    triggerSource: SosTriggerSource.AUTO_DETECTOR,
    eventId: 0xabcdef12,
    crashLatitude: 13.0012345,
    crashLongitude: 80.2198765,
    ageSeconds: 185,
    hopCount: 2,
    peakG: 7.4,
    batteryPct: 37,
  });

  assert.equal(sosBytes.length, SOS_PACKET_BYTES);
  const decoded = decodeBlePayload(sosBytes);
  if (!decoded || decoded.kind !== 'sos_crash') {
    throw new Error('Expected decoded sos_crash packet');
  }
  assert.equal(decoded.eventId, 0xabcdef12);
  assert.equal(decoded.ageSeconds, 185);
  assert.equal(decoded.hopCount, 2);
  assert.equal(decoded.batteryPct, 37);
  assert.ok(Math.abs(decoded.peakG - 7.4) < 0.21);
  assert.ok(Math.abs(decoded.crashLatitude - 13.0012345) < 1e-6);

  const cancelBytes = encodeSosPacket({
    ...decoded,
    kind: 'sos_cancel',
  });
  const decodedCancel = decodeBlePayload(cancelBytes);
  if (!decodedCancel || decodedCancel.kind !== 'sos_cancel') {
    throw new Error('Expected decoded sos_cancel packet');
  }
  assert.equal(decodedCancel.eventId, 0xabcdef12);
});

test('crc16CcittFalse matches standard 123456789 check value 0x29B1', () => {
  const input = new TextEncoder().encode('123456789');
  assert.equal(crc16CcittFalse(input), 0x29b1);
});
