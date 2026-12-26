# RoadPulse (App: RoadSafe Mesh) — Offline BLE 5.0 V2P Safety Mesh & DTN SOS

> **Road Safety Innovation Challenge & Hackathon** · Proof of Concept (`mobile/`)  
> Prebuilt Signed APK: [`v1.0.0` Release (`app-release.apk`)](https://github.com/Sayan-CtrlZ/RoadPulse/releases/tag/v1.0.0)

---

## 1. Theme and Problem

- **Theme:** Theme 02 — Protecting Two-Wheeler Riders and Pedestrians
- **Problem:** At night, in winter fog, around blind curves, and on unlit roads, two-wheeler riders and pedestrians are often invisible to approaching vehicles until headlights reach them—leaving too little time to brake or steer clear. When a crash occurs in a cellular dead zone or remote highway stretch, cloud-based navigation and SOS apps fail completely, delaying emergency response during the golden hour.

---

## 2. Solution Overview

**RoadPulse** (app name: **RoadSafe Mesh**) is a **100% software-only, zero-internet** peer-to-peer **Vehicle-to-Pedestrian (V2P)** proximity radar and **Delay-Tolerant Networking (DTN)** crash SOS mobile app built with **React Native (Expo SDK 58)** and a custom **Kotlin Android BLE 5.0 native module** (`v2p-ble-mesh`).

- **Who uses it:**
  - **Vulnerable Road Users (Pedestrians & Two-Wheeler Riders):** Broadcast tiny anonymous BLE beacons continuously without internet or pairing.
  - **Approaching Drivers / Riders (Four-Wheelers & Two-Wheelers):** Receive a real-time **±30° forward-cone Radar HUD**, visual distance alerts, haptics, and hands-free voice callouts (*"Caution! Pedestrian 8 meters ahead"*).
  - **Authorities / Emergency Responders (Planned Extension):** Receive opportunistic relayed SOS crash alerts and anonymized near-miss blackspot logs once a passing phone regains 4G/5G.

---

## 3. How It Works

### Approach & Core Features
- **Dual-PHY Connectionless BLE Mesh ([`V2pBleMeshModule.kt`](mobile/modules/v2p-ble-mesh/android/src/main/java/expo/modules/v2pblemesh/V2pBleMeshModule.kt)):**
  - Simultaneously advertises on **BLE 5.0 `LE Coded PHY (S=8)`** (long-range extended advertising) and **Legacy `1M PHY`** (Android 8+ compatibility).
  - Scans continuously in `LOW_LATENCY` mode (`PHY_LE_ALL_SUPPORTED`, `legacy=false`) filtering `0xFFFF` Manufacturer Data payloads (`0xA0`/`0xA4`/`0xA8` headers).
  - Updates payloads in-place via `setAdvertisingData` inside a foreground service ([`V2pMeshForegroundService.kt`](mobile/modules/v2p-ble-mesh/android/src/main/java/expo/modules/v2pblemesh/V2pMeshForegroundService.kt)) with wake-lock management.
- **Dynamic Zero-Speed & Winter Fog Alerts ([`threat-engine.ts`](mobile/src/core/engine/threat-engine.ts)):**
  - Configurable down to **`0 km/h`** (`EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH=0`) so riders stopped or crawling in dense fog still receive pedestrian warnings.
  - **±30° Forward Cone & ±12 m Lateral Corridor Filtering** using 5.5 m privacy-quantized GPS (`quantizeCoordE7`), **Blind-Intersection CPA**, **Co-Traveler / Bus Suppression**, and **Point-Blank Same-Cell Handling** (`< 6 m`).
  - **Automatic BLE RSSI Fallback (`RSSI_FALLBACK`):** Seamlessly switches to smoothed RSSI proximity alerts indoors or whenever GPS accuracy is `> 40 m`.
  - **Hands-Free Voice & Haptics:** `expo-speech` TTS distance updates + `expo-keep-awake` for dashboard use.
- **Privacy-First Binary Protocol ([`packet-codec.ts`](mobile/src/core/protocol/packet-codec.ts)):**
  - **22-byte `V2P_PROXIMITY`** and **21-byte `SOS_CRASH`** frames with **CRC-16/CCITT-FALSE** integrity and **5-minute rotating 48-bit ephemeral IDs** (`generateEphemeralIdHex`). Zero server tracking of routine movement.
- **On-Device Sensor Fusion & 4-Gate Crash Detector:**
  - **Mode Classifier ([`mode-classifier.ts`](mobile/src/core/sensors/mode-classifier.ts)):** Auto-detects Stationary, Pedestrian, Two-Wheeler, and Four-Wheeler (6 s hysteresis) with manual chips (`Auto`, `Pedestrian`, `2-Wheeler`, `4W Driver`).
  - **4-Gate Crash Detector ([`crash-detector.ts`](mobile/src/core/sensors/crash-detector.ts)):** Arms above `EXPO_PUBLIC_CRASH_ARM_SPEED_KMH` (`20 km/h` default) to prevent drop false-positives, checks high-G impact + post-impact stillness, then runs a **15-second cancel countdown**.
  - **Offline Twilight & Fog Evaluator ([`twilight.ts`](mobile/src/core/sensors/twilight.ts)):** Astronomical solar elevation + ambient light heuristic (or manual Low-Vis toggle).
- **Offline DTN SOS Store ([`dtn-store.native.ts`](mobile/src/core/storage/dtn-store.native.ts)):**
  - Persists captured `SOS_CRASH` / `SOS_CANCEL` packets and near-miss events in SQLite (`expo-sqlite`) for relay until cellular connectivity returns.
- **Interactive Stage Demo ([`stage-demo-screen.tsx`](mobile/src/screens/stage-demo-screen.tsx)):**
  - Built-in scenarios (`Night Two-Wheeler Ahead`, `Blind Junction Crossing`, `Bus & Service-Road Suppression`, `Dead-Zone Crash SOS Relay`).

### System Architecture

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

### Repository Structure

```text
roadsafety/
├── docs/                                   # Engineering design & protocol specs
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
    └── src/
        ├── app/                            # Expo Router tabs (`index`, `beacon`, `demo`)
        ├── components/                     # Radar cone visualization, crash overlay, tabs
        ├── core/                           # Config, threat engine, BLE context, protocol, sensors, SQLite
        └── screens/                        # Radar HUD, Beacon & SOS, Stage Demo UI
```

---

## 4. Setup and Run

### Prerequisites
- **Node.js** (20+) & npm
- **Android SDK** + JDK 21 (for native `v2p-ble-mesh` builds)
- **Physical Android 8+ devices** with Bluetooth Low Energy & Location enabled (BLE 5.0 `LE Coded PHY` recommended; legacy `1M PHY` works on all BLE devices)

### Option A: Quick Install (Prebuilt APK)
1. Download `app-release.apk` from [GitHub Releases (`v1.0.0`)](https://github.com/Sayan-CtrlZ/RoadPulse/releases/tag/v1.0.0).
2. Sideload on 2 Android phones and grant **Nearby Devices / Bluetooth**, **Location**, and **Notifications** permissions. Set Battery Optimization to **Unrestricted**.
3. Turn **Airplane Mode ON** and toggle **Bluetooth ON** to test fully offline.

### Option B: Build & Run From Source

```bash
cd mobile
npm install
npx tsc --noEmit
npm test
npm run lint
```

Optional `.env` threshold configuration (requires rebuild because Expo inlines `EXPO_PUBLIC_*` at bundle time):

```bash
cp .env.example .env
```

| Variable | Default | Range | Purpose |
| :--- | :--- | :--- | :--- |
| `EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH` | `0` | `0`–`120` | Minimum speed (`km/h`) to alert (`0` keeps stopped/crawling warnings active) |
| `EXPO_PUBLIC_FORWARD_ALERT_RANGE_M` | `80` | `5`–`max` | Forward cone distance (`m`) for low-speed / stationary awareness |
| `EXPO_PUBLIC_MAX_DETECTION_RANGE_M` | `150` | `20`–`300` | Maximum GPS geometric evaluation distance (`m`) |
| `EXPO_PUBLIC_SPEAK_ADVISORY_IN_LOW_VIS` | `true` | `true`/`false` | Speak live TTS updates for `ADVISORY` targets in dark/fog mode |
| `EXPO_PUBLIC_TTS_COOLDOWN_MS` | `4500` | `1000`–`30000` | Minimum interval (`ms`) between repeated voice alerts per target |
| `EXPO_PUBLIC_CRASH_ARM_SPEED_KMH` | `20` | `5`–`80` | Speed (`km/h`) required to arm automatic crash SOS |

Run on a connected Android device:

```bash
npx expo run:android
```

Or build a standalone signed release APK (after `npx expo prebuild --platform android`):

```bash
cd android
./gradlew assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

---

## 5. Data or Components

- **Reference Data (Problem Evidence):**
  - Ministry of Road Transport and Highways (MoRTH), *"Road Accidents in India 2024"* — Two-wheeler occupants (**46.2%**) and pedestrians (**20.6%**) account for **66.8%** of road fatalities; **66.1%** of deaths occur in the **18–45** age group.
- **Hardware / Components List & Cost:**

| Component | Quantity | Unit Cost | Notes |
| :--- | :--- | :--- | :--- |
| Existing Android 8+ Smartphone (with BLE) | 2+ (per demo) | ₹0 (user-owned) | BLE 5.0 `LE Coded PHY` recommended; `1M PHY` fallback built-in |
| Roadside Infrastructure / Custom Hardware | 0 | **₹0** | 100% software-only PoC |
| Cloud Hosting (Planned SOS Dashboard) | Optional | Minimal | FastAPI + PostgreSQL/PostGIS only needed for opportunistic backhaul sync |

- **Core Software Stack:** React Native (Expo SDK 58), TypeScript, Kotlin (`V2pBleMeshModule`), `expo-sqlite`, `expo-speech`, `expo-keep-awake`, Node test runner (`node --test`).

---

## 6. Results

### Tests, Conditions & Measured Numbers
- **Unit Test Suite:** All **22 core unit tests** pass (`npm test` via `node --test`), covering binary packet codec/CRC-16, forward-cone threat engine, 4-gate crash detector, mode classifier, and twilight heuristic.
- **Two-Phone Offline Hardware Verification:**
  - **Devices:** Samsung Galaxy M14 5G (`SM-E146B`, Android 15) + Realme (`RMX3945`, Android 15)
  - **Conditions:** Indoor testing, Airplane Mode / zero internet, simultaneous `LE_CODED` + `LE_1M` advertising, `LOW_LATENCY` continuous scanning
  - **Result:** With Phone 1 in **2-Wheeler** mode (`0 km/h`, `Low-Vis • Min ≥ 0 km/h`) and Phone 2 in **Pedestrian** mode, both devices exchanged live BLE packets and displayed accurate proximity alerts (`PEDESTRIAN • 1m AHEAD` and `TWO-WHEELER • 1m AHEAD`) via automatic `RSSI_FALLBACK`.

### Where It Fails / Known Limitations
- **GPS-Less / Indoor Environments:** Without a `< 40 m` outdoor GPS fix, directional cone filtering cannot compute bearing and falls back to non-directional `RSSI_FALLBACK` distance estimation.
- **RF Obstacles & Weather:** Heavy rain, foliage, concrete dividers, and blind-wall obstructions attenuate BLE signals and reduce effective range significantly compared to clear line-of-sight (`~120 m` → `~30–50 m`).
- **OS Background Restrictions:** Aggressive OEM battery savers on Android can kill background BLE scanning unless users allow the foreground service notification and disable battery optimization.
- **iOS Background Limits:** Current PoC targets Android (`v2p-ble-mesh`); iOS restricts background `LE Coded PHY` advertising/scanning compared to Android.

---

## 7. Demo and Pitch Links

- **Demo Video (≤ 2 min):** [Watch Demo Video on Google Drive](https://drive.google.com/file/d/1YeUrdy23DKWNzx-4yiSfwWmXAxuRhC8O/view?usp=sharing)
- **Pitch Deck:** [View Pitch Deck Folder on Google Drive](https://drive.google.com/drive/folders/1bwwEN0_XSHkyYLaAsOpnEIy4mz_sep6G)
- **Prebuilt Signed APK (`v1.0.0`):** [GitHub Releases](https://github.com/Sayan-CtrlZ/RoadPulse/releases/tag/v1.0.0)

---

## 8. Team

| Member | Role | What They Built |
| :--- | :--- | :--- |
| **Akshita Garg** | Team Leader · Research & Documentation Lead | Complete project ideation, MoRTH 2024 research & evidence, idea submission, demo video script/production, pitch deck, README |
| **Sayan Shil** | Android Development Lead | React Native / Expo app, custom Kotlin BLE 5.0 native module (`v2p-ble-mesh`), dual-PHY advertising/scanning, threat engine, packet codec & SQLite DTN store |
| **Uttkarsh Patel** | Testing Lead | Offline 2-phone hardware verification, edge-case testing (indoor RSSI fallback, foreground service stability) & QA validation |
---

## Documentation Index

- [Architecture & Engineering Fixes](docs/architecture-and-fixes.md)
- [BLE Binary Protocol Spec (v1)](docs/ble-protocol-spec.md)
- [On-Device Sensor Fusion & Threat Engine](docs/sensor-fusion-and-threat-engine.md)
- [Implementation Plan & Hackathon Demo Blueprint](docs/implementation-plan-and-demo.md)
- [Mobile Package Guide](mobile/README.md)

## License

MIT — see [`mobile/LICENSE`](mobile/LICENSE).
