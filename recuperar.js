// Preparar una recuperación sin cambiar la copia ni los datos en pantalla.
import {sameMenu as equal} from "./menu-puesto.js";
import {validateDistribution} from "./stock-puestos.js";

const validId = id=>typeof id==="string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
export function checkState(state) {
  if(typeof state?.name!=="string" || typeof state.event!=="string" ||
      !["products","sales","expenses"].every(k=>Array.isArray(state[k]))) throw Error("damaged");
  const ids=new Set();
  for(const p of state.products){
    if(!validId(p?.id) || ids.has(p.id) || !p.name || !Number.isSafeInteger(p.stock) ||
      (p.mode && (!["variants","packs"].includes(p.mode) || !p.options?.length ||
        p.options.some(o=>!validId(o.id) || !Number.isSafeInteger(o.price) ||
          (p.mode==="variants" && !Number.isSafeInteger(o.stock)))))) throw Error("damaged");
    ids.add(p.id);
  }
  return state;
}

function missing(before, rows) {
  const seen=new Set(before.map(row=>row.id));
  const add=[];
  for(const row of rows){
    if(!validId(row?.id)) throw Error("identifiers");
    if(seen.has(row.id)) continue;
    seen.add(row.id);
    add.push(row);
  }
  return add;
}

function preserve(out, from, keys) {
  for(const key of keys) {
    if(from && Object.hasOwn(from,key)) out[key]=from[key];
    else delete out[key];
  }
}

// El orden de llegada es el del registro, incluso cuando un puesto trabajó sin señal.
// Las ventas que ya estaban en la copia están descontadas de esas existencias.
function catalogItem(saved, live, later, stock) {
  const p=structuredClone(saved);
  preserve(p,live,["stallStock","publicPhotoId","photoUpload"]);
  if(live) {
    preserve(p,live,["trackStock","templates"]);
    if(live.photo) preserve(p,live,["photo","cloudPhotoId"]);
    // Mantener el conteo de cartones y los ajustes hechos desde la copia.
    if(live.printing || p.printing) {
      const cost=p.printing?.unitCost;
      preserve(p,live,["printing"]);
      if(p.printing) {
        p.printing={...p.printing};
        if(cost) p.printing.unitCost=cost;
        else delete p.printing.unitCost;
      }
    }
    if((p.mode||"simple")!==(live.mode||"simple")) return null;
    if(stock && (saved.trackStock===false)!==(live.trackStock===false)) return null;
    if(p.mode) {
      const known=new Set(p.options.map(o=>o.id));
      // Nunca quitar una variante o una promoción creada después.
      const added=live.options.filter(o=>!known.has(o.id));
      if(added.length) p.options.push(...structuredClone(added));
      if(p.mode==="packs" && new Set(p.options.map(o=>o.size)).size!==p.options.length) return null;
      if(new Set(p.options.map(o=>o.label.toLowerCase())).size!==p.options.length) return null;
      if(added.length) p.price=Math.min(...p.options.map(o=>o.price));
    }
  } else {
    // El contador histórico está ligado a las posiciones del catálogo original.
    delete p.printing;
    delete p.templates;
  }
  const recalc=(!live || stock) && saved.trackStock!==false && p.trackStock!==false;
  if(p.mode==="variants"){
    const current=new Map(live?.options.map(o=>[o.id,o]));
    const original=new Set(saved.options.map(o=>o.id));
    for(const option of p.options){
      if(!recalc && current.has(option.id)) option.stock=current.get(option.id).stock;
      else if(original.has(option.id) && p.trackStock!==false) {
        for(const line of later) if(line.optionId===option.id && line.trackStock!==false)
          option.stock-=line.qty*(line.packSize||1);
      }
      if(!Number.isSafeInteger(option.stock)) return null;
    }
    p.stock=p.options.reduce((n,o)=>n+o.stock,0);
  } else if(recalc) {
    for(const line of later) if(line.trackStock!==false) p.stock-=line.qty*(line.packSize||1);
  } else if(live) p.stock=live.stock;
  if(!Number.isSafeInteger(p.stock)) return null;
  try {validateDistribution(live,p);} catch {return null;}
  return p;
}

export function recoveryPlan(current, copy, scope, stock=false) {
  if(!["products","sales","all"].includes(scope)) throw Error("scope");
  checkState(copy);
  const changes=[], skipped=[];
  if(scope!=="sales"){
    const products=new Map(current.products.map(p=>[p.id,p]));
    const later=new Map(), oldIds=new Set(copy.sales.map(s=>s.id));
    for(const line of current.sales) {
      if(oldIds.has(line.id)) continue;
      if(!later.has(line.pid)) later.set(line.pid,[]);
      later.get(line.pid).push(line);
    }
    for(const saved of copy.products) {
      if(saved.trashed) continue;
      const live=products.get(saved.id);
      const product=catalogItem(saved,live,later.get(saved.id)||[],stock);
      if(!product) skipped.push(saved.name);
      else if(!equal(product,live)) changes.push({product,live});
    }
  }
  const sales=scope==="products" ? [] : missing(current.sales,copy.sales);
  const expenses=scope==="all" ? missing(current.expenses,copy.expenses) : [];
  const settings=scope==="all" && ["name","event","nightHours"].some(k=>!equal(current[k],copy[k]));
  return {changes,skipped,sales,expenses,settings,
    empty:!changes.length && !sales.length && !expenses.length && !settings};
}

// Lotes pequeños para catálogos grandes. Si la cuenta cambia entre lotes, el
// control de revisión frena el proceso y una nueva vista previa detecta lo que falta.
export function* recoverySteps(current, copy, plan, limit=300) {
  let state=current;
  const count=plan.changes.length+plan.sales.length+plan.expenses.length;
  if(count<=limit){
    const products=new Map(current.products.map(p=>[p.id,p]));
    for(const {product} of plan.changes) products.set(product.id,product);
    state={...current,products:plan.changes.length?[...products.values()]:current.products,sales:current.sales.concat(plan.sales),
      expenses:current.expenses.concat(plan.expenses)};
    if(plan.settings) preserve(state,copy,["name","event","nightHours"]);
    if(!plan.empty) yield state;
    return;
  }
  for(let start=0;start<plan.changes.length;start+=limit){
    const products=new Map(state.products.map(p=>[p.id,p]));
    for(const {product} of plan.changes.slice(start,start+limit)) products.set(product.id,product);
    state={...state,products:[...products.values()]};
    yield state;
  }
  for(const group of ["sales","expenses"]){
    for(let start=0;start<plan[group].length;start+=limit){
      state={...state,[group]:state[group].concat(plan[group].slice(start,start+limit))};
      yield state;
    }
  }
  if(plan.settings){
    state={...state};
    preserve(state,copy,["name","event","nightHours"]);
    yield state;
  }
}
