const fs=require("node:fs"),assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {doc,setDoc}=require("firebase/firestore");
const {PNG}=require("pngjs"), jsQR=require("jsqr");

function decode(png) {
  const {width,height,data}=PNG.sync.read(png);
  const k=Math.max(1,Math.floor(height/1100));
  const w=Math.floor(width/k),h=Math.floor(height/k);
  const scaled=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const offset=4*k*(y*width+x);
    scaled.set(data.subarray(offset,offset+4),4*(y*w+x));
  }
  return jsQR(scaled,w,h)?.data;
}
module.exports=async function({env,page,open,state,loaded,tab,origin,errors}){
  const p=await page();
  p.setDefaultTimeout(15000);
  await open(p,true);
  const {uid}=await state(p);
  const url=origin+"/tienda.html?local="+uid;
  const row={id:"test",name:"Collar",price:100000,stock:10,cost:5,extra:0,cat:"Dijes"};
  await env.withSecurityRulesDisabled(async c=>{
    await setDoc(doc(c.firestore(),"businesses",uid),{revision:1,
      state:{name:"Tienda de ejemplo",event:"Plaza",sales:[],expenses:[],products:[row]}});
  });
  const reload=async()=>{
    await p.evaluate(async()=>{
      const sdk=await import("./firebase-firestore.js");
      await sdk.terminate(sdk.getFirestore());
    });
    await p.reload();await loaded(p);
    await tab(p,"Mi tienda online");
  };
  const expand=async()=>{
    await p.click("#shop-poster summary");await p.waitForSelector("#poster-preview canvas");
    await p.waitForSelector("#poster-pick:enabled");
  };
  await reload();
  await p.click("#shop-poster summary");
  await p.getByText(/Para generar el QR/).waitFor();
  assert(await p.isHidden("#poster-pdf"));
  assert(await p.isHidden("#poster-pick"));
  await p.fill("#shop-phone","5491100000000");
  await p.check("#shop-published");await p.check("[data-shop-product]");
  await p.click("#form > button.primary");await tab(p,"Aceptar");
  await expand();
  const take=async type=>{
    const [file]=await Promise.all([p.waitForEvent("download"),p.click("#poster-"+type)]);
    assert.equal(await file.failure(),null);
    const path=await file.path();
    const bytes=fs.readFileSync(path);
    if(process.env.POSTER_SHOT) fs.writeFileSync(process.env.POSTER_SHOT+"-"+file.suggestedFilename(),bytes);
    if(type==="pdf"){
      const info=execFileSync("pdfinfo",[path],{encoding:"utf8"});
      assert.match(info,/Pages:\s+1\b/);
      const mm=Number(info.match(/Page size:\s+([\d.]+)/)[1])*25.4/72;
      const height=Number(info.match(/Page size:\s+[\d.]+ x ([\d.]+)/)[1])*25.4/72;
      const a4=(await p.inputValue("#poster-paper"))==="A4";
      assert(Math.abs(mm-(a4?210:148))<.05);
      assert(Math.abs(height-(a4?297:210))<.05);
      const preview=execFileSync("pdftoppm",["-singlefile","-scale-to","1250","-png",path],{maxBuffer:8000000});
      assert.equal(decode(preview),url);
    } else assert.equal(decode(bytes),url);
  };
  await take("qr");await take("pdf");
  const fake=Buffer.from("logo inválido");
  await p.setInputFiles("#poster-file",{name:"prueba.png",mimeType:"image/png",buffer:fake});
  await p.locator("#poster-message").filter({hasText:"No se pudo abrir"}).waitFor();
  assert(await p.isHidden("#poster-brand"));
  const icon=await p.evaluate(()=>{
    const c=document.createElement("canvas");c.width=c.height=500;
    const ctx=c.getContext("2d");
    ctx.translate(250,250);ctx.fillStyle="#207568";
    for(let i=0;i<8;i++) {
      ctx.rotate(Math.PI/4);ctx.beginPath();
      ctx.moveTo(0,-238);ctx.quadraticCurveTo(111,-122,0,-66);
      ctx.quadraticCurveTo(-111,-122,0,-238);ctx.fill();
    }
    ctx.beginPath();ctx.arc(0,0,45,0,Math.PI*2);ctx.fillStyle="#be7930";ctx.fill();
    return c.toDataURL().split(",")[1];
  });
  const [picker]=await Promise.all([p.waitForEvent("filechooser"),p.click("#poster-pick")]);
  await picker.setFiles({name:"ejemplo.png",mimeType:"image/png",buffer:Buffer.from(icon,"base64")});
  await p.waitForSelector("#poster-brand");
  await p.check("#poster-remember");
  assert(!await p.getAttribute("#form","data-dirty"));
  for (const width of [320,390,768,1024]){
    await p.setViewportSize({width,height:925});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  if(process.env.POSTER_SHOT)await p.locator("#shop-poster").screenshot({path:process.env.POSTER_SHOT+".png"});
  if(process.env.POSTER_SHOT && !process.env.WK_PATH){
    await p.setViewportSize({width:390,height:920});
    await p.evaluate(()=>document.activeElement.blur());
    const session=await p.context().newCDPSession(p);
    const clip=await p.locator(".poster-tools").evaluate(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return {x:x+scrollX-12,y:y+scrollY-12,width:width+24,height:height+24,scale:2};
    });
    const {data}=await session.send("Page.captureScreenshot",{format:"webp",quality:92,clip,captureBeyondViewport:true});
    fs.writeFileSync(process.env.POSTER_SHOT+".webp",Buffer.from(data,"base64"));
    await session.detach();
  }
  await take("png");
  await p.selectOption("#poster-paper","A4");
  await take("pdf");
  assert(!await p.getAttribute("#form","data-dirty"));
  const buyer=await page();await buyer.goto(url);
  await buyer.waitForSelector("#catalog article");
  assert.equal(await buyer.innerText("#name"),"Tienda de ejemplo");
  console.log("PASS unpublished guard, local QR opens the right public shop, A4 and A5 PDF dimensions and codes, poster PNG, QR-only PNG");
  await reload();await expand();
  assert(await p.isVisible("#poster-brand"));
  await p.click("#poster-remove");
  await reload();await expand();
  assert(await p.isHidden("#poster-brand"));
  assert.equal(errors.length,0);
  console.log("PASS invalid image, logo, layout 320–1024, remember and remove without changing shop");
};
