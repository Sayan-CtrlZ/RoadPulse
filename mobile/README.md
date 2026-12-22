# RoadSafe Mesh — Mobile App (`com.roadsafety.mesh`)

Expo SDK 58 + React Native + Kotlin Android module implementing the offline Dual-PHY BLE 5.0 V2P proximity mesh and DTN crash SOS system. See the [root README](../README.md) for full architecture, protocol details, and hardware test results.

## Scripts

```bash
npm install
npx tsc --noEmit   # TypeScript verification
npm test           # Run core protocol, sensor & threat engine tests (node --test)
npm run lint       # Run Expo ESLint checks
npm start          # Start Expo dev server
npx expo run:android
```

## Runtime Configuration

Copy `.env.example` to `.env` to tune speed thresholds (`EXPO_PUBLIC_MIN_CLOSING_SPEED_KMH=0` supported), detection range, low-visibility TTS announcements, and crash-arming speed before bundling or building the Android APK.
