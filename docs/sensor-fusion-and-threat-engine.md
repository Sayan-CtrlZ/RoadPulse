# On-Device Sensor Fusion & Driver Threat Engine

This document specifies the exact classification, crash-detection, and geometric collision-filtering algorithms to run on-device with zero internet.

---

## 1. Travel Mode Classifier (Pedestrian vs. 2-Wheeler vs. 4-Wheeler)

Never decide mode from a single raw sample or raw lean angle alone. Evaluate features over a **2-second sliding window** and require **3 consecutive matching windows (6s hysteresis)** before transitioning state.

### Inputs
- **GPS Speed ($v$) & Bearing Rate ($\omega_{\text{gps}}$)** from `FusedLocationProviderClient` (1 Hz)
- **Accelerometer & Gyroscope** (`TYPE_LINEAR_ACCELERATION`, `TYPE_GYROSCOPE`, `TYPE_ROTATION_VECTOR`, 50 Hz)
- **Step Detector** (`TYPE_STEP_DETECTOR`) / `ActivityRecognitionClient` (when available)
- **Bluetooth Audio/HFP Connected Device** (`BluetoothAdapter.getProfileConnectionState(A2DP / HEADSET)`)

### Classification Rules

| State | Primary Signals | Physics / Rationale |
| :--- | :--- | :--- |
| **`STATIONARY`** | $v < 0.8\text{ m/s}$ ($<3\text{ km/h}$) AND no steps for 10s | After 60s stationary, pause VRU BLE TX to protect privacy & battery. |
| **`PEDESTRIAN`** | $0.8 \le v \le 3.0\text{ m/s}$ ($3\text{–}11\text{ km/h}$) AND ($\ge 2$ steps in 3s OR vertical accel PSD peak in $1.4\text{–}2.6\text{ Hz}$) | Step periodicity cleanly separates slow walking from sitting in traffic jam inside a car. |
| **`FOUR_WHEELER` (Driver Mode)** | **Override:** Connected to paired Car Bluetooth / Android Auto<br>**OR** $v > 4.2\text{ m/s}$ ($>15\text{ km/h}$) AND flat-turn dynamics during corners ($|v \cdot \omega_z| > 1.2\text{ m/s}^2$ with $|\Delta\theta_{\text{roll}}| < 3.5^\circ$ AND lateral linear accel $|a_{\text{lat}}| \approx |v \cdot \omega_z|$) | In a car, centripetal force is felt laterally by the accelerometer while roll stays near zero. |
| **`TWO_WHEELER`** | $v > 3.5\text{ m/s}$ ($>12.5\text{ km/h}$) AND **not** Car BT connected AND (banked-turn dynamics: $|\Delta\theta_{\text{roll}}| > 6^\circ$ correlated with $v \cdot \omega_z$, OR high $10\text{–}25\text{ Hz}$ chassis/handlebar vibration variance) | On a 2-wheeler, rider+bike lean into turns ($\tan\theta \approx \frac{v\omega_z}{g}$), canceling bike-frame lateral accel while rotating gravity vector. |

> **Manual 1-Tap Override:** Always expose a persistent mode chip in the UI (`Auto` / `Pedestrian` / `2-Wheeler` / `4-Wheeler Driver`) so riders in straight-highway conditions or demo presenters can lock mode immediately.

---

## 2. Multi-Stage Crash Detector (Anti-False-Positive Pipeline)

A simple `>4G + stop` rule triggers constantly when dropping a phone or hitting a pothole. Enforce all **4 sequential gates**:

1. **Gate 1 — Pre-Impact Speed Arming:**
   Maintain a 10-second ring buffer of GPS speeds. Crash detection is **ARMED only if $\max(v_{t-10\text{s}..t}) \ge 5.5\text{ m/s}$ ($\approx 20\text{ km/h}$)**. *(Eliminates 100% of dropped-phone alarms while walking, sitting, or indoors.)*
2. **Gate 2 — Sustained High-G Impulse:**
   Compute total acceleration magnitude $|\vec{a}| = \sqrt{a_x^2 + a_y^2 + a_z^2}$ at 100 Hz (or 50 Hz max). Trigger if:
   - $|\vec{a}| > 4.5\text{ G}$ sustained across $\ge 2$ consecutive samples ($\ge 20\text{–}40\text{ ms}$, rejecting single-sample bounce spikes), **OR**
   - Peak $|\vec{a}| > 6.5\text{ G}$ followed within 2s by velocity drop $\Delta v > 4.0\text{ m/s}$ ($14.4\text{ km/h}$).
3. **Gate 3 — Post-Impact Stillness Verification (0–8s):**
   Over the next 8 seconds: speed drops to $< 1.5\text{ m/s}$ AND `step_count == 0` AND orientation change $< 15^\circ$. *(If the rider merely dropped their mounted phone and picked it up / kept moving, auto-disarm!)*
4. **Gate 4 — 15-Second Audible Cancel Countdown:**
   Play maximum-volume alarm + full-screen `"Crash Detected — Tap CANCEL"` for 15 seconds before starting BLE `SOS_CRASH` transmission. If canceled *after* 15s, transmit `SOS_CANCEL` with the same `event_id`.

---

## 3. Driver Threat Engine (Zero Alert Fatigue)

Executed on every decoded `V2P_PROXIMITY` packet inside Driver Mode (`v_c >= 3.0 m/s` / `11 km/h`).

### Step A: Local Tangent Plane Projection (Meters)
Given car $(\phi_c, \lambda_c)$ with speed $v_c$ and compass bearing $\beta_c$ (rad clockwise from North), and VRU $(\phi_v, \lambda_v)$ with $(v_v, \beta_v)$:

$$\Delta E = R (\lambda_v - \lambda_c)\cos\left(\frac{\phi_c + \phi_v}{2}\right), \qquad \Delta N = R (\phi_v - \phi_c), \qquad R = 6,371,000\text{ m}$$

Car forward unit vector $\hat{f}_c = (\sin\beta_c, \cos\beta_c)$ and right-lateral unit vector $\hat{r}_c = (\cos\beta_c, -\sin\beta_c)$:

$$d_{\parallel} = \Delta E \sin\beta_c + \Delta N \cos\beta_c, \qquad d_{\perp} = \Delta E \cos\beta_c - \Delta N \sin\beta_c, \qquad d = \sqrt{\Delta E^2 + \Delta N^2}$$

### Step B: Suppression Filters
1. **Passenger / Bus Suppression:** Ignore any beacon where $d < 10\text{ m}$ AND $|v_c - v_v| < 1.5\text{ m/s}$ AND angle between headings $|\beta_c - \beta_v| < 15^\circ$ sustained for $\ge 2\text{ s}$ (they are traveling *with* your vehicle or inside a neighboring bus).
2. **Behind-Vehicle Suppression:** If $d_{\parallel} < -5\text{ m}$ (already passed), suppress.

### Step C: Trajectory & Time-to-Collision (TTC)
Relative velocity of car w.r.t. VRU:
$$\vec{v}_{\text{rel}} = (v_c \sin\beta_c - v_v \sin\beta_v,\;\; v_c \cos\beta_c - v_v \cos\beta_v)$$

Closing speed along line of sight:
$$v_{\text{close}} = \frac{\Delta E \cdot v_{\text{rel}, E} + \Delta N \cdot v_{\text{rel}, N}}{d}$$

1. **Forward Cone + Corridor Match (Ahead Threat):**
   - Cone angle $\theta = \operatorname{atan2}(|d_{\perp}|, d_{\parallel}) \le 30^\circ$
   - **AND** lateral corridor $|d_{\perp}| \le 12\text{ m}$ (prevents false alerts from parallel service roads at 80–120m!)
   - **AND** $v_{\text{close}} > 1.5\text{ m/s}$ (`TTC = d / v_close`).
2. **Blind-Intersection CPA Match (Cross-Traffic Threat):**
   $$t_{\text{CPA}} = \frac{\Delta E \cdot v_{\text{rel}, E} + \Delta N \cdot v_{\text{rel}, N}}{\|\vec{v}_{\text{rel}}\|^2}, \qquad d_{\text{CPA}} = \left\|(\Delta E, \Delta N) - t_{\text{CPA}}\vec{v}_{\text{rel}}\right\|$$
   If $0 \le t_{\text{CPA}} \le 5.0\text{ s}$ AND $d_{\text{CPA}} \le 8.0\text{ m}$ AND $v_c > 5\text{ m/s}$, flag as **Intersection Crossing Alert**.

### Step D: Alert Tiers & Cooldown
- **Tier 1 — Advisory (`4.0s <= TTC < 8.0s` or `d <= 120m`):** Visual HUD badge (`"Two-Wheeler ~85m ahead"`) + subtle soft chime.
- **Tier 2 — Urgent (`TTC < 4.0s` OR Blind-Intersection CPA match):** Spoken TTS (`"Caution! Pedestrian ahead"` / `"Two-wheeler approaching"`), red HUD pulse, and **anonymized near-miss log** queued for PostGIS blackspot mapping.
- **Per-Beacon Cooldown:** Suppress repeated TTS alerts for the same `ephemeral_id` for **6 seconds** unless `TTC` drops by `>50%`.

### Step E: Fallback When `gps_valid == 0`
Maintain an Exponential Moving Average (`EMA`, $\alpha = 0.35$) of RSSI per `ephemeral_id`:
$$\text{RSSI}_{\text{smooth}} \leftarrow 0.35 \cdot \text{RSSI}_{\text{raw}} + 0.65 \cdot \text{RSSI}_{\text{smooth}}$$
Estimate coarse log-distance $d_{\text{est}} = 10^{(\text{tx\_rssi\_1m} - \text{RSSI}_{\text{smooth}}) / (10 n)}$ with $n = 2.4$. Only emit a gentle advisory if $d_{\text{est}} < 35\text{ m}$ AND $\frac{d}{dt}\text{RSSI}_{\text{smooth}} > +1.5\text{ dB/s}$ (actively approaching).
