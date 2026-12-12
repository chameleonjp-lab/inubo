import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from '@playwright/test';
import ts from 'typescript';
const source = await readFile(new URL('../src/ranking/guest-queue.mjs',import.meta.url),'utf8');
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
const start = Date.parse('2026-12-09T14:59:59Z');
try {
 const ctx = await browser.newContext({serviceWorkers:'block'});
 const received=[], committed=new Map(); let ambiguous=true;
 await ctx.route('**/*',r=>{
  const u=new URL(r.request().url()); if(u.origin!=='https://inubo.test')return r.abort();
  if(u.pathname==='/guest-queue.mjs') return r.fulfill({contentType:'application/javascript',body:source});
  if(u.pathname==='/fixture-rpc'){
   const w=r.request().postDataJSON(), k=w.p_producer_id+':'+w.p_play_day;
   const seen=committed.get(k)??[];
   received.push(w);
   assert.ok(w.p_from<=seen.length+1);
   for(const [i,id] of w.p_receipts.entries()){
    const j=w.p_from+i-1;
    if(j<seen.length) assert.equal(seen[j],id);
    else seen.push(id);
   }
   committed.set(k,seen);
   if(ambiguous){ambiguous=false;return r.abort();}
   return r.fulfill({json:{status:'accepted',accepted_total:seen.length}});
  }
  return r.fulfill({contentType:'text/html',body:`<script type="module">
   import {createGuestQueue,toWire} from '/guest-queue.mjs';
   window.queue=createGuestQueue({indexedDB,keyRange:IDBKeyRange,uuid:()=>crypto.randomUUID()});
   window.send=async (at,closing)=>{
    const p=await queue.claim(at,crypto.randomUUID(),closing);
    if(!p)return false;
    let a;
    try{a=await (await fetch('/fixture-rpc',{method:'POST',keepalive:true,body:JSON.stringify(toWire(p))})).json();}catch{}
    return await queue.settle(p,a,at,()=>.5);
   };
  </script>`});
 });
 const open=async()=>{const p=await ctx.newPage();await p.goto('https://inubo.test/');await p.waitForFunction(()=>!!window.queue);return p;};
 let a=await open(),b=await open();
 const first=randomUUID(),second=randomUUID();
 await Promise.all([a.evaluate(([id,when])=>queue.append(id,when),[first,start]),b.evaluate(([id,when])=>queue.append(id,when),[first,start])]);
 await b.evaluate(([id,when])=>queue.append(id,when),[second,start+2000]);
 const send=(p,at,closing=false)=>p.evaluate(args=>send(...args),[at,closing]);
 await Promise.all([send(a,start+4000,true),send(b,start+4000,true)]);
 assert.equal(received.length,1);
 await a.close(); a=await open();
 assert.equal(await send(a,start+63999,true),false);
 assert.equal(await send(a,start+64000),true);
 assert.deepEqual(received[1].p_receipts,[second]);
 assert.equal(await send(b,start+124000),true);
 assert.deepEqual(received[2],received[0]);
 assert.deepEqual([...committed.entries()].map(([k,ids])=>[k.slice(-10),ids]),[
  ['2026-12-09',[first]],['2026-12-10',[second]],
 ]);
 assert.equal(received.length,3);
 console.log('Real Chromium and IndexedDB: two tabs, reload, lost response, exact replay, JST split and aggregate 2 proved.');
 await ctx.close();

 const isolated = await browser.newContext({serviceWorkers:'block'});
 const escaped = ts.transpileModule(await readFile(new URL('../src/ranking/client.ts',import.meta.url),'utf8'), {
  compilerOptions: {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},
 }).outputText;
 const quotaId=randomUUID(),otherLegacy=randomUUID(),actualRequests=[];
 await isolated.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.origin!=='https://inubo.test'){actualRequests.push(u.origin);return r.abort();}
  if(u.pathname==='/client.mjs')return r.fulfill({contentType:'application/javascript',body:escaped});
  if(u.pathname==='/guest-queue.mjs')return r.fulfill({contentType:'application/javascript',body:source});
  return r.fulfill({contentType:'text/html',body:`<script type="module">
   import {RankingClient} from '/client.mjs';import {createGuestQueue} from '/guest-queue.mjs';
   window.queue=createGuestQueue({indexedDB,keyRange:IDBKeyRange,uuid:()=>crypto.randomUUID()});
   window.result={durable:0, requests:0};
   const pending=new Promise(resolve=>{window.releaseHandoff=resolve;});
   const periodicTransport={enrollGuestBatch:true,
    queueGuestBatch:async (id,at)=>{await pending;await queue.append(id,at);window.result.durable++;},
    postGuestStart:async()=>{window.result.requests++;return 'accepted';},
    postStart:async()=>{throw Error('Named start on anonymous route');},
    postFinish:async()=>{throw Error('Named result on anonymous route');},
    getBoard:async()=>[]};
   const store={getItem:k=>localStorage.getItem(k),setItem:(k,v)=>{
    if(window.storageFull && k.startsWith('inubo:v2:guestStart:'))throw new DOMException('quota','QuotaExceededError');
    localStorage.setItem(k,v);
   },removeItem:k=>localStorage.removeItem(k),keys:()=>Object.keys(localStorage)};
   window.client=new RankingClient(periodicTransport,store,true,{now:()=>${start}});
  </script>`});
 });
 const openQuota=async()=>{const p=await isolated.newPage();await p.goto('https://inubo.test/');await p.waitForFunction(()=>!!window.client);return p;};
 const quota=await openQuota(),legacy=await openQuota();
 await quota.evaluate(runId=>{
  Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
  window.storageFull=true;
  window.client.beginGuestRun({runId,mode:'competition',rankingOptIn:false});
 },quotaId);
 await legacy.evaluate(ids=>localStorage.setItem('inubo:v1:guestStarts',JSON.stringify(ids)),[quotaId,otherLegacy]);
 await quota.evaluate(()=>window.releaseHandoff());
 await quota.waitForFunction(()=>window.result.durable===1,{},{timeout:5000});
 assert.deepEqual(await legacy.evaluate(()=>JSON.parse(localStorage.getItem('inubo:v1:guestStarts'))),[quotaId,otherLegacy]);
 assert.equal(await quota.evaluate(()=>window.result.requests),0);
 await quota.close();
 const recovered=await openQuota();
 const exported=await recovered.evaluate(at=>window.queue.claim(at,crypto.randomUUID(),true),start+60000);
 assert.equal(exported.day,'2026-12-09');
 assert.deepEqual(exported.ids,[quotaId]);
 assert.deepEqual(actualRequests,[]);
 await isolated.close();
 console.log('Full primary storage preserves the original day in IndexedDB while offline; old V1 entries remain intact on handoff.');

 for(const storageFull of [false,true]){
 const drain = await browser.newContext({serviceWorkers:'block'});
 const transpile = input => ts.transpileModule(input,{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},
 }).outputText;
 const production = await readFile(new URL('../src/ranking/production.ts',import.meta.url),'utf8');
 const baseFixture = production.replace("from './client';","from '/client.mjs';")
  .replace("from './guest-queue.mjs';","from '/guest-queue.mjs';")
  .replace("import { FREE_RULES_VERSION } from '../game/rules';","const FREE_RULES_VERSION = 'rules-freestyle-3';")
  .replace('import.meta.env.VITE_INUBO_SUPABASE_URL','"https://inubo.test"')
  .replace('import.meta.env.VITE_INUBO_SUPABASE_PUBLISHABLE_KEY','"sb_publishable_fixture"');
 assert.match(baseFixture,/const ENROLL_NEW_GUEST_BATCH = false;/);
 assert.match(baseFixture,/const DRAIN_SAVED_GUEST_BATCH = false;/);
 const versions = {
  '/active.mjs':transpile(baseFixture.replace('const ENROLL_NEW_GUEST_BATCH = false;','const ENROLL_NEW_GUEST_BATCH = true;')),
  '/drain.mjs':transpile(baseFixture.replace('const DRAIN_SAVED_GUEST_BATCH = false;','const DRAIN_SAVED_GUEST_BATCH = true;')),
 };
 const traffic=[], external=[];
 await drain.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.origin!=='https://inubo.test'){external.push(u.origin);return r.abort();}
  if(u.pathname==='/guest-queue.mjs')return r.fulfill({contentType:'application/javascript',body:source});
  if(u.pathname==='/client.mjs')return r.fulfill({contentType:'application/javascript',body:escaped});
  if(versions[u.pathname])return r.fulfill({contentType:'application/javascript',body:versions[u.pathname]});
  if(u.pathname.startsWith('/rest/v1/rpc/')){
   const body=r.request().postDataJSON();
   traffic.push([u.pathname.split('/').at(-1),body]);
   if(u.pathname.endsWith('/inubo_record_guest_batch_v1'))return r.fulfill({json:{status:'accepted',accepted_total:body.p_total}});
   assert.ok(u.pathname.endsWith('/start_inubo_guest_play_v1'));
   return r.fulfill({json:'accepted'});
  }
  const module=u.pathname==='/active'?'/active.mjs':'/drain.mjs';
  return r.fulfill({contentType:'text/html',body:'<script type="module">import {createProductionTransport} from '+JSON.stringify(module)+'; import {RankingClient} from "/client.mjs"; const store={getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k),keys:()=>Object.keys(localStorage)}; window.transport=createProductionTransport(); window.client=new RankingClient(window.transport,store,true);</script>'});
 });
 if(storageFull) await drain.addInitScript(()=>{
  const setter=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(key.startsWith('inubo:v2:guestStart:'))throw new DOMException('fixture storage full','QuotaExceededError');
   return setter.call(this,key,value);
  };
 });
 const oldPage=await drain.newPage();
 await oldPage.clock.setFixedTime(start);
 await oldPage.goto('https://inubo.test/active');
 await oldPage.waitForFunction(()=>!!window.transport);
 assert.equal(await oldPage.evaluate(()=>window.transport.enrollGuestBatch),true);
 const savedId=randomUUID(), newId=randomUUID();
 await oldPage.evaluate(id=>{Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
  window.client.beginGuestRun({runId:id,mode:'competition',rankingOptIn:false});
 },savedId);
 if(storageFull) await oldPage.waitForFunction(id=>new Promise(resolve=>{
  const request=indexedDB.open('inubo:guest-batch:v1');
  request.onupgradeneeded=()=>request.transaction.abort();
  request.onerror=()=>resolve(false);
  request.onsuccess=()=>{
   const db=request.result;
   const read=db.transaction('starts','readonly').objectStore('starts').index('id').get(id);
   read.onerror=()=>{db.close();resolve(false);};
   read.onsuccess=()=>{db.close();resolve(read.result?.id===id);};
  };
 }),savedId,{timeout:5000});
 assert.equal((await oldPage.evaluate(id=>!!localStorage.getItem('inubo:v2:guestStart:'+id),savedId)),!storageFull);
 // Close the page after its chosen local journal has committed.
 await oldPage.close();
 const reopened = await drain.newPage();
 assert.equal(traffic.length,0);
 await reopened.clock.setFixedTime(start+65_000);
 const batchResponse=reopened.waitForResponse('**/inubo_record_guest_batch_v1',{timeout:5000});
 await reopened.goto('https://inubo.test/drain');
 await reopened.waitForFunction(()=>!!window.transport);
 assert.equal(await reopened.evaluate(()=>window.transport.enrollGuestBatch),false);
 await reopened.evaluate(async id=>{
  window.client.beginGuestRun({runId:id,mode:'competition',rankingOptIn:false});
  await window.client.flush();
  window.dispatchEvent(new Event('pagehide'));
 },newId);
 await batchResponse;
 await reopened.waitForFunction(()=>new Promise(resolve=>{
  const request=indexedDB.open('inubo:guest-batch:v1');
  request.onupgradeneeded=()=>request.transaction.abort();
  request.onerror=()=>resolve(false);
  request.onsuccess=()=>{
   const db=request.result;
   const read=db.transaction('days','readonly').objectStore('days').get('2026-12-09');
   read.onerror=()=>{db.close();resolve(false);};
   read.onsuccess=()=>{db.close();resolve(read.result?.ack===1&&read.result.total===1);};
  };
 }),null,{timeout:5000});
 await reopened.reload();
 await reopened.waitForFunction(()=>!!window.transport);
 await reopened.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
 assert.deepEqual(traffic.filter(([rpc])=>rpc==='start_inubo_guest_play_v1'),[
  ['start_inubo_guest_play_v1',{p_run_id:newId}],
 ]);
 const batches=traffic.filter(([rpc])=>rpc==='inubo_record_guest_batch_v1');
 assert.equal(batches.length,1);
 assert.equal(batches[0][1].p_play_day,'2026-12-09');
 assert.deepEqual(batches[0][1].p_receipts,[savedId]);
 assert.deepEqual(external,[]);
 await drain.close();
 console.log('Paused enrollment with '+(storageFull?'IndexedDB-only':'primary storage')+': only the old ID uses the batch route.');
 }
 {
const origin='https://inubo-old.test';
const compile=code=>ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const fixture=f=>readFile(new URL('../src/ranking/'+f,import.meta.url),'utf8');
const cn=compile(await fixture('client.ts'));
const pn=compile((await fixture('production.ts')).replace("from './client';","from '/client.mjs';")
  .replace("from './guest-queue.mjs';","from '/guest-queue.mjs';")
  .replace("import { FREE_RULES_VERSION } from '../game/rules';","const FREE_RULES_VERSION='rules-freestyle-3';")
  .replace('import.meta.env.VITE_INUBO_SUPABASE_URL',JSON.stringify(origin))
  .replace('import.meta.env.VITE_INUBO_SUPABASE_PUBLISHABLE_KEY','"sb_publishable_fixture"'));
const gn=source;
assert.ok(pn.includes('ENROLL_NEW_GUEST_BATCH = false')&&pn.includes('DRAIN_SAVED_GUEST_BATCH = false'));
assert.ok(!pn.includes('.supabase.co'));
const start=Date.parse('2026-12-11T14:59:58Z');
let time=start, calls=[], forbidden=[];
const c=await browser.newContext({serviceWorkers:'block'});
await c.addInitScript(()=>{
 const old=Storage.prototype.setItem;
 Storage.prototype.setItem=function(k,v){
  if(k.startsWith('inubo:v2:guestStart:')||k.includes('guestGate')||k.includes('guestStartGate')||k.includes('guest-gate'))throw new DOMException('fixture full','QuotaExceededError');
  return old.call(this,k,v);
 };
});
await c.route('**/*',async route=>{
 const req=route.request(),u=new URL(req.url());
 if(u.origin!==origin){forbidden.push(u.href);return route.abort();}
 if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:`<script>Date.now=()=>${time};</script><script type="module">import {createProductionTransport} from "/prod.mjs"; import {RankingClient} from "/client.mjs";const store={getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k),keys:()=>Object.keys(localStorage)};window.transport=createProductionTransport();window.client=new RankingClient(window.transport,store,true);</script>`});
 if(u.pathname==='/client.mjs')return route.fulfill({contentType:'text/javascript',body:cn});
 if(u.pathname==='/prod.mjs')return route.fulfill({contentType:'text/javascript',body:pn});
 if(u.pathname==='/guest-queue.mjs')return route.fulfill({contentType:'text/javascript',body:gn});
 if(u.pathname==='/rest/v1/rpc/start_inubo_guest_play_v1'){
  calls.push(req.postDataJSON());
  return calls.length===1?route.fulfill({status:503,headers:{'Retry-After':'600'},body:'isolated gateway'}):route.fulfill({json:'accepted'});
 }
 if(u.pathname.startsWith('/rest/'))forbidden.push(u.pathname);
 return route.abort();
});
async function open(){const p=await c.newPage();await p.goto(origin);await p.waitForFunction(()=>window.client);return p;}
const original=randomUUID();
let p=await open();await p.evaluate(id=>{
  Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
  client.beginGuestRun({runId:id,mode:'competition',rankingOptIn:false});
},original);
await p.waitForFunction(({id,start})=>new Promise(resolve=>{
 const req=indexedDB.open('inubo:guest-legacy-rescue:v1');req.onupgradeneeded=()=>req.transaction.abort();req.onerror=()=>resolve(false);
 req.onsuccess=()=>{const db=req.result;const q=db.transaction('receipts').objectStore('receipts').get(id);
 q.onsuccess=()=>{db.close();resolve(q.result?.time===start);};q.onerror=()=>{db.close();resolve(false);};};
}),{id:original,start},{timeout:5000});
await p.close();
assert.equal(calls.length,0);
time=start+5000;p=await open();await p.evaluate(()=>client.flush());
assert.deepEqual(calls,[{p_run_id:original}],'same UUID must survive offline close with both production flags off');
await p.close();
time=start+65000;p=await open();
await p.evaluate(async ({id,start})=>{
 const untouched=window.indexedDB;
 const key='inubo:v2:guestStart:'+id;
 const rows=new Map([[key,JSON.stringify({request:'legacy',time:start})]]);
 const store={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),
  removeItem:k=>rows.delete(k),keys:()=>[...rows.keys()]};
 const {RankingClient}=await import('/client.mjs');
 const restored=new RankingClient(transport,store,true);
 for(const denial of ['accessor','open']){
  Object.defineProperty(window,'indexedDB',denial==='accessor'
   ? {configurable:true,get(){throw Error('fixture backup read denied');}}
   : {configurable:true,value:{open(){throw Error('fixture backup open denied');}}});
  await restored.flush();
  if(!rows.has(key))throw Error('do not acknowledge the local copy while its longer backup deadline is unreadable: '+denial);
 }
 Object.defineProperty(window,'indexedDB',{configurable:true,value:untouched});
 await restored.flush(); // Once readable, the exact 600-second gate still wins.
}, {id:original,start});
assert.equal(calls.length,1,'the unread backup must not shorten its known server deadline');
await p.close();
time=start+605000;p=await open();
await p.evaluate(async({id,time})=>{
 const localKey='inubo:v2:guestStart:'+id;
 let alternate=JSON.stringify({request:'batch',time});
 let batchCalls=0;
 const store={getItem:k=>k===localKey?alternate:localStorage.getItem(k),
  setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k),
  keys:()=>alternate?[...Object.keys(localStorage),localKey]:Object.keys(localStorage)};
 const {RankingClient}=await import('/client.mjs');
 const draft=new RankingClient({...transport,queueGuestBatch:async()=>{batchCalls++;}},store,true);
 await draft.flush();
 if(batchCalls!==0)throw Error('do not hand off a conflicting batch copy');
 alternate=null;
 await draft.flush();
}, {id:original,time:start});
assert.deepEqual(calls,Array(2).fill({p_run_id:original}));
await p.close();time=start+905000;p=await open();await p.evaluate(()=>client.flush());assert.equal(calls.length,2);assert.deepEqual(forbidden,[]);
await c.close();
console.log('chromium: exact original legacy UUID across full local-storage denial, close, 600s, ACK, reopen');
 }
}finally{await browser.close();}
