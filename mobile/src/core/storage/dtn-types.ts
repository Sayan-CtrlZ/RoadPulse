import type { VruClassValue } from '../protocol/packet-codec';

export interface RelayedSosRecord {
  eventId: number;
  vruClass: VruClassValue;
  severity: number;
  crashLatitude: number;
  crashLongitude: number;
  rxAgeSeconds: number;
  rxTimestampMs: number;
  hopCount: number;
  peakG: number;
  batteryPct: number;
  status: 'ACTIVE' | 'CANCELED';
  uploaded: boolean;
  rawPacketHex: string;
}

export interface NearMissRecord {
  id: string;
  latitudeGrid: number;
  longitudeGrid: number;
  vruClass: VruClassValue;
  minTtcSec: number;
  isNight: boolean;
  createdAtMs: number;
  uploaded: boolean;
}

export interface DtnStats {
  pendingSos: number;
  uploadedSos: number;
  nearMisses: number;
}
