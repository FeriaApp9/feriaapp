import {freeUnits} from "./stock-puestos.js";
// Shared by the full checkout and one-tap sales. Money is stored in cents.
// Una misma lectura del reloj para la fecha y la hora, incluso a medianoche.
// Se toma al cobrar y se conserva al reintentar el envío sin señal.
export function saleMoment(now = new Date()) {
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString();
  return {date:stamp.slice(0,10), time:stamp.slice(11,19)};
}

export const payments = ["Efectivo", "Transferencia", "QR", "Tarjeta"];
export const tracksStock = (p) => p.trackStock !== false;
export const stockOf = (p, o) =>
  !tracksStock(p) ? Infinity : Math.max(0, Math.floor(freeUnits(p, o) / (o?.size || 1)));

// Costo por presentación. El desglose por unidad física ya está incluido en cost.
// También se usa al recibir ventas de puestos, solo desde la cuenta titular.
export function saleCosts(product, basis, size = 1) {
  const printUnitCost = product?.printing?.enabled ? product.printing.unitCost || 0 : 0;
  const cost = ((basis?.cost || 0) + (basis?.extra || 0) + printUnitCost) * size;
  return printUnitCost ? {cost, printUnitCost} : {cost};
}

export function saleLine(p, o, qty) {
  const size = o?.size || 1;
  return {
    pid: p.id,
    name: p.name,
    cat: p.cat || "General",
    qty,
    price: o?.price ?? p.price,
    ...saleCosts(p, p.mode === "variants" ? o : p, size),
    ...(p.mode ? { modeAtSale: p.mode } : {}),
    ...(!tracksStock(p) ? { trackStock: false } : {}),
    ...(o ? { optionId: o.id, optionLabel: o.label, packSize: size } : {}),
  };
}

export const validCosts = p => (p.options?.length ? p.options : [null])
  .every(o=>Number.isSafeInteger(saleLine(p,o,1).cost));

export function validLine(line) {
  return (
    Number.isSafeInteger(line.qty) &&
    line.qty > 0 &&
    [line.price, line.cost, line.packSize || 1].every((n) => Number.isSafeInteger(n * line.qty))
  );
}

export function salePreferences(uid) {
  const key = "feriaapp-venta-rapida:" + uid;
  let quick = false;
  try {
    quick = localStorage.getItem(key) === "1";
  } catch {}
  return {
    quick,
    pay: payments[0],
    category: "",
    search: "",
    lastTap: null,
    setQuick(value) {
      this.quick = value;
      try {
        localStorage.setItem(key, value ? "1" : "0");
      } catch {}
    },
  };
}

const normalized = (text) =>
  text
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

// Productos y ventas comparten los filtros, cada pantalla conserva su propia selección.
export function productFilters(products, prefs, escape, drive) {
  const categories = [...new Set(products.map((p) => p.cat || "General"))].sort((a, b) =>
    a.localeCompare(b, "es"),
  );
  if (!categories.includes(prefs.category)) prefs.category = "";
  return `
      <div class="quick-tools">
        <input type="search" aria-label="Buscar producto" placeholder="Buscar producto…" id="quick-search">
        ${drive ? '<button type="button" data-connect-drive data-compact="Fotos de Drive" title="Conectar o cambiar cuenta de Drive">Fotos de Drive</button>' : ""}
      </div>
      <div class="quick-cats" role="group" aria-label="Categorías" ${categories.length < 2 ? "hidden" : ""}>
        ${["", ...categories].map((name) => `<button type="button" data-cat="${escape(name)}" aria-pressed="${prefs.category === name}">${escape(name || "Todas")}</button>`).join("")}
      </div>`;
}

export function bindProductFilters(root, prefs, cards, onFilter) {
  const search = root.querySelector("#quick-search");
  const buttons = root.querySelectorAll("[data-cat]");
  const empty = root.querySelector("#quick-empty");
  const entries = cards.map(({p, button}) => ({
    p, button,
    keywords: normalized([p.name, p.cat || "General", ...(p.options || []).map(o => o.label)].join(" ")),
  }));
  function filter() {
    const query = normalized(prefs.search.trim());
    const shown = [];
    for (const {p, button, keywords} of entries) {
      button.hidden =
        !!(prefs.category && prefs.category !== (p.cat || "General")) || !keywords.includes(query);
      if (!button.hidden) shown.push(p);
    }
    empty.hidden = shown.length > 0;
    onFilter(shown);
  }
  for (const button of buttons) {
    button.onclick = () => {
      prefs.category = button.dataset.cat;
      buttons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
      filter();
    };
  }
  search.value = prefs.search;
  search.oninput = () => {
    prefs.search = search.value;
    filter();
  };
  filter();
}

// Both modes share the picker. Only the caller decides whether a tap can charge.
export function salePicker(root, products, prefs, {
  money, escape, photo, connect, pick, remaining = stockOf, onFilter, onQuantity, onPayment,
}) {
  const full = root.id === "full-sale";
  const qtyId = full ? "qty" : "quick-qty";
  const hasPhotos = products.some((p) => p.photo?.id);
  root.insertAdjacentHTML("afterbegin", `
      <div class="quick-head">
        <div class="quick-pay" role="group" aria-label="Medio de pago">
          ${payments.map((name) => `<button type="button" data-payment="${name}" aria-pressed="${prefs.pay === name}">${name}</button>`).join("")}
        </div>
        <div class="quick-row">
          <label for="${qtyId}">Cantidad</label>
          <div class="quick-step">
            <button type="button" aria-label="Restar una unidad" id="quick-minus" disabled>−</button>
            <input id="${qtyId}" type="number" inputmode="numeric" step="1" min="1" required value="1">
            <button type="button" aria-label="Sumar una unidad" id="quick-plus">+</button>
          </div>
        </div>
        ${full ? '<button type="button" id="see-basket" hidden></button>' : ""}
      </div>
      ${productFilters(products, prefs, escape, hasPhotos || full)}
      <p class="quick-hint">${full
        ? "Tocá un producto para elegirlo y revisar la venta."
        : "Tocá el producto o su variante para registrar la venta."}</p>
      <div class="quick-grid"></div>
      <p id="quick-empty" role="status" hidden>Sin resultados. Probá otra categoría o búsqueda.</p>`);
  const $ = (selector) => root.querySelector(selector);
  const qty = $("#" + qtyId);
  const grid = $(".quick-grid"),
    minus = $("#quick-minus");
  const cards = products.map((p) => {
    const button = document.createElement("button");
    button.type = "button";
    if (full) button.dataset.saleId = p.id;
    else button.dataset.quickId = p.id;
    const options = p.options?.length ? p.options : null;
    const label = options
      ? p.mode === "packs"
        ? "Elegí un pack"
        : "Elegí " + (p.axis || "opción").toLocaleLowerCase("es")
      : "";
    button.innerHTML = `${p.photo?.id ? photo(p) : ""}<strong>${escape(p.name)}</strong>
      <span class="quick-price"></span><small></small>`;
    const price = button.querySelector(".quick-price");
    const note = button.lastElementChild;
    button.onclick = (event) => {
      if (!root.isConnected || !qty.reportValidity() || button.disabled) return;
      pick(p, event);
    };
    grid.append(button);
    return { p, button, options, label, price, note };
  });

  function update() {
    const count = qty.valueAsNumber;
    const valid = Number.isSafeInteger(count) && count > 0;
    minus.disabled = !valid || count === 1;
    for (const { p, button, options, label, price, note } of cards) {
      if (button.hidden) continue;
      const enough = options ? options.filter((o) => remaining(p, o) >= count) : null;
      const left = options ? null : remaining(p);
      const available = options ? enough.length > 0 : left >= count;
      button.disabled = !valid || !available;
      const value = options ? Math.min(...(available ? enough : options).map((o) => o.price)) : p.price;
      price.textContent =
        valid && Number.isSafeInteger(count * value)
          ? (options ? "Desde " : "") + money(value * count)
          : "—";
      note.textContent = !valid
        ? "Revisá la cantidad"
        : !available
          ? "Stock insuficiente"
          : options
            ? label + " ›"
            : tracksStock(p)
              ? "Stock " + left
              : "";
      note.hidden = !note.textContent;
    }
  }

  const payButtons = root.querySelectorAll("[data-payment]");
  for (const button of payButtons) {
    button.onclick = () => {
      prefs.pay = button.dataset.payment;
      payButtons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
      onPayment?.();
    };
  }
  function quantityChanged() {
    update();
    onQuantity?.();
  }
  qty.oninput = quantityChanged;
  qty.onfocus = () => qty.select();
  minus.onclick = () => {
    qty.stepDown();
    quantityChanged();
  };
  $("#quick-plus").onclick = () => {
    qty.stepUp();
    quantityChanged();
  };
  bindProductFilters(root, prefs, cards, shown => {
    update();
    onFilter?.(shown);
  });
  if (hasPhotos || full) connect(root);
  return {qty, update};
}

export function quickSale(view, products, prefs, { money, escape, photo, connect, sell, warn, staff = false }) {
  view.innerHTML = '<section id="quick-sale" aria-label="Venta rápida"></section>';
  const root = view.querySelector("#quick-sale");
  const {qty, update} = salePicker(root, products, prefs, {
    money, escape, photo, connect,
    pick(p, event) {
      if (p.options?.length) choose(p, p.options);
      else charge(p, null, event);
    },
  });

  function choose(p, options) {
    const dialog = document.createElement("dialog");
    dialog.className = "quick-options";
    dialog.setAttribute("aria-labelledby", "quick-title");
    const count = qty.valueAsNumber;
    const caption =
      p.mode === "packs" ? (count === 1 ? "pack" : "packs") : count === 1 ? "unidad" : "unidades";
    dialog.innerHTML = `<h2 id="quick-title">${escape(p.name)}</h2>
      <p>${count} ${caption} · ${prefs.pay}</p>
      <strong>${escape(p.axis || "Opción")}</strong>`;
    for (const o of options) {
      const b = document.createElement("button");
      const left = stockOf(p, o);
      b.type = "button";
      b.disabled = left < count;
      b.innerHTML = `<span>${escape(o.label)}</span><strong>${b.disabled ? (left <= 0 ? "Agotado" : "Stock insuficiente") : money(o.price * count)}</strong>`;
      b.onclick = (event) => {
        dialog.close();
        charge(p, o, event);
      };
      dialog.append(b);
    }
    const cancel = document.createElement("button");
    cancel.textContent = "Cancelar";
    cancel.type = "button";
    cancel.onclick = () => dialog.close();
    dialog.append(cancel);
    dialog.onclose = () => dialog.remove();
    root.append(dialog);
    dialog.showModal();
  }

  async function charge(p, option, event) {
    // A seller has no cost or inventory data.
    const line = staff ? {pid:p.id, optionId:option?.id, name:p.name, price:option?.price ?? p.price,
      qty:qty.valueAsNumber, packSize:option?.size || 1, cost:0} : saleLine(p, option, qty.valueAsNumber);
    if (!root.isConnected || !validLine(line)) return warn("Revisá la cantidad y el importe.");
    // Keep the guard across redraws, even when a fast save moves another card under the finger.
    const now = performance.now(),
      last = prefs.lastTap,
      pay = prefs.pay;
    const key = JSON.stringify([line.pid, line.optionId, line.qty, pay]);
    const point = event.detail ? [event.clientX, event.clientY] : null;
    if (last && now - last.time < 420) {
      const sameSpot =
        point &&
        last.point &&
        !option &&
        Math.hypot(point[0] - last.point[0], point[1] - last.point[1]) < 18;
      if (key === last.key || sameSpot) return;
    }
    prefs.lastTap = { time: now, key, point };
    const result = await sell(line, pay);
    if (staff && result && root.isConnected) { qty.value = "1"; update(); }
    if (!result || (staff ? !root.isConnected : !view.querySelector('#mode-quick[aria-pressed="true"]'))) return;
    const toast = document.createElement("div");
    toast.className = "quick-toast";
    toast.setAttribute("role", "status");
    const item = line.name + (option ? " · " + option.label : "");
    toast.innerHTML = `<strong>${result === "pending" ? "Venta pendiente de sincronizar" : result === "sending" ? "Venta guardada en el dispositivo" : "Venta registrada"}</strong>
      <span>${line.qty} × ${escape(item)} · ${money(line.price * line.qty)} · ${pay}</span>`;
    toast.onclick = () => toast.remove();
    view.querySelector(".quick-toast")?.remove();
    view.append(toast);
    setTimeout(() => toast.remove(), 3400);
  }
}
