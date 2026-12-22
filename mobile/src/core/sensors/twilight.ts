const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Computes approximate solar elevation angle (degrees above horizon) completely offline
 * using day-of-year and GPS coordinates. Accuracy is within ~1 deg—ample for twilight/night gating.
 */
export function computeSolarElevationDeg(
  latitudeDeg: number,
  longitudeDeg: number,
  date: Date = new Date()
): number {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const utcMs = date.getTime();
  const dayOfYear = Math.floor((utcMs - startOfYear) / 86_400_000) + 1;

  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;

  // Fractional year gamma (radians)
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);

  // Equation of time (minutes) and solar declination (radians)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const trueSolarTimeMin = (utcHours * 60 + eqTime + 4 * longitudeDeg + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const latRad = latitudeDeg * DEG_TO_RAD;
  const haRad = hourAngleDeg * DEG_TO_RAD;

  const sinAlt =
    Math.sin(latRad) * Math.sin(decl) +
    Math.cos(latRad) * Math.cos(decl) * Math.cos(haRad);

  return Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD_TO_DEG;
}

export interface VisibilityContext {
  latitude: number | null;
  longitude: number | null;
  now?: Date;
  ambientLux?: number | null;
  /** True when proximity sensor detects phone is covered inside pocket/bag */
  isPocketed?: boolean;
  forceLowVisibility?: boolean;
}

export interface VisibilityStatus {
  isLowVisibility: boolean;
  reason: 'forced' | 'astronomical_twilight' | 'ambient_fog_dark' | 'daylight_clear';
  solarElevationDeg: number | null;
}

/**
 * Avoids the pocket 0-lux trap by prioritizing astronomical twilight over raw light readings
 * whenever the phone is pocketed or ambient light is unavailable.
 */
export function evaluateLowVisibility(ctx: VisibilityContext): VisibilityStatus {
  if (ctx.forceLowVisibility) {
    return { isLowVisibility: true, reason: 'forced', solarElevationDeg: null };
  }

  let solarElevationDeg: number | null = null;
  if (ctx.latitude != null && ctx.longitude != null) {
    solarElevationDeg = computeSolarElevationDeg(
      ctx.latitude,
      ctx.longitude,
      ctx.now ?? new Date()
    );
    // <= +3 deg captures dusk, dawn, and full night
    if (solarElevationDeg <= 3.0) {
      return {
        isLowVisibility: true,
        reason: 'astronomical_twilight',
        solarElevationDeg,
      };
    }
  } else {
    const localHour = (ctx.now ?? new Date()).getHours();
    if (localHour >= 18 || localHour < 6) {
      return {
        isLowVisibility: true,
        reason: 'astronomical_twilight',
        solarElevationDeg: null,
      };
    }
  }

  // Only trust ambient lux during daytime when the device is NOT in a pocket/bag (heavy fog/tunnel)
  if (!ctx.isPocketed && ctx.ambientLux != null && ctx.ambientLux >= 0 && ctx.ambientLux < 40) {
    return {
      isLowVisibility: true,
      reason: 'ambient_fog_dark',
      solarElevationDeg,
    };
  }

  return {
    isLowVisibility: false,
    reason: 'daylight_clear',
    solarElevationDeg,
  };
}
