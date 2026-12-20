import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {getAuth,onAuthStateChanged,signOut,createUserWithEmailAndPassword,signInWithEmailAndPassword,sendPasswordResetEmail,sendEmailVerification,reload} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {getFirestore,doc,onSnapshot,setDoc,getDocFromServer,serverTimestamp} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {quickSale,salePreferences,saleMoment} from "./ventas.js";
import {saleProducts,validPreview,publishedPhotos} from "./menu-puesto.js";
import {PHOTO_SERVICE} from "./fotos.js";
import {staffStorage} from "./sin-conexion.js";
import {confirmar} from "./dialogos.js";
import {isCutoff,shortDate,workMoment} from "./ferias.js";
import {sentReceipt,showCash} from "./caja-puesto.js";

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
  active?.hideCash?.();
  $("show-cash").hidden = true;
  active?.stop?.();
  active?.stopPictures?.();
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
  session.updateCash?.(state);
  $("outbox").hidden = !rows.length;
  $("pending-count").textContent = rows.length === 1 ? "1 venta pendiente de envío" : rows.length + " ventas pendientes de envío";
  $("pending-list").replaceChildren(...rows.map(({data,id}) => {
    const li = document.createElement("li");
    li.textContent = [data.calendarDate || data.date, data.time,
      data.calendarDate && "Jornada del " + shortDate(data.date), data.qty + " × " + data.name, data.choice.label,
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
    if (!previous?.exists() || previous.data().seller !== session.user.uid || previous.data().stall !== stallId) throw e;
    // Si se perdió la confirmación, el titular pudo corregir el cobro desde entonces.
    row = {id:row.id, data:previous.data()};
  }
  session.rejected.delete(row.id);
  const state = await staffStorage(session.key, s => sentReceipt(s,row));
  if (current(session)) session.updateCash?.(state,row);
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

// La vista de fotos está separada del botón de cobro. La URL se construye
// únicamente para un producto del puesto con foto pública vigente.
function showStallPictures(session, stall) {
  const root = $("view").querySelector("#quick-sale");
  if (!root) return;
  const hint = root.querySelector(".quick-hint"), initial = hint.textContent;
  const saleButtons = [...root.querySelectorAll("[data-quick-id]")];
  const tiles = new Map();
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.id = "seller-only-photos";
  toggle.textContent = "Con foto";
  root.querySelector(".quick-tools").append(toggle);
  const photos = document.createElement("div");
  photos.className = "seller-photos";
  const status = document.createElement("small");
  status.setAttribute("role","status");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Actualizar fotos";
  photos.append(status,retry);
  hint.before(photos);
  function filterPictures() {
    toggle.hidden = !tiles.size;
    const only = !!tiles.size && !!session.onlyPhotos;
    toggle.setAttribute("aria-pressed",String(only));
    let displayed = 0;
    for (const sale of saleButtons) {
      const tile = tiles.get(sale.dataset.quickId);
      sale.classList.toggle("seller-filtered",only && !tile);
      if (tile) tile.wrapper.hidden = sale.hidden;
      if (!sale.hidden && (!only || tile)) displayed++;
    }
    const empty = root.querySelector("#quick-empty");
    empty.hidden = displayed > 0;
    empty.textContent = only ? "No hay fotos para esta búsqueda. Desactivá Con foto para ver los demás productos." :
      "Sin resultados. Probá otra categoría o búsqueda.";
  }
  toggle.onclick = () => { session.onlyPhotos = !session.onlyPhotos; filterPictures(); };
  root.querySelector("#quick-search").addEventListener("input",filterPictures);
  root.querySelector(".quick-cats").addEventListener("click",filterPictures);
  const validView = () => current(session) && session.stall === stall && root.isConnected;
  let modal;
  function closeZoom() {
    if (modal) { modal.close(); modal.remove(); modal = null; }
  }
  function enlarge(img, name) {
    if (!validView() || !img.naturalWidth) return;
    closeZoom();
    const dialog = document.createElement("dialog");
    dialog.className = "seller-zoom";
    dialog.setAttribute("aria-label",name);
    const title = document.createElement("strong"), close = document.createElement("button");
    title.textContent = name;
    close.type = "button";
    close.textContent = "Cerrar foto";
    close.onclick = closeZoom;
    dialog.onclose = () => { dialog.remove(); if (modal === dialog) modal = null; };
    // Reutilizar el elemento cargado evita descargar de nuevo la foto pública.
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d").drawImage(img,0,0);
    dialog.append(title,canvas,close);
    root.append(dialog);
    modal = dialog;
    dialog.showModal();
  }
  function renderPictures(published) {
    if (!validView()) return;
    for (const sale of saleButtons) {
      const id = sale.dataset.quickId;
      const p = stall.menu[id];
      if (!p) continue;
      const remote = published.get(id);
      const preview = validPreview(p.preview) ? p.preview : "";
      const source = remote === undefined ? preview :
        PHOTO_SERVICE + "/foto/" + encodeURIComponent(owner) + "/" + encodeURIComponent(id) +
        (typeof remote === "string" ? "?v=" + encodeURIComponent(remote) : "");
      const old = tiles.get(id);
      if (old && old.source === source && old.remote === remote) continue;
      if (old) {
        closeZoom();
        old.wrapper.replaceWith(sale);
        tiles.delete(id);
      }
      if (!source) continue;
      const wrapper = document.createElement("div");
      wrapper.className = "seller-tile";
      const zoom = document.createElement("button");
      zoom.type = "button";
      zoom.className = "seller-preview";
      const picture = document.createElement("img");
      picture.loading = "lazy";
      picture.decoding = "async";
      picture.referrerPolicy = "no-referrer";
      picture.alt = "";
      const badge = document.createElement("span");
      badge.textContent = "Ampliar";
      zoom.append(picture,badge);
      sale.replaceWith(wrapper);
      wrapper.append(zoom,sale);
      const tile = {wrapper,source,remote};
      tiles.set(id,tile);
      let fallback = false;
      function load(src) {
        tile.retry = null;
        zoom.setAttribute("aria-label","Ampliar foto de " + p.name);
        zoom.onclick = () => enlarge(picture,p.name);
        badge.textContent = "Ampliar";
        picture.hidden = false;
        picture.src = src;
      }
      picture.onerror = () => {
        if (!validView() || !wrapper.isConnected) return;
        if (!fallback && preview && preview !== source) {
          fallback = true;
          load(preview);
          return;
        }
        picture.hidden = true;
        badge.textContent = "Reintentar foto";
        zoom.setAttribute("aria-label","Reintentar foto de " + p.name);
        tile.retry = zoom.onclick = () => { fallback = false; load(source); };
      };
      load(source);
    }
    filterPictures();
    hint.textContent = tiles.size ? "Tocá la foto para ampliarla. Para vender, tocá el nombre o el precio." : initial;
  }
  // Las miniaturas autorizadas por el titular también van en la copia local
  // del puesto. Las imágenes de la tienda se consultan solo con conexión.
  renderPictures(new Map());
  let stop;
  function describe(incident = "") {
    const count = tiles.size + " de " + saleButtons.length + " con foto";
    status.textContent = incident ? (tiles.size ? count + ". " : "") + incident :
      tiles.size ? count : "Sin fotos habilitadas. Pedile al titular que revise Puestos → Fotos del puesto → Compartir fotos.";
  }
  // Si la tienda aún no estaba publicada, Firestore termina la escucha.
  // Volver al puesto o pulsar Actualizar permite iniciarla de nuevo sin
  // reiniciar el cobro, la cantidad ni los filtros del vendedor.
  function listen() {
    if (!validView()) return;
    stop?.();
    stop = null;
    if (!session.online || !navigator.onLine) {
      retry.hidden = true;
      describe("Sin conexión. Solo se muestran las miniaturas guardadas.");
      return;
    }
    retry.hidden = false;
    status.textContent = "Buscando fotos…";
    stop = onSnapshot(doc(store,"shops",owner), {includeMetadataChanges:true}, snapshot => {
      if (!validView() || snapshot.metadata.fromCache) return;
      renderPictures(publishedPhotos(snapshot.data(),stall.menu));
      describe();
    }, error => {
      if (!validView()) return;
      stop = null;
      renderPictures(new Map());
      describe(error.code === "permission-denied" ? "" : "No se pudieron consultar las fotos. Volvé a intentar.");
    });
  }
  retry.onclick = () => {
    for (const tile of tiles.values()) tile.retry?.();
    listen();
  };
  function resume() {
    if (!document.hidden && !stop && session.online) listen();
  }
  document.addEventListener("visibilitychange",resume);
  listen();
  session.stopPictures = () => {
    document.removeEventListener("visibilitychange",resume);
    stop?.();
    closeZoom();
  };
}

$("show-cash").onclick = () => {
  if (active?.stall && current(active)) showCash(active,stallRef,money);
};

function display(session, stall) {
  if (!current(session)) return;
  session.stopPictures?.();
  session.stopPictures = null;
  session.stall = stall;
  $("show-cash").hidden = false;
  if (session.reopenCash) {
    showCash(session,stallRef,money,session.reopenCash);
    session.reopenCash = false;
  }
  $("identity").innerHTML = "<h1>" + escape(stall.name) + "</h1><small>" + escape(stall.employee) + "</small>";
  if (isCutoff(stall.cutoff)) {
    const schedule = document.createElement("small");
    schedule.textContent = "Jornada nocturna · Corte " + stall.cutoff;
    $("identity").append(schedule);
  }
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
        qty:line.qty, pay, ...workMoment(saleMoment(),stall.cutoff)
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
  // El vendedor necesita reconocer qué categorías le asignaron, incluso si
  // todos los productos del puesto pertenecen a una sola.
  $("view").querySelector("#quick-sale .quick-cats").hidden = false;
  showStallPictures(session,stall);
}

async function offlineView(session) {
  if (!current(session)) return;
  session.online = false;
  const cache = await staffStorage(session.key);
  if (!current(session) || session.online) return;
  clearTimeout(session.expiry);
  if (cache?.stall && cache.until > Date.now()) {
    session.trusted = true;
    session.updateCash?.(cache);
    if (!session.stall || session.stall.version !== cache.stall.version) display(session, cache.stall);
    session.expiry = setTimeout(() => offlineView(session), cache.until - Date.now() + 25);
    note("Sin conexión. Las ventas quedan pendientes en este dispositivo.");
  } else {
    session.hideCash?.();
    $("show-cash").hidden = true;
    session.stopPictures?.();
    session.stall = null;
    $("view").replaceChildren();
    $("device").hidden = true;
    note("Conectate para validar tu acceso al puesto.", true);
  }
}

async function start(user) {
  const reopenCash = active && active.user.uid === user?.uid && $("cash-report").open && $("cash-date").value;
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
  const session = active = {user, reopenCash, rejected:new Set(), key:[user.uid, owner, stallId], prefs:salePreferences(user.uid)};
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
    const reconnecting = !session.online;
    session.online = true;
    const stall = snap.data();
    if (session.trusted) {
      try { await cacheStall(session,stall); }
      catch { session.trusted = false; }
    }
    if (!current(session)) return;
    if (!session.online) return;
    if (reconnecting && $("cash-report").open && session.hideCash) {
      session.reopenCash = $("cash-date").value;
      session.hideCash();
    }
    if (reconnecting || session.stall?.version !== stall.version) display(session,stall);
    note("");
    void flush(session);
  }, async error => {
    if (!current(session)) return;
    if (error.code !== "permission-denied") return offlineView(session);
    session.online = false;
    session.hideCash?.();
    $("show-cash").hidden = true;
    session.stopPictures?.();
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
    pending:state?.pending || [], stall, until:stall ? Date.now()+86400000 : 0,
    ...(stall && state?.until > Date.now() && state.cash ? {cash:state.cash} : {})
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
