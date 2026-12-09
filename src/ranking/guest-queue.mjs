const MINUTE = 60_000;
const LIMIT = 2_147_483_647;
const idPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const req = r => new Promise((yes, no) => {
  r.onsuccess = () => yes(r.result);
  r.onerror = () => no(r.error);
});
export function jstDay(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError('Invalid start time');
  return new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
}
export function createGuestQueue({indexedDB, keyRange, uuid, name = 'inubo:guest-batch:v1'}) {
  let opened;
  function open() {
    if (!opened) {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('meta');
        db.createObjectStore('days', {keyPath:'day'}).createIndex('due','due');
        db.createObjectStore('starts', {keyPath:['day','seq']}).createIndex('id','id',{unique:true});
      };
      opened = req(r).then(db => {
        db.onversionchange = () => { db.close(); opened = undefined; };
        return db;
      }).catch(e => { opened = undefined; throw e; });
    }
    return opened;
  }
  async function atomic(callback) {
    const tx = (await open()).transaction(['meta','days','starts'],'readwrite');
    const ended = new Promise((yes,no) => {
      tx.oncomplete = yes; tx.onabort = () => no(tx.error ?? new Error('Receipt write aborted'));
    });
    const call = callback(tx.objectStore('meta'),tx.objectStore('days'),tx.objectStore('starts'))
      .catch(e => { try {tx.abort();} catch {} throw e; });
    return (await Promise.all([call,ended]))[0];
  }
  return {
    append(id, at) {
      if (!idPattern.test(id)) throw new TypeError('Invalid start ID');
      const day = jstDay(at);
      return atomic(async (meta,days,starts) => {
        const existing = await req(starts.index('id').get(id));
        // A repeated callback can carry a later timestamp. The first copy owns the date.
        if (existing) return existing;
        let producer = await req(meta.get('producer'));
        if (!producer) {
          producer = uuid();
          if (!idPattern.test(producer)) throw new Error('Invalid producer ID');
          await req(meta.put(producer,'producer'));
        }
        const row = await req(days.get(day)) ?? {day,producer,ack:0,total:0,due:at+MINUTE,failures:0};
        if (row.total >= LIMIT) throw new RangeError('Receipt capacity exhausted');
        const saved = {id,at,day,seq:row.total+1};
        row.total++;
        if (!row.terminal && row.total === row.ack+1) row.due = Math.max(row.due ?? 0,at+MINUTE);
        await req(starts.add(saved)); await req(days.put(row));
        return saved;
      });
    },
    claim(now, owner, closing = false) {
      return atomic(async (meta,days,starts) => {
        const gate = await req(meta.get('gate'));
        if (gate?.until > now || gate?.due > now) return null;
        const eligible = await req(days.index('due').getAll(closing ? undefined : keyRange.upperBound(now)));
        const row = eligible.find(r=>!r.terminal && r.total>r.ack && (r.due<=now || (closing && !r.failures)));
        if (!row) return null;
        const first= row.ack+1, end=Math.min(row.total,first+29);
        const records=await req(starts.getAll(keyRange.bound([row.day,first],[row.day,end])));
        if (records.length !== end-first+1 || records.some((rec,i)=>rec.seq!==first+i || rec.day!==row.day))
          throw new Error('Receipt sequence gap: keep the stored records');
        await req(meta.put({owner,day:row.day,until:now+20_000},'gate'));
        return {owner,day:row.day,producer:row.producer,from:first,total:row.total,ids:records.map(rec=>rec.id)};
      });
    },
    settle(packet, answer, now, random = Math.random) {
      return atomic(async (meta,days) => {
        const gate = await req(meta.get('gate'));
        if (gate?.owner!==packet.owner || gate.day!==packet.day) return false;
        const row = await req(days.get(packet.day));
        if (!row || row.producer!==packet.producer || row.ack+1!==packet.from) return false;
        const accepted = answer?.accepted_total;
        const receivedTo = packet.from+packet.ids.length-1;
        const floorSecs=Number.isSafeInteger(answer?.retry_after_seconds)
          ? Math.max(0,Math.min(3600,answer.retry_after_seconds)) : 0;
        const advanced = answer?.status==='accepted' && Number.isSafeInteger(accepted)
          && accepted>row.ack && accepted<=LIMIT;
        if (advanced) {
          row.ack=Math.min(accepted,receivedTo);
          row.failures=row.ack<receivedTo ? 1 : 0;
          if (row.ack===row.total) delete row.due;
          else row.due=now+Math.max(MINUTE,1000*floorSecs);
        } else if ((answer?.status==='invalid' && ['invalid_input','invalid_receipts','day_before_rollout'].includes(answer.reason)) ||
                   (answer?.status==='conflict' && answer.reason==='receipt_mismatch')) {
          row.terminal=answer.reason;
          delete row.due; // remove only the pending index entry; keep every receipt
        } else {
          row.failures=Math.min(8,row.failures+1);
          const jitter=.75+Math.max(0,Math.min(1,random()))*.5;
          row.due=now+Math.max(MINUTE,1000*floorSecs,Math.min(15*MINUTE,MINUTE*2**(row.failures-1))*jitter);
        }
        await req(days.put(row));
        // Other dates are not starved behind a terminal or repeatedly rejected date.
        await req(meta.put({due:now+Math.max(MINUTE,1000*floorSecs)},'gate'));
        return advanced;
      });
    },
  };
}
export function toWire(packet) {
  return {p_producer_id:packet.producer,p_play_day:packet.day,p_from:packet.from,
    p_total:packet.total,p_receipts:packet.ids};
}

export function createGuestPump({queue,send,uuid,now=Date.now,online=()=>true,report=()=>{}}) {
  let running, closingQueued=false, closingActive=false;
  async function once(closing) {
    const packet=await queue.claim(now(),uuid(),closing);
    if (!packet) return false;
    let reply;
    try { reply=await send(toWire(packet)); }
    catch (e) {
      reply={status:'retry',retry_after_seconds:Math.ceil((e?.retryAfterMs??0)/1000)};
    }
    return queue.settle(packet,reply,now());
  }
  function flush(closing=false) {
    if (!online()) return running ?? Promise.resolve(false);
    if (running) {
      if (closing&&!closingActive) closingQueued=true;
      return running;
    }
    closingActive=closing;
    running=(async()=>{
      try {
        let accepted=await once(closing);
        if (closingQueued&&online()) {
          closingQueued=false; closingActive=true;
          accepted=(await once(true))||accepted;
        }
        return accepted;
      } catch {
        report('batch_receipt_pending');
        return false;
      } finally {
        closingQueued=false;closingActive=false;running=undefined;
      }
    })();
    return running;
  }
  return {append:queue.append,flush};
}
