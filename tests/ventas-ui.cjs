const assert = require("node:assert/strict");
const {doc, setDoc} = require("firebase/firestore");

module.exports = async function({env,page,open,state,loaded,tab,errors}) {
  const p = await page();
  await open(p,true);
  const {uid} = await state(p);
  const pin = {id:"pin",name:"Pin",price:200000,cost:50000,extra:0,stock:10,cat:"Accesorios"};
  const products = [
    pin, {...pin,id:"key",name:"Llavero",price:350000},
    {...pin,id:"pack",name:"Calcos",cat:"Stickers",mode:"packs",axis:"Presentación",
      options:[{id:"x5",label:"Pack de 5",size:5,price:450000}]},
    {...pin,id:"scarf",name:"Coronados",cat:"Pañuelos",mode:"variants",axis:"Tamaño",
      options:[{id:"a",label:"Pequeño",size:1,price:1500000,cost:100,extra:0,stock:1},
        {id:"b",label:"Grande",size:1,price:2000000,cost:200,extra:0,stock:9}]},
    ...["Collares","Anillos","Pulseras","Dijes","Abanicos","Aros","Relojes","Colección de piedras naturales de temporada"]
      .map((cat,i) => ({...pin,id:"p"+i,name:"Modelo "+i,cat})),
  ];
  await env.withSecurityRulesDisabled(async c => {
    await setDoc(doc(c.firestore(),"businesses",uid),{revision:1,
      state:{name:"Tienda de prueba",event:"Plaza",products,sales:[],expenses:[]}});
  });
  await p.reload();
  await loaded(p);
  await tab(p,"Vender");
  async function capture(name, header, bottom) {
    if (!process.env.GUIDE_SHOTS) return;
    const session = await p.context().newCDPSession(p);
    const clip = await p.evaluate(([top,end]) => {
      document.activeElement.blur();
      const {x,y,width} = document.querySelector(top).getBoundingClientRect();
      const {bottom} = document.querySelector(end).getBoundingClientRect();
      return {x:x+scrollX,y:y+scrollY,width,height:Math.ceil(bottom-y),scale:2};
    },[header,bottom]);
    const {data} = await session.send("Page.captureScreenshot",
      {format:"webp",quality:90,clip,captureBeyondViewport:true});
    require("node:fs").writeFileSync("/tmp/"+name+".webp",Buffer.from(data,"base64"));
    await session.detach();
  }
  async function layout(mode) {
    await tab(p,mode);
    assert.deepEqual(await p.locator("[data-payment]").allTextContents(),
      ["Efectivo","Transferencia","QR","Tarjeta"]);
    assert.equal(await p.locator("[data-cat]").count(),1 + new Set(products.map(x => x.cat)).size);
    for (const width of [320,360,390,768,1152]) {
      await p.setViewportSize({width,height:800});
      assert(await p.evaluate(() => {
        const fits = el => el.scrollWidth <= el.clientWidth + 1;
        const cats = document.querySelector(".quick-cats");
        return fits(document.documentElement) && fits(cats) &&
          [...document.querySelectorAll(".quick-head,.quick-grid,.quick-cats button,.quick-pay button")].every(fits)
          && (innerWidth > 400 || cats.lastElementChild.offsetTop > cats.firstElementChild.offsetTop);
      }),mode + " a " + width + " px");
    }
    await p.setViewportSize({width:390,height:844});
    await tab(p,"Pañuelos");
    await p.fill("#quick-search","pequeno");
    assert.equal(await p.locator(".quick-grid button:visible").count(),1);
    await p.click("#quick-plus");
    assert.match(await p.innerText(".quick-grid"),/40\.000/);
    await p.click("#quick-minus");
    await p.fill("#quick-search","");
    await tab(p,"Todas");
    assert.equal(await p.locator(".quick-grid button:visible").count(),products.length);
  }
  await layout("Venta rápida");
  await tab(p,"Accesorios");
  await tab(p,"Transferencia");
  await p.click("#quick-plus");
  await p.locator("#sale-mode").evaluate(el => el.scrollIntoView());
  await capture("rapida","#sale-mode","#quick-sale");
  await layout("Venta completa");
  await tab(p,"Tarjeta");
  await p.fill("#quick-search","sin coincidencias");
  await p.press("#quick-search","Enter");
  assert(await p.isVisible("#quick-empty"));
  assert(await p.isDisabled("#add-line"));
  assert(await p.isDisabled("#form > button.primary"));
  await p.fill("#quick-search","");
  await tab(p,"Pañuelos");
  await p.click("[data-sale-id=scarf]");
  await p.locator("#sale-options button").first().click();
  await p.click("#add-line");
  assert(await p.locator("#sale-options button").first().isDisabled());
  assert(await p.locator("#sale-options button").last().isEnabled());
  await p.click("[data-remove]");
  assert(await p.locator("#sale-options button").first().isEnabled());
  await tab(p,"Stickers");
  await p.click("#quick-plus");
  await p.click("[data-sale-id=pack]");
  await p.click("#sale-options button");
  assert.equal(await p.inputValue("#qty"),"2");
  await p.click("#add-line");
  assert(await p.isDisabled("[data-sale-id=pack]"));
  await p.click("[data-remove]");
  assert(await p.isEnabled("[data-sale-id=pack]"));
  await p.click("#back-products");
  await tab(p,"Accesorios");
  for (const id of ["pin","key"]) {
    await p.click("[data-sale-id="+id+"]");
    assert.equal(await p.inputValue("#product"),id);
    await p.click("#add-line");
  }
  await p.fill("#quick-search","ausente");
  assert.equal(await p.locator("#basket [data-remove]").count(),2);
  assert.match(await p.innerText("#see-basket"),/5\.500/);
  assert.equal((await state(p)).db.sales.length,0);
  await p.fill("#quick-search","");
  await p.click("#see-basket");
  await capture("carrito",".quick-head","#full-sale");
  await p.click("#form > button.primary");
  await loaded(p);
  const {sales} = (await state(p)).db;
  assert.deepEqual(sales.map(s => [s.pid,s.qty,s.pay]),[["pin",1,"Tarjeta"],["key",1,"Tarjeta"]]);
  assert.equal(sales[0].ticket,sales[1].ticket);
  assert.match(sales[0].time,/^[0-9]{2}:[0-9]{2}:[0-9]{2}$/);
  assert.equal(sales[0].time,sales[1].time);
  await tab(p,"Historial");
  assert.equal(await p.locator("#history-lines .sale-hour").count(),2);
  assert.equal(await p.locator("#history-lines .sale-minute").count(),0);
  // Productos usa filtros propios y abre el editor sin pasar por el cobro.
  await tab(p,"Productos");
  const tiles=p.locator("#catalog-grid [data-edit]:visible");
  assert.equal(await tiles.count(),products.length);
  for (const width of [320,390,768,1152]) {
    await p.setViewportSize({width,height:800});
    assert(await p.evaluate(() => {
      const cats=document.querySelector("#product-catalog .quick-cats");
      return [document.documentElement,cats,...document.querySelectorAll("#catalog-grid, #catalog-grid button")]
        .every(el=>el.scrollWidth<=el.clientWidth+1) &&
        (innerWidth>400 || cats.lastElementChild.offsetTop>cats.firstElementChild.offsetTop);
    }),"Catálogo a "+width+" px");
  }
  await p.setViewportSize({width:390,height:844});
  await tab(p,"Pañuelos");
  await p.fill("#quick-search","pequeno");
  assert.equal(await tiles.count(),1);
  await tiles.first().click();
  assert.equal(await p.inputValue("#name"),"Coronados");
  await tab(p,"Volver al catálogo");
  assert.equal(await p.inputValue("#quick-search"),"pequeno");
  await tab(p,"Ver detalles");
  assert.equal(await tiles.count(),1);
  assert(await p.isVisible("[data-trash=scarf]"));
  await tab(p,"Ver botones");
  await p.fill("#quick-search","pack de 5");
  assert(await p.isVisible("#quick-empty"));
  await tab(p,"Todas");
  assert.equal(await tiles.getAttribute("data-edit"),"pack");
  await p.fill("#quick-search","llavero");
  await tab(p,"Accesorios");
  await tiles.click();
  await p.fill("#name","Llavero chico");
  await tab(p,"Guardar producto");
  await loaded(p);
  assert.equal(await p.inputValue("#quick-search"),"llavero");
  assert.equal(await p.getAttribute("[data-cat=Accesorios]","aria-pressed"),"true");
  assert.match(await tiles.innerText(),/Llavero chico/);
  assert.deepEqual((await state(p)).db.sales,sales);
  console.log("PASS catálogo, filtros, variantes, detalles y edición sin registrar ventas");
  assert(!errors.length);
  console.log("PASS botones en filas, dos modos, filtros, packs, stock y cobro único con tarjeta");
};
