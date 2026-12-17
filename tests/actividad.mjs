import assert from "node:assert/strict";
import worker,{accountActivity} from "../worker-cuentas.mjs";
import {generateKeyPairSync} from "node:crypto";
const v=x=>typeof x==="string"?{stringValue:x}:typeof x==="boolean"?{booleanValue:x}:typeof x==="number"?{integerValue:String(x)}:Array.isArray(x)?{arrayValue:{values:x.map(v)}}:{mapValue:{fields:Object.fromEntries(Object.entries(x).map(([k,z])=>[k,v(z)]))}};
const make=(name,x)=>({name,fields:v(x).mapValue.fields,updateTime:"same"});
const admin={uid:"owner",since:100};
let root=make("business",{state:{products:[{name:"private",photo:{id:"secret"}},{name:"b",trashed:true},{name:"c"}],sales:[{ticket:"t1",event:"Feria 1",price:12345},{ticket:"t1",event:"Feria 1"},{event:"Feria 2"},{event:"General"},{event:"Puesto X",stallId:"s1"}],expenses:[{event:"Feria 3",amount:45678}]}});
let locked=false,operator=true, changed=false, consult=0, lists={stalls:[make("s1",{email:"seller@example.test",enabled:true}),make("s2",{email:"SELLER@example.test",enabled:false})]};
const store={
 async authRecord(uid){return uid==="owner"?operator?{validSince:"100"}:null:{lastLoginAt:"1797500000000"};},
 async get(id,name){if(name==="subscriptions")return make("sub",{});if(name==="deletionLocks")return locked?make("lock",{}):null;if(name==="shops")return make("shop",{published:true});if(name==="businesses"){consult++;return changed&&consult%2===0?{...root,updateTime:"different"}:root;}},
 async activityRows(id,group,mask){assert(["stalls","products","sales","expenses"].includes(group));assert(mask.every(f=>!/price|cost|amount|name/.test(f)));return lists[group]??[];}
};
const load=()=>accountActivity({uid:"shop"},store,admin);
let result=await load();
assert.deepEqual({...result,checkedAt:0},{products:2,photos:1,sales:4,fairs:3,stalls:2,employees:1,published:true,lastLoginAt:1797500000000,checkedAt:0});
assert(!JSON.stringify(result).includes("private"));
root=make("business",{schemaVersion:2,state:{products:[{id:"p1"},{id:"p2"}]},saleCount:4,expenseCount:1});
lists={...lists,products:[make("business/products/p1",{item:{photo:{id:"hidden"}}}),make("business/products/p2",{item:{trashed:true}}),make("business/products/orphan",{item:{photo:{id:"x"}}})],sales:[make("sales/1",{position:0,item:{ticket:"t",event:"A"}}),make("sales/2",{position:1,item:{ticket:"t",event:"A"}}),make("sales/3",{position:2,item:{event:"General"}}),make("sales/4",{position:3,item:{event:"Stall",stallId:"x"}}),make("sales/5",{position:4,item:{event:"Uncommitted"}})],expenses:[make("expenses/1",{position:0,item:{event:"B"}})]};
result=await load();
assert.deepEqual({...result,checkedAt:0},{products:1,photos:1,sales:3,fairs:2,stalls:2,employees:1,published:true,lastLoginAt:1797500000000,checkedAt:0});
lists.sales=lists.sales.slice(1);result=await load();assert.equal(result.sales,null);assert.equal(result.fairs,null);
locked=true;await assert.rejects(load,/baja/);locked=false;operator=false;await assert.rejects(load,/sesión/);operator=true;
changed=true;await assert.rejects(load,/actualizó/);changed=false;
await assert.rejects(accountActivity({uid:"../other"},store,admin),/válido/);
console.log("PASS legacy, split, unique tickets, fair labels, privacy, paused stalls, missing rows, access and concurrent modification");

const project="feriapp-35fc3",origin="https://feriaapp9.github.io", now=Math.floor(Date.now()/1000);
const token="abc."+Buffer.from(JSON.stringify({sub:"owner",iss:"https://securetoken.google.com/"+project,aud:project,auth_time:now,exp:now+900})).toString("base64url")+".xyz";
const env={FIREBASE_SERVICE_ACCOUNT:JSON.stringify({type:"service_account",project_id:project,client_email:"test@example.test",private_key:generateKeyPairSync("rsa",{modulusLength:2048}).privateKey.export({type:"pkcs8",format:"pem"})}),FOTOS:{}};
const rawFetch=globalThis.fetch;
let enabled=false,technicalRequests=0,pages=0;
globalThis.fetch=async (url,options)=>{
  const u=new URL(url);
  assert.equal(options.redirect,"manual");
  if(u.pathname.endsWith("/admins/owner"))return Response.json({fields:{enabled:{booleanValue:enabled}}});
  technicalRequests++;
  if(u.hostname==="oauth2.googleapis.com")return Response.json({access_token:"fake"});
  if(u.pathname.endsWith(":lookup"))return Response.json({users:[{localId:JSON.parse(options.body).localId[0],lastLoginAt:"1797500000000"}]});
  assert(!u.pathname.endsWith(":commit"),"read-only endpoint");
  if(u.pathname.endsWith("/deletionLocks/shop"))return Response.json({error:{status:"NOT_FOUND"}},{status:404});
  if(u.pathname.endsWith("/subscriptions/shop"))return Response.json(make("sub",{}));
  if(u.pathname.endsWith("/businesses/shop"))return Response.json(make("business",{state:{products:[],sales:[],expenses:[]}}));
  if(u.pathname.endsWith("/shops/shop"))return Response.json(make("shop",{}));
  if(u.pathname.endsWith("/stalls")){
    assert(u.searchParams.getAll("mask.fieldPaths").includes("email"));
    pages++;
    return Response.json(u.searchParams.has("pageToken")?{documents:[{...make("s2",{email:"b@example.test"}),name:u.pathname.split("/v1/")[1]+"/s2"}]}:{documents:[{...make("s1",{email:"a@example.test"}),name:u.pathname.split("/v1/")[1]+"/s1"}],nextPageToken:"next"});
  }
  throw Error("unexpected request "+u.pathname);
};
try{
  const request=(o=origin)=>new Request("https://example.test/actividad",{method:"POST",headers:{Origin:o,"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({uid:"shop"})});
  assert.equal((await worker.fetch(request(),env)).status,403);
  assert.equal(technicalRequests,0);
  enabled=true;
  assert.equal((await worker.fetch(request("https://other.test"),env)).status,403);
  const response=await worker.fetch(request(),env);
  assert.equal(response.status,200);
  const payload=await response.json();
  assert.equal(payload.employees,2);assert.equal(payload.stalls,2);assert.equal(pages,2);
  assert(!JSON.stringify(payload).includes("@example.test"));
  console.log("PASS protected HTTP endpoint, rejects non-admin and foreign origin, follows pagination, no writes, only counts");
}finally{globalThis.fetch=rawFetch;}
