const assert=require("node:assert/strict");
const fs=require("node:fs");
const {doc,setDoc,getDoc}=require("firebase/firestore");
module.exports=async({env,page,open,state,loaded,tab,origin,errors,trust})=>{
  const p=await page();
  p.setDefaultTimeout(15000);
  await open(p,true);
  const {uid}=await state(p);
  // Cerrar los canales del emulador antes de cambiar de origen o recargar.
  const leave=()=>p.evaluate(async()=>{
    const sdk=await import("./firebase-firestore.js");
    await sdk.terminate(sdk.getFirestore());
  });
  await leave();
  await p.goto("about:blank");
  const today=await p.evaluate(()=>{const d=new Date();return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)});
  const product={name:"Collar",cat:"Dijes",price:800000,cost:100000,extra:0,id:"uno",stock:8};
  const line={pid:product.id,name:product.name,cat:product.cat,price:product.price,cost:product.cost,
    date:today,time:"17:25:08",event:"Paseo",pay:"Transferencia",qty:1};
  const sales=[{...line,id:"otro"},{...line,id:"a",ticket:"junto",qty:2,packaging:{name:"Bolsa",total:5000}},
    {...line,id:"b",ticket:"junto",pid:"dos",name:"Pulsera",price:700000}];
  await env.withSecurityRulesDisabled(async c=>setDoc(doc(c.firestore(),"businesses",uid),
    {revision:1,state:{name:"Ejemplo",products:[product],event:"Paseo",sales,expenses:[]}}));
  await p.goto(origin+"/cloud.html");await loaded(p);
  await trust(p);
  const other=await page();await open(other);await trust(other);
  await tab(p,"Historial");
  await p.selectOption("#history-period","day");
  await p.selectOption("#history-payment","Transferencia");
  const totals=await p.innerText("#history-totals");
  const start=await state(p);
  const edit=async pos=>p.click('.fix-pay[data-pos="'+pos+'"]');
  const choose=async name=>p.click('#edit-payment [data-pay="'+name+'"]');
  const confirm=async()=>{
    await p.click("#save-payment");
    await p.locator("dialog p").filter({hasText:"Cobro corregido"}).waitFor();
    await tab(p,"Aceptar");await loaded(p);
  };
  await edit(2);
  assert(await p.isDisabled("#save-payment"));
  assert.match(await p.innerText(".payment-ticket"),/23.000/);
  await choose("Efectivo");
  await p.click("#cancel-payment");
  assert.deepEqual((await state(p)).db,start.db);
  await p.click('[data-review="multi"]');
  await edit(1);
  assert.equal(await p.locator("#edit-payment .payment-ticket>div").count(),3);
  await choose("Efectivo");
  for(const width of [320,800,390]){
    await p.setViewportSize({width,height:800});
    assert(await p.evaluate(()=>[document.documentElement,document.querySelector("#edit-payment")].every(el=>el.scrollWidth<=el.clientWidth+1)));
  }
  if(process.env.POSTER_SHOT){
    await p.evaluate(()=>document.activeElement.blur());
    await p.locator("#edit-payment").screenshot({path:process.env.POSTER_SHOT+"-dialog.png"});
    if(!process.env.WK_PATH){
      const session=await p.context().newCDPSession(p);
      const clip=await p.locator("#edit-payment").evaluate(el=>{
        const {x,y,width,height}=el.getBoundingClientRect();return {x:x+scrollX,y:y+scrollY,width,height,scale:2};
      });
      const {data}=await session.send("Page.captureScreenshot",{format:"webp",quality:92,clip,captureBeyondViewport:true});
      fs.writeFileSync(process.env.POSTER_SHOT+"-dialog.webp",Buffer.from(data,"base64"));
      await session.detach();
    }
  }
  await confirm();
  const corrected=await state(p);
  assert.equal(corrected.revision,start.revision+1);
  assert.deepEqual(corrected.db.products,start.db.products);
  assert.deepEqual(corrected.db.sales.map(s=>s.pay),["Transferencia","Efectivo","Efectivo"]);
  assert.deepEqual(corrected.db.sales[0],start.db.sales[0]);
  for(const index of [1,2]){
    const {pay,originalPay,paymentEdits,...sale}=corrected.db.sales[index];
    assert.equal(originalPay,"Transferencia");
    assert.equal(paymentEdits[0].pay,pay);
    assert(paymentEdits[0].at>0);
    assert.deepEqual({...sale,pay:originalPay},start.db.sales[index]);
  }
  assert.equal(await p.inputValue("#history-period"),"day");
  assert.equal(await p.inputValue("#history-payment"),"Efectivo");
  assert.equal(await p.innerText("#history-totals"),totals);
  await p.click('[data-review="corrected"]');
  const [dl]=await Promise.all([p.waitForEvent("download"),p.click("#csv")]);
  const csv=fs.readFileSync(await dl.path(),"utf8").split("\n");
  assert.equal(csv.length,3);
  assert(csv.slice(1).every(r=>r.split(";")[6].includes("Efectivo")));
  await tab(p,"Inicio");
  const group=p.locator("section").filter({hasText:"Cobros de la jornada"});
  assert.match(await group.locator("tr").filter({hasText:"Efectivo"}).innerText(),/23.000/);
  assert.match(await group.locator("tr").filter({hasText:"Transferencia"}).innerText(),/8.000/);
  console.log("PASS transferencia a efectivo, carrito completo desde filtro parcial, comprobantes simultáneos, cancelación, totales, stock, caja, CSV y celular");
  await tab(other,"Historial");
  await other.waitForSelector("#sync-status:not([hidden])");
  await other.click(".fix-pay");
  await other.click('#edit-payment [data-pay="Tarjeta"]');await other.click("#save-payment");
  await other.getByText(/Tocá Actualizar y revisá/).waitFor();
  await tab(other,"Aceptar");
  await tab(other,"Actualizar");await loaded(other);
  assert.deepEqual((await state(other)).db.sales,corrected.db.sales);
  await leave();await p.reload();await loaded(p);await tab(p,"Historial");
  await edit(2);await p.click("#edit-payment summary");
  assert.match(await p.innerText("#edit-payment details"),/Transferencia.*\n.*Efectivo/s);
  await choose("QR");await confirm();
  await leave();await p.reload();await loaded(p);
  assert.deepEqual((await state(p)).db.sales[1].paymentEdits.map(e=>e.pay),["Efectivo","QR"]);
  const root=doc(env.authenticatedContext(uid).firestore(),"businesses",uid);
  const check=await getDoc(doc(root,"sales","v1-1"));
  assert.deepEqual(check.data().item,start.db.sales[1]);
  assert.equal((await getDoc(root)).data().saleCount,3);
  await tab(p,"Vender");await tab(p,"Venta rápida");await tab(p,"Transferencia");
  await p.click('[data-quick-id="uno"]');await p.locator(".quick-toast").waitFor();await loaded(p);
  await tab(p,"Historial");await edit(3);await choose("Tarjeta");await confirm();
  const last=await state(p);
  assert.equal(last.db.sales[3].pay,"Tarjeta");
  assert.equal(last.db.products[0].stock,7);
  if(process.env.WK_PATH) await p.evaluate(async()=>{
    const sdk=await import("./firebase-firestore.js");
    await sdk.disableNetwork(sdk.getFirestore());
  });
  await p.context().setOffline(true);
  await p.waitForFunction(()=>!navigator.onLine);
  await edit(3);await choose("Efectivo");await p.click("#save-payment");
  await p.getByText(/Conectate y sincronizá las ventas pendientes/).waitFor();
  assert.deepEqual((await state(p)).db.sales,last.db.sales);
  assert.deepEqual(errors,[]);
  console.log("PASS copia de otro equipo, conflicto, ventas migradas y rápidas, auditoría de varias correcciones, sin conexión");
};
