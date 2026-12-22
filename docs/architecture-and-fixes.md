# Architecture & Engineering Fixes

This document explains *why* each design choice was upgraded for real-world Indian road conditions and Android OS constraints.

---

## 1. Solving Directional Filtering Without Breaking Privacy

### The Problem With "No GPS Shared"
Consumer smartphones have a single BLE antenna without exposed Bluetooth 5.1 IQ/AoA phase-array sampling. From a connectionless ID-only beacon, a receiver only obtains **omnidirectional RSSI**:
- It cannot distinguish `80m ahead` from `80m behind`, `80m left`, or `80m on a parallel service road`.
- Pocket attenuation (10–20 dB) + metallic vehicle cabin shielding (10–15 dB) causes RSSI-to-distance estimates to fluctuate by >2x.

### The Fix: Ephemeral Peer-to-Peer Micro-BSM
Following global V2P / SAE J2735 Basic Safety Message principles, the VRU broadcasts **coarse local position + heading + speed** peer-to-peer over BLE:
1. **5-Meter Grid Quantization:** Before packing coordinates, round latitude/longitude to ~5m increments (`5e-5°`). This is more than accurate enough for collision trajectory calculation while preventing pinpoint tracking.
2. **Stationary Suppression:** When the phone is stationary indoors or off-road for >60 seconds, VRU broadcasting automatically pauses (no home/work location leakage).
3. **5-Minute Rotating Ephemeral ID:** The 48-bit sender ID rotates every 300 seconds and whenever a new movement session starts.
4. **Zero Persistence on Receivers:** Approaching vehicles hold decoded beacons strictly in an **in-memory ring buffer (5-second TTL)**. Beacons are never logged to disk or uploaded to any cloud server (only aggregated *near-miss* coordinates when `TTC < 3.5s` are queued anonymously).

### Dual-Mode Fallback (When GPS Is Unavailable)
If `gps_valid == 0` (e.g., tunnel, dense foliage, battery saver, or a ₹200 hardware BLE tag without GPS), the receiver automatically switches from geometric TTC to **smoothed RSSI closing-rate detection (`d(RSSI)/dt > threshold`)** and issues a non-directional advisory: *"Slow down: Unlocated pedestrian/rider nearby."*

---

## 2. Replacing Wi-Fi Direct With BLE Store-Carry-Forward (DTN)

### Why Wi-Fi Direct Fails on Highways
On Android, `WifiP2pManager` requires:
1. Peer discovery (`1–5s`),
2. Group Owner negotiation + WPS handshake + DHCP (`3–10s`),
3. Frequent OS permission prompts on first connect.

Two cars crossing in opposite directions at 60 km/h each (`120 km/h = 33.3 m/s` closing speed) remain within 100m Wi-Fi range for **~3–5 seconds total**—insufficient for P2P session establishment.

### Why Connectionless BLE DTN Works
- A complete crash payload (`EventID`, exact `Lat/Lon`, `AgeSeconds`, `HopCount`, `PeakG`, `Battery%`, `CRC16`) fits in **21 bytes**.
- Any passing car running Driver Mode receives the advertisement in **<200 ms with zero pairing or user interaction**.
- **Bidirectional Epidemic Carry:**
  - The crashed phone switches to `SOS_CRASH` broadcast (`100 ms` interval).
  - Passing Car A stores the incident in local SQLite (`Room`), increments `hop_count`, and schedules a `WorkManager` upload (`NetworkType.CONNECTED`).
  - Car A *also* re-broadcasts the `SOS_CRASH` frame over BLE for 5 minutes (or until uploaded) so **oncoming vehicles heading back toward towns/towers** can carry it out of the dead zone faster.
- **Clock-Skew Independence:** Rather than using wall-clock timestamps (which can drift offline), each node tracks **relative age in seconds** using `SystemClock.elapsedRealtime()`. When the carrier hits 4G/5G, FastAPI computes `incident_time = server_utc_now - total_age_seconds`.

---

## 3. BLE 5.0 Long Range (`LE Coded PHY`) & Dual-Mode Compatibility

### Stopping Distance Reality Check
At **80 km/h (22.2 m/s)** overtaking a **30 km/h (8.3 m/s)** two-wheeler (`13.9 m/s` closing speed), driver reaction (1.5s) + braking distance (~40m) requires **~61m minimum warning distance**.
- Legacy **BLE 1M PHY** inside a car typically yields **15–40m** (~1.5–2.5s warning)—helpful at city speeds (30–45 km/h), insufficient on rural highways.
- **BLE 5.0 `LE Coded PHY` (S=8, 125 kbps)** reaches **80–150m+** line-of-sight (~6–10s warning).

### Critical Android Implementation Rules
1. **Primary PHY Trap:** If you set `primaryPhy = PHY_LE_1M` and `secondaryPhy = PHY_LE_CODED`, range is still capped by the 1M primary advertising channel! For true long range, set **`primaryPhy = PHY_LE_CODED`** AND **`secondaryPhy = PHY_LE_CODED`** (with `TX_POWER_HIGH`).
2. **Legacy Device Fallback:** Many budget Indian smartphones return `BluetoothAdapter.isLeCodedPhySupported() == false`. Check device capability at startup and run **two simultaneous `AdvertisingSet` instances** when supported:
   - Set A: `LE Coded PHY` (long-range highway warning, `250 ms` interval)
   - Set B: `Legacy 1M PHY` (universal compatibility for all Android 8+ phones, `300 ms` interval)
3. **Scanner Configuration:** On the car side, you **must** configure `ScanSettings.Builder().setLegacy(false).setPhy(ScanSettings.PHY_LE_ALL_SUPPORTED)`—otherwise Android silently ignores all BLE 5 Extended / Coded PHY frames!

---

## 4. Battery, OEM Background Killers & Night-Mode Triggering

### Asymmetric Power Budget
- **VRU Mode (Pedestrian / 2W):** **Advertise-only** (no continuous BLE scanning!). Advertising at 250–350 ms + 1 Hz Fused Location consumes **~3–5% battery/hour** and works reliably with the screen off inside a `ForegroundService`.
- **Driver Mode (4W):** Performs continuous `SCAN_MODE_LOW_LATENCY` + high-rate GPS + TTS alerts. Intended for mounted/charging phones; auto-activates when connected to **Car Bluetooth HFP/A2DP** or **Android Auto**, or via a 1-tap toggle.

### Handling Indian OEM Battery Savers (MIUI, ColorOS, FunTouch, OneUI)
- Require a persistent `ForegroundService` (`foregroundServiceType="location|connectedDevice"` on Android 14+).
- Include an onboarding check for `PowerManager.isIgnoringBatteryOptimizations()` with a direct deep-link to exempt the app.
- Use a **Filtered `ScanFilter`** on Manufacturer ID so Android allows scanning even if the driver's screen dims/locks.

### Night / Low-Visibility Detection Without Pocket Traps
- A phone inside a pocket always reads `0 lux` on `TYPE_LIGHT`.
- Never rely solely on ambient light! Compute **local astronomical sunset/sunrise** offline from GPS `(lat, lon)` + date (using NOAA solar elevation equations, <20 lines of code), and optionally check `TYPE_LIGHT < 30 lux` *only* when `TYPE_PROXIMITY` indicates the phone is unpocketed (e.g., handlebar mount).

---

## 5. Solving the Adoption ("Chicken-and-Egg") Problem

Judges at IITM CoERS will ask: *"What if the rural pedestrian or cyclist doesn't have your app?"*

1. **Zero-App Hardware Tag Compatibility (₹150–₹250):**
   Because the receiver decodes a public, connectionless BLE Manufacturer packet (`vru_class = 101`, `gps_valid = 0`), a **₹200 nRF52810/ESP32-C3 coin-cell beacon** clipped to a bicycle, helmet, bullock cart, or child's schoolbag broadcasts the exact same VRU beacon for months on a CR2032 battery—detectable by every Driver Mode phone via RSSI closing-rate.
2. **High-Density Night Cohorts First:**
   Deployment targets **highway truck/bus fleets** (receiver side) and **night delivery riders / highway commuters** (transmitter side), creating immediate network density on high-fatality corridors.
3. **CoERS Near-Miss Blackspot Value:**
   Even when no crash occurs, anonymized `TTC < 3.5s` events create a **leading-indicator VRU risk heatmap** in PostGIS for NHAI / PWD / traffic police—giving infrastructure value from day one.
