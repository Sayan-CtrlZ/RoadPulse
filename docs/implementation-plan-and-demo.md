# Implementation Plan & Hackathon Demo Blueprint

A practical build plan structured for rapid hackathon execution across **Android (Kotlin)**, **FastAPI + PostGIS**, and **React**.

---

## 1. Proposed Repository Structure

```text
roadsafety/
├── android/                        # Kotlin Jetpack Compose App
│   ├── app/src/main/java/.../
│   │   ├── ble/
│   │   │   ├── PacketCodec.kt      # Exact 22B V2P & 21B SOS binary encode/decode + CRC16
│   │   │   ├── BleAdvertiser.kt    # Dual-PHY (LE Coded S=8 + Legacy 1M fallback)
│   │   │   └── BleScanner.kt       # ScanSettings(legacy=false, PHY_LE_ALL_SUPPORTED)
│   │   ├── sensors/
│   │   │   ├── ModeClassifier.kt   # Step/GPS/Roll-vs-LatAccel/Car-BT state machine
│   │   │   ├── CrashDetector.kt    # 4-gate pre-speed + impulse + stillness + 15s cancel
│   │   │   └── TwilightHelper.kt   # Offline solar elevation calculation
│   │   ├── engine/
│   │   │   ├── ThreatEngine.kt     # Projection, bus suppression, TTC, CPA, RSSI fallback
│   │   │   └── SosRelayManager.kt  # Room DTN queue + WorkManager backhaul sync
│   │   ├── service/
│   │   │   └── SafetyMeshService.kt # ForegroundService (location | connectedDevice)
│   │   └── ui/
│   │       ├── DriverHudScreen.kt  # Radar cone + TTS alerts + offline relay badge
│   │       ├── VruBeaconScreen.kt  # Mode pill + battery-safe TX indicator + SOS button
│   │       └── DemoSimPanel.kt     # Virtual trajectory & crash trigger for stage demo
├── backend/                        # FastAPI + PostGIS
│   ├── main.py                     # REST + WebSocket push to React dashboard
│   ├── models.py                   # SQLAlchemy / GeoAlchemy2 models
│   ├── schemas.py                  # Pydantic payloads
│   └── docker-compose.yml          # PostGIS 16 + FastAPI
├── dashboard/                      # React + MapLibre/Leaflet
│   └── src/
│       ├── LiveDispatchMap.tsx     # Incoming DTN SOS incidents with hop count & age
│       └── BlackspotHeatmap.tsx    # PostGIS ST_ClusterDBSCAN night near-miss hotspots
└── firmware/ (optional bonus)      # 40-line ESP32-C3 / nRF52 Arduino sketch broadcasting 22B V2P tag
```

---

## 2. Backend & PostGIS Schema (`FastAPI + PostgreSQL/PostGIS`)

### Core Tables
1. **`sos_incidents`**
   - `event_id` (`BIGINT PRIMARY KEY` — 32-bit unsigned ID deduplicated across all carriers)
   - `crash_location` (`GEOGRAPHY(POINT, 4326)`)
   - `vru_class`, `severity`, `peak_g`, `victim_battery_pct`
   - `occurred_at_utc` (`TIMESTAMPTZ` computed on server as `NOW() - age_seconds`)
   - `first_relayed_at_utc` (`TIMESTAMPTZ`)
   - `max_hop_count` (`SMALLINT`), `relay_report_count` (`INT`), `status` (`'ACTIVE' | 'CANCELED' | 'DISPATCHED'`)
2. **`near_miss_events`**
   - `id` (`UUID PRIMARY KEY`)
   - `location` (`GEOGRAPHY(POINT, 4326)` — snapped to 25m spatial grid for privacy)
   - `vru_class`, `min_ttc_sec`, `is_night` (`BOOLEAN`), `time_bucket_hour` (`TIMESTAMPTZ`)

### Essential Endpoints
- `POST /api/v1/sos/relay` — Upserts by `event_id`, increments `relay_report_count`, broadcasts over WebSocket to React dispatch map.
- `POST /api/v1/nearmiss/batch` — Bulk-inserts offline-queued anonymized near-miss events from Driver Mode phones.
- `GET /api/v1/analytics/blackspots?night_only=true` — Runs `ST_ClusterDBSCAN(location::geometry, eps := 0.001, minpoints := 3)` in PostGIS to surface high-risk unlit road corridors and blind crossings.

---

## 3. Build Phases (Recommended Priority Order)

1. **Milestone 1 — Packet Codec & Dual-PHY BLE Loop (Day 1):**
   Implement `PacketCodec.kt` + unit tests verifying exact 22B/21B framing and CRC16, then test Phone A advertising → Phone B scanning at 20m, 50m, 100m (`Coded PHY` vs `Legacy 1M`).
2. **Milestone 2 — Threat Engine & TTS Driver HUD (Day 1–2):**
   Build `ThreatEngine.kt` with forward cone + lateral corridor + TTC + bus suppression + Android `TextToSpeech`. Add `DemoSimPanel` virtual coordinates so you can test moving trajectories indoors at a desk.
3. **Milestone 3 — Sensor Mode Classifier & 4-Gate Crash Detector (Day 2):**
   Wire `SensorManager` + `FusedLocationProvider` + Car BT check + 15s cancel screen.
4. **Milestone 4 — DTN SOS Relay + FastAPI/PostGIS/React Dashboard (Day 3):**
   Wire Room `dtn_sos_queue`, `WorkManager` upload on `CONNECTED`, and live WebSocket SOS + PostGIS cluster heatmap on React.
5. **Milestone 5 (Bonus Differentiator) — ₹200 ESP32-C3 / nRF52 Helmet Tag:**
   Flash one cheap BLE board to emit the `vru_class=5, gps_valid=0` Manufacturer packet (`~40 lines` of C++) to prove smartphone-free pedestrian/cycle detection.

---

## 4. Stage Demo Script (Proves Everything Live in 3 Minutes)

Judges hate slideware—run this **zero-internet Airplane Mode live demo** on stage:

1. **Setup:** Show **Phone A (Pedestrian/2W)** and **Phone B (Car Driver)** both in **Airplane Mode (Zero Cellular, Zero Wi-Fi, Bluetooth ON)**, plus **React Dashboard** open on a laptop.
2. **Step 1 — Proximity & Cone Alert:** Enable virtual forward trajectory (or walk Phone A across the room). Phone B's HUD locks onto Phone A, filters out a simulated parallel-road beacon, and speaks: *"Caution! Two-wheeler 65 meters ahead."*
3. **Step 2 — Dead-Zone Crash & DTN Relay:** Tap **"Simulate 5.5G Crash"** on Phone A (shows 15s cancel countdown, then begins `SOS_CRASH` BLE broadcast while still in Airplane Mode). Pass Phone B near Phone A—within `<1s`, Phone B's screen flashes **"Offline SOS Captured (Hop 1) — Carrying to Signal"** with zero pairing prompts.
4. **Step 3 — Opportunistic Backhaul & Dispatch:** Turn **Airplane Mode OFF** on Phone B. Within seconds, `WorkManager` uploads the incident to FastAPI + PostGIS, and the crash pin (with `Exact Crash Time`, `Hop Count = 1`, `Peak G`, and `Night VRU Blackspot Layer`) pops up live on the React Dashboard.

---

## 5. Judge Q&A Cheat Sheet (IITM CoERS Readiness)

- **Q: How do you get a ±30° cone without AoA antennas?**
  *A: We don't fake AoA from RSSI—we broadcast 5m-quantized GPS + heading inside a 22-byte ephemeral V2P packet (rotating ID every 5 min, zero server logging) and compute exact longitudinal/lateral projection + TTC, with an RSSI closing-rate fallback when GPS is off.*
- **Q: Won't passengers in buses or people on footpaths spam drivers?**
  *A: Same-velocity/same-heading beacons within 10m are suppressed as co-travelers, and we combine the ±30° cone with a ±12m lateral road corridor plus `TTC < 4s` urgency gating.*
- **Q: Does BLE actually reach 80–120m into a moving car?**
  *A: Legacy 1M PHY gives 15–40m; our dual-PHY broadcaster uses BLE 5.0 `LE Coded PHY (S=8)` on `primaryPhy = PHY_LE_CODED` for 80–150m highway range while keeping a `Legacy 1M` fallback for budget phones.*
- **Q: What if a rural cyclist or pedestrian doesn't have a smartphone?**
  *A: Our scanner uses an open 22-byte Manufacturer packet, so any ₹200 coin-cell ESP32/nRF52 helmet or bicycle tag is natively detected by approaching vehicles.*
