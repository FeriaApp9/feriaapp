// Only these projected fields may leave the owner's private catalog.
export const allowsStalls = plan => ["emprendedor", "profesional"].includes(plan);

// A thumbnail is an owner-approved image, never a remote URL or Drive identifier.
export const validPreview = value => typeof value === "string" && value.length <= 16000 &&
  /^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);

// El titular y el vendedor cuentan las mismas fotos, solo dentro del puesto.
export function publishedPhotos(shop, menu) {
  const photos = new Map();
  if (shop?.published === true && Array.isArray(shop.products)) {
    for (const p of shop.products) {
      if (p?.hasPhoto === true && Object.hasOwn(menu,p.id)) photos.set(p.id,p.photoVersion || true);
    }
  }
  return photos;
}

export function stallMenu(products, selected = null, previous = null, changedPhotos = null) {
  const allowed = selected && new Set(selected);
  const menu = Object.create(null);
  for (const p of products) {
    if (p.trashed || (allowed && !allowed.has(p.id))) continue;
    const options = p.mode ? p.options : [{id:"unit", price:p.price}];
    const preview = previous?.[p.id]?.preview;
    menu[p.id] = {
      ...(p.photo?.id && !changedPhotos?.has(p.id) && validPreview(preview) ? {preview} : {}),
      name:p.name, cat:p.cat || "General", mode:p.mode || "simple", axis:p.axis || "",
      choices:Object.fromEntries(options.map(o => [o.id, {
        price:o.price, label:o.label || "", size:o.size || 1
      }]))
    };
  }
  return menu;
}

export function saleProducts(menu) {
  return Object.entries(menu).map(([id, item]) => {
    const choices = Object.entries(item.choices).map(([id, o]) => ({id, ...o}));
    return {
      id, name:item.name, cat:item.cat, axis:item.axis, trackStock:false,
      price:Math.min(...choices.map(o => o.price)),
      ...(item.mode === "simple" ? {} : {mode:item.mode, options:choices})
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export const address = (owner, id) => new URL("./puesto.html#" + owner + "/" + id, location.href).href;

// Compare the projection without relying on Firestore's map key order.
export function sameMenu(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameMenu(a[key], b[key]));
}
