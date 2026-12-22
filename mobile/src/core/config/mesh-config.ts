export interface MeshRuntimeConfig {
  /** Minimum closing/bike speed in km/h (0 allows stationary/creep alerts ahead) */
  minClosingSpeedKmh: number;
  /** Forward cone awareness radius in meters for low-speed/stationary checks */
  forwardAlertRangeM: number;
  /** Max V2P detection distance in meters */
  maxDetectionRangeM: number;
  /** Speak distance updates for ADVISORY alerts when low-visibility/winter mode is active */
  speakAdvisoryInLowVis: boolean;
  /** Minimum cooldown between TTS announcements per target in ms */
  ttsCooldownMs: number;
  /** Minimum pre-impact speed (km/h) to arm automatic crash detection */
  crashArmSpeedKmh: number;
}

function parseNumberEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw == null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function parseBoolEnv(raw: string | undefined, fallback: boolean): boolean {
  if (raw == null || raw.trim() === '') return fallback;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return fallback;
}

/**
 * Reads EXPO_PUBLIC_* values using static property access so Expo Metro inlines them at bundle time.
 */
export function loadMeshRuntimeConfig(): MeshRuntimeConfig {
  const maxDetectionRangeM = parseNumberEnv(
    process.env.EXPO_PUBLIC_MAX_DETECTION_RANGE_M,
    150,
    20,
    300
  );
  const forwardAlertRangeM = parseNumberEnv(
    process.env.EXPO_PUBLIC_FORWARD_ALERT_RANGE_M,
    80,
    5,
    maxDetectionRangeM
  );
  return {
    minClosingSpeedKmh: parseNumberEnv(
      process.env.EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH,
      0,
      0,
      120
    ),
    forwardAlertRangeM,
    maxDetectionRangeM,
    speakAdvisoryInLowVis: parseBoolEnv(
      process.env.EXPO_PUBLIC_SPEAK_ADVISORY_IN_LOW_VIS,
      true
    ),
    ttsCooldownMs: parseNumberEnv(
      process.env.EXPO_PUBLIC_TTS_COOLDOWN_MS,
      4500,
      1000,
      30000
    ),
    crashArmSpeedKmh: parseNumberEnv(
      process.env.EXPO_PUBLIC_CRASH_ARM_SPEED_KMH,
      20,
      5,
      80
    ),
  };
}

export const MESH_RUNTIME_CONFIG: MeshRuntimeConfig = loadMeshRuntimeConfig();
