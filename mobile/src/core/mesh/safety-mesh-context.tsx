import * as Battery from 'expo-battery';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { Accelerometer, Gyroscope, LightSensor, Pedometer } from 'expo-sensors';
import * as Speech from 'expo-speech';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';

import { MESH_RUNTIME_CONFIG, type MeshRuntimeConfig } from '../config/mesh-config';

import {
  addBleErrorListener,
  addBlePacketListener,
  base64ToUint8,
  getBleCapabilitiesAsync,
  isNativeBleAvailable,
  startBleAdvertisingBytes,
  startBleScanningAsync,
  startForegroundMeshAsync,
  stopBleAdvertisingAsync,
  stopBleScanningAsync,
  stopForegroundMeshAsync,
  type BleCapabilities,
} from '../../../modules/v2p-ble-mesh/src';
import { ThreatEngine, type ThreatAssessment, type VehiclePose } from '../engine/threat-engine';
import {
  DEMO_SCENARIOS,
  generateScenarioFrames,
  type DemoScenarioId,
} from '../mesh/simulation-scenarios';
import {
  SosTriggerSource,
  VruClass,
  accuracyToBucket,
  bytesToHex,
  decodeBlePayload,
  encodeSosPacket,
  encodeV2pProximity,
  generateEphemeralIdHex,
  generateEventId,
} from '../protocol/packet-codec';
import { CrashDetector, type CrashDetectorStatus } from '../sensors/crash-detector';
import { ModeClassifier, type ModeClassifierSnapshot, type TravelMode } from '../sensors/mode-classifier';
import { evaluateLowVisibility, type VisibilityStatus } from '../sensors/twilight';
import { dtnStore, type RelayedSosRecord } from '../storage/dtn-store';

export interface ActiveThreatItem {
  assessment: ThreatAssessment;
  lastUpdatedMs: number;
  rssiDbm: number;
}

export interface SafetyMeshContextValue {
  meshActive: boolean;
  toggleMesh: () => Promise<void>;
  nativeBleSupported: boolean;
  capabilities: BleCapabilities;
  permissionsGranted: boolean;
  requestPermissions: () => Promise<boolean>;

  pose: VehiclePose;
  gpsAccuracyM: number | null;
  modeSnapshot: ModeClassifierSnapshot;
  manualModeOverride: TravelMode | null;
  setManualMode: (mode: TravelMode | null) => void;

  visibility: VisibilityStatus;
  forceNightMode: boolean;
  setForceNightMode: (v: boolean) => void;

  ephemeralIdHex: string;
  rotateEphemeralId: () => void;
  lastTxHex: string;
  batteryPct: number;
  liveAccelG: number;
  stepsTotal: number;
  txPacketCount: number;
  rxPacketCount: number;

  crashStatus: CrashDetectorStatus;
  activeSosEventId: number | null;
  triggerDemoCrash: (peakG?: number) => void;
  cancelCrashSos: () => void;

  threats: ActiveThreatItem[];
  suppressedCount: number;
  sosRelayQueue: RelayedSosRecord[];
  dtnStats: { pendingSos: number; uploadedSos: number; nearMisses: number };
  simulateBackhaulUpload: () => Promise<void>;

  activeScenario: DemoScenarioId | null;
  scenarioTick: number;
  scenarioNote: string;
  startScenario: (id: DemoScenarioId) => void;
  stopScenario: () => void;
  speakTestAlert: () => void;
  runtimeConfig: MeshRuntimeConfig;
  lastError: string | null;
}

const DEFAULT_POSE: VehiclePose = {
  latitude: 12.9916, // IIT Madras / Chennai default for indoor stage demos
  longitude: 80.2336,
  speedMs: 0, // Start at 0 km/h until real GPS speed or a Stage Demo scenario sets motion
  headingDeg: 0,
};

const SafetyMeshContext = createContext<SafetyMeshContextValue | null>(null);

export function SafetyMeshProvider({ children }: { children: React.ReactNode }) {
  const [meshActive, setMeshActive] = useState(false);
  const [permissionsGranted, setPermissionsGranted] = useState(Platform.OS === 'web');
  const [capabilities, setCapabilities] = useState<BleCapabilities>({
    bluetoothAvailable: false,
    bluetoothEnabled: false,
    leCodedPhySupported: false,
    leExtendedAdvSupported: false,
    maxAdvertisingDataLength: 31,
    carBluetoothConnected: false,
  });

  const [pose, setPose] = useState<VehiclePose>(DEFAULT_POSE);
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);
  const [hasRealGpsFix, setHasRealGpsFix] = useState(false);
  const [batteryPct, setBatteryPct] = useState(84);
  const [liveAccelG, setLiveAccelG] = useState(1.0);
  const [stepsTotal, setStepsTotal] = useState(0);
  const [ambientLux, setAmbientLux] = useState<number | null>(null);
  const [forceNightMode, setForceNightMode] = useState(true);

  const [ephemeralIdHex, setEphemeralIdHex] = useState(() => generateEphemeralIdHex());
  const [lastTxHex, setLastTxHex] = useState('');
  const [txPacketCount, setTxPacketCount] = useState(0);
  const [rxPacketCount, setRxPacketCount] = useState(0);

  const [manualModeOverride, setManualModeOverride] = useState<TravelMode | null>(null);
  const [modeSnapshot, setModeSnapshot] = useState<ModeClassifierSnapshot>({
    mode: 'FOUR_WHEELER',
    candidateMode: 'FOUR_WHEELER',
    consecutiveWindows: 3,
    confidence: 1,
    reason: 'Ready',
  });

  const [crashStatus, setCrashStatus] = useState<CrashDetectorStatus>({
    state: 'DISARMED',
    armed: false,
    countdownRemainingSec: 0,
    peakG: 0,
    cancelReason: null,
  });
  const [activeSosEventId, setActiveSosEventId] = useState<number | null>(null);

  const [threats, setThreats] = useState<ActiveThreatItem[]>([]);
  const [suppressedCount, setSuppressedCount] = useState(0);
  const [sosRelayQueue, setSosRelayQueue] = useState<RelayedSosRecord[]>([]);
  const [dtnStats, setDtnStats] = useState({ pendingSos: 0, uploadedSos: 0, nearMisses: 0 });

  const [activeScenario, setActiveScenario] = useState<DemoScenarioId | null>(null);
  const [scenarioTick, setScenarioTick] = useState(0);
  const [scenarioNote, setScenarioNote] = useState('');
  const [lastError, setLastError] = useState<string | null>(null);

  const threatEngineRef = useRef(new ThreatEngine());
  const modeClassifierRef = useRef(new ModeClassifier());
  const crashDetectorRef = useRef(new CrashDetector());
  const threatMapRef = useRef(new Map<string, ActiveThreatItem>());
  const seqRef = useRef(0);
  const stepWindowRef = useRef(0);
  const gyroYawRef = useRef(0);
  const accelHistoryRef = useRef<number[]>([]);
  const poseRef = useRef(pose);
  const usableGpsRef = useRef(false);
  const modeRef = useRef(modeSnapshot.mode);
  const crashStatusRef = useRef(crashStatus);
  const activeSosIdRef = useRef(activeSosEventId);

  useEffect(() => {
    poseRef.current = pose;
    usableGpsRef.current =
      (hasRealGpsFix && (gpsAccuracyM === null || gpsAccuracyM <= 40)) ||
      activeScenario !== null;
    modeRef.current = modeSnapshot.mode;
    crashStatusRef.current = crashStatus;
    activeSosIdRef.current = activeSosEventId;
  }, [
    pose,
    hasRealGpsFix,
    gpsAccuracyM,
    activeScenario,
    modeSnapshot.mode,
    crashStatus,
    activeSosEventId,
  ]);

  const visibility = useMemo(
    () =>
      evaluateLowVisibility({
        latitude: pose.latitude,
        longitude: pose.longitude,
        ambientLux,
        isPocketed: false,
        forceLowVisibility: forceNightMode,
      }),
    [pose.latitude, pose.longitude, ambientLux, forceNightMode]
  );

  const refreshDtnState = useCallback(async () => {
    const [records, stats] = await Promise.all([
      dtnStore.listSosRecords(),
      dtnStore.getStats(),
    ]);
    setSosRelayQueue(records);
    setDtnStats(stats);
  }, []);

  useEffect(() => {
    dtnStore.init().then(() => refreshDtnState()).catch(() => {});
    if (isNativeBleAvailable) {
      getBleCapabilitiesAsync().then(setCapabilities).catch(() => {});
    }
    Battery.getBatteryLevelAsync()
      .then((lvl) => {
        if (lvl >= 0 && lvl <= 1) setBatteryPct(Math.round(lvl * 100));
      })
      .catch(() => {});
  }, [refreshDtnState]);

  const requestPermissions = useCallback(async (): Promise<boolean> => {
    try {
      const loc = await Location.requestForegroundPermissionsAsync();
      let granted = loc.status === 'granted';

      if (Platform.OS === 'android') {
        const sdkVer = typeof Platform.Version === 'number' ? Platform.Version : 33;
        const requiredPerms: string[] = [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
        if (sdkVer >= 31) {
          requiredPerms.push(
            PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
            PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
            PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT
          );
        }
        const optionalPerms: string[] = [];
        if (sdkVer >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
          optionalPerms.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        }
        const results = await PermissionsAndroid.requestMultiple(
          [...requiredPerms, ...optionalPerms] as never
        );
        const requiredOk = requiredPerms.every(
          (perm) => results[perm as keyof typeof results] === PermissionsAndroid.RESULTS.GRANTED
        );
        granted = granted && requiredOk;
      }

      if (Platform.OS !== 'web') {
        await Pedometer.requestPermissionsAsync().catch(() => {});
      }

      setPermissionsGranted(granted);
      if (isNativeBleAvailable) {
        const caps = await getBleCapabilitiesAsync();
        setCapabilities(caps);
      }
      return granted;
    } catch (e) {
      setLastError(e instanceof Error ? e.message : 'Permission request failed');
      return false;
    }
  }, []);

  const handleIncomingFrame = useCallback(
    async (bytes: Uint8Array, rssiDbm: number, nowMs: number) => {
      const decoded = decodeBlePayload(bytes);
      if (!decoded) return;
      setRxPacketCount((c) => c + 1);

      if (decoded.kind === 'sos_crash' || decoded.kind === 'sos_cancel') {
        const res = await dtnStore.ingestSosPacket(decoded, bytes, nowMs);
        await refreshDtnState();
        if (res.inserted && decoded.kind === 'sos_crash') {
          if (Platform.OS !== 'web') {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
          }
          Speech.speak('Offline crash S O S captured. Carrying alert to signal.', {
            language: 'en-IN',
            rate: 1.05,
          });
        }
        return;
      }

      if (decoded.kind !== 'proximity') return;

      const assessment = threatEngineRef.current.evaluate(poseRef.current, {
        packet: decoded,
        rssiDbm,
        timestampMs: nowMs,
        receiverLowVisibility: visibility.isLowVisibility,
        receiverGpsValid: usableGpsRef.current,
      });

      if (
        assessment.matchType === 'SUPPRESSED_COTRAVELER' ||
        assessment.matchType === 'SUPPRESSED_OUT_OF_CORRIDOR'
      ) {
        setSuppressedCount((c) => c + 1);
      }

      if (assessment.tier !== 'NONE') {
        threatMapRef.current.set(assessment.ephemeralIdHex, {
          assessment,
          lastUpdatedMs: nowMs,
          rssiDbm,
        });
      } else {
        threatMapRef.current.delete(assessment.ephemeralIdHex);
      }

      // Prune stale threats > 5s
      for (const [k, item] of threatMapRef.current.entries()) {
        if (nowMs - item.lastUpdatedMs > 5000) {
          threatMapRef.current.delete(k);
        }
      }

      const sorted = Array.from(threatMapRef.current.values()).sort(
        (a, b) => (a.assessment.ttcSeconds ?? 99) - (b.assessment.ttcSeconds ?? 99)
      );
      setThreats(sorted);

      if (assessment.shouldSpeak && assessment.voicePrompt) {
        if (Platform.OS !== 'web') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        }
        if (assessment.tier === 'URGENT') {
          Speech.stop().catch(() => {});
        }
        Speech.speak(assessment.voicePrompt, { language: 'en-IN', rate: 1.06 });
      }

      if (assessment.logNearMiss && assessment.ttcSeconds !== null) {
        await dtnStore.logNearMiss(
          poseRef.current.latitude,
          poseRef.current.longitude,
          assessment.vruClass,
          assessment.ttcSeconds,
          visibility.isLowVisibility,
          nowMs
        );
        const stats = await dtnStore.getStats();
        setDtnStats(stats);
      }
    },
    [refreshDtnState, visibility.isLowVisibility]
  );

  // Keep dashboard screen awake while mesh is active so sensors & HUD stay live
  useEffect(() => {
    if (Platform.OS === 'web' || !meshActive) return;
    activateKeepAwakeAsync('roadsafe-mesh').catch(() => {});
    return () => {
      deactivateKeepAwake('roadsafe-mesh').catch(() => {});
    };
  }, [meshActive]);

  // Rotate ephemeral ID every 5 minutes
  useEffect(() => {
    const timer = setInterval(() => {
      setEphemeralIdHex(generateEphemeralIdHex());
    }, 300_000);
    return () => clearInterval(timer);
  }, []);

  const rotateEphemeralId = useCallback(() => {
    setEphemeralIdHex(generateEphemeralIdHex());
  }, []);

  const setManualMode = useCallback((mode: TravelMode | null) => {
    setManualModeOverride(mode);
    modeClassifierRef.current.setManualOverride(mode);
    setModeSnapshot(modeClassifierRef.current.snapshot());
  }, []);

  // Sensor & GPS subscriptions when mesh is active
  useEffect(() => {
    if (!meshActive) return;

    let locationSub: Location.LocationSubscription | null = null;
    let accelSub: { remove: () => void } | null = null;
    let gyroSub: { remove: () => void } | null = null;
    let pedSub: { remove: () => void } | null = null;
    let lightSub: { remove: () => void } | null = null;
    let bleSub = addBlePacketListener((evt) => {
      const bytes = base64ToUint8(evt.payloadBase64);
      handleIncomingFrame(bytes, evt.rssiDbm, Date.now()).catch(() => {});
    });
    let errSub = addBleErrorListener((err) => {
      setLastError(`BLE ${err.source} error code ${err.code}`);
    });

    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status === 'granted') {
          locationSub = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.BestForNavigation,
              timeInterval: 1000,
              distanceInterval: 1,
            },
            (loc) => {
              const spd = Math.max(0, loc.coords.speed ?? 0);
              const hdg =
                loc.coords.heading != null && loc.coords.heading >= 0
                  ? loc.coords.heading
                  : poseRef.current.headingDeg;
              setHasRealGpsFix(true);
              setGpsAccuracyM(loc.coords.accuracy ?? null);
              setPose({
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
                speedMs: spd > 0.2 ? spd : activeScenario ? poseRef.current.speedMs : spd,
                headingDeg: hdg,
              });
            }
          );
        }
      } catch {
        // Indoor / web fallback keeps simulated pose
      }
    })();

    if (Platform.OS !== 'web') {
      try {
        Accelerometer.setUpdateInterval(50);
        accelSub = Accelerometer.addListener(({ x, y, z }) => {
          const g = Math.hypot(x, y, z);
          setLiveAccelG(Number(g.toFixed(2)));
          accelHistoryRef.current.push(g);
          if (accelHistoryRef.current.length > 40) accelHistoryRef.current.shift();

          const status = crashDetectorRef.current.update({
            timestampMs: Date.now(),
            accelMagnitudeG: g,
            speedMs: poseRef.current.speedMs,
            stepsDelta: 0,
          });
          setCrashStatus(status);
        });

        Gyroscope.setUpdateInterval(100);
        gyroSub = Gyroscope.addListener(({ z }) => {
          gyroYawRef.current = z;
        });

        Pedometer.isAvailableAsync()
          .then((avail) => {
            if (!avail) return;
            pedSub = Pedometer.watchStepCount((res) => {
              stepWindowRef.current += 1;
              setStepsTotal(res.steps);
            });
          })
          .catch(() => {});

        if (Platform.OS === 'android') {
          LightSensor.isAvailableAsync()
            .then((avail) => {
              if (!avail) return;
              lightSub = LightSensor.addListener(({ illuminance }) => {
                setAmbientLux(illuminance);
              });
            })
            .catch(() => {});
        }
      } catch {
        // Ignore unavailable sensors
      }
    }

    // 2-second mode classifier + beacon TX loop
    const loopTimer = setInterval(() => {
      const accelSamples = accelHistoryRef.current;
      const mean =
        accelSamples.length > 0
          ? accelSamples.reduce((a, b) => a + b, 0) / accelSamples.length
          : 1;
      const variance =
        accelSamples.length > 0
          ? accelSamples.reduce((a, b) => a + (b - mean) ** 2, 0) / accelSamples.length
          : 0.2;

      const snap = modeClassifierRef.current.update({
        speedMs: poseRef.current.speedMs,
        stepsInWindow: stepWindowRef.current,
        walkingCadenceRms: stepWindowRef.current > 0 ? 1.0 : 0.1,
        carBluetoothConnected: capabilities.carBluetoothConnected,
        rollDeltaDeg: 0,
        lateralAccelMs2: 0,
        yawRateRadS: gyroYawRef.current,
        vibrationVariance: variance * 9.81,
      });
      stepWindowRef.current = 0;
      setModeSnapshot(snap);

      // Update crash countdown timer if active
      const cStat = crashDetectorRef.current.getStatus(Date.now());
      setCrashStatus(cStat);

      // Encode active BLE broadcast payload (SOS_CRASH takes priority over V2P_PROXIMITY)
      let txBytes: Uint8Array | null = null;
      let urgent = false;

      if (cStat.state === 'SOS_ACTIVE') {
        const eid = activeSosIdRef.current ?? generateEventId();
        if (activeSosIdRef.current === null) setActiveSosEventId(eid);
        txBytes = encodeSosPacket({
          kind: 'sos_crash',
          vruClass:
            snap.mode === 'PEDESTRIAN' ? VruClass.PEDESTRIAN : VruClass.TWO_WHEELER,
          severity: 6,
          triggerSource: SosTriggerSource.AUTO_DETECTOR,
          eventId: eid,
          crashLatitude: poseRef.current.latitude,
          crashLongitude: poseRef.current.longitude,
          ageSeconds: 15,
          hopCount: 0,
          peakG: cStat.peakG || 5.5,
          batteryPct,
        });
        urgent = true;
      } else if (snap.mode === 'PEDESTRIAN' || snap.mode === 'TWO_WHEELER') {
        seqRef.current = (seqRef.current + 1) & 0xff;
        txBytes = encodeV2pProximity({
          vruClass:
            snap.mode === 'PEDESTRIAN' ? VruClass.PEDESTRIAN : VruClass.TWO_WHEELER,
          gpsValid: usableGpsRef.current,
          lowVisibility: visibility.isLowVisibility,
          isMoving: poseRef.current.speedMs > 0.8,
          accuracyBucket: accuracyToBucket(
            hasRealGpsFix ? gpsAccuracyM : activeScenario !== null ? 4 : null
          ),
          ephemeralIdHex,
          latitude: poseRef.current.latitude,
          longitude: poseRef.current.longitude,
          headingDeg: poseRef.current.headingDeg,
          speedKmh: Math.round(poseRef.current.speedMs * 3.6),
          txRssi1m: -59,
          seqNum: seqRef.current,
        });
      }

      if (txBytes) {
        setLastTxHex(bytesToHex(txBytes));
        setTxPacketCount((n) => n + 1);
        if (isNativeBleAvailable && permissionsGranted && capabilities.bluetoothEnabled) {
          startBleAdvertisingBytes(txBytes, urgent).catch((err: unknown) => {
            setLastError(err instanceof Error ? err.message : 'Advertising error');
          });
        }
      }
    }, 1000);

    return () => {
      clearInterval(loopTimer);
      locationSub?.remove();
      accelSub?.remove();
      gyroSub?.remove();
      pedSub?.remove();
      lightSub?.remove();
      bleSub?.remove();
      errSub?.remove();
    };
  }, [
    meshActive,
    activeScenario,
    batteryPct,
    capabilities.bluetoothEnabled,
    capabilities.carBluetoothConnected,
    ephemeralIdHex,
    gpsAccuracyM,
    handleIncomingFrame,
    hasRealGpsFix,
    permissionsGranted,
    visibility.isLowVisibility,
  ]);

  // Stage Demo scenario runner
  useEffect(() => {
    if (!activeScenario) return;
    let tick = 0;

    const runTick = () => {
      const frames = generateScenarioFrames(activeScenario, poseRef.current, tick);
      setScenarioTick(tick);
      if (frames[0]) setScenarioNote(frames[0].note);
      for (const f of frames) {
        handleIncomingFrame(f.bytes, f.rssiDbm, Date.now()).catch(() => {});
      }
      tick = (tick + 1) % 11;
    };

    runTick();
    const timer = setInterval(runTick, 1200);
    return () => clearInterval(timer);
  }, [activeScenario, handleIncomingFrame]);

  const toggleMesh = useCallback(async () => {
    setLastError(null);
    if (!meshActive) {
      const granted = await requestPermissions();
      if (isNativeBleAvailable) {
        try {
          const caps = await getBleCapabilitiesAsync();
          setCapabilities(caps);
          if (!granted) {
            setLastError('Location & Bluetooth permissions are required for hardware BLE mesh.');
          } else if (caps.bluetoothEnabled) {
            await startForegroundMeshAsync(
              `Mode: ${modeRef.current} • Offline V2P Mesh`
            );
            await startBleScanningAsync();
          } else {
            setLastError('Bluetooth is turned off. Enable Bluetooth for hardware BLE mesh.');
          }
        } catch (err) {
          setLastError(err instanceof Error ? err.message : 'Failed to start BLE mesh');
        }
      }
      setMeshActive(true);
    } else {
      if (isNativeBleAvailable) {
        await stopBleAdvertisingAsync().catch(() => {});
        await stopBleScanningAsync().catch(() => {});
        await stopForegroundMeshAsync().catch(() => {});
      }
      threatEngineRef.current.clear();
      threatMapRef.current.clear();
      setThreats([]);
      setMeshActive(false);
    }
  }, [meshActive, requestPermissions]);

  const triggerDemoCrash = useCallback((peakG = 6.2) => {
    const eid = generateEventId();
    setActiveSosEventId(eid);
    const st = crashDetectorRef.current.triggerImmediateCountdown(Date.now(), peakG);
    setCrashStatus(st);
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    }
    Speech.speak('Crash detected. Tap cancel within 15 seconds if safe.', {
      language: 'en-IN',
      rate: 1.0,
    });
  }, []);

  const cancelCrashSos = useCallback(() => {
    const wasActive = crashStatusRef.current.state === 'SOS_ACTIVE';
    const eid = activeSosIdRef.current;
    const st = crashDetectorRef.current.cancel(Date.now());
    setCrashStatus(st);

    if (wasActive && eid !== null) {
      const cancelBytes = encodeSosPacket({
        kind: 'sos_cancel',
        vruClass:
          modeRef.current === 'PEDESTRIAN' ? VruClass.PEDESTRIAN : VruClass.TWO_WHEELER,
        severity: 0,
        triggerSource: SosTriggerSource.AUTO_DETECTOR,
        eventId: eid,
        crashLatitude: poseRef.current.latitude,
        crashLongitude: poseRef.current.longitude,
        ageSeconds: 20,
        hopCount: 0,
        peakG: 0,
        batteryPct,
      });
      setLastTxHex(bytesToHex(cancelBytes));
      dtnStore.ingestSosPacket(
        decodeBlePayload(cancelBytes) as never,
        cancelBytes,
        Date.now()
      ).then(() => refreshDtnState());
      if (isNativeBleAvailable && capabilities.bluetoothEnabled) {
        startBleAdvertisingBytes(cancelBytes, true).catch(() => {});
      }
    }
  }, [batteryPct, capabilities.bluetoothEnabled, refreshDtnState]);

  const simulateBackhaulUpload = useCallback(async () => {
    for (const item of sosRelayQueue) {
      if (!item.uploaded) {
        await dtnStore.markSosUploaded(item.eventId);
      }
    }
    await refreshDtnState();
    Speech.speak('Emergency relay uploaded to dispatch server.', {
      language: 'en-IN',
    });
  }, [refreshDtnState, sosRelayQueue]);

  const startScenario = useCallback(
    (id: DemoScenarioId) => {
      threatEngineRef.current.clear();
      threatMapRef.current.clear();
      setThreats([]);
      setSuppressedCount(0);
      setManualMode('FOUR_WHEELER');
      setPose((p) => ({ ...p, speedMs: 20.0, headingDeg: 0 }));
      setMeshActive(true);
      setActiveScenario(id);
    },
    [setManualMode]
  );

  const stopScenario = useCallback(() => {
    setActiveScenario(null);
    setScenarioNote('');
    threatMapRef.current.clear();
    setThreats([]);
    setPose((p) => ({ ...p, speedMs: 0 }));
  }, []);

  const speakTestAlert = useCallback(() => {
    Speech.speak('Caution! Two-wheeler 65 meters ahead.', {
      language: 'en-IN',
      rate: 1.05,
    });
  }, []);

  const value = useMemo<SafetyMeshContextValue>(
    () => ({
      meshActive,
      toggleMesh,
      nativeBleSupported: isNativeBleAvailable,
      capabilities,
      permissionsGranted,
      requestPermissions,
      pose,
      gpsAccuracyM,
      modeSnapshot,
      manualModeOverride,
      setManualMode,
      visibility,
      forceNightMode,
      setForceNightMode,
      ephemeralIdHex,
      rotateEphemeralId,
      lastTxHex,
      batteryPct,
      liveAccelG,
      stepsTotal,
      txPacketCount,
      rxPacketCount,
      crashStatus,
      activeSosEventId,
      triggerDemoCrash,
      cancelCrashSos,
      threats,
      suppressedCount,
      sosRelayQueue,
      dtnStats,
      simulateBackhaulUpload,
      activeScenario,
      scenarioTick,
      scenarioNote,
      startScenario,
      stopScenario,
      speakTestAlert,
      runtimeConfig: MESH_RUNTIME_CONFIG,
      lastError,
    }),
    [
      meshActive,
      toggleMesh,
      capabilities,
      permissionsGranted,
      requestPermissions,
      pose,
      gpsAccuracyM,
      modeSnapshot,
      manualModeOverride,
      setManualMode,
      visibility,
      forceNightMode,
      ephemeralIdHex,
      rotateEphemeralId,
      lastTxHex,
      batteryPct,
      liveAccelG,
      stepsTotal,
      txPacketCount,
      rxPacketCount,
      crashStatus,
      activeSosEventId,
      triggerDemoCrash,
      cancelCrashSos,
      threats,
      suppressedCount,
      sosRelayQueue,
      dtnStats,
      simulateBackhaulUpload,
      activeScenario,
      scenarioTick,
      scenarioNote,
      startScenario,
      stopScenario,
      speakTestAlert,
      lastError,
    ]
  );

  return <SafetyMeshContext.Provider value={value}>{children}</SafetyMeshContext.Provider>;
}

export function useSafetyMesh(): SafetyMeshContextValue {
  const ctx = useContext(SafetyMeshContext);
  if (!ctx) {
    throw new Error('useSafetyMesh must be used inside SafetyMeshProvider');
  }
  return ctx;
}

export { DEMO_SCENARIOS };
