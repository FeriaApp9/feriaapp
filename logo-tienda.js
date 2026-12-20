import {poster, qrImage, storeCode} from "./cartel.js";

const validLogo = src => typeof src==="string" && src.length<1000000 &&
  /^data:image\/(png|webp|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(src);

async function openImage(src) {
  const image=new Image();
  image.src=src;
  await image.decode().catch(()=>{throw Error("No se pudo abrir el logo. Probá con un PNG o JPG.");});
  if (!image.naturalWidth || !image.naturalHeight) throw Error("La imagen está vacía.");
  return image;
}

// Convertir el archivo local en píxeles. Sin metadatos, scripts ni recursos externos.
async function reduce(file) {
  if (!file.size || file.size>20*1024*1024) throw Error("Elegí una imagen de hasta 20 MB.");
  if (!/^image\/(png|jpe?g|webp|avif|heic|heif)$/i.test(file.type) &&
      (file.type || !/\.(png|jpe?g|webp|avif|heic|heif)$/i.test(file.name)))
    throw Error("Usá una imagen PNG, JPG o WebP.");
  const src=URL.createObjectURL(file);
  const canvas=document.createElement("canvas");
  try {
    const image=await openImage(src);
    let scale=Math.min(1,1500/image.naturalWidth,900/image.naturalHeight);
    for(let attempt=0;attempt<7;attempt++){
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext("2d");
      if(!ctx)break;
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for(const mime of ["image/png","image/webp"]){
        const data=canvas.toDataURL(mime,.92);
        if(validLogo(data))return openImage(data);
      }
      scale*=.75;
    }
    throw Error("Probá con una imagen más chica.");
  } finally {
    canvas.width=canvas.height=0;
    URL.revokeObjectURL(src);
  }
}

function saveFile(blob,filename) {
  if (!blob?.size)throw Error("No se pudo generar el archivo. Probá con A5.");
  const url=URL.createObjectURL(blob), a=document.createElement("a");
  a.href=url; a.download=filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}

export function mountPoster(anchor,{uid,link,name,color,published}) {
  const panel=document.createElement("details");
  panel.id="shop-poster";
  panel.innerHTML=`<summary>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4h-3M14 19v2M21 14v1"/><path d="M6 6h1v1H6zM17 6h1v1h-1zM6 17h1v1H6z"/></svg>
    <span>Logo y cartel QR</span></summary>
    <div class="poster-body">
      <div class="poster-tools">
        <strong>Tu cartel para el puesto</strong>
        <small>El QR abre el catálogo de tu comercio. El cartel incluye el nombre de la tienda y, si querés, tu logo.</small>
        <p id="poster-private" hidden>Para generar el QR, marcá <b>Tienda publicada</b> y tocá <b>Guardar / publicar tienda</b>. Después, volvé a abrir esta sección para elegir el logo y descargar el cartel.</p>
        <input type="file" hidden id="poster-file" accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif" aria-label="Elegir archivo de logo">
        <div class="poster-logo">
          <img id="poster-brand" alt="Logo elegido" hidden>
          <button id="poster-pick" type="button">Elegir logo</button>
          <button id="poster-remove" type="button" hidden>Quitar logo</button>
        </div>
        <small id="poster-info">El logo se usa solo para este cartel. Podés recordarlo en este navegador.</small>
        <label class="poster-remember" hidden><input id="poster-remember" type="checkbox">Recordar logo en este dispositivo</label>
        <div id="poster-message" role="status"></div>
        <div id="poster-downloads" hidden>
          <label>Tamaño del cartel
            <select id="poster-paper"><option value="A5">A5 · 14,8 × 21 cm</option><option value="A4">A4 · 21 × 29,7 cm</option></select>
          </label>
          <button type="button" id="poster-pdf">Descargar cartel en PDF</button>
          <div class="poster-row">
            <button type="button" id="poster-png">Cartel en PNG</button>
            <button type="button" id="poster-qr">Solo QR en PNG</button>
          </div>
          <small>Antes de imprimir, probá el QR con otro celular. Abre el mismo enlace que <b>Abrir tienda</b>.</small>
        </div>
      </div>
      <div id="poster-preview" role="img" aria-label="Vista previa del cartel" hidden></div>
    </div>`;
  anchor.after(panel);
  const el=id=>panel.querySelector("#poster-"+id);
  if(!published){
    el("private").hidden=false;
    el("pick").hidden=el("info").hidden=true;
    panel.querySelector(".poster-body").style.gridTemplateColumns="1fr";
  }
  const msg=text=>el("message").textContent=text;
  const key="cartel-logo-v1:"+uid;
  let logo=null, code=null, working=false, initialized=false;
  const clearMemory=()=>{
    try {localStorage.removeItem(key);return true;}
    catch {return false;}
  };
  const remember=()=>{
    if(!el("remember").checked || !logo){
      msg(clearMemory()?"El logo queda solo en la vista previa.":"No se pudo quitar la copia del navegador.");
      return;
    }
    try {
      localStorage.setItem(key,logo.src);
      msg("Logo guardado en este navegador.");
    } catch {
      el("remember").checked=false;
      clearMemory();
      msg("No hay espacio para recordarlo. Podés descargar el cartel igualmente.");
    }
  };
  const pending=flag=>{
    working=flag;
    panel.querySelectorAll("button,select,input").forEach(b=>b.disabled=flag);
  };
  const display=()=>{
    const target=el("preview");
    el("brand").hidden=el("remove").hidden=panel.querySelector(".poster-remember").hidden=!logo;
    if(logo)el("brand").src=logo.src;
    else el("brand").removeAttribute("src");
    if(!published){
      panel.querySelector(".poster-remember").hidden=true;
      return;
    }
    el("pick").textContent=logo?"Cambiar logo":"Elegir logo";
    code ||= storeCode(link);
    const canvas=poster(code,name,logo,color,"A5").canvas;
    const scaled=document.createElement("canvas");
    scaled.width=700;scaled.height=Math.round(700*canvas.height/canvas.width);
    const context=scaled.getContext("2d");
    context.imageSmoothingQuality="high";
    context.drawImage(canvas,0,0,scaled.width,scaled.height);
    canvas.width=canvas.height=0;
    target.replaceChildren(scaled);
    el("downloads").hidden=target.hidden=false;
  };
  const fail=err=>msg(err.message||"No pudimos generar el cartel. Volvé a intentarlo.");
  // Cambiar el formato del cartel nunca marca la tienda como modificada.
  panel.addEventListener("input",e=>e.stopPropagation());
  el("remember").onchange=remember;
  el("pick").onclick=()=>el("file").click();
  el("file").onchange=async e=>{
    const file=e.target.files[0];e.target.value="";
    if(!file || working)return;
    pending(true);
    msg("Preparando logo…");
    try {
      const next=await reduce(file);
      if(!panel.isConnected)return;
      logo=next;
      msg("Logo listo para el cartel.");
      if(el("remember").checked)remember();
      display();
    }catch(err){fail(err);}
    finally {pending(false);}
  };
  el("remove").onclick=()=>{
    logo=null;el("remember").checked=false;
    msg(clearMemory()?"Logo quitado del cartel y de este navegador.":"No se pudo quitar la copia del navegador.");
    display();
  };
  panel.ontoggle=async()=>{
    if(!panel.open || initialized)return;
    initialized=true;pending(true);
    try {
      let data="";
      try {data=localStorage.getItem(key);}catch {}
      if(validLogo(data)) {
        try {logo=await openImage(data); el("remember").checked=true;}
        catch {clearMemory();msg("Volvé a elegir el logo.");}
      }
      if(panel.isConnected)display();
    }catch(err){initialized=false;fail(err);}
    finally {pending(false);}
  };
  const slug=name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-zA-Z0-9]+/g,"-").slice(0,65).replace(/^-|-$/g,"")||"tienda";
  for(const type of ["pdf","png","qr"])el(type).onclick=async()=>{
    if(!published || !code || working || !panel.isConnected)return;
    pending(true);
    let canvas;
    try{
      const size=el("paper").value;
      const sign=type==="qr"?null:poster(code,name,logo,color,size);
      canvas=sign?sign.canvas:qrImage(code);
      const file=type==="pdf"?sign.pdf():await new Promise(ok=>canvas.toBlob(ok,"image/png"));
      if(!panel.isConnected)return;
      saveFile(file,type==="qr"?"QR-"+slug+".png":"Cartel-"+slug+"-"+size+"."+type);
      msg(type==="qr"?"QR listo para usar en tus diseños.":"Cartel "+size+" listo. Elegí tamaño real al imprimir.");
    }catch(err){fail(err);}
    finally {if(canvas)canvas.width=canvas.height=0;pending(false);}
  };
}
