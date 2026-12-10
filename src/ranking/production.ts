import { BOARD_LIMIT, type BoardQuery, type BoardRow, type FinishPayload, type SendStatus, type StartSnapshot, type Transport } from './client';
import { FREE_RULES_VERSION } from '../game/rules';
import { createGuestQueue, createGuestPump } from './guest-queue.mjs';

// Do not enable new enrollment until deployed receiver and aggregate readers are verified.
const ENROLL_NEW_GUEST_BATCH = false;
// Enable alongside initial rollout; keep it enabled when pausing new enrollment.
// Both flags stay off until the receiver and aggregate readers are verified.
const DRAIN_SAVED_GUEST_BATCH = false;

type Endpoint = 'inubo_ranking_start' | 'inubo_ranking_finish' | 'inubo_ranking_board' | 'start_inubo_guest_play_v1' | 'inubo_record_guest_batch_v1';

const networkError = () => new Error('ランキングに接続できませんでした。');

function courseFields(input: Pick<BoardQuery, 'courseId' | 'courseVersion' | 'rulesVersion'>) {
  return { p_course_id: input.courseId, p_course_version: input.courseVersion, p_rules_version: input.rulesVersion };
}

function runFields(input: StartSnapshot | FinishPayload) {
  return { ...courseFields(input), p_run_id: input.runId, p_participant_id: input.participantId, p_dog_id: input.dogId };
}

function sendStatus(value: unknown): SendStatus {
  if (value === 'accepted' || value === 'duplicate' || value === 'conflict' || value === 'unknownStart' || value === 'rejected' || value === 'tooEarly') return value;
  throw networkError();
}

function boardRow(value: unknown, { metric, rulesVersion }: BoardQuery): BoardRow | null {
  if (!value || typeof value !== 'object') return null;
  const { rank, display_name, value: score, dog_id } = value as Record<string, unknown>;
  if (typeof rank !== 'number' || !Number.isInteger(rank) || rank < 1 || rank > BOARD_LIMIT
    || typeof display_name !== 'string' || !display_name.trim() || display_name.length > 32
    || typeof score !== 'number' || !Number.isInteger(score) || score < (metric === 'time' ? 1 : 0)
    || score > (metric === 'time' || rulesVersion === FREE_RULES_VERSION ? 2_147_483_647 : 10_000)
    || (dog_id !== 'shiba' && dog_id !== 'corgi' && dog_id !== 'whippet')) return null;
  return { rank, displayName: display_name, value: score, dogId: dog_id };
}

/** 本番の接続先と公開用のキーを設定したビルドだけで使う。管理用のキーは受け付けない。 */
export function createProductionTransport(): Transport | null {
  const rawUrl = import.meta.env.VITE_INUBO_SUPABASE_URL?.trim();
  const key = import.meta.env.VITE_INUBO_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!rawUrl || !key || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return null;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
  const api = `${url.origin}/rest/v1/rpc/`;

  async function request(endpoint: Endpoint, fields: Record<string, unknown>): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${api}${endpoint}`, {
        method: 'POST',
        headers: { apikey: key!, 'content-type': 'application/json' },
        body: JSON.stringify(fields),
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
        keepalive: endpoint === 'start_inubo_guest_play_v1' || endpoint === 'inubo_record_guest_batch_v1',
      });
      if (!response.ok) {
        if (endpoint === 'start_inubo_guest_play_v1' || endpoint === 'inubo_record_guest_batch_v1') {
          const header = response.headers.get('Retry-After') ?? '';
          const value = /^\d+$/.test(header) ? Number(header)*1000 : Date.parse(header)-Date.now();
          if (Number.isFinite(value) && value > 0) throw Object.assign(networkError(), {retryAfterMs:Math.min(3_600_000,value)});
        }
        throw networkError();
      }
      return await response.json() as unknown;
    } catch (error) {
      if (error instanceof Error && 'retryAfterMs' in error) throw error;
      // 送信を受領した扱いにせず、後で同じ記録を再送できるようにする。
      throw networkError();
    } finally {
      clearTimeout(timeout);
    }
  }

  const win = typeof window === 'undefined' ? null : window;
  const guest = (ENROLL_NEW_GUEST_BATCH || DRAIN_SAVED_GUEST_BATCH) && win?.indexedDB && win.IDBKeyRange && win.crypto?.randomUUID
    ? createGuestPump({
        queue: createGuestQueue({indexedDB: win.indexedDB, keyRange: win.IDBKeyRange, uuid: () => win.crypto.randomUUID()}),
        uuid: () => win.crypto.randomUUID(),
        online: () => win.navigator.onLine,
        send: fields => request('inubo_record_guest_batch_v1', fields),
        report: reason => win.dispatchEvent(new CustomEvent('lab-play-count-warning', {detail:{slug:'inubo',reason}})),
      })
    : null;
  if (guest && win) {
    const poll = () => { if (!win.document.hidden) void guest.flush(); };
    const close = () => { void guest.flush(true); };
    win.setInterval(poll, 3000);
    win.addEventListener('online', poll);
    win.addEventListener('pageshow', poll);
    win.addEventListener('pagehide', close);
    win.document.addEventListener('visibilitychange', () => win.document.hidden ? close() : poll());
  }

  return {
    enrollGuestBatch: ENROLL_NEW_GUEST_BATCH,
    queueGuestBatch: guest ? async (id, startedAt) => {
      await guest.append(id, startedAt);
    } : undefined,
    async postGuestStart(runId) {
      return sendStatus(await request('start_inubo_guest_play_v1', { p_run_id: runId }));
    },
    async postStart(s) {
      return sendStatus(await request('inubo_ranking_start', { ...runFields(s), p_display_name: s.displayName, p_consent: s.consent }));
    },
    async postFinish(f) {
      return sendStatus(await request('inubo_ranking_finish', {
        ...runFields(f), p_record_cs: f.recordCs, p_time_score: f.timeScore, p_trick_score: f.trickScore, p_total: f.total,
      }));
    },
    async getBoard(q) {
      const result = await request('inubo_ranking_board', { ...courseFields(q), p_metric: q.metric, p_limit: q.limit });
      if (!Array.isArray(result) || result.length > BOARD_LIMIT) throw networkError();
      const rows = result.map((row: unknown) => boardRow(row, q)).filter((row) => row !== null);
      if (result.length > 0 && rows.length === 0) throw networkError();
      return rows;
    },
  };
}

