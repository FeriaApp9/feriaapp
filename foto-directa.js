import {PHOTO_SERVICE} from "./fotos.js";

export const direct = id => typeof id==="string" && id.startsWith("fa:");
export const nextPhoto = id => "fa:" + (id?.startsWith("fa:0:") ? 1 : 0) + ":" + crypto.randomUUID();

export const photoFields = `<fieldset id="photo-fields">
  <legend>Foto del producto <small>Opcional</small></legend>
  <div class="local-photo-actions">
    <button type="button" id="gallery-photo"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m4 18 5-5 3 3 4-5 5 6"/></svg>Elegir foto</button>
    <button type="button" id="camera-photo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l2 3h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3z"/><circle cx="12" cy="13" r="4"/></svg>Sacar foto</button>
  </div>
  <input hidden type="file" id="photo-file" accept="image/*" aria-label="Elegir foto del dispositivo">
  <input hidden type="file" id="photo-camera" accept="image/*" capture="environment" aria-label="Sacar foto con la cámara">
  <small>Al guardar, se sube una copia liviana y privada a FeriaApp. Vos decidís si la publicás.</small>
  <div id="photo-preview" class="drive-preview"></div>
  <small id="photo-status" class="drive-status" role="status"></small>
  <div class="drive-tools">
    <button type="button" id="pick-photo">Elegir / subir foto desde Drive</button>
    <button type="button" id="remove-photo" hidden>Quitar foto</button>
  </div>
</fieldset>`;

// Volver a codificar los píxeles para no subir metadatos, ubicación ni el original.
export async function compressPhoto(src) {
  const img = new Image();
  const canvas = document.createElement("canvas");
  try {
    img.src = src;
    await img.decode().catch(()=>{ throw Error("El navegador no pudo abrir la foto. Probá con JPG o PNG."); });
    const edge = Math.max(img.naturalWidth,img.naturalHeight);
    if (!edge) throw Error("La foto no tiene un tamaño válido.");
    let scale = Math.min(1,800/edge);
    for (let i=0;i<8;i++) {
      canvas.width = Math.max(1,Math.round(img.naturalWidth*scale));
      canvas.height = Math.max(1,Math.round(img.naturalHeight*scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      for (const format of ["image/webp","image/jpeg"]) {
        for (const quality of [.84,.72,.6,.48]) {
          const blob = await new Promise(ok=>canvas.toBlob(ok,format,quality));
          if (blob?.type!==format) break;
          if (blob.size>0 && blob.size<=150000) return blob;
        }
      }
      scale *= .75;
    }
    throw Error("No se pudo reducir la foto. Probá con una imagen más chica.");
  } finally {
    canvas.width = canvas.height = 0;
    img.removeAttribute("src");
  }
}

async function prepareFile(file) {
  if (!file.size || file.size>32*1024*1024) throw Error("Elegí una foto de hasta 32 MB.");
  if (!/^image\/(jpeg|pjpeg|png|webp|gif|heic|heif|avif)$/i.test(file.type) &&
      (file.type || !/\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name)))
    throw Error("Elegí un archivo de imagen. Si tenés dudas, usá JPG o PNG.");
  const src = URL.createObjectURL(file);
  try { return await compressPhoto(src); }
  finally { URL.revokeObjectURL(src); }
}

export function localPicker(form, onPhoto, refresh) {
  const el = id=>form.querySelector("#"+id);
  const status = el("photo-status");
  for (const [button,input] of [["gallery-photo","photo-file"],["camera-photo","photo-camera"]]) {
    el(button).onclick=()=>el(input).click();
    el(input).onchange=async event=>{
      const file=event.target.files?.[0];
      event.target.value="";
      if (!file || !form.isConnected) return;
      const fieldset=el("photo-fields");
      fieldset.disabled=true;
      refresh();
      status.textContent="Preparando foto…";
      try {
        const blob = await prepareFile(file);
        if (!form.isConnected) return;
        onPhoto(blob);
        form.dataset.dirty="true";
        const img = new Image();
        img.alt="Vista previa de la foto elegida";
        img.className="drive-photo";
        const src = URL.createObjectURL(blob);
        img.onload=img.onerror=()=>URL.revokeObjectURL(src);
        img.src=src;
        el("photo-preview").replaceChildren(img);
        el("remove-photo").hidden=false;
        status.textContent="Foto lista · " + Math.ceil(blob.size/1000) + " KB. Tocá Guardar producto para subirla.";
      } catch(error) {
        status.textContent=error.message+" Se conserva la selección anterior.";
      } finally {
        fieldset.disabled=false;
        if (form.isConnected) refresh();
      }
    };
  }
}

export async function sendDirect(owner, pid, version, blob) {
  const token = await owner.getIdToken();
  const endpoint = PHOTO_SERVICE+"/directa/"+encodeURIComponent(owner.uid)+"/"+encodeURIComponent(pid)+"?v="+encodeURIComponent(version);
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),30000);
  try {
    const response = await fetch(endpoint, {
      method:"PUT", headers:{Authorization:"Bearer "+token,"Content-Type":blob.type},
      signal:controller.signal, body:blob, redirect:"error"
    });
    const result = await response.json().catch(()=>({}));
    if (response.ok && result.ok===true && result.version===version) return;
    if (response.status===409) throw Error("Cambió la foto en otro equipo. Actualizá el catálogo.");
    if (response.status===403 && result.error==="Limite de fotos alcanzado")
      throw Error("Se alcanzó el límite de 500 productos con foto por comercio.");
    throw Error("FeriaApp no pudo confirmar la foto. Revisá la conexión y el acceso a la cuenta.");
  } catch(error) {
    if (controller.signal.aborted || error instanceof TypeError)
      throw Error("Se interrumpió la subida. Revisá la señal.");
    throw error;
  } finally { clearTimeout(timer); }
}
