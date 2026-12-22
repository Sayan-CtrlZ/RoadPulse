import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Text, View, useColorScheme } from 'react-native';

import type { ActiveThreatItem } from '@/core/mesh/safety-mesh-context';
import { VruClass } from '@/core/protocol/packet-codec';

interface RadarConeViewProps {
  threats: ActiveThreatItem[];
  meshActive: boolean;
}

/**
 * Forward +-30 deg cone & +-12m corridor visualizer rendered purely with responsive Flexbox/absolute geometry.
 */
export function RadarConeView({ threats, meshActive }: RadarConeViewProps) {
  const dark = useColorScheme() === 'dark';
  const radarBg = dark ? '#0D1526' : '#0F1B33';
  const ringBorder = 'rgba(110, 175, 255, 0.22)';
  const coneFill = 'rgba(56, 189, 248, 0.12)';
  const coneBorder = 'rgba(56, 189, 248, 0.45)';

  return (
    <View
      style={{
        height: 230,
        borderRadius: 20,
        borderCurve: 'continuous',
        backgroundColor: radarBg,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingBottom: 14,
        borderWidth: 1,
        borderColor: meshActive ? 'rgba(56, 189, 248, 0.35)' : 'rgba(148, 163, 184, 0.2)',
        boxShadow: '0 8px 24px rgba(2, 6, 23, 0.32)',
      }}>
      {/* 120m and 60m concentric range arcs */}
      <View
        style={{
          position: 'absolute',
          bottom: -150,
          width: 340,
          height: 340,
          borderRadius: 170,
          borderWidth: 1,
          borderColor: ringBorder,
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: -75,
          width: 190,
          height: 190,
          borderRadius: 95,
          borderWidth: 1,
          borderColor: ringBorder,
        }}
      />

      {/* Forward +-30 deg cone sector */}
      <View
        style={{
          position: 'absolute',
          bottom: 18,
          width: 150,
          height: 190,
          backgroundColor: coneFill,
          borderLeftWidth: 1,
          borderRightWidth: 1,
          borderColor: coneBorder,
          borderTopLeftRadius: 75,
          borderTopRightRadius: 75,
        }}
      />

      {/* Range labels */}
      <Text
        style={{
          position: 'absolute',
          top: 10,
          left: 14,
          color: '#94A3B8',
          fontSize: 11,
          fontWeight: '600',
          fontVariant: ['tabular-nums'],
        }}>
        ±30° CONE • 120m MAX
      </Text>
      <Text
        style={{
          position: 'absolute',
          top: 10,
          right: 14,
          color: meshActive ? '#34D399' : '#94A3B8',
          fontSize: 11,
          fontWeight: '700',
        }}>
        {meshActive ? '● SCANNING' : '○ STANDBY'}
      </Text>

      {/* Incoming threat blips */}
      {threats.map((item) => {
        const { assessment } = item;
        const maxDist = 130;
        const dLong = assessment.longitudinalMeters ?? assessment.distanceMeters;
        const dLat = assessment.lateralMeters ?? 0;
        const yFrac = Math.max(0.08, Math.min(0.92, dLong / maxDist));
        const xOffset = Math.max(-110, Math.min(110, dLat * 4.5));
        const bottomPx = 30 + yFrac * 165;
        const isUrgent = assessment.tier === 'URGENT';
        const blipColor = isUrgent ? '#EF4444' : '#F59E0B';

        return (
          <View
            key={assessment.ephemeralIdHex}
            style={{
              position: 'absolute',
              bottom: bottomPx,
              transform: [{ translateX: xOffset }],
              alignItems: 'center',
              gap: 3,
            }}>
            <View
              style={{
                width: isUrgent ? 34 : 28,
                height: isUrgent ? 34 : 28,
                borderRadius: 17,
                backgroundColor: blipColor,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 2,
                borderColor: '#FFFFFF',
                boxShadow: isUrgent
                  ? '0 0 16px rgba(239, 68, 68, 0.8)'
                  : '0 0 10px rgba(245, 158, 11, 0.55)',
              }}>
              <SymbolView
                name={{
                  ios:
                    assessment.vruClass === VruClass.PEDESTRIAN
                      ? 'figure.walk'
                      : 'bicycle',
                  android:
                    assessment.vruClass === VruClass.PEDESTRIAN
                      ? 'directions_walk'
                      : 'two_wheeler',
                  web:
                    assessment.vruClass === VruClass.PEDESTRIAN
                      ? 'directions_walk'
                      : 'two_wheeler',
                }}
                tintColor="#FFFFFF"
                size={16}
              />
            </View>
            <View
              style={{
                backgroundColor: 'rgba(15, 23, 42, 0.9)',
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 6,
              }}>
              <Text
                style={{
                  color: '#F8FAFC',
                  fontSize: 10,
                  fontWeight: '700',
                  fontVariant: ['tabular-nums'],
                }}>
                {assessment.distanceMeters}m
                {assessment.ttcSeconds != null ? ` • ${assessment.ttcSeconds}s` : ''}
              </Text>
            </View>
          </View>
        );
      })}

      {/* Ego Vehicle marker */}
      <View
        style={{
          alignItems: 'center',
          gap: 3,
        }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 15,
            backgroundColor: '#38BDF8',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 2,
            borderColor: '#E0F2FE',
          }}>
          <SymbolView
            name={{ ios: 'car.fill', android: 'navigation', web: 'navigation' }}
            tintColor="#082F49"
            size={16}
          />
        </View>
        <Text style={{ color: '#BAE6FD', fontSize: 10, fontWeight: '700' }}>YOU</Text>
      </View>
    </View>
  );
}
