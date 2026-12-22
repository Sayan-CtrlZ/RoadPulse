import { bytesToHex, type SosPacket, type VruClassValue } from '../protocol/packet-codec';
import type { DtnStats, NearMissRecord, RelayedSosRecord } from './dtn-types';

export type { DtnStats, NearMissRecord, RelayedSosRecord } from './dtn-types';

/**
 * Web / non-native DTN store implementation using in-memory storage (avoids WASM/COOP web headers).
 * On Android/iOS, Metro resolves dtn-store.native.ts backed by expo-sqlite WAL.
 */
export class DtnStore {
  private memorySos = new Map<number, RelayedSosRecord>();
  private memoryNearMisses: NearMissRecord[] = [];

  async init(): Promise<void> {}

  async ingestSosPacket(
    packet: SosPacket,
    rawBytes: Uint8Array,
    nowMs: number = Date.now()
  ): Promise<{ inserted: boolean; record: RelayedSosRecord }> {
    const nextStatus: 'ACTIVE' | 'CANCELED' =
      packet.kind === 'sos_cancel' ? 'CANCELED' : 'ACTIVE';
    const record: RelayedSosRecord = {
      eventId: packet.eventId,
      vruClass: packet.vruClass,
      severity: packet.severity,
      crashLatitude: packet.crashLatitude,
      crashLongitude: packet.crashLongitude,
      rxAgeSeconds: packet.ageSeconds,
      rxTimestampMs: nowMs,
      hopCount: Math.min(255, packet.hopCount + 1),
      peakG: packet.peakG,
      batteryPct: packet.batteryPct,
      status: nextStatus,
      uploaded: false,
      rawPacketHex: bytesToHex(rawBytes),
    };

    const existing = this.memorySos.get(packet.eventId);
    if (existing && !(existing.status === 'ACTIVE' && nextStatus === 'CANCELED')) {
      return { inserted: false, record: existing };
    }
    this.memorySos.set(packet.eventId, record);
    return { inserted: true, record };
  }

  async listSosRecords(): Promise<RelayedSosRecord[]> {
    return Array.from(this.memorySos.values()).sort(
      (a, b) => b.rxTimestampMs - a.rxTimestampMs
    );
  }

  async markSosUploaded(eventId: number): Promise<void> {
    const rec = this.memorySos.get(eventId);
    if (rec) rec.uploaded = true;
  }

  async logNearMiss(
    latitude: number,
    longitude: number,
    vruClass: VruClassValue,
    minTtcSec: number,
    isNight: boolean,
    nowMs: number = Date.now()
  ): Promise<void> {
    const latGrid = Math.round(latitude / 0.00025) * 0.00025;
    const lonGrid = Math.round(longitude / 0.00025) * 0.00025;
    this.memoryNearMisses.unshift({
      id: `${nowMs}-${Math.floor(Math.random() * 1e6)}`,
      latitudeGrid: latGrid,
      longitudeGrid: lonGrid,
      vruClass,
      minTtcSec,
      isNight,
      createdAtMs: nowMs,
      uploaded: false,
    });
    if (this.memoryNearMisses.length > 100) this.memoryNearMisses.pop();
  }

  async getStats(): Promise<DtnStats> {
    const sos = Array.from(this.memorySos.values());
    return {
      pendingSos: sos.filter((s) => !s.uploaded).length,
      uploadedSos: sos.filter((s) => s.uploaded).length,
      nearMisses: this.memoryNearMisses.length,
    };
  }
}

export const dtnStore = new DtnStore();
