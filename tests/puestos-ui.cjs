const {doc, collection, getDocs, updateDoc, setDoc} = require("firebase/firestore");
const assert = require("node:assert/strict");

module.exports = async function({env,page,open,state,loaded,ready,tab,origin,email,pass,errors}) {
  async function capture(p,selector,file) {
    if (!process.env.GUIDE_SHOTS) return;
    const session = await p.context().newCDPSession(p);
    const box = await p.locator(selector).evaluate(el => {
      const {x,y,width,height} = el.getBoundingClientRect();
      return {x:x+scrollX,y:y+scrollY,width,height,scale:2};
    });
    const {data} = await session.send("Page.captureScreenshot",
      {format:"webp",quality:90,clip:box,captureBeyondViewport:true});
    require("node:fs").writeFileSync("/tmp/"+file+".webp",Buffer.from(data,"base64"));
    await session.detach();
  }
  const owner = await page();
  await open(owner,true);
  const {uid} = await state(owner);
  const root = doc(env.authenticatedContext(uid,{email}).firestore(),"businesses",uid);
  const base = {id:"simple",name:"Pin",stock:1,cost:35700,extra:100,price:100000,cat:"Diseños"};
  const variant = {...base,id:"var",name:"Pañuelo",mode:"variants",axis:"Tamaño",stock:6,options:[
    {id:"ch",label:"Chico",stock:1,size:1,price:100000,cost:8000,extra:100},
    {id:"gr",label:"Grande",stock:5,size:1,price:200000,cost:15000,extra:100}
  ]};
  const pack = {...base,id:"pack",name:"Calcos",mode:"packs",axis:"Cantidad",stock:12,
    options:[{id:"x5",label:"Pack de 5",price:250000,size:5}]};
  const service = {...base,id:"free",name:"Grabado",trackStock:false,stock:0};
  const hidden = {...base,id:"private",name:"Oculto",cat:"Otros",stock:0};
  if (process.env.SELLER_PHOTOS) {
    for (const p of [base,variant,hidden]) {
      p.photo = {id:"drive-id-"+p.id,name:"archivo-privado.jpg"};
      p.cloudPhotoId = p.photo.id;
      if (p!==variant) p.publicPhotoId = p.photo.id;
    }
  }
  // Detener los listeners antes de sustituir la cuenta por datos del esquema anterior.
  await owner.goto("about:blank");
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db,root.path),{revision:1,state:{name:"Tienda del Sol",event:"Paseo",sales:[],expenses:[],
      products:[base,variant,pack,service,hidden,{...base,id:"old",name:"Borrado",trashed:true}]}});
    await updateDoc(doc(db,"subscriptions",uid),{plan:"emprendedor"});
  });
  const reload = async () => { await owner.goto(origin+"/cloud.html"); await loaded(owner); };
  await reload();
  await tab(owner,"Puestos");
  const add = async (name,employee,all) => {
    const mail = employee.toLowerCase()+"-"+uid.toLowerCase()+"@example.org";
    await owner.click("#add-stall");
    await owner.fill("[name=stall]",name);
    await owner.fill("[name=employee]",employee);
    await owner.fill("[name=email]",mail);
    if (!all) {
      await owner.uncheck("[name=all]");
      await owner.locator("details").filter({hasText:"Diseños"}).locator("[data-category]").check();
    }
    if (!all) {
      await owner.evaluate(() => document.activeElement.blur());
      await capture(owner,"#stall-form","nuevo-puesto");
    }
    await owner.click("#stall-form button.primary");
    await owner.locator(".stall-card").filter({hasText:name}).waitFor();
    const result = await getDocs(collection(root,"stalls"));
    const entry = result.docs.find(d => d.data().email === mail);
    assert.equal(Object.keys(entry.data().menu).length,all?5:4);
    assert(!/stock|cost|extra|profit|photo|trackStock/i.test(JSON.stringify(entry.data().menu)));
    assert(entry.data().inviteAt.toMillis()>0);
    return {mail,url:origin+"/puesto.html#"+uid+"/"+entry.id,stamp:entry.data().inviteAt,id:entry.id};
  };
  const first = await add("Playa Norte","Ana",false);

  const second = await add("Playa Sur","Luis",true);
  console.log("PASS two stalls, private catalogs, separate emails and category selection");

  const register = async ({url,mail}) => {
    const p = await page();
    await p.goto(url);
    await p.fill("#email",mail);
    await p.fill("#password",pass);
    await p.click("#register");
    await p.locator("#verify").waitFor();
    await p.waitForFunction(() => document.querySelector("#message").textContent.includes("Te enviamos"));
    const base = "http://127.0.0.1:9099/";
    const {oobCodes} = await (await fetch(base+"emulator/v1/projects/demo-feria/oobCodes")).json();
    const {oobCode} = oobCodes.find(c => c.email === mail);
    const response = await fetch(base+"identitytoolkit.googleapis.com/v1/accounts:update?key=demo-test-key",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({oobCode})
    });
    assert(response.ok);
    await p.click("#verified");
    await p.locator("#quick-sale").waitFor();
    assert(!/stock|costo|ganancia|35700|Tienda del Sol/i.test(await p.locator("body").innerText()));
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await ready(p);
    await p.click("#device summary");
    await p.click("#enable");
    await p.waitForFunction(() => document.querySelector("#enable").textContent.includes("Quitar"));
    return p;
  };
  const a = await register(first), b = await register(second);
  if (process.env.ACCESS_TESTS) return require("./ingreso-ui.cjs")({env,a,first,uid,origin,pass,state,loaded,tab,errors});
  assert.equal(await a.locator("[data-quick-id=private]").count(),0);
  assert.equal(await b.locator("[data-quick-id=private]").count(),1);
  const waitSales = async count => {
    await owner.waitForFunction(n => getAppState().db.sales.length===n,count,{timeout:15000});
    await loaded(owner);
    return (await state(owner)).db;
  };
  if (process.env.PRINT_TESTS) return require("./imprimibles-ui.cjs").stalls({owner,root,a,b,tab,waitSales,reload,loaded,state,errors});
  if (process.env.SELLER_PHOTOS) return require("./fotos-puesto-ui.cjs")({owner,root,a,b,first,second,tab,waitSales,loaded,state,errors});
  if (process.env.NIGHT_TESTS) return require("./nocturnas-ui.cjs").stall({owner,root,a,b,tab,waitSales,errors});
  if (process.env.CASH_TESTS) return require("./caja-puesto-ui.cjs")({owner,root,a,b,first,page,pass,env,tab,waitSales,reload,errors});
  const noPictures = owner.locator(".stall-card").filter({hasText:"Playa Norte"}).locator(".stall-photos");
  assert.match(await noPictures.textContent(),/Productos → Editar/);
  assert.equal(await noPictures.locator("[data-share-images]").count(),0);
  if (process.env.ALLOCATION_TESTS) return require("./stock-puestos-ui.cjs")({owner,uid,root,a,b,first,second,tab,waitSales,reload,loaded,state,errors});
  const stockPanel = name => owner.locator(".stall-card").filter({hasText:name}).locator(".stall-stock");
  const north = stockPanel("Playa Norte"), south = stockPanel("Playa Sur");
  const entries = panel => panel.locator(".stall-stock-row");
  const row = (panel,name) => entries(panel).filter({hasText:name});
  for(const panel of [north,south]){
    await panel.locator("summary").click();
    await entries(panel).first().waitFor();
    assert.equal(await row(panel,"Borrado").count(),0);
    assert.match(await row(panel,"Pañuelo · Chico").innerText(),/Stock bajo · 1/);
    assert.match(await row(panel,"Pañuelo · Grande").innerText(),/Disponible · 5/);
    assert.match(await row(panel,"Calcos").innerText(),/Disponible · 12/);
    assert.equal(await row(panel,"Grabado").locator(".stock-badge").innerText(),"Sin control");
  }
  assert.equal(await entries(north).count(),5);
  assert.equal(await row(north,"Oculto").count(),0);
  assert.match(await row(south,"Oculto").innerText(),/Agotado · 0/);
  assert.match(await north.locator("summary").innerText(),/2 para reponer/);
  assert.match(await south.locator("summary").innerText(),/3 para reponer/);
  for (const width of [320,390,900]) {
    await owner.setViewportSize({width,height:844});
    assert(await owner.evaluate(()=>[document.documentElement,...document.querySelectorAll(".stall-stock,.stall-stock-rows,.stall-stock-row")].every(e=>e.scrollWidth<=e.clientWidth+1)));
  }
  await owner.setViewportSize({width:390,height:844});
  await capture(owner,".stall-card:has-text('Playa Norte')","enlace-puesto");
  await north.locator("select").selectOption("off");
  assert.equal(await entries(north).count(),1);
  assert(await north.locator("[data-stock-tip]").isVisible());
  await north.locator("select").selectOption("low");
  assert.equal(await entries(north).count(),2);
  await north.locator("input").fill("Panuelo");
  assert.equal(await entries(north).count(),1);
  assert.match(await entries(north).innerText(),/Chico/);
  await north.locator("input").fill("calcos");
  assert.equal(await entries(north).count(),0);
  await a.click("[data-payment=Transferencia]");
  await a.click("#quick-plus");
  await a.evaluate(() => { document.activeElement.blur(); window.scrollTo(0,0); });
  await capture(a,"#quick-sale","vendedor");
  await a.click("[data-quick-id=pack]");
  await a.locator(".quick-options button").first().click();
  let db = await waitSales(1);
  const stock = id => db.products.find(p => p.id===id).stock;
  assert.equal(stock("pack"),2);
  assert.equal(await north.locator("input").inputValue(),"calcos");
  assert.equal(await north.locator("select").inputValue(),"low");
  for(const panel of [north,south]) assert.match(await row(panel,"Calcos").innerText(),/Stock bajo · 2/);
  assert.match(await north.locator("summary").innerText(),/3 para reponer/);
  await north.locator("input").fill("");
  await north.locator("select").selectOption("all");
  assert.equal(db.sales[0].pay,"Transferencia");
  assert.equal(db.sales[0].cost,179000);
  assert.equal(db.sales[0].employee,"Ana");
  assert.equal(db.sales[0].event,"Playa Norte");
  await b.click("[data-quick-id=var]");
  await b.locator(".quick-options button").filter({hasText:"Grande"}).click();
  db = await waitSales(2);
  assert.equal(stock("var"),5);
  for(const panel of [north,south]) assert.match(await row(panel,"Pañuelo · Grande").innerText(),/Disponible · 4/);
  assert.equal(await a.locator(".stall-stock").count(),0);
  console.log("PASS owner-only general stock, assignments, live counts, replenishment filters and shared units");
  assert.equal(db.products.find(p=>p.id==="var").options[1].stock,4);
  assert.equal(db.sales[1].cost,15100);
  await a.click("[data-quick-id=free]");
  db = await waitSales(3);
  assert.equal(stock("free"),0);
  assert.equal(db.sales[2].trackStock,false);
  console.log("PASS employee verification, online sales, private costs, packs, variants and untracked products");
  await owner.goto("about:blank");
  const savedTime = new Map();
  for (const p of [a,b]) {
    await p.context().setOffline(true);
    await p.reload();
    await p.click("[data-quick-id=simple]");
    await p.locator("#pending-count").waitFor();
    assert.match(await p.locator("#pending-count").innerText(),/1 venta/);
    const stamp = (await p.textContent("#pending-list")).match(/[0-9]{2}:[0-9]{2}:[0-9]{2}/);
    assert(stamp);
    savedTime.set(p===a ? "Ana" : "Luis",stamp[0]);
    await p.reload();
    await p.locator("#pending-count").waitFor();
  }
  await Promise.all([a,b].map(async p => {
    await p.context().setOffline(false);
    await p.waitForFunction(() => document.querySelector("#message").textContent.includes("enviadas"),null,{timeout:18000});
  }));
  const orders = () => getDocs(collection(root,"staffOrders"));
  assert.equal((await orders()).docs.filter(d=>d.data().pending).length,2);
  await reload();
  db = await waitSales(5);
  assert.equal(stock("simple"),-1);
  assert.match(await owner.locator(".shortages").innerText(),/Falta 1 unidad/);
  assert.equal((await orders()).docs.filter(d=>d.data().pending).length,0);
  await reload();
  db = await waitSales(5);
  assert.equal(stock("simple"),-1);
  await tab(owner,"Puestos");
  for(const panel of [north,south]) {
    await panel.locator("summary").click();
    assert.match(await row(panel,"Pin").innerText(),/Falta 1 unidad/);
  }
  await tab(owner,"Historial");
  assert.match(await owner.locator("#view").innerText(),/Playa Sur/);
  assert.match(await owner.locator("#view").innerText(),/Ana/);
  console.log("PASS both phones offline, reload, two pending sales, owner returns, no replay, one missing");
  const receipts = (await orders()).docs;
  for (const sale of db.sales) {
    const original = receipts.find(d=>d.id===sale.id).data();
    assert.match(sale.time,/^[0-9]{2}:[0-9]{2}:[0-9]{2}$/);
    assert.equal(sale.time,original.time);
    assert.equal(sale.receivedAt,original.received.toMillis());
    if (sale.pid==="simple") assert.equal(sale.time,savedTime.get(sale.employee));
  }
  assert.equal(await owner.locator("#history-lines .sale-hour").count(),5);
  assert.equal(await owner.locator("#history-lines .sale-received").count(),5);
  const review = mode => owner.click("[data-review="+mode+"]");
  await review("packs");
  assert.equal(await owner.locator("#history-lines tbody tr").count(),1);
  assert.match(await owner.innerText("#history-lines"),/2 packs de 5/);
  assert.match(await owner.innerText("#history-lines"),/10 unidades/);
  const [exported]=await Promise.all([owner.waitForEvent("download"),owner.click("#csv")]);
  const lines = require("node:fs").readFileSync(await exported.path(),"utf8").split("\n");
  assert.equal(lines.length,2);
  assert(lines[0].includes("Hora de carga;Recepción del puesto"));
  assert(lines[1].includes(db.sales[0].time));
  assert(lines[1].includes(db.sales[0].ticket));
  await review("multi");
  assert.equal(await owner.locator("#history-lines tbody tr").count(),1);
  await review("minute");
  const sameMinute = db.sales.filter(s=>db.sales.some(other=>other.ticket!==s.ticket && other.seller===s.seller &&
    other.stallId===s.stallId && other.date===s.date && other.time.slice(0,5)===s.time.slice(0,5)));
  assert.equal(await owner.locator("#history-lines tbody tr").count(),sameMinute.length);
  await review("all");
  for (const width of [320,390,1024]) {
    await owner.setViewportSize({width,height:850});
    assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if (process.env.TIME_SHOTS) {
      await owner.locator("#history-sales").evaluate(el=>el.scrollIntoView());
      await owner.screenshot({path:"/tmp/horas-"+width+".png"});
    }
  }
  await owner.setViewportSize({width:390,height:844});
  console.log("PASS original and received times preserved, multi-unit packs, minute groups, CSV and mobile");
  await a.context().setOffline(true);
  await a.waitForFunction(() => document.querySelector("#message").textContent.includes("Sin conexión"));
  await a.click("[data-quick-id=free]");
  await a.locator("#pending-count").waitFor();
  await tab(owner,"Productos");
  await owner.click("[data-edit=free]");
  await owner.fill("#price","3500");
  await owner.click("#form button.primary");
  await loaded(owner);
  await a.context().setOffline(false);
  await a.locator("#pending-list button").waitFor({timeout:16000});
  assert.equal((await orders()).size,5);
  await a.click("#show-cash");
  await a.waitForFunction(() => document.getElementById("cash-pending").textContent.includes("rechazados"));
  assert.match(await a.innerText("#cash-pending"),/incluye 1 venta sin enviar/);
  assert.equal(+(await a.innerText("#cash-total")).replace(/\D/g,""),800000);
  await a.getByRole("button",{name:"Cerrar resumen"}).click();
  await a.click("#pending-list button");
  await tab(a,"Cancelar");
  assert(await a.locator("#pending-count").isVisible());
  await a.waitForFunction(() => document.querySelector("[data-quick-id=free]")?.textContent.includes("3.500"));
  console.log("PASS stale offline prices stay pending for manual review without a second charge");
  await owner.click("#new-product");
  await owner.fill("#name","Borrador pendiente");
  await b.click("[data-quick-id=free]");
  await owner.waitForFunction(() => document.querySelector("#sync-status")?.textContent.includes("Hay cambios"));
  assert.equal(await owner.inputValue("#name"),"Borrador pendiente");
  await tab(owner,"Puestos");
  const card = owner.locator(".stall-card").filter({hasText:"Playa Norte"});
  await card.locator("[data-toggle]").click();
  await tab(owner,"Aceptar");
  await a.waitForFunction(() => document.querySelector("#message").textContent.includes("sin acceso"));
  assert.equal(await a.locator("[data-quick-id]").count(),0);
  await a.reload();
  await a.waitForFunction(() => document.querySelector("#message").textContent.includes("sin acceso"));
  assert(await b.locator("#quick-sale").isVisible());
  assert(await a.locator("#pending-count").isVisible());
  const latest = await waitSales(6);
  assert.equal(latest.sales.at(-1).price,350000);
  assert.equal(errors.length,0);
  console.log("PASS updating prices, pausing one stall and revoking its cached catalog");
  const currentStall = async () => (await getDocs(collection(root,"stalls"))).docs.find(d=>d.id===first.id).data();
  assert(first.stamp.isEqual((await currentStall()).inviteAt));
  await card.locator("[data-edit-stall]").click();
  await owner.fill("[name=email]","nueva@example.org");
  await owner.click("#stall-form button.primary");
  await tab(owner,"Aceptar");
  await card.getByText("nueva@example.org",{exact:false}).first().waitFor();
  assert.equal((await currentStall()).inviteAt,null);
  await card.locator("[data-toggle]").click();
  await card.locator("[data-copy]").waitFor();
  const assigned = (await currentStall()).inviteAt;
  assert(assigned.toMillis()>first.stamp.toMillis());
  await card.locator("[data-edit-stall]").click();
  await owner.click("#stall-form button.primary");
  await card.locator("[data-copy]").waitFor();
  assert(assigned.isEqual((await currentStall()).inviteAt));
  assert.equal(errors.length,0);
  console.log("PASS paused replacement waits for activation, edits and price changes do not invite twice");
};
