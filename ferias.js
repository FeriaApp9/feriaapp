// El campo event sigue siendo una etiqueta legible en ambas versiones de los
// datos. Cada edición tiene su propio nombre con las fechas en orden local.
const separator = " · 📅 ";
const iso = d => d.toISOString().slice(0, 10);
const utc = day => new Date(day + "T00:00:00Z");
const valid = day => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(+utc(day)) && iso(utc(day)) === day;
export const shortDate = day => valid(day) ? day.split("-").reverse().join("/") : String(day ?? "");
const orderedDays = days => [...new Set(days)].sort();

export function eventKey(name, days) {
  return days.length ? name + separator + orderedDays(days).map(shortDate).join(", ") : name;
}

export function fairInfo(label) {
  const plain = {name: label || "General", days: []};
  const at = typeof label === "string" ? label.lastIndexOf(separator) : -1;
  if (at < 1) return plain;
  const name = label.slice(0, at);
  const days = label.slice(at + separator.length).split(", ").map(s => s.split("/").reverse().join("-"));
  if (!days.every(valid) || eventKey(name, days) !== label) return plain;
  return {name, days};
}

export function daySummary(days) {
  const ranges = [];
  for (let i = 0; i < days.length; i++) {
    const first = days[i];
    while (i + 1 < days.length && utc(days[i+1]) - utc(days[i]) === 86400000) i++;
    ranges.push(shortDate(first) + (first !== days[i] ? " al " + shortDate(days[i]) : ""));
  }
  return ranges.join(", ");
}

export function eventLabel(key) {
  const {name, days} = fairInfo(key);
  return days.length ? name + " · " + daySummary(days) : name;
}

// En selectores angostos se muestra la fecha de inicio. Si coincide con otra
// edición se usan ambas etiquetas completas para poder distinguirlas.
export function eventOptions(element, keys) {
  const choices = keys.map(key => {
    const {name, days} = fairInfo(key);
    return [key, days.length ? name + " · " + shortDate(days[0]) : name];
  });
  const counts = new Map();
  for (const [,label] of choices) counts.set(label, (counts.get(label) || 0) + 1);
  for (const [key,label] of choices) {
    const option = new Option(counts.get(label) > 1 ? eventLabel(key) : label, key);
    option.title = eventLabel(key);
    element.add(option);
  }
}

// Los puestos conservan el lugar declarado en su comprobante.
export function eventsOf(db, includeStalls = false) {
  const keys = new Set([db.event || "General"]);
  if (Array.isArray(db.nightHours)) {
    for (const row of db.nightHours) if (isCutoff(row?.cutoff) && fairInfo(row.event).days.length) keys.add(row.event);
  }
  for (const row of db.sales) if (includeStalls || !row.stallId) keys.add(row.event || "General");
  for (const row of db.expenses) keys.add(row.event || "General");
  return [...keys].sort((a,b) => a.localeCompare(b, "es"));
}

export function eventForSale(key, day) {
  const {days} = fairInfo(key);
  return days.length && !days.includes(day) ? "General" : (key || "General");
}

// La hora se configura por edición y no modifica su identificador. Un cambio
// de horario jamás se vuelve a aplicar a los comprobantes ya emitidos.
export const isCutoff = hour => typeof hour === "string" && /^(0\d|1[01]):[0-5]\d$/.test(hour) && hour !== "00:00";
export function fairCutoff(db, event = db.event) {
  const hour = Array.isArray(db.nightHours) && db.nightHours.find(row => row?.event === event)?.cutoff;
  return isCutoff(hour) ? hour : "";
}

export function setFair(db, event, cutoff) {
  const nightHours = Array.isArray(db.nightHours) ? db.nightHours.filter(row => row?.event !== event) : [];
  if (isCutoff(cutoff) && fairInfo(event).days.length) nightHours.push({event, cutoff});
  const next = {...db, event};
  if (nightHours.length) next.nightHours = nightHours;
  else delete next.nightHours;
  return next;
}

// date identifica la jornada en caja, en los gastos y en la consulta del
// puesto. Si cruza medianoche, calendarDate conserva el día real del cobro.
// Restar en UTC evita los cambios de horario del dispositivo.
export function workMoment(moment, cutoff, days = []) {
  if (!isCutoff(cutoff) || !moment.time || moment.time.slice(0,5) >= cutoff || !valid(moment.date)) return moment;
  const previous = iso(new Date(+utc(moment.date) - 86400000));
  if (days.length && !days.includes(previous)) return moment;
  return {...moment, date:previous, calendarDate:moment.date};
}

export function fairMoment(db, moment, event = db.event) {
  return workMoment(moment, fairCutoff(db, event), fairInfo(event).days);
}

export function nightEditor(host, initial = "") {
  host.innerHTML = `
    <div class="night-setting">
      <label class="night-toggle"><input type="checkbox" class="night-enabled"> Jornada nocturna</label>
      <div hidden>
        <label>Hora de corte del día siguiente
          <input class="night-cutoff" type="time" min="00:01" max="11:59" step="60" required>
        </label>
        <small role="status"></small>
      </div>
    </div>`;
  const enabled = host.querySelector(".night-enabled");
  const hour = host.querySelector(".night-cutoff");
  const details = host.querySelector(".night-setting > div");
  function refresh() {
    details.hidden = hour.disabled = !enabled.checked;
    details.querySelector("small").textContent = isCutoff(hour.value) ?
      "Desde medianoche y hasta antes de las " + hour.value +
      ", las ventas siguen en la jornada anterior. Se guarda la hora real. Solo afecta a ventas nuevas." :
      "Elegí una hora entre las 00:01 y las 11:59.";
  }
  function reset(cutoff) {
    enabled.checked = isCutoff(cutoff);
    hour.value = enabled.checked ? cutoff : "04:00";
    refresh();
  }
  enabled.onchange = hour.oninput = refresh;
  reset(initial);
  return {reset, read:() => enabled.checked ? hour.value : ""};
}

// Un solo comprobante guarda el importe original. El resto en centavos
// corresponde a las primeras jornadas, siempre antes de filtrar el informe.
export function portions(item) {
  const days = item.allocationDates;
  if (!Array.isArray(days) || !days.length || !days.every(valid)) return [item];
  const sorted = orderedDays(days);
  const share = Math.floor(item.amount / sorted.length);
  const extra = item.amount % sorted.length;
  return sorted.map((date, i) => ({...item, date, amount: share + Number(i < extra)}));
}

export function calendar(host, today, selected = [], enabled = false, cutoff = "") {
  const days = new Set(selected);
  let month;
  host.innerHTML = `
    <label class="fair-toggle"><input type="checkbox" id="fair-dated"> Elegir días de la feria</label>
    <fieldset class="fair-calendar" hidden>
      <small>Tocá cada día de feria, aunque sean de distintos meses. Volvé a tocarlo para quitarlo.</small>
      <div class="month-nav">
        <button type="button" aria-label="Mes anterior" data-move="-1">‹</button>
        <strong aria-live="polite"></strong>
        <button type="button" aria-label="Mes siguiente" data-move="1">›</button>
      </div>
      <div class="weekdays" aria-hidden="true">${"LMXJVSD".split("").map(x=>"<span>"+x+"</span>").join("")}</div>
      <div class="month-days" role="group" aria-label="Días de la feria"></div>
      <div class="fair-actions">
        <button type="button" id="fair-today">Marcar hoy</button>
        <button type="button" id="fair-clear">Limpiar</button>
      </div>
      <p class="fair-summary" role="status"></p>
      <div class="night-options"></div>
    </fieldset>
    <small class="no-calendar">Sin fechas, el lugar sigue activo hasta que lo cambies.</small>`;
  const toggle = host.querySelector("#fair-dated");
  const panel = host.querySelector(".fair-calendar");
  const grid = host.querySelector(".month-days");
  const summary = host.querySelector(".fair-summary");
  const night = nightEditor(host.querySelector(".night-options"), cutoff);
  function refresh() {
    const list = [...days].sort();
    summary.textContent = list.length ? list.length + (list.length === 1 ? " día" : " días") + " · " + daySummary(list)
      : "Elegí al menos un día o desmarcá la opción para usar un lugar fijo.";
    host.querySelector("#fair-clear").disabled = !list.length;
  }
  function renderMonth() {
    const d = utc(month + "-01");
    panel.querySelector("strong").textContent = d.toLocaleDateString("es-AR", {month:"long", year:"numeric", timeZone:"UTC"});
    grid.replaceChildren();
    for (let i = 0; i < (d.getUTCDay() + 6) % 7; i++) grid.append(document.createElement("span"));
    const current = d.getUTCMonth();
    while (d.getUTCMonth() === current) {
      const day = iso(d), b = document.createElement("button");
      b.type = "button";
      b.dataset.day = day;
      b.setAttribute("aria-label", shortDate(day));
      b.setAttribute("aria-pressed", String(days.has(day)));
      if (today === day) b.setAttribute("aria-current","date");
      b.textContent = d.getUTCDate();
      grid.append(b);
      d.setUTCDate(d.getUTCDate()+1);
    }
    refresh();
  }
  function show() {
    panel.hidden = panel.disabled = !toggle.checked;
    host.querySelector(".no-calendar").hidden = toggle.checked;
    if (toggle.checked) renderMonth();
  }
  toggle.onchange = show;
  panel.onclick = e => {
    const button = e.target.closest("button");
    if (!button) return;
    const {day, move} = button.dataset;
    if (day) {
      if (days.has(day)) days.delete(day); else days.add(day);
      button.setAttribute("aria-pressed", String(days.has(day)));
      refresh();
      return;
    }
    if (move) {
      const d = utc(month + "-01");
      d.setUTCMonth(d.getUTCMonth() + Number(move));
      if (d.getUTCFullYear() < 1 || d.getUTCFullYear() > 9999) return;
      month = iso(d).slice(0, 7);
    } else if (button.id === "fair-today") {
      days.add(today);
      month = today.slice(0, 7);
    } else days.clear();
    renderMonth();
  };
  toggle.checked = enabled;
  month = (selected[0] || today).slice(0,7);
  show();
  return {
    cutoff:() => toggle.checked ? night.read() : "",
    read(name) {
      if (!toggle.checked) return name || "General";
      if (!name) throw Error("Ingresá un nombre para la feria.");
      if (!days.size) throw Error("Marcá los días de la feria en el calendario.");
      return eventKey(name, [...days]);
    }
  };
}

export function editFair(db, today, {form, field, save, aviso, cancel}) {
  form(`<h2>Cambiar o crear una feria</h2>
    <label>Feria o lugar<select id="fair-choice">
      <option value="">Nueva feria</option>
      <option value="General">Sin feria · General</option>
    </select></label>
    <fieldset id="fair-editor">
      ${field("Nombre de la feria o lugar", "quick-event", "text", "", 'maxlength="120" placeholder="Ej. Feria Plaza Martínez"')}
      <div id="fair-dates"></div>
    </fieldset>
    <div id="existing-night" hidden></div>
    <p id="fair-note"></p>
    <button type="button" id="cancel-fair">Cancelar</button> `, async () => {
      if (choice.value) return save(setFair(db,choice.value,existing.read()));
      const name = input.value.trim();
      if (!name) return aviso("Ingresá un nombre para la feria.");
      let event;
      try { event = picker.read(name); }
      catch (error) { return aviso(error.message); }
      return save(setFair(db,event,picker.cutoff()));
    }, "Guardar lugar");
  const choice = document.getElementById("fair-choice");
  const input = document.getElementById("quick-event");
  const picker = calendar(document.getElementById("fair-dates"), today, [], true);
  const existingHost = document.getElementById("existing-night");
  const existing = nightEditor(existingHost);
  eventOptions(choice, eventsOf(db).filter(key => key !== "General"));
  const note = document.getElementById("fair-note");
  choice.onchange = () => {
    input.required = !choice.value;
    const editor = document.getElementById("fair-editor");
    editor.hidden = editor.disabled = !!choice.value;
    existingHost.hidden = !fairInfo(choice.value).days.length;
    existing.reset(fairCutoff(db,choice.value));
    note.textContent = choice.value ? eventLabel(choice.value) :
      "Las ventas se asignan a los días marcados. Fuera de esas fechas se registran en General. Los movimientos anteriores se conservan.";
  };
  choice.onchange();
  if (!fairCutoff(db) && fairInfo(db.event).days.length && !db.sales.some(s => s.event === db.event) &&
      !db.expenses.some(e => e.event === db.event)) {
    const hint = document.createElement("p");
    hint.textContent = "La feria actual todavía no tiene movimientos. Si la cambiás, vas a tener que volver a marcar sus fechas.";
    note.after(hint);
  }
  document.getElementById("cancel-fair").onclick = cancel;
}

export function showExpenses(view, db, now, {form, field, esc, table, m, num, uid, save, aviso}) {
  const types = ["Puesto / stand / alquiler de feria","Alquiler del local","Transporte / combustible",
    "Comida y bebida","Publicidad","Servicios","Embalaje e insumos generales","Imprimibles","Comisiones","Otros"];
  form(`<h2>Gastos del negocio o feria</h2>
    <label>Feria o lugar<select id="expense-event"></select></label>
    <label>Tipo de gasto<select id="expense-type" required><option value="">Elegí una categoría</option>
      ${types.map(t=>"<option>"+esc(t)+"</option>").join("")}</select></label>
    <label>Detalle (opcional, obligatorio para Otros)<input id="concept" type="text" maxlength="160" placeholder="Ej. Alquiler del puesto"></label>
    ${field("Importe total ($)", "amount", "number", "", 'min=".01" step=".01" placeholder="0"')}
    <label id="expense-allocation">Aplicar el gasto a<select id="expense-day"></select></label>
    <div id="expense-preview" role="status"></div>
    <p><small id="expense-note"></small></p>`, () => {
      const category = type.value, detail = view.querySelector("#concept").value.trim(), amount = num("amount");
      if (!types.includes(category) || !Number.isSafeInteger(amount) || amount <= 0) return aviso("Revisá el importe del gasto.");
      if (category === "Otros" && !detail) return aviso("Ingresá un detalle del gasto.");
      const item = {id:uid(), name:detail || category, category, ...expense(amount)};
      save({...db, expenses:[...db.expenses, item]});
    }, "Guardar gasto");

  const place = view.querySelector("#expense-event"), type = view.querySelector("#expense-type");
  const day = view.querySelector("#expense-day"), preview = view.querySelector("#expense-preview");
  const keys = [...new Set([db.event || "General", "General", ...eventsOf(db)])];
  const labels = new Map(keys.map(key => [key, eventLabel(key)]));
  eventOptions(place, keys);
  let days;
  function expense(amount) {
    const split = day.value === "split";
    return {amount, event:place.value, date:split ? days[0] : day.value,
      ...(split ? {allocationDates:days} : {})};
  }
  function previewExpense() {
    const amount = num("amount");
    if (day.value !== "split") {
      preview.textContent = "Se descuenta solo el " + shortDate(day.value) + ".";
    } else if (Number.isSafeInteger(amount) && amount > 0) {
      const rows = portions(expense(amount));
      preview.innerHTML = "<strong>" + m(amount) + " en " + days.length + " días</strong>" +
        rows.map(r => '<div><span>'+shortDate(r.date)+'</span><b>'+m(r.amount)+'</b></div>').join("");
    } else {
      preview.textContent = "Ingresá el total una sola vez. Se divide entre los " + days.length + " días de feria.";
    }
  }
  function options() {
    view.querySelector("#expense-note").textContent = type.value === "Imprimibles"
      ? "Cargá solo impresiones que no hayas incluido en el costo por unidad ni en una reposición manual."
      : "Evitá repetir costos que ya cargaste en tus productos.";
    const today = fairMoment(db, now(), place.value).date;
    days = fairInfo(place.value).days;
    day.replaceChildren();
    if (days.length > 1) day.add(new Option("Repartir entre los " + days.length + " días", "split"));
    for (const d of days.length ? days : [today]) day.add(new Option("Solo el " + shortDate(d), d));
    day.value = days.length > 1 && type.value === types[0] ? "split" :
      (days.length && !days.includes(today) ? days[0] : today);
    view.querySelector("#expense-allocation").hidden = days.length < 2;
    previewExpense();
  }
  place.onchange = type.onchange = options;
  day.onchange = view.querySelector("#amount").oninput = previewExpense;
  options();

  view.insertAdjacentHTML("beforeend", '<section id="registered-expenses"><h2>Gastos registrados</h2>' +
    table(["Fecha","Feria / sucursal","Tipo","Detalle","Importe total"], db.expenses.slice().reverse().map(item => {
      const rows = portions(item);
      const dates = rows.length === 1 ? esc(shortDate(item.date)) :
        '<details><summary>'+rows.length+' días</summary>'+rows.map(r=>shortDate(r.date)+" · "+m(r.amount)).join("<br>")+'</details>';
      return [dates,esc(labels.get(item.event || "General")),esc(item.category || "Sin categoría"),esc(item.name),m(item.amount)];
    })) + '</section>');
}
