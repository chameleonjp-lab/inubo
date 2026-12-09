type Receipt = {id:string; at:number; day:string; seq:number};
type Packet = {owner:string; day:string; producer:string; from:number; total:number; ids:string[]};
type Wire = {p_producer_id:string; p_play_day:string; p_from:number; p_total:number; p_receipts:string[]};
type Queue = {
  append(id:string, at:number):Promise<Receipt>;
  claim(now:number, owner:string, closing?:boolean):Promise<Packet|null>;
  settle(packet:Packet, answer:unknown, now:number, random?:()=>number):Promise<boolean>;
};
export function jstDay(ms:number):string;
export function createGuestQueue(input:{indexedDB:IDBFactory; keyRange:typeof IDBKeyRange; uuid:()=>string; name?:string}):Queue;
export function toWire(packet:Packet):Wire;
export function createGuestPump(input:{
  queue:Queue; send:(wire:Wire)=>Promise<unknown>; uuid:()=>string;
  now?:()=>number; online?:()=>boolean; report?:(reason:string)=>void;
}):{append:Queue['append'];flush(closing?:boolean):Promise<boolean>};
