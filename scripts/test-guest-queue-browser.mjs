import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from '@playwright/test';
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
}finally{await browser.close();}
