import {eventLabel, eventOptions, eventsOf, fairInfo, portions, shortDate} from "./ferias.js";
import {payments} from "./ventas.js";

// La hora de carga pertenece al dispositivo. La recepción siempre se muestra
// en hora argentina, incluso si el titular consulta desde otra zona horaria.
const serverClock = new Intl.DateTimeFormat("es-AR", {
  timeZone:"America/Argentina/Buenos_Aires", day:"2-digit", month:"2-digit", year:"numeric",
  hourCycle:"h23", hour:"2-digit", minute:"2-digit", second:"2-digit"
});
function received(ms) {
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 8640000000000000) return "";
  const fields = Object.fromEntries(serverClock.formatToParts(ms).map(p => [p.type,p.value]));
  return fields.day+"/"+fields.month+"/"+fields.year+" "+fields.hour+":"+fields.minute+":"+fields.second;
}

// Contar cobros distintos, no renglones del carrito ni unidades de un pack.
// Una sincronización tardía no agrupa ventas por el momento del envío.
const actualDate = s => s.calendarDate || s.date;
export function salesByTime(sales) {
  const groups = new Map();
  const rows = sales.map(s => {
    const time = typeof s.time === "string" && /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s.time) ? s.time : "";
    let minute;
    if (s.date && time) {
      const key = JSON.stringify([s.stallId || s.event,s.seller || s.employee,actualDate(s),time.slice(0,5)]);
      if (!groups.has(key)) groups.set(key,new Set());
      minute = groups.get(key);
      minute.add(s.ticket || s.id || s);
    }
    const pack = s.packSize > 1 && s.modeAtSale !== "variants";
    return {s, time, minute, pack, arrival:received(s.receivedAt)};
  });
  return rows.reverse().sort((a,b) =>
    String(actualDate(b.s) || "").localeCompare(String(actualDate(a.s) || "")) || b.time.localeCompare(a.time));
}

export function historySelection(today) {
  return {period:"all", event:"", day:today, month:today.slice(0,7), year:today.slice(0,4),
    from:today.slice(0,8)+"01", to:today};
}

function matchesDate(date, filter) {
  switch (filter.period) {
    case "day": return date === filter.day;
    case "month": return date?.startsWith(filter.month + "-");
    case "year": return date?.startsWith(filter.year + "-");
    case "range": return date >= filter.from && date <= filter.to;
    default: return true;
  }
}

export function selectHistory(db, filter) {
  const include = row => (!filter.event || (row.event || "General") === filter.event) &&
    matchesDate(row.date, filter);
  // La distribución se calcula para la feria completa incluso si se consulta un solo día.
  return {sales:db.sales.filter(include), expenses:db.expenses.flatMap(portions).filter(include)};
}

// Un solo comprobante puede ocupar varios renglones, incluso los que no
// coinciden con el filtro de packs. Una venta antigua sin ticket es individual.
export function paymentPositions(sales, index) {
  const line = sales[index];
  if (!line) return [];
  if (!line.ticket || line.stallId) return [index];
  const positions = [];
  sales.forEach((s,i)=>{if (!s.stallId && s.ticket === line.ticket) positions.push(i);});
  return positions;
}

function paymentDialog(view,db,index,ui) {
  const {esc,m,titleOf,changePayment} = ui;
  const positions = paymentPositions(db.sales,index);
  const lines = positions.map(i=>db.sales[i]), s=lines[0];
  if (!s || !changePayment || !view.isConnected || view.querySelector("dialog[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "edit-payment";
  dialog.setAttribute("aria-labelledby","edit-payment-title");
  const total = lines.reduce((sum,item)=>sum + item.price*item.qty,0);
  const changes = s.paymentEdits || [];
  dialog.innerHTML = `
    <h2 id="edit-payment-title">Corregir cobro</h2>
    <small>${esc(shortDate(actualDate(s)))} · ${esc(s.time || "Sin hora")} · ${esc(s.employee || "Titular")}</small>
    <small>${esc(eventLabel(s.event || "General"))}</small>
    <div class="payment-ticket">
      ${lines.map(item=>'<div><span>'+esc(item.qty)+' × '+esc(titleOf(item))+'</span><span>'+m(item.price*item.qty)+'</span></div>').join("")}
      <div><strong>Total del cobro</strong><strong>${m(total)}</strong></div>
    </div>
    <p>Registrado como <b>${esc(s.pay)}</b></p>
    ${changes.length ? '<details><summary>Ver cambios del titular</summary><small>Original · '+esc(s.originalPay)+'</small>'+
      changes.map(c=>'<small>'+received(c.at)+' (AR) · '+esc(c.pay)+'</small>').join("")+'</details>' : ""}
    <fieldset><legend>¿Cómo te pagaron?</legend>
      <div>${payments.map(pay=>'<button type="button" data-pay="'+pay+'" aria-pressed="'+(s.pay===pay)+'">'+pay+'</button>').join("")}</div>
    </fieldset>
    <small>${lines.length>1 ? "El cambio se aplica a los "+lines.length+" renglones de esta venta. " : ""}${s.stallId ? "También se actualiza el cierre del puesto. " : ""}Se mantienen el importe, la hora y el stock.</small>
    <div class="payment-actions"><button type="button" id="cancel-payment">Cancelar</button>
      <button type="button" class="primary" id="save-payment" disabled>Guardar cambio</button></div>`;
  view.append(dialog);
  const buttons = [...dialog.querySelectorAll("[data-pay]")], save = dialog.querySelector("#save-payment");
  let selected = s.pay;
  for (const button of buttons) button.onclick = () => {
    selected = button.dataset.pay;
    buttons.forEach(btn=>btn.setAttribute("aria-pressed",String(btn === button)));
    save.disabled = selected === s.pay;
    save.textContent = save.disabled ? "Guardar cambio" : "Cambiar a " + selected;
  };
  dialog.onclose = () => dialog.remove();
  dialog.querySelector("#cancel-payment").onclick = () => dialog.close();
  save.onclick = () => {
    if (!dialog.open || selected === s.pay || !payments.includes(selected)) return;
    save.disabled = true;
    dialog.close();
    changePayment(db,positions,selected);
  };
  dialog.showModal();
}

export function showHistory(view, db, filter, ui) {
  const {esc, m, table, tile, saleCost, unitsSold, saleCategory, titleOf, pct, download, csv} = ui;
  const keys = eventsOf(db, true);
  if (!keys.includes(filter.event)) filter.event = "";
  const names = new Map(keys.map(key => [key, eventLabel(key)]));
  view.innerHTML = `
    <section id="history-filters">
      <div class="history-heading"><h2>Historial</h2><button type="button" id="history-clear">Ver todo</button></div>
      <div class="history-controls">
        <label>Consultar por
          <select id="history-period">
            <option value="all">Todas las fechas</option>
            <option value="day">Día</option><option value="month">Mes</option>
            <option value="year">Año</option><option value="range">Período</option>
          </select>
        </label>
        <label>Feria o puesto
          <select id="history-event"><option value="">Todas las ferias y puestos</option></select>
        </label>
      </div>
      <div class="history-controls" id="history-dates"></div>
      <small id="history-summary" role="status"></small>
      ${db.nightHours?.length || db.sales.some(s=>s.calendarDate) ?
        '<small class="history-hint">Las fechas filtran por jornada de caja. En cada venta ves la fecha y hora reales de carga.</small>' : ""}
    </section>
    <div id="history-results"></div>`;
  const find = id => view.querySelector("#history-" + id);
  const period = find("period"), event = find("event"), dates = find("dates");
  const results = find("results"), summary = find("summary");
  period.value = filter.period;
  eventOptions(event, keys);
  event.value = filter.event;
  function controls() {
    dates.replaceChildren();
    const fields = {
      all:[], day:[["day","Día","date"]], month:[["month","Mes","month"]],
      year:[["year","Año","number"]], range:[["from","Desde","date"],["to","Hasta inclusive","date"]]
    };
    for (const [key, text, type] of fields[filter.period]) {
      const label = document.createElement("label"), input = document.createElement("input");
      label.textContent = text;
      input.type = type;
      input.id = "history-" + key;
      input.required = true;
      if (type === "number") {
        input.min = 1000;
        input.max = 9999;
      } else if (type === "month" && input.type === "text") {
        input.placeholder = "AAAA-MM";
        input.pattern = "[0-9]{4}-(0[1-9]|1[0-2])";
      }
      input.value = filter[key];
      input.oninput = input.onchange = () => { filter[key] = input.value; render(); };
      label.append(input);
      dates.append(label);
    }
    render();
  }
  period.onchange = () => { filter.period = period.value; controls(); };
  event.onchange = () => { filter.event = event.value; render(); };
  find("clear").onclick = () => {
    filter.period = period.value = "all";
    filter.event = event.value = "";
    filter.review = "all";
    filter.payment = "";
    controls();
  };

  function render() {
    if (dates.querySelector(":invalid") || (filter.period === "range" && filter.from > filter.to)) {
      summary.textContent = dates.querySelector(":invalid") ? "Completá las fechas para ver los resultados." :
        "La fecha de inicio tiene que ser anterior o igual a la de fin.";
      results.replaceChildren();
      return;
    }
    const {sales, expenses} = selectHistory(db, filter);
    const daily = new Map();
    const totals = () => ({income:0, cost:0, expense:0, units:0});
    const forDay = date => {
      if (!daily.has(date)) daily.set(date, totals());
      return daily.get(date);
    };
    for (const day of fairInfo(filter.event).days) if (matchesDate(day, filter)) forDay(day);
    for (const sale of sales) {
      const row = forDay(sale.date);
      row.income += sale.qty * sale.price;
      row.cost += saleCost(sale);
      row.units += unitsSold(sale);
    }
    for (const item of expenses) forDay(item.date).expense += item.amount;
    const sum = totals();
    for (const row of daily.values()) for (const key in sum) sum[key] += row[key];
    const printSales = sales.reduce((n,s)=>n+(s.printUnitCost||0)*unitsSold(s),0);
    const printExpenses = expenses.reduce((n,e)=>e.category==="Imprimibles"?n+e.amount:n,0);
    const net = row => row.income - row.cost - row.expense;
    const fair = row => esc(names.get(row.event || "General"));
    const dateText = date => esc(date ? shortDate(date) : "Sin fecha");
    const dayRows = [...daily.keys()].sort().reverse().map(date => {
      const row = daily.get(date);
      return [dateText(date), row.units, m(row.income), m(row.cost), m(row.expense), m(net(row))];
    });
    const count = new Set(sales.map(s => s.ticket || s.id || s)).size;
    summary.textContent = (filter.event ? names.get(filter.event) + " · " : "") +
      count + (count === 1 ? " venta" : " ventas") + " · " + sum.units + (sum.units === 1 ? " unidad" : " unidades");
    const entries = salesByTime(sales);
    const positions = new Map(db.sales.map((s,i)=>[s,i]));
    const types = [
      ["all","Todas", () => true],
      ["packs","Packs", row => row.pack],
      ["multi","Varias unidades", row => unitsSold(row.s) > 1],
      ["minute","Mismo minuto", row => row.minute?.size > 1],
      ["corrected","Corregidas", row => !!row.s.paymentEdits?.length]
    ];
    function saleRow({s,time,minute,pack,arrival}) {
      const receivedText = arrival.startsWith(shortDate(actualDate(s)) + " ") ? arrival.slice(11) : arrival;
      const clock = '<strong class="sale-hour">' + (time || "Sin hora") + '</strong><small>' + dateText(actualDate(s)) + '</small>' +
        (s.calendarDate ? '<small class="sale-night">Jornada del ' + dateText(s.date) + '</small>' : "");
      const badge = minute?.size > 1 ? '<small class="sale-minute">' + minute.size + ' ventas en ese minuto</small>' : "";
      const qty = pack ? esc(s.qty) + (s.qty === 1 ? " pack de " : " packs de ") + esc(s.packSize) :
        esc(s.qty) + (s.qty === 1 ? " unidad" : " unidades");
      const amount = s.price*s.qty;
      return [
        clock + badge,
        '<strong>'+esc(s.employee || "Titular")+'</strong><small>'+fair(s)+'</small>',
        esc(titleOf(s)) + '<small>'+esc(saleCategory(s))+'</small>',
        '<strong>'+m(amount)+'</strong><small>'+esc(s.pay)+'</small>'+
          (s.paymentEdits?.length ? '<small class="changed-pay">Corregido · Original '+esc(s.originalPay)+'</small>' : '')+
          (ui.changePayment ? '<button type="button" class="fix-pay" data-pos="'+positions.get(s)+'" aria-haspopup="dialog">Corregir cobro</button>' : ''),
        '<span'+(pack ? ' class="sale-pack"' : '')+'>'+qty+'</span><small>'+
          (pack ? esc(unitsSold(s))+' unidades · ' : '')+esc(s.qty)+' × '+m(s.price)+'</small>',
        receivedText ? '<span class="sale-received">'+receivedText+'</span>' : '<span class="no-receipt">—</span>',
        m(amount-saleCost(s)) + '<small>' + pct(amount-saleCost(s),saleCost(s)) + ' sobre costo</small>' +
          (s.printUnitCost ? '<small>Imprimibles incluidos · ' + m(s.printUnitCost*unitsSold(s)) + '</small>' : "") +
          '<small>Embalaje · ' + m(s.packaging?.total || 0) + '</small>'
      ];
    }
    const expenseRows = expenses.slice().sort((a,b) => (b.date || "").localeCompare(a.date || "")).map(s => [
      dateText(s.date), fair(s), esc(s.category || "Sin categoría"), esc(s.name), m(s.amount)
    ]);
    results.innerHTML = `
      <div class="grid" id="history-totals">
        ${tile("Ingresos",m(sum.income))}${tile("Costo vendido",m(sum.cost))}
        ${tile("Ganancia bruta",m(sum.income-sum.cost))}${tile("Gastos",m(sum.expense))}
        ${tile("Resultado",m(net(sum)))}${tile("Unidades",sum.units)}
      </div>
      ${printSales || printExpenses ? `<p id="history-prints"><strong>Imprimibles · ${m(printSales+printExpenses)}</strong><br>
        <small>Ya incluidos en el costo vendido (${m(printSales)}) y en gastos (${m(printExpenses)}).</small></p>` : ""}
      ${!entries.length && !expenseRows.length ? '<p class="empty">No hay movimientos para esta selección.</p>' : ""}
      ${dayRows.length > 1 ? '<section><details id="daily-report" '+(filter.event ? "open" : "")+'><summary>Resultado por día</summary>' +
        table(["Fecha","Unidades","Ingresos","Costo vendido","Gastos","Resultado"],dayRows)+'</details></section>' : ""}
      <section id="history-sales"><div class="history-heading"><h2>Ventas registradas</h2>
        <button id="csv" ${sales.length ? "" : "disabled"}>Exportar CSV</button></div>
        ${entries.length ? `<label class="history-pay-filter">Medio de pago
          <select id="history-payment"><option value="">Todos los medios</option>${payments.map(pay=>'<option>'+pay+'</option>').join("")}</select>
          </label><div id="history-review" role="group" aria-label="Filtrar ventas registradas">
          ${types.map(([key,label]) => '<button type="button" data-review="'+key+'">'+label+'</button>').join("")}
          </div>
          <small id="history-note" role="status"></small>
          <small class="history-hint">La hora de carga es la del dispositivo. En los puestos, la recepción puede ser posterior si faltó señal. «Mismo minuto» agrupa cobros distintos de la misma persona en el mismo puesto.</small>` : ""}
        <div id="history-lines"></div>
      </section>
      <section id="history-expenses"><div class="history-heading"><h2>Gastos del período</h2>
        <button id="expense-csv" ${expenses.length ? "" : "disabled"}>Exportar gastos</button></div>
        ${expenseRows.length ? table(["Fecha","Feria / sucursal","Tipo","Detalle","Importe del día"],expenseRows) : "<p>Sin gastos.</p>"}
      </section>`;
    function exportRows(filename, columns, rows) {
      download(filename, [columns, ...rows.map(row => row.map(csv).join(";"))].join("\n"), "text/csv");
    }
    const chooser = find("review"), list = find("lines"), payment = find("payment");
    if (payment) {
      payment.value = filter.payment || "";
      payment.onchange = () => { filter.payment = payment.value; showSales(); };
    }
    list.onclick = e => {
      const button = e.target.closest("button.fix-pay");
      if (button) paymentDialog(view,db,Number(button.dataset.pos),ui);
    };
    function showSales() {
      const type = types.find(([key]) => key === filter.review) || types[0];
      const visible = entries.filter(row=>(!filter.payment || row.s.pay === filter.payment) && type[2](row));
      const howMany = new Set(visible.map(({s}) => s.ticket || s.id || s)).size;
      if (chooser) {
        for (const button of chooser.querySelectorAll("button")) {
          button.setAttribute("aria-pressed",String(button.dataset.review === type[0]));
        }
        find("note").textContent = type[0] === "all" && !filter.payment ? "" :
          howMany + (howMany === 1 ? " venta" : " ventas") + " en el detalle y el CSV. Los totales de arriba incluyen todas las ventas de la selección.";
      }
      list.innerHTML = visible.length ?
        table(["Fecha y hora","Vendedor / puesto","Artículo","Total / cobro","Cantidad","Recibida (AR)","Ganancia"],visible.map(saleRow)) :
        '<p>'+(entries.length ? "Sin ventas para este filtro." : "Sin ventas.")+'</p>';
      const downloadSales = view.querySelector("#csv");
      downloadSales.disabled = !visible.length;
      downloadSales.onclick = () => exportRows("ventas.csv",
        "Fecha;Evento;Categoría;Artículo;Cantidad;Unidades;Cobro;Total;Costo;Embalaje;Ganancia bruta;Ganancia sobre costo (%);Puesto;Vendedor;Hora de carga;Recepción del puesto (hora argentina);Precio por presentación;Unidades por presentación;Ventas en el mismo minuto;Comprobante;Imprimibles incluidos en costo;Jornada",
        visible.map(({s,time,arrival,minute}) => [actualDate(s),names.get(s.event || "General"),saleCategory(s),titleOf(s),s.qty,unitsSold(s),s.pay,
          s.price*s.qty/100,saleCost(s)/100,(s.packaging?.total||0)/100,(s.price*s.qty-saleCost(s))/100,
          saleCost(s)>0 ? ((s.price*s.qty-saleCost(s))/saleCost(s)*100).toFixed(2) : "",s.stallId?s.event:"",s.employee||"Titular",
          time,arrival,s.price/100,s.packSize||1,minute?.size || "",s.ticket || s.id || "",(s.printUnitCost||0)*unitsSold(s)/100,s.date]));
    }
    if (chooser) chooser.onclick = e => {
      const key = e.target.closest("button")?.dataset.review;
      if (key) { filter.review = key; showSales(); }
    };
    showSales();
    view.querySelector("#expense-csv").onclick = () => exportRows("gastos.csv",
      "Fecha;Evento;Tipo;Detalle;Importe del día",
      expenses.map(s => [s.date, names.get(s.event || "General"), s.category || "Sin categoría", s.name, s.amount/100]));
  }
  controls();
}
