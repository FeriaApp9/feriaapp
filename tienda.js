import {freeUnits} from "./stock-puestos.js";
import {tracksStock} from "./ventas.js";

export function shopDraft(selected = []) {
  return {published:false, description:"", phone:"", color:"#087f72", showStock:false, delivery:"", selected};
}

function stock(product, option, visible) {
  if (!tracksStock(product)) return 1; // Public availability flag, never a physical count.
  const count = product.mode === "variants" && !option
    ? product.options.reduce((total, o) => total + Math.max(0, freeUnits(product, o)), 0)
    : freeUnits(product, option);
  const available = Math.max(0, Math.floor(count / (option?.size || 1)));
  return visible ? available : Number(available > 0);
}

function publicProduct(p, visible) {
  const product = {
    id: p.id, name: String(p.name).slice(0, 120), cat: String(p.cat || "General").slice(0, 100),
    price: p.price, stock: stock(p, null, visible),
    hasPhoto: !!p.photo?.id && p.publicPhotoId === p.photo.id
  };
  if (!tracksStock(p)) product.trackStock = false;
  if (product.hasPhoto) product.photoVersion = p.publicPhotoId;
  if (p.options?.length) {
    product.mode = p.mode;
    product.axis = p.axis;
    product.options = p.options.map(o => ({
      id: o.id, label: o.label, size: o.size, price: o.price, stock: stock(p, o, visible)
    }));
  }
  return product;
}

export function publicShop(settings, state, split) {
  const {published, description, phone, color, showStock, delivery, selected} = settings;
  const ids = new Set(selected);
  const products = state.products.filter(p => !p.trashed && ids.has(p.id)).slice(0, 500);
  return {
    published, name: String(state.name).slice(0, 120), description, phone, color,
    showStock, delivery, selected, products: products.map(p => publicProduct(p, showStock)),
    ...(split ? {schemaVersion: 2} : {})
  };
}

// A second device may have changed the public selection since this one went offline.
export function updateCatalog(shop, changed) {
  const products = shop.products.map(item => {
    const product = changed.get(item.id);
    return product ? publicProduct(product, shop.showStock) : item;
  });
  return {...shop, schemaVersion: 2, products};
}
