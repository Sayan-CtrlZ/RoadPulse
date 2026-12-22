import * as SQLite from 'expo-sqlite';

import { bytesToHex, type SosPacket, type VruClassValue } from '../protocol/packet-codec';
import type { DtnStats, RelayedSosRecord } from './dtn-types';

export type { DtnStats, NearMissRecord, RelayedSosRecord } from './dtn-types';

const DB_NAME = 'roadsafe_mesh.db';

interface SosRow {
  event_id: number;
  vru_class: number;
  severity: number;
  crash_lat: number;
  crash_lon: number;
  rx_age_s: number;
  rx_ts_ms: number;
  hop_count: number;
  peak_g: number;
  battery_pct: number;
  status: string;
  uploaded: number;
  raw_packet_hex: string;
}

function rowToRecord(row: SosRow): RelayedSosRecord {
  return {
    eventId: row.event_id,
    vruClass: row.vru_class as VruClassValue,
    severity: row.severity,
    crashLatitude: row.crash_lat,
    crashLongitude: row.crash_lon,
    rxAgeSeconds: row.rx_age_s,
    rxTimestampMs: row.rx_ts_ms,
    hopCount: row.hop_count,
    peakG: row.peak_g,
    batteryPct: row.battery_pct,
    status: row.status === 'CANCELED' ? 'CANCELED' : 'ACTIVE',
    uploaded: row.uploaded === 1,
    rawPacketHex: row.raw_packet_hex,
  };
}

/**
 * Native SQLite WAL DTN store for Android/iOS.
 */
export class DtnStore {
  private db: SQLite.SQLiteDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      if (!version || version.user_version < 1) {
        await db.withTransactionAsync(async () => {
          await db.execAsync(`
            CREATE TABLE IF NOT EXISTS dtn_sos_queue (
              event_id INTEGER PRIMARY KEY NOT NULL,
              vru_class INTEGER NOT NULL,
              severity INTEGER NOT NULL,
              crash_lat REAL NOT NULL,
              crash_lon REAL NOT NULL,
              rx_age_s INTEGER NOT NULL,
              rx_ts_ms INTEGER NOT NULL,
              hop_count INTEGER NOT NULL,
              peak_g REAL NOT NULL,
              battery_pct INTEGER NOT NULL,
              status TEXT NOT NULL,
              uploaded INTEGER NOT NULL DEFAULT 0,
              raw_packet_hex TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS near_miss_events (
              id TEXT PRIMARY KEY NOT NULL,
              lat_grid REAL NOT NULL,
              lon_grid REAL NOT NULL,
              vru_class INTEGER NOT NULL,
              min_ttc_sec REAL NOT NULL,
              is_night INTEGER NOT NULL,
              created_at_ms INTEGER NOT NULL,
              uploaded INTEGER NOT NULL DEFAULT 0
            );
            PRAGMA user_version = 1;
          `);
        });
      }
      this.db = db;
    })();
    return this.initPromise;
  }

  async ingestSosPacket(
    packet: SosPacket,
    rawBytes: Uint8Array,
    nowMs: number = Date.now()
  ): Promise<{ inserted: boolean; record: RelayedSosRecord }> {
    await this.init();
    const db = this.db!;
    const nextStatus: 'ACTIVE' | 'CANCELED' =
      packet.kind === 'sos_cancel' ? 'CANCELED' : 'ACTIVE';
    const hex = bytesToHex(rawBytes);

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
      rawPacketHex: hex,
    };

    const existing = await db.getFirstAsync<SosRow>(
      'SELECT * FROM dtn_sos_queue WHERE event_id = ?',
      packet.eventId
    );
    if (existing) {
      if (existing.status === 'ACTIVE' && nextStatus === 'CANCELED') {
        await db.runAsync(
          'UPDATE dtn_sos_queue SET status = ?, uploaded = 0, raw_packet_hex = ? WHERE event_id = ?',
          'CANCELED',
          hex,
          packet.eventId
        );
        return { inserted: true, record };
      }
      return { inserted: false, record: rowToRecord(existing) };
    }

    await db.runAsync(
      `INSERT INTO dtn_sos_queue (
        event_id, vru_class, severity, crash_lat, crash_lon,
        rx_age_s, rx_ts_ms, hop_count, peak_g, battery_pct, status, uploaded, raw_packet_hex
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      record.eventId,
      record.vruClass,
      record.severity,
      record.crashLatitude,
      record.crashLongitude,
      record.rxAgeSeconds,
      record.rxTimestampMs,
      record.hopCount,
      record.peakG,
      record.batteryPct,
      record.status,
      record.rawPacketHex
    );

    return { inserted: true, record };
  }

  async listSosRecords(): Promise<RelayedSosRecord[]> {
    await this.init();
    const rows = await this.db!.getAllAsync<SosRow>(
      'SELECT * FROM dtn_sos_queue ORDER BY rx_ts_ms DESC LIMIT 50'
    );
    return rows.map(rowToRecord);
  }

  async markSosUploaded(eventId: number): Promise<void> {
    await this.init();
    await this.db!.runAsync('UPDATE dtn_sos_queue SET uploaded = 1 WHERE event_id = ?', eventId);
  }

  async logNearMiss(
    latitude: number,
    longitude: number,
    vruClass: VruClassValue,
    minTtcSec: number,
    isNight: boolean,
    nowMs: number = Date.now()
  ): Promise<void> {
    await this.init();
    const latGrid = Math.round(latitude / 0.00025) * 0.00025;
    const lonGrid = Math.round(longitude / 0.00025) * 0.00025;
    const id = `${nowMs}-${Math.floor(Math.random() * 1e6)}`;

    await this.db!.runAsync(
      `INSERT INTO near_miss_events (
        id, lat_grid, lon_grid, vru_class, min_ttc_sec, is_night, created_at_ms, uploaded
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      id,
      latGrid,
      lonGrid,
      vruClass,
      minTtcSec,
      isNight ? 1 : 0,
      nowMs
    );
  }

  async getStats(): Promise<DtnStats> {
    await this.init();
    const pendingRow = await this.db!.getFirstAsync<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM dtn_sos_queue WHERE uploaded = 0'
    );
    const uploadedRow = await this.db!.getFirstAsync<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM dtn_sos_queue WHERE uploaded = 1'
    );
    const nearRow = await this.db!.getFirstAsync<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM near_miss_events'
    );
    return {
      pendingSos: pendingRow?.cnt ?? 0,
      uploadedSos: uploadedRow?.cnt ?? 0,
      nearMisses: nearRow?.cnt ?? 0,
    };
  }
}

export const dtnStore = new DtnStore();
