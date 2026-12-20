const assert = require("node:assert/strict");
const {doc, collection, getDocs, setDoc} = require("firebase/firestore");
const {randomUUID} = require("node:crypto");

module.exports = async ({owner,root,a,b,first,page,pass,env,tab,waitSales,reload,errors}) => {
  const open = p => p.click("#show-cash");
  const close = p => p.getByRole("button",{name:"Cerrar resumen"}).click();
  const total = async (p, cents, count, partial=false) => {
    await p.waitForFunction(({cents,count,partial}) => {
      const text = id => document.getElementById(id).textContent;
      return document.getElementById("cash-report").open && !document.getElementById("cash-results").hidden &&
        text("cash-label") === (partial ? "Total parcial" : "Total vendido") &&
        +text("cash-total").replace(/\D/g,"") === cents && parseInt(text("cash-count")) === count;
    }, {cents,count,partial}, {timeout:15000});
    assert(!/stock|costo|ganancia|35700|Tienda del Sol/i.test(await p.locator("#cash-report").innerText()));
  };
  const byPay = async (p, pay, amount) => {
    const text = await p.innerText('#cash-lines [data-pay="'+pay+'"] strong');
    assert.equal(+text.replace(/\D/g,""),amount);
  };
  const sell = async (p,pay,id,qty=1,choice="") => {
    await p.click('[data-payment="'+pay+'"]');
    if (qty>1) await p.fill("#quick-qty",String(qty));
    await p.click('[data-quick-id="'+id+'"]');
    if (choice) await p.locator(".quick-options button").filter({hasText:choice}).click();
  };
  const phone = async () => {
    const p = await page();
    await p.goto(first.url);
    await p.fill("#email",first.mail);
    await p.fill("#password",pass);
    await p.click("#login button.primary");
    await p.locator("#quick-sale").waitFor();
    return p;
  };
  await open(a);
  await total(a,0,0);
  assert.match(await a.innerText("#cash-status"),/No registraste ventas/);
  await close(a);
  // Cuatro pagos, dos packs y dos unidades de un servicio sin stock.
  await sell(a,"Efectivo","free",2);
  await waitSales(1);
  await sell(a,"Transferencia","pack",2,"Pack de 5");
  await waitSales(2);
  await sell(a,"QR","var",1,"Grande");
  await waitSales(3);
  await sell(a,"Tarjeta","free");
  await waitSales(4);
  await sell(b,"Efectivo","free");
  await waitSales(5);
  await open(a);
  await total(a,1000000,4);
  for (const [pay,amount] of Object.entries({Efectivo:200000,Transferencia:500000,QR:200000,Tarjeta:100000}))
    await byPay(a,pay,amount);
  await open(b);
  await total(b,100000,1);
  await close(b);
  for (const width of [320,390,900]) {
    await a.setViewportSize({width,height:740});
    assert(await a.evaluate(() => [document.documentElement,document.querySelector("#cash-report")].every(el=>el.scrollWidth<=el.clientWidth+1)));
    if (process.env.CASH_SHOTS && width===390) await a.screenshot({path:"/tmp/cash-demo.png"});
  }
  await a.setViewportSize({width:390,height:844});
  const today = await a.inputValue("#cash-date");
  const previous = "2024-10-23";
  const orders = collection(root,"staffOrders");
  const seed = (await getDocs(orders)).docs.find(d=>d.data().pay==="Transferencia").data();
  await env.withSecurityRulesDisabled(async context=>{
    const db = context.firestore();
    const add = changes => setDoc(doc(db,orders.path,randomUUID()),{...seed,pending:false,...changes});
    await add({date:previous,qty:1});
    await add({seller:"anterior"});
    await add({stall:randomUUID()});
  });
  await a.fill("#cash-date",previous);
  await total(a,250000,1);
  await a.click("#cash-today");
  assert.equal(await a.inputValue("#cash-date"),today);
  await total(a,1000000,4);
  const c = await phone();
  await open(c);
  await total(c,1000000,4);
  await close(c);
  await owner.goto("about:blank");
  await sell(c,"Efectivo","free");
  await total(a,1100000,5);
  await byPay(a,"Efectivo",300000);
  await c.locator("#outbox").waitFor({state:"hidden"});
  await c.click("#exit");
  await c.locator("#access").waitFor();
  assert(await c.locator("#show-cash").isHidden());
  await close(a);
  console.log("PASS payments, amounts, dates, other seller and stall excluded, second phone and live updates with owner away");
  await a.context().setOffline(true);
  await a.waitForFunction(()=>document.getElementById("message").textContent.includes("Sin conexión"));
  await sell(a,"QR","free");
  await a.locator("#pending-count").waitFor();
  // Simular una confirmación perdida: ya existe este comprobante y el mismo
  // ID sigue en la cola local. No debe sumarse ni procesarse dos veces.
  const echo = (await getDocs(orders)).docs.find(d=>d.data().pay==="Transferencia" && d.data().seller===seed.seller &&
    d.data().date===today && d.data().stall===seed.stall);
  const {received,pending,...data} = echo.data();
  await a.evaluate(async ({key,row})=>{
    const {staffStorage} = await import("./sin-conexion.js");
    await staffStorage(key,s=>({...s,pending:[...s.pending,row]}));
  },{key:[seed.seller,root.id,seed.stall],row:{id:echo.id,data}});
  await a.reload();
  await open(a);
  await total(a,1200000,6,true);
  await byPay(a,"QR",300000);
  assert.match(await a.innerText("#cash-pending"),/incluye 1 venta sin enviar/);
  if (process.env.CASH_SHOTS) await a.screenshot({path:"/tmp/cash-offline.png"});
  await a.context().setOffline(false);
  await total(a,1200000,6);
  await a.waitForFunction(()=>!document.getElementById("cash-pending").textContent);
  await reload();
  await waitSales(7);
  await total(a,1200000,6);
  assert.equal((await getDocs(orders)).size,10);
  const before=await owner.evaluate(()=>getAppState().db);
  await tab(owner,"Historial");
  await owner.selectOption("#history-payment","Transferencia");
  await owner.click("#history-lines .fix-pay");
  assert.match(await owner.innerText("#edit-payment"),/cierre del puesto/);
  await owner.click('#edit-payment [data-pay="Efectivo"]');
  await owner.click("#save-payment");
  await owner.getByText(/Cobro corregido a Efectivo/).waitFor();
  await tab(owner,"Aceptar");
  await a.waitForFunction(()=>+document.querySelector('#cash-lines [data-pay="Transferencia"] strong').textContent.replace(/\D/g,"")===0);
  await total(a,1200000,6);
  await byPay(a,"Efectivo",800000);
  const after=await owner.evaluate(()=>getAppState().db);
  assert.equal(after.sales.length,7);
  assert.deepEqual(after.products,before.products);
  const changed=(await getDocs(orders)).docs.find(r=>r.id===echo.id).data();
  assert.equal(changed.pay,"Transferencia");
  assert.equal(changed.correctedPay,"Efectivo");
  console.log("PASS corrección del titular en cierre abierto del vendedor, sin repetir la venta ni tocar el stock");
  await tab(owner,"Puestos");
  const north = owner.locator(".stall-card").filter({hasText:"Playa Norte"});
  await north.locator("[data-toggle]").click();
  await tab(owner,"Aceptar");
  await a.waitForFunction(()=>document.getElementById("message").textContent.includes("sin acceso"));
  assert(await a.locator("#show-cash").isHidden());
  assert(await a.locator("#cash-report").isHidden());
  assert.equal(await a.textContent("#cash-total"),"");
  assert.equal(errors.length,0);
  console.log("PASS offline partial totals, no replay on reconnect or processing, revocation closes cash report");
};
