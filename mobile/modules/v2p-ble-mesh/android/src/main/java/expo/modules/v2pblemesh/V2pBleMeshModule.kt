package expo.modules.v2pblemesh

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.AdvertisingSet
import android.bluetooth.le.AdvertisingSetCallback
import android.bluetooth.le.AdvertisingSetParameters
import android.bluetooth.le.BluetoothLeAdvertiser
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Base64
import androidx.core.os.bundleOf
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val MFG_COMPANY_ID = 0xFFFF

@SuppressLint("MissingPermission")
class V2pBleMeshModule : Module() {
  private var codedAdvertisingSet: AdvertisingSet? = null
  private var legacyAdvertisingSet: AdvertisingSet? = null
  private var codedSetCallback: AdvertisingSetCallback? = null
  private var legacySetCallback: AdvertisingSetCallback? = null
  private var fallbackAdvertiseCallback: AdvertiseCallback? = null
  private var activeScanCallback: ScanCallback? = null
  private var lastUrgentSos: Boolean? = null

  private val appContextSafe: Context?
    get() = appContext.reactContext?.applicationContext

  private fun getBluetoothManager(): BluetoothManager? =
    appContextSafe?.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager

  private fun getBluetoothAdapter(): BluetoothAdapter? = getBluetoothManager()?.adapter

  override fun definition() = ModuleDefinition {
    Name("V2pBleMesh")

    Constant("isNativeSupported") { true }

    Events("onBlePacket", "onMeshStateChanged", "onBleError")

    OnDestroy {
      stopAdvertisingInternal()
      stopScanningInternal()
    }

    AsyncFunction("getCapabilitiesAsync") {
      val adapter = getBluetoothAdapter()
      val mgr = getBluetoothManager()
      val hasBt = adapter != null
      val isEnabled = adapter?.isEnabled == true
      val leCodedSupported =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && adapter?.isLeCodedPhySupported == true
      val extAdvSupported =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && adapter?.isLeExtendedAdvertisingSupported == true
      val maxAdvBytes =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && adapter != null) {
          adapter.leMaximumAdvertisingDataLength
        } else {
          31
        }

      val carBtConnected = try {
        val a2dpState = mgr?.getConnectionState(
          adapter?.bondedDevices?.firstOrNull() ?: return@AsyncFunction mapOf(
            "bluetoothAvailable" to hasBt,
            "bluetoothEnabled" to isEnabled,
            "leCodedPhySupported" to leCodedSupported,
            "leExtendedAdvSupported" to extAdvSupported,
            "maxAdvertisingDataLength" to maxAdvBytes,
            "carBluetoothConnected" to false
          ),
          BluetoothProfile.A2DP
        )
        val headsetState = adapter?.getProfileConnectionState(BluetoothProfile.HEADSET)
        val audioState = adapter?.getProfileConnectionState(BluetoothProfile.A2DP)
        headsetState == BluetoothProfile.STATE_CONNECTED ||
          audioState == BluetoothProfile.STATE_CONNECTED ||
          a2dpState == BluetoothProfile.STATE_CONNECTED
      } catch (_: Throwable) {
        false
      }

      mapOf(
        "bluetoothAvailable" to hasBt,
        "bluetoothEnabled" to isEnabled,
        "leCodedPhySupported" to leCodedSupported,
        "leExtendedAdvSupported" to extAdvSupported,
        "maxAdvertisingDataLength" to maxAdvBytes,
        "carBluetoothConnected" to carBtConnected
      )
    }

    AsyncFunction("startAdvertisingAsync") { payloadBase64: String, urgentSos: Boolean ->
      val adapter = getBluetoothAdapter()
        ?: throw IllegalStateException("Bluetooth adapter unavailable")
      if (!adapter.isEnabled) {
        throw IllegalStateException("Bluetooth is turned off")
      }
      val advertiser = adapter.bluetoothLeAdvertiser
        ?: throw IllegalStateException("BLE Advertising not supported on this hardware")

      val payloadBytes = Base64.decode(payloadBase64, Base64.NO_WRAP)
      val advData = AdvertiseData.Builder()
        .setIncludeDeviceName(false)
        .setIncludeTxPowerLevel(false)
        .addManufacturerData(MFG_COMPANY_ID, payloadBytes)
        .build()

      if (
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        adapter.isLeExtendedAdvertisingSupported &&
        lastUrgentSos == urgentSos &&
        (codedAdvertisingSet != null || legacyAdvertisingSet != null)
      ) {
        var updated = false
        try {
          codedAdvertisingSet?.let {
            it.setAdvertisingData(advData)
            updated = true
          }
          legacyAdvertisingSet?.let {
            it.setAdvertisingData(advData)
            updated = true
          }
        } catch (_: Throwable) {
          updated = false
        }
        if (updated) {
          return@AsyncFunction true
        }
      }

      stopAdvertisingInternal(advertiser)
      lastUrgentSos = urgentSos

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && adapter.isLeExtendedAdvertisingSupported) {
        val interval = if (urgentSos) {
          AdvertisingSetParameters.INTERVAL_LOW // ~100ms
        } else {
          AdvertisingSetParameters.INTERVAL_MEDIUM // ~250ms
        }

        // 1) Long-Range BLE 5.0 Coded PHY set (primaryPhy MUST be PHY_LE_CODED for 80-150m+)
        if (adapter.isLeCodedPhySupported) {
          val codedParams = AdvertisingSetParameters.Builder()
            .setLegacyMode(false)
            .setConnectable(false)
            .setScannable(false)
            .setInterval(interval)
            .setTxPowerLevel(AdvertisingSetParameters.TX_POWER_HIGH)
            .setPrimaryPhy(BluetoothDevice.PHY_LE_CODED)
            .setSecondaryPhy(BluetoothDevice.PHY_LE_CODED)
            .build()

          val cb = object : AdvertisingSetCallback() {
            override fun onAdvertisingSetStarted(set: AdvertisingSet?, txPower: Int, status: Int) {
              codedAdvertisingSet = set
              if (status != ADVERTISE_SUCCESS) {
                sendEvent("onBleError", bundleOf("source" to "coded_adv", "code" to status))
              } else {
                sendEvent("onMeshStateChanged", bundleOf("advertisingCoded" to true))
              }
            }
          }
          codedSetCallback = cb
          advertiser.startAdvertisingSet(codedParams, advData, null, null, null, cb)
        }

        // 2) Concurrent Legacy 1M set so budget/older Android phones without Coded PHY still hear beacons
        val legacyParams = AdvertisingSetParameters.Builder()
          .setLegacyMode(true)
          .setConnectable(false)
          .setScannable(false)
          .setInterval(interval)
          .setTxPowerLevel(AdvertisingSetParameters.TX_POWER_HIGH)
          .build()

        val legacyCb = object : AdvertisingSetCallback() {
          override fun onAdvertisingSetStarted(set: AdvertisingSet?, txPower: Int, status: Int) {
            legacyAdvertisingSet = set
            if (status != ADVERTISE_SUCCESS) {
              sendEvent("onBleError", bundleOf("source" to "legacy_adv", "code" to status))
            } else {
              sendEvent("onMeshStateChanged", bundleOf("advertisingLegacy" to true))
            }
          }
        }
        legacySetCallback = legacyCb
        advertiser.startAdvertisingSet(legacyParams, advData, null, null, null, legacyCb)
      } else {
        // Legacy AdvertiseSettings fallback
        val settings = AdvertiseSettings.Builder()
          .setAdvertiseMode(
            if (urgentSos) AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY
            else AdvertiseSettings.ADVERTISE_MODE_BALANCED
          )
          .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
          .setConnectable(false)
          .setTimeout(0)
          .build()

        val cb = object : AdvertiseCallback() {
          override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            sendEvent("onMeshStateChanged", bundleOf("advertisingLegacy" to true))
          }

          override fun onStartFailure(errorCode: Int) {
            sendEvent("onBleError", bundleOf("source" to "legacy_adv", "code" to errorCode))
          }
        }
        fallbackAdvertiseCallback = cb
        advertiser.startAdvertising(settings, advData, cb)
      }
      true
    }

    AsyncFunction("stopAdvertisingAsync") {
      stopAdvertisingInternal()
      sendEvent("onMeshStateChanged", bundleOf("advertisingCoded" to false, "advertisingLegacy" to false))
      true
    }

    AsyncFunction("startScanningAsync") {
      val adapter = getBluetoothAdapter()
        ?: throw IllegalStateException("Bluetooth adapter unavailable")
      if (!adapter.isEnabled) {
        throw IllegalStateException("Bluetooth is turned off")
      }
      val scanner = adapter.bluetoothLeScanner
        ?: throw IllegalStateException("BLE Scanner unavailable")

      stopScanningInternal(scanner)

      // Hardware-filter Manufacturer ID 0xFFFF with magic nibble 0xA0 (matches 0xA0, 0xA4, 0xA8)
      val filter = ScanFilter.Builder()
        .setManufacturerData(
          MFG_COMPANY_ID,
          byteArrayOf(0xA0.toByte()),
          byteArrayOf(0xF0.toByte())
        )
        .build()

      val settingsBuilder = ScanSettings.Builder()
        .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
        .setReportDelay(0L)

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        settingsBuilder
          .setLegacy(false)
          .setPhy(ScanSettings.PHY_LE_ALL_SUPPORTED)
      }

      val callback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
          val mfgData = result.scanRecord?.getManufacturerSpecificData(MFG_COMPANY_ID) ?: return
          val encoded = Base64.encodeToString(mfgData, Base64.NO_WRAP)
          val primaryPhy = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) result.primaryPhy else 1
          val secondaryPhy = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) result.secondaryPhy else 0

          sendEvent(
            "onBlePacket",
            bundleOf(
              "payloadBase64" to encoded,
              "rssiDbm" to result.rssi,
              "primaryPhy" to primaryPhy,
              "secondaryPhy" to secondaryPhy,
              "timestampMs" to System.currentTimeMillis().toDouble()
            )
          )
        }

        override fun onScanFailed(errorCode: Int) {
          sendEvent("onBleError", bundleOf("source" to "scanner", "code" to errorCode))
        }
      }

      activeScanCallback = callback
      scanner.startScan(listOf(filter), settingsBuilder.build(), callback)
      sendEvent("onMeshStateChanged", bundleOf("scanning" to true))
      true
    }

    AsyncFunction("stopScanningAsync") {
      stopScanningInternal()
      sendEvent("onMeshStateChanged", bundleOf("scanning" to false))
      true
    }

    AsyncFunction("startForegroundMeshAsync") { statusText: String ->
      val ctx = appContextSafe ?: throw IllegalStateException("Context unavailable")
      val intent = Intent(ctx, V2pMeshForegroundService::class.java).apply {
        action = V2pMeshForegroundService.ACTION_START
        putExtra(V2pMeshForegroundService.EXTRA_STATUS_TEXT, statusText)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        ctx.startForegroundService(intent)
      } else {
        ctx.startService(intent)
      }
      true
    }

    AsyncFunction("stopForegroundMeshAsync") {
      val ctx = appContextSafe ?: return@AsyncFunction false
      val intent = Intent(ctx, V2pMeshForegroundService::class.java).apply {
        action = V2pMeshForegroundService.ACTION_STOP
      }
      ctx.startService(intent)
      true
    }
  }

  private fun stopAdvertisingInternal(existingAdvertiser: BluetoothLeAdvertiser? = null) {
    val advertiser = existingAdvertiser ?: getBluetoothAdapter()?.bluetoothLeAdvertiser ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      codedSetCallback?.let {
        try { advertiser.stopAdvertisingSet(it) } catch (_: Throwable) {}
      }
      legacySetCallback?.let {
        try { advertiser.stopAdvertisingSet(it) } catch (_: Throwable) {}
      }
    }
    fallbackAdvertiseCallback?.let {
      try { advertiser.stopAdvertising(it) } catch (_: Throwable) {}
    }
    codedAdvertisingSet = null
    legacyAdvertisingSet = null
    codedSetCallback = null
    legacySetCallback = null
    fallbackAdvertiseCallback = null
    lastUrgentSos = null
  }

  private fun stopScanningInternal(existingScanner: BluetoothLeScanner? = null) {
    val scanner = existingScanner ?: getBluetoothAdapter()?.bluetoothLeScanner ?: return
    activeScanCallback?.let {
      try { scanner.stopScan(it) } catch (_: Throwable) {}
    }
    activeScanCallback = null
  }
}
