import {recoveryPlan} from "./recuperar.js";
import {confirmar} from "./dialogos.js";

const stamp=new Intl.DateTimeFormat("es-AR",{timeZone:"America/Argentina/Buenos_Aires",
  day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
const labels={manual:"Manual",before:"Antes de restaurar",daily:"Automática"};
const scopes={products:"Productos",sales:"Ventas",all:"Todo"};
const count=(n,one,many)=>n+" "+(n===1 ? one : many);

function errorText(e){
  return ({
    limit:"No hay cupo suficiente para los productos faltantes. Revisá tu plan.",
    damaged:"No se pudo verificar esta copia. Elegí otra fecha.",
    identifiers:"Esta copia tiene movimientos sin identificador. Descargala para revisarla.",
    changed:"La copia cambió en otro dispositivo. Tocá Actualizar antes de continuar.",
    conflict:"El comercio cambió. Tocá Actualizar y volvé a revisar la copia.",
    largeBackup:"La copia supera el espacio por versión. Descargá el respaldo JSON.",
    unsupported:"Este navegador no puede abrir la copia comprimida. Probá con otra versión del navegador.",
    offline:"Conectate a internet y sincronizá las ventas pendientes.",
    dirty:"Guardá los cambios del formulario o tocá Actualizar antes de recuperar una copia."
  })[e.message] || "No se pudo acceder a las copias. Revisá la conexión y tocá Actualizar.";
}

export function showBackups(view, ctx) {
  const section=document.createElement("section");
  section.id="backups";
  section.innerHTML=`
    <h2>Copia de seguridad</h2>
    <p>Al abrir el comercio con conexión se guarda una copia por día de uso. Se conservan las últimas 7 fechas.</p>
    <div class="bk-actions"><button type="button" id="backup-now" class="primary">Crear copia ahora</button>
      <button type="button" id="backup">Descargar respaldo JSON</button></div>
    <small>La copia manual reemplaza a la anterior. El archivo JSON guarda los datos actuales en este dispositivo. Guardalo en un lugar privado.</small>
    <div id="backup-status" role="status"></div>
    <div id="backup-history" hidden>
      <label>Copias disponibles · hora argentina<select id="backup-date"></select></label>
      <div id="backup-summary"></div>
      <div class="bk-actions"><button type="button" id="backup-review">Revisar y restaurar</button>
        <button type="button" id="backup-export">Descargar esta copia</button></div>
      <div id="backup-preview" hidden></div>
    </div>
    <small>Incluye datos del catálogo, ventas, gastos, nombre y feria. Las fotos se guardan aparte. No cambia los accesos, el WhatsApp ni la publicación de la tienda.</small>`;
  view.append(section);
  const $=id=>section.querySelector("#"+id);
  const live=()=>section.isConnected && ctx.current();
  const status=text=>{$("backup-status").textContent=text;};
  const preview=$("backup-preview"), picker=$("backup-date");
  let list=[],working=false;
  function busy(b) {
    working=b;
    section.querySelectorAll("button:not(#backup),select").forEach(el=>el.disabled=b);
    preview.inert=b;
  }
  function select(){
    const entry=list[picker.selectedIndex];
    preview.hidden=true;
    preview.replaceChildren();
    $("backup-summary").textContent=entry ? [count(entry.products,"producto","productos"),
      count(entry.sales,"línea de venta","líneas de venta"),count(entry.expenses,"gasto","gastos")].join(" · ") : "";
  }
  function history(entries){
    list=entries;
    picker.replaceChildren(...list.map(e=>new Option(stamp.format(e.time)+" · "+labels[e.kind],e.token)));
    $("backup-history").hidden=!list.length;
    select();
    if(!list.length) status("Todavía no hay copias guardadas.");
  }
  async function run(task){
    if(working || !live()) return;
    busy(true);
    try {await task();}
    catch(e){if(live()) status(errorText(e));}
    finally {busy(false);}
  }
  $("backup").onclick=()=>{if(live()) ctx.download("feriaapp-respaldo.json",JSON.stringify(ctx.state,null,2),"application/json");};
  picker.onchange=()=>{status("");select();};
  $("backup-now").onclick=()=>run(async()=>{
    if(list.some(e=>e.kind==="manual") && !await confirmar("¿Reemplazar la copia manual por una de ahora? Las automáticas se conservan.")) return;
    if(!live()) return;
    status("Guardando una copia…");
    const entries=await ctx.create(list.find(e=>e.kind==="manual")?.token);
    if(!live()) return;
    history(entries);
    picker.value=entries.find(e=>e.kind==="manual").token;
    select();
    status("Copia manual guardada.");
  });
  function review(copy, entry) {
    preview.hidden=false;
    preview.innerHTML=`
      <h3>¿Qué querés recuperar?</h3>
      <div class="bk-options" role="group" aria-label="Qué recuperar">${Object.entries(scopes).map(([id,name])=>
        '<button type="button" data-recover="'+id+'">'+name+'</button>').join("")}</div>
      <label class="bk-check"><input type="checkbox" id="backup-stock">Recuperar también el stock de la copia</label>
      <p id="backup-explain"></p>
      <div id="backup-changes" aria-live="polite"></div>
      <p id="backup-note"></p>
      <div class="bk-actions"><button id="backup-cancel" type="button">Cancelar</button>
        <button id="backup-apply" type="button" class="primary">Restaurar</button></div>`;
    const quantities=$("backup-stock"), apply=$("backup-apply");
    let scope="products", plan;
    const update=()=>{
      apply.hidden=true;
      for(const b of preview.querySelectorAll("[data-recover]")) b.setAttribute("aria-pressed",String(b.dataset.recover===scope));
      quantities.parentElement.hidden=scope==="sales";
      $("backup-explain").textContent=scope==="sales" ?
        "Se agregan solo ventas faltantes. Se mantienen los cobros corregidos y el stock actual." :
        (scope==="all" ? "Incluye productos, ventas y gastos faltantes, nombre y feria. " : "Se recuperan fichas modificadas y productos que faltan o están en la papelera. ")+
        (quantities.checked ? "Se descuentan las ventas posteriores. Se reemplazan los ajustes manuales de stock desde la copia." :
          "Se conserva el stock actual de los productos existentes. Las variantes y fichas faltantes se recuperan con sus cantidades ajustadas por las ventas posteriores.");
      try {plan=recoveryPlan(ctx.state,copy,scope,quantities.checked);}
      catch(e){$("backup-changes").textContent=errorText(e);$("backup-note").textContent="";return;}
      const summary=[];
      if(plan.changes.length) summary.push(count(plan.changes.length,"ficha de producto","fichas de productos"));
      if(plan.sales.length) summary.push(count(plan.sales.length,"línea de venta","líneas de venta"));
      if(plan.expenses.length) summary.push(count(plan.expenses.length,"gasto","gastos"));
      if(plan.settings) summary.push("Nombre y feria de la copia");
      const changes=$("backup-changes");
      changes.textContent=summary.join(" · ") || "No hay cambios para aplicar.";
      if(plan.changes.length){
        const details=document.createElement("details");
        details.innerHTML="<summary>Ver productos que cambiarían</summary>";
        const rows=document.createElement("ul");
        for(const {product,live} of plan.changes){
          const row=document.createElement("li");
          row.textContent=product.name+" · "+(!live?"Recuperar":live.trashed?"Sacar de papelera":"Actualizar")+
            (live && live.stock!==product.stock ? " · Stock de "+live.stock+" a "+product.stock : "");
          rows.append(row);
        }
        details.append(rows);
        changes.append(details);
      }
      if(plan.skipped.length){
        const note=document.createElement("p");
        note.textContent="Se mantienen por cambios en las variantes, el control de stock o las reservas de puestos. Revisá estas fichas — "+plan.skipped.join(", ");
        changes.append(note);
      }
      $("backup-note").textContent=plan.empty?"":"Se guarda una copia previa y se mantienen los movimientos posteriores."+
        (plan.changes.length?" Los precios también se actualizan en la tienda y los puestos que ofrecen estos productos.":"");
      apply.hidden=plan.empty;
      apply.textContent="Restaurar "+scopes[scope].toLowerCase();
      apply.onclick=async()=>{
        if(!live() || working || plan.empty) return;
        const chosen=plan;
        if(!await confirmar("¿Restaurar "+scopes[scope].toLowerCase()+" de la copia del "+stamp.format(entry.time)+"?\n\n"+
            summary.join(" · ")+"\n\nSe guardará el estado actual en «Antes de restaurar», reemplazando la copia previa de ese tipo. No se borrarán ventas ni gastos.")) return;
        if(!live() || chosen!==plan || working) return;
        await run(async()=>{
          status("Guardando el estado actual y recuperando los datos…");
          await ctx.restore(entry,copy,chosen);
        });
      };
    };
    for(const b of preview.querySelectorAll("[data-recover]")) b.onclick=()=>{scope=b.dataset.recover;update();};
    quantities.onchange=update;
    $("backup-cancel").onclick=()=>{select();$("backup-review").focus();};
    update();
    preview.scrollIntoView({block:"nearest"});
  }
  function read(action) {
    return run(async()=>{
      const entry=list[picker.selectedIndex];
      status("Verificando la copia…");
      const copy=await ctx.read(entry);
      if(!live()) return;
      status("");
      if(action==="download") ctx.download("feriaapp-"+entry.day+".json",JSON.stringify(copy,null,2),"application/json");
      else review(copy,entry);
    });
  }
  $("backup-review").onclick=()=>read("review");
  $("backup-export").onclick=()=>read("download");
  run(async()=>{
    status("Consultando las copias…");
    const entries=await ctx.list();
    if(!live()) return;
    history(entries);
    if(entries.length) status(entries.some(e=>e.kind==="daily" && e.day===ctx.today())?
      "Copia automática de hoy guardada.":"Todavía no se guardó la copia automática de hoy.");
  });
}
