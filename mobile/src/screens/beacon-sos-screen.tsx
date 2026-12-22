import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, ScrollView, Switch, Text, View, useColorScheme } from 'react-native';

import { BottomTabInset, Colors, MaxContentWidth, Spacing } from '@/constants/theme';
import { useSafetyMesh } from '@/core/mesh/safety-mesh-context';
import { vruClassLabel } from '@/core/protocol/packet-codec';

export function BeaconSosScreen() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const c = Colors[scheme];
  const {
    ephemeralIdHex,
    rotateEphemeralId,
    lastTxHex,
    batteryPct,
    liveAccelG,
    stepsTotal,
    visibility,
    forceNightMode,
    setForceNightMode,
    crashStatus,
    triggerDemoCrash,
    sosRelayQueue,
    dtnStats,
    simulateBackhaulUpload,
    capabilities,
    nativeBleSupported,
  } = useSafetyMesh();

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: c.background }}
      contentContainerStyle={{
        padding: Spacing.three,
        paddingBottom: BottomTabInset + Spacing.four,
        gap: Spacing.three,
        maxWidth: MaxContentWidth,
        width: '100%',
        alignSelf: 'center',
      }}>
      {/* Ephemeral Privacy & 22B Packet Inspector */}
      <View
        style={{
          padding: 16,
          borderRadius: 16,
          borderCurve: 'continuous',
          backgroundColor: c.backgroundElement,
          gap: 10,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>
            VRU Privacy & BLE Frame
          </Text>
          <Pressable
            onPress={rotateEphemeralId}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 8,
              backgroundColor: c.backgroundSelected,
            }}>
            <Text style={{ color: c.text, fontSize: 12, fontWeight: '700' }}>Rotate ID</Text>
          </Pressable>
        </View>

        <Text selectable style={{ color: c.textSecondary, fontSize: 12 }}>
          Ephemeral ID (5-min rotation): <Text style={{ color: c.text, fontWeight: '700' }}>{ephemeralIdHex}</Text>
        </Text>
        <Text selectable style={{ color: c.textSecondary, fontSize: 11 }}>
          Last 22B Payload: {lastTxHex || 'Switch mode to Pedestrian / 2-Wheeler & Start Mesh'}
        </Text>
        <Text style={{ color: c.textSecondary, fontSize: 11 }}>
          BLE Coded PHY: {nativeBleSupported ? String(capabilities.leCodedPhySupported) : 'Dev Build Required'} • Max PDU: {capabilities.maxAdvertisingDataLength}B
        </Text>
      </View>

      {/* Sensor & Twilight Telemetry */}
      <View
        style={{
          padding: 16,
          borderRadius: 16,
          borderCurve: 'continuous',
          backgroundColor: c.backgroundElement,
          gap: 10,
        }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>
          On-Device Sensor Telemetry
        </Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.textSecondary, fontSize: 11 }}>IMU ACCEL</Text>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
              {liveAccelG.toFixed(2)} G
            </Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.textSecondary, fontSize: 11 }}>STEPS</Text>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
              {stepsTotal}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.textSecondary, fontSize: 11 }}>BATTERY</Text>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
              {batteryPct}%
            </Text>
          </View>
        </View>

        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: 6,
            borderTopWidth: 1,
            borderTopColor: c.backgroundSelected,
          }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 13, fontWeight: '700' }}>
              Force Night / Low-Vis Flag
            </Text>
            <Text style={{ color: c.textSecondary, fontSize: 11 }}>
              Reason: {visibility.reason}
              {visibility.solarElevationDeg != null
                ? ` (${visibility.solarElevationDeg.toFixed(1)}° sun)`
                : ''}
            </Text>
          </View>
          <Switch value={forceNightMode} onValueChange={setForceNightMode} />
        </View>
      </View>

      {/* 4-Gate Crash Detector & Manual SOS */}
      <View
        style={{
          padding: 16,
          borderRadius: 16,
          borderCurve: 'continuous',
          backgroundColor: c.backgroundElement,
          gap: 10,
        }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>
          4-Gate Crash Detector
        </Text>
        <Text style={{ color: c.textSecondary, fontSize: 12 }}>
          State: <Text style={{ color: c.text, fontWeight: '700' }}>{crashStatus.state}</Text> • Armed
          only above 20 km/h to ignore phone drops.
        </Text>

        <Pressable
          onPress={() => triggerDemoCrash(6.2)}
          style={({ pressed }) => ({
            backgroundColor: '#DC2626',
            paddingVertical: 14,
            borderRadius: 12,
            borderCurve: 'continuous',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            opacity: pressed ? 0.85 : 1,
          })}>
          <SymbolView
            name={{ ios: 'sos', android: 'sos', web: 'sos' }}
            tintColor="#FFFFFF"
            size={20}
          />
          <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>
            Trigger 15s Crash SOS Countdown
          </Text>
        </Pressable>
      </View>

      {/* DTN Store-Carry-Forward Relay Queue (SQLite) */}
      <View
        style={{
          padding: 16,
          borderRadius: 16,
          borderCurve: 'continuous',
          backgroundColor: c.backgroundElement,
          gap: 10,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>
              DTN SOS Relay Cache
            </Text>
            <Text style={{ color: c.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] }}>
              Pending: {dtnStats.pendingSos} • Uploaded: {dtnStats.uploadedSos} • Near-Misses: {dtnStats.nearMisses}
            </Text>
          </View>
          <Pressable
            onPress={() => void simulateBackhaulUpload()}
            style={({ pressed }) => ({
              backgroundColor: dtnStats.pendingSos > 0 ? '#059669' : c.backgroundSelected,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 10,
              opacity: pressed ? 0.85 : 1,
            })}>
            <Text
              style={{
                color: dtnStats.pendingSos > 0 ? '#FFFFFF' : c.textSecondary,
                fontSize: 12,
                fontWeight: '700',
              }}>
              Sync 4G/5G
            </Text>
          </Pressable>
        </View>

        {sosRelayQueue.length === 0 ? (
          <Text style={{ color: c.textSecondary, fontSize: 12 }}>
            No offline SOS packets cached yet. Run &ldquo;Dead-Zone Crash SOS Relay&rdquo; in the Demo tab.
          </Text>
        ) : (
          sosRelayQueue.map((item) => (
            <View
              key={item.eventId}
              style={{
                padding: 12,
                borderRadius: 10,
                backgroundColor: c.backgroundSelected,
                gap: 4,
              }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text selectable style={{ color: c.text, fontSize: 13, fontWeight: '700' }}>
                  0x{item.eventId.toString(16).toUpperCase()} • {vruClassLabel(item.vruClass)}
                </Text>
                <Text
                  style={{
                    color: item.uploaded ? '#10B981' : '#F59E0B',
                    fontSize: 12,
                    fontWeight: '800',
                  }}>
                  {item.status === 'CANCELED'
                    ? 'CANCELED'
                    : item.uploaded
                      ? 'DISPATCHED'
                      : `CARRYING (HOP ${item.hopCount})`}
                </Text>
              </View>
              <Text selectable style={{ color: c.textSecondary, fontSize: 11, fontVariant: ['tabular-nums'] }}>
                {item.crashLatitude.toFixed(5)}, {item.crashLongitude.toFixed(5)} • Peak{' '}
                {item.peakG.toFixed(1)}G • Age {item.rxAgeSeconds}s
              </Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}
