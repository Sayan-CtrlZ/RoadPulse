import assert from 'node:assert/strict';
import test from 'node:test';

import { computeSolarElevationDeg, evaluateLowVisibility } from './twilight.ts';

test('computes night vs midday solar elevation accurately for Chennai (13N, 80E)', () => {
  // 22 Dec 2026: ~12:00 IST = 06:30 UTC -> high daytime sun
  const midday = computeSolarElevationDeg(13.0, 80.2, new Date('2026-12-22T06:30:00Z'));
  assert.ok(midday > 45, `Expected midday elevation > 45, got ${midday}`);

  // 22 Dec 2026: ~22:00 IST = 16:30 UTC -> deep night
  const midnight = computeSolarElevationDeg(13.0, 80.2, new Date('2026-12-22T16:30:00Z'));
  assert.ok(midnight < -30, `Expected night elevation < -30, got ${midnight}`);
});

test('ignores 0 lux ambient reading during daytime when phone is pocketed', () => {
  const res = evaluateLowVisibility({
    latitude: 13.0,
    longitude: 80.2,
    now: new Date('2026-12-22T06:30:00Z'),
    ambientLux: 0,
    isPocketed: true,
  });
  assert.equal(res.isLowVisibility, false);
  assert.equal(res.reason, 'daylight_clear');
});

test('detects daytime heavy fog when phone is unpocketed and lux < 40', () => {
  const res = evaluateLowVisibility({
    latitude: 13.0,
    longitude: 80.2,
    now: new Date('2026-12-22T06:30:00Z'),
    ambientLux: 18,
    isPocketed: false,
  });
  assert.equal(res.isLowVisibility, true);
  assert.equal(res.reason, 'ambient_fog_dark');
});
