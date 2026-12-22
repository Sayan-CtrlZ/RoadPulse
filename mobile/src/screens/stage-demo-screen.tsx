import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, ScrollView, Text, View, useColorScheme } from 'react-native';

import { BottomTabInset, Colors, MaxContentWidth, Spacing } from '@/constants/theme';
import { DEMO_SCENARIOS, useSafetyMesh } from '@/core/mesh/safety-mesh-context';

export function StageDemoScreen() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const c = Colors[scheme];
  const {
    activeScenario,
    scenarioTick,
    scenarioNote,
    startScenario,
    stopScenario,
    speakTestAlert,
    triggerDemoCrash,
    simulateBackhaulUpload,
    dtnStats,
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
      <View
        style={{
          padding: 16,
          borderRadius: 16,
          borderCurve: 'continuous',
          backgroundColor: c.backgroundElement,
          gap: 6,
        }}>
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>
          IITM CoERS Stage Simulator
        </Text>
        <Text style={{ color: c.textSecondary, fontSize: 13 }}>
          Injects real 22-byte V2P_PROXIMITY and 21-byte SOS_CRASH packets through PacketCodec,
          ThreatEngine, TTS, and SQLite DTN storage—works indoors or in Airplane Mode.
        </Text>
      </View>

      {activeScenario ? (
        <View
          style={{
            padding: 14,
            borderRadius: 14,
            borderCurve: 'continuous',
            backgroundColor: 'rgba(2, 132, 199, 0.14)',
            borderWidth: 1,
            borderColor: 'rgba(2, 132, 199, 0.4)',
            gap: 6,
          }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: '#0284C7', fontSize: 13, fontWeight: '800' }}>
              RUNNING TICK {scenarioTick + 1}/11
            </Text>
            <Pressable onPress={stopScenario}>
              <Text style={{ color: '#EF4444', fontSize: 13, fontWeight: '800' }}>Stop</Text>
            </Pressable>
          </View>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
            {scenarioNote || 'Streaming simulated BLE packets...'}
          </Text>
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        {DEMO_SCENARIOS.map((sc) => {
          const running = activeScenario === sc.id;
          return (
            <Pressable
              key={sc.id}
              onPress={() => (running ? stopScenario() : startScenario(sc.id))}
              style={({ pressed }) => ({
                padding: 16,
                borderRadius: 16,
                borderCurve: 'continuous',
                backgroundColor: running ? '#0284C7' : c.backgroundElement,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                opacity: pressed ? 0.88 : 1,
              })}>
              <SymbolView
                name={{ ios: 'play.circle.fill', android: 'play_arrow', web: 'play_arrow' }}
                tintColor={running ? '#FFFFFF' : '#0284C7'}
                size={24}
              />
              <View style={{ flex: 1, gap: 3 }}>
                <Text
                  style={{
                    color: running ? '#FFFFFF' : c.text,
                    fontSize: 15,
                    fontWeight: '800',
                  }}>
                  {sc.title}
                </Text>
                <Text
                  style={{
                    color: running ? '#E0F2FE' : c.textSecondary,
                    fontSize: 12,
                  }}>
                  {sc.subtitle}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Pressable
          onPress={speakTestAlert}
          style={({ pressed }) => ({
            flex: 1,
            padding: 14,
            borderRadius: 12,
            borderCurve: 'continuous',
            backgroundColor: c.backgroundElement,
            alignItems: 'center',
            opacity: pressed ? 0.85 : 1,
          })}>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '700' }}>Test Voice TTS</Text>
        </Pressable>

        <Pressable
          onPress={() => triggerDemoCrash(5.8)}
          style={({ pressed }) => ({
            flex: 1,
            padding: 14,
            borderRadius: 12,
            borderCurve: 'continuous',
            backgroundColor: '#DC2626',
            alignItems: 'center',
            opacity: pressed ? 0.85 : 1,
          })}>
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>
            Simulate 5.8G Crash
          </Text>
        </Pressable>
      </View>

      <Pressable
        onPress={() => void simulateBackhaulUpload()}
        style={({ pressed }) => ({
          padding: 14,
          borderRadius: 12,
          borderCurve: 'continuous',
          backgroundColor: dtnStats.pendingSos > 0 ? '#059669' : c.backgroundElement,
          alignItems: 'center',
          opacity: pressed ? 0.85 : 1,
        })}>
        <Text
          style={{
            color: dtnStats.pendingSos > 0 ? '#FFFFFF' : c.textSecondary,
            fontSize: 13,
            fontWeight: '700',
          }}>
          Simulate 4G/5G Signal Restored ({dtnStats.pendingSos} Pending SOS)
        </Text>
      </Pressable>
    </ScrollView>
  );
}
