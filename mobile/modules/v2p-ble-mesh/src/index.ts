import { requireOptionalNativeModule, type EventSubscription, type NativeModule } from 'expo';

export interface BleCapabilities {
  bluetoothAvailable: boolean;
  bluetoothEnabled: boolean;
  leCodedPhySupported: boolean;
  leExtendedAdvSupported: boolean;
  maxAdvertisingDataLength: number;
  carBluetoothConnected: boolean;
}

export interface BlePacketEvent {
  payloadBase64: string;
  rssiDbm: number;
  primaryPhy: number;
  secondaryPhy: number;
  timestampMs: number;
}

export interface MeshStateEvent {
  advertisingCoded?: boolean;
  advertisingLegacy?: boolean;
  scanning?: boolean;
}

export interface BleErrorEvent {
  source: string;
  code: number;
}

type V2pBleMeshEvents = {
  onBlePacket(event: BlePacketEvent): void;
  onMeshStateChanged(event: MeshStateEvent): void;
  onBleError(event: BleErrorEvent): void;
};

declare class V2pBleMeshNative extends NativeModule<V2pBleMeshEvents> {
  readonly isNativeSupported: boolean;
  getCapabilitiesAsync(): Promise<BleCapabilities>;
  startAdvertisingAsync(payloadBase64: string, urgentSos: boolean): Promise<boolean>;
  stopAdvertisingAsync(): Promise<boolean>;
  startScanningAsync(): Promise<boolean>;
  stopScanningAsync(): Promise<boolean>;
  startForegroundMeshAsync(statusText: string): Promise<boolean>;
  stopForegroundMeshAsync(): Promise<boolean>;
}

const NativeBleMesh = requireOptionalNativeModule<V2pBleMeshNative>('V2pBleMesh');

export const isNativeBleAvailable = Boolean(NativeBleMesh?.isNativeSupported);

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(triple >> 18) & 0x3f];
    out += B64_CHARS[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? B64_CHARS[(triple >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triple & 0x3f] : '=';
  }
  return out;
}

export function base64ToUint8(base64: string): Uint8Array {
  const clean = base64.replace(/=+$/, '');
  const len = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(len);
  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : 0;
    const c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : 0;
    if (c0 < 0 || c1 < 0) break;
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < len) out[outIdx++] = (triple >> 16) & 0xff;
    if (i + 2 < clean.length && outIdx < len) out[outIdx++] = (triple >> 8) & 0xff;
    if (i + 3 < clean.length && outIdx < len) out[outIdx++] = triple & 0xff;
  }
  return out;
}

export async function getBleCapabilitiesAsync(): Promise<BleCapabilities> {
  if (!NativeBleMesh) {
    return {
      bluetoothAvailable: false,
      bluetoothEnabled: false,
      leCodedPhySupported: false,
      leExtendedAdvSupported: false,
      maxAdvertisingDataLength: 31,
      carBluetoothConnected: false,
    };
  }
  return NativeBleMesh.getCapabilitiesAsync();
}

export async function startBleAdvertisingBytes(
  payload: Uint8Array,
  urgentSos = false
): Promise<boolean> {
  if (!NativeBleMesh) return false;
  return NativeBleMesh.startAdvertisingAsync(uint8ToBase64(payload), urgentSos);
}

export async function stopBleAdvertisingAsync(): Promise<boolean> {
  if (!NativeBleMesh) return false;
  return NativeBleMesh.stopAdvertisingAsync();
}

export async function startBleScanningAsync(): Promise<boolean> {
  if (!NativeBleMesh) return false;
  return NativeBleMesh.startScanningAsync();
}

export async function stopBleScanningAsync(): Promise<boolean> {
  if (!NativeBleMesh) return false;
  return NativeBleMesh.stopScanningAsync();
}

export async function startForegroundMeshAsync(statusText: string): Promise<boolean> {
  if (!NativeBleMesh) return false;
  return NativeBleMesh.startForegroundMeshAsync(statusText);
}

export async function stopForegroundMeshAsync(): Promise<boolean> {
  if (!NativeBleMesh) return false;
  return NativeBleMesh.stopForegroundMeshAsync();
}

export function addBlePacketListener(
  listener: (event: BlePacketEvent) => void
): EventSubscription | null {
  if (!NativeBleMesh) return null;
  return NativeBleMesh.addListener('onBlePacket', listener);
}

export function addBleErrorListener(
  listener: (event: BleErrorEvent) => void
): EventSubscription | null {
  if (!NativeBleMesh) return null;
  return NativeBleMesh.addListener('onBleError', listener);
}
