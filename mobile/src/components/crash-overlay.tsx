import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { useSafetyMesh } from '@/core/mesh/safety-mesh-context';

export function CrashOverlay() {
  const { crashStatus, cancelCrashSos, pose, activeSosEventId } = useSafetyMesh();

  if (crashStatus.state !== 'COUNTDOWN' && crashStatus.state !== 'SOS_ACTIVE') {
    return null;
  }

  const isSosActive = crashStatus.state === 'SOS_ACTIVE';

  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: isSosActive ? 'rgba(153, 27, 27, 0.96)' : 'rgba(185, 28, 28, 0.95)',
        zIndex: 100,
        padding: 24,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 18,
      }}>
      <SymbolView
        name={{ ios: 'exclamationmark.triangle.fill', android: 'sos', web: 'sos' }}
        tintColor="#FFFFFF"
        size={56}
      />
      <Text
        style={{
          color: '#FFFFFF',
          fontSize: 28,
          fontWeight: '800',
          textAlign: 'center',
        }}>
        {isSosActive ? 'OFFLINE SOS BROADCASTING' : 'CRASH IMPACT DETECTED'}
      </Text>

      {!isSosActive ? (
        <View style={{ alignItems: 'center', gap: 6 }}>
          <Text
            style={{
              color: '#FEE2E2',
              fontSize: 56,
              fontWeight: '900',
              fontVariant: ['tabular-nums'],
            }}>
            {crashStatus.countdownRemainingSec}s
          </Text>
          <Text style={{ color: '#FECACA', fontSize: 15, textAlign: 'center' }}>
            21-byte BLE SOS relay starts automatically unless canceled.
          </Text>
        </View>
      ) : (
        <View
          style={{
            backgroundColor: 'rgba(0,0,0,0.28)',
            padding: 16,
            borderRadius: 16,
            borderCurve: 'continuous',
            gap: 6,
            width: '100%',
            maxWidth: 380,
          }}>
          <Text selectable style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '700' }}>
            Event ID: 0x{(activeSosEventId ?? 0).toString(16).toUpperCase()}
          </Text>
          <Text
            selectable
            style={{
              color: '#FECACA',
              fontSize: 13,
              fontVariant: ['tabular-nums'],
            }}>
            Coords: {pose.latitude.toFixed(5)}, {pose.longitude.toFixed(5)} • Peak{' '}
            {crashStatus.peakG.toFixed(1)}G
          </Text>
          <Text style={{ color: '#FDE68A', fontSize: 13, fontWeight: '600' }}>
            Broadcasting 21B SOS_CRASH on Coded PHY + 1M for passing cars.
          </Text>
        </View>
      )}

      <Pressable
        onPress={cancelCrashSos}
        style={({ pressed }) => ({
          backgroundColor: '#FFFFFF',
          paddingHorizontal: 28,
          paddingVertical: 16,
          borderRadius: 16,
          borderCurve: 'continuous',
          opacity: pressed ? 0.85 : 1,
          width: '100%',
          maxWidth: 340,
          alignItems: 'center',
        })}>
        <Text style={{ color: '#991B1B', fontSize: 17, fontWeight: '800' }}>
          {isSosActive ? 'I AM SAFE — SEND SOS_CANCEL' : 'I AM SAFE — CANCEL SOS'}
        </Text>
      </Pressable>
    </View>
  );
}
