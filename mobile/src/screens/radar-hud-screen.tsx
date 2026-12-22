import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, ScrollView, Text, View, useColorScheme } from 'react-native';

import { RadarConeView } from '@/components/radar-cone-view';
import { BottomTabInset, Colors, MaxContentWidth, Spacing } from '@/constants/theme';
import { useSafetyMesh } from '@/core/mesh/safety-mesh-context';
import type { TravelMode } from '@/core/sensors/mode-classifier';

const MODES: { label: string; value: TravelMode | null }[] = [
  { label: 'Auto', value: null },
  { label: 'Pedestrian', value: 'PEDESTRIAN' },
  { label: '2-Wheeler', value: 'TWO_WHEELER' },
  { label: '4W Driver', value: 'FOUR_WHEELER' },
];

export function RadarHudScreen() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const c = Colors[scheme];
  const {
    meshActive,
    toggleMesh,
    nativeBleSupported,
    capabilities,
    pose,
    modeSnapshot,
    manualModeOverride,
    setManualMode,
    visibility,
    threats,
    suppressedCount,
    rxPacketCount,
    txPacketCount,
    dtnStats,
    activeScenario,
    stopScenario,
    runtimeConfig,
    lastError,
  } = useSafetyMesh();

  const topThreat = threats[0] ?? null;
  const speedKmh = Math.round(pose.speedMs * 3.6);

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
      {/* Top Status & Power Toggle */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: Spacing.two,
          padding: Spacing.three,
          borderRadius: 16,
          borderCurve: 'continuous',
          backgroundColor: c.backgroundElement,
        }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>
            Offline V2P Radar
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 12 }}>
            {nativeBleSupported
              ? capabilities.leCodedPhySupported
                ? 'Native BLE 5.0 Coded PHY (S=8) + Legacy 1M'
                : 'Native BLE 1M Hardware Ready'
              : 'JS Simulation Bridge (Build Dev Client for Hardware BLE)'}
          </Text>
        </View>

        <Pressable
          onPress={() => void toggleMesh()}
          style={({ pressed }) => ({
            backgroundColor: meshActive ? '#DC2626' : '#0284C7',
            paddingHorizontal: 16,
            paddingVertical: 10,
            borderRadius: 12,
            borderCurve: 'continuous',
            opacity: pressed ? 0.85 : 1,
          })}>
          <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>
            {meshActive ? 'Stop Mesh' : 'Start Mesh'}
          </Text>
        </Pressable>
      </View>

      {lastError ? (
        <View
          style={{
            padding: 12,
            borderRadius: 12,
            backgroundColor: 'rgba(239, 68, 68, 0.14)',
            borderWidth: 1,
            borderColor: 'rgba(239, 68, 68, 0.35)',
          }}>
          <Text selectable style={{ color: '#EF4444', fontSize: 12, fontWeight: '600' }}>
            {lastError}
          </Text>
        </View>
      ) : null}

      {activeScenario ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 12,
            borderRadius: 12,
            borderCurve: 'continuous',
            backgroundColor: 'rgba(14, 165, 233, 0.14)',
            borderWidth: 1,
            borderColor: 'rgba(14, 165, 233, 0.35)',
          }}>
          <Text style={{ color: '#0284C7', fontSize: 12, fontWeight: '700', flex: 1 }}>
            SIMULATOR ACTIVE: {activeScenario.replaceAll('_', ' ')}
          </Text>
          <Pressable onPress={stopScenario}>
            <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '800' }}>Stop</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Primary Warning Banner */}
      {topThreat ? (
        <View
          style={{
            padding: 16,
            borderRadius: 16,
            borderCurve: 'continuous',
            backgroundColor:
              topThreat.assessment.tier === 'URGENT' ? '#DC2626' : '#D97706',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            boxShadow: '0 6px 18px rgba(220, 38, 38, 0.28)',
          }}>
          <SymbolView
            name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }}
            tintColor="#FFFFFF"
            size={28}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '800' }}>
              {topThreat.assessment.label.toUpperCase()} • {topThreat.assessment.distanceMeters}m AHEAD
            </Text>
            <Text
              style={{
                color: '#FEF3C7',
                fontSize: 13,
                fontWeight: '600',
                fontVariant: ['tabular-nums'],
              }}>
              {topThreat.assessment.matchType.replace('_', ' ')}
              {topThreat.assessment.ttcSeconds != null
                ? ` • TTC ${topThreat.assessment.ttcSeconds}s`
                : ''}
              {topThreat.assessment.coneAngleDeg != null
                ? ` • Angle ${Math.round(topThreat.assessment.coneAngleDeg)}°`
                : ''}
            </Text>
          </View>
        </View>
      ) : (
        <View
          style={{
            padding: 14,
            borderRadius: 14,
            borderCurve: 'continuous',
            backgroundColor: c.backgroundElement,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}>
          <SymbolView
            name={{ ios: 'checkmark.shield.fill', android: 'shield', web: 'shield' }}
            tintColor="#10B981"
            size={22}
          />
          <Text style={{ color: c.textSecondary, fontSize: 13, flex: 1 }}>
            {meshActive
              ? 'Forward ±30° cone clear. Scanning for pedestrian & two-wheeler beacons.'
              : 'Tap Start Mesh or run a Stage Demo scenario to test offline V2P detection.'}
          </Text>
        </View>
      )}

      {/* Forward Cone Radar */}
      <RadarConeView threats={threats} meshActive={meshActive} />

      {/* Speed & Telemetry Metrics Row */}
      <View style={{ flexDirection: 'row', gap: Spacing.two }}>
        <View
          style={{
            flex: 1,
            padding: 14,
            borderRadius: 14,
            borderCurve: 'continuous',
            backgroundColor: c.backgroundElement,
            gap: 4,
          }}>
          <Text style={{ color: c.textSecondary, fontSize: 11, fontWeight: '700' }}>SPEED</Text>
          <Text
            style={{
              color: c.text,
              fontSize: 22,
              fontWeight: '800',
              fontVariant: ['tabular-nums'],
            }}>
            {speedKmh} km/h
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 11 }}>
            {visibility.isLowVisibility ? 'Low-Vis' : 'Day'} • Min ≥ {runtimeConfig.minClosingSpeedKmh} km/h
          </Text>
        </View>

        <View
          style={{
            flex: 1,
            padding: 14,
            borderRadius: 14,
            borderCurve: 'continuous',
            backgroundColor: c.backgroundElement,
            gap: 4,
          }}>
          <Text style={{ color: c.textSecondary, fontSize: 11, fontWeight: '700' }}>
            FILTERED / RX
          </Text>
          <Text
            style={{
              color: c.text,
              fontSize: 22,
              fontWeight: '800',
              fontVariant: ['tabular-nums'],
            }}>
            {suppressedCount} / {rxPacketCount}
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 11 }}>
            TX {txPacketCount} • SOS Queue {dtnStats.pendingSos}
          </Text>
        </View>
      </View>

      {/* Mode Selector Chips */}
      <View
        style={{
          padding: 14,
          borderRadius: 16,
          borderCurve: 'continuous',
          backgroundColor: c.backgroundElement,
          gap: 10,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
            Mode: {modeSnapshot.mode.replace('_', ' ')}
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 11 }}>{modeSnapshot.reason}</Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {MODES.map((m) => {
            const selected = manualModeOverride === m.value;
            return (
              <Pressable
                key={m.label}
                onPress={() => setManualMode(m.value)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 10,
                  borderCurve: 'continuous',
                  backgroundColor: selected ? '#0284C7' : c.backgroundSelected,
                }}>
                <Text
                  style={{
                    color: selected ? '#FFFFFF' : c.text,
                    fontSize: 12,
                    fontWeight: '700',
                  }}>
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Active Threat Cards */}
      {threats.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
            Active Threats ({threats.length})
          </Text>
          {threats.map((item) => (
            <View
              key={item.assessment.ephemeralIdHex}
              style={{
                padding: 12,
                borderRadius: 12,
                borderCurve: 'continuous',
                backgroundColor: c.backgroundElement,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
              <View style={{ gap: 2 }}>
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
                  {item.assessment.label} ({item.assessment.tier})
                </Text>
                <Text selectable style={{ color: c.textSecondary, fontSize: 11 }}>
                  ID {item.assessment.ephemeralIdHex} • RSSI {item.rssiDbm} dBm
                </Text>
              </View>
              <Text
                style={{
                  color: item.assessment.tier === 'URGENT' ? '#EF4444' : '#F59E0B',
                  fontSize: 15,
                  fontWeight: '800',
                  fontVariant: ['tabular-nums'],
                }}>
                {item.assessment.distanceMeters}m
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}
