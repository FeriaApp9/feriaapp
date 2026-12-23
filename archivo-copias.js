// La colección migration ya contiene el respaldo inicial v1 y está contemplada
// en la baja del comercio. Los documentos backup-* nunca escriben en v1.
import {Bytes,doc,getDocFromServer,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {checkState} from "./recuperar.js";

const partSize=750000, maxParts=8, maxRaw=64000000;
const calendar=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Argentina/Buenos_Aires",year:"numeric",month:"2-digit",day:"2-digit"});
export const today=()=>calendar.format(Date.now());
const directory=ref=>doc(ref,"migration","backup-index");
const piece=(ref,slot,index)=>doc(ref,"migration","backup-"+slot+"-"+index);
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
const validSlot=s=>/^[0-9]$/.test(s);
function entries(snapshot){
  if(!snapshot.exists()) return [];
  const slots=snapshot.data().slots;
  if(!slots || typeof slots!=="object") throw Error("damaged");
  return Object.entries(slots).map(([slot,row])=>{
    if(!validSlot(slot) || !row?.at?.toMillis || !Number.isInteger(row.parts) || row.parts<1 || row.parts>maxParts ||
       typeof row.token!=="string" || !Number.isSafeInteger(row.size) || row.size<1 || row.size>maxRaw) throw Error("damaged");
    const time=row.at.toMillis();
    return {...row,slot,time,day:calendar.format(time),kind:slot<7?"daily":slot==="7"?"manual":"before"};
  }).sort((a,b)=>b.time-a.time);
}
export const listCopies=async ref=>entries(await getDocFromServer(directory(ref)));

async function pack(owner,revision,state) {
  checkState(state);
  const bytes=new TextEncoder().encode(JSON.stringify({version:1,owner,revision,state}));
  if(bytes.length>maxRaw) throw Error("largeBackup");
  const gzip=typeof CompressionStream==="function" && typeof DecompressionStream==="function";
  const blob=new Blob([bytes]);
  const payload=gzip?new Uint8Array(await new Response(blob.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()):bytes;
  if(payload.length>partSize*maxParts) throw Error("largeBackup");
  const parts=[];
  for(let offset=0;offset<payload.length;offset+=partSize)
    parts.push(Bytes.fromUint8Array(payload.subarray(offset,offset+partSize)));
  return {parts,info:{revision,token:crypto.randomUUID(),gzip,digest:await hash(payload),size:bytes.length,
    parts:parts.length,products:state.products.filter(p=>!p.trashed).length,sales:state.sales.length,expenses:state.expenses.length}};
}
async function unpack(entry,bytes){
  if(!entry.gzip) return bytes;
  if(typeof DecompressionStream!=="function") throw Error("unsupported");
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const raw=new Uint8Array(entry.size);
  let offset=0;
  for(;;) {
    const {done,value}=await reader.read();
    if(done) break;
    if(offset+value.length>raw.length) {await reader.cancel();throw Error("damaged");}
    raw.set(value,offset);
    offset+=value.length;
  }
  if(offset!==entry.size) throw Error("damaged");
  return raw;
}
export async function readCopy(ref,entry) {
  if(!validSlot(entry.slot) || !Number.isInteger(entry.parts) || entry.parts<1 || entry.parts>maxParts ||
     !Number.isInteger(entry.size) || entry.size>maxRaw || entry.size<1) throw Error("damaged");
  const snapshots=await Promise.all(Array.from({length:entry.parts},(_,i)=>getDocFromServer(piece(ref,entry.slot,i))));
  const chunks=snapshots.map(snapshot=>{
    if(snapshot.data()?.token!==entry.token) throw Error("changed");
    return snapshot.data().data.toUint8Array();
  });
  const bytes=new Uint8Array(await new Blob(chunks).arrayBuffer());
  if(await hash(bytes)!==entry.digest) throw Error("damaged");
  try {
    const raw=await unpack(entry,bytes);
    const obj=JSON.parse(new TextDecoder().decode(raw));
    if(raw.length!==entry.size || obj.version!==1 || obj.revision!==entry.revision || obj.owner!==ref.id) throw Error("damaged");
    return checkState(obj.state);
  } catch(e){throw Error(e.message==="unsupported"?"unsupported":"damaged");}
}
function target(history,kind,expected){
  if(kind==="manual") {
    if(expected!==history.find(e=>e.kind==="manual")?.token) throw Error("changed");
    return "7";
  }
  if(kind==="before"){
    const source=history.find(e=>e.token===expected);
    if(!source) throw Error("changed");
    // Si se restaura la copia previa, conservarla hasta terminar la operación.
    return source.slot==="8"?"9":"8";
  }
  if(kind!=="daily") throw Error("scope");
  const days=history.filter(e=>e.kind==="daily");
  if(days.some(e=>e.day===today())) return null;
  return ["0","1","2","3","4","5","6"].find(k=>!days.some(e=>e.slot===k)) ?? days.at(-1).slot;
}
export async function storeCopy(ref,state,revision,kind,expected,active) {
  const index=directory(ref);
  if(kind==="daily" && target(await listCopies(ref),kind)===null) return;
  if(!active()) throw Error("conflict");
  const {parts,info}=await pack(ref.id,revision,state);
  await runTransaction(ref.firestore,async tx=>{
    const [inventory,business]=await Promise.all([tx.get(index),tx.get(ref)]);
    if(!active() || business.data()?.revision!==revision || business.data().schemaVersion!==2)
      throw Error("conflict");
    const history=entries(inventory),slot=target(history,kind,expected);
    if(slot===null) return;
    const slots={...inventory.data()?.slots};
    const old=slots[slot]?.parts||0;
    for(let i=0;i<parts.length;i++) tx.set(piece(ref,slot,i),{token:info.token,data:parts[i]});
    for(let i=parts.length;i<old;i++) tx.delete(piece(ref,slot,i));
    slots[slot]={...info,at:serverTimestamp()};
    tx.set(index,{updated:serverTimestamp(),revision,slots});
  });
}
