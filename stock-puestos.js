// El contador de stock incluye toda la mercadería física. Las cantidades por
// puesto se guardan solo en el producto privado. Los packs usan unidades sueltas.
export function variantKey(p, option) {
  return p.mode === "variants" ? option.id : null;
}

export function assignedAt(p, stall, optionId) {
  return p.stallStock?.find(x => x.stall === stall && x.option === optionId);
}

export function reservedUnits(p, optionId) {
  return (p.stallStock || []).reduce((n, x) =>
    n + (x.option === optionId ? Math.max(0, x.qty) : 0), 0);
}

export function freeUnits(p, option) {
  const item = p.mode === "variants" ? option : p;
  return item.stock - reservedUnits(p, variantKey(p, option));
}

export function balanceStatus(stock, limit) {
  return stock < 0 ? "Faltante" : stock === 0 ? "Agotado" : stock <= limit ? "Stock bajo" : "Disponible";
}

// Solo se llama sobre una copia de trabajo. Vacío vuelve al modo compartido.
// Si una venta pendiente causó un faltante, se permiten devoluciones parciales.
export function assignUnits(p, stall, optionId, qty) {
  const item = optionId === null ? p : p.options?.find(o => o.id === optionId);
  if (!item || p.trashed || p.trackStock === false || (p.mode === "variants") !== (optionId !== null)) {
    throw Error("conflict");
  }
  const current = assignedAt(p, stall, optionId);
  const previous = Math.max(0, current?.qty || 0);
  if (qty !== null && (!Number.isSafeInteger(qty) || qty < 0 ||
      qty > previous + Math.max(0, freeUnits(p, item)))) throw Error("reserved");
  if (qty === null) {
    if (current) p.stallStock = p.stallStock.filter(x => x !== current);
    if (!p.stallStock?.length) delete p.stallStock;
  } else if (current) current.qty = qty;
  else (p.stallStock ??= []).push({stall, option:optionId, qty});
}

// Al editar el producto, no perder la distribución ni retirar unidades de
// otro puesto por cambiar una variante, el control de stock o la cantidad total.
export function validateDistribution(before, next) {
  if (!next.stallStock?.length) return;
  if (next.trackStock === false || next.trashed) throw Error("distribution");
  for (const optionId of new Set(next.stallStock.map(x => x.option))) {
    const item = optionId === null ? next : next.options?.find(o => o.id === optionId);
    if (!item || (next.mode === "variants") !== (optionId !== null)) throw Error("distribution");
    const old = optionId === null ? before : before?.options?.find(o => o.id === optionId);
    const previous = old ? freeUnits(before, old) : 0;
    if (freeUnits(next, item) < Math.min(0, previous)) throw Error("reserved");
  }
}
