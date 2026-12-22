// Ingresos de suscripciones. Las ventas de los comercios no forman parte de este informe.
import {money} from "./primer-pago.js?v=ingresos";
import {paidPlans, findPlan} from "./planes.js";
import {query, where, collection, getDocsFromServer, Timestamp} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

const zone = "America/Argentina/Buenos_Aires";
const date = new Intl.DateTimeFormat("es-AR", {day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit", timeZone:zone, hourCycle:"h23"});
const month = new Intl.DateTimeFormat("es-AR",{month:"long",year:"numeric",timeZone:zone});
const short = new Intl.DateTimeFormat("es-AR",{month:"short",timeZone:zone});
const key = new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",timeZone:zone});
const title = ms => month.format(ms).replace(/^./, l=>l.toUpperCase());
const byDate = time => {
  const parts = key.formatToParts(time);
  return Number(parts.find(p=>p.type==="year").value)*12 + Number(parts.find(p=>p.type==="month").value)-1;
};
// Medianoche argentina (UTC−3) para meses de actividad de FeriaApp.
const start = index => Date.UTC(Math.floor(index/12),index%12,1,3);
const count = (n,one,many) => n+" "+(n===1?one:many);
const sum = docs => docs.reduce((n,d)=>n+d.amountCents,0);
const planName = id => findPlan(id)?.name || "Sin plan";
const who = s => s?.name && s.name!=="Mi comercio" ? s.name : s?.email || s?.name || "Comercio dado de baja";
const escape = value=>String(value).replace(/[&<>"']/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[x]));
const safeCell = value => {
  const s = String(value).replace(/[\x00-\x1F\x7F]/g," ").trim();
  return '"' + (/^[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"','""') + '"';
};

function download(period,records,accounts) {
  const lines=[["Fecha y hora (Argentina)","Comercio","Plan","Concepto","Días contratados","Vigente hasta","Cobrado (ARS)"]];
  for(const r of records) lines.push([date.format(r.at),who(accounts.get(r.uid)),planName(r.plan),
    r.first?"Primer pago":"Renovación",r.days,date.format(r.until.toMillis()),(r.amountCents/100).toFixed(2).replace(".",",")]);
  const csv=lines.map(row=>row.map(safeCell).join(";")).join("\r\n");
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}));
  link.download="FeriaApp-Ingresos-"+Math.floor(period/12)+"-"+String(period%12+1).padStart(2,"0")+".csv";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export function incomePanel(db,auth,context) {
  const $=id=>document.getElementById(id);
  const panel=$("income"), body=$("income-report"), hint=$("income-hint");
  let selected=byDate(Date.now()), version=0, loaded=null;
  function clear() {
    version++;
    loaded=null;
    hint.textContent="";
    body.replaceChildren();
    if(!panel.open) hint.textContent="Ver cobros y renovaciones";
  }
  function reset(){
    clear();
    panel.open=false;
    selected=byDate(Date.now());
  }
  function render() {
    if (!loaded || !panel.open) return;
    const {rows,archives,closing,pending}=context();
    const accounts=new Map(rows.map(s=>[s.id,s]));
    const now=Date.now(), current=byDate(now);
    const period=loaded.filter(d=>d.period===selected);
    const total=sum(period), clients=new Set(period.map(d=>d.uid)).size;
    const previous=sum(loaded.filter(d=>d.period===selected-1));
    const expected=rows.filter(s=>s.lastPaymentAt && s.paidUntil && findPlan(s.plan)?.price>0 &&
      !s.blocked && !archives.has(s.id) && !closing.has(s.id) && !pending.has(s.id) &&
      s.paidUntil.toMillis()>now && byDate(s.paidUntil.toMillis())===selected)
      .sort((a,b)=>a.paidUntil.toMillis()-b.paidUntil.toMillis());
    const estimate=expected.reduce((n,s)=>n+findPlan(s.plan).price*100,0);
    const months=Array.from({length:6},(_,i)=>{
      const index=selected-5+i;
      return {index,amount:sum(loaded.filter(d=>d.period===index))};
    });
    const max=Math.max(1,...months.map(m=>m.amount));
    const breakdown=[...paidPlans,{id:"none",name:"Sin plan"}].map(plan=>{
      const payments=period.filter(d=>d.plan===plan.id);
      if(!payments.length && plan.id==="none") return "";
      return '<li><span>'+plan.name+' <small>· '+payments.length+'</small></span><strong>'+money(sum(payments))+'</strong></li>';
    }).join("");
    const caption=title(start(selected));
    hint.textContent=caption+" · "+money(total);
    const delta=total-previous;
    const forecast=selected===current?
      '<div class="in-estimate"><span>Renovaciones posibles</span><strong id="income-forecast">'+money(estimate)+'</strong><small>'+
      count(expected.length,"comercio por vencer","comercios por vencer")+' este mes</small></div>':"";
    const detail=period.map(r=>'<li><div><b>'+escape(who(accounts.get(r.uid)))+'</b><small>'+escape(date.format(r.at))+' · '+planName(r.plan)+' · '+
      (r.first?'Primer pago':'Renovación')+' · '+r.days+' días</small></div><strong>'+money(r.amountCents)+'</strong></li>').join("");
    body.innerHTML=`
      <div class="in-cards">
        <div class="in-collected"><span>Cobrado en ${month.format(start(selected))}</span><strong id="income-total">${money(total)}</strong>
          <small>${count(period.length,"pago","pagos")} · ${count(clients,"comercio","comercios")}</small>
          ${previous?'<small>'+(delta===0?'Igual que el mes anterior':money(Math.abs(delta))+(delta>0?' más':' menos')+' que en '+short.format(start(selected-1)))+'</small>':""}
        </div>${forecast}
      </div>
      ${selected===current?`<details class="in-next"><summary>Cómo se estiman las renovaciones</summary>
        <p>Comercios con un pago registrado cuyo abono vence en lo que queda del mes, al precio actual del plan. Se excluyen los bloqueados, archivados y en proceso de baja. Esta estimación queda fuera del total cobrado.</p>
        <ul>${expected.map(s=>'<li><div>'+escape(who(s))+'<small>'+findPlan(s.plan).name+' · '+date.format(s.paidUntil.toMillis())+'</small></div><strong>'+money(findPlan(s.plan).price*100)+'</strong></li>').join("")}</ul>
      </details>`:""}
      <div class="in-split">
        <div><h3>Últimos seis meses</h3><div class="in-chart">${months.map(m=>
          '<button type="button" data-period="'+m.index+'" aria-label="'+title(start(m.index))+', cobrado '+money(m.amount)+'" title="'+title(start(m.index))+' · '+money(m.amount)+'" '+(m.index===selected?'aria-pressed="true"':'aria-pressed="false"')+'><span><i style="height:'+(m.amount?Math.max(4,100*m.amount/max):0)+'%"></i></span>'+short.format(start(m.index)).replace('.','')+'</button>'
        ).join("")}</div></div>
        <div><h3>Cobrado por plan</h3><ul id="income-plans">${breakdown}</ul></div>
      </div>
      <div class="row"><h3>Detalle de cobros</h3><div class="spacer"></div><button type="button" id="income-csv" ${period.length?"":"disabled"}>Descargar CSV</button></div>
      ${period.length?'<ul class="in-list" id="income-list">'+detail+'</ul>':'<p class="in-empty">Sin cobros registrados en este mes.</p>'}
      <small class="in-note">Importes en pesos argentinos, por fecha de registro en Argentina. Solo se suman los pagos confirmados desde que se habilitó este historial. Los pagos anteriores no tienen importe guardado. No se incluyen bonificaciones ni ventas de los comercios.</small>`;
    $("income-csv").onclick=()=>download(selected,period,accounts);
    body.querySelectorAll("[data-period]").forEach(button=>button.onclick=()=>{
      if(selected!==Number(button.dataset.period)) move(Number(button.dataset.period));
    });
  }
  async function refresh() {
    clear();
    if(!panel.open || !auth.currentUser || $("panel").hidden) return;
    const seq=version, user=auth.currentUser;
    const active=()=>seq===version && user===auth.currentUser && !$("panel").hidden && panel.open;
    $("income-month").textContent=title(start(selected));
    $("income-forward").disabled=selected>=byDate(Date.now());
    $("income-today").disabled=selected===byDate(Date.now());
    $("income-back").disabled=selected<=2000*12;
    body.textContent="Consultando los cobros…";
    try {
      const group=collection(db,"adminPayments");
      const snap=await getDocsFromServer(query(group,where("paidAt",">=",Timestamp.fromMillis(start(selected-5))),
        where("paidAt","<",Timestamp.fromMillis(start(selected+1)))));
      if(!active()) return;
      loaded=snap.docs.map(doc=>{
        const record=doc.data(), at=record.paidAt.toMillis();
        return {...record,at,period:byDate(at)};
      }).sort((a,b)=>b.at-a.at);
      render();
    } catch(e) {
      if (!active()) return;
      loaded=null;
      body.textContent="No se pudieron consultar los ingresos. Revisá la conexión y los permisos de administración. ";
      const retry=document.createElement("button");
      retry.textContent="Reintentar";
      retry.onclick=refresh;
      body.append(retry);
    }
  }
  function move(index) {
    if(index>byDate(Date.now()) || index<2000*12) return;
    selected=index;
    refresh();
  }
  $("income-back").onclick=()=>move(selected-1);
  $("income-forward").onclick=()=>move(selected+1);
  $("income-today").onclick=()=>move(byDate(Date.now()));
  panel.ontoggle=refresh;
  return {refresh,render,reset,clear};
}
