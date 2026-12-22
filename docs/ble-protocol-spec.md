# BLE Binary Protocol Specification (v1)

All packets are transmitted **connectionlessly** inside Bluetooth Low Energy **Manufacturer Specific Data (`AD Type 0xFF`)** using test/development Company ID `0xFFFF` (replace with a registered Bluetooth SIG Company ID for production).

---

## 1. Frame Budget & Dual-PHY Compatibility

| Transport Mode | Max App Payload | Overhead | Total PDU Used | Target Devices |
| :--- | :--- | :--- | :--- | :--- |
| **Legacy BLE 4.x (`ADV_NONCONN_IND`)** | **24 bytes** | 3B Flags + 4B Mfg Header | 29–31 / 31 bytes | All Android 8+ phones & ₹200 tags |
| **BLE 5.0 Extended (`LE Coded PHY`, S=8)** | **24–254 bytes** | Extended Adv Header | Kept ≤ 24 bytes | BLE 5 Coded PHY capable phones (80–150m+) |

> **Why keep Extended payloads small (21–22 bytes)?**
> At `LE Coded PHY (S=8, 125 kbps)`, airtime is 8× longer than `1M PHY`. Keeping payloads to 21–22 bytes limits airtime to **~2–3 ms per packet**, minimizing collisions in dense Indian urban traffic.

---

## 2. Packet A: `V2P_PROXIMITY` (22 Bytes)

Used by Pedestrians, Bicycles, Two-Wheelers, Stationary Roadside Hazards, and Companion Hardware Tags.

| Byte Offset | Size | Field | Encoding / Bit Layout |
| :--- | :--- | :--- | :--- |
| `0` | 1B | `proto_hdr` | `[7:4]` Magic/Ver = `0xA` (`1010`), `[3:2]` MsgType = `00` (`PROXIMITY`), `[1:0]` Reserved = `00` → **`0xA0`** |
| `1` | 1B | `vru_flags` | `[7:5]` `vru_class` (`0`=Pedestrian, `1`=Bicycle/Non-Motor, `2`=Two-Wheeler, `3`=3-Wheeler/Auto, `4`=Stationary Hazard, `5`=Hardware Tag)<br>`[4]` `gps_valid` (`1`=Valid GPS, `0`=No GPS / RSSI fallback)<br>`[3]` `low_vis` (`1`=Night/Fog active)<br>`[2]` `is_moving` (`1` if `speed > 0.8 m/s`)<br>`[1:0]` `acc_bucket` (`00` <5m, `01` 5–15m, `10` 15–40m, `11` >40m) |
| `2..7` | 6B | `ephemeral_id` | 48-bit cryptographically random session ID (rotates every **300s** or on stationary→moving transition) |
| `8..11` | 4B | `lat_q_e7` | Signed `int32` Big-Endian: `round(lat / 5e-5) * 500` (~5.5m privacy grid in $10^{-7\circ}$ units; `0` if `gps_valid=0`) |
| `12..15` | 4B | `lon_q_e7` | Signed `int32` Big-Endian: `round(lon / 5e-5) * 500` (~5.5m privacy grid in $10^{-7\circ}$ units; `0` if `gps_valid=0`) |
| `16` | 1B | `heading_brg` | `uint8`: `round(bearing_deg * 256 / 360) & 0xFF` (`1.406°/LSB`; `0xFF` if stationary/invalid) |
| `17` | 1B | `speed_kmh` | `uint8`: `min(254, round(speed_kmh))` (`255` = unknown) |
| `18` | 1B | `tx_rssi_1m` | Signed `int8`: calibrated RSSI at 1m (e.g., `-59` dBm for phones, `-65` dBm for coin-cell tags) |
| `19` | 1B | `seq_num` | `uint8`: rolling packet counter `0..255` |
| `20..21` | 2B | `crc16` | Big-Endian **CRC-16/CCITT-FALSE** (`poly=0x1021, init=0xFFFF`) computed over bytes `0..19` |

**Total: 22 bytes** (+ 4B Manufacturer header + 3B Flags = **29 bytes** ≤ 31 bytes).

---

## 3. Packet B: `SOS_CRASH` / `SOS_CANCEL` (21 Bytes)

Broadcast continuously by a crashed node after the 15-second cancel countdown expires, and re-broadcast via **BLE Store-Carry-Forward** by passing vehicles.

| Byte Offset | Size | Field | Encoding / Bit Layout |
| :--- | :--- | :--- | :--- |
| `0` | 1B | `proto_hdr` | `0xA4` = `SOS_CRASH` (`MsgType=01`), `0xA8` = `SOS_CANCEL` (`MsgType=10`) |
| `1` | 1B | `sos_flags` | `[7:5]` `vru_class`, `[4:2]` `severity` (`0..7`), `[1:0]` `trigger_src` (`00`=Auto Crash Detector, `01`=Manual SOS Button) |
| `2..5` | 4B | `event_id` | `uint32` Big-Endian random incident ID (global deduplication key in DTN cache & PostGIS) |
| `6..9` | 4B | `crash_lat_e7` | Signed `int32` Big-Endian: exact unquantized `round(lat * 1e7)` (~1.1 cm precision for ambulance dispatch) |
| `10..13` | 4B | `crash_lon_e7` | Signed `int32` Big-Endian: exact unquantized `round(lon * 1e7)` |
| `14..15` | 2B | `age_seconds` | `uint16` Big-Endian: seconds elapsed since crash (`0..65535s`, ~18.2 hrs). Increment using monotonic `elapsedRealtime()` |
| `16` | 1B | `hop_count` | `uint8`: `0` at victim, `+1` per BLE relay hop (drop/do-not-rebroadcast when `hop_count >= 6`) |
| `17` | 1B | `peak_g_x5` | `uint8`: `min(255, round(peak_g * 5))` (`0.2 G` resolution, up to `51.0 G`) |
| `18` | 1B | `battery_pct` | `uint8`: `0..100` victim battery percentage |
| `19..20` | 2B | `crc16` | Big-Endian **CRC-16/CCITT-FALSE** over bytes `0..18` |

**Total: 21 bytes** (+ 4B Manufacturer header + 3B Flags = **28 bytes** ≤ 31 bytes).

---

## 4. Android BLE Configuration Reference (Critical Gotchas)

### Advertiser (VRU & Relay Node)
```kotlin
// 1. Check capabilities once at startup
val leCodedSupported = bluetoothAdapter.isLeCodedPhySupported
val extAdvSupported = bluetoothAdapter.isLeExtendedAdvertisingSupported

// 2. Long-range BLE 5 Coded PHY set (when supported)
// CRITICAL: primaryPhy MUST be PHY_LE_CODED for true 80-150m+ range!
val codedParams = AdvertisingSetParameters.Builder()
    .setLegacyMode(false)
    .setConnectable(false)
    .setScannable(false)
    .setInterval(AdvertisingSetParameters.INTERVAL_MEDIUM) // ~250ms (100ms for SOS)
    .setTxPowerLevel(AdvertisingSetParameters.TX_POWER_HIGH)
    .setPrimaryPhy(BluetoothDevice.PHY_LE_CODED)
    .setSecondaryPhy(BluetoothDevice.PHY_LE_CODED)
    .build()

// 3. Universal Legacy 1M fallback set (runs concurrently for older/budget receivers)
val legacyParams = AdvertisingSetParameters.Builder()
    .setLegacyMode(true)
    .setConnectable(false)
    .setScannable(false)
    .setInterval(AdvertisingSetParameters.INTERVAL_MEDIUM)
    .setTxPowerLevel(AdvertisingSetParameters.TX_POWER_HIGH)
    .build()
```

### Scanner (Driver Mode)
```kotlin
val scanFilter = ScanFilter.Builder()
    .setManufacturerData(0xFFFF, byteArrayOf(0xA0.toByte()), byteArrayOf(0xF0.toByte()))
    .build()

// CRITICAL: setLegacy(false) + PHY_LE_ALL_SUPPORTED required to receive Coded PHY!
val scanSettings = ScanSettings.Builder()
    .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
    .setLegacy(false)
    .setPhy(ScanSettings.PHY_LE_ALL_SUPPORTED)
    .setReportDelay(0L)
    .build()
```

---

## 5. DTN Store-Carry-Forward Relay Rules

1. **Deduplication:** Store incoming `SOS_CRASH` packets in Room table `dtn_sos_queue` keyed by `event_id`. Ignore duplicate broadcasts unless `msg_type == SOS_CANCEL` (in which case update status to `CANCELED` and queue cancellation upload).
2. **Age Tracking:** Record `rx_monotonic_ms = SystemClock.elapsedRealtime()` and `rx_age_s = packet.age_seconds`. When re-broadcasting at time `t`, set `tx_age_s = rx_age_s + ((t - rx_monotonic_ms) / 1000).toInt()`.
3. **Hop Limit & Relay Window:** Only re-broadcast over BLE if `packet.hop_count < 6` and `tx_age_s < 1800` (30 mins). Stop BLE re-broadcasting once this device successfully uploads the incident to FastAPI (`uploaded = true`), while keeping the `WorkManager` retry active until HTTP `200/201`.
4. **Bandwidth Hygiene:** Never re-broadcast more than 1 queued SOS per `250ms` slot; if multiple incidents exist, round-robin every 2 seconds.
