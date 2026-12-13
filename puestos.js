import {collection, doc, getDocsFromServer, runTransaction, updateDoc} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {address, allowsStalls, stallMenu} from "./menu-puesto.js";
import {checkSize} from "./datos.js";
import {confirmar} from "./dialogos.js";
import {tracksStock} from "./ventas.js";

export async function stallsScreen(view, {ref, state, sub, split, online, email, revision, esc, money, today}) {
  const root = document.createElement("div");
  root.id = "stalls";
  view.replaceChildren(root);
  const eligible = allowsStalls(sub?.plan);
  const available = state.products.filter(p => !p.trashed);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const host = document.createElement("div");
  const $ = selector => root.querySelector(selector);
  const intro = document.createElement("section");
  intro.innerHTML = `<div class="stall-heading"><h2>Mis puestos</h2>
    ${eligible && online && split ? '<button class="primary" id="add-stall" disabled>+ Nuevo puesto</button>' : ""}</div>
    <p>Cada vendedor usa su propio correo. Solo ve los artículos que elegís y sus precios. Todos los puestos descuentan del stock general.</p>
    <small>Con FeriaApp abierta y conectada, las ventas se incorporan automáticamente. Si cerrás la aplicación, se procesan cuando volvés a entrar.</small>
    <p><a href="./ayuda.html#puestos" target="_blank" rel="noopener">Cómo dar acceso a un vendedor</a></p>
    ${eligible ? "" : '<p>Disponible con Emprendedor y Profesional. <a href="./presentacion.html#contratar" target="_blank" rel="noopener">Ver planes</a></p>'}`;
  root.append(intro, status, host);
  if (!split || !online) {
    status.textContent = !split ? "Se necesita la actualización de datos para habilitar los puestos." :
      "Para administrar puestos, conectate y sincronizá tus ventas.";
    return;
  }
  const stalls = collection(ref, "stalls");
  let saving = false;
  function showError(error) {
    const messages = {
      conflict:"Hubo un cambio en otro dispositivo. Tocá Actualizar y revisá los datos.",
      size:"El catálogo del puesto es muy grande. Seleccioná menos productos.",
      self:"Usá el correo del empleado, distinto del dueño."
    };
    status.textContent = error.code === "permission-denied" ?
      "Revisá el plan y la publicación de las reglas de puestos en Firebase." :
      messages[error.message] || "No se completó la operación. Revisá la conexión y volvé a intentar.";
    status.scrollIntoView({block:"nearest"});
  }

  async function write(target, previous, value) {
    if (!root.isConnected || saving) return;
    saving = true;
    host.inert = true;
    try {
      if (value.email === email.toLowerCase()) throw Error("self");
      const data = {...value, version:crypto.randomUUID(), menu:stallMenu(available, value.selected)};
      checkSize(data);
      await runTransaction(ref.firestore, async tx => {
        const [business, stall] = await Promise.all([tx.get(ref), tx.get(target)]);
        if (business.data()?.revision !== revision || stall.data()?.version !== previous?.version) throw Error("conflict");
        tx.set(target, data);
      });
      await list();
      status.textContent = "Puesto guardado. Compartí el enlace con " + data.employee + ".";
      status.scrollIntoView({block:"nearest"});
    } catch (e) { showError(e); }
    finally { saving = false; host.inert = false; }
  }

  function editor(snapshot) {
    const current = snapshot?.data();
    const target = snapshot?.ref || doc(stalls, crypto.randomUUID());
    const selected = new Set(current?.selected || []);
    const groups = new Map();
    for (const p of available) {
      const cat = p.cat || "General";
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(p);
    }
    const categories = [...groups].sort(([a],[b]) => a.localeCompare(b, "es"));
    status.textContent = "";
    $("#add-stall").hidden = true;
    host.innerHTML = `<section><form id="stall-form">
      <h2>${current ? "Editar puesto" : "Nuevo puesto"}</h2>
      <label>Nombre del puesto<input name="stall" required maxlength="80" placeholder="Ej. Playa Norte" value="${esc(current?.name)}"></label>
      <div class="stall-pair">
        <label>Nombre del empleado<input name="employee" required maxlength="80" placeholder="Ej. Ana" value="${esc(current?.employee)}"></label>
        <label>Correo del empleado<input type="email" required name="email" maxlength="254" autocomplete="off" value="${esc(current?.email)}"></label>
      </div>
      <p>Solo este correo verificado podrá entrar al enlace. Si cambiás el correo, el acceso anterior deja de funcionar.</p>
      <h3>Productos del puesto</h3>
      <label class="stall-check"><input type="checkbox" name="all" ${current?.selected == null ? "checked" : ""}>Todo el catálogo, incluidos los productos nuevos</label>
      <small>El stock que figura acá solo lo ves vos. Las cantidades se comparten entre todos los puestos.</small>
      <div class="stall-catalog">${categories.map(([cat, rows]) => `
        <details open><summary>${esc(cat)} (${rows.length})</summary>
        <label class="stall-check"><input type="checkbox" data-category>Seleccionar categoría</label>
        ${rows.map(p => `<label class="stall-check">
          <input type="checkbox" data-stall-pid value="${esc(p.id)}" ${selected.has(p.id) ? "checked" : ""}>
          <span>${esc(p.name)}</span><small>${tracksStock(p) ? "Stock " + p.stock : "Sin control"}</small>
        </label>`).join("")}</details>`).join("") || "<p>Cuando cargues productos se verán acá.</p>"}</div>
      <div class="stall-actions"><button class="primary">Guardar puesto</button><button type="button" id="cancel-stall">Cancelar</button></div>
    </form></section>`;
    const form = $("#stall-form"), fields = form.elements;
    function update() {
      for (const group of form.querySelectorAll("details")) {
        const all = fields.all.checked;
        const items = [...group.querySelectorAll("[data-stall-pid]")];
        const toggle = group.querySelector("[data-category]");
        if (all) items.forEach(x => x.checked = true);
        toggle.checked = items.every(x => x.checked);
        toggle.indeterminate = !toggle.checked && items.some(x => x.checked);
      }
    }
    form.onchange = e => {
      if (e.target.matches("[data-category],[data-stall-pid]")) {
        fields.all.checked = false;
        if (e.target.hasAttribute("data-category")) {
          for (const item of e.target.closest("details").querySelectorAll("[data-stall-pid]")) item.checked = e.target.checked;
        }
      } else if (e.target === fields.all && !fields.all.checked) {
        for (const item of form.querySelectorAll("[data-stall-pid]")) item.checked = false;
      }
      update();
    };
    update();
    $("#cancel-stall").onclick = () => list();
    form.onsubmit = async event => {
      event.preventDefault();
      const name = fields.stall.value.trim(), employee = fields.employee.value.trim();
      const mail = fields.email.value.trim().toLowerCase();
      const selected = fields.all.checked ? null : [...form.querySelectorAll("[data-stall-pid]:checked")].map(e => e.value);
      if (!name || !employee || !mail || selected?.length === 0) {
        status.textContent = "Completá los datos y elegí los productos para este puesto.";
        return status.scrollIntoView({block:"nearest"});
      }
      if (current && mail !== current.email && !await confirmar("¿Reemplazar el acceso de " + current.email + " por " + mail + "? Antes, verificá que el vendedor anterior haya sincronizado sus ventas.")) return;
      await write(target, current, {name, employee, email:mail, enabled:current?.enabled ?? true, selected});
    };
    fields.stall.focus();
  }

  function card(snapshot, totals) {
    const s = snapshot.data(), id = snapshot.id;
    const item = document.createElement("section");
    item.className = "stall-card";
    const active = s.enabled && eligible;
    const url = address(ref.id, id);
    item.innerHTML = `<div class="stall-heading"><h2>${esc(s.name)}</h2><span class="stall-badge" data-active="${active}">${active ? "Activo" : s.enabled ? "Sin acceso por plan" : "Pausado"}</span></div>
      <strong>${esc(s.employee)}</strong> · ${esc(s.email)}
      <p>${s.selected === null ? "Todo el catálogo" : Object.keys(s.menu).length + " productos"} · Hoy, ${totals.count} ventas · ${money(totals.sum)}</p>
      <div class="stall-actions">
       ${active ? '<button class="primary" data-copy>Copiar enlace</button>' : ""}
       ${eligible ? '<button data-edit-stall>Editar puesto</button>' : ""}
       ${eligible || s.enabled ? '<button data-toggle>' + (s.enabled ? 'Pausar acceso' : 'Reactivar') + '</button>' : ""}
      </div>`;
    if (active) item.querySelector("[data-copy]").onclick = async e => {
      const b = e.currentTarget;
      try {
        await navigator.clipboard.writeText(url);
        b.textContent = "Enlace copiado";
        setTimeout(() => b.textContent = "Copiar enlace", 2500);
      } catch {
        const input = item.querySelector("input") || item.appendChild(document.createElement("input"));
        input.readOnly = true;
        input.setAttribute("aria-label", "Enlace de acceso");
        input.value = url;
        input.select();
      }
    };
    if (eligible) item.querySelector("[data-edit-stall]").onclick = () => editor(snapshot);
    if (eligible || s.enabled) item.querySelector("[data-toggle]").onclick = async () => {
      if (!s.enabled) return write(snapshot.ref, s, {...s, enabled:true});
      if (!await confirmar("¿Pausar el acceso de " + s.employee + "? El puesto dejará de aceptar ventas. Verificá que el empleado haya sincronizado las pendientes.")) return;
      try {
        await updateDoc(snapshot.ref, {enabled:false, version:crypto.randomUUID()});
        await list();
      } catch (e) { showError(e); }
    };
    return item;
  }

  async function list() {
    status.textContent = "Consultando puestos…";
    const add = $("#add-stall");
    if (add) { add.hidden = false; add.disabled = true; }
    try {
      const result = await getDocsFromServer(stalls);
      if (!root.isConnected) return;
      status.textContent = "";
      if (add) { add.disabled = false; add.onclick = () => editor(); }
      const totals = new Map();
      for (const line of state.sales) {
        if (!line.stallId || line.date !== today) continue;
        const t = totals.get(line.stallId) || {sum:0,count:0};
        t.sum += line.price * line.qty;
        t.count++;
        totals.set(line.stallId, t);
      }
      host.replaceChildren(...result.docs.map(d => card(d, totals.get(d.id) || {sum:0,count:0})));
      if (!result.size && eligible) host.innerHTML = "<section><h2>Tu primer puesto</h2><p>Elegí un nombre, indicá el correo del vendedor y compartile su enlace privado. Cada persona usa su propia contraseña.</p></section>";
    } catch (e) { showError(e); }
  }
  await list();
}
