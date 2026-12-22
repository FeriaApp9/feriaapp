import {paidPlans, numberAR} from "./planes.js";
import {normalizeCode, contractDays} from "./referidos.js";

const params = new URLSearchParams(location.search);
const root = document.getElementById("contratar");
const input = document.getElementById("codigo");
const register = document.getElementById("ingresar");
const buttons = root.querySelectorAll("[data-contract]");
let first = params.get("renovar") !== "1";
input.value = normalizeCode(params.get("ref"));

function refresh() {
  const code = first ? normalizeCode(input.value) : "";
  const invalid = first && input.value.trim() && !code;
  input.setCustomValidity(invalid ? "Revisá el código o dejá el campo vacío." : "");
  document.getElementById("codigo-aviso").textContent = invalid
    ? "Revisá el código. Ejemplo FA-ABCDE-FGHJK."
    : code ? "El código se incluirá en la solicitud. Lo verificamos al confirmar el pago." : "";
  register.href = "./cloud.html" + (code ? "?ref=" + encodeURIComponent(code) : "");
  buttons.forEach(b => b.setAttribute("aria-pressed", String((b.dataset.contract === "first") === first)));
  root.querySelectorAll("[data-first]").forEach(el => el.hidden = !first);
  root.querySelectorAll("[data-renew]").forEach(el => el.hidden = first);
  root.classList.toggle("renewal", !first);
  root.querySelector("[data-plan=gratis] a").href = register.href;
  for (const plan of paidPlans) {
    const card = root.querySelector('[data-plan="' + plan.id + '"]');
    const days = contractDays(plan.id, first);
    const price = "$" + numberAR(plan.price) + " ARS";
    const request = "Quiero " + (first ? "contratar por primera vez" : "renovar") +
      " el plan " + plan.name + " de FeriaApp. " +
      (days === 60 ? "Promo bienvenida, 2 meses (60 días) por " + price + " en total."
                   : "30 días por " + price + ".") +
      (code ? "\nCódigo de recomendación " + code + "." : "") +
      "\n¿Me pasan los datos de pago?";
    const wa = card.querySelector(".wa-contact");
    const email = card.querySelector(".email-plan");
    for (const a of [wa, email]) {
      if (invalid) a.removeAttribute("href");
      a.onclick = invalid ? event => { event.preventDefault(); input.reportValidity(); } : null;
    }
    if (invalid) continue;
    wa.href = "https://wa.me/5491172639584?text=" + encodeURIComponent("¡Hola! " + request);
    email.href = "mailto:feriaapp9@gmail.com?subject=" + encodeURIComponent("FeriaApp · Plan " + plan.name) +
      "&body=" + encodeURIComponent("Hola, " + request + "\n\nNombre de mi negocio\nCorreo de mi cuenta en FeriaApp\n");
  }
}
for (const b of buttons) b.onclick = () => { first = b.dataset.contract === "first"; refresh(); };
input.oninput = refresh;
input.onchange = () => { input.value = normalizeCode(input.value) || input.value.trim(); refresh(); };
refresh();
