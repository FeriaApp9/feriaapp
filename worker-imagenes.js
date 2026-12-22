// FeriaApp Imagenes 2.5 — Fotos de Drive y cargas directas con versión privada.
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

// Dos posiciones por producto para poder conservar la foto anterior si falla una subida.
// La tienda elige la versión por Firestore. Una URL por sí sola nunca la habilita.
const directPhoto = /^fa:([01]):[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function slot(version) {
  return directPhoto.exec(version || "")?.[1];
}

async function atLimit(bucket, uid, pid) {
  const prefix = uid + "/";
  const ids = new Set();
  let cursor;
  do {
    const page = await bucket.list({prefix, limit:1000, cursor});
    for (const o of page.objects) {
      const id = o.key.slice(prefix.length).replace(/\.(?:webp|direct[01])$/, "");
      if (id === pid) return false;
      ids.add(id);
    }
    cursor = page.truncated ? page.cursor : undefined;
    if (page.truncated && !cursor) throw Error("Listado de fotos incompleto");
  } while (cursor);
  return ids.size >= 500;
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
          version: "2.5",
          estado: "activo",
          almacenamiento: "conectado"
        });
      }

      const uploading = request.method === "PUT" && url.pathname.startsWith("/directa/");
      const version = url.searchParams.get("v") || "";
      if (uploading && !directPhoto.test(version)) return json({error:"Versión inválida"},400);
      const match = uploading ? url.pathname.match(/^\/directa\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})$/) : url.pathname.match(
        /^\/foto\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})$/
      );

      if (!match) return json({ error: "Ruta invalida" }, 404);

      const [, uid, pid] = match;
      const keyFor = v => uid + "/" + pid + (slot(v) ? ".direct" + slot(v) : ".webp");

      // GET privado: Firestore comprueba el permiso del propietario.
      // GET publico: requiere autorizacion vigente en shops.
      if (request.method === "GET") {
        let wanted = version;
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
          const visible = products.find(p => p.mapValue?.fields?.id?.stringValue === pid
            && p.mapValue?.fields?.hasPhoto?.booleanValue === true);
          if (!shop?.published?.booleanValue || !visible) {
            return json({ error: "Foto no disponible" }, 404);
          }
          wanted = visible.mapValue.fields.photoVersion?.stringValue || "";
          if ((slot(wanted) || slot(version)) && version && wanted !== version)
            return json({error:"Foto no disponible"},404);
        }
        const photo = await env.FOTOS.get(keyFor(wanted));
        if (!photo || (slot(wanted) && photo.customMetadata?.version !== wanted)) {
          if (photo) await photo.body.cancel();
          return json({error:"Sin fotografia"},404);
        }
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
        !Number.isFinite(created) ||
        (subscription.plan?.stringValue !== "gratis" && (!Number.isFinite(expiry) || expiry <= Date.now()))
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

      const key = keyFor(uploading ? version : "");
      const existing = await env.FOTOS.head(key);
      if (!existing && await atLimit(env.FOTOS, uid, pid)) {
        return json({error:"Limite de fotos alcanzado"},403);
      }
      const options = {httpMetadata:{contentType:type}};
      if (uploading) {
        // Volver a comprobar la reserva después de recibir el cuerpo de la solicitud.
        let item;
        if (business.schemaVersion?.integerValue === "2") {
          const record = await getDoc(`businesses/${uid}/products/${pid}`,token);
          item = record?.item?.mapValue?.fields;
        } else {
          const current = await getDoc(`businesses/${uid}`,token);
          item = current?.state?.mapValue?.fields?.products?.arrayValue?.values
            ?.find(p=>p.mapValue?.fields?.id?.stringValue===pid)?.mapValue?.fields;
        }
        const active = item?.photo?.mapValue?.fields?.id?.stringValue;
        if (item?.photoUpload?.stringValue !== version || slot(active) === slot(version) || item?.trashed?.booleanValue)
          return json({error:"La selección de foto cambió"},409);
        if (existing?.customMetadata?.version === version) return json({ok:true,version});
        options.customMetadata = {version};
        options.onlyIf = existing ? {etagMatches:existing.etag} : new Headers({"If-None-Match":"*"});
      }
      const written = await env.FOTOS.put(key, data, options);
      if (!written) return json({error:"La foto cambió. Volvé a intentarlo."},409);
      if (uploading) return json({ok:true,version});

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
