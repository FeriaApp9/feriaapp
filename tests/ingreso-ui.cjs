const assert = require("node:assert/strict");
const {doc, getDoc} = require("firebase/firestore");
const {assertFails} = require("@firebase/rules-unit-testing");

module.exports = async ({env,a,first,uid,origin,pass,state,loaded,tab,errors}) => {
  // La misma persona ya tiene un puesto autorizado en este navegador.
  const panel = await a.context().newPage();
  panel.setDefaultTimeout(8000);
  let signups = 0;
  panel.on("request", r => {
    if (r.method()==="POST" && r.url().includes("accounts:signUp")) signups++;
  });
  const login = async (mail, password) => {
    await panel.fill("#email",mail);
    await panel.fill("#password",password);
    await panel.press("#password","Enter");
  };
  const submit = () => panel.click("#form button.primary");
  const capture = async name => {
    if (process.env.ACCESS_SHOTS) await panel.screenshot({path:"/tmp/"+name+".png",fullPage:true});
  };
  await panel.goto(origin+"/cloud.html");
  for (const [mail,password] of [["nuevo-"+first.mail,pass],[first.mail,"equivocada"]]) {
    await login(mail,password);
    await panel.locator("#status").filter({hasText:"Si no tenés cuenta"}).waitFor();
    assert.equal((await state(panel)).uid,undefined);
  }
  await login(first.mail,pass);
  await panel.locator("#trial-offer").waitFor();
  const account = (await state(panel)).uid;
  assert.notEqual(account,uid);
  const db = env.authenticatedContext(account,{email:first.mail,email_verified:true}).firestore();
  const subscription = doc(db,"subscriptions",account);
  const business = doc(db,"businesses",account);
  const shop = doc(db,"shops",account);
  const publicShop = doc(env.unauthenticatedContext().firestore(),"shops",account);
  const empty = async () => {
    for (const ref of [subscription,business,shop]) assert(!(await getDoc(ref)).exists());
    assert.equal(await panel.locator("#welcome-name").count(),0);
  };
  await empty();
  const checkMobile = async () => {
    for (const width of [320,390]) {
      await panel.setViewportSize({width,height:844});
      assert(await panel.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  };
  await checkMobile();
  await capture("acceso-vendedor");
  await panel.reload();
  await panel.locator("#trial-offer").waitFor();
  await empty();
  await panel.click("#leave-trial");
  await panel.locator("#login").waitFor();
  await empty();
  await a.reload();
  await a.locator("#quick-sale").waitFor();
  assert.equal(await a.locator("[data-quick-id]").count(),4);
  console.log("PASS correo desconocido y contraseña errónea no registran, salir y recargar no inician prueba ni cierran el puesto");

  await login(first.mail,pass);
  await panel.click("#start-trial");
  await loaded(panel);
  await panel.locator("#welcome-name").waitFor();
  assert.equal(signups,0);
  const firstSubscription = (await getDoc(subscription)).data();
  assert.equal(firstSubscription.email,first.mail);
  assert.equal(firstSubscription.plan,"gratis");
  const start = firstSubscription.createdAt;
  assert(start);
  await checkMobile();
  await capture("bienvenida-whatsapp");
  await panel.fill("#welcome-name","Artesanías");
  await panel.fill("#welcome-phone","123x45678");
  await submit();
  assert(await panel.locator("#welcome-phone:invalid").count());
  assert(!(await getDoc(business)).exists());
  await panel.fill("#welcome-phone","+54 9 (11) 1234-5678");
  await submit();
  await loaded(panel);
  await tab(panel,"Mi tienda online");
  assert.equal(await panel.inputValue("#shop-phone"),"5491112345678");
  assert(!await panel.isChecked("#shop-published"));
  assert.equal((await getDoc(shop)).data().published,false);
  await assertFails(getDoc(publicShop));
  assert(!JSON.stringify((await getDoc(business)).data()).includes("5491112345678"));
  await panel.reload();
  await loaded(panel);
  assert(start.isEqual((await getDoc(subscription)).data().createdAt));
  assert.equal(await panel.locator("#trial-offer").count(),0);
  console.log("PASS alta explícita única, validación del WhatsApp y borrador privado sin publicar");

  await tab(panel,"Configuración");
  assert.equal(await panel.inputValue("#settings-phone"),"5491112345678");
  await panel.fill("#settings-phone","54 9 11 1234 5679");
  await submit();
  await loaded(panel);
  await assertFails(getDoc(publicShop));
  await tab(panel,"Productos");
  await panel.fill("#name","Pulsera");
  await panel.fill("#price","1200");
  await panel.fill("#stock","5");
  await submit();
  await loaded(panel);
  await tab(panel,"Mi tienda online");
  assert.equal(await panel.inputValue("#shop-phone"),"5491112345679");
  await panel.fill("#shop-phone","+54 9 11 2222 3333");
  await panel.fill("#shop-desc","Catálogo de prueba");
  await panel.click("#shop-all");
  await panel.check("#shop-published");
  await submit();
  await tab(panel,"Aceptar");
  const published = (await getDoc(publicShop)).data();
  assert.equal(published.phone,"5491122223333");
  assert.equal(published.products.length,1);
  await tab(panel,"Configuración");
  assert.equal(await panel.inputValue("#settings-phone"),published.phone);
  await panel.fill("#settings-phone","5491122223334");
  await submit();
  await loaded(panel);
  assert.deepEqual((await getDoc(publicShop)).data(),{...published,phone:"5491122223334"});
  await tab(panel,"Mi tienda online");
  assert.equal(await panel.inputValue("#shop-phone"),"5491122223334");
  assert(await panel.isChecked("#shop-published"));
  assert.equal(await panel.locator("[data-shop-product]:checked").count(),1);
  assert.equal(errors.length,0);
  console.log("PASS edición del WhatsApp en ambas pantallas sin cambios de selección, publicación ni datos del catálogo");
};
