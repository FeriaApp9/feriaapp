import {eventLabel, eventOptions, eventsOf, fairInfo, portions, shortDate} from "./ferias.js";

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
    const saleRows = sales.slice().reverse().map(s => [
      dateText(s.date), fair(s), esc(s.employee || "Titular"), esc(saleCategory(s)), esc(titleOf(s)),
      s.qty, unitsSold(s), esc(s.pay), m(s.price*s.qty), m(s.packaging?.total || 0),
      m(s.price*s.qty-saleCost(s)), pct(s.price*s.qty-saleCost(s),saleCost(s))
    ]);
    const expenseRows = expenses.slice().sort((a,b) => (b.date || "").localeCompare(a.date || "")).map(s => [
      dateText(s.date), fair(s), esc(s.category || "Sin categoría"), esc(s.name), m(s.amount)
    ]);
    results.innerHTML = `
      <div class="grid" id="history-totals">
        ${tile("Ingresos",m(sum.income))}${tile("Costo vendido",m(sum.cost))}
        ${tile("Ganancia bruta",m(sum.income-sum.cost))}${tile("Gastos",m(sum.expense))}
        ${tile("Resultado",m(net(sum)))}${tile("Unidades",sum.units)}
      </div>
      ${!saleRows.length && !expenseRows.length ? '<p class="empty">No hay movimientos para esta selección.</p>' : ""}
      ${dayRows.length > 1 ? '<section><details id="daily-report" '+(filter.event ? "open" : "")+'><summary>Resultado por día</summary>' +
        table(["Fecha","Unidades","Ingresos","Costo vendido","Gastos","Resultado"],dayRows)+'</details></section>' : ""}
      <section id="history-sales"><div class="history-heading"><h2>Ventas registradas</h2>
        <button id="csv" ${sales.length ? "" : "disabled"}>Exportar CSV</button></div>
        ${saleRows.length ? table(["Fecha","Evento / puesto","Vendedor","Categoría","Artículo","Cantidad","Unidades","Cobro","Total","Embalaje","Ganancia","% sobre costo"],saleRows) : "<p>Sin ventas.</p>"}
      </section>
      <section id="history-expenses"><div class="history-heading"><h2>Gastos del período</h2>
        <button id="expense-csv" ${expenses.length ? "" : "disabled"}>Exportar gastos</button></div>
        ${expenseRows.length ? table(["Fecha","Feria / sucursal","Tipo","Detalle","Importe del día"],expenseRows) : "<p>Sin gastos.</p>"}
      </section>`;
    function exportRows(filename, columns, rows) {
      download(filename, [columns, ...rows.map(row => row.map(csv).join(";"))].join("\n"), "text/csv");
    }
    view.querySelector("#csv").onclick = () => exportRows("ventas.csv",
      "Fecha;Evento;Categoría;Artículo;Cantidad;Unidades;Cobro;Total;Costo;Embalaje;Ganancia bruta;Ganancia sobre costo (%);Puesto;Vendedor",
      sales.map(s => [s.date, names.get(s.event || "General"), saleCategory(s), titleOf(s), s.qty, unitsSold(s), s.pay,
        s.price*s.qty/100, saleCost(s)/100, (s.packaging?.total||0)/100, (s.price*s.qty-saleCost(s))/100,
        saleCost(s)>0 ? ((s.price*s.qty-saleCost(s))/saleCost(s)*100).toFixed(2) : "", s.stallId?s.event:"", s.employee||"Titular"]));
    view.querySelector("#expense-csv").onclick = () => exportRows("gastos.csv",
      "Fecha;Evento;Tipo;Detalle;Importe del día",
      expenses.map(s => [s.date, names.get(s.event || "General"), s.category || "Sin categoría", s.name, s.amount/100]));
  }
  controls();
}
