import assert from 'node:assert/strict';
import test from 'node:test';

import { ModeClassifier, classifyInstantMode } from './mode-classifier.ts';

test('distinguishes leaning two-wheeler from flat-turning four-wheeler', () => {
  const twoWheeler = classifyInstantMode({
    speedMs: 12.0,
    stepsInWindow: 0,
    walkingCadenceRms: 0.1,
    carBluetoothConnected: false,
    rollDeltaDeg: 18.0,
    lateralAccelMs2: 0.6,
    yawRateRadS: 0.35, // v*omega = 4.2 m/s^2 centripetal
    vibrationVariance: 2.1,
  });
  assert.equal(twoWheeler.mode, 'TWO_WHEELER');

  const fourWheeler = classifyInstantMode({
    speedMs: 12.0,
    stepsInWindow: 0,
    walkingCadenceRms: 0.1,
    carBluetoothConnected: false,
    rollDeltaDeg: 1.5,
    lateralAccelMs2: 3.9,
    yawRateRadS: 0.35,
    vibrationVariance: 0.3,
  });
  assert.equal(fourWheeler.mode, 'FOUR_WHEELER');
});

test('enforces 3-window (6s) hysteresis to prevent flickering', () => {
  const classifier = new ModeClassifier();
  const walkWindow = {
    speedMs: 1.4,
    stepsInWindow: 4,
    walkingCadenceRms: 1.1,
    carBluetoothConnected: false,
    rollDeltaDeg: 1,
    lateralAccelMs2: 0.2,
    yawRateRadS: 0.05,
    vibrationVariance: 0.4,
  };

  assert.equal(classifier.update(walkWindow).mode, 'STATIONARY');
  assert.equal(classifier.update(walkWindow).mode, 'STATIONARY');
  assert.equal(classifier.update(walkWindow).mode, 'PEDESTRIAN');
});
