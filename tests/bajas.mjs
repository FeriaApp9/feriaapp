// Node 22+. No sale a Internet. Firestore corre en el emulador y Auth y R2 son dobles locales.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {generateKeyPairSync} from "node:crypto";
import worker,{sixMonths} from "../worker-cuentas.mjs";
const require=createRequire(import.meta.url);
const {initializeTestEnvironment}=require("@firebase/rules-unit-testing");
const {setDoc,doc,getDoc,deleteDoc,updateDoc}=require("firebase/firestore");

for (const [from,to] of [
  ["2026-08-31T15:00Z","2027-02-28T15:00Z"],
  ["2023-08-31T15:00Z","2024-02-29T15:00Z"],
  ["2026-03-01T01:30Z","2026-08-29T01:30Z"],
  ["2026-03-01T03:00Z","2026-09-01T03:00Z"]
]) assert.equal(sixMonths(Date.parse(from)), Date.parse(to));

const env=await initializeTestEnvironment({projectId:"demo-feria",firestore:{host:"127.0.0.1",port:8790,rules:readFileSync("../firestore.rules","utf8")}});
const project="feriapp-35fc3", origin="https://feriaapp9.github.io", uid="target"+Date.now(), admin="manager"+Date.now();
const email=uid+"@example.org", endpoint="https://test.invalid/baja";
const old=new Date(Date.now()-300*86400000), users=new Map([[uid,{email,localId:uid,createdAt:"123"}],[admin,{localId:admin}]]);
const keys=new Set([uid+"2/a.webp","other/b.webp"]);
let failPhotos=false, race=false,inject=null, failCommit=false,authDeletes=0,photoDeletes=0;
const config={
  FIREBASE_SERVICE_ACCOUNT:JSON.stringify({type:"service_account",project_id:project,client_email:"example@example.org",
    private_key:generateKeyPairSync("rsa",{modulusLength:2048}).privateKey.export({type:"pkcs8",format:"pem"})}),
  FOTOS:{
    async list({prefix}){return {objects:[...keys].filter(k=>k.startsWith(prefix)).map(key=>({key}))}},
    async delete(ids){photoDeletes++;if(failPhotos)throw Error("offline");ids.forEach(id=>keys.delete(id))}
  }
};
const rawFetch=globalThis.fetch;
let writes=0, adminStatus=200, oauthStatus=200, oauthCalls=0;
globalThis.fetch=async function(url,options){
  // Runtime de Workers sin fetch_redirect_error. No se sigue ningún salto con credenciales.
  if (options.redirect==="error") throw new TypeError("Unsupported redirect mode");
  assert.equal(options.redirect,"manual");
  const uri=new URL(url);
  if(uri.hostname==="oauth2.googleapis.com"){
    oauthCalls++;
    return Response.json({access_token:"emulator"},{status:oauthStatus});
  }
  if(uri.hostname==="identitytoolkit.googleapis.com"){
    const {localId}=JSON.parse(options.body);
    if(uri.pathname.endsWith(":lookup")) return Response.json({users:localId.map(u=>users.get(u)).filter(Boolean)});
    assert.equal(localId,uid);
    authDeletes++;
    users.delete(localId);
    return Response.json({});
  }
  assert.equal(uri.hostname,"firestore.googleapis.com");
  if(options.headers.Authorization!=="Bearer emulator"){
    if(adminStatus!==200)return Response.json({fields:{enabled:{booleanValue:true}}},{status:adminStatus});
    if(!uri.pathname.endsWith("/admins/"+admin)) return Response.json({},{status:403});
  }
  const body=options.body?.replaceAll(project,"demo-feria");
  if(uri.pathname.endsWith(":commit")){
    writes++;
    if(failCommit && JSON.parse(body).writes.some(w=>w.delete?.includes("/subscriptions/"))){
      failCommit=false;
      throw Error("offline");
    }
    if(race){race=false; await inject()}
  }
  const res=await rawFetch("http://127.0.0.1:8790"+uri.pathname.replace(project,"demo-feria")+uri.search,
    {...options,body,headers:{Authorization:"Bearer owner","Content-Type":"application/json"}});
  const text=(await res.text()).replaceAll("demo-feria",project);
  if(!res.ok && res.status!==404) console.log(res.status,uri.pathname,text.slice(0,200));
  return new Response(text,{status:res.status,headers:{"Content-Type":"application/json"}});
};
const token=actor=>"abc."+Buffer.from(JSON.stringify({iss:"https://securetoken.google.com/"+project,
  sub:actor,aud:project,auth_time:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+900})).toString("base64url")+".xyz";
async function run(data={},actor=admin,status=200){
  const request=new Request(endpoint,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Authorization:"Bearer "+token(actor)},
    body:JSON.stringify({action:"review",uid,...data})});
  const response=await worker.fetch(request,config);
  const result=await response.json();
  assert.equal(response.status,status,JSON.stringify(result));
  return result;
}
const erase=proof=>({action:"delete",proof,email});
try {
  await env.withSecurityRulesDisabled(async ctx=>{
    const store=ctx.firestore(),ref=(...p)=>doc(store,...p);
    const sub=ref("subscriptions",uid),business=ref("businesses",uid),lock=ref("deletionLocks",uid);
    const staff=ref("businesses",uid+"2","stalls","test"),target=ref("admins",uid);
    const product=ref("businesses",uid,"products","p1");
    await setDoc(sub,{email,createdAt:new Date()});
    await setDoc(ref("admins",admin),{enabled:true});
    assert.match((await run({},uid,403)).error,/permiso de administrador/);
    for(const status of [401,403,404,302,500]){
      adminStatus=status;
      const result=await run({},admin,[302,500].includes(status)?503:403);
      assert.match(result.error,status===401?/sesión/:status===403||status===404?/permiso de administrador/:/consultar el permiso/);
    }
    adminStatus=200;
    assert.equal(oauthCalls,0);
    await updateDoc(ref("admins",admin),{enabled:false});
    await run({},admin,403);
    assert.equal(oauthCalls,0);
    await updateDoc(ref("admins",admin),{enabled:true});
    oauthStatus=307;
    assert.match((await run({},admin,503)).error,/cuenta técnica/);
    oauthStatus=200;
    assert.equal(writes,0);
    console.log("PASS compatibilidad Workers, rechazo de redirecciones, sesión, permisos y errores técnicos separados");
    await run({uid:admin},admin,403);
    await run({uid:"../all"},admin,403);
    await setDoc(target,{enabled:true});
    await run({},admin,403);
    await deleteDoc(target);
    const blank=await run();
    assert(blank.allowed);
    await run(erase("no"),admin,403);
    await run({...erase(blank.proof),email:"wrong"},admin,403);
    await setDoc(staff,{email,enabled:false});
    assert.match((await run()).reason,/puesto/);
    await run(erase(blank.proof),admin,403);
    await deleteDoc(staff);
    await setDoc(product,{item:{name:"ejemplo"}});
    assert.equal((await run()).allowed,false);
    await deleteDoc(product);
    keys.add(uid+"/p1.webp");
    assert.equal((await run()).allowed,false);
    keys.delete(uid+"/p1.webp");
    await updateDoc(sub,{lastSeenAt:new Date()});
    await run(erase(blank.proof),admin,403);
    assert.equal(writes,0);
    console.log("PASS admin, UID, correo, foto, vendedor, producto huérfano, revisión sin escrituras y prueba vencida por cambios");
    const beforeRace=await run();
    race=true;
    inject=()=>setDoc(business,{revision:2,state:{products:[{id:"new"}]}});
    await run(erase(beforeRace.proof),admin,403);
    assert.equal((await getDoc(lock)).exists(),false);
    assert.equal((await getDoc(sub)).data().blocked,undefined);
    await updateDoc(sub,{blocked:true});
    assert.equal((await run()).allowed,false);
    await updateDoc(sub,{plan:"gratis",paidUntil:old,lastPaymentAt:old});
    assert.equal((await run()).allowed,false);
    await updateDoc(sub,{plan:"basico"});
    await setDoc(product,{item:{name:"ejemplo"}});
    await setDoc(ref("shops",uid),{published:true});
    await setDoc(ref("adminArchives",uid),{by:admin});
    await setDoc(ref("deletionRequests",uid),{status:"pending"});
    await setDoc(ref("businesses",uid,"sales","s1"),{position:1});
    keys.add(uid+"/p1.webp");
    const qualified=await run();
    assert(qualified.allowed);
    assert.match(qualified.reason,/seis meses/);
    failPhotos=true;
    await run(erase(qualified.proof),admin,503);
    assert((await getDoc(lock)).exists());
    assert(users.has(uid));
    await run(erase(qualified.proof),admin,403);
    failPhotos=false;
    const retry=await run();
    assert.match(retry.reason,/pendientes/);
    assert.deepEqual(await run(erase(retry.proof)),{done:true});
    assert.deepEqual((await getDoc(lock)).data(),{done:true});
    for (const name of ["shops","adminArchives","deletionRequests","subscriptions","businesses"])
      assert(!(await getDoc(ref(name,uid))).exists());
    assert(!(await getDoc(product)).exists());
    assert(!(await getDoc(ref("businesses",uid,"sales","s1"))).exists());
    assert(users.has(admin) && !users.has(uid));
    assert.deepEqual([...keys],[uid+"2/a.webp","other/b.webp"]);
    await run(erase(retry.proof),admin,403);
    // Alta accidental en la pantalla del titular. El vendedor ya tenía acceso por correo.
    users.set(uid,{email,localId:uid,createdAt:"456"});
    await deleteDoc(lock);
    const other=uid+"2",owner=ref("subscriptions",other),shop=ref("shops",uid);
    const assigned={email,enabled:true,menu:{item:{price:123}},employee:"Vendedor"};
    await setDoc(owner,{createdAt:new Date(),plan:"emprendedor"});
    await setDoc(ref("businesses",other),{schemaVersion:2});
    await setDoc(staff,assigned);
    const seller=env.authenticatedContext(uid,{email,email_verified:true}).firestore();
    const access=async()=>assert.deepEqual((await getDoc(doc(seller,"businesses",other,"stalls","test"))).data(),assigned);
    const archive=ref("adminArchives",uid), mine=ref("deletionRequests",uid);
    await setDoc(sub,{createdAt:new Date(),email,name:"Mi comercio"});
    await setDoc(archive,{by:admin});
    await setDoc(mine,{status:"pending",email});
    const profile=users.get(uid), priorDeletes=[authDeletes,photoDeletes];
    await access();
    const options={supportsBusinessOnly:true};
    const drop=proof=>({...erase(proof),action:"deleteBusiness"});
    assert.equal((await run()).allowed,false);
    const choice=await run(options);
    assert.equal(choice.mode,"business");
    await run(erase(choice.proof),admin,403);
    await run({...drop(choice.proof),email:"wrong"},admin,403);
    await deleteDoc(staff);
    await run(drop(choice.proof),admin,403);
    await run(erase(choice.proof),admin,403);
    await setDoc(staff,assigned);
    await setDoc(product,{item:{name:"producto"}}); // Escritura entre la revisión y el clic.
    await run(drop(choice.proof),admin,403);
    assert.equal((await run(options)).allowed,false);
    await deleteDoc(product);
    keys.add(uid+"/p.webp");
    assert.equal((await run(options)).allowed,false);
    keys.delete(uid+"/p.webp");
    assert(!(await getDoc(lock)).exists());
    const clean=await run(options);
    race=true;
    inject=()=>setDoc(business,{revision:1,state:{event:"General",products:[{id:"added"}]}});
    await run(drop(clean.proof),admin,403);
    assert(!(await getDoc(lock)).exists());
    assert((await getDoc(sub)).exists());
    await deleteDoc(business);
    const proof=(await run(options)).proof;
    failCommit=true;
    await run(drop(proof),admin,503);
    assert.equal((await getDoc(lock)).data().phase,"business");
    await access();
    await deleteDoc(staff);
    const resume=await run(options);
    assert.equal(resume.mode,"business");
    await run(erase(resume.proof),admin,403);
    await setDoc(staff,assigned);
    assert.deepEqual(await run(drop(resume.proof)),{done:true,mode:"business"});
    await run(drop(resume.proof),admin,403);
    for (const ref of [sub,archive,business,shop,lock])assert(!(await getDoc(ref)).exists());
    assert.equal((await getDoc(mine)).data().status,"pending");
    assert.equal(users.get(uid),profile);
    await access();
    // Misma identidad, nueva alta voluntaria y borrador inicial de tienda sin publicar.
    const {serverTimestamp}=require("firebase/firestore");
    await setDoc(doc(seller,"subscriptions",uid),{plan:"gratis",createdAt:serverTimestamp(),email});
    await setDoc(business,{revision:1,state:{name:"Ejemplo",event:"General",products:[],sales:[],expenses:[]}});
    await setDoc(shop,{name:"Ejemplo",phone:"555",published:false,products:[],selected:[]});
    await updateDoc(staff,{enabled:false});
    const paused=await run(options);
    assert.equal(paused.mode,"business");
    assert.deepEqual(await run(drop(paused.proof)),{done:true,mode:"business"});
    for(const ref of [sub,business,shop,lock])assert(!(await getDoc(ref)).exists());
    assert.deepEqual((await getDoc(staff)).data(),{...assigned,enabled:false});
    assert.deepEqual([authDeletes,photoDeletes],priorDeletes);
    assert.equal(users.get(uid),profile);
    console.log("PASS solo comercio vacío, identidad y puesto intactos, reconexión, borrador, puesto pausado, sin borrar fotos ni credenciales");
    console.log("PASS carrera entre revisión y bloqueo, plazo, baja interrumpida, reanudación y aislamiento de otros comercios");
  });
}finally{globalThis.fetch=rawFetch;await env.cleanup()}
