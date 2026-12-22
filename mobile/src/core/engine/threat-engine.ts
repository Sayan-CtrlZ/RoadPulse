import { MESH_RUNTIME_CONFIG } from '../config/mesh-config.ts';
import {
  AccuracyBucket,
  type V2pProximityPacket,
  type VruClassValue,
  vruClassLabel,
} from '../protocol/packet-codec.ts';

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export interface VehiclePose {
  latitude: number;
  longitude: number;
  speedMs: number;
  /** Compass heading in degrees (0=North, 90=East) */
  headingDeg: number;
}

export interface ObservedBeacon {
  packet: V2pProximityPacket;
  rssiDbm: number;
  timestampMs: number;
  receiverLowVisibility?: boolean;
  /** False when the receiving phone has no fix or >40m coarse network accuracy */
  receiverGpsValid?: boolean;
}

export type ThreatTier = 'NONE' | 'ADVISORY' | 'URGENT';
export type ThreatMatchType =
  | 'FORWARD_CONE'
  | 'INTERSECTION_CPA'
  | 'RSSI_FALLBACK'
  | 'SUPPRESSED_COTRAVELER'
  | 'SUPPRESSED_OUT_OF_CORRIDOR';

export interface ThreatAssessment {
  ephemeralIdHex: string;
  vruClass: VruClassValue;
  label: string;
  tier: ThreatTier;
  matchType: ThreatMatchType;
  distanceMeters: number;
  longitudinalMeters: number | null;
  lateralMeters: number | null;
  coneAngleDeg: number | null;
  closingSpeedMs: number | null;
  ttcSeconds: number | null;
  /** True when TTS voice alert should fire now (respects 6s cooldown) */
  shouldSpeak: boolean;
  voicePrompt: string | null;
  /** True when urgent near-miss should be logged anonymously for PostGIS blackspot heatmap */
  logNearMiss: boolean;
}

interface TrackedState {
  lastSeenMs: number;
  firstCoTravelerMs: number | null;
  smoothedRssi: number;
  prevSmoothedRssi: number;
  prevRssiMs: number;
  lastSpokenMs: number;
  lastSpokenTtc: number | null;
  lastSpokenTier: ThreatTier | null;
  lastSpokenDistanceM: number | null;
}

export interface ThreatEngineOptions {
  /** Minimum closing speed in km/h (0 enables stationary / near-zero speed forward detection) */
  minClosingSpeedKmh?: number;
  /** Max detection radius in meters */
  maxDetectionRangeM?: number;
  /** Forward cone awareness radius in meters for low-speed / 0 km/h checks */
  forwardAlertRangeM?: number;
  /** Speak distance updates for ADVISORY alerts when low-visibility/winter mode is active */
  speakAdvisoryInLowVis?: boolean;
  /** Cooldown between spoken alerts per target in ms */
  ttsCooldownMs?: number;
}

const BEACON_TTL_MS = 5_000;
const CO_TRAVELER_HOLD_MS = 2_000;
const MAX_CONE_DEG = 30.0;
const MAX_LATERAL_CORRIDOR_M = 12.0;
const CLOSE_PROXIMITY_URGENT_M = 12.0;

/**
 * Stateful V2P Driver Threat Engine:
 * - Suppresses bus/car co-travelers
 * - Applies +-30 deg forward cone + +-12m lateral corridor filter
 * - Supports dynamic minimum closing speed down to 0 km/h (via .env)
 * - Computes closing speed, Time-to-Collision (TTC), and Blind-Intersection CPA
 * - Falls back to smoothed RSSI proximity/closing-rate when VRU GPS is unavailable
 */
export class ThreatEngine {
  private tracks = new Map<string, TrackedState>();
  private readonly minClosingSpeedMs: number;
  private readonly maxDetectionRangeM: number;
  private readonly forwardAlertRangeM: number;
  private readonly speakAdvisoryInLowVis: boolean;
  private readonly ttsCooldownMs: number;

  constructor(options: ThreatEngineOptions = {}) {
    const minKmh = options.minClosingSpeedKmh ?? MESH_RUNTIME_CONFIG.minClosingSpeedKmh;
    this.minClosingSpeedMs = Math.max(0, minKmh / 3.6);
    this.maxDetectionRangeM =
      options.maxDetectionRangeM ?? MESH_RUNTIME_CONFIG.maxDetectionRangeM;
    this.forwardAlertRangeM = Math.min(
      this.maxDetectionRangeM,
      options.forwardAlertRangeM ?? MESH_RUNTIME_CONFIG.forwardAlertRangeM
    );
    this.speakAdvisoryInLowVis =
      options.speakAdvisoryInLowVis ?? MESH_RUNTIME_CONFIG.speakAdvisoryInLowVis;
    this.ttsCooldownMs =
      options.ttsCooldownMs ?? MESH_RUNTIME_CONFIG.ttsCooldownMs;
  }

  clear(): void {
    this.tracks.clear();
  }

  pruneExpired(nowMs: number): void {
    for (const [id, st] of this.tracks.entries()) {
      if (nowMs - st.lastSeenMs > BEACON_TTL_MS) {
        this.tracks.delete(id);
      }
    }
  }

  evaluate(
    car: VehiclePose,
    obs: ObservedBeacon
  ): ThreatAssessment {
    this.pruneExpired(obs.timestampMs);

    const id = obs.packet.ephemeralIdHex;
    const now = obs.timestampMs;
    const prev = this.tracks.get(id);

    const alpha = 0.35;
    const smoothedRssi = prev
      ? alpha * obs.rssiDbm + (1 - alpha) * prev.smoothedRssi
      : obs.rssiDbm;

    const rssiRateDbPerSec =
      prev && now > prev.prevRssiMs
        ? (smoothedRssi - prev.prevSmoothedRssi) / ((now - prev.prevRssiMs) / 1000)
        : 0;

    const track: TrackedState = prev ?? {
      lastSeenMs: now,
      firstCoTravelerMs: null,
      smoothedRssi,
      prevSmoothedRssi: smoothedRssi,
      prevRssiMs: now,
      lastSpokenMs: -Infinity,
      lastSpokenTtc: null,
      lastSpokenTier: null,
      lastSpokenDistanceM: null,
    };
    track.lastSeenMs = now;
    track.prevSmoothedRssi = track.smoothedRssi;
    track.prevRssiMs = now;
    track.smoothedRssi = smoothedRssi;
    this.tracks.set(id, track);

    const label = vruClassLabel(obs.packet.vruClass);

    const packetHasUsableGps =
      obs.packet.gpsValid &&
      obs.packet.accuracyBucket !== AccuracyBucket.INVALID_OR_GT_40;
    const receiverHasUsableGps = obs.receiverGpsValid ?? true;

    // Fallback path when VRU or receiver lacks usable (<40m) GPS (or GPS-less hardware tag)
    if (!packetHasUsableGps || !receiverHasUsableGps) {
      const pathLossN = 2.4;
      const distEst = Math.pow(10, (obs.packet.txRssi1m - smoothedRssi) / (10 * pathLossN));
      const speedOk = car.speedMs >= Math.max(0, this.minClosingSpeedMs);
      const rssiApproaching =
        this.minClosingSpeedMs <= 0.1
          ? distEst <= 25
          : distEst <= 35 && rssiRateDbPerSec >= 1.5 && car.speedMs >= Math.max(3.0, this.minClosingSpeedMs);
      const roundedDist = Math.max(1, Math.round(distEst));
      const tier: ThreatTier =
        speedOk && rssiApproaching
          ? this.minClosingSpeedMs <= 0.1 && roundedDist <= 3
            ? 'URGENT'
            : 'ADVISORY'
          : 'NONE';
      const cooldownExpired = now - track.lastSpokenMs >= this.ttsCooldownMs;
      const escalatedToUrgent = tier === 'URGENT' && track.lastSpokenTier !== 'URGENT';
      const shouldSpeak = tier !== 'NONE' && (cooldownExpired || escalatedToUrgent);
      if (shouldSpeak) {
        track.lastSpokenMs = now;
        track.lastSpokenTier = tier;
        track.lastSpokenDistanceM = roundedDist;
      }
      const unit = roundedDist === 1 ? 'meter' : 'meters';

      return {
        ephemeralIdHex: id,
        vruClass: obs.packet.vruClass,
        label,
        tier,
        matchType: 'RSSI_FALLBACK',
        distanceMeters: roundedDist,
        longitudinalMeters: null,
        lateralMeters: null,
        coneAngleDeg: null,
        closingSpeedMs: null,
        ttcSeconds: null,
        shouldSpeak,
        voicePrompt: shouldSpeak
          ? tier === 'URGENT'
            ? `Caution! ${label} approximately ${roundedDist} ${unit} nearby`
            : `${label} approximately ${roundedDist} ${unit} nearby`
          : null,
        logNearMiss: false,
      };
    }

    // Local tangent plane projection (meters)
    const latC = car.latitude * DEG_TO_RAD;
    const lonC = car.longitude * DEG_TO_RAD;
    const latV = obs.packet.latitude * DEG_TO_RAD;
    const lonV = obs.packet.longitude * DEG_TO_RAD;

    const dE = EARTH_RADIUS_M * (lonV - lonC) * Math.cos((latC + latV) / 2);
    const dN = EARTH_RADIUS_M * (latV - latC);
    const dist = Math.hypot(dE, dN);

    const betaC = car.headingDeg * DEG_TO_RAD;
    const fE = Math.sin(betaC);
    const fN = Math.cos(betaC);
    const rE = Math.cos(betaC);
    const rN = -Math.sin(betaC);

    const lowSpeedMode = this.minClosingSpeedMs <= 0.5;
    const minClosingGate = this.minClosingSpeedMs === 0 ? -0.5 : this.minClosingSpeedMs;
    // 5.5m GPS grid quantization collapses <5m separation to dE=0, dN=0 (dLong=0); keep alert active at low speed.
    const sameGridCellClose = dist < 6.0 && lowSpeedMode;

    const dLong = dE * fE + dN * fN;
    const dLat = dE * rE + dN * rN;
    const coneAngleDeg =
      dLong > 0.1
        ? Math.atan2(Math.abs(dLat), dLong) * RAD_TO_DEG
        : sameGridCellClose
          ? 0
          : 180;

    const vruSpeedMs = (obs.packet.speedKmh ?? 0) / 3.6;
    const vruBearingRad = (obs.packet.headingDeg ?? car.headingDeg) * DEG_TO_RAD;

    // Co-traveler / bus passenger suppression
    const speedDiff = Math.abs(car.speedMs - vruSpeedMs);
    const headingDiff = Math.abs(
      ((car.headingDeg - (obs.packet.headingDeg ?? car.headingDeg) + 540) % 360) - 180
    );
    const looksLikeCoTraveler =
      dist < 10.0 &&
      speedDiff < 1.5 &&
      (obs.packet.headingDeg == null || headingDiff < 15.0) &&
      car.speedMs >= 3.0;

    if (looksLikeCoTraveler) {
      if (track.firstCoTravelerMs === null) {
        track.firstCoTravelerMs = now;
      }
      if (now - track.firstCoTravelerMs >= CO_TRAVELER_HOLD_MS) {
        return {
          ephemeralIdHex: id,
          vruClass: obs.packet.vruClass,
          label,
          tier: 'NONE',
          matchType: 'SUPPRESSED_COTRAVELER',
          distanceMeters: Math.round(dist),
          longitudinalMeters: dLong,
          lateralMeters: dLat,
          coneAngleDeg,
          closingSpeedMs: 0,
          ttcSeconds: null,
          shouldSpeak: false,
          voicePrompt: null,
          logNearMiss: false,
        };
      }
    } else {
      track.firstCoTravelerMs = null;
    }

    // Relative velocity: v_rel = v_car - v_vru
    const vCarE = car.speedMs * Math.sin(betaC);
    const vCarN = car.speedMs * Math.cos(betaC);
    const vVruE = vruSpeedMs * Math.sin(vruBearingRad);
    const vVruN = vruSpeedMs * Math.cos(vruBearingRad);
    const vRelE = vCarE - vVruE;
    const vRelN = vCarN - vVruN;
    const vRelSq = vRelE * vRelE + vRelN * vRelN;

    const closingSpeed = dist > 0.01 ? (dE * vRelE + dN * vRelN) / dist : 0;

    // 1. Forward Cone + Lateral Corridor match
    // When minClosingSpeedMs == 0, allow stationary/near-zero speeds (closingSpeed >= -0.5 m/s)
    // so riders stopped or creeping in fog still detect pedestrians directly ahead.
    const inForwardGeometry =
      sameGridCellClose ||
      (dLong > 0 &&
        dist <= this.maxDetectionRangeM &&
        coneAngleDeg <= MAX_CONE_DEG &&
        Math.abs(dLat) <= MAX_LATERAL_CORRIDOR_M);
    const inForwardCone = inForwardGeometry && closingSpeed >= minClosingGate;

    // 2. Blind-Intersection Closest Point of Approach (CPA) match
    let tCpa = Infinity;
    let dCpa = Infinity;
    if (vRelSq > 1.0) {
      tCpa = (dE * vRelE + dN * vRelN) / vRelSq;
      if (tCpa >= 0 && tCpa <= 5.0) {
        const missE = dE - vRelE * tCpa;
        const missN = dN - vRelN * tCpa;
        dCpa = Math.hypot(missE, missN);
      }
    }
    const intersectionHit =
      car.speedMs >= Math.max(5.0, this.minClosingSpeedMs) &&
      dist <= this.maxDetectionRangeM &&
      tCpa >= 0 &&
      tCpa <= 5.0 &&
      dCpa <= 8.0 &&
      dLong > -4.0;

    if (!inForwardCone && !intersectionHit) {
      return {
        ephemeralIdHex: id,
        vruClass: obs.packet.vruClass,
        label,
        tier: 'NONE',
        matchType: 'SUPPRESSED_OUT_OF_CORRIDOR',
        distanceMeters: Math.round(dist),
        longitudinalMeters: dLong,
        lateralMeters: dLat,
        coneAngleDeg,
        closingSpeedMs: closingSpeed,
        ttcSeconds: null,
        shouldSpeak: false,
        voicePrompt: null,
        logNearMiss: false,
      };
    }

    const ttc: number | null = inForwardCone
      ? closingSpeed > 0.1
        ? dist / closingSpeed
        : null
      : tCpa;

    const matchType: ThreatMatchType = inForwardCone
      ? 'FORWARD_CONE'
      : 'INTERSECTION_CPA';

    let tier: ThreatTier = 'NONE';
    if (
      (ttc !== null && ttc < 4.0) ||
      intersectionHit ||
      (lowSpeedMode && dist <= CLOSE_PROXIMITY_URGENT_M)
    ) {
      tier = 'URGENT';
    } else if (
      (ttc !== null && ttc < 8.5) ||
      (lowSpeedMode && dist <= this.forwardAlertRangeM)
    ) {
      tier = 'ADVISORY';
    }

    if (tier === 'NONE') {
      return {
        ephemeralIdHex: id,
        vruClass: obs.packet.vruClass,
        label,
        tier: 'NONE',
        matchType: 'SUPPRESSED_OUT_OF_CORRIDOR',
        distanceMeters: Math.round(dist),
        longitudinalMeters: dLong,
        lateralMeters: dLat,
        coneAngleDeg,
        closingSpeedMs: closingSpeed,
        ttcSeconds: ttc !== null ? Number(ttc.toFixed(1)) : null,
        shouldSpeak: false,
        voicePrompt: null,
        logNearMiss: false,
      };
    }

    const roundedDist = dist < 10 ? Math.max(1, Math.round(dist)) : Math.max(5, Math.round(dist / 5) * 5);
    const cooldownExpired = now - track.lastSpokenMs >= this.ttsCooldownMs;
    const ttcDroppedSharply =
      ttc !== null && track.lastSpokenTtc != null && ttc <= track.lastSpokenTtc * 0.5;
    const escalatedToUrgent =
      tier === 'URGENT' && track.lastSpokenTier !== 'URGENT';
    const distanceClosedSignificantly =
      track.lastSpokenDistanceM != null && roundedDist <= track.lastSpokenDistanceM - 15;
    const allowAdvisorySpeech =
      this.speakAdvisoryInLowVis &&
      (obs.packet.lowVisibility || Boolean(obs.receiverLowVisibility));
    const tierEligibleForSpeech =
      tier === 'URGENT' || (tier === 'ADVISORY' && allowAdvisorySpeech);
    const shouldSpeak =
      tierEligibleForSpeech &&
      (cooldownExpired || ttcDroppedSharply || escalatedToUrgent || distanceClosedSignificantly);

    if (shouldSpeak) {
      track.lastSpokenMs = now;
      track.lastSpokenTtc = ttc;
      track.lastSpokenTier = tier;
      track.lastSpokenDistanceM = roundedDist;
    }

    const unit = roundedDist === 1 ? 'meter' : 'meters';
    const voicePrompt = shouldSpeak
      ? matchType === 'INTERSECTION_CPA'
        ? `Caution! ${label} crossing ahead`
        : tier === 'URGENT'
          ? `Caution! ${label} ${roundedDist} ${unit} ahead`
          : `${label} ${roundedDist} ${unit} ahead`
      : null;

    return {
      ephemeralIdHex: id,
      vruClass: obs.packet.vruClass,
      label,
      tier,
      matchType,
      distanceMeters: Math.round(dist),
      longitudinalMeters: dLong,
      lateralMeters: dLat,
      coneAngleDeg,
      closingSpeedMs: closingSpeed,
      ttcSeconds: ttc !== null ? Number(ttc.toFixed(1)) : null,
      shouldSpeak,
      voicePrompt,
      logNearMiss: tier === 'URGENT' && ttc !== null && ttc < 3.5,
    };
  }
}
