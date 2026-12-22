// La contratación es manual. El correo de solicitud nunca asigna un plan.
// Mantener estos cupos sincronizados con productLimit() en firestore.rules.
export const plans = [
  {id: "gratis", name: "Gratis", limit: 10, price: 0},
  {id: "basico", name: "Básico", limit: 100, price: 30000},
  {id: "emprendedor", name: "Emprendedor", limit: 200, price: 50000},
  {id: "profesional", name: "Profesional", limit: 1000, price: 80000}
];

export const numberAR = n => n.toLocaleString("es-AR");
export const paidPlans = plans.filter(plan => plan.price > 0);
export const isFree = subscription => subscription?.plan === "gratis";
export const monthly = plan => plan.id === "gratis" ? "Sin vencimiento" : "$" + numberAR(plan.price) + " por mes";
export const findPlan = id => plans.find(plan => plan.id === id);
// Las pruebas previas mantienen sus 30 días. Gratis no tiene una fecha de pago ficticia.
export const expiry = s => isFree(s) ? Infinity :
  s?.paidUntil?.toMillis() ?? ((s?.createdAt?.toMillis() ?? 0) + 30 * 86400000);

// Solo la migración privada conserva el cupo original hasta terminar la prueba.
export const trialEnd = s => isFree(s) && !s.lastPaymentAt ? s.trialUntil?.toMillis() || 0 : 0;
export const quotaPlan = s => trialEnd(s) > Date.now() ? null : s?.plan;
// Las cuentas sin asignación mantienen el límite técnico anterior.
export const capacity = id => findPlan(id)?.limit ?? 1000;
export const quotaReached = id =>
  "Alcanzaste el cupo de " + numberAR(capacity(id)) +
  " productos, incluida la papelera. Podés seguir editando y vendiendo. Para agregar productos, consultá los planes.";

// Solo se cuentan las fichas del negocio. Fotos, variantes y packs no suman.
export function showQuota(panel, subscription, products, offline) {
  const plan = findPlan(subscription?.plan);
  const limit = capacity(quotaPlan(subscription));
  const grace = trialEnd(subscription) > Date.now();
  const used = products.length;
  const removed = products.filter(p => p.trashed).length;
  const full = used >= limit;
  const title = plan ? "Plan " + plan.name :
    (subscription?.trial ?? !subscription?.paidUntil) ? "Prueba gratuita" : "Sin plan asignado";
  const summary = numberAR(used) + " de " + numberAR(limit) + " productos";
  const note = used > limit
    ? "Tu catálogo supera el cupo. Conservás todos los productos y podés seguir vendiendo y editando. Las altas están pausadas."
    : full ? "Cupo completo. Podés seguir vendiendo, editando y restaurando productos." : "";
  panel.classList.toggle("full", full);
  panel.innerHTML = `
    <div class="quota-heading">
      <strong>${title}</strong>
      <span>${summary}</span>
    </div>
    <progress aria-label="Productos del catálogo" aria-valuetext="${summary}" max="${limit}" value="${Math.min(used, limit)}"></progress>
    <div class="quota-detail">
      <small>${removed ? "Incluye " + numberAR(removed) + " en la papelera." : "La papelera cuenta para el cupo."} Cada producto cuenta una vez, con todas sus variantes.</small>
      ${offline ? "<small>Última información guardada</small>" : '<a href="./presentacion.html#contratar" target="_blank" rel="noopener">Ver planes</a>'}
    </div>
    ${grace ? "<p>Conservás el cupo de prueba hasta el "+new Date(trialEnd(subscription)).toLocaleString("es-AR")+". Después, Gratis incluye hasta 10 productos. Conservás los que ya tengas.</p>" : ""}
    ${isFree(subscription) && subscription.bonusDays ? "<p>Tenés "+numberAR(subscription.bonusDays)+" días a favor para tu próximo plan pago.</p>" : ""}
    ${note ? "<p>" + note + "</p>" : ""}`;
}
