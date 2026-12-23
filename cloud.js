import {showBackups} from "./copias.js";
import {recoverySteps} from "./recuperar.js";
import {today as todayAR,listCopies,storeCopy,readCopy} from "./archivo-copias.js";
import {printCounts, printReminder, showPrinting, setPrinting, printCents, printValue, costHint} from "./imprimibles.js";
import {direct, nextPhoto, photoFields, localPicker, compressPhoto, sendDirect} from "./foto-directa.js";
import {balanceStatus, freeUnits, reservedUnits} from "./stock-puestos.js";
import {accountContractLink, contractLink, rememberInvitation, showInvitation} from "./referidos.js";
import {calendar, editFair, eventForSale, eventLabel, fairCutoff, fairInfo, fairMoment, portions, setFair, shortDate, showExpenses} from "./ferias.js";
import {historySelection, showHistory} from "./historial.js";
import {stallsScreen} from "./puestos.js";
import {allowsStalls} from "./menu-puesto.js";
import {payments, tracksStock, stockOf, saleLine, saleMoment, validLine, validCosts, salePreferences, salePicker, quickSale, productFilters, bindProductFilters} from "./ventas.js";
import {openBusiness, saveBusiness, commitTicket, applyTicket, publishShop, pendingOrders, settleOrders, correctPayment} from "./datos.js";
import {readDevice, saveDevice, removeDevice, queueTicket, setDeviceAccess} from "./sin-conexion.js";
import {publicShop, updateCatalog, shopDraft} from "./tienda.js";
import {PHOTO_SERVICE,privateImage,clearPrivatePhotos} from "./fotos.js";
import {aviso, confirmar, solicitar} from "./dialogos.js";

import {capacity, findPlan, quotaReached, showQuota, expiry, isFree, trialEnd, quotaPlan} from "./planes.js";
import * as Drive from "./drive-photos.js";
import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {getAuth,onAuthStateChanged,createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,sendPasswordResetEmail,sendEmailVerification} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {getFirestore,doc,getDocFromServer,getDocsFromServer,runTransaction,serverTimestamp,updateDoc,onSnapshot,setDoc,deleteDoc} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
const app=initializeApp({apiKey:"AIzaSyByODhVj4S3qApKK1CwubCBcWHY3zoD4w4",authDomain:"feriapp-35fc3.firebaseapp.com",projectId:"feriapp-35fc3",storageBucket:"feriapp-35fc3.firebasestorage.app",messagingSenderId:"347087703924",appId:"1:347087703924:web:1bc1e5c40433334b77a621"});
const auth=getAuth(app), store=getFirestore(app);let user=null,revision=0,sub=null,busy=false,epoch=0,stopSub=null,expiryTimer=null;

const $=id=>document.getElementById(id), key="feriaapp-v1", initial=()=>({name:"Mi comercio",products:[],sales:[],expenses:[],event:"General"});let db=initial();let tab="Inicio",edit=null,shop=null,shopReady=false;
const money=n=>Number(n).toLocaleString("es-AR",{style:"currency",currency:"ARS"}),esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),num=id=>Math.round(Number($(id).value)*100),uid=()=>crypto.randomUUID(),date=()=>{let d=new Date();return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)},sum=(a,f)=>a.reduce((s,x)=>s+f(x),0),m=n=>money(n/100);
let salePrefs, historyFilter;
const printPrefs = {category:"", search:"", pending:null};
const catalogPrefs = {category: "", search: "", details: false};
let split = false, trusted = false, offline = false, pending = 0, retryTimer;
let stopBusiness = null, remoteRevision = 0;
const businessRef = uid => doc(store, "businesses", uid);
const makeCatalog = (settings, state) => publicShop(settings, state, split);

function messageFor(error) {
  const messages = {
    size: "El documento está cerca del límite de 1 MiB. Este cambio no se guardó. Contactá a soporte.",
    limit: quotaReached(quotaPlan(sub)),
    batch: "Hay demasiados cambios para guardarlos juntos. Guardá en grupos más chicos.",
    conflict: "Otro dispositivo modificó los datos. Revisá la información actualizada antes de repetir la operación.",
    stock: "No quedan suficientes unidades libres. Revisá el stock y las cantidades asignadas a puestos.",
    reserved: "Hay unidades reservadas en puestos. Revisá las cantidades en Puestos → Asignar stock antes de reducir el total.",
    distribution: "Antes de quitar este producto, cambiar variantes o desactivar el control, borrá sus cantidades en Puestos → Asignar stock.",
    device: "El navegador no pudo guardar la venta en este dispositivo. Revisá el espacio disponible.",
    pending: "Primero sincronizá las ventas pendientes de este dispositivo."
  };
  return messages[error.message] || "No se guardó. Revisá la conexión y la vigencia de la suscripción.";
}

let stopOrders, orderRetry, orderNotice = "", staffChanged = false, refreshStalls;

function closeOrders() {
  if (stopOrders) stopOrders();
  stopOrders = null;
  clearTimeout(orderRetry);
  orderNotice = "";
  staffChanged = false;
  refreshStalls = null;
}

// The private journal and stock are never writable by the employee. An
// accepted order survives revocation or a plan change until it is settled.
async function receiveOrders(ref, current) {
  const pending = await getDocsFromServer(pendingOrders(ref));
  return settleOrders(ref, pending.docs, updateCatalog, current);
}

function watchOrders(ref, current) {
  if (!split || locked() || !allowsStalls(sub?.plan)) return;
  let running = false, incoming = false;
  function later(delay) {
    if (!current()) return;
    clearTimeout(orderRetry);
    orderRetry = setTimeout(process, delay);
  }
  async function process() {
    if (!current() || locked() || running) return;
    if (busy || loading || offline || pending || !navigator.onLine) return later(3000);
    running = true;
    incoming = false;
    try {
      const updates = await receiveOrders(ref, current);
      if (!current()) return;
      orderNotice = "";
      // Keep open checkouts and forms intact. Only apply a contiguous sequence
      // of confirmed transactions, otherwise ask for the latest snapshot.
      const idle = !busy && !loading && !pending && !offline && !locked() &&
        ["Inicio","Historial","Puestos","Imprimibles"].includes(tab) &&
        !$("view").querySelector("form") && !document.querySelector("dialog[open]");
      if (!idle) {
        staffChanged = true;
        syncStatus();
      } else if (!updates.length || updates.some((result, i) => result.revision !== revision + i + 1)) {
        await load(user);
      } else {
        for (const result of updates) {
          if (result.product) db.products = db.products.map(p => p.id === result.product.id ? result.product : p);
          db.sales.push(result.line);
          if (result.catalog) shop = result.catalog;
          revision = result.revision;
        }
        staffChanged = false;
        if (tab === "Puestos" && refreshStalls?.(revision, saleMoment())) {
          syncStatus();
          updateEventBar();
        } else render();
        await remember(ref.id);
      }
    } catch {
      if (!current()) return;
      orderNotice = "Hay ventas de puestos por procesar. Se reintentará al sincronizar.";
      syncStatus();
      later(15000);
    } finally {
      running = false;
      if (incoming) later(200);
    }
  }
  stopOrders = onSnapshot(pendingOrders(ref), {includeMetadataChanges:true}, snap => {
    if (!current() || snap.metadata.fromCache || snap.metadata.hasPendingWrites || !snap.size) return;
    incoming = true;
    later(150);
  }, error => {
    if (!current()) return;
    orderNotice = error.code === "permission-denied" ?
      "Puestos requiere actualizar las reglas de Firebase. El resto de FeriaApp sigue disponible." :
      "No se pudieron recibir las ventas de los puestos. Tocá Actualizar.";
    syncStatus();
  });
}

function syncStatus() {
  const box = $("sync-status");
  const text = [];
  if (orderNotice) text.push(orderNotice);
  if (offline || !navigator.onLine) {
    text.push(trusted ? "Sin conexión. Las ventas se guardan en este dispositivo." :
      "Sin conexión. Necesitás internet para guardar cambios.");
  }
  if (pending) text.push("Ventas pendientes de sincronizar en este dispositivo: " + pending + ".");
  if ((staffChanged || remoteRevision > revision) && !pending && navigator.onLine && !offline) {
    text.push("Hay cambios desde otro dispositivo. Tocá Actualizar para revisar las ventas y los faltantes de stock.");
  }
  box.textContent = text.join(" ");
  box.hidden = !text.length;
  if ((pending || offline) && navigator.onLine && !locked()) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Sincronizar";
    retry.onclick = () => { if (!busy) load(user); };
    box.append(" ", retry);
  }
}

// Watch just the small index. Never replace an in-progress sale or form.
function watchBusiness(ref, current) {
  if (!split) return;
  stopBusiness = onSnapshot(ref, {includeMetadataChanges: true}, snapshot => {
    if (!current() || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    remoteRevision = snapshot.data()?.revision || 0;
    syncStatus();
  }, () => {
    if (current()) syncStatus();
  });
}

function deviceSnapshot() {
  return {state: db, revision, paymentsSynced:true, ...deviceAccess()};
}

function deviceAccess() {
  return {expires: subscriptionEnd(), trialEndMs: trialEnd(sub), blocked: locked(), plan: sub?.plan ?? null, trial: !isFree(sub) && (sub?.trial ?? !sub?.paidUntil)};
}

async function remember(owner) {
  if(owner===user?.uid) dailyBackup();
  if (!trusted || !split || owner !== user?.uid) return;
  try {
    const copy = await saveDevice(owner, deviceSnapshot());
    if (owner !== user?.uid) return;
    trusted = !!copy;
    pending = copy?.pending.length || 0;
  } catch {
    trusted = false;
    aviso("Los cambios se guardaron en la nube. Revisá el espacio del dispositivo para actualizar la copia sin conexión.");
  }
}

let automatic=null;
function canStoreCopy(){
  return user && user.uid===auth.currentUser?.uid && revision>0 && split && !locked() &&
    !offline && !pending && navigator.onLine && !staffChanged && remoteRevision<=revision;
}

// No esperar la copia para mostrar el comercio ni para registrar una venta.
// Se reintenta con la siguiente revisión si hubo un cambio concurrente.
function dailyBackup() {
  if(!canStoreCopy() || !(db.products.length || db.sales.length || db.expenses.length)) return;
  const owner=user.uid, key=owner+"-"+todayAR(), start=revision, snapshot=db;
  if(automatic?.key===key) return automatic.job;
  const current=()=>canStoreCopy() && owner===user?.uid && db===snapshot && start===revision;
  const item=automatic={key};
  item.job=storeCopy(businessRef(owner),snapshot,start,"daily",null,current).catch(error=>{
    if(automatic!==item) return;
    automatic=null;
    if(owner===user?.uid && revision!==start && error.message==="conflict") return dailyBackup();
    if(error.message!=="conflict") console.warn("Copia automática pendiente",error.code||error.message);
  });
  return item.job;
}

function showCopyPanel(view) {
  const owner=user.uid,ref=businessRef(owner),state=db,start=revision,seq=epoch;
  const current=()=>seq===epoch && owner===user?.uid && owner===auth.currentUser?.uid &&
    state===db && start===revision && !locked();
  function check() {
    if(!current() || busy || loading || staffChanged || remoteRevision>start) throw Error("conflict");
    if(!canStoreCopy()) throw Error("offline");
  }
  showBackups(view,{
    current,state,download,today:todayAR,
    list:async()=>{
      if(!navigator.onLine || !split || pending || offline) throw Error("offline");
      await dailyBackup();
      if(!current()) throw Error("conflict");
      return listCopies(ref);
    },
    read:entry=>readCopy(ref,entry),
    create:async token=>{
      check();
      await storeCopy(ref,state,start,"manual",token,()=>current() && canStoreCopy());
      return listCopies(ref);
    },
    restore:async(entry,copy,plan)=>{
      check();
      if(view.querySelector("form[data-dirty]")) throw Error("dirty");
      const quota=quotaPlan(sub);
      if(state.products.length+plan.changes.filter(x=>!x.live).length>Math.max(state.products.length,capacity(quota)))
        throw Error("limit");
      const stillHere=()=>owner===auth.currentUser?.uid && owner===user?.uid && seq===epoch;
      const valid=()=>current() && canStoreCopy();
      busy=true;
      view.inert=true;
      let latest=state,version=start,started=false;
      try {
        if((await readDevice(owner))?.pending?.length) throw Error("pending");
        if(!valid()) throw Error("conflict");
        await storeCopy(ref,state,start,"before",entry.token,valid);
        for(const next of recoverySteps(state,copy,plan)){
          if(!stillHere() || !navigator.onLine || locked() || pending || staffChanged || remoteRevision>version)
            throw Error("conflict");
          started=true;
          await saveBusiness(ref,latest,next,version,true,null,
            latest.name!==next.name || latest.products!==next.products,makeCatalog,quota,null,null,true);
          latest=next;
          version++;
        }
        if(!stillHere()) return;
        db=latest;
        revision=version;
        await remember(owner);
        if(!stillHere()) return;
        await load(user);
        if(owner===user?.uid) aviso("Restauración guardada. Se conservaron los movimientos posteriores. Podés consultar la copia previa en Configuración.");
      } catch(error) {
        if(!stillHere()) return;
        if(started || error.message==="conflict") {
          await load(user);
          if(owner===user?.uid) aviso("La restauración se interrumpió. Revisá los datos sincronizados antes de reintentar. "+
            (started?"La copia previa está disponible. ":"")+messageFor(error));
        } else {
          if(error.message==="pending") throw Error("offline");
          throw error;
        }
      } finally {
        busy=false;
        view.inert=false;
        updateEventBar();
      }
    }
  });
}

function offlineSettings(view) {
  if (!split) return;
  const section = document.createElement("section");
  section.innerHTML = '<h2>Ventas sin conexión</h2>' +
    '<p>En tu dispositivo de confianza podés guardar una copia del negocio y vender sin señal. Al reconectarte, abrí FeriaApp para sincronizar las ventas. Si falta mercadería, vas a verlo en Inicio.</p>' +
    '<button id="offline-toggle" type="button"></button>';
  view.append(section);
  const toggle = $("offline-toggle");
  toggle.textContent = trusted ? "Quitar copia de este dispositivo" : "Activar en este dispositivo";
  toggle.onclick = async () => {
    if (busy || !user || locked()) return;
    if (!navigator.onLine || offline || pending) return aviso("Conectate y sincronizá las ventas primero.");
    const owner = user.uid;
    toggle.disabled = true;
    try {
      if (trusted) {
        await removeDevice(owner);
      } else {
        if (!await confirmar("Se guardarán tus productos, costos, ventas y gastos en este navegador. Usá esta opción solo en tu dispositivo de confianza. ¿Activar ventas sin conexión?")) return;
        if (owner !== user?.uid || locked()) return;
        if (!("serviceWorker" in navigator) || !await Promise.race([
          navigator.serviceWorker.ready,
          new Promise(resolve => setTimeout(() => resolve(null), 12000))
        ])) {
          return aviso("El navegador todavía no pudo preparar el inicio sin conexión. Revisá la conexión y volvé a intentarlo.");
        }
        if (owner !== user?.uid || locked() || pending || offline) return;
        await saveDevice(owner, deviceSnapshot(), true);
      }
      if (owner === user?.uid) {
        trusted = !trusted;
        render();
        aviso(trusted ? "Ya podés registrar ventas sin conexión en este dispositivo." : "Se quitó la copia del navegador.");
      }
    } catch (error) {
      aviso(error.message === "pending" ? messageFor(error) : "No se pudo cambiar la copia local. Revisá el almacenamiento del navegador.");
    } finally {
      toggle.disabled = false;
    }
  };
}

async function save(next, unpublishId = null, assignment = null, contact = null) {
  if (busy || !user) return false;
  if (locked()) { aviso("Tu suscripción no está activa."); render(); return false; }
  if (offline || pending || !navigator.onLine) {
    aviso("Para guardar estos cambios, conectate a internet y sincronizá las ventas pendientes.");
    return false;
  }
  const owner = user.uid;
  const syncShop = shopReady || tab==="Productos" || unpublishId !== null || (revision > 0 && next.name !== db.name);
  busy = true;
  $("view").inert = true;
  try {
    const result = await saveBusiness(businessRef(owner), db, next, revision, split, unpublishId, syncShop, makeCatalog, quotaPlan(sub), assignment, contact);
    if (user?.uid !== owner) return false;
    if (result.shop !== undefined) { shop = result.shop; shopReady = true; }
    db = next;
    revision++;
    await remember(owner);
    if (user?.uid !== owner) return false;
    render(assignment?.id);
    if (result.large) aviso("Cambio guardado. Un documento supera los 700 KB y se acerca al límite. Contactá a soporte.");
    updateDoc(doc(store, "subscriptions", owner), {email: user.email, name: next.name, lastSeenAt: serverTimestamp()}).catch(() => {});
    return true;
  } catch (error) {
    if (user?.uid === owner) {
      aviso(messageFor(error));
      if (error.message === "conflict") await load(user);
    }
    return false;
  } finally {
    busy = false;
    $("view").inert = false;
    updateEventBar();
  }
}

function disconnected(error) {
  return error.code === "unavailable" || error.code === "deadline-exceeded" ||
    (!navigator.onLine && error.code === "unknown");
}

async function registerTicket(next, lines) {
  const owner = user.uid, before = db;
  if (!split) {
    if (!await save(next) || user?.uid !== owner) return;
    stockNotice(before, next);
    return "saved";
  }
  if (busy || locked()) return;
  if (new Set(lines.map(line => line.pid)).size + lines.length > 498) return aviso(messageFor(Error("batch")));
  busy = true;
  $("view").inert = true;
  try {
    let queued = offline || pending > 0 || !navigator.onLine;
    if (!queued) {
      try {
        const result = await commitTicket(businessRef(owner), lines, false, updateCatalog);
        if (user?.uid !== owner) return;
        if (result.duplicate || result.revision !== revision + 1) {
          await load(user);
          if (user?.uid !== owner) return;
          stockNotice(before, db);
          return "saved";
        }
        revision = result.revision;
      } catch (error) {
        if (!disconnected(error)) throw error;
        queued = true;
      }
    }
    if (user?.uid !== owner) return;
    if (queued) {
      if (!trusted) return aviso("Para vender sin conexión, activá esa opción desde Configuración cuando tengas internet.");
      const copy = await queueTicket(owner, lines).catch(() => { throw Error("device"); });
      if (user?.uid !== owner) return;
      pending = copy.pending.length;
      offline = true;
      scheduleRetry();
    }
    db = next;
    if (!queued) await remember(owner);
    if (user?.uid !== owner) return;
    render();
    stockNotice(before, next);
    return queued ? "pending" : "saved";
  } catch (error) {
    if (user?.uid === owner) {
      aviso(messageFor(error));
      if (["stock", "conflict"].includes(error.message)) await load(user);
    }
  } finally {
    busy = false;
    $("view").inert = false;
    updateEventBar();
  }
}

function change(t){
 if(t==="Imprimibles")Object.assign(printPrefs,{category:"",search:"",pending:null});
 tab=t;edit=null;
 if(staffChanged && user && !busy && !loading && !offline && navigator.onLine) return load(user)
 render()
 if(t==="Vender")$("sale-mode")?.scrollIntoView({block:"start"})
 if(t==="Imprimibles")$("print-list")?.scrollIntoView({block:"start"})
 if(t==="Productos")($("product-catalog")||$("form"))?.scrollIntoView({block:"start"})
}
function tile(k,v){return '<div class="tile"><small>'+k+'</small><strong>'+v+'</strong></div>'}function field(k,id,type="text",value="",attrs=""){return '<label>'+k+'<input id="'+id+'" type="'+type+'" value="'+esc(value)+'" '+attrs+' required></label>'}function table(head,rows){return '<div class="scroll"><table><thead><tr>'+head.map(x=>'<th>'+x+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>'}function form(html,fn,label){$("view").innerHTML='<section><form id="form">'+html+'<button class="primary">'+label+'</button></form></section>';$("form").onsubmit=e=>{e.preventDefault();fn()}}
const navMeta={
"Imprimibles":["#ffe5df","#ac4829","<path d='M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11.5h1M9 17.5h6'/>"],
"Puestos":["#ffe4c7","#924713","<path d='M4 20V9M20 9v11M2 20h20M2 9l3-6h14l3 6M2 9h20M9 20v-7h6v7M9 3L8 9M15 3l1 6'/>"],
"Stock":["#e0f2ed","#087f72","<path d='M4 5h3v3H4zM4 12h3v3H4zM10 6h10M10 13h10M4 20h16'/>"],
"Inicio":["#e0f2ed","#087f72","<path d='m3 10 9-7 9 7v11h-7v-7h-4v7H3z'/>"],
"Productos":["#e8eaff","#5554aa","<path d='m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 5 9-5M12 12v9M7 5l10 5'/>"],
"Vender":["#d9f5e4","#14774b","<path d='M4 3h2l2 12h11l2-9H7M9 21h.01M18 21h.01'/><circle cx='9' cy='20' r='1'/><circle cx='18' cy='20' r='1'/>"],
"Historial":["#e0edff","#2864b0","<path d='M4 3v17h17M8 16v-4M13 16V7M18 16V4'/>"],
"Gastos":["#fff0d9","#a56719","<rect x='3' y='6' width='18' height='14' rx='3'/><path d='M3 10h18M15 15h3M5 6l12-3'/>"],
"Mi tienda online":["#e0f2ed","#087f72","<path d='M3 9h18l-2-5H5zM4 9v11h16V9M9 20v-6h6v6'/>"],
"Configuración":["#f0e5f8","#8055a1","<circle cx='12' cy='12' r='3'/><path d='M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2'/><circle cx='12' cy='12' r='7'/>"]};
function navIcon(t){const [bg,fg,shape]=navMeta[t];return '<span class="nav-icon" aria-hidden="true" style="--iconbg:'+bg+';--iconfg:'+fg+'"><svg viewBox="0 0 24 24">'+shape+'</svg></span>'}
function pct(profit,cost){return cost>0?(profit/cost*100).toLocaleString("es-AR",{maximumFractionDigits:2})+"%":"—"}
function subscriptionEnd(){return expiry(sub)}
function locked(){return !sub||sub.blocked===true||subscriptionEnd()<=Date.now()}
function scheduleExpiry(u){
 const until=trialEnd(sub)
 if(isFree(sub) && until<=Date.now())return
 const delay=(until||subscriptionEnd())-Date.now()
 expiryTimer=setTimeout(()=>{
  if(auth.currentUser?.uid!==u.uid)return
  if(locked()){tab="Inicio";render()}
  else if(until && until<=Date.now())refreshQuota()
  else scheduleExpiry(u)
 },Math.min(2147483647,Math.max(1,delay+50)))
}
function subscriptionLabel() {
  const href = accountContractLink(user.uid, !!sub?.lastPaymentAt);
  document.querySelector(".subscription-link").href = href;
  const quotaLink = $("catalog-quota")?.querySelector("a");
  if (quotaLink) quotaLink.href = href;
  const plan = findPlan(sub?.plan);
  const remaining = Math.ceil((subscriptionEnd() - Date.now()) / 86400000);
  $("brand").textContent = db.name + " · " + fairInfo(db.event).name + (plan ? " · " + plan.name : "") +
    (locked() ? " · Suscripción vencida o suspendida" : isFree(sub) ? " · Sin vencimiento" :
      " · " + remaining + (remaining === 1 ? " día restante" : " días restantes"));
}

// No reconstruir el formulario ni descartar borradores ante un cambio de plan.
function refreshQuota() {
  const panel = $("catalog-quota");
  if (!panel) return;
  showQuota(panel, sub, db.products, offline);
  const link = panel.querySelector("a");
  if (link) link.href = accountContractLink(user.uid, !!sub?.lastPaymentAt);
  if (tab === "Productos") {
    const form = $("form");
    const atLimit = db.products.length >= capacity(quotaPlan(sub));
    form.querySelector("button.primary").disabled =
      (!edit && !form.dataset.template && atLimit) || $("photo-fields").disabled || $("pick-photo").disabled;
  }
}

function mountQuota(view) {
  view.insertAdjacentHTML("afterbegin", '<section class="quota" id="catalog-quota" aria-label="Mi plan" aria-live="polite"></section>');
  refreshQuota();
}

function watchSub(u) {
  if (stopSub) stopSub();
  clearTimeout(expiryTimer);
  stopSub = onSnapshot(doc(store, "subscriptions", u.uid), {includeMetadataChanges:true}, snap => {
    if (auth.currentUser?.uid !== u.uid || snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
    const was = locked();
    const old = sub;
    sub = snap.exists() ? snap.data() : null;
    const now = locked();
    clearTimeout(expiryTimer);
    if (trusted) setDeviceAccess(u.uid, deviceAccess()).catch(() => {});
    if (was !== now) {
      tab = "Inicio";
      edit = null;
      render();
      if (!now) scheduleRetry(200);
    } else {
      subscriptionLabel();
      if (trialEnd(old) !== trialEnd(sub) || old?.plan !== sub?.plan || old?.bonusDays !== sub?.bonusDays || !!old?.paidUntil !== !!sub?.paidUntil) refreshQuota();
    }
    if (!now && allowsStalls(old?.plan) !== allowsStalls(sub?.plan)) {
      closeOrders();
      const seq = epoch;
      watchOrders(businessRef(u.uid), () => seq === epoch && user?.uid === u.uid);
      if (tab === "Puestos") render();
    }
    if (!now) scheduleExpiry(u);
  }, e => {
    console.warn("Suscripción", e.code);
    if (auth.currentUser?.uid === u.uid) {
      sub = null;
      tab = "Inicio";
      render();
    }
  });
}
let eventDay;
const currentDay = () => fairMoment(db, saleMoment()).date;
function dayKey(moment) {
  return moment.date + "/" + fairMoment(db, moment).date;
}
function updateEventBar(){
 const bar=$("event-bar");bar.hidden=!user||!sub||!db.name.trim()||db.name==="Mi comercio";
 if(bar.hidden)return;
 $("event-date").textContent=new Date().toLocaleDateString("es-AR",{weekday:"long",day:"numeric",month:"long",year:"numeric"});
 const now = saleMoment(), cutoff = fairCutoff(db);
 eventDay = dayKey(now);
 const day = fairMoment(db,now).date;
 const outside = eventForSale(db.event, day) !== (db.event || "General");
 const schedule = cutoff && !outside ? " · Jornada del " + shortDate(day) + " · Corte " + cutoff : "";
 $("event-place").textContent = !db.event || db.event==="General" ? "Sin lugar asignado" :
   "Feria / lugar: " + eventLabel(db.event) + schedule + (outside ? " · Hoy las ventas van a General" : "");
 $("event-place").classList.toggle("outside-fair",outside);
 $("event-change").disabled=busy||locked();
}
function editEvent(){
 if(!user||locked()||busy||loading)return;
 tab="Inicio";edit=null;render();
 const back = () => $("event-bar").scrollIntoView({block:"start"});
 editFair(db,date(),{form, field, aviso, cancel:()=>{render();back()}, save:async next=>{
   if(await save(next)) back();
 }});
 $("form").scrollIntoView({block:"start"});
}
$("event-change").onclick=editEvent;
// Un celular puede volver a la feria al día siguiente con la app abierta.
function checkEventDay() {
  if (!user || busy || loading || document.hidden || !eventDay) return;
  const moment = saleMoment();
  if (tab === "Puestos") refreshStalls?.(revision, moment);
  if (dayKey(moment) === eventDay) return;
  if (tab === "Inicio" && !$("view").querySelector("form") && !$("event-bar").hidden) render();
  else updateEventBar();
}
document.addEventListener("visibilitychange", checkEventDay);
setInterval(checkEventDay, 60000);
function hasCopy(p){return !!p.photo?.id&&(p.cloudPhotoId===p.photo.id||p.publicPhotoId===p.photo.id)}
function photoMarkup(p){return p.photo?.id?'<img class="drive-photo" data-drive-id="'+esc(p.photo.id)+'" data-cloud-pid="'+esc(p.id&&hasCopy(p)?p.id:"")+'" alt="Foto del producto" hidden><small data-photo-fallback>' + (direct(p.photo.id) ? 'Foto de FeriaApp' : 'Foto de Drive') + '</small>':navIcon("Productos")}
function hydratePhotos(root=$("view")){const u=user;if(!u)return;root.querySelectorAll("img[data-drive-id]").forEach(async img=>{try{let url;if(img.dataset.cloudPid){try{url=await privateImage(u,img.dataset.cloudPid,img.dataset.driveId)}catch(e){if(direct(img.dataset.driveId)||!Drive.connected())throw e}}if(!url){if(direct(img.dataset.driveId)||!Drive.connected())return;url=await Drive.imageURL(img.dataset.driveId)}if(!img.isConnected||user?.uid!==u.uid)return;img.src=url;img.hidden=false;const f=img.nextElementSibling;if(f?.hasAttribute("data-photo-fallback"))f.hidden=true}catch(e){if(img.isConnected){img.hidden=true;const f=img.nextElementSibling;if(f?.hasAttribute("data-photo-fallback")){f.hidden=false;f.textContent=direct(img.dataset.driveId)?"Foto no disponible. Revisá la conexión.":"Foto no disponible: revisá la cuenta de Drive"}}}})}
function photoConnect(root){const b=root.querySelector("[data-connect-drive]");if(b){Drive.prepare().catch(()=>{});b.textContent=b.dataset.compact||"Conectar / cambiar cuenta de Drive";b.onclick=async()=>{b.disabled=true;try{Drive.clearDrive();await Drive.connect();hydratePhotos(root);if(b.isConnected)b.textContent=b.dataset.compact||"Cambiar cuenta de Drive"}catch(e){if(b.isConnected)aviso(e.message)}finally{b.disabled=false}}}hydratePhotos(root)}
function saleCost(s){return s.cost*s.qty+(Number.isSafeInteger(s.packaging?.total)&&s.packaging.total>=0?s.packaging.total:0)}
function categoryList(){return [...new Set(["General",...activeProducts().map(p=>p.cat),...db.sales.map(s=>s.cat)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,"es"))}
function saleCategory(s){return s.cat||db.products.find(p=>p.id===s.pid)?.cat||"Sin categoría"}
function categoryReport(sales){const groups=new Map();for(const s of sales){const cat=saleCategory(s),g=groups.get(cat)||{cat,qty:0,rev:0,cost:0};g.qty+=unitsSold(s);g.rev+=s.price*s.qty;g.cost+=saleCost(s);groups.set(cat,g)}return groups.size?table(["Categoría","Unidades","Ingresos","Ganancia bruta"],[...groups.values()].sort((a,b)=>b.rev-a.rev).map(g=>[esc(g.cat),g.qty,m(g.rev),m(g.rev-g.cost)])):'<p class="empty">Todavía no hay ventas.</p>'}


async function optimizedPhoto(id) {
  if (direct(id)) throw Error("Volvé a elegir la foto desde Productos.");
  return compressPhoto(await Drive.imageURL(id));
}

// La reserva sólo guarda un identificador. La foto previa conserva su autorización
// hasta que el archivo nuevo esté en R2 y se confirme la segunda transacción.
const retries = new Map();
function photoResult(row, message, retry=false) {
  if (tab!=="Productos") return;
  const area=$("product-catalog");
  if (!area) return;
  const notice=document.createElement("p");
  notice.setAttribute("role","status");
  notice.id="photo-result";
  notice.textContent=message+" ";
  const link=document.createElement("button");
  link.type="button";
  if (retry) {
    link.textContent="Reintentar subida";
    link.id="retry-photo";
    link.onclick=()=>{if(!busy && !loading && !edit)finishDirect(user,row);};
    notice.append(link);
  } else if (shop?.published) {
    notice.append(shop.selected.includes(row.id)?"Publicala para que aparezca en la tienda. ":"Seleccioná este producto en la tienda para poder publicar su foto. ");
    link.textContent="Ir a Mi tienda online";
    link.id="shop-open-photos";
    link.onclick=()=>change("Mi tienda online");
    notice.append(link);
  }
  $("photo-result")?.remove();
  area.prepend(notice);
  notice.scrollIntoView({block:"nearest"});
}
async function finishDirect(owner,row) {
  const version=row.photoUpload;
  const blob=retries.get(version);
  if (user!==owner || !owner || !blob || busy || loading) return;
  const current=()=>user===owner && !locked() && activeProducts().some(x=>x.id===row.id && x.photoUpload===version);
  if (!current()) return aviso("Actualizá los productos y revisá la foto.");
  busy=true;
  $("view").inert=true;
  photoResult(row,"Producto guardado. Subiendo la foto…");
  let error="";
  try {
    await sendDirect(owner,row.id,version,blob);
  } catch(e) { error=e.message; }
  finally { busy=false; $("view").inert=false; }
  if (!current()) return;
  if (!error) {
    const next=structuredClone(db), item=next.products.find(x=>x.id===row.id);
    item.photo={id:version,name:"Foto de FeriaApp",source:"device"};
    item.cloudPhotoId=version;
    delete item.publicPhotoId;
    delete item.photoUpload;
    if (await save(next)) {
      retries.delete(version);
      if (user===owner) photoResult(item,"Producto guardado con foto privada.");
      return;
    }
    error="No se confirmó la asociación de la foto.";
  }
  if (current()) photoResult(row,"Producto guardado. La foto nueva quedó pendiente. "+error,true);
}
function photoStatus(msg){const el=$("shop-photo-status");if(el)el.textContent=msg}
async function uploadPhotoCopy(u,p){const blob=await optimizedPhoto(p.photo.id);if(user?.uid!==u.uid||locked())throw Error("Sesión o suscripción cambiada");const token=await u.getIdToken();const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);try{const r=await fetch(PHOTO_SERVICE+"/foto/"+encodeURIComponent(u.uid)+"/"+encodeURIComponent(p.id),{method:"PUT",headers:{Authorization:"Bearer "+token,"Content-Type":blob.type},body:blob,signal:controller.signal});const j=await r.json().catch(()=>({}));if(!r.ok||j.ok!==true)throw Error("HTTP "+r.status+" "+(j.error||""));return p.photo.id}finally{clearTimeout(timer)}}
async function storeProductPhoto(u,row){if(!row.photo?.id||hasCopy(row)||user?.uid!==u.uid||locked())return;busy=true;try{await uploadPhotoCopy(u,row)}catch(e){aviso("Producto guardado. La copia privada quedó pendiente: "+e.message);return}finally{busy=false}if(user?.uid!==u.uid)return;const next=structuredClone(db),p=next.products.find(x=>x.id===row.id&&x.photo?.id===row.photo.id);if(!p)return;p.cloudPhotoId=row.photo.id;if(!await save(next))aviso("La copia se subió, pero no se confirmó en Firebase. Podés reintentar desde Mi tienda online.")}
async function publishPhotos(){if(busy||locked()||!user||!shopReady||!shop?.published){photoStatus("Primero guardá y publicá la tienda.");return}const u=user,selected=new Set(shop.selected),items=activeProducts().filter(p=>selected.has(p.id)&&p.photo?.id&&p.publicPhotoId!==p.photo.id).slice(0,500);if(!items.length){photoStatus("No hay fotos nuevas pendientes de publicación.");return}if(!await confirmar("¿Publicar las fotos de "+items.length+" productos para que las vea cualquier comprador?"))return;busy=true;const btn=$("shop-photos");btn.disabled=true;const uploaded=new Map(),errors=[];try{let driveReady=Drive.connected();for(const p of items){if(user?.uid!==u.uid||locked())throw Error("Sesión o suscripción cambiada");try{if(!hasCopy(p)){if(direct(p.photo.id))throw Error("Revisá la foto en Productos.");photoStatus("Recuperando foto de "+p.name+" desde Drive…");if(!driveReady){await Drive.connect();driveReady=true}await uploadPhotoCopy(u,p)}uploaded.set(p.id,p.photo.id)}catch(e){errors.push(p.name+": "+e.message)}}}catch(e){errors.push(e.message)}finally{busy=false;btn.disabled=false}if(user?.uid!==u.uid)return;const next=structuredClone(db);let done=0;for(const p of next.products){if(uploaded.has(p.id)&&uploaded.get(p.id)===p.photo?.id){p.cloudPhotoId=p.photo.id;p.publicPhotoId=p.photo.id;done++}}const saved=done?await save(next):false;const msg=(saved?done+" fotos publicadas.":done?"No se confirmó la publicación en Firebase.":"No se publicaron fotos.")+(errors.length?"\n"+errors.join("\n"):"");photoStatus(msg);aviso(msg)}
function phoneField(id, required = false) {
  const phone = shop?.phone || "";
  const mustFill = required || !!phone;
  const note = shop?.published ? "Al guardar, los pedidos de la tienda publicada llegarán a este número." :
    "Se completa en Mi tienda online. Solo se muestra al publicar la tienda.";
  return `<label>WhatsApp para pedidos${mustFill ? "" : " (opcional)"}
    <input type="tel" id="${id}" autocomplete="tel" maxlength="32" ${mustFill ? "required" : ""}
      placeholder="Ej. +54 9 11 1234 5678" value="${esc(phone)}" aria-describedby="${id}-hint">
    </label><small class="phone-hint" id="${id}-hint">Incluí el código de país. ${note}</small>`;
}

function readPhone(id) {
  const input = $(id);
  const value = input.value.trim();
  if (!value && !input.required) return "";
  const number = value.replace(/[\s()-]/g,"").replace(/^\+/,"");
  if (/^[1-9][0-9]{7,14}$/.test(number)) return number;
  input.setCustomValidity("Ingresá entre 8 y 15 dígitos con el código de país. Por ejemplo, +54 9 11 1234 5678.");
  input.oninput = () => input.setCustomValidity("");
  input.reportValidity();
  return null;
}

function saveProfile(next, phone) {
  const previous = shop?.phone || "";
  const contact = phone && phone !== previous ? {phone,previous,published:!!shop?.published} : null;
  return save(next,null,null,contact);
}

function shopScreen(){
 const products=activeProducts()
 const prefs={category:"",search:""}
 const old=shop||shopDraft(products.map(p=>p.id))
 const selectedIds=new Set(old.selected)
 const link=new URL("tienda.html",location.href)
 link.searchParams.set("local",user.uid)
 const photoLabel=p=>{
  if(!p.photo?.id)return "Sin foto"
  if(!selectedIds.has(p.id))return "Foto fuera de la selección"
  if(p.publicPhotoId===p.photo.id)return old.published?"Foto publicada":"Foto autorizada"
  return "Foto pendiente"
 }
 const productRows=products.map(p=>`
   <label><input type="checkbox" data-shop-product="${esc(p.id)}" ${selectedIds.has(p.id)?"checked":""}>
    ${esc(p.name)} · ${priceOf(p)}<small>${photoLabel(p)}</small>
   </label>`).join("")
 const selection=`<div id="shop-products">
   <h3>Productos visibles</h3>
   ${productFilters(products,prefs,esc,false)}
   <p id="shop-matches" role="status"></p>
   <button type="button" id="shop-all">Seleccionar todos</button>
   <button type="button" id="shop-none">Quitar selección</button>
   <div class="shop-select">${productRows}<p id="quick-empty" hidden>Sin coincidencias.</p></div>
 </div>`

form('<h2>Mi tienda online</h2><p><strong>'+esc(db.name)+'</strong></p><button type="button" id="shop-rename">Cambiar nombre de la tienda</button><p>Elegí los productos que querés mostrar y recibí pedidos por WhatsApp. No se publican costos, ganancias ni ventas.</p>'+(!shopReady?'<p>La tienda requiere las nuevas reglas de Firebase. Podés seguir usando el resto del programa.</p>':'')+phoneField("shop-phone",true)+'<label>Descripción pública<textarea id="shop-desc" maxlength="500">'+esc(old.description)+'</textarea></label><label>Entrega y retiro<textarea id="shop-delivery" maxlength="500">'+esc(old.delivery)+'</textarea></label>'+field("Color de tienda","shop-color","color",old.color)+'<label><input type="checkbox" id="shop-stock" '+(old.showStock?"checked":"")+'> Mostrar cantidad disponible</label><label><input type="checkbox" id="shop-published" '+(old.published?"checked":"")+'> Tienda publicada</label>' + selection,async()=>{if(!shopReady||busy||locked()||offline||pending||!navigator.onLine){aviso("La tienda todavía no está habilitada o la suscripción no está activa");return}const selected=[...$("view").querySelectorAll("[data-shop-product]:checked")].map(b=>b.dataset.shopProduct);if(selected.length>500){aviso("Máximo 500 productos");return}const phone=readPhone("shop-phone");if(phone===null)return;const settings={published:$("shop-published").checked,description:$("shop-desc").value.trim(),delivery:$("shop-delivery").value.trim(),phone,color:$("shop-color").value,showStock:$("shop-stock").checked,selected};
 if(offline||pending||!navigator.onLine)return aviso("Conectate y sincronizá las ventas antes de publicar la tienda.")
 const owner=user.uid
 busy=true
 try {
  const catalog=makeCatalog(settings,db)
  await publishShop(businessRef(owner),revision,catalog, old.phone)
  if(user?.uid===owner){shop=catalog;render();aviso("Tienda guardada")}
 } catch(error) {
  if(user?.uid===owner) {
   aviso(messageFor(error))
   if(error.message==="conflict")await load(user)
  }
 } finally {busy=false}
},"Guardar / publicar tienda");
$("shop-rename").onclick=()=>{
 change("Configuración")
 const input=$("business")
 input.focus()
 input.select()
};
 const linked=products.filter(p=>p.photo?.id)
 const included=linked.filter(p=>selectedIds.has(p.id))
 const queued=included.filter(p=>p.publicPhotoId!==p.photo.id)
 const authorized=included.length-queued.length
 const stateLabel=old.published?"publicada":"autorizada"
 const excluded=linked.length-included.length
 $("shop-rename").insertAdjacentHTML("afterend",`
  <div class="shop-photos">
   <h3>Fotografías de la tienda</h3>
   <strong id="shop-photo-total">${authorized} ${stateLabel}${authorized===1?"":"s"} · ${queued.length} pendiente${queued.length===1?"":"s"}</strong>
   ${excluded?'<p>Productos con foto fuera de la selección guardada: '+excluded+'</p>':""}
   <p>Las fotos que agregás en Productos quedan privadas hasta que las publiques. Solo se publican las de los artículos seleccionados en la tienda guardada.</p>
   <p id="shop-photo-hint"></p>
   <button type="button" id="shop-photos">Publicar fotos de la tienda</button>
   <button type="button" data-connect-drive>Conectar / cambiar cuenta de Drive</button>
   <p id="shop-photo-status" role="status"></p>
  </div>
  <p><a href="${esc(link.href)}" target="_blank" rel="noopener">Abrir tienda</a>
   <button type="button" id="shop-copy">Copiar enlace</button></p>`)
 $("shop-copy").onclick=()=>navigator.clipboard.writeText(link.href).then(()=>aviso("Enlace copiado")).catch(()=>solicitar("Copiá tu enlace",link.href))
 const anchor=$("shop-rename"),ownerUid=user.uid
 import("./logo-tienda.js").then(({mountPoster})=>{
   if(anchor.isConnected && user?.uid===ownerUid)
     mountPoster(anchor,{uid:ownerUid,link:link.href,name:db.name,color:old.color,published:shopReady&&old.published})
 }).catch(()=>{if(anchor.isConnected)anchor.insertAdjacentHTML("afterend","<p>Conectate y volvé a abrir Mi tienda online para cargar el cartel QR.</p>")})
 const formEl=$("form"),root=$("shop-products")
 const rows=[...root.querySelectorAll("[data-shop-product]")].map((input,i)=>({input,button:input.closest("label"),p:products[i]}))
 const matches=$("shop-matches"),all=$("shop-all"),none=$("shop-none")
 function refresh(){
  const dirty=!!formEl.dataset.dirty
  $("shop-photos").disabled=!shopReady||!old.published||!queued.length||dirty
  $("shop-photo-hint").textContent=dirty?"Guardá los cambios de la tienda antes de publicar las fotos.":
   !old.published?"Primero marcá Tienda publicada y guardá la tienda.":
   queued.some(p=>!hasCopy(p))?"Para recuperar las fotos pendientes, conectá la cuenta de Drive donde están guardadas.":""
  matches.textContent=rows.filter(x=>!x.button.hidden).length+" resultados · "+rows.filter(x=>x.input.checked).length+" seleccionados en total"
 }
 formEl.addEventListener("input",e=>{
  if(e.target.id==="quick-search")return
  formEl.dataset.dirty="true"
  refresh()
 })
 $("quick-search").onkeydown=e=>{if(e.key==="Enter")e.preventDefault()}
 bindProductFilters(root,prefs,rows,shown=>{
  const filtered=shown.length!==rows.length
  all.textContent=filtered?"Seleccionar resultados":"Seleccionar todos"
  none.textContent=filtered?"Desmarcar resultados":"Quitar selección"
  all.disabled=none.disabled=!shown.length
  root.querySelector(".shop-select").scrollTop=0
  refresh()
 })
 function selectShown(checked){
  for(const row of rows)if(!row.button.hidden&&row.input.checked!==checked){
   row.input.checked=checked
   formEl.dataset.dirty="true"
  }
  refresh()
 }
 all.onclick=()=>selectShown(true)
 none.onclick=()=>selectShown(false)
 $("shop-photos").onclick=publishPhotos
 photoConnect($("view"))
}
// Una opción de pack consume varias unidades del mismo stock.
// Los importes de cada opción y de cada venta se guardan en centavos.
const unitsSold=s=>s.qty*(s.packSize||1)
const titleOf=s=>s.name+(s.optionLabel?" · "+s.optionLabel:"")
const priceOf=p=>p.options?.length?"Desde "+m(Math.min(...p.options.map(o=>o.price))):m(p.price)
// Firestore admite un conjunto fijo de campos en state. El valor general
// vive en un producto privado, sin copiarlo a plantillas ni al catálogo público.
const defaultLimit=()=>db.products.find(p=>p.defaultStockLimit!=null)?.defaultStockLimit??3
function stockInput(value,global=false){
 const title=global?"Avisar cuando queden (unidades)":"Aviso de stock mínimo (unidades)"
 return '<label>'+title+'<input type="number" min="0" max="9007199254740991" step="1" class="stock-limit" '+
  (global?'required id="stock-default"':'placeholder="General · '+defaultLimit()+'"')+
  ' value="'+esc(value??"")+'"></label><small>'+(global?"Se aplica a los productos y variantes sin límite propio.":"Dejá vacío para usar el valor general.")+' Usá 0 para desactivar los avisos.</small>'
}
function stockState(x,base){
 const limit=x.stockLimit??base
 return {limit,status:balanceStatus(x.stock,limit)}
}
function badge(x,base){
 const {status}=stockState(x,base)
 return '<span class="stock-badge" data-status="'+status+'">'+status+'</span>'
}
function stockList(state,base){
 return activeProducts(state).filter(tracksStock).flatMap(p=>(p.mode==="variants"?p.options:[p]).map(x=>({
  id:p.id,key:JSON.stringify([p.id,x===p?null:x.id]),name:p.name,cat:p.cat||"General",
  variant:x===p?"":x.label,optionId:x===p?null:x.id,stock:x.stock,
  reserved:reservedUnits(p,x===p?null:x.id),free:freeUnits(p,x),...stockState(x,base)
 })))
}
function stockNotice(before,after){
 const base=defaultLimit(),old=new Map(stockList(before,base).map(x=>[x.key,x.stock]))
 const alerts=stockList(after,base).filter(x=>x.limit>0&&x.stock<=x.limit&&
  (old.get(x.key)>x.limit||(x.stock===0&&old.get(x.key)>0)))
 if(!alerts.length)return
 const dialog=document.createElement("dialog")
 dialog.id="stock-notice"
 dialog.setAttribute("aria-labelledby","notice-title")
 dialog.innerHTML='<small>Venta registrada</small><h2 id="notice-title">Atención al stock</h2>'+
 alerts.map(x=>'<p><strong>'+esc(x.name)+(x.variant?' · '+esc(x.variant):'')+'</strong><br>'+
 (x.stock===0?"Agotado":x.stock===1?"Queda solo 1 unidad":"Quedan solo "+x.stock+" unidades")+'</p>').join("")+
 '<form method="dialog"><button class="primary" autofocus>Entendido</button></form>'
 dialog.onclose=()=>dialog.remove()
 document.body.append(dialog);dialog.showModal()
}
function inventoryPanel(){
 const items=stockList(db,defaultLimit()).filter(x=>x.status!=="Disponible").sort((a,b)=>a.stock-b.stock)
 const count=status=>items.filter(x=>x.status===status).length
 const panel=$("inventory")
 panel.innerHTML='<div class="grid">'+["Stock bajo","Agotado",...(count("Faltante")?["Faltante"]:[])].map(s=>'<button data-filter="'+s+'">'+
  '<strong>'+count(s)+'</strong> '+(s==="Agotado"?"Agotados":s)+'</button>').join("")+
  '</div><small>Se cuenta cada variante por separado.</small><details id="restock"><summary>Lista de reposición</summary>'+
  '<div class="drive-tools"><button data-filter="">Ver todo</button><button id="stock-csv">CSV para Excel</button>'+
  '<button id="stock-print">Imprimir / PDF</button></div><div id="stock-rows"></div></details>'
 const missing=items.filter(x=>x.stock<0)
 const review=db.sales.filter(s=>s.stockReview)
 if(missing.length||review.length){
  const notice=document.createElement("div")
  notice.className="shortages"
  notice.setAttribute("role","status")
  notice.innerHTML="<strong>Revisá el stock después de sincronizar</strong>"+
   missing.map(x=>"<p>"+esc(x.name)+(x.variant?" · "+esc(x.variant):"")+" · "+
    (x.stock===-1?"Falta 1 unidad":"Faltan "+(-x.stock)+" unidades")+"</p>").join("")+
   review.map(s=>"<p>"+esc(titleOf(s))+" · "+esc(s.date)+" · Venta registrada sin descontar "+unitsSold(s)+" unidades por un cambio en el producto o en el control de stock.</p>").join("")
  panel.prepend(notice)
 }
 const columns=["Producto","Variante","Categoría","Stock","Mínimo","Estado"]
 function show(status){
  const shown=items.filter(x=>!status||x.status===status)
  const rows=shown.map(x=>[x.name,x.variant,x.cat,x.stock,x.limit||"Sin aviso",x.status])
  $("stock-rows").innerHTML='<h3>'+esc(status||"Lista de reposición")+' · '+date()+'</h3>'+
   (rows.length?table([...columns,""],rows.map((r,i)=>[...r.map(esc),'<button data-replenish="'+esc(shown[i].id)+'">Editar</button>'])):'<p>Sin artículos para reponer en esta selección.</p>')
  panel.querySelectorAll("[data-replenish]").forEach(b=>b.onclick=()=>{edit=b.dataset.replenish;tab="Productos";render();window.scrollTo(0,0)})
  $("stock-csv").onclick=()=>download("reposicion-"+date()+".csv","\uFEFF"+[columns,...rows].map(r=>r.map(csv).join(";")).join("\r\n"),"text/csv;charset=utf-8")
 }
 panel.querySelectorAll("[data-filter]").forEach(b=>b.onclick=()=>{show(b.dataset.filter);$("restock").open=true})
 $("stock-print").onclick=()=>window.print()
 show("")
}
function productInfo(p,base){
 if(!tracksStock(p)){
  const details=(p.options?.length?p.options:[null]).map(o=>{
   const {cost}=saleLine(p,o,1)
   const price=o?.price??p.price
   return '<small>'+(o?esc(o.label)+' · ':'')+m(price)+' · Costo '+m(cost)+' · Ganancia '+m(price-cost)+'</small>'
  }).join("")
  return '<strong>Sin control de stock</strong>'+details
 }
 if(!p.options?.length){
  const {cost}=saleLine(p,null,1)
  return badge(p,base)+'<span class="price">'+m(p.price)+'</span><small>Stock: '+p.stock+' · Costo: '+m(cost)+'</small><small>Ganancia: '+m(p.price-cost)+' · '+pct(p.price-cost,cost)+' sobre costo</small>'
 }
 return (p.mode==="packs"?badge(p,base):"")+'<strong>'+esc(p.axis)+' · Stock total '+p.stock+'</strong>'+p.options.map(o=>{
  const {cost}=saleLine(p,o,1)
  return '<small>'+(p.mode==="variants"?badge(o,base)+' ':'')+esc(o.label)+' · '+m(o.price)+' · '+stockOf(p,o)+' disponibles<br>Costo '+m(cost)+' · Ganancia '+m(o.price-cost)+'</small>'
 }).join("")
}
function draftPrintCost(){
 return $("track-print")?.checked ? printCents($("print-cost").value) : 0
}
function optionsEditor(p){
 const templates=db.products.flatMap(x=>x.templates||[])
 const holder=$("options-editor")
 holder.innerHTML=`
 <details id="template-panel"><summary>Plantillas de producto</summary>
 <small>Copian categoría, opciones, costos y precios. Cada producto conserva su foto, nombre y stock.</small>
 <select id="template"><option value="">Elegí una plantilla</option>${templates.map((t,i)=>'<option value="'+i+'">'+esc(t.name)+'</option>').join("")}</select>
 <div class="drive-tools"><button type="button" id="apply-template">Usar plantilla</button><button type="button" id="edit-template">Editar plantilla</button>
 <button type="button" id="delete-template">Eliminar plantilla</button></div>
 <label>Guardar como plantilla al guardar el producto<input id="template-name" maxlength="80" placeholder="Nombre opcional"></label>
 <small>Para actualizar una plantilla, usá el mismo nombre. Los productos anteriores no cambian.</small></details>
 <label>¿Cómo vendés este producto?<select id="mode">
 <option value="simple">Por unidad</option><option value="variants">Con variantes</option><option value="packs">Por cantidad o promociones</option></select></label>
 <label class="stock-toggle"><input id="track-stock" type="checkbox" ${tracksStock(p)?"checked":""}>Controlar stock</label>
 <small id="tracking-info"></small>
 <div id="printing-field"><label class="stock-toggle"><input id="track-print" type="checkbox" ${p.printing?.enabled?"checked":""}>Contar imprimibles</label>
 <small>Sumá una tarjeta o etiqueta por unidad vendida, incluso sin stock. Si lo desactivás, pausás el conteo y el costo, y conservás los pendientes.</small>
 <div id="print-price"><label>Costo por imprimible ($)<input id="print-cost" type="text" inputmode="decimal" value="${printValue(p.printing?.unitCost)}"></label>
 <small>Se suma una vez por unidad. Dejalo en $0 si ya lo incluís en otro costo.</small></div></div>
 <div id="options-box"><label id="axis-label">¿Qué cambia?<input id="axis" list="axes" maxlength="60" placeholder="Talle, tamaño, modelo u otro"></label>
 <datalist id="axes"><option>Talle</option><option>Tamaño</option><option>Modelo</option><option>Color</option><option>Material</option></datalist>
 <p id="stock-note"></p><div id="option-list"></div><button type="button" id="add-option">+ Agregar opción</button></div>`
 const list=$("option-list"),mode=$("mode"),track=$("track-stock")
 const togglePrint=()=>{$("print-price").hidden=!$("track-print").checked}
 $("track-print").onchange=togglePrint
 togglePrint()
 const minimum=document.createElement("div")
 minimum.innerHTML=stockInput(p.stockLimit)
 const threshold=minimum.querySelector("input")
 $("stock").closest("label").after(minimum,$("options-box"))
 let current="simple",counter=0
 function tracking(){
  const enabled=track.checked
  $("tracking-info").textContent=enabled?"Desmarcá esta opción para vender sin cargar cantidades.":
   "Podés vender sin descontar unidades. Se conservan las cantidades anteriores. Si lo publicás, figurará disponible."
  $("stock").disabled=threshold.disabled=!enabled||current==="variants"
  $("stock").closest("label").hidden=minimum.hidden=$("stock").disabled
  for(const input of list.querySelectorAll(".stock-limit,.count")){
   input.disabled=!enabled
   input.closest("label").hidden=!enabled
   if(input.classList.contains("stock-limit"))input.closest("label").nextElementSibling.hidden=!enabled
  }
  $("stock-note").hidden=!enabled
 }
 track.onchange=tracking
 const rows=()=>[...list.children]
 function stock(){return current==="variants"?sum(rows(),r=>Number(r.querySelector(".count").value)):Number($("stock").value)}
 function add(o={}){
  const r=document.createElement("section"),i=++counter
  r.dataset.id=o.id||uid()
  const number=(label,k,v,step=".01",min=0)=>field(label,"opt-"+i+k,"number",v,'class="'+k+'" min="'+min+'" step="'+step+'"')
  r.innerHTML=(current==="variants"?field("Opción","opt-name"+i,"text",o.label||"",'class="label" maxlength="80" placeholder="Ej. 70×70"')+
   '<div class="grid">'+number("Costo ($)","base",(o.cost||0)/100)+number("Adicional ($)","plus",(o.extra||0)/100)+number("Stock","count",o.stock||0,1)+'</div>'+stockInput(o.stockLimit):
   number("Unidades por promoción","size",o.size??"",1,1))+
   number(current==="packs"?"Precio total de la promoción ($)":"Precio de venta ($)","amount",o.price==null?"":o.price/100)+
   '<p></p><button type="button">Quitar opción</button>'
  r.querySelector("button").onclick=()=>{
   if(rows().length===1)return aviso("Dejá al menos una opción o cambiá a venta por unidad.")
   if(Number(r.querySelector(".count")?.value)>0)return aviso("Redistribuí el stock de esta opción antes de quitarla.")
   r.remove();preview()
  }
  list.append(r);tracking();preview()
 }
 function read(r){
  const val=k=>r.querySelector("."+k).value,price=Math.round(Number(val("amount"))*100)
  if(current==="packs"){
   const size=Number(val("size"))
   return {id:r.dataset.id,size,label:size===1?"1 unidad":size+" unidades",price}
  }
  return {id:r.dataset.id,size:1,stockLimit:val("stock-limit")===""?null:Number(val("stock-limit")),label:val("label").trim(),price,stock:Number(val("count")),cost:Math.round(Number(val("base"))*100),extra:Math.round(Number(val("plus"))*100)}
 }
 function preview(){
  if(current==="simple")return
  $("stock-note").textContent=current==="variants"?"Stock distribuido: "+stock()+" unidades. Cada opción tiene su propio stock.":"Usá el costo y el stock por unidad. Todas las promociones descuentan del mismo stock."
  rows().forEach(r=>{
   const o=read(r),cost=((current==="packs"?num("cost")+num("extra"):o.cost+o.extra)+draftPrintCost())*o.size
   r.querySelector("p").textContent=Number.isFinite(cost)?"Costo total: "+m(cost)+" · Ganancia bruta: "+m(o.price-cost)+" · "+pct(o.price-cost,cost)+" sobre costo":costHint
  })
 }
 function display(kind,items,axis){
  current=mode.value=kind
  const variants=kind==="variants",simple=kind==="simple"
  for(const k of ["cost","extra","stock","price","markup"]){
   const hide=variants||(!simple&&["price","markup"].includes(k))
   $(k).disabled=hide;$(k).closest("label").hidden=hide
  }
  minimum.hidden=threshold.disabled=variants
  $("calc").hidden=!simple;$("options-box").hidden=simple
  $("axis-label").hidden=!variants;$("axis").required=variants;$("axis").value=axis||""
  list.replaceChildren()
  if(!simple)items.forEach(add)
  tracking()
 }
 function install(source,copy){
  const quantity=stock(),kind=source.mode||"simple"
  if(copy){
   $("cat-select").value=categoryList().includes(source.cat)?source.cat:""
   $("cat-select").onchange();$("cat").value=source.cat
   for(const k of ["price","extra","cost"])$(k).value=source[k]/100
   $("stock").value=quantity
  }
  threshold.value=source.stockLimit??""
  display(kind,(source.options||[]).map((o,i)=>copy?{...o,id:uid(),stock:i?0:quantity}:o),source.axis)
  if(copy)$("form").dispatchEvent(new Event("input"))
 }
 mode.onchange=async()=>{
  if(current!=="simple"&&!await confirmar("¿Reemplazar las opciones? Revisá costos y precios. El stock total se asignará a la primera opción.")){mode.value=current;return}
  const quantity=stock()
  if(current==="variants"){
   const first=read(rows()[0])
   for(const k of ["price","cost","extra"])$(k).value=first[k]/100
  }else if(current==="packs")$("price").value=(rows().map(read).find(o=>o.size===1)?.price||0)/100
  $("stock").value=quantity
  display(mode.value,[{stock:quantity,cost:num("cost"),extra:num("extra"),price:num("price"),size:1},{}],"")
  $("form").dispatchEvent(new Event("input"))
 }
 $("add-option").onclick=()=>add()
 $("form").addEventListener("input",preview)
 const selected=()=>templates[$("template").value]
 $("apply-template").onclick=async()=>{
  const t=selected()
  if(!t)return aviso("Elegí una plantilla.")
  if((edit||current!=="simple")&&!await confirmar("¿Aplicar la plantilla? Revisá los precios y distribuí el stock total entre las nuevas opciones."))return
  install(t,true);$("template-name").value=""
 }
 $("edit-template").onclick=async()=>{
  const t=selected()
  if(!t)return aviso("Elegí una plantilla.")
  if(!await confirmar("Se abrirá la plantilla y se descartará lo que no guardaste en el formulario. Los productos no cambiarán."))return
  edit=null;render()
  $("form").parentElement.hidden=false
  $("template-panel").open=true
  $("template").value=String(templates.indexOf(t))
  $("apply-template").click()
  $("template-name").value=t.name
  $("template-name").required=true
  track.closest("label").hidden=$("tracking-info").hidden=true
  $("form").querySelector("h2").textContent="Editar plantilla"
  $("form").querySelectorAll("#template-panel button,#template,#photo-fields,#printing-field").forEach(x=>x.hidden=true)
  $("name").closest("label").hidden=true;$("name").disabled=true
  $("template-name").closest("label").firstChild.textContent="Nombre de la plantilla"
  $("template-panel").querySelectorAll("small").forEach(x=>x.hidden=true)
  $("form").querySelector("button.primary").textContent="Guardar cambios en plantilla"
  $("form").insertAdjacentHTML("beforeend",'<button id="cancel-template" type="button">Cancelar</button>')
  $("cancel-template").onclick=()=>change("Productos")
  $("form").insertAdjacentHTML("afterbegin",'<small>El stock no se guarda en las plantillas. Los cambios solo se aplicarán a usos futuros.</small>')
  $("form").dataset.template=t.id
  refreshQuota()
 }
 $("delete-template").onclick=async()=>{
  const t=selected()
  if(!t||!await confirmar("¿Eliminar la plantilla "+t.name+"? Los productos guardados se conservan. Se descartarán cambios sin guardar del formulario."))return
  const n=structuredClone(db)
  for(const x of n.products)if(x.templates)x.templates=x.templates.filter(y=>y.id!==t.id)
  await save(n)
 }
 install(p,false)
 return async (row,n)=>{
  if(!track.checked)row.trackStock=false
  if(p.id===row.id && p.printing)row.printing=structuredClone(p.printing)
  const unitCost=draftPrintCost()
  if(!Number.isSafeInteger(unitCost))throw Error(costHint)
  setPrinting(row,$("track-print").checked,db,null,$("track-print").checked?unitCost:undefined)
  if(p.id===row.id&&p.stallStock)row.stallStock=structuredClone(p.stallStock)
  if(p.defaultStockLimit!=null)row.defaultStockLimit=p.defaultStockLimit
  if(current!=="variants"&&threshold.value!=="")row.stockLimit=Number(threshold.value)
  if(p.templates)row.templates=structuredClone(p.templates)
  if(current!=="simple"){
   const options=rows().map(read),axis=current==="packs"?"Presentación":$("axis").value.trim()
   if(!axis||options.some(o=>!o.label)||new Set(options.map(o=>o.label.toLowerCase())).size!==options.length)throw Error("Completá el tipo de variante y usá opciones distintas.")
   row.mode=current;row.options=options;row.axis=axis;row.stock=stock()
   row.price=Math.min(...options.map(o=>o.price))
   if(current==="variants"){row.cost=options[0].cost;row.extra=options[0].extra}
  }
  for(const x of [row,...(row.options||[])])for(const k of ["cost","extra","price","stock","size"])if(k in x&&(!Number.isSafeInteger(x[k])||x[k]<0))throw Error("Revisá los importes y cantidades.")
  if(!validCosts(row))throw Error("Revisá el costo total del producto.")
  if(p.id&&row.stock!==p.stock&&(p.mode||row.mode)&&!await confirmar("¿Cambiar el stock total de "+p.stock+" a "+row.stock+"?"))return false
  const name=$("template-name").value.trim()
  if($("form").dataset.template&&!name)throw Error("Ingresá el nombre de la plantilla.")
  if(name){
   const templateId=$("form").dataset.template
   const duplicate=templates.find(t=>t.name.toLowerCase()===name.toLowerCase())
   if(templateId&&duplicate&&duplicate.id!==templateId)throw Error("Ya existe otra plantilla con ese nombre.")
   const old=templateId?templates.find(t=>t.id===templateId):duplicate
   if(old&&!await confirmar("¿Actualizar la plantilla "+old.name+" para usos futuros?"))return false
   for(const x of [...n.products,row])if(x.templates&&old)x.templates=x.templates.filter(t=>t.id!==old.id)
   const {cat,cost,extra,price}=row
   const options=(row.options||[]).map(({id,stock,...rest})=>rest)
   const host=templateId?n.products.find(x=>x.id===db.products.find(y=>y.templates?.some(t=>t.id===templateId))?.id):row
   ;(host.templates??=[]).push({name,id:old?.id||uid(),cat,cost,extra,price,options,stockLimit:row.stockLimit??null,mode:current,axis:row.axis||""})
  }
  return true
 }
}
async function changePayment(snapshot, positions, pay) {
  if (!user || !split || busy || loading || tab !== "Historial" || db !== snapshot || locked()) return;
  if (offline || pending || !navigator.onLine) return aviso("Conectate y sincronizá las ventas pendientes antes de corregir el cobro.");
  if (staffChanged || remoteRevision > revision) return aviso("Hay cambios nuevos. Tocá Actualizar y revisá el cobro antes de corregirlo.");
  const owner = user.uid, start = revision;
  const current = () => user?.uid === owner && db === snapshot && revision === start;
  busy = true;
  $("view").inert = true;
  try {
    const lines = await correctPayment(businessRef(owner),snapshot.sales,positions,pay,start);
    if (!current()) return;
    if (!lines) {
      await load(user);
      if (user?.uid === owner) aviso("Se guardó la corrección. Actualizá con conexión para comprobar el último medio de pago.");
      return;
    }
    const sales = snapshot.sales.slice();
    positions.forEach((pos,i)=>{sales[pos]=lines[i];});
    db = {...snapshot, sales};
    revision = start + 1;
    await remember(owner);
    if (user?.uid !== owner) return;
    // Mantener visible el comprobante al dejar de coincidir con el medio anterior.
    if (historyFilter?.payment) historyFilter.payment = pay;
    render();
    aviso("Cobro corregido a " + pay + ". El total vendido y el stock siguen iguales.");
  } catch (error) {
    if (!current()) return;
    aviso(disconnected(error) ? "Se perdió la conexión. Actualizá el historial antes de volver a intentarlo." : messageFor(error));
    if (error.message === "conflict") await load(user);
  } finally {
    busy = false;
    $("view").inert = false;
    updateEventBar();
  }
}

async function chargeSale(lines, pay, packaging) {
  if (!user || locked() || busy || loading || tab !== "Vender") return;
  if (!payments.includes(pay) || !lines.length || !lines.every(validLine)) {
    return aviso("Revisá el medio de pago, la cantidad y los importes.");
  }
  const moment = fairMoment(db, saleMoment()), next = structuredClone(db), ticket = uid();
  const sales = lines.map((line, i) => ({
    ...line, id: uid(), ticket, ...(i || !packaging ? {} : {packaging}),
    pay, event: eventForSale(db.event, moment.date), ...moment
  }));
  try {
    applyTicket(new Map(next.products.map(p => [p.id, p])), sales, false);
  } catch (error) {
    return aviso(messageFor(error));
  }
  next.sales.push(...sales);
  return registerTicket(next, sales);
}

function showSales(view) {
  const available = activeProducts().filter(p => p.options?.length
    ? p.options.some(o => stockOf(p, o) > 0) : stockOf(p) > 0);
  const quick = salePrefs.quick;
  const mode = document.createElement("div");
  mode.id = "sale-mode";
  mode.setAttribute("role", "group");
  mode.setAttribute("aria-label", "Modo de venta");
  mode.innerHTML = `<button type="button" aria-pressed="${quick}" id="mode-quick">Venta rápida</button>
    <button type="button" aria-pressed="${!quick}" id="mode-full">Venta completa</button>`;
  mode.onclick = async e => {
    const button = e.target.closest("button");
    if (!button || busy || loading || button.getAttribute("aria-pressed") === "true") return;
    if (!quick && ($("basket")?.children.length || Number($("pack-used")?.value) > 0) &&
        !await confirmar("Al pasar a venta rápida se descartan el carrito y el embalaje sin cobrar. ¿Cambiar de modo?")) return;
    if (!mode.isConnected || busy || loading || locked()) return;
    salePrefs.setQuick(!quick);
    change("Vender");
  };
  if (!available.length) {
    view.innerHTML = "<section>No hay productos disponibles para vender. Revisá el stock libre y las cantidades asignadas en Puestos.</section>";
  } else if (quick) {
    quickSale(view, available, salePrefs, {
      money: m, escape: esc, photo: photoMarkup, connect: photoConnect, warn: aviso,
      sell: (line, pay) => chargeSale([line], pay)
    });
  } else {
    fullSale(available);
  }
  view.prepend(mode);
}

function fullSale(available) {
  const presets = [
    ...new Map(
      db.sales.filter((s) => s.packaging?.name).map((s) => [s.packaging.name, s.packaging]),
    ).values(),
  ];
  form(`
    <label>Artículo<select id="product"></select></label>
    <div id="sale-options" class="drive-tools"></div>
    <p id="line-info"></p>
    <div class="drive-tools">
      <button type="button" id="add-line">+ Agregar al carrito</button>
      <button type="button" id="back-products">Volver a productos</button>
    </div>
    <div id="basket"></div>
    <details id="packing">
      <summary>Bolsa o embalaje de esta venta (opcional)</summary>
      <label>Embalajes anteriores<select id="pack-preset"><option value="">Nuevo / sin embalaje</option>
        ${presets.map((x,i) => `<option value="${i}">${esc(x.name)}</option>`).join("")}
      </select></label>
      <label>Nombre<input id="pack-name" placeholder="Ej. Bolsa de papel" maxlength="100"></label>
      <label>Unidades por paquete<input id="pack-units" type="number" min="1" step="1" value="1"></label>
      <label>Precio del paquete ($)<input id="pack-price" type="number" min="0" step=".01" value="0"></label>
      <label>Cantidad utilizada en esta venta<input id="pack-used" type="number" min="0" step="1" value="0"></label>
      <p id="pack-unit"></p><small>No incluyas embalajes que ya forman parte del costo del producto.</small>
    </details>
    <p id="total"></p>`, () => {}, "Registrar venta");
  function pack() {
    const name = $("pack-name").value.trim(),
      units = Number($("pack-units").value),
      price = num("pack-price"),
      used = Number($("pack-used").value);
    if (!used) return { name: "", units: 1, price: 0, used: 0, total: 0 };
    if (
      !name ||
      !Number.isSafeInteger(units) ||
      units < 1 ||
      !Number.isSafeInteger(price) ||
      price < 0 ||
      !Number.isSafeInteger(used) ||
      used < 1
    )
      return null;
    const total = Math.round((price * used) / units);
    if (!Number.isSafeInteger(total)) return null;
    return { name, units, price, used, total };
  }
  $("pack-preset").onchange = () => {
    const p = presets[Number($("pack-preset").value)];
    if ($("pack-preset").value !== "" && p) {
      $("pack-name").value = p.name;
      $("pack-units").value = p.units;
      $("pack-price").value = p.price / 100;
      $("pack-used").value = 1;
    } else {
      $("pack-name").value = "";
      $("pack-units").value = 1;
      $("pack-price").value = 0;
      $("pack-used").value = 0;
    }
    total();
  };
  const formEl = $("form"), section = formEl.parentElement;
  section.id = "full-sale";
  section.setAttribute("aria-label", "Venta completa");
  const product = $("product"), submit = formEl.querySelector("button.primary");
  const basket = [], byId = new Map(available.map(p => [p.id, p]));
  const prefs = {pay: payments[0], category: "", search: ""};
  let selected = "", last = "";
  const get = () => byId.get(product.value);
  // Different packs use the same units. Each variant has its own inventory.
  const reserved = new Map();
  function remaining(p, o) {
    if (!tracksStock(p)) return Infinity;
    const item = p.mode === "variants" ? o : p;
    return Math.max(0,Math.floor((freeUnits(p, o) - (reserved.get(item) || 0)) / (o?.size || 1)));
  }
  function basketChanged() {
    reserved.clear();
    for (const l of basket) {
      const p = byId.get(l.pid);
      const item = p.mode === "variants" ? p.options.find(o => o.id === l.optionId) : p;
      reserved.set(item, (reserved.get(item) || 0) + unitsSold(l));
    }
    picker.update();
    for (const option of product.options) option.textContent = productLabel(byId.get(option.value));
    total();
  }
  function productLabel(p) {
    const label = p.name + " · " + priceOf(p);
    if (!tracksStock(p)) return label;
    const left = p.mode === "variants" ? sum(p.options, o => remaining(p, o)) : remaining(p);
    return label + " · stock " + left;
  }

  function jumpTo(target) {
    const head = section.querySelector(".quick-head");
    const offset = getComputedStyle(head).position === "sticky" ? head.offsetHeight : 0;
    target.style.scrollMarginTop = (offset + 12) + "px";
    target.scrollIntoView({block: "start"});
  }

  const picker = salePicker(section, available, prefs, {
    money: m, escape: esc, photo: photoMarkup, connect: photoConnect, remaining,
    pick(p) {
      product.value = p.id;
      formEl.dataset.dirty = "true";
      total();
      jumpTo(formEl);
    },
    onPayment() { formEl.dataset.dirty = "true"; },
    onQuantity() {
      formEl.dataset.dirty = "true";
      total();
    },
    onFilter(items) {
      const previous = product.value;
      product.replaceChildren(...items.map(p => new Option(productLabel(p), p.id)));
      if (items.some(p => p.id === previous)) product.value = previous;
      product.disabled = !items.length;
      total();
    },
  });
  $("see-basket").onclick = () => jumpTo($("basket"));
  $("back-products").onclick = () => jumpTo(section.querySelector(".quick-tools"));

  function line() {
    const p = get();
    if (!p) return null;
    const o = p.options?.find(x => x.id === selected);
    if (p.options?.length && !o) return null;
    return {...saleLine(p, o, Number($("qty").value)), max: remaining(p, o)};
  }
  function total() {
    const p = get();
    if (last !== product.value) {
      selected = "";
      last = product.value;
      section.querySelectorAll("[data-sale-id]").forEach(b =>
        b.setAttribute("aria-pressed", String(b.dataset.saleId === last)));
    }
    const options = $("sale-options");
    options.replaceChildren();
    if (p?.options?.length) {
      const text = document.createElement("strong");
      text.textContent = p.axis;
      options.append(text);
      for (const o of p.options) {
        const b = document.createElement("button"), left = remaining(p, o);
        b.type = "button";
        b.className = selected === o.id ? "primary" : "";
        b.setAttribute("aria-pressed", String(selected === o.id));
        b.textContent = o.label + " · " + m(o.price) + (left > 0 ? "" : " · Agotado");
        b.disabled = left <= 0;
        b.onclick = () => { formEl.dataset.dirty = "true"; selected = o.id; total(); };
        options.append(b);
      }
    }
    section.querySelector('label[for="qty"]').textContent = p?.mode === "packs" ? "Cantidad de packs" : "Cantidad";
    const l = line(), extra = pack()?.total || 0, units = Number($("pack-units").value);
    $("pack-unit").textContent = units > 0 ? "Costo por unidad: " + money(num("pack-price") / units / 100) : "Revisá la cantidad";
    $("add-line").disabled = !p;
    submit.disabled = !p && !basket.length;
    $("line-info").textContent = !p ? "Elegí un producto." : !l ? "Elegí una opción para continuar."
      : !validLine(l) ? "Revisá la cantidad." : l.qty > l.max ? "Stock insuficiente. Disponibles: " + l.max
      : (tracksStock(p) ? "Disponibles: " + l.max + " · " : "") + unitsSold(l) + " unidades · " + m(l.qty * l.price);
    const lines = basket.length ? basket : l && validLine(l) ? [l] : [];
    const cost = sum(lines, x => x.cost * x.qty) + extra, rev = sum(lines, x => x.price * x.qty);
    $("total").textContent = (basket.length ? "Total carrito: " : "Total: ") + m(rev) + " · Embalaje: " + m(extra)
      + " · Ganancia bruta: " + m(rev - cost) + " · " + pct(rev - cost, cost) + " sobre costo";
    $("basket").innerHTML = basket.length
      ? '<h3>Carrito</h3><small>Solo se cobran los artículos agregados. El embalaje se aplica una vez.</small>'
        + basket.map((x,i) => '<p>' + esc(titleOf(x)) + ' × ' + x.qty + ' · ' + m(x.qty * x.price)
          + ' <button type="button" data-remove="' + i + '">Quitar</button></p>').join("")
      : "";
    $("basket").querySelectorAll("button").forEach(b => b.onclick = () => {
      basket.splice(+b.dataset.remove, 1);
      basketChanged();
    });
    $("see-basket").hidden = !basket.length;
    $("see-basket").textContent = "Ver carrito · " + m(rev);
    submit.textContent = basket.length ? "Cobrar carrito · " + m(rev) : "Registrar venta";
  }
  function checked() {
    const l = line();
    if (!l || !validLine(l) || l.qty > l.max) {
      aviso(l ? "Revisá la cantidad, el importe y el stock disponible." : "Elegí una opción.");
      return;
    }
    delete l.max;
    return l;
  }
  $("add-line").onclick = () => {
    const l = checked();
    if (!l) return;
    formEl.dataset.dirty = "true";
    basket.push(l);
    picker.qty.value = 1;
    selected = "";
    basketChanged();
  };
  formEl.onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    if (basket.length && selected && !await confirmar("La opción seleccionada todavía no se agregó. ¿Cobrar solo los artículos del carrito?")) return;
    const packaging = pack();
    if (!packaging) return aviso("Revisá los datos del embalaje");
    const lines = basket.length ? basket : [checked()];
    if (!lines[0] || !formEl.isConnected) return;
    if (await chargeSale(lines, prefs.pay, packaging)) $("sale-mode")?.scrollIntoView({block:"start"});
  };
  formEl.oninput = e => { if (e.target !== product) total(); };
  product.onchange = total;
}
function stockEditor(view){
 const rows=stockList(db,defaultLimit()).sort((a,b)=>a.cat.localeCompare(b.cat,"es")||a.name.localeCompare(b.name,"es"))
 const categories=[...new Set(rows.map(row=>row.cat))]
 const photos=new Map(activeProducts().filter(p=>p.photo?.id).map(p=>[p.id,p]))
 const packs=new Set(activeProducts().filter(p=>p.mode==="packs").map(p=>p.id))
 const pending=new Map()
 const normalize=text=>text.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
 view.innerHTML=`<section id="stock-editor"><h2>Lista de stock</h2>
 <div class="grid"><label>Buscar producto o variante<input type="search" id="stock-search"></label>
 <label>Categoría<select id="stock-category"><option value="">Todas</option>${categories.map(cat=>'<option>'+esc(cat)+'</option>').join("")}</select></label></div>
 ${photos.size?'<button type="button" data-connect-drive>Conectar Drive para ver fotos</button>':""}
 <p>Ingresá el total de cada artículo, incluidas las unidades que están en los puestos.</p>
 ${activeProducts().some(p=>!tracksStock(p))?"<small>Los productos sin control de stock no aparecen en esta lista. Podés cambiarlo en Productos → Editar.</small>":""}<div id="stock-items"></div>
 <p id="stock-empty" hidden>Sin productos para mostrar.</p>
 <div class="stock-save"><button id="bulk-save" class="primary">Guardar cambios</button>
 <small id="bulk-status" role="status"></small></div></section>`
 const items=$("stock-items")
 let group,category
 rows.forEach((row,i)=>{
  if(row.cat!==category){
   category=row.cat
   group=document.createElement("section")
   group.innerHTML='<h3>'+esc(category)+'</h3>'
   items.append(group)
  }
  const label=document.createElement("label")
  label.className="stock-entry"
  const detail=row.variant||(packs.has(row.id)?"Unidades sueltas para todos los packs":"")
  const distribution=row.reserved?'<small>En puestos: '+row.reserved+' · '+(row.free<0?'Faltan '+(-row.free)+' para cubrir lo asignado':'Libres: '+row.free)+'</small>':''
  const thumb=photos.has(row.id)?'<span class="stock-thumb">'+photoMarkup(photos.get(row.id))+'</span>':""
  label.innerHTML='<span class="stock-product">'+thumb+'<span><strong>'+esc(row.name)+'</strong><small>'+esc(detail)+'</small>'+distribution+'</span></span>'+
   '<input type="number" inputmode="numeric" min="0" step="1" required value="'+esc(row.stock)+'">'
  const input=label.querySelector("input")
  input.oninput=()=>{
   if(input.value!==""&&input.valueAsNumber===row.stock)pending.delete(i)
   else pending.set(i,input)
   $("bulk-status").textContent=pending.size?pending.size+" por guardar":""
  }
  group.append(label)
 })
 if(photos.size)photoConnect(view)
 const labels=[...items.querySelectorAll("label")]
 function filter(){
  const query=normalize($("stock-search").value.trim()),cat=$("stock-category").value
  rows.forEach((row,i)=>{labels[i].hidden=!!cat&&cat!==row.cat||!normalize(row.name+" "+row.variant).includes(query)})
  for(const section of items.children)section.hidden=!section.querySelector("label:not([hidden])")
  $("stock-empty").hidden=labels.some(label=>!label.hidden)
 }
 $("stock-search").oninput=filter
 $("stock-category").onchange=filter
 filter()
 $("bulk-save").onclick=async()=>{
  if(busy)return
  if(!pending.size){$("bulk-status").textContent="El stock ya está al día.";return}
  const next=structuredClone(db)
  const products=new Map(next.products.map(p=>[p.id,p]))
  const changedVariants=new Set()
  for(const [i,input] of pending){
   const row=rows[i],qty=input.valueAsNumber
   if(!input.validity.valid||!Number.isSafeInteger(qty)||qty<0){
    $("stock-category").value="";$("stock-search").value="";filter()
    input.focus();$("bulk-status").textContent="Ingresá una cantidad entera de cero en adelante.";return
   }
   if(qty<row.reserved){
    $("stock-category").value="";$("stock-search").value="";filter()
    input.focus();$("bulk-status").textContent="Hay "+row.reserved+" unidades en puestos. Primero ajustá las cantidades en Puestos.";return
   }
   const p=products.get(row.id)
   if(p.mode==="variants"){
    const [,optionId]=JSON.parse(row.key)
    p.options.find(o=>o.id===optionId).stock=qty
    changedVariants.add(p)
   }else p.stock=qty
  }
  for(const p of changedVariants){
   p.stock=sum(p.options,o=>o.stock)
   if(!Number.isSafeInteger(p.stock)){aviso("Revisá el stock total de "+p.name);return}
  }
  const owner=user.uid
  items.inert=true
  try{
   if(await save(next)&&user?.uid===owner&&$("bulk-status"))$("bulk-status").textContent="Stock actualizado."
  }finally{items.inert=false}
 }
}
function activeProducts(state=db){return state.products.filter(p=>!p.trashed)}
async function toggleTrash(id,restore){
 if(busy||!user||locked())return
 const next=structuredClone(db),p=next.products.find(x=>x.id===id)
 if(!p||!!p.trashed!==restore)return
 const message=restore?
  '¿Restaurar «'+p.name+'» con su stock anterior? Podés volver a publicarlo desde Mi tienda online.':
  '¿Mover «'+p.name+'» a la papelera? Se retirará de ventas, reposición y tienda online. Se conservan las ventas anteriores, el stock y las fotos.'
 if(!await confirmar(message+'\n\nSe descartarán los cambios sin guardar del formulario.'))return
 if(restore)delete p.trashed
 else{
  p.trashed=true
  if(p.publicPhotoId===p.photo?.id&&p.publicPhotoId)p.cloudPhotoId=p.publicPhotoId
  delete p.publicPhotoId
 }
 edit=null
 await save(next,id)
}
function catalogPanel(v,base){
 const products=activeProducts(),trash=db.products.filter(p=>p.trashed)
 const removed=trash.map(p=>`<article class="product-card"><small>${esc(p.cat)}</small>
  <strong>${esc(p.name)}</strong><small>Stock guardado: ${p.stock}</small>
  <button type="button" data-restore="${esc(p.id)}">Restaurar</button></article>`).join("")
 if(removed){
  v.insertAdjacentHTML("beforeend",`<section><details id="trash"><summary>Papelera (${trash.length})</summary><p>Al restaurar, el producto vuelve al catálogo privado. Para mostrarlo al público, seleccionalo en Mi tienda online.</p><div class="product-grid">${removed}</div></details></section>`)
  v.querySelectorAll("[data-restore]").forEach(b=>b.onclick=()=>toggleTrash(b.dataset.restore,true))
 }
 const form=$("form"),editor=form.parentElement
 if(!products.length){
  editor.insertAdjacentHTML("afterend",'<section><h2>Catálogo</h2><p class="empty">No hay productos activos.</p></section>')
  return
 }
 editor.insertAdjacentHTML("afterend",`<section id="product-catalog" aria-label="Catálogo">
  <div class="catalog-heading"><h2>Catálogo</h2><button type="button" class="primary" id="new-product">+ Nuevo producto</button></div>
  ${productFilters(products,catalogPrefs,esc,true)}
  <div class="catalog-heading">
   <small id="catalog-count" role="status"></small>
   <button type="button" id="catalog-details"></button>
  </div>
  <div id="catalog-grid"></div>
  <p id="quick-empty" hidden>Sin resultados. Probá otra categoría o búsqueda.</p>
 </section>`)
 const panel=$("product-catalog"),grid=$("catalog-grid"),details=$("catalog-details")
 editor.hidden=!edit
 const heading=document.createElement("div")
 heading.className="catalog-heading"
 heading.innerHTML='<button type="button" id="back-catalog">Volver al catálogo</button>'
 heading.prepend(form.querySelector("h2"))
 form.prepend(heading)
 $("back-catalog").onclick=()=>openProduct(null,true)
 async function openProduct(id,close=false){
  if(busy||loading||!panel.isConnected)return
  if(close||edit!==id||form.dataset.template){
   if(form.dataset.dirty&&!await confirmar("¿Descartar los cambios sin guardar?"))return
   if(!panel.isConnected||busy||loading||locked())return
   edit=id
   render()
  }
  if(close){
   $("product-catalog").scrollIntoView({block:"start"})
   return
  }
  const section=$("form").parentElement
  section.hidden=false
  section.scrollIntoView({block:"start"})
 }
 $("new-product").onclick=()=>openProduct(null)
 function draw(){
  const expanded=catalogPrefs.details
  details.textContent=expanded?"Ver botones":"Ver detalles"
  grid.className=expanded?"product-grid":"quick-grid"
  grid.innerHTML=products.map(p=>expanded?`<article class="product-card">
   ${photoMarkup(p)}<small>${esc(p.cat||"General")}</small><strong>${esc(p.name)}</strong>${productInfo(p,base)}
   <div class="product-actions"><button type="button" data-edit="${esc(p.id)}">Editar</button>
   <button type="button" data-trash="${esc(p.id)}">Borrar</button></div></article>`:
   `<button type="button" data-edit="${esc(p.id)}">
    ${p.photo?.id?photoMarkup(p):""}<small>${esc(p.cat||"General")}</small>
    <strong>${esc(p.name)}</strong><span class="quick-price">${priceOf(p)}</span>
    <small>${tracksStock(p)?"Stock "+esc(p.stock):"Sin control de stock"}</small>
    <span class="catalog-edit">Editar</span>
   </button>`).join("")
  const cards=products.map((p,i)=>({p,button:grid.children[i]}))
  bindProductFilters(panel,catalogPrefs,cards,shown=>{
   $("catalog-count").textContent=shown.length+" de "+products.length+(products.length===1?" producto":" productos")
  })
 }
 grid.onclick=e=>{
  const button=e.target.closest("button")
  if(button?.dataset.edit)openProduct(button.dataset.edit)
  if(button?.dataset.trash)toggleTrash(button.dataset.trash,false)
 }
 details.onclick=()=>{
  catalogPrefs.details=!catalogPrefs.details
  draw()
  hydratePhotos(grid)
 }
 draw()
 photoConnect(v)
}
function render(savedStall){refreshStalls=null;syncStatus();updateEventBar(); $("brand").textContent=db.name+" · "+fairInfo(db.event).name;$("nav").innerHTML=["Inicio","Vender","Productos","Stock","Imprimibles","Historial","Gastos","Mi tienda online","Puestos","Configuración"].map(t=>'<button class="'+(t===tab?"primary":"")+'" data-tab="'+t+'" aria-current="'+(t===tab?'page':'false')+'">'+navIcon(t)+'<span>'+t+'</span></button>').join("");$("nav").querySelectorAll("button").forEach(b=>b.onclick=()=>change(b.dataset.tab));let v=$("view"); if(!user)return; subscriptionLabel(); $("nav").insertAdjacentHTML("beforeend",'<button id="refresh">Actualizar</button><button id="logout">Cerrar sesión</button>'); $("refresh").onclick=()=>{if(!busy)load(user)}; $("logout").onclick=logout;
if(locked()){const notice=document.createElement("section");notice.setAttribute("role","alert");notice.innerHTML="<h2>Suscripción no activa</h2><p>Tu cuenta está suspendida o vencida. Contactá al administrador para renovarla. Tus datos siguen guardados y podés consultar o exportar el historial.</p><button id='locked-backup'>Descargar respaldo</button>";if(!["Inicio","Historial"].includes(tab)){v.replaceChildren(notice);$("locked-backup").onclick=()=>download("feriaapp-respaldo.json",JSON.stringify(db,null,2),"application/json");return}if(tab==="Inicio"){v.replaceChildren(notice);$("locked-backup").onclick=()=>download("feriaapp-respaldo.json",JSON.stringify(db,null,2),"application/json");return}}
if(!locked()&&(!db.name.trim()||db.name==="Mi comercio")){
 $("nav").querySelectorAll("[data-tab]").forEach(b=>{b.disabled=true;b.hidden=true});
 form('<h2>¡Bienvenido a FeriaApp!</h2><p>Completá los datos de tu comercio. Podés cambiar el nombre y el WhatsApp en Configuración.</p>'+field("Nombre del local o emprendimiento","welcome-name","text","","maxlength=120 placeholder='Ej. Artesanías del Sol'")+phoneField("welcome-phone")+'<label>Feria, local o lugar de venta (opcional)<input id="welcome-event" maxlength="120" placeholder="Ej. Feria Plaza Martínez"></label><div id="fair-dates"></div>',()=>{const name=$("welcome-name").value.trim();if(!name||name==="Mi comercio"){aviso("Ingresá el nombre de tu emprendimiento.");return}let event;
 try { event=welcomeCalendar.read($("welcome-event").value.trim()); }
 catch(error){return aviso(error.message)}
 const phone=readPhone("welcome-phone")
 if(phone===null)return
 tab="Inicio";saveProfile(setFair({...db,name},event,welcomeCalendar.cutoff()),phone)},"Guardar y comenzar");
 const welcomeCalendar=calendar($("fair-dates"),date());
 return}
if(tab==="Imprimibles"){
  const owner=user, snapshot=db;
  const ready=(warn=true)=>{
    if(user!==owner || db!==snapshot || tab!=="Imprimibles" || locked())return false;
    if(offline || pending || !navigator.onLine){
      if(warn)aviso("Conectate y sincronizá las ventas antes de modificar los imprimibles.");
      return false;
    }
    if(staffChanged || remoteRevision>revision){
      if(warn)aviso("Hay ventas o cambios nuevos. Tocá Actualizar antes de modificar la lista.");
      return false;
    }
    return !warn || (!busy && !loading);
  };
  showPrinting(v,db,printPrefs,{esc,save,ready,download,csv,date,m,uid,currentDay,photo:photoMarkup,hydrate:hydratePhotos});
  return
}
if(tab==="Stock"){stockEditor(v);return}
if(tab==="Mi tienda online"){shopScreen();return}
if(tab==="Puestos"){
  const owner=user
  const readPhoto=async p=>{
    if(user!==owner||locked())throw Error("session")
    if(hasCopy(p)){
      try{return await privateImage(owner,p.id,p.photo.id)}
      catch(error){if(direct(p.photo.id)||!Drive.connected())throw error}
    }
    if(direct(p.photo.id)||user!==owner||!Drive.connected())throw Error("drive")
    return Drive.imageURL(p.photo.id)
  }
  refreshStalls = stallsScreen(v, {ref:businessRef(user.uid), state:db, sub, split, online:navigator.onLine && !offline && !pending,
    email:user.email, revision, esc, money:m, stockRows:()=>stockList(db,defaultLimit()),
    readPhoto, photoConnect, shop:shopReady ? shop : undefined, savedStall, saveAssignment:(next,assignment)=>save(next,null,assignment), cancelAssignment:()=>change("Puestos")});
  return
}
if(tab==="Inicio"){const today=currentDay();let sales=db.sales.filter(s=>s.date===today),ex=db.expenses.flatMap(portions).filter(s=>s.date===today),rev=sum(sales,s=>s.price*s.qty),cost=sum(sales,s=>saleCost(s)),expenses=sum(ex,s=>s.amount);let groups={};db.sales.forEach(s=>{let g=groups[JSON.stringify([s.pid,s.optionLabel||""])]||(groups[JSON.stringify([s.pid,s.optionLabel||""])]={name:titleOf(s),qty:0,profit:0,cost:0});g.qty+=unitsSold(s);g.cost+=saleCost(s);g.profit+=(s.price*s.qty-saleCost(s))});v.innerHTML='<h2>'+ (fairCutoff(db) ? 'Jornada del '+shortDate(today) : 'Hoy · '+today) +'</h2><div class="grid">'+tile("Ingresos",m(rev))+tile("Costo vendido",m(cost))+tile("Ganancia bruta",m(rev-cost))+tile("Ganancia sobre costo",pct(rev-cost,cost))+tile("Gastos",m(expenses))+tile("Resultado",m(rev-cost-expenses))+tile("Resultado sobre costos y gastos",pct(rev-cost-expenses,cost+expenses))+tile("Unidades",sum(sales,unitsSold))+'</div><section id="inventory"></section><section><h2>Cobros de la jornada</h2>'+table(["Medio","Total"],payments.map(p=>[p,m(sum(sales.filter(s=>s.pay===p),s=>s.price*s.qty))]))+'</section><section><h2>Ventas por categoría · Jornada</h2>'+categoryReport(sales)+'</section><section><h2>Ventas por categoría · Histórico</h2>'+categoryReport(db.sales)+'</section><section><h2>Productos más vendidos · Histórico</h2>'+table(["Artículo","Unidades","Ganancia bruta","% sobre costo"],Object.values(groups).sort((a,b)=>b.qty-a.qty).map(g=>[esc(g.name),g.qty,m(g.profit),pct(g.profit,g.cost)]))+'</section>';inventoryPanel();printReminder($("inventory"),printCounts(db),()=>change("Imprimibles"));return}
if(tab==="Productos"){const base=defaultLimit();let p=activeProducts().find(x=>x.id===edit)||{},draftPhoto=p.photo||null,localBlob=null,choosing=0;form('<h2>'+(edit?"Editar":"Nuevo")+' producto</h2>'+field("Nombre","name","text",p.name)+('<label>Categoría<select id="cat-select">'+categoryList().map(c=>'<option value="'+esc(c)+'" '+(c===(p.cat||"General")?"selected":"")+'>'+esc(c)+'</option>').join("")+'<option value="">＋ Agregar nueva categoría</option></select></label><label id="cat-new-label" hidden>Nueva categoría<input id="cat" maxlength="100" placeholder="Ej. Abanicos" value="'+esc(p.cat||"General")+'"></label>')+'<div id="options-editor"></div>'+field("Costo unitario ($)" ,"cost","number",(p.cost||0)/100,'min="0" step=".01"')+field("Costo adicional ($)","extra","number",(p.extra||0)/100,'min="0" step=".01"')+field("Precio de venta ($)","price","number",(p.price||0)/100,'min="0" step=".01"')+field(p.stallStock?"Stock total, incluidos los puestos":"Stock disponible","stock","number",p.stock||0,'min="0" step="1"')+photoFields+'<label>Ganancia deseada sobre costo (%)<input id="markup" type="number" step="any" min="-100" placeholder="Ej. 300"></label><p id="calc"></p>',async()=>{if(busy||loading||$("photo-fields").disabled||$("pick-photo").disabled)return;const owner=user;let row={id:edit||uid(),name:$("form").dataset.template||$("name").value.trim(),cat:$("cat").value.trim(),cost:num("cost"),extra:num("extra"),price:num("price"),stock:Number($("stock").value)};if(!row.name||!row.cat){aviso("Ingresá nombre y categoría");return}row.cat=categoryList().find(c=>c.toLocaleLowerCase("es")===row.cat.toLocaleLowerCase("es"))||row.cat;if(localBlob)row.photoUpload=nextPhoto(p.photo?.id);
 if(draftPhoto){row.photo=draftPhoto;if(p.publicPhotoId===draftPhoto.id)row.publicPhotoId=p.publicPhotoId;if(p.cloudPhotoId===draftPhoto.id)row.cloudPhotoId=p.cloudPhotoId;}let n=structuredClone(db);try{if(!await applyOptions(row,n))return}catch(e){aviso(e.message);return}if($("form").dataset.template){await save(n);return}n.products=n.products.filter(x=>x.id!==row.id).concat(row);
 const editing=edit
 edit=null
 if(await save(n)){
  retries.delete(p.photoUpload)
  if(localBlob&&owner===user){
   retries.set(row.photoUpload,localBlob)
   await finishDirect(owner,row)
  }else{
   if(owner&&row.photo?.id&&!direct(row.photo.id)&&!hasCopy(row))await storeProductPhoto(owner,row)
   if(owner===user&&tab==="Productos"&&!edit&&row.photo?.id&&row.photo.id!==p.photo?.id&&shop?.published){
    photoResult(row,"Foto vinculada.")
   }
  }
  if(owner===user&&tab==="Productos"&&!edit&&$("form")?.parentElement.hidden){
   $("product-catalog")?.scrollIntoView({block:"start"})
  }
 }else if(photoForm.isConnected)edit=editing},"Guardar producto");$("cat-select").onchange=()=>{const c=$("cat-select").value;$("cat-new-label").hidden=!!c;$("cat").value=c;$("cat").required=!c;if(!c)$("cat").focus()};function calc(source){const c=num("cost")+num("extra")+draftPrintCost();if(!Number.isFinite(c)){$("calc").textContent=costHint;return}if(source==="markup"&&c>0&&$("markup").value!==""&&$("markup").validity.valid){const target=Math.round(c*(1+Number($("markup").value)/100));if(Number.isSafeInteger(target)&&target>=0)$("price").value=target/100}const p=num("price"),g=p-c;if(source!=="markup")$("markup").value=c>0?String(Number((g/c*100).toFixed(6))):"";$("calc").textContent="Costo total: "+m(c)+" · Ganancia unitaria: "+m(g)+" · Ganancia sobre costo: "+pct(g,c)+" · Margen sobre venta: "+pct(g,p)}$("form").oninput=e=>calc(e.target.id);
 const applyOptions=optionsEditor(p),photoForm=$("form")
 calc()
 function showDraft(){
  if(!photoForm.isConnected)return
  $("photo-preview").innerHTML=draftPhoto?photoMarkup({...p,photo:draftPhoto}):""
  $("remove-photo").hidden=!draftPhoto
  $("photo-status").textContent=draftPhoto?draftPhoto.name:"Sin foto"
  hydratePhotos($("photo-preview"))
 }
 function cancelDrive(){
  choosing++
  if($("pick-photo").disabled){Drive.clearDrive();$("pick-photo").disabled=false}
  refreshQuota()
 }
 showDraft()
 if(p.photoUpload)$("photo-status").textContent="La última subida quedó pendiente. Volvé a elegir la foto."
 localPicker(photoForm,blob=>{
  cancelDrive()
  draftPhoto=p.photo||null
  localBlob=blob
 },refreshQuota)
 Drive.prepare().catch(()=>{})
 $("pick-photo").onclick=async()=>{
  const btn=$("pick-photo"),owner=user,selection=++choosing
  const same=()=>selection===choosing&&photoForm.isConnected&&user===owner&&!locked()
  btn.disabled=true
  refreshQuota()
  $("photo-status").textContent="Esperando a Google Drive… También podés elegir una foto del dispositivo."
  try{
   const photo=await Drive.selectPhoto()
   if(!same())return
   if(!photo){$("photo-status").textContent="Se conservó la selección anterior.";return}
   await Drive.imageURL(photo.id)
   if(!same())return
   draftPhoto=photo
   localBlob=null
   photoForm.dataset.dirty="true"
   showDraft()
   hydratePhotos(v)
  }catch(e){if(same())$("photo-status").textContent=e.message}
  finally{if(same()){btn.disabled=false;refreshQuota()}}
 }
 $("remove-photo").onclick=()=>{
  cancelDrive()
  localBlob=null
  draftPhoto=null
  photoForm.dataset.dirty="true"
  showDraft()
 }
 catalogPanel(v,base);mountQuota(v)
 const waiting=!edit&&activeProducts().find(x=>x.photoUpload&&retries.has(x.photoUpload))
 if(waiting)photoResult(waiting,"Foto pendiente para "+waiting.name+".",true)
 return}
if(tab==="Vender"){showSales(v);return}
if(tab==="Historial"){
 historyFilter ??= historySelection(currentDay());
 showHistory(v, db, historyFilter, {esc, m, table, tile, saleCost, unitsSold, saleCategory, titleOf, pct, download, csv,
   changePayment:split && !locked() ? changePayment : null});
 return
}
if(tab==="Gastos"){
 showExpenses(v, db, saleMoment, {form, field, esc, table, m, num, uid, save, aviso});
 return
}

const activeFair = fairInfo(db.event);
form('<h2>Configuración</h2>'+field("Nombre de la tienda","business","text",db.name,'maxlength="120"')+phoneField("settings-phone")+field("Feria, evento o sucursal actual","event","text",activeFair.name,'maxlength="120"')+'<div id="fair-dates"></div><h3>Stock mínimo general</h3>'+(db.products.length?stockInput(defaultLimit(),true):'<small>El aviso inicial es de 3 unidades. Podés cambiarlo al cargar tu primer producto y ajustar el valor general después.</small>'),async()=>{
 let next=structuredClone(db)
 const input=$("business"),name=input.value.trim(),renamed=name!==db.name
 if(!name||name==="Mi comercio"||(renamed&&name.length>120)){
  input.setCustomValidity("Ingresá un nombre de tienda de hasta 120 caracteres, distinto de Mi comercio.")
  input.reportValidity()
  return
 }
 next.name=name;
 try { next=setFair(next,settingsCalendar.read($("event").value.trim()),settingsCalendar.cutoff()); }
 catch(error){ return aviso(error.message); }
 if(next.products.length){
  const host=next.products.find(p=>p.defaultStockLimit!=null)||next.products[0]
  const limit=Number($("stock-default").value)
  if(limit!==defaultLimit())host.defaultStockLimit=limit
 }
 const owner=user?.uid
 const phone=readPhone("settings-phone")
 if(phone===null)return
 const changed=phone!==(shop?.phone||"")
 if(await saveProfile(next,phone)&&user?.uid===owner){
  const status=$("settings-status")
  if(status)status.textContent=changed?"Configuración y WhatsApp guardados.":renamed?"Nombre de la tienda actualizado.":"Configuración guardada."
 }
},"Guardar cambios");
const settingsCalendar=calendar($("fair-dates"),date(),activeFair.days,activeFair.days.length>0,fairCutoff(db));
if(activeFair.days.length)$("fair-dates").insertAdjacentHTML("beforeend", "<small>Si cambiás el nombre del lugar o las fechas, se crea otra edición. Los movimientos anteriores se conservan.</small>");
$("business").oninput=e=>e.target.setCustomValidity("");v.insertAdjacentHTML("beforeend",'<p id="settings-status" role="status"></p>');showCopyPanel(v);offlineSettings(v);mountQuota(v);showInvitation(v,user.uid);deletionSection(v)}
async function deletionSection(v){
 const owner=user?.uid;if(!owner)return;
 v.insertAdjacentHTML("beforeend",'<section id="account-delete"><h2>Eliminar mi cuenta</h2><p id="delete-info" role="status">Consultando…</p><button type="button" id="delete-account" style="background:#fff;color:#a12626;border:1.5px solid #a12626" disabled>Solicitar eliminación de cuenta</button></section>');
 const info=$("delete-info"),btn=$("delete-account"),ref=doc(store,"deletionRequests",owner);
 const current=()=>user?.uid===owner&&btn.isConnected;
 let request=null;
 const paint=()=>{
  if(!current())return;
  if(request){
   const ms=request.requestedAt?.toMillis?.();
   info.textContent="Recibimos tu solicitud"+(ms?" el "+new Date(ms).toLocaleDateString("es-AR"):"")+". Vamos a eliminar tu cuenta y tus datos en un plazo máximo de 30 días. Hasta entonces podés seguir usando FeriaApp o cancelar la solicitud.";
   btn.textContent="Cancelar solicitud"
  }else{
   info.textContent="Podés pedir que eliminemos tu cuenta y todos tus datos: productos, ventas, gastos, fotos y tienda online. No se puede deshacer. Antes descargá tu respaldo.";
   btn.textContent="Solicitar eliminación de cuenta"
  }
  btn.disabled=false
 };
 try{const snap=await getDocFromServer(ref);request=snap.exists()?snap.data():null}
 catch(error){if(current())info.textContent="No se pudo consultar el estado de la solicitud. Revisá tu conexión y volvé a entrar a Configuración.";return}
 paint();
 btn.onclick=async()=>{
  if(!current()||btn.disabled)return;
  btn.disabled=true;
  try{
   if(request){
    if(!await confirmar("¿Cancelar la solicitud de eliminación? Tu cuenta se mantiene como está."))return paint();
    if(!current())return;
    await deleteDoc(ref);request=null
   }else{
    if(!await confirmar("¿Pedir la eliminación de tu cuenta y de todos tus datos (productos, ventas, gastos, fotos y tienda online)? No se puede deshacer."))return paint();
    if(!current())return;
    await setDoc(ref,{email:user.email,requestedAt:serverTimestamp(),status:"pending"});
    request=(await getDocFromServer(ref)).data()
   }
  }catch(error){aviso(error.code==="unavailable"?"No hay conexión. Intentá de nuevo cuando tengas internet.":"No se pudo completar la acción. Intentá de nuevo o escribinos por WhatsApp.")}
  paint()
 }
}
function csv(x){let s=String(x);if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}function download(name,data,type){let a=document.createElement("a");a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000) }
// El ingreso y el alta de un comercio son decisiones separadas. Firebase
// puede avisar el cambio de sesión antes de resolver la creación de cuenta.
let registrationUid = null;
function loginScreen() {
  $("event-bar").hidden = true;
  document.querySelector(".subscription-link").href = contractLink(new URLSearchParams(location.search).get("ref"));
  $("brand").textContent = "Acceso privado";
  $("nav").replaceChildren();
  $("view").innerHTML = `<section><h2>Ingresar a FeriaApp</h2>
    <form id="login">
      <label>Correo<input id="email" type="email" required autocomplete="email"></label>
      <label>Contraseña<input id="password" type="password" required minlength="6" autocomplete="current-password"></label>
      <button type="submit" class="primary">Ingresar</button>
      <button type="button" id="register">Crear cuenta gratis · 10 productos</button>
      <small>Sin vencimiento. Podés contratar un plan si necesitás más productos o vendedores.</small>
      <button type="button" id="reset">Recuperar contraseña</button>
    </form><p id="status" role="status"></p></section>`;
  const login = $("login"), status = $("status");
  const email = () => $("email").value.trim();
  async function act(fn) {
    if (login.inert) return;
    login.inert = true;
    try {
      status.textContent = "Conectando…";
      await fn();
      status.textContent = "";
    } catch (error) {
      const incorrect = "Revisá el correo y la contraseña. Si no tenés cuenta, tocá Crear cuenta.";
      status.textContent = ({
        "auth/invalid-credential":incorrect, "auth/user-not-found":incorrect,
        "auth/invalid-login-credentials":incorrect, "auth/wrong-password":incorrect,
        "auth/email-already-in-use":"Si ya tenés cuenta de vendedor o de comercio, tocá Ingresar o recuperá tu contraseña.",
        "auth/weak-password":"Elegí una contraseña de al menos seis caracteres.",
        "auth/invalid-email":"Revisá el correo ingresado.",
        "auth/too-many-requests":"Hubo muchos intentos. Esperá un momento y volvé a intentar.",
        "auth/network-request-failed":"Revisá tu conexión a internet y volvé a intentar."
      })[error.code] || "No se pudo completar la operación. Volvé a intentar.";
    } finally { login.inert = false; }
  }
  login.onsubmit = e => {
    e.preventDefault();
    act(() => signInWithEmailAndPassword(auth,email(),$("password").value));
  };
  $("register").onclick = () => {
    if (!login.reportValidity()) return;
    act(async () => {
      const signup = createUserWithEmailAndPassword(auth,email(),$("password").value);
      registrationUid = signup.then(account => account.user.uid, () => null);
      const account = await signup;
      rememberInvitation(account.user.uid);
      if (user?.uid === account.user.uid && sub) subscriptionLabel();
      try {
        await sendEmailVerification(account.user);
        aviso("Te enviamos un correo para verificar tu dirección.");
      } catch { aviso("Tu cuenta se creó, pero el correo de verificación no se pudo enviar."); }
    });
  };
  $("reset").onclick = () => {
    if ($("email").reportValidity()) act(async () => {
      await sendPasswordResetEmail(auth,email());
      aviso("Si existe la cuenta, revisá tu correo.");
    });
  };
}

function offerCommerce(u, current) {
  $("brand").textContent = "Acceso privado";
  $("view").innerHTML = `<section id="trial-offer">
    <h2>Todavía no tenés una cuenta de comercio</h2>
    <p>Ingresaste con <strong>${esc(u.email)}</strong></p>
    <p>Si sos vendedor, abrí el enlace del puesto que te pasó el titular.</p>
    <p>Si querés abrir tu propio comercio, el plan Gratis incluye hasta 10 productos sin vencimiento.</p>
    <div class="invite-actions">
      <button type="button" id="start-trial" class="primary">Crear comercio gratis</button>
      <button type="button" id="leave-trial">Salir sin crear comercio</button>
    </div>
  </section>`;
  $("leave-trial").onclick = logout;
  $("start-trial").onclick = () => {
    if (current() && !loading) load(u, u.uid);
  };
}
let loading = false;
function scheduleRetry(delay = 15000) {
  clearTimeout(retryTimer);
  if (!user || !navigator.onLine || locked() || (!offline && !pending)) return;
  retryTimer = setTimeout(() => {
    if (busy || loading || $("view").querySelector("form[data-dirty]")) {
      scheduleRetry();
      return;
    }
    load(user);
  }, delay);
}

function overlayPending(state, tickets) {
  const products = new Map(state.products.map(p => [p.id, p]));
  const known = new Set(state.sales.map(line => line.ticket));
  for (const lines of tickets) {
    if (known.has(lines[0].ticket)) continue;
    applyTicket(products, lines, true);
    state.sales.push(...lines);
  }
}

async function load(u, trialFor = null) {
  if (!u || auth.currentUser?.uid !== u.uid) return;
  const seq = ++epoch;
  const current = () => seq === epoch && auth.currentUser?.uid === u.uid;
  clearTimeout(retryTimer);
  clearTimeout(expiryTimer);
  if (stopSub) stopSub();
  stopSub = null;
  closeOrders();
  if (stopBusiness) stopBusiness();
  stopBusiness = null;
  remoteRevision = 0;
  loading = true;
  $("event-bar").hidden = true;
  $("nav").innerHTML = "";
  $("view").textContent = "Cargando datos de tu comercio…";
  let copy, subscription;
  const ref = businessRef(u.uid);
  const subscriptionRef = doc(store, "subscriptions", u.uid);
  try {
    copy = await readDevice(u.uid).catch(() => null);
    if (!current()) return;
    trusted = !!copy;
    pending = copy?.pending.length || 0;
    edit = null;
    shop = null;
    shopReady = false;
    if (!navigator.onLine) throw Object.assign(Error("offline"), {code: "unavailable"});
    let snapshot = await getDocFromServer(subscriptionRef);
    if (!snapshot.exists()) {
      const approvedUid = await trialFor;
      if (!current()) return;
      if (approvedUid !== u.uid) return offerCommerce(u, current);
      await runTransaction(store, async tx => {
        const previous = await tx.get(subscriptionRef);
        if (!current()) throw Error("session");
        // El alta y el correo para la bienvenida quedan juntos, incluso si
        // se cierra la pantalla antes de completar el nombre del comercio.
        if (!previous.exists()) tx.set(subscriptionRef, {createdAt: serverTimestamp(), email:u.email, plan:"gratis"});
      });
      snapshot = await getDocFromServer(subscriptionRef);
    }
    if (!current()) return;
    subscription = snapshot.data();
    sub = subscription;
    offline = false;
    if (trusted) await setDeviceAccess(u.uid, deviceAccess());
    let syncError;
    if (pending && !locked()) {
      $("view").textContent = "Sincronizando las ventas de este dispositivo…";
      for (const lines of copy.pending) {
        if (!current()) return;
        try { await commitTicket(ref, lines, true, updateCatalog); }
        catch (error) { syncError = error; break; }
      }
    }
    if (!locked() && (allowsStalls(sub.plan) || sub.plan === "basico")) {
      try { await receiveOrders(ref, current); }
      catch (error) {
        if (!current()) return;
        if (error.code !== "permission-denied") orderNotice = "Quedan ventas de puestos por procesar. Tocá Actualizar.";
      }
    }
    if (!current()) return;
    const root = await getDocFromServer(ref);
    if (!current()) return;
    const result = await openBusiness(ref, root, !locked(), initial, copy);
    if (!current()) return;
    split = result.split;
    revision = result.revision;
    db = result.state;
    if (trusted && split) {
      copy = await saveDevice(u.uid, deviceSnapshot());
      if (!current()) return;
      pending = copy?.pending.length || 0;
      if (pending) overlayPending(db, copy.pending);
    }
    try {
      const ss = await getDocFromServer(doc(store, "shops", u.uid));
      if (!current()) return;
      shopReady = true;
      shop = ss.data() || null;
    } catch (error) { console.warn("Tienda pendiente", error.code); }
    if (!current()) return;
    render();
    dailyBackup();
    watchSub(u);
    watchBusiness(ref, current);
    watchOrders(ref, current);
    if (result.migrationPending) aviso("La actualización de datos quedó pendiente. Podés seguir trabajando en línea. Se reintentará al abrir la cuenta.");
    if (syncError && pending && !disconnected(syncError)) {
      aviso("Quedaron ventas por sincronizar en el dispositivo. Usá Sincronizar cuando recuperes la conexión o el acceso a tu cuenta.");
    } else if (pending) scheduleRetry();
    updateDoc(subscriptionRef, {email: u.email, name: db.name, lastSeenAt: serverTimestamp()}).catch(() => {});
  } catch (error) {
    if (!current()) return;
    if (copy && disconnected(error)) {
      split = true;
      offline = true;
      sub = subscription || {blocked: copy.blocked, plan: copy.plan, trialUntil: {toMillis: () => copy.trialEndMs}, trial: copy.trial, paidUntil: {toMillis: () => copy.expires}};
      db = copy.state;
      revision = copy.revision;
      overlayPending(db, copy.pending);
      render();
      if (!locked()) scheduleExpiry(u);
      scheduleRetry();
      return;
    }
    $("view").textContent = disconnected(error) ?
      "Necesitás internet para abrir esta cuenta por primera vez en el dispositivo." :
      "No se pudieron cargar los datos de tu comercio. Volvé a intentar.";
    $("nav").innerHTML = '<button id="retry">Reintentar</button><button id="exit">Salir</button>';
    $("retry").onclick = () => load(u);
    $("exit").onclick = logout;
  } finally {
    if (current()) loading = false;
  }
}

async function logout() {
  if (busy || loading) return aviso("Hay una operación en curso. Intentá nuevamente cuando termine.");
  try {
    if (user && trusted) {
      if (pending) {
        if (!await confirmar("Hay ventas pendientes en este dispositivo. Para sincronizarlas, volvé a ingresar con esta misma cuenta. ¿Cerrar sesión?")) return;
      } else {
        await removeDevice(user.uid);
      }
    }
    await signOut(auth);
  } catch (e) {
    aviso(e.message === "pending" ? messageFor(e) : "No se pudo cerrar sesión. Volvé a intentar.");
  }
}

window.addEventListener("offline", () => { if (user) syncStatus(); });
window.addEventListener("online", () => {
  if (!user) return;
  syncStatus();
  if ($("retry")) load(user);
  else scheduleRetry(100);
});
$("view").addEventListener("input", e => {
  if (e.target.form && !e.target.closest("#shop-products .quick-tools")) e.target.form.dataset.dirty = "true";
});
$("header-logout").onclick = logout;
onAuthStateChanged(auth, u => {
  automatic=null;
  $("stock-notice")?.remove();
  $("print-dialog")?.close();
  Object.assign(printPrefs,{category:"",search:"",pending:null});
  Drive.clearDrive();
  clearPrivatePhotos();
  retries.clear();
  shop = null;
  shopReady = false;
  if (stopSub) stopSub();
  stopSub = null;
  closeOrders();
  if (stopBusiness) stopBusiness();
  stopBusiness = null;
  remoteRevision = 0;
  clearTimeout(expiryTimer);
  clearTimeout(retryTimer);
  $("header-logout").hidden = !u;
  $("sync-status").hidden = true;
  epoch++;
  user = u;
  salePrefs = u ? salePreferences(u.uid) : null;
  historyFilter = null;
  Object.assign(catalogPrefs, {category: "", search: "", details: false});
  db = initial();
  revision = pending = 0;
  sub = null;
  split = offline = trusted = loading = false;
  tab = "Inicio";
  if (u) {
    const signup = registrationUid;
    registrationUid = null;
    load(u, signup);
  } else loginScreen();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {
    console.warn("No se pudo preparar el inicio sin conexión.");
  });
}
