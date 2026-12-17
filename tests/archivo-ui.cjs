const assert = require("node:assert/strict");
const {doc,setDoc,getDoc}=require("firebase/firestore");
module.exports = async ({env,page,open,state,btn,origin,errors})=>{
  const panel=await page();
  await open(panel,true);
  const admin=(await state(panel)).uid, prefix="baja-"+Date.now(), id=prefix+"-prueba";
  const email=id+"@example.org", client={name:"Mi comercio",createdAt:new Date(),email};
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await setDoc(doc(db,"admins",admin),{enabled:true});
    await setDoc(doc(db,"subscriptions",id),client);
    await setDoc(doc(db,"subscriptions",prefix+"-old"),{name:"Anterior",createdAt:new Date(Date.now()-300*86400000),blocked:true});
    await setDoc(doc(db,"subscriptions",prefix+"-recent"),{name:"Reciente",createdAt:new Date(Date.now()-145*86400000)});
  });
  const filter=value=>panel.selectOption("#filter",value);
  const click=text=>btn(panel,text).click();
  const search=async()=>{
    await panel.waitForSelector("#panel");
    await panel.fill("#search",prefix);
  };
  const count=async n=>assert.equal(await panel.locator("#list article").count(),n);
  await panel.goto(origin+"/admin.html");
  await panel.setViewportSize({width:340,height:740});
  await search();
  await count(3);
  await filter("old");
  await count(1);
  assert.match(await panel.innerText("#list"),/Anterior/);
  await filter("setup");
  await count(1);
  await click("Archivar"); await click("Cancelar");
  await count(1);
  await click("Archivar"); await click("Aceptar");
  await panel.locator("#list article").waitFor({state:"detached"});
  await panel.reload();
  await search();
  await filter("all");await count(2);
  await filter("archived");await count(1);
  assert(await panel.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    assert.equal((await getDoc(doc(db,"adminArchives",id))).data().by,admin);
    const original=(await getDoc(doc(db,"subscriptions",id))).data();
    assert.equal(original.email,email);
    assert.equal(original.blocked,undefined);
  });
  await click("Restaurar"); await click("Aceptar");
  await panel.locator("#list article").waitFor({state:"detached"});
  await filter("setup");
  await count(1);
  await click("Revisar baja");
  await panel.locator("dialog[open]").getByText(/No se pudo conectar al servicio/).waitFor();
  await click("Aceptar");
  console.log("PASS admin archivo, cancelar, recargar, restaurar, filtros, ancho móvil y servicio desconectado");
  let allow=false,deleted=0,business=false,removed=0;
  await panel.route("https://feriaapp-cuentas.feriaapp9.workers.dev/**",async route=>{
    const request=route.request(),data=request.postDataJSON();
    const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Allow-Methods":"POST,GET,OPTIONS"};
    let json={servicio:"feriaapp-cuentas"};
    if (data?.action==="review"){
      assert.equal(data.supportsBusinessOnly,true);
      json={allowed:allow,email,mode:business?"business":"account",proof:"demo",reason:allow?"Sin actividad":"Todavía no pasaron seis meses."};
    }
    if(data?.action==="deleteBusiness"){
      assert(business);
      assert.equal(data.email,email);assert.equal(data.uid,id);assert.equal(data.proof,"demo");
      removed++;json={done:true,mode:"business"};
    }
    if(data?.action==="delete"){
      assert.equal(data.email,email);assert.equal(data.uid,id);
      assert.equal(data.proof,"demo"); deleted++;json={done:true};
    }
    await route.fulfill({status:200,headers,json});
  });
  await click("Revisar baja");
  await panel.getByText(/Todavía no pasaron/).waitFor();
  await click("Aceptar");
  allow=true;
  const type=async text=>{
    await click("Revisar baja");
    await panel.fill("dialog[open] input",text);
    await click("Aceptar");
  };
  await type("otro@example.org");
  await panel.getByText(/correo no coincide/).waitFor();
  await click("Aceptar");
  await type(email);
  await click("Cancelar");
  assert.equal(deleted,0);
  await type(email);
  await click("Eliminar definitivamente");
  await panel.getByText("Cuenta eliminada.",{exact:true}).waitFor();
  assert.equal(deleted,1);
  await click("Aceptar");
  business=true;
  await type(email);
  const dialog=panel.locator("dialog[open]");
  assert.match(await dialog.innerText(),/mantienen el usuario/);
  assert.equal(await btn(panel,"Eliminar definitivamente").count(),0);
  assert.equal(await dialog.locator("button:focus").innerText(),"Cancelar");
  await click("Cancelar");
  assert.equal(removed,0);
  await type(email);
  await click("Eliminar solo el comercio");
  await panel.getByText(/Se conservó el acceso como vendedor/).waitFor();
  await click("Aceptar");
  assert.equal(removed,1);
  assert.equal(deleted,1);
  console.log("PASS vista de vendedor, cancelación y confirmación exclusiva del comercio");
  await click("Cerrar sesión");
  await panel.locator("#login").waitFor();
  await count(0);
  assert(!errors.length);
  console.log("PASS baja simulada, plazo vigente, correo incorrecto, cancelación y confirmación final");
};
