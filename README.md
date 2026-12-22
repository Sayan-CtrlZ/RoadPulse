# RoadPulse — Offline BLE 5.0 V2P Safety Mesh & DTN SOS

> **Theme Alignment:** Protecting Two-Wheeler Riders and Pedestrians in low-visibility / zero-connectivity environments, with an offline Delay-Tolerant SOS relay bridge for post-crash emergency response.

**RoadPulse** (app name: **RoadSafe Mesh**) is an offline, peer-to-peer **Vehicle-to-Pedestrian (V2P)** proximity radar and **Delay-Tolerant Networking (DTN)** crash SOS mobile system built with **React Native (Expo SDK 58)** and a custom **Kotlin Android BLE 5.0 native module** (`v2p-ble-mesh`).

Unlike cloud-dependent safety apps, RoadSafe Mesh operates with **zero internet and zero pairing** by broadcasting compact binary packets connectionlessly over **BLE 5.0 `LE Coded PHY (S=8)`** alongside a **`Legacy 1M PHY`** fallback. It is tuned for real-world Indian road conditions—including winter fog and parked/crawling two-wheelers via `.env`-configurable speed thresholds down to **`0 km/h`**.

---

## Key Features (Implemented in [`mobile/`](mobile))

- **Dual-PHY Connectionless BLE Mesh ([`V2pBleMeshModule.kt`](mobile/modules/v2p-ble-mesh/android/src/main/java/expo/modules/v2pblemesh/V2pBleMeshModule.kt)):**
  - Simultaneously advertises on **BLE 5.0 `LE Coded PHY (S=8)`** (long-range extended advertising) and **Legacy `1M PHY`** (universal Android 8+ compatibility).
  - Scans continuously in `LOW_LATENCY` mode with `PHY_LE_ALL_SUPPORTED` (`legacy=false`) filtering `0xFFFF` Manufacturer Data payloads (`0xA0`/`0xA4`/`0xA8` headers).
  - Updates advertising payloads in-place via `setAdvertisingData` without tearing down active GATT advertising sets every second, hosted inside a foreground service ([`V2pMeshForegroundService.kt`](mobile/modules/v2p-ble-mesh/android/src/main/java/expo/modules/v2pblemesh/V2pMeshForegroundService.kt)) with wake-lock management.
- **Dynamic Zero-Speed & Winter Fog Rider Alerts ([`threat-engine.ts`](mobile/src/core/engine/threat-engine.ts)):**
  - Configurable down to **`0 km/h`** (`EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH=0`) so a phone mounted on a two-wheeler dashboard keeps warning the rider about pedestrians ahead even when stopped or creeping in dense fog.
  - **±30° Forward Cone & ±12 m Lateral Corridor Filtering** using 5.5 m privacy-quantized GPS (`quantizeCoordE7`), plus **Blind-Intersection CPA** and **Co-Traveler / Bus Suppression**.
  - **Point-Blank Same-Cell Handling:** Keeps urgent alerts active when GPS grid quantization places both phones inside the same `< 6 m` cell.
  - **Automatic BLE RSSI Fallback:** Automatically falls back to smoothed RSSI proximity alerts (`RSSI_FALLBACK`) whenever either phone lacks GPS or reports coarse indoor/network accuracy (`> 40 m`, `AccuracyBucket.INVALID_OR_GT_40`).
  - **Hands-Free Voice & Haptic Alerts:** `expo-speech` announces live distance callouts (e.g., `"Pedestrian 25 meters ahead"` / `"Caution! Pedestrian 8 meters ahead"`) during low-visibility / winter conditions, alongside `expo-keep-awake` so the dashboard display stays active.
- **22-Byte `V2P_PROXIMITY` & 21-Byte `SOS_CRASH` Binary Protocol ([`packet-codec.ts`](mobile/src/core/protocol/packet-codec.ts)):**
  - **5-minute rotating 48-bit ephemeral IDs** (`generateEphemeralIdHex`) and **CRC-16/CCITT-FALSE** frame integrity.
  - Zero server tracking of routine V2P movement; beacons exist strictly in an in-memory 5-second ring buffer.
- **On-Device Sensor Fusion & 4-Gate Crash Detector:**
  - **Travel Mode Classifier ([`mode-classifier.ts`](mobile/src/core/sensors/mode-classifier.ts)):** Distinguishes Stationary, Pedestrian, Two-Wheeler, and Four-Wheeler Driver with 3-window (6 s) hysteresis and manual mode chips (`Auto`, `Pedestrian`, `2-Wheeler`, `4W Driver`).
  - **4-Gate Crash Detector ([`crash-detector.ts`](mobile/src/core/sensors/crash-detector.ts)):** Arms only above `EXPO_PUBLIC_CRASH_ARM_SPEED_KMH` (`20 km/h` default) so phone drops never false-trigger SOS, followed by high-G impact check, post-impact stillness verification, and a 15-second cancel countdown.
  - **Offline Twilight & Fog Evaluator ([`twilight.ts`](mobile/src/core/sensors/twilight.ts)):** Uses astronomical solar elevation + ambient light sensor heuristics (or manual Low-Vis toggle).
- **Offline DTN SOS Store & Re-Broadcast ([`dtn-store.native.ts`](mobile/src/core/storage/dtn-store.native.ts)):**
  - Persists captured `SOS_CRASH` / `SOS_CANCEL` packets and near-miss events locally in SQLite (`expo-sqlite`) for relay until cellular connectivity returns.
- **Interactive Stage Demo ([`stage-demo-screen.tsx`](mobile/src/screens/stage-demo-screen.tsx)):**
  - Built-in synthetic scenarios (`Night Two-Wheeler Ahead`, `Blind Junction Crossing`, `Bus & Service-Road Suppression`, `Dead-Zone Crash SOS Relay`) for indoor demonstrations.

---

## System Architecture

```mermaid
flowchart TD
    subgraph VRU ["Vulnerable Road User / Rider Node (Zero-Internet)"]
        S1["GPS (1Hz) + IMU + Pedometer + Light Sensor + Astronomic Twilight"]
        S2["Mode Classifier (Pedestrian / 2-Wheeler / 4-Wheeler / Stationary)"]
        S3["4-Gate Crash Detector (>20 km/h Arm + High-G + Stillness + 15s Cancel)"]
        S4["Privacy Encoder: 5m Quantized Grid + 5-Min Rotating ID + CRC-16"]
        S5["Dual-PHY BLE Advertiser: LE Coded S=8 + Legacy 1M"]
        S1 --> S2 --> S4 --> S5
        S1 --> S3 --> S4
    end

    subgraph Receiver ["Approaching Rider / Pedestrian (Foreground Service + Keep-Awake)"]
        C1["Native BLE Scanner (LOW_LATENCY, PHY_LE_ALL_SUPPORTED)"]
        C2["Kinematic Threat Engine (+-30 deg Cone, +-12m Corridor, CPA, RSSI Fallback)"]
        C3["Radar HUD + Haptics + Expo Speech TTS Distance Callouts"]
        C4["SQLite DTN Store (SOS Relay + Near-Miss Log)"]
        C1 --> C2 --> C3
        C1 --> C4
        C2 -- "Urgent Near-Miss" --> C4
    end

    subgraph Planned ["Planned Cloud & Hardware Extensions (See docs/)"]
        B1["FastAPI + PostGIS Backhaul Sync & Blackspot Heatmap"]
        B2["Optional ESP32/nRF52 Coin-Cell VRU Tags"]
    end

    S5 -- "Connectionless 22B V2P / 21B SOS" --> C1
    C4 -. "Future Cellular Backhaul" .-> B1
    B2 -. "Same 22B Packet Format" .-> C1
```

---

## Repository Structure

```text
roadsafety/
├── docs/                                   # Engineering design & protocol specifications
│   ├── architecture-and-fixes.md           # RF trade-offs, privacy model & OEM survival
│   ├── ble-protocol-spec.md                # 22B V2P_PROXIMITY & 21B SOS_CRASH layouts
│   ├── sensor-fusion-and-threat-engine.md  # Mode classifier, crash gates & TTC/CPA math
│   └── implementation-plan-and-demo.md     # Full-stack blueprint & stage demo script
└── mobile/                                 # Expo SDK 58 + Kotlin Android app
    ├── .env                                # Runtime thresholds (inlined into JS bundle)
    ├── .env.example                        # Template for custom builds
    ├── app.json                            # Expo config (`com.roadsafety.mesh`)
    ├── package.json                        # Scripts & dependencies
    ├── modules/v2p-ble-mesh/               # Custom Expo native module (Kotlin BLE 5 + FGS)
    │   ├── src/index.ts
    │   └── android/src/main/java/expo/modules/v2pblemesh/
    │       ├── V2pBleMeshModule.kt
    │       └── V2pMeshForegroundService.kt
    └── src/
        ├── app/                            # Expo Router tabs (`index`, `beacon`, `demo`)
        ├── components/                     # Radar cone visualization, crash overlay, tabs
        ├── core/
        │   ├── config/mesh-config.ts       # Static EXPO_PUBLIC_* config loader
        │   ├── engine/threat-engine.ts     # Forward cone, CPA & RSSI fallback + tests
        │   ├── mesh/safety-mesh-context.tsx# Live BLE/sensor orchestrator & KeepAwake
        │   ├── protocol/packet-codec.ts    # Binary packet codec & CRC-16 + tests
        │   ├── sensors/                    # Crash detector, mode classifier, twilight + tests
        │   └── storage/                    # SQLite native DTN store + web fallback
        └── screens/                        # Radar HUD, Beacon & SOS, Stage Demo UI
```

---

## Dynamic `.env` Threshold Configuration

All detection thresholds live in [`mobile/.env`](mobile/.env) (copied from [`mobile/.env.example`](mobile/.env.example)) and are read via static `process.env.EXPO_PUBLIC_*` property lookups in [`mesh-config.ts`](mobile/src/core/config/mesh-config.ts) so Expo Metro inlines them at bundle time:

| Variable | Default | Range | Purpose |
| :--- | :--- | :--- | :--- |
| `EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH` | `0` | `0`–`120` | Minimum bike/closing speed (`km/h`) required to alert; `0` keeps pedestrian alerts active even while stopped or creeping |
| `EXPO_PUBLIC_FORWARD_ALERT_RANGE_M` | `80` | `5`–`max` | Forward cone distance (`m`) used for low-speed / stationary awareness |
| `EXPO_PUBLIC_MAX_DETECTION_RANGE_M` | `150` | `20`–`300` | Maximum GPS geometric evaluation distance (`m`) |
| `EXPO_PUBLIC_SPEAK_ADVISORY_IN_LOW_VIS` | `true` | `true`/`false` | Speak live TTS distance updates for `ADVISORY` targets in dark / winter fog mode |
| `EXPO_PUBLIC_TTS_COOLDOWN_MS` | `4500` | `1000`–`30000` | Minimum interval (`ms`) between repeated voice announcements per target |
| `EXPO_PUBLIC_CRASH_ARM_SPEED_KMH` | `20` | `5`–`80` | Speed (`km/h`) required to arm automatic crash SOS |

> **Note:** Because Expo inlines `EXPO_PUBLIC_*` variables during bundling, any changes to `mobile/.env` require rebuilding the APK (or restarting Metro for dev builds).

---

## Getting Started

### Prerequisites
- **Node.js** (20+) & npm
- **Android SDK** + JDK 21 (for native `v2p-ble-mesh` builds)
- **Physical Android 8+ devices** with Bluetooth Low Energy & Location enabled (BLE 5.0 `LE Coded PHY` recommended for extended range; legacy `1M PHY` fallback works on all BLE devices)

### 1. Install Dependencies & Run Checks

```bash
cd mobile
npm install
npx tsc --noEmit
npm test
npm run lint
```

Currently all **22 core unit tests** across protocol codec, threat engine, crash detector, mode classifier, and twilight heuristic pass via `node --test`.

### 2. Configure Environment (Optional)

```bash
cp .env.example .env
# Edit EXPO_PUBLIC_* thresholds in mobile/.env as needed
```

### 3. Install Prebuilt APK or Build From Source

- **Prebuilt Signed Android APK:** Download `app-release.apk` from [GitHub Releases (`v1.0.0`)](https://github.com/Sayan-CtrlZ/RoadPulse/releases/tag/v1.0.0).

For development builds with a connected device:

```bash
cd mobile
npx expo run:android
```

For a standalone signed release APK (once native Android project files are generated via `npx expo prebuild --platform android`):

```bash
cd mobile/android
./gradlew assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

### 4. Two-Phone Hardware Verification

Verified on **Samsung Galaxy M14 5G (`SM-E146B`, Android 15)** over USB alongside **Realme (`RMX3945`, Android 15)** over ADB Wireless Debugging:
- Both devices advertised simultaneously on **`LE_CODED`** and **`LE_1M`** and scanned continuously in `LOW_LATENCY` mode.
- With Phone 1 in **2-Wheeler** mode (`0 km/h`, `Low-Vis • Min ≥ 0 km/h`) and Phone 2 in **Pedestrian** mode, both phones detected each other cleanly over real BLE packets (`PEDESTRIAN • 1m AHEAD` and `TWO-WHEELER • 1m AHEAD` via RSSI fallback indoors without GPS lock).
- For outdoor range & GPS directional cone testing, take both phones outside for a `< 40 m` GPS lock, mount/hold Phone 1 on `2-Wheeler`, and walk ahead on `Pedestrian`.

---

## Documentation Index

- [Architecture & Engineering Fixes](docs/architecture-and-fixes.md) — RF constraints, privacy protections, DTN vs. Wi-Fi Direct analysis
- [BLE Binary Protocol Spec (v1)](docs/ble-protocol-spec.md) — Byte-by-byte `V2P_PROXIMITY` & `SOS_CRASH` packet specification
- [On-Device Sensor Fusion & Threat Engine](docs/sensor-fusion-and-threat-engine.md) — Classifier state machine, 4-gate crash pipeline, TTC & CPA equations
- [Implementation Plan & Hackathon Demo Blueprint](docs/implementation-plan-and-demo.md) — Planned FastAPI/PostGIS backend schema, React dispatch dashboard & stage demo guide
- [Mobile Package Guide](mobile/README.md) — Expo development & script reference

---

## License

MIT — see [`mobile/LICENSE`](mobile/LICENSE).
