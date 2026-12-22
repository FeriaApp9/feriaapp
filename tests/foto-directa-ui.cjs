const assert=require("node:assert/strict");
const fs=require("node:fs");
const {doc,setDoc,updateDoc}=require("firebase/firestore");
const service="https://feriaapp-imagenes.feriaapp9.workers.dev";
const emulator="http://127.0.0.1:8790/v1/projects/demo-feria/databases/(default)/documents/";

// Usar las reglas del emulador y el Worker real con R2 en memoria.
module.exports=async function({page,open,loaded,tab,state,env,origin,errors}){
  const source=fs.readFileSync(__dirname+"/../worker-imagenes.js","utf8")
    .replace("https://firestore.googleapis.com/v1/projects/feriapp-35fc3/databases/(default)/documents/",emulator)
    .replace("https://feriaapp9.github.io","http://127.0.0.1:8912");
  assert(!source.includes("firestore.googleapis.com"));
  const worker=(await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"))).default;
  const data=new Map();
  let seq=0,fail=false,lastToken,uploaded;
  const FOTOS={
    head:async key=>data.get(key),
    get:async key=>{const obj=data.get(key);return obj?{...obj,body:new Response(obj.bytes).body}:null;},
    list:async ({prefix})=>({objects:[...data.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))}),
    put:async(key,bytes,opts)=>{
      const old=data.get(key);
      if(opts.onlyIf && (old?opts.onlyIf.etagMatches!==old.etag:opts.onlyIf.get("If-None-Match")!=="*"))return null;
      assert(bytes.length<=150000);
      assert(["image/jpeg","image/webp"].includes(opts.httpMetadata.contentType));
      const obj={bytes,...opts,etag:String(++seq)};
      data.set(key,obj);
      return obj;
    }
  };
  const run=req=>worker.fetch(req,{FOTOS});
  const proxy=require("node:http").createServer(async(req,res)=>{
    try {
      const chunks=[];
      for await(const chunk of req) chunks.push(chunk);
      const body=Buffer.concat(chunks);
      if(req.method==="PUT"){
        if(fail){res.destroy();return;}
        lastToken=req.headers.authorization;
        uploaded=body;
      }
      const result=await run(new Request(service+req.url,{
        method:req.method,headers:req.headers,body:req.method==="PUT"?body:undefined
      }));
      if(!result.ok)console.log("worker",req.method,result.status,await result.clone().text());
      res.writeHead(result.status,Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch(e) {
      console.error(e.message.slice(0,100));
      res.writeHead(500);res.end();
    }
  });
  proxy.listen(8913,"127.0.0.1");
  proxy.unref();
  const p=await page();
  p.setDefaultTimeout(15000);
  const reload=async()=>{
    // Cerrar los canales del emulador antes de navegar en WebKit.
    await p.evaluate(async()=>{
      const {getFirestore,terminate}=await import("./firebase-firestore.js");
      await terminate(getFirestore());
    });
    await p.reload();
    await loaded(p);
  };
  await open(p,true);

  const {uid}=await state(p);
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await updateDoc(doc(db,"subscriptions",uid),{createdAt:new Date(Date.now()-365*86400000)});
    await setDoc(doc(db,"businesses",uid),{revision:1,state:{name:"Prueba fotos",event:"Plaza",products:[],sales:[],expenses:[]}});
  });
  await reload();
  await tab(p,"Productos");
  await p.fill("#name","Dije artesanal");
  await p.fill("#price","10500");
  await p.fill("#stock","5");
  const file={name:"privado.png",mimeType:"image/png",buffer:fs.readFileSync(__dirname+"/../icon-512.png")};
  const choose=async(camera=false)=>{
    const selector=camera?"#camera-photo":"#gallery-photo";
    const [chooser]=await Promise.all([p.waitForEvent("filechooser"),p.click(selector)]);
    await chooser.setFiles(file);
    await p.getByText(/Foto lista/).waitFor();
    await p.waitForFunction(()=>document.querySelector("#photo-preview img")?.naturalWidth>0);
  };
  assert.equal(await p.getAttribute("#photo-camera","capture"),"environment");
  await p.setInputFiles("#photo-file",{name:"roto.jpg",mimeType:"image/jpeg",buffer:Buffer.from("roto")});
  await p.getByText(/no pudo abrir la foto/).waitFor();
  assert(await p.isEnabled("#form button.primary"));
  await choose();
  for(const width of [320,768,390]){
    await p.setViewportSize({width,height:845});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  }
  if(process.env.PHOTO_SCREEN)await p.locator("#photo-fields").screenshot({path:process.env.PHOTO_SCREEN});
  assert.equal(data.size,0);
  await p.click("#form > button.primary");
  const success=()=>p.getByText(/Producto guardado con foto privada/).waitFor();
  await success();
  const item=async()=> (await state(p)).db.products[0];
  const first=await item();
  assert.equal(first.photo.source,"device");
  assert.equal(first.cloudPhotoId,first.photo.id);
  assert(!JSON.stringify(first).includes("privado.png"));
  assert(!first.photoUpload&&!first.publicPhotoId);
  assert.equal(data.size,1);
  const url=service+"/foto/"+uid+"/"+first.id;
  const get=async(v,auth=false)=>run(new Request(url+"?v="+encodeURIComponent(v),{headers:auth?{Authorization:lastToken}:{}}));
  const put=async(v,token)=>run(new Request(url.replace("/foto/","/directa/")+"?v="+encodeURIComponent(v),{method:"PUT",body:uploaded,headers:{"Content-Type":data.values().next().value.httpMetadata.contentType,...(token?{Authorization:token}:{})}}));
  assert.equal((await get(first.photo.id)).status,404);
  assert.equal((await get(first.photo.id,true)).status,200);
  assert.equal((await put(first.photo.id)).status,401);
  assert.equal((await put(first.photo.id,lastToken)).status,409);
  await reload();await tab(p,"Productos");
  await p.waitForFunction(()=>document.querySelector("#catalog-grid img")?.naturalWidth>0);
  const secondDevice=await page();
  await open(secondDevice,false);
  await tab(secondDevice,"Productos");
  await secondDevice.waitForFunction(()=>document.querySelector("#catalog-grid img")?.naturalWidth>0);
  assert.equal((await state(secondDevice)).db.products[0].photo.id,first.photo.id);
  console.log("PASS camera and gallery, invalid file, compression, private access, reload and another device without Drive, mobile layout");
  await tab(p,"Mi tienda online");
  await p.fill("#shop-phone","5491100000000");await p.check("#shop-published");await p.check("[data-shop-product]");
  await p.click("#form > button.primary");await tab(p,"Aceptar");
  await p.click("#shop-photos");await tab(p,"Aceptar");await tab(p,"Aceptar");
  assert.equal((await get(first.photo.id)).status,200);
  const customer=await page();
  await customer.goto(origin+"/tienda.html?local="+uid);
  await customer.waitForFunction(()=>document.querySelector("article img")?.naturalWidth>0);
  assert.equal(new URL(await customer.locator("article img").first().getAttribute("src")).searchParams.get("v"),first.photo.id);
  console.log("PASS independent buyer sees exactly the approved image");
  await tab(p,"Productos");
  const edit=()=>p.locator("[data-edit]").first().click();
  await edit();
  await choose(true);fail=true;
  await p.click("#form > button.primary");
  await p.locator("#retry-photo").waitFor();
  assert.equal((await item()).photo.id,first.photo.id);
  assert.equal((await get(first.photo.id)).status,200);
  const pending=(await item()).photoUpload;
  assert.equal((await get(pending)).status,404);
  fail=false;
  await p.click("#retry-photo");await success();
  const second=await item();
  assert.equal((await state(p)).db.products.length,1);
  assert.equal(second.photo.id,pending);
  assert(!second.publicPhotoId);
  assert.equal((await get(second.photo.id)).status,404);
  assert.equal((await get(first.photo.id)).status,404);
  assert.equal((await get(second.photo.id,true)).status,200);
  assert.equal((await get("fa:0:"+crypto.randomUUID(),true)).status,404);
  console.log("PASS published original preserved when upload fails, retry private until explicitly published");
  // Motores con canvas sin codificador WebP devuelven PNG. Debe usarse JPEG.
  await p.evaluate(()=>{
    const encoder=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,type,quality){
      return encoder.call(this,callback,type==="image/webp"?"image/png":type,quality);
    };
  });
  await edit();await choose();
  await p.click("#form > button.primary");await success();
  const third=await item();
  assert.equal(data.size,2);
  assert.equal((await get(third.photo.id,true)).headers.get("Content-Type"),"image/jpeg");
  assert.equal((await get(first.photo.id,true)).status,404);
  assert.equal((await get(third.photo.id,true)).status,200);
  await tab(p,"Vender");await p.waitForFunction(()=>document.querySelector("#view img[data-drive-id]")?.naturalWidth>0);
  await tab(p,"Stock");await p.waitForFunction(()=>document.querySelector("#view img[data-drive-id]")?.naturalWidth>0);
  await tab(p,"Productos");await edit();
  await p.click("#remove-photo");await p.click("#form > button.primary");
  await p.waitForFunction(()=>!getAppState().db.products[0].photo);
  assert.equal((await get(third.photo.id)).status,404);
  const legacy=await run(new Request(url,{method:"PUT",body:uploaded,headers:{
    "Content-Type":data.values().next().value.httpMetadata.contentType,Authorization:lastToken
  }}));
  assert.equal(legacy.status,200);
  assert.equal((await get("drive-original",true)).status,200);
  assert.equal((await get("drive-original")).status,404);
  assert.equal(errors.length,0);
  console.log("PASS JPEG fallback, version rotation, sales, stock, unlink and Drive compatibility");
};
