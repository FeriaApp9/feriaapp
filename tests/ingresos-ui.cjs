// Datos sintéticos y emuladores. Nunca se consulta un comercio real.
const assert=require("node:assert/strict"),fs=require("node:fs");
const {doc,collection,setDoc,updateDoc,getDoc,getDocs,deleteDoc,serverTimestamp,runTransaction}=require("firebase/firestore");
const {assertFails}=require("@firebase/rules-unit-testing");
module.exports=async ({env,page,open,state,origin,errors,btn})=>{
  const p=await page();
  await open(p,true);
  const actor=(await state(p)).uid;
  const now=Date.now(),day=86400000;
  const date=new Date(now-3*3600000);
  const start=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1,3);
  const end=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1,3);
  const owner="ComercioPrueba", other="ComercioDos", gift="Bonificado", original="Anterior";
  const user=(name,plan,m={})=>({name,createdAt:new Date(now-90*day),plan,...m});
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await setDoc(doc(db,"admins",actor),{enabled:true});
    const exp={lastPaymentAt:new Date(now-26*day),paidUntil:new Date(end-1)};
    for(const [id,data] of Object.entries({
      [owner]:user("Ámbar y Miel","gratis"),[other]:user("Taller del Río","emprendedor",exp),
      [original]:user("Tierra Norte","profesional",{...exp,paidUntil:new Date(end+day)}),
      [gift]:user("Las Flores","basico",{paidUntil:new Date(end-1)}),
      blocked:user("Bloqueado","profesional",{...exp,blocked:true}),arch:user("Archivado","basico",exp),
      earlier:user("Viejo","basico",{...exp,paidUntil:new Date(now-1)}),
      del:user("Pendiente de baja","emprendedor",exp)
    })) await setDoc(doc(db,"subscriptions",id),data);
    await setDoc(doc(db,"adminArchives","arch"),{by:actor,at:new Date(now)});
    await setDoc(doc(db,"deletionRequests","del"),{status:"pending",requestedAt:new Date(now)});
    for(const [at,amount] of [[start-1,10100],[start,8000000],[start-37*day,5000000],[start-95*day,7000000]]) {
      await setDoc(doc(collection(db,"adminPayments")),{uid:original,plan:"profesional",first:false,days:30,amountCents:amount,paidAt:new Date(at),until:new Date(at+30*day)});
    }
  });
  const db=env.authenticatedContext(actor).firestore(), ledger=collection(db,"adminPayments");
  const all=async()=>(await getDocs(ledger)).docs.map(d=>d.data());
  const sub=doc(db,"subscriptions",owner);
  const before=(await getDoc(sub)).data();
  const receipt=doc(ledger),until=new Date(now+60*day);
  const changes={lastPaymentAt:serverTimestamp(),lastReceiptId:receipt.id,plan:"basico",paidUntil:until,blocked:false};
  const record={uid:owner,amountCents:3000000,plan:"basico",first:true,days:60,until,paidAt:serverTimestamp()};
  for (const who of [env.unauthenticatedContext(),env.authenticatedContext(owner),env.authenticatedContext(other)]) {
    const locked=who.firestore();
    await assertFails(getDocs(collection(locked,"adminPayments")));
    await assertFails(getDoc(doc(locked,"adminPayments",receipt.id)));
    await assertFails(setDoc(doc(locked,"adminPayments",receipt.id),record));
  }
  await assertFails(setDoc(receipt,record));
  await assertFails(updateDoc(sub,changes));
  for (const bad of [{amountCents:-1},{amountCents:0},{amountCents:0.3},{amountCents:1e15},{uid:other},{plan:"gratis"},{days:30},{until:new Date(now+day)},{paidAt:new Date(now-day)},{name:"invalido"}]) {
    await assertFails(runTransaction(db,async tx=>{tx.update(sub,changes);tx.set(receipt,{...record,...bad})}));
  }
  assert.deepEqual((await getDoc(sub)).data(),before);
  assert.equal((await all()).length,4);
  console.log("PASS ledger privacy, standalone or invalid writes rejected, atomic rollback");
  async function closeChannels() {
    if (process.env.WK_PATH) await p.evaluate(async()=>{
      const sdk=await import("./firebase-firestore.js");
      await sdk.terminate(sdk.getFirestore());
    });
  }
  await closeChannels();
  await p.goto(origin+"/admin.html");
  await p.locator("#panel").waitFor();
  await p.click("#income > summary");
  const total=async value=>p.waitForFunction(expected=>document.querySelector("#income-total")?.textContent===expected,value);
  await total("$80.000");
  assert.equal(await p.innerText("#income-forecast"),"$50.000");
  await p.click("#income-back");
  await total("$101");
  assert.equal(await p.locator("#income-forecast").count(),0);
  await p.click("#income-forward");
  await total("$80.000");
  assert(await p.locator("#income-forward").isDisabled());
  await p.fill("#search",owner);
  await p.click('[data-action="renew"]');
  await p.selectOption('[name="paymentPlan"]',"basico");
  assert.equal(await p.inputValue("#payment-amount"),"30000");
  for (const value of ["0","-5","3,000","1e5","tres","","15.60,50"]) {
    await p.fill("#payment-amount",value);assert(await btn(p,"Aceptar").isDisabled());
  }
  await p.fill("#payment-amount","29.500,50");
  assert.match(await p.innerText("#payment-confirmation"),/29\.500,50/);
  if(process.env.INCOME_SHOTS) await p.screenshot({path:"/tmp/receipt.png"});
  await btn(p,"Aceptar").click();
  await total("$109.500,50");
  const first=(await getDoc(sub)).data();
  const saved=doc(ledger,first.lastReceiptId),event=(await getDoc(saved)).data();
  assert.equal(event.amountCents,2950050);
  assert(event.first && event.paidAt.isEqual(first.lastPaymentAt) && event.until.isEqual(first.paidUntil));
  assert.equal(event.days,60);
  await assertFails(updateDoc(saved,{amountCents:1200}));
  await assertFails(deleteDoc(saved));
  await p.click('[data-action="renew"]');
  assert.equal(await p.inputValue("#payment-amount"),"30000");
  await btn(p,"Aceptar").click();
  await total("$139.500,50");
  assert.equal((await all()).length,6);
  assert.equal((await all()).filter(e=>e.uid===owner && !e.first).length,1);
  assert.equal(await p.locator("#income-list li").count(),3);
  const beforeGift=(await getDoc(sub)).data().paidUntil.toMillis();
  await p.click('[data-action="gift"]');
  await btn(p,"Aceptar").click();await btn(p,"Aceptar").click();
  for(let i=0;i<60 && (await getDoc(sub)).data().paidUntil.toMillis()===beforeGift;i++) await new Promise(r=>setTimeout(r,50));
  assert.equal((await getDoc(sub)).data().paidUntil.toMillis(),beforeGift+15*day);
  await p.waitForFunction(()=>document.querySelector("#notice").textContent==="Datos actualizados.");
  await total("$139.500,50");
  assert.equal((await all()).length,6);
  await p.fill("#search",other);await p.click('[data-action="archive"]');await btn(p,"Aceptar").click();
  await p.waitForFunction(()=>document.querySelector("#income-forecast").textContent==="$0");
  await p.selectOption("#filter","archived");await p.click('[data-action="restore"]');await btn(p,"Aceptar").click();
  await p.waitForFunction(()=>document.querySelector("#income-forecast").textContent==="$50.000");
  await p.selectOption("#filter","all");await p.fill("#search","");
  await closeChannels();
  await p.reload();await p.locator("#panel").waitFor();
  if(!await p.locator("#income[open]").count()) await p.click("#income>summary");
  await total("$139.500,50");
  await p.evaluate(()=>scrollTo(0,0));
  for(const width of [1200,390,320]){
    await p.setViewportSize({width,height:1060});
    assert.equal(await p.evaluate(()=>document.body.scrollWidth),width);
    if(process.env.INCOME_SHOTS)await p.screenshot({path:"/tmp/income"+width+".png"});
  }
  await p.click("#theme");
  if(process.env.INCOME_SHOTS) await p.screenshot({path:"/tmp/income-dark.png"});
  await env.withSecurityRulesDisabled(c=>updateDoc(doc(c.firestore(),"subscriptions",owner),{name:"=2+2, <img src=x>"}));
  await p.click("#refresh");await p.locator("#income-list").filter({hasText:"=2+2"}).waitFor();
  assert.equal(await p.locator("#income-list img").count(),0);
  const [download]=await Promise.all([p.waitForEvent("download"),p.click("#income-csv")]);
  const csv=fs.readFileSync(await download.path(),"utf8");
  assert(csv.includes("'=2+2") && csv.includes("29500,50") && csv.split("\r\n").length===4 && !csv.includes("example.org"));
  await p.click("#logout");await p.locator("#login").waitFor();
  assert.equal(await p.innerText("#income-report"),"");
  assert.equal(errors.length,0);
  console.log("PASS monthly totals, AR date boundaries, promo, edited cents, forecast isolation, multi-renewals, bonus, CSV, mobile, logout");
};
