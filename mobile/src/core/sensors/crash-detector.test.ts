import assert from 'node:assert/strict';
import test from 'node:test';

import { CrashDetector } from './crash-detector.ts';

test('ignores dropped phone while walking or stationary (Gate 1)', () => {
  const detector = new CrashDetector();
  const s1 = detector.update({
    timestampMs: 1000,
    accelMagnitudeG: 12.0, // High drop spike!
    speedMs: 1.2, // Walking speed < 20 km/h
    stepsDelta: 1,
  });
  assert.equal(s1.state, 'DISARMED');
});

test('arms above 20 km/h, verifies stillness, enters countdown, then triggers SOS', () => {
  const detector = new CrashDetector();

  // Riding at 40 km/h (~11.1 m/s)
  detector.update({ timestampMs: 1000, accelMagnitudeG: 1.0, speedMs: 11.1, stepsDelta: 0 });
  const armed = detector.update({ timestampMs: 2000, accelMagnitudeG: 1.1, speedMs: 11.1, stepsDelta: 0 });
  assert.equal(armed.state, 'ARMED');

  // Sustained >4.5G impact across 2 samples
  detector.update({ timestampMs: 2020, accelMagnitudeG: 5.2, speedMs: 8.0, stepsDelta: 0 });
  const verifying = detector.update({ timestampMs: 2040, accelMagnitudeG: 5.6, speedMs: 0.5, stepsDelta: 0 });
  assert.equal(verifying.state, 'VERIFYING_STILLNESS');

  // Still for 8 seconds -> Countdown
  const countdown = detector.update({ timestampMs: 10_100, accelMagnitudeG: 1.0, speedMs: 0.0, stepsDelta: 0 });
  assert.equal(countdown.state, 'COUNTDOWN');

  // Countdown expires after 15 seconds -> SOS_ACTIVE
  const sos = detector.update({ timestampMs: 25_200, accelMagnitudeG: 1.0, speedMs: 0.0, stepsDelta: 0 });
  assert.equal(sos.state, 'SOS_ACTIVE');
});

test('auto-disarms if user gets up and walks after impact', () => {
  const detector = new CrashDetector();
  detector.update({ timestampMs: 1000, accelMagnitudeG: 1.0, speedMs: 10.0, stepsDelta: 0 });
  detector.update({ timestampMs: 1020, accelMagnitudeG: 5.0, speedMs: 2.0, stepsDelta: 0 });
  detector.update({ timestampMs: 1040, accelMagnitudeG: 5.1, speedMs: 0.5, stepsDelta: 0 });

  const disarmed = detector.update({ timestampMs: 4000, accelMagnitudeG: 1.1, speedMs: 1.2, stepsDelta: 4 });
  assert.equal(disarmed.state, 'ARMED');
});
