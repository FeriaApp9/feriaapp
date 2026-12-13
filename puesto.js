import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {getAuth,onAuthStateChanged,signOut,createUserWithEmailAndPassword,signInWithEmailAndPassword,sendPasswordResetEmail,sendEmailVerification,reload} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {getFirestore,doc,onSnapshot,setDoc,getDocFromServer,serverTimestamp} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {quickSale,salePreferences} from "./ventas.js";
import {saleProducts} from "./menu-puesto.js";
import {staffStorage} from "./sin-conexion.js";
import {confirmar} from "./dialogos.js";

const app=initializeApp({apiKey:"AIzaSyByODhVj4S3qApKK1CwubCBcWHY3zoD4w4",authDomain:"feriapp-35fc3.firebaseapp.com",projectId:"feriapp-35fc3",storageBucket:"feriapp-35fc3.firebasestorage.app",messagingSenderId:"347087703924",appId:"1:347087703924:web:1bc1e5c40433334b77a621"},"puesto");
const auth = getAuth(app), store = getFirestore(app);
auth.languageCode = "es";
const $ = id => document.getElementById(id);
const money = value => (value / 100).toLocaleString("es-AR", {style:"currency",currency:"ARS"});
const escape = text => {
  const span = document.createElement("span");
  span.textContent = String(text);
  return span.innerHTML.replaceAll('"', "&quot;").replaceAll("'", "&#39;");
};
const day = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,10);
};
function note(text, warn = false) {
  $("message").dataset.warn = String(warn);
  $("message").textContent = text;
}
const [owner, stallId, extra] = location.hash.slice(1).split("/");
const valid = /^[a-zA-Z0-9_-]{1,128}$/.test(owner) && /^[a-f0-9-]{36}$/.test(stallId) && extra === undefined;
const stallRef = valid && doc(store, "businesses", owner, "stalls", stallId);
const ready = "serviceWorker" in navigator && navigator.serviceWorker.register("./sw.js").catch(() => null);
if (matchMedia("(prefers-color-scheme:dark)").matches) document.documentElement.dataset.theme = "dark";
window.addEventListener("hashchange", () => location.reload());

let active = null;
function current(session) {
  return session === active && session?.user.uid === auth.currentUser?.uid;
}
function message(error) {
  return ({
    "auth/too-many-requests":"Hubo muchos intentos. Esperá antes de volver a ingresar.",
    "auth/email-already-in-use":"Ya tenés una cuenta. Ingresá con tu contraseña o recuperala.",
    "auth/network-request-failed":"Comprobá tu conexión a internet.",
    "auth/weak-password":"Elegí una contraseña de al menos 6 caracteres.",
    "auth/invalid-email":"Revisá el correo ingresado."
  })[error.code] || "No pudimos completar el acceso. Revisá tu correo y contraseña.";
}

async function authenticate(task) {
  $("access").inert = $("verify").inert = true;
  try { await task(); }
  catch (e) { note(message(e),true); }
  finally { $("access").inert = $("verify").inert = false; }
}

$("login").onsubmit = event => {
  event.preventDefault();
  authenticate(() => signInWithEmailAndPassword(auth,$("email").value.trim(),$("password").value));
};
$("register").onclick = () => {
  if (!$("login").reportValidity()) return;
  authenticate(async () => {
    const {user} = await createUserWithEmailAndPassword(auth,$("email").value.trim(),$("password").value);
    await sendEmailVerification(user);
    note("Te enviamos un correo de verificación. Revisá también el correo no deseado.");
  });
};
$("reset").onclick = () => {
  if (!$("email").reportValidity()) return;
  authenticate(async () => {
    await sendPasswordResetEmail(auth,$("email").value.trim());
    note("Si existe la cuenta, vas a recibir un correo para recuperar la contraseña.");
  });
};
$("resend").onclick = () => authenticate(async () => {
  await sendEmailVerification(auth.currentUser);
  note("Te enviamos el enlace de verificación.");
});
$("verified").onclick = () => authenticate(async () => {
  const u = auth.currentUser;
  await reload(u);
  if (!u.emailVerified) return note("Todavía falta confirmar el correo.",true);
  await u.getIdToken(true);
  await start(u);
});

function resetView() {
  active?.stop?.();
  clearTimeout(active?.timer);
  clearTimeout(active?.expiry);
  active = null;
  $("identity").replaceChildren();
  $("view").replaceChildren();
  $("view").inert = false;
  $("pending-list").replaceChildren();
  $("outbox").hidden = $("device").hidden = $("access").hidden = $("verify").hidden = true;
  $("mail").textContent = "";
  $("password").value = "";
}

async function outbox(session) {
  const state = await staffStorage(session.key);
  const rows = state?.pending || [];
  if (!current(session)) return [];
  $("outbox").hidden = !rows.length;
  $("pending-count").textContent = rows.length === 1 ? "1 venta pendiente de envío" : rows.length + " ventas pendientes de envío";
  $("pending-list").replaceChildren(...rows.map(({data,id}) => {
    const li = document.createElement("li");
    li.textContent = [data.date, data.qty + " × " + data.name, data.choice.label,
      data.pay, money(data.choice.price * data.qty)].filter(Boolean).join(" · ");
    if (session.rejected.has(id)) {
      const resolve = document.createElement("button");
      resolve.type = "button";
      resolve.textContent = "Ya la registró el titular";
      resolve.onclick = async () => {
        if (!current(session) || session.sending) return;
        const ok = await confirmar("¿El titular ya registró esta venta por separado? Se quitará únicamente este envío pendiente del dispositivo.");
        if (!ok || !current(session) || session.sending || !session.rejected.has(id)) return;
        await staffStorage(session.key, s => s && {...s, pending:s.pending.filter(r => r.id !== id)});
        session.rejected.delete(id);
        await outbox(session);
        if (current(session)) note("Se quitó el envío pendiente que marcaste como resuelto.");
      };
      li.append(document.createElement("br"), resolve);
    }
    return li;
  }));
  return rows;
}

// Receipts are create-only. After a lost response the same seller can check
// the exact ID, so a retry cannot charge the item a second time.
async function send(session, row) {
  const ref = doc(store,"businesses",owner,"staffOrders",row.id);
  try {
    await setDoc(ref,{...row.data, pending:true, received:serverTimestamp()});
  } catch (e) {
    if (e.code !== "permission-denied") throw e;
    const previous = await getDocFromServer(ref).catch(() => null);
    if (!previous?.exists() || previous.data().seller !== session.user.uid) throw e;
  }
  session.rejected.delete(row.id);
  await staffStorage(session.key, s => s && {...s, pending:s.pending.filter(r => r.id !== row.id)});
}

async function flush(session) {
  if (!current(session) || session.sending || !navigator.onLine || !session.online) return;
  session.sending = true;
  clearTimeout(session.timer);
  let rejected = false;
  try {
    const rows = await outbox(session);
    for (const row of rows) {
      if (!current(session) || !navigator.onLine || !session.online) break;
      try { await send(session,row); }
      catch (e) {
        if (e.code !== "permission-denied") throw e;
        session.rejected.add(row.id);
        rejected = true;
      }
    }
    const pending = await outbox(session);
    if (!current(session)) return;
    if (rejected) {
      if (pending.some(p => !rows.some(r => r.id === p.id))) session.timer = setTimeout(() => flush(session), 200);
      $("outbox").open = true;
      note("Hay ventas sin enviar. Revisá con el titular si cambió el acceso, el producto o el precio.",true);
    } else if (pending.length) session.timer = setTimeout(() => flush(session),200);
    else if (rows.length) {
      const title = $("view").querySelector(".quick-toast strong");
      if (title) title.textContent = "Venta enviada al negocio";
      note("Ventas enviadas al negocio.");
    }
  } catch {
    if (current(session)) {
      note("Venta guardada en este dispositivo. Reintentaremos el envío.",true);
      session.timer = setTimeout(() => flush(session),10000);
    }
  } finally { session.sending = false; }
}

function display(session, stall) {
  if (!current(session)) return;
  session.stall = stall;
  $("identity").innerHTML = "<h1>" + escape(stall.name) + "</h1><small>" + escape(stall.employee) + "</small>";
  $("device").hidden = false;
  $("enable").textContent = session.trusted ? "Quitar copia del puesto" : "Activar en este dispositivo";
  const products = saleProducts(stall.menu);
  if (!products.length) {
    $("view").textContent = "El titular todavía no habilitó productos para este puesto.";
    return;
  }
  quickSale($("view"), products, session.prefs, {
    staff:true, money, escape, warn:text => note(text,true),
    sell:async (line, pay) => {
      if (!current(session) || session.stall !== stall || session.writing) return;
      if (line.qty > 99999) return note("La cantidad máxima por venta es 99.999.",true);
      if ((!session.online || !navigator.onLine) && !session.trusted) return note("Conectate a internet para registrar la venta.",true);
      const p = stall.menu[line.pid], option = line.optionId || "unit";
      const row = {id:crypto.randomUUID(), data:{
        seller:session.user.uid, stall:stallId, stallName:stall.name, employee:stall.employee,
        pid:line.pid, name:p.name, cat:p.cat, mode:p.mode, option, choice:p.choices[option],
        qty:line.qty, pay, date:day()
      }};
      session.writing = true;
      try {
        await staffStorage(session.key, state => ({...state, pending:[...(state?.pending || []), row]}));
      } catch {
        note("No se pudo guardar esta venta. Revisá el espacio del dispositivo.",true);
        return;
      } finally { session.writing = false; }
      if (!current(session)) return;
      await outbox(session);
      void flush(session);
      return session.online && navigator.onLine ? "sending" : "pending";
    }
  });
}

async function offlineView(session) {
  if (!current(session)) return;
  session.online = false;
  const cache = await staffStorage(session.key);
  if (!current(session) || session.online) return;
  clearTimeout(session.expiry);
  if (cache?.stall && cache.until > Date.now()) {
    session.trusted = true;
    if (!session.stall || session.stall.version !== cache.stall.version) display(session, cache.stall);
    session.expiry = setTimeout(() => offlineView(session), cache.until - Date.now() + 25);
    note("Sin conexión. Las ventas quedan pendientes en este dispositivo.");
  } else {
    session.stall = null;
    $("view").replaceChildren();
    $("device").hidden = true;
    note("Conectate para validar tu acceso al puesto.", true);
  }
}

async function start(user) {
  resetView();
  $("exit").hidden = !user;
  if (!valid) return note("Abrí el enlace completo que te compartió el titular del puesto.",true);
  if (!user) { $("access").hidden = false; return note(""); }
  if (!user.emailVerified) {
    $("mail").textContent = user.email;
    $("verify").hidden = false;
    return note("");
  }
  if (user.uid === owner) return note("Usá una cuenta de vendedor distinta de la del titular.",true);
  const session = active = {user, rejected:new Set(), key:[user.uid, owner, stallId], prefs:salePreferences(user.uid)};
  note("Comprobando tu acceso…");
  const cache = await staffStorage(session.key);
  if (!current(session)) return;
  session.trusted = !!cache?.stall;
  await outbox(session);
  if (!navigator.onLine) await offlineView(session);
  else session.expiry = setTimeout(() => {
    if (current(session) && !session.online) offlineView(session);
  }, 7000);
  if (!current(session)) return;
  session.stop = onSnapshot(stallRef,{includeMetadataChanges:true}, async snap => {
    if (!current(session)) return;
    if (snap.metadata.fromCache) {
      if (session.online) await offlineView(session);
      return;
    }
    if (!snap.exists()) return;
    clearTimeout(session.expiry);
    session.online = true;
    const stall = snap.data();
    if (session.trusted) {
      try { await cacheStall(session,stall); }
      catch { session.trusted = false; }
    }
    if (!current(session)) return;
    if (!session.online) return;
    if (session.stall?.version !== stall.version) display(session,stall);
    note("");
    void flush(session);
  }, async error => {
    if (!current(session)) return;
    if (error.code !== "permission-denied") return offlineView(session);
    session.online = false;
    session.stall = null;
    session.trusted = false;
    clearTimeout(session.expiry);
    $("view").replaceChildren();
    $("identity").replaceChildren();
    $("device").hidden = true;
    note("Puesto sin acceso. Verificá que usaste el correo autorizado y que el titular habilitó el puesto.",true);
    await cacheStall(session,null).catch(() => {});
  });
}

function cacheStall(session,stall) {
  return staffStorage(session.key, state => ({
    pending:state?.pending || [], stall, until:stall ? Date.now()+86400000 : 0
  }));
}
$("enable").onclick = async () => {
  const session = active;
  if (!session?.online || !session.stall || !navigator.onLine) return note("Conectate antes de cambiar esta opción.",true);
  if (!session.trusted && (!ready || !await ready ||
    !await Promise.race([navigator.serviceWorker.ready,new Promise(r => setTimeout(() => r(false),8000))]))) {
    return note("No se pudo preparar el inicio sin conexión. Volvé a intentarlo con señal.",true);
  }
  if (!current(session) || !session.online) return;
  try {
    await cacheStall(session,session.trusted ? null : session.stall);
    session.trusted = !session.trusted;
    $("enable").textContent = session.trusted ? "Quitar copia del puesto" : "Activar en este dispositivo";
    note(session.trusted ? "Puesto listo para vender sin señal durante 24 horas." : "Se quitó el catálogo de este dispositivo.");
  } catch { note("No se pudo guardar la copia del puesto.",true); }
};
$("exit").onclick = async () => {
  if (active) {
    const rows = await outbox(active);
    if (rows.length && !await confirmar("Hay ventas pendientes. Para enviarlas, volvé a abrir este enlace con la misma cuenta. ¿Salir?")) return;
    await cacheStall(active,null);
  }
  await signOut(auth);
};
$("retry").onclick = () => active?.online ? flush(active) : start(auth.currentUser);
window.addEventListener("offline", () => { if (active) offlineView(active); });
window.addEventListener("online", () => { if (auth.currentUser) start(auth.currentUser); });
onAuthStateChanged(auth, u => start(u).catch(() => note("Habilitá el almacenamiento del navegador para registrar ventas.",true)));
