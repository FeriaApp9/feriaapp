// FeriaApp Imagenes 2.3 — GET privado y publico sin cache de autorizaciones.
const BASE =
  "https://firestore.googleapis.com/v1/projects/feriapp-35fc3/databases/(default)/documents/";

const ORIGIN = "https://feriaapp9.github.io";
const MAX = 150000;

const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
  "X-Content-Type-Options": "nosniff"
};

function json(data, status = 200) {
  return Response.json(data, { status, headers: { ...cors, "Cache-Control": "no-store" } });
}

async function getDoc(path, token = "") {
  const response = await fetch(BASE + path, {
    headers: token ? { Authorization: token } : {}
  });

  if (!response.ok) {
    console.log("Firestore " + path.replace(/\/[^/]+$/, "/*") +
      " -> HTTP " + response.status);
    return null;
  }

  return (await response.json()).fields || {};
}

function imageType(d) {
  const ascii = (a, b) => String.fromCharCode(...d.slice(a, b));

  if (d.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP")
    return "image/webp";

  if (d.length >= 3 && d[0] === 0xFF && d[1] === 0xD8 && d[2] === 0xFF)
    return "image/jpeg";

  return null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: cors });
      }

      if (url.pathname === "/" && request.method === "GET") {
        await env.FOTOS.head("_healthcheck");

        return json({
          servicio: "FeriaApp Imagenes",
          version: "2.3",
          estado: "activo",
          almacenamiento: "conectado"
        });
      }

      const match = url.pathname.match(
        /^\/foto\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})$/
      );

      if (!match) return json({ error: "Ruta invalida" }, 404);

      const [, uid, pid] = match;
      const key = `${uid}/${pid}.webp`; // el nombre se mantiene; el tipo real va en httpMetadata

      // GET privado: Firestore comprueba el permiso del propietario.
      // GET publico: requiere autorizacion vigente en shops.
      if (request.method === "GET") {
        const token = request.headers.get("Authorization");
        if (token) {
          if (!token.startsWith("Bearer ")) return json({ error: "Inicia sesion" }, 401);
          const business = await getDoc(`businesses/${uid}`, token);
          const products = business?.state?.mapValue?.fields?.products?.arrayValue?.values || [];
          if (!products.some(p => p.mapValue?.fields?.id?.stringValue === pid)) {
            return json({ error: "Acceso denegado" }, 403);
          }
        } else {
          const shop = await getDoc(`shops/${uid}`);
          const products = shop?.products?.arrayValue?.values || [];
          const visible = products.some(p => p.mapValue?.fields?.id?.stringValue === pid
            && p.mapValue?.fields?.hasPhoto?.booleanValue === true);
          if (!shop?.published?.booleanValue || !visible) {
            return json({ error: "Foto no disponible" }, 404);
          }
        }
        const photo = await env.FOTOS.get(key);
        if (!photo) return json({ error: "Sin fotografia" }, 404);
        return new Response(photo.body, { headers: {
          ...cors,
          "Content-Type": photo.httpMetadata?.contentType || "image/webp",
          "Cache-Control": "private, no-store"
        }});
      }

      if (request.method !== "PUT") {
        return json({ error: "Metodo no permitido" }, 405);
      }

      // ---------- PUT autenticado ----------
      const token = request.headers.get("Authorization");

      if (!token?.startsWith("Bearer ")) {
        console.log("PUT sin token");
        return json({ error: "Inicia sesion" }, 401);
      }

      const subscription = await getDoc(`subscriptions/${uid}`, token);

      if (!subscription) {
        console.log("PUT rechazado: no se pudo leer subscriptions/uid");
        return json({ error: "Acceso denegado" }, 403);
      }

      const created = Date.parse(subscription.createdAt?.timestampValue || "");

      const expiry = subscription.paidUntil?.timestampValue
        ? Date.parse(subscription.paidUntil.timestampValue)
        : created + 30 * 86400000;

      if (
        subscription.blocked?.booleanValue ||
        !Number.isFinite(expiry) ||
        expiry <= Date.now()
      ) {
        console.log("PUT rechazado: suscripcion no activa (createdAt/paidUntil/blocked)");
        return json({ error: "Suscripcion no activa" }, 403);
      }

      const business = await getDoc(`businesses/${uid}`, token);

      const products =
        business?.state?.mapValue?.fields?.products?.arrayValue?.values || [];

      if (!products.some(p => p.mapValue?.fields?.id?.stringValue === pid)) {
        console.log("PUT rechazado: producto no esta en businesses/uid.state.products");
        return json({ error: "Producto no autorizado" }, 403);
      }

      const ctype = (request.headers.get("Content-Type") || "")
        .split(";")[0].trim().toLowerCase();

      if (ctype !== "image/webp" && ctype !== "image/jpeg") {
        console.log("PUT rechazado: Content-Type " + ctype);
        return json({ error: "Formato no permitido" }, 415);
      }

      const reader = request.body?.getReader();

      if (!reader) return json({ error: "Imagen vacia" }, 400);

      const chunks = [];
      let size = 0;

      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        size += value.byteLength;

        if (size > MAX) {
          await reader.cancel();
          return json({ error: "Maximo 150 KB" }, 413);
        }

        chunks.push(value);
      }

      const data = new Uint8Array(size);
      let offset = 0;

      for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.byteLength;
      }

      const type = imageType(data);

      if (!type || type !== ctype) {
        console.log("PUT rechazado: bytes no coinciden con " + ctype);
        return json({ error: "Imagen invalida" }, 415);
      }

      const existing = await env.FOTOS.head(key);

      if (!existing) {
        const list = await env.FOTOS.list({ prefix: `${uid}/`, limit: 500 });

        if (list.objects.length >= 500 || list.truncated) {
          return json({ error: "Limite de fotos alcanzado" }, 403);
        }
      }

      await env.FOTOS.put(key, data, { httpMetadata: { contentType: type } });

      console.log("PUT ok " + size + " bytes " + type);

      return json({
        ok: true,
        url: `${url.origin}/foto/${uid}/${pid}`
      });

    } catch (error) {
      console.error("Error del servicio:", error?.message || error);
      return json({ error: "Error del servicio" }, 503);
    }
  }
};
