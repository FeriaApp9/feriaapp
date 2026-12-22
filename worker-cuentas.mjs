// Cloudflare Worker independiente. Sin tareas programadas ni bajas en lote.
// El panel nunca recibe credenciales de Google ni datos privados del catálogo.
const project = "feriapp-35fc3";
const root = "projects/" + project + "/databases/(default)/documents";
const db = "https://firestore.googleapis.com/v1/" + root;
const users = "https://identitytoolkit.googleapis.com/v1/projects/" + project + "/accounts:";
const origin = "https://feriaapp9.github.io";
const validId = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const encoder = new TextEncoder();
const b64 = bits => btoa(String.fromCharCode(...new Uint8Array(bits))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const encode = data => b64(encoder.encode(JSON.stringify(data)));
function bytes(v) {
  const normalized = v.replaceAll("-","+").replaceAll("_","/");
  return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length/4)*4,"=")), c=>c.charCodeAt(0));
}
const epoch = () => Math.floor(Date.now()/1000);
class Rejection extends Error {}
function requireTrue(value,reason) {
  if (!value) throw new Rejection(reason);
}
// "manual" impide enviar credenciales a otro destino. Solo aceptar respuestas 2xx.
// Los Workers anteriores a 2026-12-22 pueden rechazar "error" antes de enviar la solicitud.
class UpstreamError extends Error {
  constructor(status) {
    super("No se pudo consultar el servicio de Google.");
    this.status = status;
  }
}
async function json(url,token,body,optional=false) {
  const res = await fetch(url,{
    redirect:"manual", headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    ...(body ? {method:"POST", body:JSON.stringify(body)} : {})
  });
  if (!res.ok) {
    if (optional && res.status===404 && (await res.json()).error?.status==="NOT_FOUND") return null;
    throw new UpstreamError(res.status);
  }
  return res.json();
}
async function adminSession(request) {
  const token = request.headers.get("Authorization")?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/)?.[1];
  const invalid = "La sesión de FeriaApp no es válida o venció. Volvé a ingresar.";
  const forbidden = "Esta cuenta no tiene habilitado el permiso de administrador.";
  let c;
  try {
    // La identidad se valida en Firestore. Los datos locales solo identifican la ruta.
    c = JSON.parse(new TextDecoder().decode(bytes(token.split(".")[1])));
  } catch { throw new Rejection(invalid); }
  requireTrue(validId(c?.sub) && c.iss==="https://securetoken.google.com/"+project &&
    c.aud===project && Number.isInteger(c.auth_time) && c.exp>epoch(),invalid);
  let doc;
  try {
    doc = await json(db+"/admins/"+c.sub,token);
  } catch (error) {
    if (error.status===401) throw new Rejection(invalid);
    if (error.status===403 || error.status===404) throw new Rejection(forbidden);
    throw error;
  }
  requireTrue(doc.fields?.enabled?.booleanValue===true,forbidden);
  return {uid:c.sub,since:c.auth_time};
}

async function accessToken(key) {
  if (key.project_id!==project || key.type!=="service_account") throw Error("Configuración");
  const now = epoch(), url = "https://oauth2.googleapis.com/token";
  const header = encode({alg:"RS256",typ:"JWT"});
  const claims = encode({iss:key.client_email,aud:url,iat:now,exp:now+600,
    scope:"https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit"});
  const input = header+"."+claims;
  const pk = bytes(key.private_key.replace(/-----[^-]+-----|\s/g,""));
  const signer = await crypto.subtle.importKey("pkcs8",pk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  const assertion = input+"."+b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",signer,encoder.encode(input)));
  const res = await fetch(url,{method:"POST",redirect:"manual",body:new URLSearchParams({
    grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion
  })});
  if (!res.ok) throw new UpstreamError(res.status);
  const value = (await res.json()).access_token;
  if (!value) throw Error("Credencial inválida");
  return value;
}

export function sixMonths(ms) {
  const offset=3*3600000, date=new Date(ms-offset), d=date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth()+7,0);
  date.setUTCDate(Math.min(d,date.getUTCDate()));
  return date.getTime()+offset;
}
function fields(doc) { return doc?.fields || {}; }
const count = v => v?.arrayValue?.values?.length || 0;
const changed = "Los datos cambiaron. Actualizá la lista y revisá la cuenta otra vez.";
const linked = "El correo se usa en un puesto de otro comercio. Se conserva el acceso de vendedor. Solo podés quitar el comercio si está vacío y sin actividad.";
const adminsOnly = "No se puede eliminar una cuenta de administración.";
const groups = ["products","sales","expenses","stalls","staffOrders","migration"];
const path = (id,name) => root+"/"+name+"/"+id;
const remove = name => ({delete:name});
const lockFields = (id,values) => ({name:path(id,"deletionLocks"),fields:values});

function backend(token,photos) {
  const get = (id,name) => json(db+"/"+name+"/"+id,token,null,true);
  const commit = writes => json(db+":commit",token,{writes});
  async function authRecord(uid) {
    const data = await json(users+"lookup",token,{localId:[uid]});
    const user = data.users?.[0];
    if (user && user.localId!==uid) throw Error("UID inesperado");
    return user;
  }
  // Solo devuelve los campos necesarios; nunca envía documentos al navegador.
  async function activityRows(uid,group,mask) {
    const base = path(uid,"businesses")+"/"+group;
    let rows=[], pageToken="";
    for (let page=0;page<8;page++) {
      const params=new URLSearchParams({pageSize:"500"});
      for (const field of mask) params.append("mask.fieldPaths",field);
      if (pageToken) params.set("pageToken",pageToken);
      const data=await json("https://firestore.googleapis.com/v1/"+base+"?"+params,token);
      const docs=data.documents || [];
      if (!Array.isArray(docs) || docs.some(d=>!d.name?.startsWith(base+"/") || d.name.slice(base.length+1).includes("/")))
        throw Error("Ruta no válida");
      rows.push(...docs);
      if (!data.nextPageToken) return rows;
      pageToken=data.nextPageToken;
    }
    // No presentar un conteo parcial como si fuera el total.
    return null;
  }
  async function subcollections(uid) {
    const listing = await json(db+"/businesses/"+uid+":listCollectionIds",token,{pageSize:100});
    const ids = listing.collectionIds || [];
    requireTrue(!listing.nextPageToken && ids.every(g=>groups.includes(g)),
      "Hay datos de otro formato. Hace falta revisarlos antes de continuar.");
    return ids;
  }
  async function isSeller(id,email) {
    // Proyectar solo el correo evita devolver menús, importes o ventas.
    const data = await json(db+":runQuery",token,{structuredQuery:{
      from:[{collectionId:"stalls",allDescendants:true}],select:{fields:[{fieldPath:"email"}]}
    }});
    if (!Array.isArray(data) || !data.length || data.some(r=>r.error)) throw Error("Puestos");
    return data.some(({document:d})=>d && !d.name.startsWith(path(id,"businesses")+"/stalls/") &&
      fields(d).email?.stringValue?.trim().toLowerCase()===email.toLowerCase());
  }
  async function pictureList(uid,limit) {
    const prefix = uid+"/";
    const data = await photos.list({prefix,limit});
    if (data.objects.some(o=>!o.key.startsWith(prefix)) || (!data.objects.length && data.truncated))
      throw Error("Prefijo no válido");
    return data.objects.map(o=>o.key);
  }
  async function purge(uid,collections) {
    // Se vuelve a pedir la primera página tras cada lote. Si se interrumpe,
    // la baja ya confirmada se puede retomar desde el panel.
    let batches = 0;
    for (const group of collections) {
      const base = path(uid,"businesses")+"/"+group;
      for (;;) {
        const page = await json("https://firestore.googleapis.com/v1/"+base+"?pageSize=300&mask.fieldPaths=position",token);
        const docs = page.documents || [];
        if (!docs.length && !page.nextPageToken) break;
        if (!docs.length || docs.some(d=>!d.name.startsWith(base+"/") || d.name.slice(base.length+1).includes("/")))
          throw Error("Ruta no válida");
        await commit(docs.map(d=>remove(d.name)));
        if (++batches>=8) return false;
        if (!page.nextPageToken) break;
      }
    }
    for (;;) {
      const keys = await pictureList(uid,500);
      if (!keys.length) break;
      await photos.delete(keys);
      if (++batches>=10) return false;
    }
    return true;
  }
  return {get,authRecord,activityRows,subcollections,isSeller,pictureList,purge,commit,
    deleteAuth: uid=>json(users+"delete",token,{localId:uid})};
}

// Estadísticas de solo lectura. Nunca devolver nombres de artículos, comprobantes,
// importes, nombres de ferias, correos de vendedores ni otra información comercial.
const mapFields = v => v?.mapValue?.fields || {};
const values = v => v?.arrayValue?.values || [];
const stringOf = v => v?.stringValue || "";
const integerOf = v => Number(v?.integerValue || 0);
const millis = v => {
  const n=Number(v);
  return Number.isSafeInteger(n) && n>0 && n<=8640000000000000 ? n : null;
};
function productCounts(products) {
  if (products===null) return {products:null,photos:null};
  const current=products.filter(p=>p.trashed?.booleanValue!==true);
  return {products:current.length,photos:current.filter(p=>stringOf(mapFields(p.photo).id)).length};
}
function summarizeMovements(sales,expenses) {
  const fairs=new Set(), tickets=new Set();
  const fair = item => {
    const label=stringOf(item.event).trim();
    if (label && label.toLowerCase()!=="general") fairs.add(label);
  };
  if (sales) sales.forEach((item,i)=>{
    tickets.add(stringOf(item.ticket) ? "ticket:"+stringOf(item.ticket) : "row:"+i);
    // Un puesto de venta no es necesariamente una feria.
    if (!stringOf(item.stallId)) fair(item);
  });
  if (expenses) expenses.forEach(fair);
  return {sales:sales===null?null:tickets.size,fairs:sales===null||expenses===null?null:fairs.size};
}
const journalItems=(rows,limit)=>{
  if (rows===null) return null;
  const committed=rows.filter(d=>integerOf(fields(d).position)<limit);
  const positions=new Set(committed.map(d=>integerOf(fields(d).position)));
  if (committed.length!==limit || positions.size!==limit ||
      committed.some(d=>!fields(d).position || integerOf(fields(d).position)<0 || !fields(d).item?.mapValue)) return null;
  return committed.map(d=>mapFields(fields(d).item));
};

export async function accountActivity(input,store,actor) {
  const id=input.uid;
  requireTrue(validId(id),"Seleccioná un comercio válido.");
  const operator=await store.authRecord(actor.uid);
  requireTrue(operator && !operator.disabled && Number(operator.validSince || 0)<=actor.since,
    "Tu sesión ya no es válida. Volvé a ingresar.");
  const [sub,lock,business,shop,user]=await Promise.all([
    store.get(id,"subscriptions"),store.get(id,"deletionLocks"),store.get(id,"businesses"),
    store.get(id,"shops"),store.authRecord(id)
  ]);
  requireTrue(sub && !lock,"La cuenta cambió o está en proceso de baja. Actualizá la lista.");
  const rootData=fields(business), state=mapFields(rootData.state);
  let products=values(state.products).map(mapFields), sales=values(state.sales).map(mapFields), expenses=values(state.expenses).map(mapFields);
  const split=integerOf(rootData.schemaVersion)===2;
  // Las colecciones de una migración incompleta no deben contar dos veces.
  const stalls=await store.activityRows(id,"stalls",["enabled","email"]);
  if (split) {
    const [ps,ss,es]=await Promise.all([
      store.activityRows(id,"products",["item.trashed","item.photo.id"]),
      integerOf(rootData.saleCount)>0 ? store.activityRows(id,"sales",["item.ticket","item.event","item.stallId","position"]) : [],
      integerOf(rootData.expenseCount)>0 ? store.activityRows(id,"expenses",["item.event","position"]) : []
    ]);
    const ids=new Set(products.map(p=>stringOf(p.id)));
    const indexed=ps?.filter(d=>ids.has(d.name.split("/").at(-1)));
    products=indexed && indexed.length===ids.size ? indexed.map(d=>mapFields(fields(d).item)) : null;
    sales=journalItems(ss,integerOf(rootData.saleCount));
    expenses=journalItems(es,integerOf(rootData.expenseCount));
  } else if (rootData.schemaVersion && integerOf(rootData.schemaVersion)!==1) {
    products=sales=expenses=null;
  }
  const fresh=await store.get(id,"businesses");
  requireTrue(fresh?.updateTime===business?.updateTime,"El comercio se actualizó durante la consulta. Tocá Actualizar actividad.");
  return {
    ...productCounts(products),...summarizeMovements(sales,expenses),
    stalls:stalls?.length??null,
    employees:stalls===null?null:new Set(stalls.map(d=>stringOf(fields(d).email).trim().toLowerCase()).filter(Boolean)).size,
    published:fields(shop).published?.booleanValue===true,
    lastLoginAt:millis(user?.lastLoginAt),checkedAt:Date.now()
  };
}

function hasActivity(sub,business,shop,collections,photos) {
  const state = business.state?.mapValue?.fields;
  return !!(sub.paidUntil || sub.lastPaymentAt || Number(sub.bonusDays?.integerValue)>0 || collections.length || photos.length ||
    Number(business.revision?.integerValue)>1 ||
    Number(business.saleCount?.integerValue)>0 || Number(business.expenseCount?.integerValue)>0 ||
    (state && (count(state.products) || count(state.sales) || count(state.expenses) ||
      !["","General"].includes(state.event?.stringValue))) ||
    shop.published?.booleanValue || count(shop.products) || count(shop.selected) ||
    shop.description?.stringValue || shop.delivery?.stringValue);
}
function elapsed(sub) {
  if (sub.plan?.stringValue === "gratis") return false;
  const ms = sub.paidUntil ? Date.parse(sub.paidUntil.timestampValue)
    : Date.parse(sub.createdAt?.timestampValue)+30*86400000;
  return sixMonths(ms)<=Date.now();
}

async function inspect(store,id) {
  const [admin,sub,lock,user] = await Promise.all([
    store.get(id,"admins"),store.get(id,"subscriptions"),store.get(id,"deletionLocks"),store.authRecord(id)
  ]);
  requireTrue(!admin,adminsOnly);
  requireTrue(sub && !fields(lock).done,changed);
  const data = fields(sub), closing = fields(lock);
  const email = user?.email || closing.email?.stringValue;
  requireTrue(email && (!user || user.email===email) && (!data.email ||
    data.email.stringValue?.toLowerCase()===email.toLowerCase()) &&
    (!lock || (closing.email?.stringValue===email && data.blocked?.booleanValue===true)),
    "No se pudo verificar el correo del titular. Revisá la cuenta de acceso.");
  const [business,shop,collections,photos,linkedStaff] = await Promise.all([
    store.get(id,"businesses"),store.get(id,"shops"),store.subcollections(id),
    store.pictureList(id,1),store.isSeller(id,email)
  ]);
  const active = hasActivity(data,fields(business),fields(shop),collections,photos);
  // El alcance de una baja interrumpida no se amplía aunque cambie la asignación.
  const businessLock = closing.phase?.stringValue==="business";
  const businessOnly = businessLock || linkedStaff;
  if (businessOnly && (active || !user || (lock && !businessLock)))
    return {allowed:false,reason:linked};
  const mode = businessOnly ? "business" : "account";
  const old = elapsed(data);
  if (active && !old) {
    return {allowed:false,reason:"Hay actividad o datos guardados. Se puede archivar o bloquear. La baja definitiva requiere seis meses desde el vencimiento."};
  }
  const reason = businessOnly ?
    "Este correo se usa como vendedor en otro puesto. El comercio propio está vacío y sin actividad." :
    lock ? "Esta baja ya se inició y quedan pasos pendientes." :
    old ? "Ya pasaron seis meses desde el vencimiento." :
    "No se encontraron pagos, productos, ventas, gastos, puestos, fotos ni una tienda en uso.";
  return {allowed:true,email,reason,mode,sub,lock,collections,
    version:[sub.updateTime,business?.updateTime,shop?.updateTime,lock?.updateTime,user?.createdAt,old,active]};
}

// El comprobante vincula la revisión al operador, la cuenta y la versión observada.
// Vence en cinco minutos y cambia al iniciar la baja o modificarse los datos.
async function sign(secret,admin,id,review,time) {
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const message = encoder.encode(JSON.stringify(["baja-v2",admin,id,review.mode,review.email,review.version,time]));
  return time+"."+b64(await crypto.subtle.sign("HMAC",key,message));
}
export async function handle(input,store,actor,secret) {
  const {uid:id,action} = input;
  requireTrue(validId(id) && ["review","delete","deleteBusiness"].includes(action),"Seleccioná una sola cuenta.");
  requireTrue(id!==actor.uid,adminsOnly);
  const operator = await store.authRecord(actor.uid);
  requireTrue(operator && !operator.disabled && Number(operator.validSince || 0)<=actor.since,
    "Tu sesión ya no es válida. Volvé a ingresar.");
  const review = await inspect(store,id);
  if (action==="review") {
    if (!review.allowed) return review;
    // Las pantallas antiguas solo saben confirmar una baja completa.
    if (review.mode==="business" && input.supportsBusinessOnly!==true)
      return {allowed:false,reason:"Este correo está vinculado a un puesto. Actualizá el administrador para eliminar solo el comercio vacío."};
    return {allowed:true,mode:review.mode,email:review.email,reason:review.reason,
      proof:await sign(secret,actor.uid,id,review,epoch())};
  }
  requireTrue(review.allowed && review.email===input.email,changed);
  const businessOnly = review.mode==="business";
  requireTrue(action===(businessOnly ? "deleteBusiness" : "delete"),changed);
  const time = Number(String(input.proof).split(".")[0]);
  requireTrue(Number.isInteger(time) && time<=epoch() && epoch()-time<=300 &&
    input.proof===await sign(secret,actor.uid,id,review,time),changed);

  const subPath = path(id,"subscriptions"), lockPath = path(id,"deletionLocks");
  const locked = (fields,version) => ({update:{name:subPath,fields},
    updateMask:{fieldPaths:["blocked"]},currentDocument:{updateTime:version}});
  if (!review.lock) {
    await store.commit([
      {update:lockFields(id,{email:{stringValue:review.email},phase:{stringValue:businessOnly ? "business" : "running"}}),
        currentDocument:{exists:false}},
      locked({blocked:{booleanValue:true}},review.sub.updateTime)
    ]);
  }

  // El bloqueo corta escrituras y pagos. Verificar de nuevo antes del primer borrado.
  const latest = await inspect(store,id);
  if (!latest.allowed || !latest.lock || latest.mode!==review.mode || latest.email!==review.email ||
      latest.version[4]!==review.version[4] || (!review.lock &&
        (latest.version[1]!==review.version[1] || latest.version[2]!==review.version[2]))) {
    if (!review.lock) {
      const [sub,lock] = await Promise.all([store.get(id,"subscriptions"),store.get(id,"deletionLocks")]);
      if (sub && lock && fields(lock).email?.stringValue===review.email) {
        const prior = fields(review.sub).blocked;
        await store.commit([locked(prior ? {blocked:prior}:{},sub.updateTime),
          {delete:lockPath,currentDocument:{updateTime:lock.updateTime}}]);
      }
    }
    throw new Rejection(changed);
  }
  if (businessOnly) {
    // Exclusivo para altas accidentales. Sin purga de fotos o subcolecciones,
    // sin operaciones de escritura en Authentication ni en los puestos ajenos.
    requireTrue(latest.collections.length===0 && fields(latest.lock).phase?.stringValue==="business",changed);
    const [admin,user] = await Promise.all([store.get(id,"admins"),store.authRecord(id)]);
    requireTrue(!admin,adminsOnly);
    requireTrue(user && user.email===latest.email && user.createdAt===latest.version[4],changed);
    const guardedDelete = (name,version) => ({delete:path(id,name),
      currentDocument:version ? {updateTime:version} : {exists:false}});
    // Retirar la marca temporal junto al comercio permite que el vendedor
    // decida abrir su propio comercio en el futuro mediante el alta explícita.
    await store.commit([
      guardedDelete("businesses",latest.version[1]),
      guardedDelete("shops",latest.version[2]),
      remove(path(id,"adminArchives")),
      guardedDelete("subscriptions",latest.sub.updateTime),
      guardedDelete("deletionLocks",latest.lock.updateTime)
    ]);
    return {done:true,mode:"business"};
  }
  if (!await store.purge(id,latest.collections)) return {done:false};
  requireTrue(!await store.get(id,"admins"),adminsOnly);
  requireTrue(!await store.isSeller(id,latest.email),linked);
  const user = await store.authRecord(id);
  if (user) {
    requireTrue(user.email===latest.email && user.createdAt===latest.version[4],changed);
    await store.deleteAuth(id);
  }
  // La marca final sin correo impide al token de una sesión anterior recrear
  // el comercio. Un nuevo registro de ese correo tendrá un UID distinto.
  await store.commit([
    ...["shops","businesses","deletionRequests","adminArchives"].map(name=>remove(path(id,name))),
    {delete:subPath,currentDocument:{updateTime:latest.sub.updateTime}},
    {update:lockFields(id,{done:{booleanValue:true}}),currentDocument:{updateTime:latest.lock.updateTime}}
  ]);
  return {done:true};
}

const headers = {
  "Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":"Authorization, Content-Type","Cache-Control":"no-store",
  "X-Content-Type-Options":"nosniff"
};
const reply = (value,status=200) => Response.json(value,{status,headers});
export default {
  async fetch(request,env) {
    if (request.headers.get("Origin")!==origin) return reply({error:"Origen no autorizado."},403);
    if (request.method==="OPTIONS") return new Response(null,{status:204,headers});
    const path = new URL(request.url).pathname;
    if (!env.FOTOS || !env.FIREBASE_SERVICE_ACCOUNT) return reply({error:"Falta configurar el servicio de bajas."},503);
    if (request.method==="GET" && path==="/estado") return reply({servicio:"feriaapp-cuentas",version:"1.3.0"});
    if (request.method!=="POST" || !["/baja","/actividad"].includes(path) ||
      !request.headers.get("Content-Type")?.startsWith("application/json")) return reply({},400);
    let failure = "No se pudo consultar el permiso en Firebase. Probá de nuevo en unos minutos.";
    try {
      const actor = await adminSession(request);
      const input = await request.json();
      failure = "Google no pudo validar la cuenta técnica de bajas. Revisá la configuración del servicio.";
      const key = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
      const access = await accessToken(key);
      failure = "No se completó la operación. Verificá la conexión y el estado de la cuenta.";
      const store = backend(access,env.FOTOS);
      return reply(path==="/actividad"
        ? await accountActivity(input,store,actor)
        : await handle(input,store,actor,key.private_key));
    } catch (error) {
      if (error instanceof Rejection) return reply({error:error.message},403);
      return reply({error:failure},503);
    }
  }
};
