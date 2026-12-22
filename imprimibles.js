// El historial de ventas es acumulativo y se sincroniza por posición. No se
// escribe un contador al vender. Así, un reintento de un ticket ya guardado
// tampoco suma otra copia. Las reposiciones con gasto se guardan juntas.
import {productFilters, bindProductFilters, validCosts} from "./ventas.js";
import {confirmar, aviso} from "./dialogos.js";
import {eventForSale, eventLabel, shortDate} from "./ferias.js";

export function printCounts(state) {
  const counts = new Map();
  let first = state.sales.length;
  for (const p of state.products) {
    const rule = p.printing;
    if (!rule || p.trashed) continue;
    counts.set(p.id, {p, qty:rule.balance});
    if (rule.enabled) first = Math.min(first, rule.from);
  }
  for (let i=first; i<state.sales.length; i++) {
    const line = state.sales[i], entry = counts.get(line.pid);
    if (entry?.p.printing.enabled && i >= entry.p.printing.from)
      entry.qty += line.qty * (line.packSize || 1);
  }
  return counts;
}

// El costo se conserva en pausa y nunca se aplica a ventas ya registradas.
export function setPrinting(p, enabled, state, counts, unitCost = p.printing?.unitCost || 0) {
  if (enabled !== !!p.printing?.enabled) {
    const balance = (counts || printCounts(state)).get(p.id)?.qty || 0;
    p.printing = {enabled, from:state.sales.length, balance};
  }
  if (!p.printing) return;
  if (unitCost) p.printing.unitCost = unitCost;
  else delete p.printing.unitCost;
  if (!enabled && !p.printing.balance && !unitCost) delete p.printing;
}

// Acepta punto o coma decimal en teclados móviles. No admite miles ambiguos.
export function printCents(value) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!match) return NaN;
  const cents = Number(match[1] + (match[2] || "").padEnd(2,"0"));
  return Number.isSafeInteger(cents) ? cents : NaN;
}
export const printValue = (cost=0) => String(Math.floor(cost/100))+(cost%100 ? ","+String(cost%100).padStart(2,"0") : "");
export const costHint = "Ingresá un costo desde 0 con hasta dos decimales, sin separador de miles.";
const total = rows => rows.reduce((sum, row) => sum + row.qty, 0);
const estimate = rows => rows.reduce((sum, {p,qty}) => sum + qty*(p.printing.unitCost || 0), 0);
const units = n => n.toLocaleString("es-AR");
const summary = n => n === 1 ? "1 imprimible pendiente" : units(n)+" imprimibles pendientes";

export function printReminder(root, counts, go) {
  const qty = total([...counts.values()]);
  if (!qty) return;
  root.insertAdjacentHTML("beforebegin",'<button id="print-reminder"><strong>'+summary(qty)+'</strong><span>Ver lista →</span></button>');
  root.previousElementSibling.onclick = go;
}

function quantity(entry, add, m, place) {
  const cost = add && entry.p.printing.unitCost;
  const modal = document.createElement("dialog");
  modal.id = "print-dialog";
  modal.setAttribute("aria-labelledby","print-title");
  modal.innerHTML = `
    <form>
      <h2 id="print-title">${add?"Sumar pendientes":"Ya imprimí"}</h2>
      <strong></strong>
      <small>${add?"Sumá los que necesitás por suciedad, rotura, pérdida u otro motivo.":"Descontá solo la cantidad que ya repusiste."}</small>
      <label>Cantidad<input id="print-qty" type="number" inputmode="numeric" required min="1" step="1" max="${add ? Number.MAX_SAFE_INTEGER-entry.qty : entry.qty}" value="${add?1:entry.qty}"></label>
      ${cost ? '<label class="print-charge"><input type="checkbox" id="print-expense"><span>Registrar también el gasto <b></b></span></label><small id="print-where"></small>' : ""}
      ${add ? "" : "<small>Solo cambia la cantidad pendiente. No genera un gasto.</small>"}
      <p aria-live="polite"></p>
      <div class="print-actions"><button type="button">Cancelar</button><button class="primary" type="submit">${add?"Sumar":"Descontar"}</button></div>
    </form>`;
  modal.querySelector("strong").textContent = entry.p.name;
  const input = modal.querySelector("input");
  const expense = modal.querySelector("#print-expense");
  if (expense) modal.querySelector("#print-where").textContent = m(cost)+" por unidad · "+eventLabel(place.event)+" · "+shortDate(place.date)+". Marcá solo si todavía no registraste ese gasto.";
  const form = modal.querySelector("form");
  input.oninput = () => {
    const diff = input.valueAsNumber * (add ? 1 : -1);
    if (expense) modal.querySelector("b").textContent = input.validity.valid && Number.isSafeInteger(cost*diff) ? "("+m(cost*diff)+")" : "";
    modal.querySelector("p").textContent = input.validity.valid && Number.isSafeInteger(diff)
      ? units(entry.qty)+" pendientes → "+units(entry.qty+diff)
      : add ? "Ingresá una cantidad entera positiva." : "Podés descontar de 1 a "+units(entry.qty)+".";
  };
  input.oninput();
  return new Promise(resolve => {
    let result = null;
    form.onsubmit = event => {
      event.preventDefault();
      if (!Number.isSafeInteger(input.valueAsNumber)) return;
      const delta = input.valueAsNumber * (add ? 1 : -1);
      const amount = expense?.checked ? cost*delta : 0;
      if (!Number.isSafeInteger(amount)) {
        modal.querySelector("p").textContent = "El importe es demasiado alto. Revisá la cantidad.";
        return;
      }
      result = {delta, amount};
      modal.close();
    };
    form.querySelector("button").onclick = () => modal.close();
    modal.onclose = () => {modal.remove(); resolve(result);};
    document.body.append(modal);
    modal.showModal();
    input.focus();
    input.select();
  });
}

export function showPrinting(root, state, prefs, {esc, save, ready, download, csv, date, photo, hydrate, m, uid, currentDay}) {
  const counts = printCounts(state);
  const all = state.products.filter(p=>!p.trashed)
    .sort((a,b)=>a.name.localeCompare(b.name,"es",{numeric:true,sensitivity:"base"}));
  const tracked = all.filter(p=>counts.has(p.id));
  const pending = tracked.filter(p=>counts.get(p.id).qty>0);
  const qty = total([...counts.values()]);
  const el = id => root.querySelector("#"+id);

  function commit(next, message) {
    if (!ready()) return;
    return save(next).then(ok=>{
      if (ok && el("print-status")) el("print-status").textContent = message;
    });
  }

  async function adjust(rows, add) {
    if (!ready() || !rows.length) return;
    const scope = el("print-list");
    el("print-status").textContent="";
    const day = currentDay(), place = {date:day, event:eventForSale(state.event, day)};
    let delta, amount = 0;
    if (rows.length === 1) {
      const change = await quantity(rows[0], add, m, place);
      if (!change) return;
      ({delta, amount} = change);
    } else if (!await confirmar("¿Descontar los "+units(total(rows))+" imprimibles de los "+rows.length+" productos que ves en esta lista? Solo cambia la cantidad pendiente. No se genera un gasto.")) return;
    if (!scope.isConnected || !ready()) return;
    const next = structuredClone(state), byId = new Map(next.products.map(p=>[p.id,p]));
    for (const {p,qty} of rows) {
      const product = byId.get(p.id), balance = qty + (delta ?? -qty);
      if (balance<0 || !Number.isSafeInteger(balance)) return aviso("Revisá la cantidad.");
      if (!product.printing.enabled && !balance && !product.printing.unitCost) delete product.printing;
      else Object.assign(product.printing, {balance, from:state.sales.length});
    }
    const num = Math.abs(delta ?? total(rows));
    const label = rows.length===1 ? rows[0].p.name : rows.length+" productos";
    if (amount) next.expenses.push({id:uid(), ...place, amount, category:"Imprimibles",
      name:"Reposición · "+label+" × "+units(num)});
    await commit(next, (add?"Sumaste ":"Descontaste ")+units(num)+" · "+label+(amount?" · Gasto registrado "+m(amount):""));
  }

  function choose() {
    if (!ready()) return;
    const filter = {category:"",search:""};
    const selected = new Set(all.filter(p=>p.printing?.enabled).map(p=>p.id));
    root.innerHTML = `<section id="print-list"><form id="print-selection">
      <h2>Productos y costos</h2>
      <p>Marcá los productos que llevan cartón, etiqueta o tarjeta. Cada unidad vendida usa un imprimible.</p>
      <small>El costo se suma al de cada unidad en las próximas ventas. Dejalo en $0 si ya lo incluís en otro costo. Desmarcar pausa el conteo y el costo, y conserva los pendientes.</small>
      ${productFilters(all,filter,esc)}
      <div class="print-actions"><button type="button" id="print-select">Marcar visibles</button>
        <button type="button" id="print-clear">Desmarcar visibles</button></div>
      <details class="print-bulk">
        <summary>Usar el mismo costo en varios productos</summary>
        <label>Costo por imprimible ($)<input type="text" inputmode="decimal" id="print-common" placeholder="Ej. 120,50"></label>
        <button type="button" id="print-apply"></button>
        <small role="status" id="print-applied"></small>
      </details>
      <div id="print-choices"></div><p id="quick-empty" hidden>Sin resultados.</p>
      <div class="print-save"><small role="status"></small><div class="print-actions">
        <button type="button" id="print-cancel">Cancelar</button>
        <button type="submit" id="print-save" class="primary">Guardar selección</button>
      </div></div>
    </form></section>`;
    const form = el("print-selection");
    const choices = el("print-choices");
    choices.innerHTML = all.map(p=>`<div class="print-choice"><label class="print-check"><input type="checkbox" value="${esc(p.id)}" ${selected.has(p.id)?"checked":""}>
      <span><strong>${esc(p.name)}</strong><small>${esc(p.cat||"General")}</small></span></label>
      <label class="print-rate">Costo c/u ($)<input type="text" inputmode="decimal" aria-label="Costo por imprimible de ${esc(p.name)}" value="${printValue(p.printing?.unitCost)}"></label></div>`).join("");
    const cards = all.map((p,i)=>{
      const button = choices.children[i];
      return {p,button,input:button.querySelector("input"),rate:button.querySelector(".print-rate input")};
    });
    const common = el("print-common"), apply = el("print-apply");
    const targets = () => cards.filter(c=>!c.button.hidden && c.input.checked);
    const changed = () => cards.filter(({p,input,rate})=>input.checked!==selected.has(p.id) ||
      (input.checked && printCents(rate.value)!==(p.printing?.unitCost || 0)));
    function status() {
      const n = changed().length;
      for (const {input,rate} of cards) if (rate.parentElement.hidden===input.checked) rate.parentElement.hidden = !input.checked;
      const count = targets().length;
      apply.disabled = !count;
      apply.textContent = "Aplicar a "+count+" marcados visibles";
      form.querySelector(".print-save small").textContent =
        cards.filter(c=>c.input.checked).length+" de "+all.length+" marcados"+(n?" · "+n+" cambios":"");
      el("print-save").disabled = !n && !common.value;
    }
    choices.oninput = () => {el("print-applied").textContent = ""; status();};
    common.oninput = () => {el("print-applied").textContent = ""; status();};
    common.onkeydown = event => {
      if (event.key==="Enter") {event.preventDefault(); apply.click();}
    };
    apply.onclick = () => {
      const cost = printCents(common.value);
      if (!Number.isFinite(cost)) return aviso(costHint);
      const visible = targets();
      for (const {rate} of visible) rate.value = printValue(cost);
      common.value = "";
      el("print-applied").textContent = m(cost)+" por unidad en "+visible.length+" productos. Revisá y guardá la selección.";
      status();
    };
    bindProductFilters(form,filter,cards,shown=>{
      status();
      for (const id of ["print-select","print-clear"]) {
        el(id).disabled = !shown.length;
        el(id).onclick = () => {
          for (const c of cards) if (!c.button.hidden) c.input.checked = id==="print-select";
          status();
        };
      }
    });
    el("print-cancel").onclick = list;
    form.onsubmit = async event=>{
      event.preventDefault();
      if (common.value) return aviso("Aplicá el costo a los marcados visibles o vaciá el importe antes de guardar.");
      const updates = changed();
      if (!ready() || !updates.length) return;
      if (updates.length>498) return aviso("Guardá la selección en grupos de hasta 498 cambios.");
      const invalid = updates.find(c=>c.input.checked && !Number.isFinite(printCents(c.rate.value)));
      if (invalid) return aviso(invalid.p.name+" · "+costHint);
      const next = structuredClone(state), byId = new Map(next.products.map(p=>[p.id,p]));
      for (const {p,input,rate} of updates) {
        const product = byId.get(p.id);
        setPrinting(product,input.checked,state,counts,input.checked?printCents(rate.value):undefined);
        if (!validCosts(product)) return aviso("Revisá el costo total de "+p.name+".");
      }
      Object.assign(prefs,{search:"",category:"",pending:false});
      await commit(next,"Selección guardada. Las ventas anteriores se mantienen sin cambios.");
    };
    el("print-list").scrollIntoView({block:"start"});
  }

  function list() {
    const only = prefs.pending ?? !!qty;
    const products = only ? pending : tracked;
    const rows = products.map(p=>counts.get(p.id));
    root.innerHTML = `<section id="print-list">
      <div class="print-head"><h2>Imprimibles</h2>
        <button type="button" id="print-config" ${!all.length?"disabled":""}>Productos y costos</button></div>
      <p id="print-status" role="status"></p>
      <div class="print-summary"><strong>${units(qty)}</strong><div><b>Por imprimir</b>
        <small>${pending.length===1?"1 producto":pending.length+" productos"} · Todas las ferias</small></div></div>
      ${!tracked.length?`<div class="print-empty"><h3>${all.length?"¿Qué productos llevan cartoncito?":"Primero agregá un producto"}</h3>
        <p>${all.length?"Tocá Productos y costos para empezar a contar las unidades que vendan vos y tus empleados.":"Después, activá Imprimibles para los artículos que necesiten etiquetas o tarjetas."}</p>
        <small>También podés sumar los que se ensucien o se rompan. Funciona sin controlar stock.</small></div>`:`
      <div class="print-switch"><button type="button" aria-pressed="${only}" id="print-pending">Pendientes (${pending.length})</button>
        <button type="button" aria-pressed="${!only}" id="print-all">Todos (${tracked.length})</button></div>
      ${productFilters(products,prefs,esc)}
      <div class="print-head"><small id="print-visible"></small><button type="button" id="print-csv">CSV para Excel</button></div>
      <div id="print-rows"></div><p id="quick-empty" hidden>${only&&!qty?"Estás al día. En Todos podés sumar reposiciones manuales.":"No hay productos para ese filtro."}</p>
      <button type="button" id="print-complete">Ya imprimí la lista visible</button>
      <small class="print-note">Las ventas de los puestos se suman al sincronizar. Si cambiaste un cartón por suciedad, rotura o pérdida, usá Sumar.</small>`}
      <small id="print-connection" ${ready(false)?"hidden":""}>Para guardar cambios, conectate y sincronizá las ventas.</small>
    </section>`;
    el("print-config").onclick=choose;
    if (!tracked.length) return;
    const show = value => {
      Object.assign(prefs,{pending:value, search:"", category:""});
      list();
    };
    el("print-pending").onclick=()=>show(true);
    el("print-all").onclick=()=>show(false);
    const box = el("print-rows");
    box.innerHTML = rows.map(({p,qty})=>`<article class="print-row">
      ${p.photo?.id?'<span class="print-thumb">'+photo(p)+'</span>':""}
      <div class="print-name"><strong>${esc(p.name)}</strong><small>${esc(p.cat||"General")}${p.printing.enabled?"":" · En pausa"}</small>
        ${p.printing.unitCost?`<small>${m(p.printing.unitCost)} c/u${qty?" · "+m(qty*p.printing.unitCost):""}</small>`:""}</div>
      <b class="print-count" data-zero="${!qty}">${units(qty)}</b>
      <div class="print-actions"><button type="button" data-add>+ Sumar</button>
      <button type="button" data-done ${!qty?"disabled":""}>Ya imprimí</button></div></article>`).join("");
    const cards = rows.map((row,i)=>{
      const button = box.children[i];
      button.querySelector("[data-add]").onclick=()=>adjust([row],true);
      button.querySelector("[data-done]").onclick=()=>adjust([row],false);
      return {p:row.p,button};
    });
    bindProductFilters(root,prefs,cards,shown=>{
      const visible = shown.map(p=>counts.get(p.id)).filter(r=>r.qty>0);
      const amount = estimate(visible);
      el("print-visible").textContent = units(total(visible))+" por imprimir en esta lista"+
        (amount?" · Estimado "+m(amount)+(visible.some(r=>!r.p.printing.unitCost)?" (solo con costo)":""):"");
      el("print-complete").hidden = visible.length<2;
      el("print-complete").onclick=()=>adjust(visible,false);
      el("print-csv").disabled = !visible.length;
      el("print-csv").onclick=()=>{
        const lines = [["Producto","Categoría","Por imprimir","Costo unitario","Reposición estimada"],
          ...visible.map(({p,qty})=>[p.name,p.cat||"General",qty,printValue(p.printing.unitCost),printValue(qty*(p.printing.unitCost||0))])];
        download("imprimibles-"+date()+".csv","\uFEFF"+lines.map(line=>line.map(csv).join(";")).join("\r\n"),"text/csv;charset=utf-8");
      };
    });
    hydrate(box);
  }
  list();
}
