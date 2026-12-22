// La clave es un identificador para recomendar, nunca una credencial.
// El panel resuelve el código con los UID de las suscripciones que ya puede leer.
export const bonusDays = 15;
export const contractDays = (plan, first) => first && plan === "basico" ? 60 : 30;
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function normalizeCode(input) {
  const code = (input || "").toUpperCase().replace(/[\s-]/g, "");
  if (!/^FA[A-HJ-NP-Z2-9]{10}$/.test(code)) return "";
  return "FA-" + code.slice(2, 7) + "-" + code.slice(7);
}

export async function referralCode(uid) {
  const data = new TextEncoder().encode("FeriaApp/recomendacion/1/" + uid);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return normalizeCode("FA" + Array.from(bytes.slice(0, 10), b => alphabet[b & 31]).join(""));
}

export function contractLink(code, renewal = false) {
  const url = new URL("./presentacion.html", location.href);
  if (renewal) url.searchParams.set("renovar", "1");
  else if (normalizeCode(code)) url.searchParams.set("ref", normalizeCode(code));
  url.hash = "contratar";
  return url.href;
}

// Solo asociar una invitación a la cuenta que se creó desde el enlace.
// Si el navegador no permite guardar el código, también se puede escribir a mano.
const key = uid => "feriaapp-invitacion:" + uid;
export function rememberInvitation(uid) {
  const code = normalizeCode(new URLSearchParams(location.search).get("ref"));
  if (!code) return;
  try { localStorage.setItem(key(uid), code); } catch {}
}
export function accountContractLink(uid, paid) {
  let code = "";
  try {
    if (paid) localStorage.removeItem(key(uid));
    else code = localStorage.getItem(key(uid));
  } catch {}
  return contractLink(code, paid);
}

export async function showInvitation(view, uid) {
  const section = document.createElement("section");
  section.className = "invitation";
  section.innerHTML = `
    <h2>Recomendá FeriaApp</h2>
    <p>Ganás <strong>${bonusDays} días gratis</strong> por cada comercio nuevo que use tu código y pague su primer contrato, con cualquiera de los planes pagos. Si usás Gratis, los días quedan a favor para cuando contrates.</p>
    <div class="invite-actions"><strong id="invite-code">Preparando tu código…</strong></div>
    <small role="status"></small>`;
  view.querySelector("#catalog-quota").after(section);
  const display = section.querySelector("strong#invite-code");
  let code;
  try { code = await referralCode(uid); }
  catch {
    display.textContent = "No se pudo generar el código. Probá con un navegador actualizado.";
    return;
  }
  if (!section.isConnected) return;
  display.textContent = code;
  const link = contractLink(code);
  const actions = section.querySelector(".invite-actions");
  const status = section.querySelector("small");
  for (const [label, value] of [["Copiar código", code], ["Copiar enlace", link]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(value);
        status.textContent = value === code ? "Código copiado." : "Enlace copiado con tu código.";
      } catch {
        status.textContent = "Mantené presionado para copiar " + value;
      }
    };
    actions.append(button);
  }
  const share = document.createElement("a");
  share.id = "share-invitation";
  share.className = "wa-contact";
  share.target = "_blank";
  share.rel = "noopener noreferrer";
  share.textContent = "Compartir por WhatsApp";
  share.href = "https://wa.me/?text=" + encodeURIComponent(
    "Te recomiendo FeriaApp para gestionar tus ventas y tu tienda. Podés usarlo gratis con hasta 10 productos sin vencimiento. Si contratás, usá mi código " + code + ". " + link);
  actions.append(share);
}
