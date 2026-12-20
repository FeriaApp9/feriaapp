import {assignedAt, assignUnits, balanceStatus} from "./stock-puestos.js";
import {collection, doc, getDocsFromServer, runTransaction, serverTimestamp, updateDoc} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {estimatedBytes} from "./estado.js";
import {address, allowsStalls, stallMenu, validPreview, publishedPhotos} from "./menu-puesto.js";
import {checkSize} from "./datos.js";
import {confirmar} from "./dialogos.js";
import {tracksStock, saleMoment} from "./ventas.js";
import {isCutoff, nightEditor, shortDate, workMoment} from "./ferias.js";

// Reducir en el navegador del titular y volver a codificar solo los píxeles.
// No se adjuntan el nombre del archivo, los metadatos ni el enlace de Drive.
async function thumbnail(src, max) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  for (const edge of [240,192,144,108,80,60,44]) {
    const ratio = Math.min(1,edge / Math.max(img.naturalWidth,img.naturalHeight));
    canvas.width = Math.max(1,Math.round(img.naturalWidth*ratio));
    canvas.height = Math.max(1,Math.round(img.naturalHeight*ratio));
    ctx.fillStyle = "#fff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    for (const quality of [.82,.62,.4]) {
      let url = canvas.toDataURL("image/webp",quality);
      if (!url.startsWith("data:image/webp;")) url = canvas.toDataURL("image/jpeg",quality);
      if (url.length <= max && validPreview(url)) return url;
    }
  }
  throw Error("size");
}

// Vista privada del titular. El menú que se envía al puesto no contiene cantidades.
function inventoryRows(products, tracked, id) {
  const rows = [...tracked];
  for (const p of products) {
    if (!tracksStock(p)) rows.push({id:p.id, name:p.name, cat:p.cat || "General", status:"Sin control"});
  }
  const byId = new Map(products.map(p => [p.id, p]));
  const priority = ["Faltante", "Agotado", "Stock bajo", "Disponible", "Sin control"];
  const collator = new Intl.Collator("es", {numeric:true, sensitivity:"base"});
  return rows.map(row => {
    const p = byId.get(row.id);
    // Cada pack consume unidades del mismo producto. Solo las variantes tienen saldo propio.
    const detail = row.variant || (p.mode === "packs" ? "Unidades sueltas" : "");
    const keywords = [p.name, row.cat, detail, ...(row.variant ? [] : (p.options || []).map(o => o.label))];
    const assigned = assignedAt(p, id, row.optionId)?.qty;
    const stock = assigned ?? row.free;
    const status = stock == null ? "Sin control" : balanceStatus(stock, row.limit);
    return {...row, total:row.stock, assigned, stock, status, detail, keywords:normalize(keywords.join(" ")),
      replenish:stock != null && status !== "Disponible"};
  }).sort((a,b) => priority.indexOf(a.status) - priority.indexOf(b.status) ||
    collator.compare(a.name,b.name) || collator.compare(a.detail,b.detail));
}

const normalize = value => value.trim().toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g,"");

function stockPanel(item, esc) {
  const panel = document.createElement("details");
  panel.className = "stall-stock";
  panel.innerHTML = `<summary><span>Ver stock</span><span class="stock-badge"></span></summary>
    <small>Las cantidades asignadas se descuentan al vender. Los artículos compartidos muestran el saldo libre del stock general.</small>
    <div class="stall-stock-tools">
      <input type="search" aria-label="Buscar en el stock del puesto" placeholder="Buscar producto o variante…">
      <select aria-label="Filtrar stock del puesto">
        <option value="all">Todos</option><option value="low">Para reponer</option>
        <option value="off">Sin control</option>
      </select>
    </div>
    <small data-stock-tip hidden>Para contar un artículo sin control, abrilo en <b>Productos</b>, marcá <b>Controlar stock</b> y guardá la cantidad.</small>
    <div class="stall-stock-rows"></div>`;
  item.append(panel);
  const badge = panel.querySelector(".stock-badge");
  const search = panel.querySelector("input"), filter = panel.querySelector("select");
  const list = panel.querySelector(".stall-stock-rows");
  let rows = [];
  function draw() {
    if (!panel.open) { list.replaceChildren(); return; }
    const query = normalize(search.value);
    const visible = rows.filter(row => row.keywords.includes(query) &&
      (filter.value === "all" || (filter.value === "low" ? row.replenish : row.status === "Sin control")));
    panel.querySelector("[data-stock-tip]").hidden = !visible.length || visible.some(row => row.stock != null);
    const empty = !rows.length ? "No hay productos activos en este puesto." :
      !query && filter.value === "low" ? "No hay artículos para reponer." : "Sin resultados para este filtro.";
    list.innerHTML = visible.map(row => {
      const amount = row.stock < 0 ? (row.stock === -1 ? "Falta 1 unidad" : "Faltan " + -row.stock + " unidades") :
        row.status + (row.stock == null ? "" : " · " + row.stock);
      const detail = row.detail ? " · " + esc(row.detail) : "";
      const scope = row.stock == null ? "" : `<small>${row.assigned == null ? "Compartido" : "En este puesto"} · Total ${row.total} · Libres ${row.free}</small>`;
      return `<div class="stall-stock-row">
        <div><strong>${esc(row.name)}${detail}</strong><small>${esc(row.cat)}</small>${scope}</div>
        <span class="stock-badge" data-status="${row.status}">${esc(amount)}</span>
      </div>`;
    }).join("") || `<p>${empty}</p>`;
  }
  panel.ontoggle = draw;
  search.oninput = filter.onchange = () => { draw(); list.scrollTop = 0; };
  return next => {
    rows = next;
    const low = rows.filter(r => r.replenish);
    const counted = rows.some(r => r.stock != null);
    badge.dataset.status = low[0]?.status || (counted ? "Disponible" : "Sin control");
    badge.textContent = low.length ? low.length + " para reponer" :
      !rows.length ? "Sin productos" : counted ? "Sin faltantes" : "Sin control de stock";
    draw();
  };
}

export function stallsScreen(view, {ref, state, sub, split, online, email, revision, esc, money, stockRows, savedStall, saveAssignment, cancelAssignment, readPhoto, photoConnect, shop}) {
  const root = document.createElement("div");
  root.id = "stalls";
  view.replaceChildren(root);
  const eligible = allowsStalls(sub?.plan);
  let available = state.products.filter(p => !p.trashed);
  const refreshCards = [];
  const cutoffs = new Map();
  let days = new Map();
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const host = document.createElement("div");
  const $ = selector => root.querySelector(selector);
  const intro = document.createElement("section");
  intro.innerHTML = `<div class="stall-heading"><h2>Mis puestos</h2>
    ${eligible && online && split ? '<button class="primary" id="add-stall" disabled>+ Nuevo puesto</button>' : ""}</div>
    <p>Cada vendedor usa su propio correo. Ve los artículos que elegís, sus precios y las fotos habilitadas. Guardá el puesto y tocá <b>Asignar stock</b> para reservar unidades del total. Los productos sin cantidad asignada siguen compartiendo el stock libre.</p>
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
      self:"Usá el correo del empleado, distinto del dueño.",
      reserved:"La cantidad supera el stock libre. Actualizá los datos y revisá la distribución.",
      distribution:"Para quitar un artículo con cantidad asignada, borrá su cantidad en Asignar stock y guardá."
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
      if (value.selected && available.some(p=>!value.selected.includes(p.id) &&
          p.stallStock?.some(x=>x.stall===target.id))) throw Error("distribution");
      const changed = previous?.email !== value.email;
      const invite = value.enabled && (changed || previous?.inviteAt === null);
      const keep = changed ? null : previous.menu;
      const data = {...value, version:crypto.randomUUID(), menu:stallMenu(available, value.selected, keep)};
      if (invite) data.inviteAt = serverTimestamp();
      else if (changed) data.inviteAt = null;
      else if (previous.inviteAt !== undefined) data.inviteAt = previous.inviteAt;
      checkSize(data);
      await runTransaction(ref.firestore, async tx => {
        const [business, stall] = await Promise.all([tx.get(ref), tx.get(target)]);
        if (business.data()?.revision !== revision || stall.data()?.version !== previous?.version) throw Error("conflict");
        tx.set(target, data);
      });
      await list();
      status.textContent = invite ? "Puesto guardado. La invitación para " + data.email +
        " puede tardar unos minutos. Si no llega, usá Copiar enlace." :
        data.inviteAt === null ? "Puesto guardado. La invitación se enviará cuando reactives el puesto." :
        "Puesto guardado.";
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
      <p>${current ? "Si cambiás el correo, se revoca el acceso anterior y se quitan las miniaturas compartidas. El nuevo vendedor recibirá una invitación " + (current.enabled ? "al guardar." : "cuando reactives el puesto.") :
        "Al guardar, enviaremos al empleado un correo con el enlace del puesto y los pasos para ingresar."} Solo podrá entrar con el correo autorizado y verificado.</p>
      <div id="stall-night"></div>
      <h3>Productos del puesto</h3>
      <label class="stall-check"><input type="checkbox" name="all" ${current?.selected == null ? "checked" : ""}>Todo el catálogo, incluidos los productos nuevos</label>
      <small>Estas cantidades son los totales generales. Después de guardar, tocá Asignar stock para completar las cantidades de este puesto.</small>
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
    const night = nightEditor($("#stall-night"), current?.cutoff);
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
      if (mail !== current?.email && !/^[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(mail)) {
        status.textContent = "Revisá el correo del empleado. Escribí una sola dirección completa.";
        return status.scrollIntoView({block:"nearest"});
      }
      if (current && mail !== current.email && !await confirmar("¿Reemplazar el acceso de " + current.email + " por " + mail + "? Antes, verificá que el vendedor anterior haya sincronizado sus ventas.")) return;
      await write(target, current, {name, employee, email:mail, enabled:current?.enabled ?? true, selected,
        ...(night.read() ? {cutoff:night.read()} : {})});
    };
    fields.stall.focus();
  }

  function allocationEditor(snapshot) {
    const s = snapshot.data(), id = snapshot.id;
    const selected = s.selected == null ? null : new Set(s.selected);
    const rows = inventoryRows(available, stockRows(), id).filter(row =>
      row.stock != null && (!selected || selected.has(row.id) || row.assigned != null));
    const collator = new Intl.Collator("es", {numeric:true, sensitivity:"base"});
    rows.sort((a,b) => collator.compare(a.cat,b.cat) || collator.compare(a.name,b.name) || collator.compare(a.detail,b.detail));
    const categories = [...new Set(rows.map(r=>r.cat))];
    const add = $("#add-stall");
    if (add) add.hidden = true;
    status.textContent = "";
    host.innerHTML = `<section><form id="stall-allocation" novalidate>
      <h2>Asignar stock · ${esc(s.name)}</h2>
      <p>Escribí cuántas unidades querés dejar en este puesto. Para reponer, ingresá la nueva cantidad total del puesto.</p>
      <small>Un <b>0</b> indica que el puesto está agotado. Borrá la cantidad para volver al stock compartido. Solo vos ves estos datos.</small>
      ${rows.length ? `<div class="stall-stock-tools">
        <input type="search" placeholder="Buscar producto o variante…" aria-label="Buscar para asignar">
        <select aria-label="Categoría del producto"><option value="">Todas las categorías</option>
        ${categories.map(cat=>'<option>'+esc(cat)+'</option>').join("")}</select>
      </div>
      <small>Las unidades reservadas dejan de estar libres para tu venta directa y tu tienda online. Los packs se cuentan por unidad suelta.</small>
      <div id="allocation-rows"></div>
      <p data-empty hidden>Sin resultados para este filtro.</p>` : ""}
      <small>Para incluir un producto sin control, activá <b>Controlar stock</b> en Productos y guardá su cantidad.</small>
      <div class="allocation-save">
        <small role="status" data-allocation-status></small>
        <div class="stall-actions">
          ${rows.length?'<button class="primary" disabled>Guardar cantidades</button>':""}
          <button type="button" data-cancel>Volver</button>
        </div>
      </div>
    </form></section>`;
    const form = $("#stall-allocation"), changes = new Map();
    const submit = form.querySelector(".primary"), message = form.querySelector("[data-allocation-status]");
    form.scrollIntoView({block:"start"});
    form.querySelector("[data-cancel]").onclick = async () => {
      if (!changes.size || await confirmar("¿Volver sin guardar las cantidades?")) cancelAssignment();
    };
    if (!rows.length) { form.onsubmit = e => e.preventDefault(); return; }
    const list = $("#allocation-rows"), search = form.querySelector("input"), category = form.querySelector("select");
    const productsById = new Map(available.map(p=>[p.id,p]));
    const photoCache = new Map();
    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(items=>{
      for (const item of items) if(item.isIntersecting){
        observer.unobserve(item.target);
        item.target.loadStockPhoto();
      }
    }) : null;
    const entries = rows.map(row => {
      const label = document.createElement("label");
      label.className = "allocation-row";
      const name = row.name + (row.detail ? " · " + row.detail : "");
      const current = row.assigned ?? null;
      const initial = Math.max(0, current || 0);
      const max = !eligible || (selected && !selected.has(row.id)) ? initial : initial + Math.max(0, row.free);
      label.innerHTML = `<span><small>${esc(row.cat)}</small><strong>${esc(name)}</strong>
        <small>Total ${row.total} · En otros puestos ${row.reserved-initial}</small>
        <small data-balance></small></span>
        <span>En el puesto<input type="number" min="0" max="${max}" step="1" inputmode="numeric"
        placeholder="Compartido" aria-label="Cantidad para ${esc(name)}" value="${current ?? ""}"></span>`;
      const product = productsById.get(row.id);
      const thumb = document.createElement("button");
      thumb.type = "button";
      thumb.disabled = true;
      thumb.textContent = "▧";
      thumb.setAttribute("aria-label","Foto de "+name);
      thumb.style.cssText = "flex:0 0 50px;width:50px;height:50px;min-height:50px;padding:0;overflow:hidden;border-radius:6px;display:grid;place-items:center";
      const info = label.firstElementChild;
      const wrapper = document.createElement("span");
      wrapper.style.cssText = "display:flex;align-items:center;gap:8px;min-width:0";
      info.replaceWith(wrapper);
      wrapper.append(thumb,info);
      info.style.minWidth = "0";
      list.append(label);
      if(product?.photo?.id){
        thumb.loadStockPhoto = async ()=>{
          try {
            if(!photoCache.has(product.id)) photoCache.set(product.id,readPhoto(product));
            const src = await photoCache.get(product.id);
            if(!thumb.isConnected)return;
            const img = document.createElement("img");
            img.src = src;
            img.alt = name;
            img.style.cssText = "width:50px;height:50px;object-fit:contain";
            await img.decode();
            if(!thumb.isConnected)return;
            thumb.replaceChildren(img);
            thumb.disabled = false;
            thumb.onclick = e=>{
              e.preventDefault();
              const dialog = document.createElement("dialog");
              const large = document.createElement("img");
              large.src = src; large.alt = name;
              large.style.cssText = "display:block;max-width:80vw;max-height:70vh;object-fit:contain";
              const close = document.createElement("button");
              close.type = "button"; close.textContent = "Cerrar";
              close.onclick = ()=>dialog.close();
              dialog.append(large,close);
              dialog.addEventListener("close",()=>dialog.remove(),{once:true});
              document.body.append(dialog); dialog.showModal();
            };
          } catch { thumb.title = "Foto no disponible"; }
        };
        if(observer) observer.observe(thumb); else thumb.loadStockPhoto();
      }
      const input = label.querySelector("input"), balance = label.querySelector("[data-balance]");
      function update() {
        const value = input.validity.badInput ? NaN : input.value === "" ? null : input.valueAsNumber;
        const changed = value !== current;
        const invalid = changed && value !== null && (!Number.isSafeInteger(value) || value < 0 || value > max);
        const left = row.free + initial - Math.max(0,value || 0);
        input.setAttribute("aria-invalid", String(invalid));
        label.classList.toggle("edited", changed);
        balance.textContent = invalid ? "Ingresá un entero de 0 a " + max + "." :
          value < 0 ? "Faltan " + -value + " en el puesto. Revisá el recuento." :
          left < 0 ? "Faltan " + -left + " para cubrir lo asignado." :
          (changed ? "Quedarán libres " : "Libres ") + left;
        if (changed) changes.set(row, {value,invalid,input});
        else changes.delete(row);
        const errors = [...changes.values()].filter(x=>x.invalid).length;
        submit.disabled = !changes.size;
        message.textContent = errors ? "Revisá las cantidades marcadas antes de guardar." :
          changes.size ? "Cambios por guardar: " + changes.size : "";
      }
      input.oninput = update;
      update();
      return {label,row};
    });
    function filter() {
      const query = normalize(search.value);
      for (const {label,row} of entries) {
        label.hidden = !!(category.value && category.value !== row.cat) || !row.keywords.includes(query);
      }
      form.querySelector("[data-empty]").hidden = entries.some(x=>!x.label.hidden);
      list.scrollTop = 0;
    }
    search.oninput = category.onchange = filter;
    search.onkeydown = e => { if (e.key === "Enter") e.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || !changes.size || !root.isConnected) return;
      const invalid = [...changes.values()].find(x=>x.invalid);
      if (invalid) {
        search.value = category.value = "";
        filter();
        invalid.input.focus();
        return;
      }
      const next = structuredClone(state);
      const products = new Map(next.products.map(p=>[p.id,p]));
      try {
        for (const [row,{value}] of changes) assignUnits(products.get(row.id),id,row.optionId,value);
        saving = true;
        submit.disabled = true;
        await saveAssignment(next, {id,version:s.version});
      } catch (error) { showError(error); }
      finally { saving = false; submit.disabled = false; }
    };
  }

  function sellerPhotos(item,snapshot) {
    const s = snapshot.data();
    const sources = available.filter(p => p.photo?.id && Object.hasOwn(s.menu,p.id));
    const ids = Object.keys(s.menu);
    const previews = ids.filter(id => validPreview(s.menu[id].preview));
    const shared = previews.length;
    const published = publishedPhotos(shop,s.menu);
    const enabled = new Set([...published.keys(),...previews]);
    const pending = sources.filter(p => !enabled.has(p.id)).length;
    const summary = shop === undefined ? shared + " miniaturas compartidas" :
      enabled.size + " de " + ids.length + " con foto";
    const tip = !ids.length ? "Elegí productos en Editar puesto." :
      !sources.length && !enabled.size ? "Los productos de este puesto todavía no tienen fotos. Vinculalas en Productos → Editar y volvé acá." :
      pending && eligible ? "Para que el vendedor vea las fotos de Productos, tocá Compartir fotos y confirmá su correo. Podés hacerlo sin publicar la tienda." :
      "Las fotos de la tienda pública se ven con conexión. Las miniaturas compartidas también sirven para vender sin señal.";
    const panel = document.createElement("details");
    panel.className = "stall-photos";
    panel.innerHTML = `<summary>Fotos del puesto · ${summary}</summary>
      <p>${tip}</p>
      <small>Fotos en Productos: ${sources.length} · Miniaturas compartidas: ${shared}
        ${shop === undefined ? "· No se pudo consultar la tienda" : "· Fotos públicas: " + published.size + (pending ? " · Sin compartir: " + pending : "")}</small>
      <div class="stall-actions">
        ${eligible && sources.length ? '<button class="primary" data-share-images>Compartir fotos</button>' : ""}
        ${shared ? '<button data-clear-images>Quitar miniaturas</button>' : ""}
        ${eligible && sources.length ? '<button data-connect-drive>Conectar Drive</button>' : ""}
      </div><small role="status"></small>`;
    item.append(panel);
    const progress = panel.querySelector("[role=status]");
    const connect = panel.querySelector("[data-connect-drive]");
    // Preparar el selector de Google solo cuando el titular lo pide.
    if (connect) panel.ontoggle = () => { if (panel.open && !connect.onclick) photoConnect(panel); };
    async function update(clear) {
      if (saving || !root.isConnected) return;
      const prompt = clear ?
        "¿Quitar las miniaturas de " + s.name + "? Las fotos públicas seguirán visibles con conexión." :
        "¿Compartir las fotos de " + sources.length + " productos de " + s.name + " con " + s.employee +
        " (" + s.email + ")? Incluye fotos privadas. Podrá guardar miniaturas para vender sin señal durante 24 horas. Solo se comparten copias reducidas.";
      if (!await confirmar(prompt) || saving || !item.isConnected) return;
      saving = true;
      host.inert = true;
      const add = $("#add-stall");
      if (add) add.disabled = true;
      try {
        const menu = stallMenu(available,s.selected);
        const version = crypto.randomUUID();
        const data = {...s,menu,version};
        let count = 0;
        if (!clear) {
          // Reservar espacio para los precios y los cambios de catálogo.
          const max = Math.min(16000,Math.floor((860*1024-estimatedBytes(data))/sources.length)-48);
          if (max < 320) throw Error("size");
          let cursor = 0, finished = 0;
          const prepare = async () => {
            while (cursor < sources.length && item.isConnected) {
              const product = sources[cursor++];
              try {
                const preview = await thumbnail(await readPhoto(product),max);
                menu[product.id].preview = preview;
                count++;
              } catch {
                const last = s.menu[product.id]?.preview;
                if (validPreview(last) && last.length <= max) {
                  menu[product.id].preview = last;
                  count++;
                }
              }
              progress.textContent = "Preparando fotos… " + (++finished) + " de " + sources.length;
            }
          };
          await Promise.all([prepare(),prepare(),prepare()]);
          if (!item.isConnected) return;
          if (count < shared || !count) {
            progress.textContent = "No se pudieron recuperar las fotos. Se conservó la selección anterior. Revisá la conexión. Si la foto viene de Drive, conectá esa cuenta.";
            return;
          }
        }
        if (!item.isConnected) return;
        checkSize(data);
        await runTransaction(ref.firestore, async tx => {
          const [business, current] = await Promise.all([tx.get(ref),tx.get(snapshot.ref)]);
          if (business.data()?.revision !== revision || current.data()?.version !== s.version) throw Error("conflict");
          tx.update(snapshot.ref,{menu,version});
        });
        if (!root.isConnected) return;
        await list();
        status.textContent = clear ? "Miniaturas quitadas de " + s.name + "." :
          s.name + " · Miniaturas compartidas: " + count + " de " + sources.length +
          (count < sources.length ? ". Revisá la conexión y repetí la operación. Para fotos de Drive, conectá esa cuenta." : ".");
        status.scrollIntoView({block:"nearest"});
      } catch (error) { showError(error); }
      finally {
        saving = false;
        host.inert = false;
        if (add) add.disabled = false;
      }
    }
    const share = panel.querySelector("[data-share-images]"), remove = panel.querySelector("[data-clear-images]");
    if (share) share.onclick = () => update(false);
    if (remove) remove.onclick = () => update(true);
  }

  function card(snapshot) {
    const s = snapshot.data(), id = snapshot.id;
    const item = document.createElement("section");
    item.className = "stall-card";
    const active = s.enabled && eligible;
    const url = address(ref.id, id);
    item.innerHTML = `<div class="stall-heading"><h2>${esc(s.name)}</h2><span class="stall-badge" data-active="${active}">${active ? "Activo" : s.enabled ? "Sin acceso por plan" : "Pausado"}</span></div>
      <strong>${esc(s.employee)}</strong> · ${esc(s.email)}
      <p data-totals></p>
      <div class="stall-actions">
       ${active ? '<button class="primary" data-copy>Copiar enlace</button>' : ""}
       ${eligible || available.some(p=>p.stallStock?.some(x=>x.stall===id)) ? '<button data-assign>Asignar stock</button>' : ""}
       ${eligible ? '<button data-edit-stall>Editar puesto</button>' : ""}
       ${eligible || s.enabled ? '<button data-toggle>' + (s.enabled ? 'Pausar acceso' : 'Reactivar') + '</button>' : ""}
      </div>`;
    const selected = s.selected == null ? null : new Set(s.selected);
    const updateStock = stockPanel(item, esc);
    if (item.querySelector("[data-assign]")) item.querySelector("[data-assign]").onclick = () => allocationEditor(snapshot);
    if (id === savedStall) {
      const panel = item.querySelector(".stall-stock");
      panel.open = true;
      const notice = document.createElement("p");
      notice.setAttribute("role","status");
      notice.textContent = "Cantidades guardadas.";
      item.insertBefore(notice, panel);
      requestAnimationFrame(()=>item.scrollIntoView({block:"start"}));
    }
    cutoffs.set(id, s.cutoff);
    refreshCards.push((totals, inventory) => {
      const count = selected ? available.filter(p => selected.has(p.id)).length : available.length;
      const title = selected ? count + (count === 1 ? " producto" : " productos") : "Todo el catálogo";
      const sales = totals.get(id) || {sum:0,count:0};
      item.querySelector("[data-totals]").textContent =
        title + (isCutoff(s.cutoff) ? " · Jornada del " + shortDate(days.get(id)) +
          " · Corte " + s.cutoff + " · " : " · Hoy, ") + sales.count + (sales.count === 1 ? " venta · " : " ventas · ") + money(sales.sum);
      updateStock(inventoryRows(selected ? available.filter(p=>selected.has(p.id)) : available,
        selected ? inventory.filter(row=>selected.has(row.id)) : inventory, id));
    });
    if (active) item.querySelector("[data-copy]").onclick = async e => {
      const b = e.currentTarget;
      try {
        await navigator.clipboard.writeText(url);
        b.textContent = "Enlace copiado";
        setTimeout(() => b.textContent = "Copiar enlace", 2500);
      } catch {
        const input = item.querySelector("input[readonly]") || item.appendChild(document.createElement("input"));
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
    sellerPhotos(item,snapshot);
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
      refreshCards.length = 0;
      cutoffs.clear();
      host.replaceChildren(...result.docs.map(card));
      refresh();
      if (!result.size && eligible) host.innerHTML = "<section><h2>Tu primer puesto</h2><p>Elegí un nombre y escribí el correo del vendedor. Le enviaremos el enlace de su puesto. Cada persona usa su propia contraseña.</p></section>";
    } catch (e) { showError(e); }
  }
  // Las ventas confirmadas actualizan la lista abierta sin perder filtros ni foco.
  function refresh(moment = saleMoment(), clockOnly = false) {
    const current = new Map();
    for (const [id,cutoff] of cutoffs) current.set(id,workMoment(moment,cutoff).date);
    if (clockOnly && [...current].every(([id,day]) => days.get(id) === day)) return;
    days = current;
    const totals = new Map();
    for (const line of state.sales) {
      if (!line.stallId || line.date !== days.get(line.stallId)) continue;
      const t = totals.get(line.stallId) || {sum:0,count:0};
      t.sum += line.price * line.qty;
      t.count++;
      totals.set(line.stallId, t);
    }
    const inventory = stockRows();
    for (const update of refreshCards) update(totals, inventory);
  }
  list();
  return (newRevision, moment) => {
    if (!root.isConnected || saving || $("#stall-form") || $("#stall-allocation")) return false;
    const clockOnly = newRevision === revision;
    revision = newRevision;
    available = state.products.filter(p => !p.trashed);
    refresh(moment, clockOnly);
    return true;
  };
}
