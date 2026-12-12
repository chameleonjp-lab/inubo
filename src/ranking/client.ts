import type { CourseId, DogId } from '../content/types';
import type { RunIdentity, RunResult } from '../game/types';
import type { StorageLike } from '../storage/records';

/**
 * 公開順位の送受信。開始・完走・順位の取得・失敗時の再試行を分ける。
 * - 参加できるのは、競技の走行で、スタート時に名前があり、公開に同意した場合だけ（開始時に固定）。
 * - 空欄で始めた走行・練習は、個人ランキング用の送信も送信待ちの保存も 0 件。順位の閲覧は別に使える。
 * - 完走は1走1件。同じ行から「総合」と「タイム」の2つの順位を作る。応答が消えても同じ内容だけを再送する。
 * 正式な接続先・登録先は公開段階で確認してから設定する。それまでは試験用の接続先（模擬サーバー）で動かす。
 */

export interface StartSnapshot {
  runId: string;
  participantId: string;
  displayName: string;
  courseId: CourseId;
  courseVersion: string;
  rulesVersion: string;
  dogId: DogId;
  consent: true;
}

export interface FinishPayload {
  runId: string;
  participantId: string;
  courseId: CourseId;
  courseVersion: string;
  rulesVersion: string;
  dogId: DogId;
  recordCs: number;
  timeScore: number;
  trickScore: number;
  total: number;
}

export type SendStatus = 'accepted' | 'duplicate' | 'conflict' | 'unknownStart' | 'rejected' | 'tooEarly';

export type SubmissionStatus = 'idle' | 'pending' | 'accepted' | 'rejected';

export interface BoardQuery {
  courseId: CourseId;
  courseVersion: string;
  rulesVersion: string;
  metric: 'total' | 'time';
  limit: number;
}

export interface BoardRow {
  rank: number;
  participantId?: string;
  displayName: string;
  value: number;
  dogId: DogId;
  achievedSeq?: number;
}

export interface Transport {
  /** Enables only newly recorded anonymous starts; old routes are retained. */
  readonly enrollGuestBatch?: boolean;
  postGuestStart?(runId: string): Promise<SendStatus>;
  /** Durable append only, never send an existing V1 ID to this queue. */
  queueGuestBatch?(runId: string, startedAt: number): Promise<void>;
  postStart(s: StartSnapshot): Promise<SendStatus>;
  postFinish(f: FinishPayload): Promise<SendStatus>;
  getBoard(q: BoardQuery): Promise<BoardRow[]>;
}

interface OutboxEntry {
  start: StartSnapshot;
  finish: FinishPayload | null;
  startAcked: boolean;
  finishAcked: boolean;
  conflict: boolean;
}

const OUTBOX_KEY = 'inubo:v1:rankingOutbox';
const GUEST_STARTS_KEY = 'inubo:v1:guestStarts';
const GUEST_RECORD_PREFIX = 'inubo:v2:guestStart:';
const GUEST_GATE_KEY = 'inubo:v2:guestStartGate';
const GUEST_DELAY = 60_000;
const GUEST_UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
interface GuestStart { request: 'legacy' | 'batch'; time: number }
interface GuestGate { due: number; failures: number }
interface GuestOptions {
  /** Activation needs a separately verified registered receiver and Lab readers. */
  enableBatch?: boolean;
  now?: () => number;
  report?: (reason: string) => void;
}
export const BOARD_LIMIT = 30;

export type BoardState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; rows: BoardRow[] }
  | { kind: 'empty' }
  | { kind: 'error'; message: string };

class GuestLegacyBackup {
  private opening?: Promise<IDBDatabase | null | undefined>;
  private creating = false;

  private open(create: boolean): Promise<IDBDatabase | null | undefined> {
    if (this.opening) return create && !this.creating
      ? this.opening.then(db => db ?? this.open(true)) : this.opening;
    this.creating = create;
    this.opening = new Promise<IDBDatabase | null | undefined>(resolve => {
      try {
        const req = globalThis.indexedDB.open('inubo:guest-legacy-rescue:v1');
        let blocked = false, absent = false;
        req.onupgradeneeded = () => {
          if (create) req.result.createObjectStore('receipts', {keyPath:'id'});
          else {absent=true;req.transaction?.abort();}
        };
        req.onblocked = () => {blocked=true;resolve(undefined);};
        req.onerror = () => resolve(absent ? null : undefined);
        req.onsuccess = () => {
          const db=req.result;
          if (blocked || !db.objectStoreNames.contains('receipts')) {db.close();resolve(undefined);return;}
          db.onversionchange=()=>{db.close();this.opening=undefined;};
          resolve(db);
        };
      } catch {resolve(undefined);}
    }).then(db=>{if(!db)this.opening=undefined;return db;});
    return this.opening;
  }

  private async transaction<T>(mode: IDBTransactionMode, create: boolean,
    work:(store:IDBObjectStore,set:(value:T)=>void)=>void):Promise<T | undefined> {
    const db=await this.open(create);
    if(!db)return undefined;
    return new Promise(resolve=>{
      try {
        const tx=db.transaction('receipts',mode);
        let out:T | undefined;
        work(tx.objectStore('receipts'), value=>{out=value;});
        tx.oncomplete=()=>resolve(out);
        tx.onabort=tx.onerror=()=>resolve(undefined);
      } catch {resolve(undefined);}
    });
  }

  save(id:string,time:number) {
    return this.transaction<boolean>('readwrite',true,(store,reply)=>{
      const req=store.get(id);
      req.onsuccess=()=>{
        if(req.result===undefined)store.add({id,time});
        reply(req.result===undefined || req.result.time===time);
      };
    });
  }
  async list() {
    const db=await this.open(false);
    if(db===null)return []; // A read-only open verified no backup database ever existed.
    if(db===undefined)return undefined;
    return this.transaction<Array<{id:string;time?:number;gate?:GuestGate}>>('readonly',false,(store,reply)=>{
      const req=store.getAll();req.onsuccess=()=>reply(req.result);
    });
  }
  async remove(id:string,time:number) {
    await this.transaction('readwrite',false,store=>{
      const req=store.get(id);req.onsuccess=()=>{if(req.result?.time===time)store.delete(id);};
    });
  }
  defer(gate:GuestGate) {
    return this.transaction<GuestGate>('readwrite',true,(store,reply)=>{
      const req=store.get('admission');
      req.onsuccess=()=>{
        const prior=req.result?.gate as GuestGate | undefined;
        const chosen=prior&&Number.isSafeInteger(prior.due)&&prior.due>gate.due?prior:gate;
        store.put({id:'admission',gate:chosen});
        reply(chosen);
      };
    });
  }
}

export class RankingClient {
  private flushQueue: Promise<unknown> = Promise.resolve();
  private readonly guestMemory = new Map<string, GuestStart>();
  private readonly guestHandoffs = new Map<string, Promise<void>>();
  private readonly legacyWrites = new Map<string, Promise<void>>();
  private readonly legacyFromDisk = new Map<string,number>();
  private legacyBackup?: GuestLegacyBackup;
  private guestPumpActive = false;
  private guestGate: GuestGate = {due:0, failures:0};

  constructor(
    private transport: Transport | null,
    private store: StorageLike,
    readonly enabled: boolean,
    private guestOptions: GuestOptions = {},
  ) {}

  /** 開始時に参加できるか（ここで固定した値を最後まで使う）。 */
  canParticipate(name: string, mode: RunIdentity['mode'], consent: boolean): boolean {
    return this.enabled && mode === 'competition' && consent && name.trim().length > 0;
  }

  private readOutbox(): Record<string, OutboxEntry> {
    try {
      const raw = this.store.getItem(OUTBOX_KEY);
      return raw ? (JSON.parse(raw) as Record<string, OutboxEntry>) : {};
    } catch {
      return {};
    }
  }

  private writeOutbox(o: Record<string, OutboxEntry>): void {
    try {
      this.store.setItem(OUTBOX_KEY, JSON.stringify(o));
    } catch {
      /* 保存できなくても、この画面の間は送信を続ける */
    }
  }

  /** 送信待ち（まだ受領されていない）件数。 */
  pendingCount(): number {
    const named = Object.values(this.readOutbox()).filter((e) => !e.conflict && (!e.startAcked || (e.finish && !e.finishAcked))).length;
    return named + this.readGuestQueue().size;
  }

  private readGuestStarts(): string[] {
    try {
      const saved: unknown = JSON.parse(this.store.getItem(GUEST_STARTS_KEY) ?? '[]');
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string' && GUEST_UUID.test(id)) : [];
    } catch {
      return [];
    }
  }

  private noteGuestIssue(reason: string): void {
    this.guestOptions.report?.(reason);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('lab-play-count-warning', {detail:{slug:'inubo',reason}}));
  }

  private readGuestQueue(): Map<string, GuestStart> {
    // Existing arrays lack timestamps and were owned by V1; never reinterpret
    // their identity, and always let the V1 representation win a collision.
    const queue = new Map<string, GuestStart>(this.readGuestStarts().map(id => [id, {request:'legacy',time:0}]));
    try {
      for (const key of this.store.keys?.() ?? []) {
        if (!key.startsWith(GUEST_RECORD_PREFIX)) continue;
        const id = key.slice(GUEST_RECORD_PREFIX.length);
        if (!GUEST_UUID.test(id) || queue.has(id)) continue;
        try {
          const rec = JSON.parse(this.store.getItem(key) ?? 'null') as GuestStart | null;
          if (rec && ['legacy','batch'].includes(rec.request) && Number.isSafeInteger(rec.time) && rec.time >= 0) queue.set(id, rec);
        } catch {
          // Leave unreadable data available for recovery and continue reading independent starts.
          this.noteGuestIssue('storage_record_unreadable');
        }
      }
    } catch { this.noteGuestIssue('storage_read_failed'); }
    for (const [id,rec] of this.guestMemory) if (!queue.has(id)) queue.set(id, rec);
    return queue;
  }

  private writeGuest(id: string, rec: GuestStart): boolean {
    try {
      if (this.store.keys) this.store.setItem(GUEST_RECORD_PREFIX + id, JSON.stringify(rec));
      else if (rec.request === 'legacy') this.store.setItem(GUEST_STARTS_KEY, JSON.stringify([...this.readGuestStarts(),id]));
      else { this.guestMemory.set(id, rec); this.noteGuestIssue('storage_keys_unavailable'); return false; }
      return true;
    } catch { this.guestMemory.set(id, rec); this.noteGuestIssue('storage_write_failed'); return false; }
  }

  private handoffGuestBatch(id: string, rec: GuestStart, transport: Transport): Promise<void> {
    const active = this.guestHandoffs.get(id);
    if (active) return active;
    const operation = Promise.resolve().then(async () => {
      if (!transport.queueGuestBatch) throw new Error('Guest batch journal unavailable');
      // The transport method only commits to local IndexedDB; it never sends.
      await transport.queueGuestBatch(id, rec.time);
      this.acknowledgeGuest(id, 'batch', rec.time);
    }).finally(() => this.guestHandoffs.delete(id));
    this.guestHandoffs.set(id, operation);
    return operation;
  }

  private acknowledgeGuest(id: string, route: GuestStart['request'], at?: number): void {
    const memory = this.guestMemory.get(id);
    if (memory?.request === route && (at === undefined || memory.time === at))
      this.guestMemory.delete(id);
    try {
      const key = GUEST_RECORD_PREFIX + id;
      const rec = JSON.parse(this.store.getItem(key) ?? 'null') as GuestStart | null;
      if (rec?.request === route && (at === undefined || rec.time === at)) this.store.removeItem(key);
      // A v2 IndexedDB append is not a server acknowledgment for a V1 row.
      if (route === 'legacy') {
        const old = this.readGuestStarts();
        if (old.includes(id)) this.store.setItem(GUEST_STARTS_KEY, JSON.stringify(old.filter(key => key !== id)));
      }
    } catch { this.noteGuestIssue('storage_ack_failed'); }
  }

  private loadGuestGate(): GuestGate {
    try {
      const rec = JSON.parse(this.store.getItem(GUEST_GATE_KEY) ?? 'null') as GuestGate | null;
      if (rec && Number.isSafeInteger(rec.due) && Number.isSafeInteger(rec.failures) && rec.due >= this.guestGate.due) this.guestGate = rec;
    } catch { this.noteGuestIssue('storage_gate_read_failed'); }
    return this.guestGate;
  }

  private backupGuestLegacy() {
    try {
      if (!globalThis.indexedDB) return undefined;
      return this.legacyBackup ??= new GuestLegacyBackup();
    } catch { return undefined; }
  }

  private recoverGuestLegacyPrimary(): void {
    if (!this.store.keys) return;
    const oldIds = new Set(this.readGuestStarts());
    for (const [id, rec] of this.guestMemory) {
      if (rec.request !== 'legacy' || this.legacyFromDisk.has(id) || oldIds.has(id)) continue;
      try {
        const raw = this.store.getItem(GUEST_RECORD_PREFIX + id);
        if (raw !== null) continue; // A recovered tab must not replace either route's receipt.
        if (this.writeGuest(id, rec)) this.guestMemory.delete(id);
      } catch { /* Keep the in-memory receipt until its destination is readable. */ }
    }
  }

  private async restoreGuestLegacy(): Promise<boolean> {
    if(this.legacyWrites.size)await Promise.all(this.legacyWrites.values());
    try {
      if(!globalThis.indexedDB)return this.legacyBackup===undefined;
      if(!await this.readGuestLegacyBackup())return false;
      return true;
    } catch { return false; }
  }

  private async readGuestLegacyBackup(): Promise<boolean> {
    const rows=await this.backupGuestLegacy()?.list();
    if(rows===undefined)return false;
    const restored=new Map<string,number>();
    for(const row of rows) {
      if(row.id==='admission'&&row.gate&&Number.isSafeInteger(row.gate.due)&&
          Number.isSafeInteger(row.gate.failures)&&row.gate.due>=this.guestGate.due) {
        this.guestGate=row.gate;
      } else if(GUEST_UUID.test(row.id)&&typeof row.time==='number'&&Number.isSafeInteger(row.time)&&row.time>=0) {
        restored.set(row.id,row.time);
        if(!this.guestMemory.has(row.id))this.guestMemory.set(row.id,{request:'legacy',time:row.time});
      }
    }
    for(const [id,time] of this.legacyFromDisk)if(!restored.has(id)){
      const rec=this.guestMemory.get(id);
      if(rec?.request==='legacy'&&rec.time===time)this.guestMemory.delete(id);
    }
    this.legacyFromDisk.clear();
    for(const [id,time] of restored)this.legacyFromDisk.set(id,time);
    return true;
  }

  private async setGuestGate(gate: GuestGate) {
    this.guestGate = gate;
    try { this.store.setItem(GUEST_GATE_KEY, JSON.stringify(gate)); }
    catch {
      this.noteGuestIssue('storage_gate_write_failed');
      this.guestGate=(await this.backupGuestLegacy()?.defer(gate))??gate;
    }
  }

  /** The true competition start records a unique ID; ranking opt-in is immutable. */
  beginGuestRun(id: RunIdentity): void {
    if (!this.enabled || !this.transport?.postGuestStart || id.mode !== 'competition' || id.rankingOptIn) return;
    if (!GUEST_UUID.test(id.runId) || this.readGuestQueue().has(id.runId) || this.readOutbox()[id.runId]) return;
    const time = this.guestOptions.now?.() ?? Date.now();
    const canBatch = (this.guestOptions.enableBatch ?? this.transport.enrollGuestBatch) === true && this.transport.queueGuestBatch && this.store.keys;
    const record: GuestStart = {request:canBatch ? 'batch' : 'legacy',time};
    if (!this.writeGuest(id.runId, record)) {
      if(record.request==='batch') {
        void this.handoffGuestBatch(id.runId, record, this.transport)
          .catch(() => this.noteGuestIssue('batch_backup_deferred'));
      } else {
        const backup=this.backupGuestLegacy();
        if(backup) {
          const saved=backup.save(id.runId,time).then(ok=>{
            if(ok)this.legacyFromDisk.set(id.runId,time);
            else this.noteGuestIssue('legacy_backup_deferred');
          }).finally(()=>this.legacyWrites.delete(id.runId));
          this.legacyWrites.set(id.runId,saved);
        }
      }
    }
  }

  flushGuestOnClose(): void {
    const transport = this.transport;
    if (this.enabled && transport) {
      this.recoverGuestLegacyPrimary();
      void this.flushGuestStarts(transport).catch(() => this.noteGuestIssue('close_deferred'));
    }
  }

  private async flushGuestStarts(transport: Transport): Promise<{sent:number;failed:number}> {
    let sent = 0, failed = 0;
    if (this.guestPumpActive) return {sent,failed};
    this.guestPumpActive = true;
    const pump = async () => {
      // An unreadable backup can hide a longer server cooldown or a legacy
      // owner for a batch receipt. Keep all records pending until it is readable.
      if (!await this.restoreGuestLegacy()) return;
      const entries = [...this.readGuestQueue()].filter(([id,rec])=>{
        const captured = this.guestMemory.get(id);
        if (captured && (captured.request !== rec.request || (rec.time !== 0 && captured.time !== rec.time))) {
          this.noteGuestIssue('storage_guest_record_conflict');
          return false;
        }
        if(rec.request==='batch'&&this.legacyFromDisk.has(id)){
          // Conflicting routes must not turn one play into two counted starts.
          this.noteGuestIssue('legacy_backup_route_conflict');
          return false;
        }
        return true;
      }).sort((a,b) => a[1].time-b[1].time);
      for (const [id,rec] of entries) {
        if (rec.request !== 'batch' || !transport.queueGuestBatch) continue;
        try { await this.handoffGuestBatch(id,rec,transport); }
        catch { failed++; break; }
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const next = entries.find(([,rec]) => rec.request === 'legacy');
      if (!next || !transport.postGuestStart) return;
      const now = this.guestOptions.now?.() ?? Date.now();
      const gate = this.loadGuestGate();
      if (now < gate.due) return;
      // Reservation is visible across reloads/tabs and guarantees that pagehide
      // does not skip cooldown. The V1 UUID is the server-level dedupe key.
      await this.setGuestGate({due:now+GUEST_DELAY,failures:gate.failures});
      let retryAfterMs = 0;
      try {
        sent++;
        const status = await transport.postGuestStart(next[0]);
        if (status === 'accepted' || status === 'duplicate' || status === 'rejected') {
          const rescued=this.legacyFromDisk.get(next[0]);
          if(rescued!==undefined){
            await this.backupGuestLegacy()?.remove(next[0],rescued);
            this.legacyFromDisk.delete(next[0]);
          }
          this.acknowledgeGuest(next[0], 'legacy');
          await this.setGuestGate({due:now+GUEST_DELAY,failures:0});
          return;
        }
        // V1 integration SQL: rejected is NULL or already a named run (both
        // terminal); tooEarly is the temporary minute cap. Unknown stays pending.
      } catch (error) {
        retryAfterMs = typeof error === 'object' && error !== null && 'retryAfterMs' in error &&
          typeof error.retryAfterMs === 'number' && Number.isFinite(error.retryAfterMs) ? Math.max(0,error.retryAfterMs) : 0;
      }
      failed++;
      const failures = Math.min(gate.failures+1,8);
      await this.setGuestGate({due: Math.max(now+GUEST_DELAY, (this.guestOptions.now?.() ?? Date.now()) +
        Math.max(Math.min(15*GUEST_DELAY,GUEST_DELAY*2**(failures-1)),retryAfterMs)), failures});
    };
    try {
      if (typeof navigator !== 'undefined' && navigator.locks?.request) {
        await navigator.locks.request(GUEST_GATE_KEY, {ifAvailable:true}, async lock => {if (lock) await pump();});
      } else await pump();
    } finally { this.guestPumpActive = false; }
    return {sent,failed};
  }

  outboxSize(): number {
    return Object.keys(this.readOutbox()).length;
  }

  submissionStatus(runId: string): SubmissionStatus {
    const entry = this.readOutbox()[runId];
    if (!entry?.finish) return 'idle';
    if (entry.conflict) return 'rejected';
    return entry.finishAcked ? 'accepted' : 'pending';
  }

  /** 走行の開始。参加しない走行は何も保存せず、何も送らない。 */
  beginRun(id: RunIdentity): void {
    if (!id.rankingOptIn || !id.participantId || id.mode !== 'competition' || !this.enabled) return;
    const o = this.readOutbox();
    if (o[id.runId]) return;
    o[id.runId] = {
      start: {
        runId: id.runId,
        participantId: id.participantId,
        displayName: id.playerName,
        courseId: id.courseId,
        courseVersion: id.courseVersion,
        rulesVersion: id.rulesVersion,
        dogId: id.dogId,
        consent: true,
      },
      finish: null,
      startAcked: false,
      finishAcked: false,
      conflict: false,
    };
    this.writeOutbox(o);
  }

  /** 完走を一度だけ固定する。2回目以降は最初に固定した内容を使う。 */
  finishRun(result: RunResult): void {
    const o = this.readOutbox();
    const e = o[result.runId];
    if (!e || e.finish) return;
    e.finish = {
      runId: result.runId,
      participantId: e.start.participantId,
      courseId: result.courseId,
      courseVersion: result.courseVersion,
      rulesVersion: result.rulesVersion,
      dogId: result.dogId,
      recordCs: result.recordCs,
      timeScore: result.timeScore,
      trickScore: result.trickScore,
      total: result.total,
    };
    this.writeOutbox(o);
  }

  /** 送信待ちを送る。開始が未受領なら、同じ開始を先に送る。通信に失敗したものは次の機会に同じ内容を再送する。 */
  flush(): Promise<{ sent: number; failed: number }> {
    const transport = this.transport;
    if (!this.enabled || !transport) return Promise.resolve({ sent: 0, failed: 0 });
    const request = this.flushQueue.then(() => this.flushOutbox(transport));
    this.flushQueue = request.catch(() => undefined);
    return request;
  }

  private async flushOutbox(transport: Transport): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;
    for (const runId of Object.keys(this.readOutbox())) {
      const e = this.readOutbox()[runId];
      if (!e || e.conflict) continue;
      try {
        if (!e.startAcked) {
          const st = await transport.postStart(e.start);
          sent++;
          if (st === 'conflict' || st === 'rejected') {
            this.update(runId, (x) => (x.conflict = true));
            continue;
          }
          if (st !== 'accepted' && st !== 'duplicate') continue;
          this.update(runId, (x) => (x.startAcked = true));
        }
        const cur = this.readOutbox()[runId];
        if (cur?.finish && !cur.finishAcked) {
          let st = await transport.postFinish(cur.finish);
          sent++;
          if (st === 'unknownStart') {
            await transport.postStart(cur.start);
            st = await transport.postFinish(cur.finish);
            sent += 2;
          }
          if (st === 'accepted' || st === 'duplicate') this.update(runId, (x) => (x.finishAcked = true));
          else if (st === 'conflict' || st === 'rejected') this.update(runId, (x) => (x.conflict = true));
        }
      } catch {
        failed++;
      }
    }
    const guests = await this.flushGuestStarts(transport);
    return { sent:sent+guests.sent, failed:failed+guests.failed };
  }

  private update(runId: string, f: (e: OutboxEntry) => void): void {
    const o = this.readOutbox();
    if (!o[runId]) return;
    f(o[runId]);
    this.writeOutbox(o);
  }

  /** 順位表を読み込む。状態は 読み込み中 → 表示 / 空 / 失敗。失敗したら retry で同じ問い合わせをやり直す。 */
  async loadBoard(q: Omit<BoardQuery, 'limit'>, onState: (s: BoardState) => void): Promise<BoardState> {
    if (!this.enabled || !this.transport) return { kind: 'idle' };
    onState({ kind: 'loading' });
    try {
      const rows = (await this.transport.getBoard({ ...q, limit: BOARD_LIMIT })).slice(0, BOARD_LIMIT);
      const s: BoardState = rows.length ? { kind: 'ready', rows } : { kind: 'empty' };
      onState(s);
      return s;
    } catch (e) {
      const s: BoardState = { kind: 'error', message: e instanceof Error ? e.message : '読み込みに失敗しました' };
      onState(s);
      return s;
    }
  }
}

