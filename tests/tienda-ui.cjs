const assert = require("node:assert/strict");
const {doc, setDoc} = require("firebase/firestore");

module.exports = async function({env,page,open,state,loaded,tab,origin,errors}) {
  const owner=await page();
  await open(owner,true);
  const {uid}=await state(owner);
  const base={id:"base",name:"Argolla",cat:"Aros",price:250000,cost:50000,extra:0,stock:8};
  const copy=id=>({photo:{id,name:"foto.jpg"},cloudPhotoId:id});
  const products=[
    base,
    {...base,id:"star",name:"Estrella",cat:"Dijes",...copy("star-image")},
    {...base,id:"moon",name:"Luna",cat:"Dijes",...copy("old-image"),publicPhotoId:"old-image",
      mode:"variants",axis:"Tamaño",options:[
        {id:"s",label:"Pequeño",size:1,price:450000,cost:300,extra:0,stock:5},
        {id:"l",label:"Grande",size:1,price:550000,cost:500,extra:0,stock:3}
      ]},
    {...base,id:"other",name:"Fuera de la tienda",cat:"Privados",...copy("private-image")},
    ...["Pañuelos","Abanicos","Cadenas","Pulseras","Relojes","Colección con piedras naturales","Aros & dijes"]
      .map((cat,i)=>({...base,id:"extra-"+i,name:"Modelo "+i,cat})),
  ];
  await env.withSecurityRulesDisabled(async ctx=>{
    await setDoc(doc(ctx.firestore(),"businesses",uid),{revision:1,
      state:{name:"Tienda de prueba",event:"Plaza",products,sales:[],expenses:[]}});
  });
  await owner.reload();
  await loaded(owner);
  await tab(owner,"Mi tienda online");
  await owner.fill("#shop-phone","5491100000000");
  await owner.check("#shop-published");
  await tab(owner,"Privados");
  await owner.click("#shop-none");
  assert.equal(await owner.locator("[data-shop-product]:checked").count(),products.length-1);
  assert(await owner.isDisabled("#shop-photos"));
  await owner.click("#form > button.primary");
  await tab(owner,"Aceptar");
  assert.match(await owner.innerText("#shop-photo-total"),/1 publicada · 1 pendiente/);
  await owner.fill("#quick-search","pequeno");
  await owner.press("#quick-search","Enter");
  assert.equal(await owner.locator("[data-shop-product]:visible").count(),1);
  assert(await owner.isEnabled("#shop-photos"));
  await owner.click("#shop-photos");
  await tab(owner,"Cancelar");
  assert(!(await state(owner)).db.products.find(x=>x.id==="star").publicPhotoId);

  const customer=await page();
  const url=origin+"/tienda.html?local="+uid;
  let attempts=0;
  await customer.route("https://feriaapp-imagenes.feriaapp9.workers.dev/**",r=>{
    if(r.request().url().includes("/star?")&&++attempts<=2)return r.abort();
    return r.fulfill({path:require.resolve("../icon-192.png"),contentType:"image/png"});
  });
  await customer.goto(url);
  await customer.waitForSelector("#catalog");
  assert.equal(await customer.locator("article img").count(),1);
  assert.equal(await customer.locator("#category button").filter({hasText:"Privados"}).count(),0);
  assert.equal(await customer.locator("article").first().locator("strong").innerText(),"Luna");
  await owner.click("#shop-photos");
  await tab(owner,"Aceptar");
  await tab(owner,"Aceptar");
  await loaded(owner);
  assert.match(await owner.innerText("#shop-photo-total"),/2 publicadas · 0 pendientes/);
  assert(!(await state(owner)).db.products.find(x=>x.id==="other").publicPhotoId);
  assert(await owner.isDisabled("#shop-photos"));
  await customer.goto(url+"&fotos=1");
  await customer.waitForSelector("article .retry");
  await customer.click("article .retry");
  await customer.waitForFunction(()=>[...document.querySelectorAll("article img")].every(i=>i.naturalWidth));
  const visible=customer.locator("article:visible");
  assert.equal(await visible.count(),2);
  assert.equal(await customer.locator("article img").count(),2);
  assert.equal(await customer.locator("article img").first().getAttribute("alt"),"Estrella");
  await customer.selectOption("article select","1");
  await customer.locator("article").filter({hasText:"Luna"}).getByRole("button").click();
  await tab(customer,"Aros");
  assert.equal(await visible.count(),0);
  await tab(customer,"Con foto");
  assert.equal(await visible.count(),1);
  await visible.getByRole("button").click();
  await tab(customer,"Todas");
  await customer.fill("#search","pequeno");
  assert.equal(await visible.count(),1);
  assert.equal(await customer.inputValue("article:visible select"),"0");
  await customer.fill("#search","panuelos");
  assert.equal(await visible.count(),1);
  await customer.click("#clear");
  assert.equal(await visible.count(),products.length-1);
  assert.match(await customer.innerText("#cart"),/Luna · Grande/);
  assert.equal(await customer.locator(".cartrow").count(),2);
  for(const width of [320,360,390,768,1152]){
    for(const t of [customer,owner]){
      await t.setViewportSize({width,height:850});
      assert(await t.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&
        [...document.querySelectorAll("#category,.quick-cats,article,article button")].every(x=>x.scrollWidth<=x.clientWidth+1)),
        "Ancho "+width+" en "+t.url());
    }
    if(process.env.SHOP_SHOTS && [390,1152].includes(width))await customer.screenshot({path:"/tmp/catalogo-"+width+".png"});
  }
  await customer.reload();
  await customer.waitForSelector(".cartrow");
  assert.equal(await customer.locator(".cartrow").count(),2);
  assert(!errors.length);
  console.log("PASS tienda, selección filtrada, autorización, fotos privadas, reintento, categorías, variantes, carrito y anchos de 320 a 1152 px");
};
