import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AccuracyBucket,
  VruClass,
  type V2pProximityPacket,
  type VruClassValue,
} from '../protocol/packet-codec.ts';
import { loadMeshRuntimeConfig } from '../config/mesh-config.ts';
import { offsetLatLon } from '../mesh/simulation-scenarios.ts';
import { ThreatEngine, type VehiclePose } from './threat-engine.ts';

function makeBeacon(
  ephemeralIdHex: string,
  lat: number,
  lon: number,
  headingDeg: number,
  speedKmh: number,
  vruClass: VruClassValue = VruClass.TWO_WHEELER
): V2pProximityPacket {
  return {
    kind: 'proximity',
    vruClass,
    gpsValid: true,
    lowVisibility: true,
    isMoving: speedKmh > 3,
    accuracyBucket: AccuracyBucket.LT_5M,
    ephemeralIdHex,
    latitude: lat,
    longitude: lon,
    headingDeg,
    speedKmh,
    txRssi1m: -59,
    seqNum: 1,
  };
}

const CAR: VehiclePose = {
  latitude: 12.9915,
  longitude: 80.2336,
  speedMs: 20.0, // 72 km/h heading North
  headingDeg: 0,
};

test('triggers urgent forward alert for slower two-wheeler 45m ahead', () => {
  const engine = new ThreatEngine();
  const ahead = offsetLatLon(CAR.latitude, CAR.longitude, 1.0, 45.0);
  const res = engine.evaluate(CAR, {
    packet: makeBeacon('aaa111222333', ahead.latitude, ahead.longitude, 0, 25),
    rssiDbm: -72,
    timestampMs: 1000,
  });

  assert.equal(res.tier, 'URGENT');
  assert.equal(res.matchType, 'FORWARD_CONE');
  assert.equal(res.shouldSpeak, true);
  assert.equal(res.logNearMiss, true);
  assert.ok(res.ttcSeconds !== null && res.ttcSeconds < 4.0);
});

test('suppresses pedestrians on parallel service roads outside 12m lateral corridor', () => {
  const engine = new ThreatEngine();
  const parallel = offsetLatLon(CAR.latitude, CAR.longitude, 24.0, 60.0);
  const res = engine.evaluate(CAR, {
    packet: makeBeacon('bbb111222333', parallel.latitude, parallel.longitude, 0, 5, VruClass.PEDESTRIAN),
    rssiDbm: -76,
    timestampMs: 1000,
  });

  assert.equal(res.tier, 'NONE');
  assert.equal(res.matchType, 'SUPPRESSED_OUT_OF_CORRIDOR');
});

test('suppresses bus/car co-travelers moving at matching speed and heading', () => {
  const engine = new ThreatEngine();
  const passenger = offsetLatLon(CAR.latitude, CAR.longitude, 1.0, 2.0);
  const pkt = makeBeacon('ccc111222333', passenger.latitude, passenger.longitude, 0, 72, VruClass.PEDESTRIAN);

  engine.evaluate(CAR, { packet: pkt, rssiDbm: -45, timestampMs: 1000 });
  const suppressed = engine.evaluate(CAR, { packet: pkt, rssiDbm: -45, timestampMs: 3200 });

  assert.equal(suppressed.tier, 'NONE');
  assert.equal(suppressed.matchType, 'SUPPRESSED_COTRAVELER');
});

test('detects blind perpendicular intersection CPA threat', () => {
  const engine = new ThreatEngine();
  // Car moving North at 18 m/s (3s to reach +54m North).
  // Cyclist at (-18m East, +54m North) moving East at 6 m/s (3s to reach x=0m)!
  const crossing = offsetLatLon(CAR.latitude, CAR.longitude, -18.0, 54.0);
  const res = engine.evaluate(
    { ...CAR, speedMs: 18.0 },
    {
      packet: makeBeacon('ddd111222333', crossing.latitude, crossing.longitude, 90, 21.6, VruClass.BICYCLE),
      rssiDbm: -74,
      timestampMs: 1000,
    }
  );

  assert.equal(res.tier, 'URGENT');
  assert.equal(res.matchType, 'INTERSECTION_CPA');
  assert.equal(res.shouldSpeak, true);
});

test('warns about pedestrian ahead even at 0 km/h when minClosingSpeedKmh is 0', () => {
  const engine = new ThreatEngine({
    minClosingSpeedKmh: 0,
    forwardAlertRangeM: 80,
    speakAdvisoryInLowVis: true,
    ttsCooldownMs: 4500,
  });
  const stoppedBike: VehiclePose = {
    latitude: CAR.latitude,
    longitude: CAR.longitude,
    speedMs: 0,
    headingDeg: 0,
  };
  const pedAhead = offsetLatLon(CAR.latitude, CAR.longitude, 0.5, 25.0);
  const res = engine.evaluate(stoppedBike, {
    packet: makeBeacon('eee111222333', pedAhead.latitude, pedAhead.longitude, 0, 0, VruClass.PEDESTRIAN),
    rssiDbm: -70,
    timestampMs: 1000,
    receiverLowVisibility: true,
  });

  assert.equal(res.tier, 'ADVISORY');
  assert.equal(res.matchType, 'FORWARD_CONE');
  assert.equal(res.shouldSpeak, true);
  assert.equal(res.voicePrompt, 'Pedestrian 25 meters ahead');
  assert.equal(res.ttcSeconds, null);

  // Escalates to URGENT within 12m even while creeping at 1.8 km/h (0.5 m/s)
  const veryClose = offsetLatLon(CAR.latitude, CAR.longitude, 0.5, 8.0);
  const urgent = engine.evaluate(
    { ...stoppedBike, speedMs: 0.5 },
    {
      packet: makeBeacon('eee111222333', veryClose.latitude, veryClose.longitude, 0, 0, VruClass.PEDESTRIAN),
      rssiDbm: -60,
      timestampMs: 3000,
      receiverLowVisibility: true,
    }
  );
  assert.equal(urgent.tier, 'URGENT');
  assert.equal(urgent.shouldSpeak, true);
  assert.equal(urgent.voicePrompt, 'Caution! Pedestrian 8 meters ahead');
});

test('respects higher dynamic minClosingSpeedKmh threshold by suppressing slow speeds', () => {
  const engine = new ThreatEngine({ minClosingSpeedKmh: 8.0 });
  const slowBike: VehiclePose = {
    latitude: CAR.latitude,
    longitude: CAR.longitude,
    speedMs: 1.0, // 3.6 km/h < 8.0 km/h threshold
    headingDeg: 0,
  };
  const pedAhead = offsetLatLon(CAR.latitude, CAR.longitude, 0, 25.0);
  const res = engine.evaluate(slowBike, {
    packet: makeBeacon('fff111222333', pedAhead.latitude, pedAhead.longitude, 0, 0, VruClass.PEDESTRIAN),
    rssiDbm: -70,
    timestampMs: 1000,
  });

  assert.equal(res.tier, 'NONE');
  assert.equal(res.matchType, 'SUPPRESSED_OUT_OF_CORRIDOR');
});

test('triggers RSSI fallback alert at 0 km/h when minClosingSpeedKmh is 0 and pedestrian lacks GPS', () => {
  const engine = new ThreatEngine({ minClosingSpeedKmh: 0 });
  const stoppedBike: VehiclePose = { ...CAR, speedMs: 0 };
  const noGpsPed: V2pProximityPacket = {
    ...makeBeacon('999111222333', 0, 0, 0, 0, VruClass.PEDESTRIAN),
    gpsValid: false,
  };
  const res = engine.evaluate(stoppedBike, {
    packet: noGpsPed,
    rssiDbm: -75,
    timestampMs: 1000,
  });

  assert.equal(res.tier, 'ADVISORY');
  assert.equal(res.matchType, 'RSSI_FALLBACK');
  assert.equal(res.shouldSpeak, true);
});

test('loads dynamic thresholds from EXPO_PUBLIC_* environment variables', () => {
  const prevMin = process.env.EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH;
  const prevRange = process.env.EXPO_PUBLIC_FORWARD_ALERT_RANGE_M;
  const prevSpeak = process.env.EXPO_PUBLIC_SPEAK_ADVISORY_IN_LOW_VIS;
  try {
    process.env.EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH = '3.5';
    process.env.EXPO_PUBLIC_FORWARD_ALERT_RANGE_M = '65';
    process.env.EXPO_PUBLIC_SPEAK_ADVISORY_IN_LOW_VIS = 'false';

    const cfg = loadMeshRuntimeConfig();
    assert.equal(cfg.minClosingSpeedKmh, 3.5);
    assert.equal(cfg.forwardAlertRangeM, 65);
    assert.equal(cfg.speakAdvisoryInLowVis, false);
  } finally {
    if (prevMin === undefined) delete process.env.EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH;
    else process.env.EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH = prevMin;
    if (prevRange === undefined) delete process.env.EXPO_PUBLIC_FORWARD_ALERT_RANGE_M;
    else process.env.EXPO_PUBLIC_FORWARD_ALERT_RANGE_M = prevRange;
    if (prevSpeak === undefined) delete process.env.EXPO_PUBLIC_SPEAK_ADVISORY_IN_LOW_VIS;
    else process.env.EXPO_PUBLIC_SPEAK_ADVISORY_IN_LOW_VIS = prevSpeak;
  }
});

test('falls back to RSSI alert when indoor GPS accuracy is >40m (INVALID_OR_GT_40)', () => {
  const engine = new ThreatEngine({ minClosingSpeedKmh: 0 });
  const stoppedBike: VehiclePose = { ...CAR, speedMs: 0 };
  const coarseIndoorPed: V2pProximityPacket = {
    // Coarse network fix 500m away even though phone is physically nearby over BLE
    ...makeBeacon('777111222333', CAR.latitude + 0.005, CAR.longitude + 0.005, 0, 0, VruClass.PEDESTRIAN),
    gpsValid: true,
    accuracyBucket: AccuracyBucket.INVALID_OR_GT_40,
  };
  const res = engine.evaluate(stoppedBike, {
    packet: coarseIndoorPed,
    rssiDbm: -64,
    timestampMs: 1000,
    receiverGpsValid: true,
  });

  assert.equal(res.matchType, 'RSSI_FALLBACK');
  assert.equal(res.tier, 'URGENT');
  assert.equal(res.shouldSpeak, true);
});

test('keeps urgent alert when GPS grid quantization puts pedestrian in same <5m cell', () => {
  const engine = new ThreatEngine({ minClosingSpeedKmh: 0 });
  const stoppedBike: VehiclePose = { ...CAR, speedMs: 0 };
  const sameCellPed = makeBeacon(
    '888111222333',
    CAR.latitude,
    CAR.longitude,
    0,
    0,
    VruClass.PEDESTRIAN
  );
  const res = engine.evaluate(stoppedBike, {
    packet: sameCellPed,
    rssiDbm: -60,
    timestampMs: 1000,
    receiverLowVisibility: true,
    receiverGpsValid: true,
  });

  assert.equal(res.matchType, 'FORWARD_CONE');
  assert.equal(res.tier, 'URGENT');
  assert.equal(res.shouldSpeak, true);
  assert.equal(res.voicePrompt, 'Caution! Pedestrian 1 meter ahead');
});
