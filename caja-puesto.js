// El cierre solo lee los comprobantes del vendedor. La incorporación al
// historial privado del titular no genera otra venta ni cambia el importe.
import {collection,query,where,onSnapshot} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {payments, saleMoment} from "./ventas.js";
import {isCutoff, workMoment} from "./ferias.js";
import {staffStorage} from "./sin-conexion.js";

const $ = id => document.getElementById(id);
const countText = n => n === 1 ? "1 venta" : n + " ventas";
const receipt = (id, data) => ({id, pay:data.correctedPay ?? data.pay, amount:data.choice.price * data.qty});

export function day(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,10);
}

// Solo en dispositivos de confianza. Cada clave de IndexedDB ya separa
// vendedor, comercio y puesto. Se guardan únicamente id, medio e importe.
function remember(state, date, entries) {
  if (!state?.stall || state.until <= Date.now()) return;
  const today = day(), yesterday = day(-1);
  if (date !== today && date !== yesterday) return;
  const saved = state.cash || {};
  const byId = new Map((saved[date] || []).map(item => [item.id,item]));
  for (const item of entries) byId.set(item.id,item);
  state.cash = {[today]:saved[today] || [], [yesterday]:saved[yesterday] || []};
  state.cash[date] = [...byId.values()];
}

// Quitar de pendientes y guardar el importe en la misma transacción.
export function sentReceipt(state, row) {
  if (!state) return state;
  remember(state, row.data.date, [receipt(row.id,row.data)]);
  state.pending = state.pending.filter(r => r.id !== row.id);
  return state;
}

function totals(confirmed, pending) {
  const byId = new Map(confirmed.map(entry => [entry.id,entry]));
  let waiting = 0, waitingAmount = 0, review = false;
  for (const item of pending) {
    if (byId.has(item.id)) continue;
    byId.set(item.id,item);
    waiting++;
    waitingAmount += item.amount;
    review ||= item.rejected;
  }
  const groups = new Map(payments.map(pay => [pay,{count:0,sum:0}]));
  let sum = 0;
  for (const {pay,amount} of byId.values()) {
    const group = groups.get(pay);
    sum += amount;
    if (!group || amount < 0 || !Number.isSafeInteger(amount) || !Number.isSafeInteger(sum)) return null;
    group.count++;
    group.sum += amount;
  }
  return {sum, count:byId.size, groups, waiting, waitingAmount, review};
}

export function showCash(session, stallRef, money, initialDate) {
  const {cutoff} = session.stall;
  const night = isCutoff(cutoff);
  const currentDay = () => workMoment(saleMoment(),cutoff).date;
  const dialog = $("cash-report"), date = $("cash-date");
  const status = $("cash-status"), results = $("cash-results"), retry = $("cash-retry");
  const [seller,,stall] = session.key;
  const orders = collection(stallRef.parent.parent,"staffOrders");
  let stop, slow, generation = 0;
  $("cash-who").textContent = session.stall.name + " · " + session.stall.employee +
    (night ? " · Corte de jornada a las " + cutoff : "");
  $("cash-today").textContent = night ? "Jornada actual" : "Hoy";
  date.max = day();
  date.value = initialDate || currentDay();
  dialog.showModal();
  function clear() {
    generation++;
    clearTimeout(slow);
    stop?.();
    stop = null;
    session.updateCash = null;
    results.hidden = retry.hidden = true;
    $("cash-lines").replaceChildren();
    for (const id of ["cash-total","cash-count","cash-pending","cash-status"]) $(id).textContent = "";
  }
  function close() {
    clear();
    $("cash-who").textContent = "";
    date.onchange = $("cash-today").onclick = retry.onclick = null;
    dialog.onclose = session.hideCash = null;
    if (dialog.open) dialog.close();
  }
  session.hideCash = close;
  dialog.onclose = () => { if (!dialog.open) close(); };
  function consult() {
    clear();
    const token = generation, selected = date.value;
    const current = () => token === generation && dialog.open && session.stall;
    date.max = day();
    if (!selected || !date.validity.valid) {
      status.textContent = "Elegí una fecha hasta hoy.";
      return;
    }
    let confirmed = [], mode = "loading", local;
    function draw() {
      if (!current()) return;
      const online = session.online && navigator.onLine;
      const full = online && mode === "live";
      const cached = local?.stall && local.until > Date.now() ? local.cash?.[selected] || [] : [];
      const pending = (local?.pending || []).filter(({data}) =>
        data.date === selected && data.stall === stall && data.seller === seller
      ).map(({id,data}) => ({...receipt(id,data),rejected:session.rejected.has(id)}));
      const summary = totals(full ? confirmed : [...cached,...confirmed],pending);
      const loading = online && mode === "loading";
      retry.hidden = !online || mode !== "error";
      status.dataset.warn = String(!full && !loading);
      $("cash-pending").textContent = "";
      results.hidden = !summary || !local || loading || (!full && summary.count === 0);
      if (!summary) {
        status.textContent = "No se pudo calcular el importe. Revisá las ventas con el titular.";
        return;
      }
      if (loading || !local) {
        status.textContent = "Consultando tus ventas…";
        return;
      }
      const {sum,count,groups,waiting,waitingAmount,review} = summary;
      if (!full) {
        status.textContent = (online ? "No se pudo actualizar la caja. " : "Sin conexión. ") +
          (count ? "Solo se incluyen las ventas guardadas en este dispositivo. " : "No hay importes guardados para esta fecha. ") +
          "Volvé a consultar con señal antes de cerrar.";
      } else {
        status.textContent = count ? "Solo tus ventas de este puesto. Si usaste otro equipo, sincronizalo antes de cerrar." :
          "No registraste ventas en este puesto para esta fecha.";
      }
      if (results.hidden) return;
      $("cash-label").textContent = full ? "Total vendido" : "Total parcial";
      $("cash-total").textContent = money(sum);
      const displayDate = new Date(selected + "T12:00:00").toLocaleDateString("es-AR", {
        day:"numeric", month:"long", year:"numeric"
      });
      $("cash-count").textContent = countText(count) + (night ? " · Jornada del " : " · ") + displayDate;
      $("cash-lines").replaceChildren(...payments.map(pay => {
        const group = groups.get(pay);
        const row = document.createElement("div");
        row.className = "cash-line";
        row.dataset.pay = pay;
        const label = document.createElement("span"), value = document.createElement("strong");
        const small = document.createElement("small");
        small.textContent = countText(group.count);
        label.append(pay,small);
        value.textContent = money(group.sum);
        row.append(label,value);
        return row;
      }));
      if (waiting) {
        $("cash-pending").textContent = "El total incluye " + countText(waiting) +
          " sin enviar por " + money(waitingAmount) + ". " +
          (review ? "Revisá los envíos rechazados con el titular." : "Esperá a que se envíen antes de cerrar.");
      }
    }
    status.textContent = "Consultando tus ventas…";
    session.updateCash = (state, sent) => {
      local = state || {};
      // El aviso de escritura confirmada puede llegar antes que la consulta.
      if (sent?.data.date === selected && !confirmed.some(item => item.id === sent.id)) {
        confirmed.push(receipt(sent.id,sent.data));
      }
      draw();
    };
    staffStorage(session.key).then(state => {
      if (current() && !local) session.updateCash(state);
    }).catch(() => {
      if (current()) { clear(); status.textContent = "No se pudieron comprobar las ventas pendientes."; retry.hidden = false; }
    });
    if (!session.online || !navigator.onLine) return;
    slow = setTimeout(() => {
      if (current() && mode === "loading") { mode = "error"; draw(); }
    },8000);
    // La fecha de venta se conserva al sincronizar después de medianoche.
    const own = query(orders,where("seller","==",seller),where("stall","==",stall),where("date","==",selected));
    stop = onSnapshot(own,{includeMetadataChanges:true},snapshot => {
      if (!current()) return;
      if (snapshot.metadata.fromCache) {
        if (mode === "live") mode = "error";
        draw();
        return;
      }
      confirmed = snapshot.docs.filter(d => !d.metadata.hasPendingWrites).map(d => receipt(d.id,d.data()));
      mode = "live";
      draw();
      if (session.trusted && confirmed.length && (selected === day() || selected === day(-1))) {
        const entries = confirmed.slice();
        staffStorage(session.key, state => {
          if (current()) remember(state,selected,entries);
          return state;
        }).catch(() => {});
      }
    }, error => {
      if (!current()) return;
      if (error.code === "permission-denied") {
        clear();
        status.textContent = "No se pudo verificar tu acceso a la caja. Volvé a entrar al puesto.";
        return;
      }
      mode = "error";
      draw();
    });
  }
  date.onchange = retry.onclick = consult;
  $("cash-today").onclick = () => { date.value = currentDay(); consult(); };
  consult();
}
