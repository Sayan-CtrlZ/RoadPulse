export type TravelMode =
  | 'STATIONARY'
  | 'PEDESTRIAN'
  | 'TWO_WHEELER'
  | 'FOUR_WHEELER';

export interface ModeWindowSample {
  /** GPS speed in m/s */
  speedMs: number;
  /** Steps detected inside the 2s evaluation window */
  stepsInWindow: number;
  /** Energy/RMS in walking cadence band (1.4 - 2.6 Hz) in m/s^2 */
  walkingCadenceRms: number;
  /** True if paired/connected to a car head-unit Bluetooth HFP/A2DP */
  carBluetoothConnected: boolean;
  /** Magnitude of roll angle excursion during turn in degrees */
  rollDeltaDeg: number;
  /** Lateral linear acceleration (m/s^2) in device horizontal frame */
  lateralAccelMs2: number;
  /** Yaw angular velocity magnitude (rad/s) */
  yawRateRadS: number;
  /** High-frequency 10-25Hz vibration variance (m/s^2)^2 */
  vibrationVariance: number;
}

export interface ModeClassifierSnapshot {
  mode: TravelMode;
  candidateMode: TravelMode;
  consecutiveWindows: number;
  confidence: number;
  reason: string;
}

const HYSTERESIS_WINDOWS = 3; // 3 consecutive 2s windows = 6 seconds

/**
 * Classifies one 2-second kinematic/IMU window without hysteresis.
 */
export function classifyInstantMode(sample: ModeWindowSample): {
  mode: TravelMode;
  confidence: number;
  reason: string;
} {
  const {
    speedMs,
    stepsInWindow,
    walkingCadenceRms,
    carBluetoothConnected,
    rollDeltaDeg,
    lateralAccelMs2,
    yawRateRadS,
    vibrationVariance,
  } = sample;

  if (carBluetoothConnected && speedMs >= 2.0) {
    return { mode: 'FOUR_WHEELER', confidence: 0.96, reason: 'Car Bluetooth + motion' };
  }

  // Stationary check
  if (speedMs < 0.8 && stepsInWindow === 0 && walkingCadenceRms < 0.35) {
    return { mode: 'STATIONARY', confidence: 0.9, reason: 'Low speed & no steps' };
  }

  // Pedestrian check: low speed + step cadence
  if (
    speedMs <= 3.2 &&
    (stepsInWindow >= 2 || walkingCadenceRms >= 0.65)
  ) {
    return { mode: 'PEDESTRIAN', confidence: 0.9, reason: 'Step cadence detected' };
  }

  // Vehicle regime (> 3.5 m/s ~ 12.6 km/h)
  if (speedMs >= 3.5) {
    const expectedCentripetal = Math.abs(speedMs * yawRateRadS);

    // During a meaningful turn (> 1.2 m/s^2 centripetal demand), physics separates 2W vs 4W cleanly:
    // - Two-wheeler leans (tan(theta) ~ v*omega/g), canceling bike-frame lateral accel
    // - Four-wheeler stays upright (rollDelta < 3.5 deg), registering strong lateral accel
    if (expectedCentripetal > 1.2) {
      if (Math.abs(rollDeltaDeg) >= 6.0 && Math.abs(lateralAccelMs2) < expectedCentripetal * 0.65) {
        return {
          mode: 'TWO_WHEELER',
          confidence: 0.92,
          reason: 'Banked turn physics (lean compensates lateral G)',
        };
      }
      if (Math.abs(rollDeltaDeg) < 3.5 && Math.abs(lateralAccelMs2) >= expectedCentripetal * 0.55) {
        return {
          mode: 'FOUR_WHEELER',
          confidence: 0.91,
          reason: 'Flat-turn physics (uncompensated lateral G)',
        };
      }
    }

    // Straight-road fallback: 2-wheelers experience higher chassis/pocket vibration variance
    if (carBluetoothConnected) {
      return { mode: 'FOUR_WHEELER', confidence: 0.92, reason: 'Car Bluetooth connected' };
    }
    if (vibrationVariance >= 1.8 && speedMs <= 25.0) {
      return {
        mode: 'TWO_WHEELER',
        confidence: 0.72,
        reason: 'Vehicle speed + road vibration profile',
      };
    }
    if (speedMs > 25.0) {
      return {
        mode: 'FOUR_WHEELER',
        confidence: 0.68,
        reason: 'High highway cruise speed',
      };
    }

    return {
      mode: 'TWO_WHEELER',
      confidence: 0.6,
      reason: 'Default urban two-wheeler fallback',
    };
  }

  // Slow movement without clear steps (e.g., slow cycle / traffic crawl)
  if (speedMs >= 0.8 && speedMs < 3.5) {
    return {
      mode: stepsInWindow >= 1 ? 'PEDESTRIAN' : 'TWO_WHEELER',
      confidence: 0.58,
      reason: 'Slow urban motion',
    };
  }

  return { mode: 'STATIONARY', confidence: 0.7, reason: 'Idle fallback' };
}

/**
 * Stateful mode classifier enforcing 3-window (6s) hysteresis and manual override support.
 */
export class ModeClassifier {
  private currentMode: TravelMode = 'STATIONARY';
  private candidateMode: TravelMode = 'STATIONARY';
  private consecutiveWindows = 0;
  private manualOverride: TravelMode | null = null;
  private lastReason = 'Initialized';
  private lastConfidence = 1.0;

  setManualOverride(mode: TravelMode | null): void {
    this.manualOverride = mode;
    if (mode !== null) {
      this.currentMode = mode;
      this.candidateMode = mode;
      this.consecutiveWindows = HYSTERESIS_WINDOWS;
      this.lastReason = 'Manual override';
      this.lastConfidence = 1.0;
    }
  }

  getManualOverride(): TravelMode | null {
    return this.manualOverride;
  }

  update(sample: ModeWindowSample): ModeClassifierSnapshot {
    if (this.manualOverride !== null) {
      return {
        mode: this.manualOverride,
        candidateMode: this.manualOverride,
        consecutiveWindows: HYSTERESIS_WINDOWS,
        confidence: 1.0,
        reason: 'Manual override active',
      };
    }

    const instant = classifyInstantMode(sample);
    this.lastReason = instant.reason;
    this.lastConfidence = instant.confidence;

    if (instant.mode === this.currentMode) {
      this.candidateMode = instant.mode;
      this.consecutiveWindows = HYSTERESIS_WINDOWS;
    } else if (instant.mode === this.candidateMode) {
      this.consecutiveWindows += 1;
      if (this.consecutiveWindows >= HYSTERESIS_WINDOWS) {
        this.currentMode = this.candidateMode;
      }
    } else {
      this.candidateMode = instant.mode;
      this.consecutiveWindows = 1;
    }

    return this.snapshot();
  }

  snapshot(): ModeClassifierSnapshot {
    return {
      mode: this.currentMode,
      candidateMode: this.candidateMode,
      consecutiveWindows: this.consecutiveWindows,
      confidence: this.lastConfidence,
      reason: this.lastReason,
    };
  }
}
