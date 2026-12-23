import {assignedAt, freeUnits, validateDistribution} from "./stock-puestos.js";
import {
  collection, doc, getDocFromServer, getDocsFromServer, increment, query, runTransaction, serverTimestamp, where
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {payments, tracksStock, validLine, saleCosts} from "./ventas.js";
import {estimatedBytes} from "./estado.js";

import {allowsStalls, sameMenu, stallMenu} from "./menu-puesto.js";
import {capacity} from "./planes.js";
import {shopDraft} from "./tienda.js";

export function checkSize(data) {
  const bytes = estimatedBytes(data);
  if (bytes >= 970 * 1024) throw Error("size");
  return bytes >= 700 * 1024;
}

// Keep only product IDs in the parent for the existing private R2 photo checks.
function header(state, revision) {
  return {
    schemaVersion: 2, revision,
    state: {name: state.name, event: state.event, products: state.products.map(p => ({id: p.id})),
      ...(state.nightHours?.length ? {nightHours:state.nightHours} : {})},
    saleCount: state.sales.length, expenseCount: state.expenses.length
  };
}

// Firestore cannot increment a field inside an array. Preserve option order and
// metadata, storing the individual counters in a map keyed by stable option ID.
function productDocument(product) {
  const {stock, ...item} = product;
  const variants = {};
  if (product.mode === "variants") {
    item.options = product.options.map(({stock: count, ...option}) => {
      variants[option.id] = count;
      return option;
    });
  }
  return {item, stock, variants};
}

function readProduct({item, stock, variants}) {
  const product = {...item, stock};
  if (item.mode === "variants") {
    product.options = item.options.map(o => ({...o, stock: variants[o.id]}));
  }
  return product;
}

function checkRevision(snapshot, expected, split) {
  const data = snapshot.data();
  if ((data?.revision ?? 0) !== expected || (data && (data.schemaVersion === 2) !== split)) {
    throw Error("conflict");
  }
}

// Old rules deny this read. Only switch formats after new rules are installed.
async function canMigrate(ref) {
  try {
    await getDocFromServer(doc(ref, "migration", "access"));
    return true;
  } catch (e) {
    if (e.code === "permission-denied") return false;
    throw e;
  }
}

async function migrate(ref, original) {
  const {state, revision} = original;
  const products = new Set(state.products.map(p => p.id));
  if (products.size !== state.products.length ||
      [...products].some(id => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id))) {
    throw Error("legacy-id");
  }
  const rows = state.products.map((p, position) => ({
    ref: doc(ref, "products", p.id), data: {...productDocument(p), position}
  }));
  for (const group of ["sales", "expenses"]) {
    state[group].forEach((item, position) => {
      rows.push({ref: doc(ref, group, "v1-" + position), data: {item, position}});
    });
  }
  // All batches are deterministic. Until the final commit every client reads
  // the old document. An interrupted migration can safely restart at batch 0.
  const next = header(state, revision + 1);
  for (let start = 0; start <= rows.length; start += 300) {
    const part = rows.slice(start, start + 300);
    const final = start + part.length === rows.length;
    await runTransaction(ref.firestore, async tx => {
      const current = await tx.get(ref);
      checkRevision(current, revision, false);
      for (const row of part) tx.set(row.ref, row.data);
      if (final) {
        tx.set(doc(ref, "migration", "v1"), original);
        tx.set(ref, next);
      }
    });
    if (final) break;
  }
  return {state, revision: next.revision, split: true};
}

// El comprobante conserva el cobro original. Aplicar la última corrección
// al leer mantiene una sola venta para caja, historial, CSV y stock.
function journalItem(row) {
  if (!row.payment) return row.item;
  const edits = [...row.pastPayments, row.payment].map(({pay,at}) => ({pay,at:at.toMillis()}));
  return {...row.item, pay:row.payment.pay, originalPay:row.item.originalPay ?? row.item.pay,
    paymentEdits:[...(row.item.paymentEdits || []),...edits]};
}

function history(snapshot, count, saved) {
  const rows = snapshot.docs.map(s => s.data()).filter(row => row.position < count);
  rows.sort((a, b) => a.position - b.position);
  if (saved.length + rows.length !== count || rows.some((row, i) => row.position !== saved.length + i)) {
    throw Error("incomplete");
  }
  return saved.concat(rows.map(journalItem));
}

async function readCollections(ref, data, copy) {
  // Las posiciones son estables. En equipos de confianza también buscamos
  // correcciones posteriores a la copia local, aunque no haya ventas nuevas.
  const saved = copy?.revision <= data.revision ? copy.state : null;
  async function journal(group, count) {
    const prior = saved?.[group];
    const rows = Array.isArray(prior) && prior.length <= count ? prior.slice() : [];
    const source = collection(ref, group);
    if (group === "sales" && rows.length) {
      const since = copy.paymentsSynced ? copy.revision : 0;
      if (since < data.revision) {
        const changes = await getDocsFromServer(query(source, where("payment.revision", ">", since)));
        for (const snapshot of changes.docs) {
          const row = snapshot.data();
          if (row.position < rows.length) rows[row.position] = journalItem(row);
        }
      }
    }
    if (rows.length === count) return rows;
    const tail = rows.length ? query(source, where("position", ">=", rows.length)) : source;
    return history(await getDocsFromServer(tail), count, rows);
  }
  const [products, sales, expenses] = await Promise.all([
    getDocsFromServer(collection(ref, "products")),
    journal("sales", data.saleCount), journal("expenses", data.expenseCount)
  ]);
  // A writer may have committed while the three independent queries ran.
  checkRevision(await getDocFromServer(ref), data.revision, true);
  const byId = new Map(products.docs.map(snapshot => [snapshot.id, snapshot.data()]));
  const state = {...data.state,
    products: data.state.products.map(({id}) => {
      const product = byId.get(id);
      if (product?.item.id !== id) throw Error("incomplete");
      return readProduct(product);
    }),
    sales, expenses
  };
  return {state, revision: data.revision, split: true};
}

// Las ventas migradas tienen IDs v1-... y las nuevas usan el ID de la línea.
// Localizarlas por su posición evita depender de cómo se creó la cuenta.
export async function correctPayment(ref, sales, positions, pay, revision) {
  if (!payments.includes(pay) || !positions.length || new Set(positions).size !== positions.length) throw Error("conflict");
  if (positions.length > 498) throw Error("batch");
  const source = collection(ref,"sales"), targets = new Map();
  for (let i=0; i<positions.length; i+=30) {
    const result = await getDocsFromServer(query(source, where("position","in",positions.slice(i,i+30))));
    for (const row of result.docs) targets.set(row.data().position,row.ref);
  }
  if (targets.size !== positions.length) throw Error("conflict");
  const first = sales[positions[0]];
  const written = await runTransaction(ref.firestore, async tx => {
    const root = await tx.get(ref);
    checkRevision(root,revision,true);
    if (root.data().saleCount !== sales.length) throw Error("conflict");
    const rows = await Promise.all(positions.map(pos => tx.get(targets.get(pos))));
    for (const [index, row] of rows.entries()) {
      const pos=positions[index], expected=sales[pos], data=row.data();
      if (!data || data.position !== pos || expected.pay === pay || expected.pay !== first.pay ||
          (positions.length > 1 && (!first.ticket || expected.ticket !== first.ticket || expected.stallId)) ||
          ["id","ticket","date","time","event","stallId","pid","price","qty"].some(key=>data.item[key] !== expected[key]) ||
          (data.payment?.pay ?? data.item.pay) !== expected.pay) throw Error("conflict");
      const pastPayments = data.payment ? [...data.pastPayments,data.payment] : [];
      tx.update(row.ref,{payment:{pay,at:serverTimestamp(),revision:revision+1},pastPayments});
      if (data.item.stallId) tx.update(doc(ref,"staffOrders",row.id),{correctedPay:pay});
    }
    tx.update(ref,{revision:revision+1});
    return rows.map(row=>row.data());
  });
  // Una lectura trae la hora del servidor que comparten todas las líneas.
  // Si el servidor ya tiene otra versión, el llamador vuelve a sincronizar.
  const latest = await getDocFromServer(targets.get(positions[0])).catch(()=>null);
  const payment = latest?.data()?.payment;
  if (payment?.revision !== revision+1 || payment.pay !== pay) return null;
  return written.map(data=>journalItem({...data, payment,
    pastPayments:data.payment ? [...data.pastPayments,data.payment] : []}));
}

export async function openBusiness(ref, snapshot, active, initial, copy) {
  for (let attempt = 0; ; attempt++) {
    const data = snapshot.data();
    if (data?.schemaVersion === 2) {
      try {
        return await readCollections(ref, data, copy);
      } catch (error) {
        if (error.message !== "conflict" || attempt >= 3) throw error;
      }
    } else {
      const legacy = {state: data?.state ?? initial(), revision: data?.revision ?? 0, split: false};
      if (!active || !await canMigrate(ref)) return legacy;
      if (!data) return {...legacy, split: true};
      try {
        return await migrate(ref, data);
      } catch (error) {
        if (error.message !== "conflict" || attempt >= 3) {
          // Read the authoritative root again even after an ambiguous timeout.
          const latest = await getDocFromServer(ref);
          if (latest.data()?.schemaVersion === 2) return readCollections(ref, latest.data());
          if (latest.data()?.revision !== data.revision) throw error;
          return {...legacy, migrationPending: true};
        }
      }
    }
    snapshot = await getDocFromServer(ref);
  }
}

export async function saveBusiness(ref, before, next, revision, split, unpublishId, syncShop, catalog, plan, assignment = null, contact = null, recovery = false) {
  if (next.products.length > Math.max(capacity(plan), before.products.length)) throw Error("limit");
  const data = split ? header(next, revision + 1) : {state: next, revision: revision + 1};
  let large = checkSize(data);
  const changes = [], changedPhotos = new Set();
  if (split) {
    const prior = new Map(before.products.map(p => [p.id, p]));
    for (const p of next.products) {
      if (JSON.stringify(p) === JSON.stringify(prior.get(p.id))) continue;
      if (prior.get(p.id)?.photo?.id !== p.photo?.id) changedPhotos.add(p.id);
      validateDistribution(prior.get(p.id), p);
      const value = productDocument(p);
      large = checkSize(value) || large;
      changes.push([doc(ref, "products", p.id), value]);
    }
    for (let position = before.expenses.length; position < next.expenses.length; position++) {
      const item = next.expenses[position];
      changes.push([doc(ref, "expenses", item.id), {item, position}]);
    }
    if (before.sales.length !== next.sales.length) {
      // Los importes existentes nunca se vuelven a guardar. Los movimientos
      // faltantes ya estaban contabilizados en la copia de stock del titular.
      if (!recovery || next.sales.length < before.sales.length ||
          before.sales.some((line,i)=>line!==next.sales[i])) throw Error("conflict");
      for (let position=before.sales.length; position<next.sales.length; position++){
        const item=next.sales[position];
        changes.push([doc(ref,"sales",item.id),{item,position}]);
      }
    }
    if (changes.length > 498) throw Error("batch");
  }
  const stalls = split ? await changedStalls(ref, before, next, plan, changedPhotos.size) : [];
  return runTransaction(ref.firestore, async tx => {
    checkRevision(await tx.get(ref), revision, split);
    if (recovery) {
      const entries=changes.filter(([target])=>target.parent.id!=="products");
      // Una venta que llegó entre la vista previa y el guardado debe provocar
      // una nueva lectura, nunca un segundo descuento o un reemplazo.
      if ((await Promise.all(entries.map(([target])=>tx.get(target)))).some(d=>d.exists()))
        throw Error("conflict");
    }
    if (assignment) {
      const stall = await tx.get(doc(ref, "stalls", assignment.id));
      if (!split || !stall.exists() || stall.data().version !== assignment.version) throw Error("conflict");
    }
    const menus = [];
    for (const snapshot of await Promise.all(stalls.map(target => tx.get(target)))) {
      const s = snapshot.data();
      if (!s || (!s.enabled && !Object.values(s.menu).some(p=>p.preview))) continue;
      const menu = stallMenu(next.products, s.selected, s.menu, changedPhotos);
      if (sameMenu(s.menu, menu)) continue;
      checkSize({...s, menu});
      menus.push([snapshot.ref, menu]);
    }
    if (changes.length + menus.length > 498) throw Error("batch");
    let shop;
    if (syncShop || contact) {
      const shopRef = doc(ref.firestore, "shops", ref.id);
      let settings = (await tx.get(shopRef)).data();
      if (contact) {
        // El teléfono se guarda junto al comercio, sin publicar la tienda.
        // No pisar cambios de otro dispositivo ni publicar un número por sorpresa.
        if ((settings?.phone || "") !== contact.previous || !!settings?.published !== contact.published) throw Error("conflict");
        settings = {...(settings || shopDraft()), phone:contact.phone};
      }
      shop = null;
      if (settings) {
        if (unpublishId !== null) settings.selected = settings.selected.filter(id => id !== unpublishId);
        shop = catalog(settings, next);
        large = checkSize(shop) || large;
        tx.set(shopRef, shop);
      }
    }
    for (const [target, menu] of menus) tx.update(target, {menu, version:crypto.randomUUID()});
    for (const [target, value] of changes) tx.set(target, value);
    tx.set(ref, data);
    return {shop, large};
  });
}

export async function publishShop(ref, revision, settings, previousPhone) {
  checkSize(settings);
  await runTransaction(ref.firestore, async tx => {
    const shopRef = doc(ref.firestore, "shops", ref.id);
    const [business,shop] = await Promise.all([tx.get(ref),tx.get(shopRef)]);
    if (!business.exists() || business.data().revision !== revision ||
        (shop.data()?.phone || "") !== previousPhone) throw Error("conflict");
    tx.set(shopRef, settings);
  });
}

// Each line keeps its original price and packaging. A ticket is committed as
// one transaction, so the first line also serves as the receipt on retries.
export function applyTicket(products, lines, offline) {
  const changes = new Map();
  for (const line of lines) {
    const p = products.get(line.pid);
    const units = line.qty * (line.packSize || 1);
    if (!Number.isSafeInteger(units) || units < 1) throw Error("quantity");
    const variant = p?.mode === "variants" && p.options.find(o => o.id === line.optionId);
    const expectedMode = line.modeAtSale || (line.optionId ? "variants" : "simple");
    // Honor the stock policy at the time of sale. If settings changed on
    // another device, do not silently adjust newly counted inventory.
    if (!p || tracksStock(line) !== tracksStock(p) ||
        (p.mode || "simple") !== expectedMode || (p.mode === "variants" && !variant)) {
      if (!offline) throw Error("conflict");
      if (tracksStock(line)) line.stockReview = true;
      continue;
    }
    if (!offline && p.trashed) throw Error("conflict");
    if (!tracksStock(p)) continue;
    if (!offline && freeUnits(p, variant) < units) throw Error("stock");
    // Las ventas del vendedor ya se cobraron. Conservamos el faltante aunque
    // la venta se reciba después de agotar las unidades de este puesto.
    const allocation = line.stallId && assignedAt(p, line.stallId, variant ? variant.id : null);
    if (allocation) {
      if (!Number.isSafeInteger(allocation.qty - units)) throw Error("quantity");
      allocation.qty -= units;
    }
    const change = changes.get(p.id) || {stock: 0, variants: new Map()};
    change.stock -= units;
    p.stock -= units;
    if (variant) {
      variant.stock -= units;
      change.variants.set(variant.id, (change.variants.get(variant.id) || 0) - units);
    }
    changes.set(p.id, change);
  }
  return changes;
}

// Only the owner turns a validated sale into a private accounting entry.
// Its receipt, inventory counters, shop and pending flag commit together.
function staffLine(id, order, product) {
  const {pid, name, cat, mode, qty, option, choice, pay, date, employee, seller, stall, stallName} = order;
  const variant = mode === "variants" && product?.options?.find(o => o.id === option);
  const basis = mode === "variants" ? variant : product;
  const line = {
    id, ticket:id, pid, name, cat, qty, price:choice.price, pay, date, event:stallName,
    ...saleCosts(product, basis, choice.size),
    stallId:stall, employee, seller,
    // La hora del servidor viene del comprobante original, no del momento
    // en que el titular volvió a abrir la aplicación.
    receivedAt:order.received.toMillis(),
    ...(order.time ? {time:order.time} : {}),
    ...(order.calendarDate ? {calendarDate:order.calendarDate} : {}),
    ...(mode === "simple" ? {} : {
      modeAtSale:mode, optionId:option, optionLabel:choice.label, packSize:choice.size
    }),
    ...(product && !tracksStock(product) ? {trackStock:false} : {})
  };
  if (!validLine(line)) throw Error("quantity");
  return line;
}

export function pendingOrders(ref) {
  return query(collection(ref, "staffOrders"), where("pending", "==", true));
}

export async function settleOrders(ref, orders, updateCatalog, current) {
  const sorted = [...orders].sort((a,b) => a.data().received.toMillis() - b.data().received.toMillis());
  const results = [];
  let failed;
  for (const order of sorted) {
    if (!current()) break;
    const line = {id:order.id, ticket:order.id, pid:order.data().pid};
    try { results.push(await commitTicket(ref, [line], true, updateCatalog, order.ref)); }
    catch (error) {
      if (!navigator.onLine || error.code === "unavailable" || error.code === "permission-denied") throw error;
      // A single incompatible product must not block the rest of the queue.
      failed = error;
    }
  }
  if (failed) throw failed;
  return results;
}

// Refresh just the menus affected by catalog changes. Sales and stock
// adjustments leave the shared price lists alone.
async function changedStalls(ref, before, next, plan, photosChanged) {
  if ((!allowsStalls(plan) && plan !== 'basico') || before.products === next.products ||
      (!photosChanged && sameMenu(stallMenu(before.products), stallMenu(next.products)))) return [];
  try {
    const result = await getDocsFromServer(collection(ref, "stalls"));
    return result.docs.map(s => s.ref);
  } catch (error) {
    // During rollout, the previous rules deny the entire new collection.
    if (error.code === "permission-denied") return [];
    throw error;
  }
}


export async function commitTicket(ref, lines, offline, updateCatalog, staffRef = null) {
  const ids = [...new Set(lines.map(line => line.pid))];
  if (ids.length + lines.length > 498) throw Error("batch");
  const receipts = lines.map(line => doc(ref, "sales", line.id));
  const targets = ids.map(id => doc(ref, "products", id));
  const shopRef = doc(ref.firestore, "shops", ref.id);
  let seen;
  const commit = () => runTransaction(ref.firestore, async tx => {
    const [header, first, shop, ...snapshots] = await Promise.all(
      [ref, receipts[0], shopRef, ...targets].map(target => tx.get(target))
    );
    const data = header.data();
    seen = data?.revision;
    if (data?.schemaVersion !== 2) throw Error("conflict");
    if (first.exists()) {
      if (first.data().item.ticket !== lines[0].ticket) throw Error("conflict");
      return {duplicate: true};
    }
    const order = staffRef && (await tx.get(staffRef)).data();
    if (staffRef && (!order?.pending || order.pid !== lines[0].pid)) throw Error("conflict");
    const products = new Map();
    for (const snapshot of snapshots) {
      if (snapshot.exists() && data.state.products.some(p => p.id === snapshot.id)) {
        products.set(snapshot.id, readProduct(snapshot.data()));
      }
    }
    const sales = order ? [staffLine(staffRef.id, order, products.get(order.pid))] : structuredClone(lines);
    const changes = applyTicket(products, sales, offline);
    for (const [id, change] of changes) {
      const counters = {stock: increment(change.stock)};
      // La misma transacción confirma el recibo y ambos saldos. El documento
      // ya se leyó dentro de la transacción, por lo que un reintento lo recalcula.
      if (order && products.get(id).stallStock) {
        counters.item = {stallStock:products.get(id).stallStock};
      }
      if (change.variants.size) {
        counters.variants = Object.fromEntries([...change.variants].map(([key, delta]) => [key, increment(delta)]));
      }
      tx.set(doc(ref, "products", id), counters, {merge: true});
    }
    sales.forEach((item, i) => {
      tx.set(receipts[i], {item, position: data.saleCount + i});
    });
    let catalog;
    if (shop.exists() && shop.data().products.some(p => changes.has(p.id))) {
      catalog = updateCatalog(shop.data(), products);
      checkSize(catalog);
      tx.set(shopRef, catalog);
    }
    if (staffRef) tx.update(staffRef, {pending:false});
    tx.update(ref, {revision: increment(1), saleCount: increment(sales.length)});
    const revision = data.revision + 1;
    if (staffRef) return {revision, line:sales[0], product:products.get(order.pid), catalog};
    return {revision};
  });
  // Rules can see a newer journal position before the SDK detects a
  // transaction conflict. Retry only when the server confirms a new revision.
  for (let attempt = 0; ; attempt++) {
    try { return await commit(); }
    catch (error) {
      if (attempt >= 3 || error.code !== "permission-denied" || !seen) throw error;
      const latest = await getDocFromServer(ref);
      if (!(latest.data()?.revision > seen)) throw error;
    }
  }
}
