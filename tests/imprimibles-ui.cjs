const {doc, setDoc, getDocs, collection} = require("firebase/firestore");
const assert = require("node:assert/strict");
const total = async p=>Number(await p.locator(".print-summary strong").innerText());
const item = (p,name)=>p.locator(".print-row").filter({hasText:name});
const save = async (p,loaded)=>{
  await p.click("#print-save");
  await p.getByText(/Selección guardada/).waitFor();
  await loaded(p);
};
async function adjust(p, name, amount, check=false, expense=false) {
  const rev=await p.evaluate(()=>getAppState().revision);
  await item(p,name).locator(amount>0?"[data-add]":"[data-done]").click();
  if (check) {
    for (const n of ["0","-1","1.5","100"]) {
      await p.fill("#print-qty",n);
      await p.click("#print-dialog button.primary");
      assert(await p.locator("#print-dialog").isVisible());
    }
  }
  await p.fill("#print-qty",String(Math.abs(amount)));
  if (expense) {
    assert(!await p.isChecked("#print-expense"));
    await p.check("#print-expense");
    if (process.env.PRINT_SHOT) await p.locator("#print-dialog").screenshot({path:process.env.PRINT_SHOT+"-expense.png"});
  } else if (amount<0) assert.equal(await p.locator("#print-expense").count(),0);
  await p.click("#print-dialog button.primary");
  await p.waitForFunction(old=>getAppState().revision>old&&!getAppState().busy,rev);
}

exports.shop=async({env,page,open,state,loaded,tab,origin,errors,sell,trust})=>{
  const p=await page();
  await open(p,true);
  const {uid}=await state(p);
  const sample={stock:0,trackStock:false,price:850000,cost:0,extra:0,cat:"Piedras"};
  const products=[{...sample,id:"a",name:"Amatista"},{...sample,id:"b",name:"Cuarzo rosa"},
    {...sample,id:"c",name:"Ojo de tigre"},{...sample,id:"d",name:"Tarot",cat:"Cartas"}];
  const sale={pid:"a",qty:12,name:"Amatista",date:"2026-12-01",pay:"Efectivo",event:"Otra feria",price:850000,cost:0};
  await env.withSecurityRulesDisabled(async ctx=>{
    await setDoc(doc(ctx.firestore(),"businesses",uid),{revision:1,state:{
      name:"Feria de prueba",event:"Plaza",sales:[sale],expenses:[],products}});
  });
  async function reload(){
    await p.evaluate(async()=>{
      const sdk=await import("./firebase-firestore.js");
      await sdk.terminate(sdk.getFirestore());
    });
    await p.reload();await loaded(p);
  }
  await reload();
  await tab(p,"Imprimibles");
  assert.equal(await total(p),0);
  await p.click("#print-config");
  await p.click('[data-cat="Piedras"]');
  await p.click("#print-select");
  assert.equal(await p.locator(".print-check input:checked").count(),3);
  await p.click(".print-bulk summary");
  await p.fill("#print-common","-12");
  await p.click("#print-apply");await tab(p,"Aceptar");
  await p.fill("#print-common","120,50");
  await p.click("#print-apply");
  assert.deepEqual(await p.locator(".print-rate input:visible").evaluateAll(xs=>xs.map(x=>x.value)),["120,50","120,50","120,50"]);
  await p.fill('[aria-label="Costo por imprimible de Ojo de tigre"]',"150.00");
  for (const width of [320,390]){
    await p.setViewportSize({width,height:844});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  if (process.env.PRINT_SHOT) await p.locator("#print-list").screenshot({path:process.env.PRINT_SHOT+"-setup.png"});
  await save(p,loaded);
  assert.equal(await total(p),0);
  assert.equal(await p.locator(".print-row").count(),3);
  assert.equal((await state(p)).db.products.find(x=>x.id==="d").printing,undefined);
  await sell(p,"a");
  assert.deepEqual((await state(p)).db.sales.map(s=>s.cost),[0,12050]);
  await tab(p,"Inicio");
  assert.match(await p.innerText("#print-reminder"),/1 imprimible pendiente/);
  await p.click("#print-reminder");
  assert.equal(await total(p),1);
  await p.click("#print-all");
  await adjust(p,"Amatista",7);
  await adjust(p,"Cuarzo rosa",5,false,true);
  await adjust(p,"Ojo de tigre",12);
  const expenses=(await state(p)).db.expenses;
  assert.equal(expenses.length,1);
  assert.equal(expenses[0].amount,60250);
  assert.equal(expenses[0].event,"Plaza");
  assert.equal(expenses[0].category,"Imprimibles");
  assert.match(await p.innerText("#print-visible"),/3\.?366,50/);
  assert.equal(await total(p),25);
  await p.click("#print-pending");
  for(const width of [320,768,390]){
    await p.setViewportSize({width,height:844});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  if(process.env.PRINT_SHOT) {
    await p.locator("#print-list").screenshot({path:process.env.PRINT_SHOT+".png"});
    await p.locator("#nav").screenshot({path:process.env.PRINT_SHOT+"-nav.png"});
  }
  if(process.env.GUIDE_SHOTS) {
    const session=await p.context().newCDPSession(p);
    const clip=await p.locator("#print-list").evaluate(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return {x:x+scrollX,y:y+scrollY,width,height,scale:2};
    });
    const {data}=await session.send("Page.captureScreenshot",{format:"webp",quality:92,clip,captureBeyondViewport:true});
    require("node:fs").writeFileSync(process.env.PRINT_SHOT+".webp",Buffer.from(data,"base64"));
    await session.detach();
  }
  await adjust(p,"Amatista",-3,true);
  assert.equal(await total(p),22);
  await p.fill("#quick-search","o");
  assert.equal(await p.locator(".print-row:visible").count(),2);
  if(!process.env.WK_PATH){
    const [file]=await Promise.all([p.waitForEvent("download"),p.click("#print-csv")]);
    const csv=require("node:fs").readFileSync(await file.path(),"utf8");
    assert(csv.includes('"Cuarzo rosa";"Piedras";"5"') && csv.includes('"Ojo de tigre";"Piedras";"12"'));
    assert(csv.includes('"5";"120,50";"602,50"') && csv.includes('"12";"150";"1800"'));
    assert(!csv.includes("Amatista"));
  }
  await p.click("#print-complete");await tab(p,"Cancelar");
  assert.equal(await total(p),22);
  await p.click("#print-complete");await tab(p,"Aceptar");
  await p.locator("#print-status:not(:empty)").waitFor();
  assert.equal(await total(p),5);
  assert.equal((await state(p)).db.sales.length,2);
  assert.deepEqual((await state(p)).db.expenses,expenses);
  await tab(p,"Gastos");await p.selectOption("#expense-type","Imprimibles");
  assert.match(await p.innerText("#expense-note"),/reposición manual/);
  await tab(p,"Historial");
  assert.match(await p.innerText("#history-prints"),/723,00.*\s+.*120,50.*602,50/);
  assert.match(await p.innerText("#history-sales"),/Imprimibles incluidos.*120,50/);
  if(!process.env.WK_PATH){
    const [file]=await Promise.all([p.waitForEvent("download"),p.click("#csv")]);
    const csv=require("node:fs").readFileSync(await file.path(),"utf8");
    assert(csv.includes("Imprimibles incluidos en costo") && csv.includes('"120.5";'));
  }
  console.log("PASS cost by category and per product, replacement expense opt-in, no double billing, expense and history");
  assert((await state(p)).db.products.every(x=>x.stock===0));
  console.log("PASS opt-in by category, old sales excluded, no stock, reminder, manual additions, partial and filtered replenishment");
  await tab(p,"Productos");await p.click("[data-edit=a]");
  assert(await p.isChecked("#track-print"));
  assert.equal(await p.inputValue("#print-cost"),"120,50");
  assert.match(await p.innerText("#calc"),/120,50/);
  await p.uncheck("#track-print");
  assert(!await p.isVisible("#print-cost"));
  await p.click("#form > button.primary");await loaded(p);
  await sell(p,"a");await tab(p,"Imprimibles");
  assert.equal(await total(p),5);
  assert.match(await item(p,"Amatista").innerText(),/En pausa/);
  await tab(p,"Productos");await p.click("[data-edit=a]");
  await p.check("#track-print");await p.fill("#name","Amatista pulida");
  await p.fill("#print-cost","80.125");
  await p.click("#form > button.primary");await tab(p,"Aceptar");
  await p.fill("#print-cost","80,25");
  await p.fill("#cost","100");await p.fill("#extra","20");
  assert.match(await p.innerText("#calc"),/200,25/);
  await p.click("#form > button.primary");await loaded(p);
  await sell(p,"a");
  await reload();await tab(p,"Imprimibles");
  assert.equal(await total(p),6);
  assert.deepEqual((await state(p)).db.sales.map(s=>s.cost),[0,12050,0,20025]);
  assert.deepEqual((await state(p)).db.expenses,expenses);
  const other=await page();await open(other);await tab(other,"Imprimibles");
  assert.equal(await total(other),6);
  await adjust(other,"Amatista pulida",-2);
  await p.click("#refresh");await loaded(p);await tab(p,"Imprimibles");
  assert.equal(await total(p),4);
  console.log("PASS paused and resumed, rename, reload and another device");
  if(!process.env.WK_PATH){
    await trust(p);
    await p.context().setOffline(true);
    await p.waitForFunction(()=>!navigator.onLine);
    await sell(p,"a");await tab(p,"Imprimibles");
    assert.equal(await total(p),5);
    await item(p,"Amatista").locator("[data-add]").click();
    await tab(p,"Aceptar");
    await p.context().setOffline(false);
    await p.waitForFunction(()=>!getAppState().pending&&!getAppState().offline);
    await loaded(p);await tab(p,"Imprimibles");
    assert.equal(await total(p),5);
    await reload();await tab(p,"Imprimibles");
    assert.equal(await total(p),5);
    assert.equal((await state(p)).db.sales.at(-1).printUnitCost,8025);
    assert.equal((await state(p)).db.sales.at(-1).cost,20025);
    console.log("PASS offline sale, sync, no duplicate after reload");
    await tab(p,"Productos");await p.click("#new-product");
    await p.fill("#name","Sodalita");await p.fill("#price","8000");
    await p.uncheck("#track-stock");await p.check("#track-print");
    await p.fill("#print-cost","92");
    await p.click("#form > button.primary");await loaded(p);
    const product=(await state(p)).db.products.find(x=>x.name==="Sodalita");
    assert(product.printing.enabled);
    await tab(p,"Vender");await tab(p,"Venta rápida");
    await p.fill("#quick-qty","3");await p.click('[data-quick-id="'+product.id+'"]');
    await p.locator(".quick-toast").waitFor();await loaded(p);
    await tab(p,"Imprimibles");assert.equal(await total(p),8);
    const last=(await state(p)).db.sales.at(-1);
    assert.equal(last.cost*last.qty,27600);
    await p.click("#theme-toggle");
    if(process.env.PRINT_SHOT)await p.locator("#print-list").screenshot({path:process.env.PRINT_SHOT+"-dark.png"});
    console.log("PASS filtered CSV, new product without stock and quick sale");
  }
  assert.equal(errors.length,0);
};

exports.stalls=async({owner,root,a,b,tab,waitSales,reload,loaded,state,errors})=>{
  await tab(owner,"Imprimibles");
  await owner.click("#print-config");await owner.click("#print-select");
  await owner.click(".print-bulk summary");await owner.fill("#print-common","125,50");await owner.click("#print-apply");
  await save(owner,loaded);
  const stalls=await getDocs(collection(root,"stalls"));
  for (const s of stalls.docs) assert(!JSON.stringify(s.data().menu).includes("printing"));
  await a.click("#quick-plus");
  await a.click("[data-quick-id=pack]");
  await a.locator(".quick-options button").first().click();
  await waitSales(1);
  assert.equal(await total(owner),10);
  await b.click("[data-quick-id=var]");
  await b.locator(".quick-options button").filter({hasText:"Grande"}).click();
  await waitSales(2);assert.equal(await total(owner),11);
  await a.click("[data-quick-id=free]");
  await waitSales(3);assert.equal(await total(owner),12);
  await reload();await tab(owner,"Imprimibles");assert.equal(await total(owner),12);
  const {sales}= (await state(owner)).db;
  assert.deepEqual(sales.map(s=>s.cost*s.qty),[(35700+100+12550)*10,15000+100+12550,35700+100+12550]);
  assert(sales.every(s=>s.printUnitCost===12550));
  await adjust(owner,"Calcos",-7);
  assert.equal(await total(owner),5);
  assert.equal((await state(owner)).db.products.find(p=>p.id==="pack").stock,2);
  assert.equal(errors.length,0);
  console.log("PASS live sales from two stalls, two packs of five, variants, service without stock, private totals");
};
