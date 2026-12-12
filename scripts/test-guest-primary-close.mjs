import assert from 'node:assert/strict';
import {stripTypeScriptTypes,createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const engine = process.argv[2] ?? 'chromium';
assert.ok(['chromium', 'webkit'].includes(engine), 'expected chromium or webkit');
const pw=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || '@playwright/test');
const browser=await pw[engine].launch({
  ...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{}),
  ...(engine==='chromium'?{args:['--no-sandbox']}:{}),
});
const src=await readFile(new URL('../src/ranking/client.ts',import.meta.url),'utf8');
const source=stripTypeScriptTypes(src,{mode:'transform'});
const base='https://inubo-restored-start.test';
const ts=Date.parse('2026-12-31T23:59:59+09:00');
const id='00000000-0000-4000-8000-000000000020';
const key='inubo:v2:guestStart:'+id;
try{
  for (const fault of ['refused','stalled','conflict']){
    const ctx=await browser.newContext({serviceWorkers:'block'});
    const starts=[],batches=[],unexpected=[],errors=[];
    try{
      await ctx.exposeFunction('recordLegacy',async id=>{
        starts.push(id);
        return starts.length===1&&fault==='stalled'?'deferred':'accepted';
      });
      await ctx.exposeFunction('recordBatch',id=>batches.push(id));
      await ctx.addInitScript(({ts,fault})=>{
        const denied=location.search==='?denied';
        window.clock=ts+(denied?0:5000);
        window.online=!denied;window.allowSave=!denied;
        const save=Storage.prototype.setItem;
        Storage.prototype.setItem=function(k,v){
          if(!window.allowSave&&k.startsWith('inubo:v2:guestStart:'))throw Error('fixture primary denied');
          return save.call(this,k,v);
        };
        const native=window.indexedDB;
        if(denied)Object.defineProperty(window,'indexedDB',{get(){
          if(window.allowReadBackup)return native;
          if(fault==='stalled')return {open(){window.waitingForIdb=true;return {};}};
          throw Error('fixture IndexedDB denied');
        }});
        Object.defineProperty(Navigator.prototype,'onLine',{get:()=>window.online});
      },{ts,fault});
      await ctx.route('**/*',r=>{
        const u=new URL(r.request().url());
        if(u.origin===base&&u.pathname==='/client.mjs')return r.fulfill({contentType:'text/javascript',body:source});
        if(u.origin===base&&u.pathname==='/')return r.fulfill({contentType:'text/html',body:`<script type="module">
          import {RankingClient} from "/client.mjs";
          const store={getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k),keys:()=>Object.keys(localStorage)};
          const postGuestStart=async id=>{const v=await window.recordLegacy(id);if(v==='deferred')throw Object.assign(new Error('fixture overload'),{retryAfterMs:600000});return v;};
          window.ranking=new RankingClient({postGuestStart,queueGuestBatch:id=>window.recordBatch(id)},store,true,{now:()=>window.clock,enableBatch:false});
        </script>`});
        if(u.origin===base&&u.pathname==='/favicon.ico')return r.fulfill({status:204});
        unexpected.push(u.href);return r.abort();
      });
      const open=async phase=>{
        const p=await ctx.newPage();p.on('pageerror',e=>errors.push(String(e)));
        await p.goto(base+'/'+phase);await p.waitForFunction(()=>window.ranking);return p;
      };
      const p=await open('?denied');
      const begin=await p.evaluate(id=>{
        const practice=id.slice(0,-1)+'1', named=id.slice(0,-1)+'2';
        ranking.beginGuestRun({runId:practice,mode:'practice',rankingOptIn:false});
        ranking.beginGuestRun({runId:named,mode:'competition',rankingOptIn:true});
        ranking.beginGuestRun({runId:id,mode:'competition',rankingOptIn:false});
        return Object.keys(localStorage);
      },id);
      assert.ok(!begin.some(x=>x.startsWith('inubo:v2:guestStart:')));
      if(fault==='stalled')await p.waitForFunction(()=>window.waitingForIdb);
      if(fault==='conflict'){
        await p.evaluate(async ({key,ts})=>{
          window.allowSave=true;window.online=true;
          localStorage.setItem(key,JSON.stringify({request:'batch',time:ts+1}));
          await ranking.flush();
        },{key,ts});
        const kept=await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
        assert.deepEqual(kept,{request:'batch',time:ts+1});
        assert.deepEqual(batches,[],'a visible batch/legacy collision must not switch routes');
        assert.deepEqual(starts,[]);
        // A denied backup may hide a mode-wide deadline. Keep a new start
        // durable while denied, then isolate the conflicting old record once readable.
        const next = id.slice(0, -1) + '3';
        await p.evaluate(async ({next, ts})=>{
          window.clock=ts+1000;
          ranking.beginGuestRun({runId:next,mode:'competition',rankingOptIn:false});
          await ranking.flush();
        },{next,ts});
        assert.deepEqual(starts,[],'no legacy request while the backup deadline may be hidden');
        assert.ok(await p.evaluate(id=>localStorage.getItem('inubo:v2:guestStart:'+id),next),'a valid unrelated start stays queued');
        await p.evaluate(async()=>{window.allowReadBackup=true;await ranking.flush();});
        assert.deepEqual(starts,[next]);
        assert.deepEqual(batches,[]);
        assert.deepEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),kept);
      }else{
        await p.evaluate(()=>{window.allowSave=true;ranking.flushGuestOnClose();});
        await p.close();
        assert.deepEqual(starts,[]);
        const tabs=await Promise.all([open(''),open('')]);
        const saved=await tabs[0].evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
        assert.deepEqual(saved,{request:'legacy',time:ts});
        await Promise.all(tabs.map(q=>q.evaluate(()=>ranking.flush())));
        if(fault==='stalled'){
          assert.deepEqual(starts,[id]);
          await Promise.all(tabs.map(q=>q.evaluate(async n=>{window.clock=n;await ranking.flush();},ts+604999)));
          assert.deepEqual(starts,[id]);
          await Promise.all(tabs.map(q=>q.evaluate(async n=>{window.clock=n;await ranking.flush();},ts+605000)));
        }
        assert.deepEqual(starts,fault==='stalled'?[id,id]:[id]);
        const keys=await tabs[0].evaluate(()=>Object.keys(localStorage));
        assert.ok(!keys.some(k=>k.startsWith('inubo:v2:guestStart:')));
      }
      assert.deepEqual(errors,[]);
      assert.deepEqual(unexpected,[]);
      console.log(engine,fault,'passed');
    }finally{await ctx.close();}
  }
}finally{await browser.close();}
