import { MESH_RUNTIME_CONFIG } from '../config/mesh-config.ts';

export type CrashState =
  | 'DISARMED'
  | 'ARMED'
  | 'VERIFYING_STILLNESS'
  | 'COUNTDOWN'
  | 'SOS_ACTIVE'
  | 'CANCELED';

export interface CrashSample {
  /** Monotonic timestamp in milliseconds */
  timestampMs: number;
  /** Total acceleration magnitude in Gs (e.g. 1.0 at rest) */
  accelMagnitudeG: number;
  /** Current GPS speed in m/s */
  speedMs: number;
  /** Steps detected since last sample */
  stepsDelta: number;
  /** Orientation change since impact in degrees */
  orientationDeltaDeg?: number;
}

export interface CrashDetectorStatus {
  state: CrashState;
  armed: boolean;
  countdownRemainingSec: number;
  peakG: number;
  cancelReason: string | null;
}

const SPEED_HISTORY_WINDOW_MS = 10_000;
const SUSTAINED_G_THRESHOLD = 4.5;
const SPIKE_G_THRESHOLD = 6.5;
const SPEED_DROP_THRESHOLD_MS = 4.0;
const STILLNESS_WINDOW_MS = 8_000;
const CANCEL_COUNTDOWN_MS = 15_000;

/**
 * 4-Gate Crash Detector:
 * 1) Pre-impact speed >= configured threshold (default 20 km/h) in trailing 10s
 * 2) Sustained >4.5G across >=2 samples (>=20ms) OR >6.5G + rapid >14.4 km/h speed drop
 * 3) 8-second post-impact stillness verification (speed < 1.5 m/s, 0 steps)
 * 4) 15-second audible cancel countdown before broadcasting SOS_CRASH
 */
export class CrashDetector {
  private readonly armSpeedThresholdMs: number;
  private state: CrashState = 'DISARMED';
  private speedHistory: { t: number; v: number }[] = [];
  private consecutiveHighGSamples = 0;
  private peakG = 0;
  private impactTimestampMs = 0;
  private preImpactMaxSpeedMs = 0;
  private stillnessSteps = 0;
  private countdownStartMs = 0;
  private cancelReason: string | null = null;

  constructor(armSpeedKmh: number = MESH_RUNTIME_CONFIG.crashArmSpeedKmh) {
    this.armSpeedThresholdMs = Math.max(0, armSpeedKmh / 3.6);
  }

  reset(): void {
    this.state = 'DISARMED';
    this.speedHistory = [];
    this.consecutiveHighGSamples = 0;
    this.peakG = 0;
    this.impactTimestampMs = 0;
    this.preImpactMaxSpeedMs = 0;
    this.stillnessSteps = 0;
    this.countdownStartMs = 0;
    this.cancelReason = null;
  }

  /**
   * Used for manual SOS panic button or hackathon stage demo trigger.
   */
  triggerImmediateCountdown(nowMs: number, simulatedPeakG = 5.5): CrashDetectorStatus {
    this.peakG = simulatedPeakG;
    this.countdownStartMs = nowMs;
    this.state = 'COUNTDOWN';
    this.cancelReason = null;
    return this.getStatus(nowMs);
  }

  cancel(nowMs: number): CrashDetectorStatus {
    if (this.state === 'VERIFYING_STILLNESS' || this.state === 'COUNTDOWN' || this.state === 'SOS_ACTIVE') {
      this.state = 'CANCELED';
      this.cancelReason = 'User canceled';
    }
    return this.getStatus(nowMs);
  }

  update(sample: CrashSample): CrashDetectorStatus {
    const t = sample.timestampMs;

    // Maintain 10s speed history
    this.speedHistory.push({ t, v: sample.speedMs });
    while (this.speedHistory.length > 0 && t - this.speedHistory[0].t > SPEED_HISTORY_WINDOW_MS) {
      this.speedHistory.shift();
    }
    const maxRecentSpeed = this.speedHistory.reduce((m, item) => Math.max(m, item.v), 0);

    if (this.state === 'DISARMED' || this.state === 'ARMED') {
      if (maxRecentSpeed >= this.armSpeedThresholdMs) {
        this.state = 'ARMED';
      } else {
        this.state = 'DISARMED';
        this.consecutiveHighGSamples = 0;
        return this.getStatus(t);
      }

      // Gate 2: Sustained high-G OR spike + sudden deceleration
      if (sample.accelMagnitudeG >= SUSTAINED_G_THRESHOLD) {
        this.consecutiveHighGSamples += 1;
        this.peakG = Math.max(this.peakG, sample.accelMagnitudeG);
      } else {
        this.consecutiveHighGSamples = 0;
      }

      const sustainedHit = this.consecutiveHighGSamples >= 2;
      const spikePlusDecel =
        sample.accelMagnitudeG >= SPIKE_G_THRESHOLD &&
        maxRecentSpeed - sample.speedMs >= SPEED_DROP_THRESHOLD_MS;

      if (sustainedHit || spikePlusDecel) {
        this.state = 'VERIFYING_STILLNESS';
        this.impactTimestampMs = t;
        this.preImpactMaxSpeedMs = maxRecentSpeed;
        this.stillnessSteps = 0;
        this.cancelReason = null;
      }
      return this.getStatus(t);
    }

    if (this.state === 'VERIFYING_STILLNESS') {
      this.stillnessSteps += sample.stepsDelta;
      this.peakG = Math.max(this.peakG, sample.accelMagnitudeG);

      // Disarm if user keeps moving fast or stands up & walks away
      if (sample.speedMs >= 3.0 && t - this.impactTimestampMs > 2000) {
        this.state = 'ARMED';
        this.cancelReason = 'Auto-disarmed: vehicle still moving';
        this.consecutiveHighGSamples = 0;
        return this.getStatus(t);
      }
      if (this.stillnessSteps >= 3) {
        this.state = 'ARMED';
        this.cancelReason = 'Auto-disarmed: walking cadence detected';
        this.consecutiveHighGSamples = 0;
        return this.getStatus(t);
      }

      if (t - this.impactTimestampMs >= STILLNESS_WINDOW_MS) {
        if (sample.speedMs < 1.5 && this.preImpactMaxSpeedMs >= this.armSpeedThresholdMs) {
          this.state = 'COUNTDOWN';
          this.countdownStartMs = t;
        } else {
          this.state = 'ARMED';
          this.cancelReason = 'Auto-disarmed: post-impact motion';
        }
      }
      return this.getStatus(t);
    }

    if (this.state === 'COUNTDOWN') {
      if (t - this.countdownStartMs >= CANCEL_COUNTDOWN_MS) {
        this.state = 'SOS_ACTIVE';
      }
      return this.getStatus(t);
    }

    return this.getStatus(t);
  }

  getStatus(nowMs: number): CrashDetectorStatus {
    let countdownRemainingSec = 0;
    if (this.state === 'COUNTDOWN') {
      const elapsed = nowMs - this.countdownStartMs;
      countdownRemainingSec = Math.max(0, Math.ceil((CANCEL_COUNTDOWN_MS - elapsed) / 1000));
    }
    return {
      state: this.state,
      armed: this.state === 'ARMED' || this.state === 'VERIFYING_STILLNESS',
      countdownRemainingSec,
      peakG: this.peakG,
      cancelReason: this.cancelReason,
    };
  }
}
