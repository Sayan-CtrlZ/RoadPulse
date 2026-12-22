import {
  AccuracyBucket,
  SosTriggerSource,
  VruClass,
  encodeSosPacket,
  encodeV2pProximity,
} from '../protocol/packet-codec.ts';
import type { VehiclePose } from '../engine/threat-engine.ts';

export interface SimPacketFrame {
  bytes: Uint8Array;
  rssiDbm: number;
  note: string;
}

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Offsets a GPS coordinate by (eastMeters, northMeters) so stage simulations produce real geographic telemetry.
 */
export function offsetLatLon(
  latDeg: number,
  lonDeg: number,
  eastMeters: number,
  northMeters: number
): { latitude: number; longitude: number } {
  const dLat = (northMeters / EARTH_RADIUS_M) * RAD_TO_DEG;
  const dLon =
    (eastMeters / (EARTH_RADIUS_M * Math.cos(latDeg * DEG_TO_RAD))) * RAD_TO_DEG;
  return {
    latitude: latDeg + dLat,
    longitude: lonDeg + dLon,
  };
}

export type DemoScenarioId =
  | 'HIGHWAY_TWO_WHEELER_AHEAD'
  | 'BLIND_INTERSECTION_CROSSING'
  | 'PARALLEL_ROAD_AND_BUS_FILTER'
  | 'DEADZONE_CRASH_DTN_RELAY';

export interface DemoScenarioMeta {
  id: DemoScenarioId;
  title: string;
  subtitle: string;
}

export const DEMO_SCENARIOS: DemoScenarioMeta[] = [
  {
    id: 'HIGHWAY_TWO_WHEELER_AHEAD',
    title: 'Night Two-Wheeler Ahead',
    subtitle: 'Unlit scooter at 30 km/h, approaching car at 72 km/h (85m -> 25m)',
  },
  {
    id: 'BLIND_INTERSECTION_CROSSING',
    title: 'Blind Junction Crossing',
    subtitle: 'Perpendicular cyclist entering rural T-junction within 3.8s CPA',
  },
  {
    id: 'PARALLEL_ROAD_AND_BUS_FILTER',
    title: 'Bus & Service-Road Suppression',
    subtitle: 'Co-traveler inside car/bus + parallel road pedestrian suppressed vs. real threat',
  },
  {
    id: 'DEADZONE_CRASH_DTN_RELAY',
    title: 'Dead-Zone Crash SOS Relay',
    subtitle: '21-byte SOS_CRASH captured offline (Hop 1) and queued for 4G/5G backhaul',
  },
];

/**
 * Generates realistic binary BLE packets (encoded through PacketCodec) at step `tick` (0..10).
 */
export function generateScenarioFrames(
  scenario: DemoScenarioId,
  car: VehiclePose,
  tick: number
): SimPacketFrame[] {
  const progress = Math.min(1, Math.max(0, tick / 10));

  if (scenario === 'HIGHWAY_TWO_WHEELER_AHEAD') {
    // Ahead along car heading, closing from 95m down to 22m
    const dist = 95 - progress * 73;
    const rad = (car.headingDeg * Math.PI) / 180;
    const pos = offsetLatLon(car.latitude, car.longitude, dist * Math.sin(rad), dist * Math.cos(rad));
    return [
      {
        bytes: encodeV2pProximity({
          vruClass: VruClass.TWO_WHEELER,
          gpsValid: true,
          lowVisibility: true,
          isMoving: true,
          accuracyBucket: AccuracyBucket.LT_5M,
          ephemeralIdHex: 'a1b2c3d4e501',
          latitude: pos.latitude,
          longitude: pos.longitude,
          headingDeg: car.headingDeg,
          speedKmh: 28,
          txRssi1m: -59,
          seqNum: tick & 0xff,
        }),
        rssiDbm: Math.round(-78 + progress * 16),
        note: `Two-wheeler closing at ${Math.round(dist)}m`,
      },
    ];
  }

  if (scenario === 'BLIND_INTERSECTION_CROSSING') {
    // Junction 42m north; pedestrian/cyclist coming from 32m west heading East
    const northOffset = 42 - progress * 20;
    const eastOffset = -28 + progress * 26;
    const pos = offsetLatLon(car.latitude, car.longitude, eastOffset, northOffset);
    return [
      {
        bytes: encodeV2pProximity({
          vruClass: VruClass.BICYCLE,
          gpsValid: true,
          lowVisibility: true,
          isMoving: true,
          accuracyBucket: AccuracyBucket.LT_5M,
          ephemeralIdHex: 'b2c3d4e5f602',
          latitude: pos.latitude,
          longitude: pos.longitude,
          headingDeg: (car.headingDeg + 90) % 360,
          speedKmh: 18,
          txRssi1m: -59,
          seqNum: tick & 0xff,
        }),
        rssiDbm: Math.round(-74 + progress * 12),
        note: 'Cyclist crossing perpendicular to blind junction',
      },
    ];
  }

  if (scenario === 'PARALLEL_ROAD_AND_BUS_FILTER') {
    const coPos = offsetLatLon(car.latitude, car.longitude, 1.5, 2.0);
    const serviceRoadPos = offsetLatLon(car.latitude, car.longitude, 24.0, 48.0);
    const realPedPos = offsetLatLon(car.latitude, car.longitude, -1.5, 34.0 - progress * 14);
    return [
      {
        bytes: encodeV2pProximity({
          vruClass: VruClass.PEDESTRIAN,
          gpsValid: true,
          lowVisibility: true,
          isMoving: true,
          accuracyBucket: AccuracyBucket.LT_5M,
          ephemeralIdHex: '111122223301',
          latitude: coPos.latitude,
          longitude: coPos.longitude,
          headingDeg: car.headingDeg,
          speedKmh: Math.round(car.speedMs * 3.6),
          txRssi1m: -59,
          seqNum: tick & 0xff,
        }),
        rssiDbm: -45,
        note: 'Bus/car passenger (co-traveler -> suppressed)',
      },
      {
        bytes: encodeV2pProximity({
          vruClass: VruClass.PEDESTRIAN,
          gpsValid: true,
          lowVisibility: true,
          isMoving: true,
          accuracyBucket: AccuracyBucket.LT_5M,
          ephemeralIdHex: '111122223302',
          latitude: serviceRoadPos.latitude,
          longitude: serviceRoadPos.longitude,
          headingDeg: 0,
          speedKmh: 4,
          txRssi1m: -59,
          seqNum: tick & 0xff,
        }),
        rssiDbm: -75,
        note: 'Parallel service road 24m lateral -> suppressed',
      },
      {
        bytes: encodeV2pProximity({
          vruClass: VruClass.PEDESTRIAN,
          gpsValid: true,
          lowVisibility: true,
          isMoving: true,
          accuracyBucket: AccuracyBucket.LT_5M,
          ephemeralIdHex: '111122223303',
          latitude: realPedPos.latitude,
          longitude: realPedPos.longitude,
          headingDeg: 180,
          speedKmh: 5,
          txRssi1m: -59,
          seqNum: tick & 0xff,
        }),
        rssiDbm: -64,
        note: 'Pedestrian in carriageway ahead -> ALERT',
      },
    ];
  }

  // DEADZONE_CRASH_DTN_RELAY
  const crashPos = offsetLatLon(car.latitude, car.longitude, 3.0, 55.0);
  return [
    {
      bytes: encodeSosPacket({
        kind: 'sos_crash',
        vruClass: VruClass.TWO_WHEELER,
        severity: 6,
        triggerSource: SosTriggerSource.AUTO_DETECTOR,
        eventId: 0x2027a1b2,
        crashLatitude: crashPos.latitude,
        crashLongitude: crashPos.longitude,
        ageSeconds: 42 + tick * 2,
        hopCount: 0,
        peakG: 6.4,
        batteryPct: 48,
      }),
      rssiDbm: -68,
      note: 'Offline SOS_CRASH (Hop 0 -> Hop 1 carried by vehicle)',
    },
  ];
}
