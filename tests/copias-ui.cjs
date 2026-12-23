// Solo emuladores y datos inventados. No se envían correos ni se usan servicios de fotos.
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,serverTimestamp}=require("firebase/firestore");
const {assertFails}=require("@firebase/rules-unit-testing");
const assert=require("node:assert/strict");
const fs=require("node:fs");
module.exports=async({env,page,open,state,loaded,sell,tab,origin,errors,btn,email})=>{
  const p=await page();
  await open(p,true);
  const {uid}=await state(p);
  const owner=env.authenticatedContext(uid,{email}).firestore();
  const path="businesses/"+uid, ref=doc(owner,path);
  const index=doc(ref,"migration","backup-index"), fragment=doc(ref,"migration","backup-0-0");
  const contact={name:"Taller del Sol",event:"Feria de la Plaza"};
  const product={id:"p1",name:"Cuarzo rosa",cat:"Collares",stock:20,price:750000,cost:85125,extra:2000};
  const sale={id:"a",pid:product.id,ticket:"a",name:product.name,event:"General",qty:1,price:750000,cost:87125,pay:"Efectivo",date:"2026-12-18"};
  const boot={...contact,products:[product,{...product,id:"p2",name:"Rodocrosita"}],sales:[sale],
    expenses:[{id:"e",event:"General",name:"Luz",amount:2030,date:"2026-12-18"}]};
  const close=async browserPage=>{
    if(process.env.WK_PATH)await browserPage.evaluate(async()=>{
      const sdk=await import("./firebase-firestore.js");
      await sdk.terminate(sdk.getFirestore());
    });
  };
  await close(p);
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await setDoc(doc(db,path),{revision:1,state:boot});
    await setDoc(doc(db,"admins","admin"),{enabled:true});
  });
  await p.reload();await loaded(p);
  const panel=async client=>{
    await tab(client,"Configuración");
    await client.waitForSelector("#backup-date");
    await client.waitForSelector("#backup-review:not(:disabled)");
  };
  await panel(p);
  const readIndex=async()=>(await getDoc(index)).data().slots;
  const first=(await readIndex())[0];
  assert.equal(first.products,2);
  assert.equal(first.sales,1);
  assert.equal(first.expenses,1);
  assert((await getDoc(fragment)).exists());
  for(const outsider of [env.unauthenticatedContext(),env.authenticatedContext("otra"),env.authenticatedContext("admin"),
    env.authenticatedContext("vendedor",{email_verified:true,email:"prueba@example.org"})]){
    const db=outsider.firestore();
    for(const reference of [index,fragment]){
      const privateDoc=doc(db,reference.path);
      await assertFails(getDoc(privateDoc));
      await assertFails(setDoc(privateDoc,(await getDoc(reference)).data()));
      await assertFails(deleteDoc(privateDoc));
    }
  }
  await assertFails(getDocs(collection(ref,"migration")));
  await assertFails(deleteDoc(index));
  await assertFails(deleteDoc(doc(ref,"migration","v1")));
  await assertFails(deleteDoc(fragment));
  await assertFails(setDoc(doc(ref,"migration","backup-9-8"),{token:first.token}));
  await assertFails(setDoc(index,{updated:serverTimestamp(),revision:0,slots:{}}));
  console.log("PASS copia de apertura, aislamiento entre cuentas, vendedor y administrador, respaldo v1 intacto");
  await p.click("#backup-now");await p.locator("#backup-status").filter({hasText:"manual guardada"}).waitFor();
  const token=(await readIndex())[7].token;
  await p.click("#backup-now");await btn(p,"Cancelar").click();
  assert.equal((await readIndex())[7].token,token);
  await sell(p,"p1");
  await tab(p,"Productos");
  await p.click('[data-edit="p1"]');await p.fill("#price","8900");await p.fill("#stock","32");
  await p.click("#form button.primary");await loaded(p);
  await p.click("#catalog-details");
  await p.click('[data-trash="p2"]');await btn(p,"Aceptar").click();await loaded(p);
  await p.waitForFunction(()=>getAppState().db.products.some(item=>item.id==="p2" && item.trashed) && !getAppState().busy);
  const live=(await state(p)).db;
  assert.equal(live.products.find(e=>e.id==="p1").stock,32);
  assert.equal(live.sales.length,2);
  const client=await page();
  await open(client);await panel(client);
  assert.equal((await readIndex())[0].token,first.token);
  await client.selectOption("#backup-date",first.token);
  const [file]=await Promise.all([client.waitForEvent("download"),client.click("#backup-export")]);
  const actual=JSON.parse(fs.readFileSync(await file.path(),"utf8"));
  assert.deepEqual(actual,boot);
  await client.click("#backup-review");
  await client.click('[data-recover="sales"]');
  assert.match(await client.innerText("#backup-changes"),/No hay cambios/);
  assert(await client.locator("#backup-apply").isHidden());
  await client.click('[data-recover="products"]');
  assert.equal(await client.isChecked("#backup-stock"),false);
  await client.check("#backup-stock");
  assert.match(await client.textContent("#backup-changes"),/Stock de 32 a 19/);
  await client.uncheck("#backup-stock");
  for(const width of [320,390,1200]){
    await client.setViewportSize({width,height:980});
    assert.equal(await client.evaluate(()=>document.documentElement.scrollWidth),width);
    if(process.env.BACKUP_SHOTS) await client.locator("#backups").screenshot({path:"/tmp/bk"+width+".png"});
  }
  await client.click("#backup-apply");await client.click('dialog button[value=cancel]');
  assert.equal((await readIndex())[8],undefined);
  assert.deepEqual((await state(client)).db,live);
  await client.click("#backup-apply");await btn(client,"Aceptar").click();
  const done=async()=>{
    await client.locator("dialog p").filter({hasText:"Restauración guardada"}).waitFor();
    await btn(client,"Aceptar").click();
    await loaded(client);
  };
  await done();
  const after=(await state(client)).db;
  assert.equal(after.products.find(e=>e.id==="p1").stock,32);
  assert.equal(after.products.find(e=>e.id==="p1").price,product.price);
  assert(!after.products.find(e=>e.id==="p2").trashed);
  assert.deepEqual(after.sales,live.sales);
  assert.deepEqual(after.expenses,live.expenses);
  const before=(await readIndex())[8];
  assert(before);
  console.log("PASS segundo equipo, archivo JSON, cancelar, recuperar catálogo y papelera sin tocar el stock ni las ventas");
  async function review(slot,scope){
    await panel(client);
    await client.selectOption("#backup-date",(await readIndex())[slot].token);
    await client.click("#backup-review");
    await client.click('[data-recover="'+scope+'"]');
  }
  await review(0,"all");
  await client.check("#backup-stock");
  await client.click("#backup-apply");await btn(client,"Aceptar").click();await done();
  assert.equal((await state(client)).db.products.find(e=>e.id==="p1").stock,19);
  await review(8,"products");
  await client.check("#backup-stock");
  await client.click("#backup-apply");await btn(client,"Aceptar").click();await done();
  assert.equal((await state(client)).db.products.find(e=>e.id==="p1").stock,32);
  assert((await readIndex())[9]);
  // Pérdida simulada de movimientos en el servidor, fuera de la interfaz del comercio.
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    const root=doc(db,path);
    for(const group of ["sales","expenses"]){
      for(const r of (await getDocs(collection(root,group))).docs) await deleteDoc(r.ref);
    }
    await updateDoc(root,{revision:(await getDoc(root)).data().revision+1,saleCount:0,expenseCount:0});
  });
  await client.click("#refresh");await loaded(client);
  await review(0,"sales");await client.click("#backup-apply");await btn(client,"Aceptar").click();await done();
  const partial=(await state(client)).db;
  assert.deepEqual(partial.sales,boot.sales);
  assert.equal(partial.expenses.length,0);
  assert.equal(partial.products.find(e=>e.id==="p1").stock,32);
  await review(9,"all");
  await client.click("#backup-apply");await btn(client,"Aceptar").click();await done();
  const all=(await state(client)).db;
  assert.equal(all.sales.length,2);
  assert.deepEqual(all.expenses,boot.expenses);
  assert.equal(all.products.find(e=>e.id==="p1").stock,32);
  console.log("PASS recuperar stock con ventas posteriores, copia previa, ventas faltantes y gastos sin duplicar");
  await review(0,"products");
  await client.check("#backup-stock");
  await env.withSecurityRulesDisabled(async c=>{
    const root=doc(c.firestore(),path);
    await updateDoc(root,{revision:(await getDoc(root)).data().revision+1});
  });
  await client.click("#backup-apply");await btn(client,"Aceptar").click();
  await client.waitForFunction(()=>document.body.innerText.includes("cambió") || document.body.innerText.includes("interrumpió"));
  assert.equal((await getDoc(doc(ref,"products","p1"))).data().stock,32);
  assert.equal(errors.length,0);
  console.log("PASS rechazo de vista previa desactualizada");
  const slots=await readIndex();
  const dailyTokens=[];
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    for(let n=0;n<7;n++){
      const at=new Date(Date.now()-(n+1)*86400000);
      slots[n]={...first,at,token:require("node:crypto").randomUUID()};
      dailyTokens.push(slots[n].token);
    }
    await updateDoc(doc(db,index.path),{slots});
  });
  await close(client);
  await client.reload();await loaded(client);
  await panel(client);
  const rotated=await readIndex();
  assert.notEqual(rotated[6].token,dailyTokens[6]);
  for(let n=0;n<6;n++) assert.equal(rotated[n].token,dailyTokens[n]);
  assert.equal(rotated[7].token,token);
  assert.equal((await getDoc(doc(ref,"migration","backup-6-0"))).data().token,rotated[6].token);
  await env.withSecurityRulesDisabled(async c=>{
    await updateDoc(doc(c.firestore(),ref.path,"migration","backup-6-0"),{data:require("firebase/firestore").Bytes.fromUint8Array(new Uint8Array([1,2,3]))});
  });
  await client.selectOption("#backup-date",rotated[6].token);
  await client.click("#backup-review");
  await client.locator("#backup-status").filter({hasText:"No se pudo verificar"}).waitFor();
  assert(!await client.locator("#backup-apply").count());
  assert.equal(errors.length,0);
  console.log("PASS rotación de siete fechas, conservación manual y rechazo de copia dañada");
};
