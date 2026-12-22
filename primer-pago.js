import {paidPlans, findPlan, isFree, numberAR} from "./planes.js";
import {bonusDays, contractDays, normalizeCode, referralCode} from "./referidos.js";

export const money = cents => "$" + (cents/100).toLocaleString("es-AR",{minimumFractionDigits:cents%100 ? 2 : 0,maximumFractionDigits:2});

// Valores en pesos. Se acepta 30000, 30.000 y 30.000,50.
export function centsAR(input) {
  const s=input.trim();
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)(?:,[0-9]{1,2})?$/.test(s) && !/^[0-9]+\.[0-9]{1,2}$/.test(s)) return 0;
  const [whole,fraction=""]=(/^[0-9]+\.[0-9]{1,2}$/.test(s)?s.replace(".",","):s.replaceAll(".","")).split(",");
  const cents=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  return Number.isSafeInteger(cents) && cents>0 && cents<=99999999999 ? cents : 0;
}

// Only the authenticated administrator has the list used to resolve a code.
export function firstPayment(row, rows) {
  const dialog = document.getElementById("payment-dialog");
  const form = dialog.querySelector("form");
  const select = form.elements.paymentPlan;
  const field = form.elements.referral;
  const amount = form.elements.amount;
  const confirmation = dialog.querySelector("#payment-confirmation");
  const previous = form.elements.previous;
  const submit = form.querySelector(".primary");
  const summary = dialog.querySelector("#payment-summary");
  const result = dialog.querySelector("#referral-result");
  const current = isFree(row) ? null : findPlan(row.plan);
  const identity = s => [s.name, s.email].filter(Boolean).join(" · ") || s.id;
  form.reset();
  dialog.querySelector("#payment-client").textContent = identity(row);
  select.replaceChildren(new Option("Elegí el plan cobrado", ""));
  for (const plan of paidPlans) select.add(new Option(plan.name, plan.id));
  if (!current && !isFree(row)) select.add(new Option("Conservar sin plan · 30 días", "none"));
  select.value = current?.id || "";
  select.disabled = !!current;
  // A manual gift can set paidUntil without ever recording a payment.
  // Some older accounts may also predate the payment timestamp.
  previous.closest("label").hidden = !row.paidUntil || !!row.lastPaymentAt;
  previous.checked = !!row.lastPaymentAt;
  let terms = null, revision = 0, codes;
  const setAmount=()=>{
    const price=findPlan(select.value)?.price;
    amount.value=price?String(price):"";
    amount.disabled=!select.value;
  };
  const validate=()=>{
    const cents=centsAR(amount.value);
    amount.setCustomValidity(cents ? "" : "Ingresá un importe positivo con hasta dos decimales.");
    submit.disabled=!terms || !cents;
    confirmation.textContent=amount.disabled ? "" : cents ?
      "Se registrarán " + money(cents) + " en Ingresos mensuales." : "Ingresá el importe recibido en pesos.";
  };
  setAmount();
  async function update() {
    const seq = ++revision;
    terms = null;
    validate();
    const plan = findPlan(select.value);
    const first = !row.lastPaymentAt && !previous.checked && !!plan;
    const days = contractDays(plan?.id, first);
    const price = plan ? "$" + numberAR(plan.price) + " en total" : "Sin plan asignado";
    field.closest("label").hidden = !first;
    field.disabled = !first;
    const raw = first ? field.value.trim() : "";
    summary.textContent = !select.value ? "Seleccioná el plan antes de registrar el pago." :
      (days === 60 ? "Promo bienvenida · " : "") + days + " días · " + "Tarifa de referencia · " + price + "." +
      (plan && !current ? " Se asignará el plan " + plan.name + " con un cupo de " + numberAR(plan.limit) + " productos." : "") +
      (isFree(row) && row.bonusDays ? " Además se acreditarán "+row.bonusDays+" días por recomendaciones." : "") +
      (row.blocked ? " Se desbloqueará esta cuenta." : "");
    result.textContent = "";
    if (!select.value) return;
    let referrer = null;
    if (raw) {
      const code = normalizeCode(raw);
      if (!code) {
        result.textContent = "Revisá el formato del código.";
        return;
      }
      result.textContent = "Buscando el código…";
      try {
        codes ??= Promise.all(rows.map(s => referralCode(s.id)));
        const all = await codes;
        if (revision !== seq) return;
        const matches = rows.filter((_, i) => all[i] === code);
        if (matches.length !== 1) {
          result.textContent = "No se encontró un único comercio. Revisá el código y actualizá el panel.";
          return;
        }
        referrer = matches[0];
        if (referrer.id === row.id) {
          result.textContent = "El comercio no puede usar su propio código.";
          return;
        }
        result.textContent = "Se sumarán " + bonusDays + " días gratis a " + identity(referrer) + "." +
          (referrer.blocked ? " Esa cuenta seguirá bloqueada." : "");
      } catch {
        if (revision === seq) result.textContent = "No se pudo comprobar el código. Volvé a intentar.";
        return;
      }
    }
    terms = {days, plan:plan?.id, referrer, initial:!row.lastPaymentAt && !previous.checked};
    validate();
  }
  amount.oninput = validate;
  select.onchange = ()=>{setAmount();update();};
  previous.onchange = field.oninput = update;
  update();
  return new Promise(resolve => {
    let accepted = null;
    form.onsubmit = event => {
      event.preventDefault();
      if (!terms || submit.disabled) return;
      const amountCents=centsAR(amount.value);
      if(!amountCents) return;
      accepted = {...terms,amountCents};
      submit.disabled = true;
      dialog.close();
    };
    dialog.querySelector("#cancel-payment").onclick = () => dialog.close();
    dialog.onclose = () => {
      revision++;
      amount.oninput = select.onchange = previous.onchange = field.oninput = form.onsubmit = dialog.onclose = null;
      form.reset();
      amount.setCustomValidity("");
      confirmation.textContent="";
      dialog.querySelector("#payment-client").textContent = result.textContent = summary.textContent = "";
      resolve(accepted);
    };
    dialog.showModal();
  });
}
