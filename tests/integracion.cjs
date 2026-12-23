const fs = require("node:fs"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { initializeTestEnvironment } = require("@firebase/rules-unit-testing");
const { doc, getDoc, setDoc, updateDoc, collection, getDocs } = require("firebase/firestore");
const dir = require("node:path").resolve(__dirname, "..") + "/";
const sdk = require("node:path").dirname(require.resolve("firebase/package.json")) + "/";
const rules = process.env.LEGACY
  ? process.env.LEGACY_RULES ? fs.readFileSync(process.env.LEGACY_RULES,"utf8") :
    require("node:child_process").execFileSync("git", ["show", "7d315e3:firestore.rules"], {
      cwd: dir,
      encoding: "utf8",
    })
  : fs.readFileSync(dir + "firestore.rules", "utf8");
const origin = "http://127.0.0.1:8912";
const types = {
  js: "text/javascript",
  svg: "image/svg+xml",
  html: "text/html",
  png: "image/png",
  webp: "image/webp",
  css: "text/css",
  webmanifest: "application/manifest+json",
};
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, origin).pathname;
  const name = /^\/ayuda\/[a-z-]+\.(css|js|webp)$/.test(pathname)
    ? pathname.slice(1)
    : pathname.split("/").at(-1) || "index.html";
  const path = (name.startsWith("firebase-") ? sdk : dir) + name;
  if (!fs.existsSync(path) || !(name.split(".").at(-1) in types)) {
    res.writeHead(404);
    res.end("missing");
    return;
  }
  res.setHeader("Content-Type", types[name.split(".").at(-1)]);
  if (name.endsWith("png") || name.endsWith("webp")) return res.end(fs.readFileSync(path));
  let s = fs
    .readFileSync(path, "utf8")
    .replaceAll("https://www.gstatic.com/firebasejs/10.12.5/", origin + "/");
  if (process.env.DIRECT_TESTS) s=s.replaceAll("https://feriaapp-imagenes.feriaapp9.workers.dev","http://127.0.0.1:8913");
  if (["cloud.js", "tienda.html", "admin.html", "puesto.js"].includes(name)) {
    s = s.replace(
      /initializeApp\(\{[^}]+\}\)/g,
      'initializeApp({apiKey:"demo-test-key",appId:"demo",projectId:"demo-feria",authDomain:"demo-feria.firebaseapp.com"})',
    );
    const extra = 'import {connectFirestoreEmulator} from "./firebase-firestore.js";\n';
    if (name === "puesto.js") {
      s = extra + 'import {connectAuthEmulator} from "./firebase-auth.js";\n' +
        s.replace(/initializeApp\(\{[^}]+\},"puesto"\)/g,
          'initializeApp({apiKey:"demo-test-key",appId:"demo",projectId:"demo-feria",authDomain:"demo-feria.firebaseapp.com"},"puesto")')
          .replace("auth.languageCode =",
            'connectAuthEmulator(auth,"http://127.0.0.1:9099",{disableWarnings:true});connectFirestoreEmulator(store,"127.0.0.1",8790);auth.languageCode =');
    }
    if (name === "cloud.js") {
      s =
        extra +
        'import {connectAuthEmulator} from "./firebase-auth.js";\n' +
        s.replace(
          "const $=id=>",
          'connectAuthEmulator(auth,"http://127.0.0.1:9099",{disableWarnings:true});connectFirestoreEmulator(store,"127.0.0.1",8790);window.getAppState=()=>({uid:user?.uid,db,revision,split,trusted,pending,offline,busy,loading});\nconst $=id=>',
        );
    }
    if (name === "admin.html") {
      s = s.replace("const notice=", extra + 'import {connectAuthEmulator} from "./firebase-auth.js";\n' +
        'connectAuthEmulator(auth,"http://127.0.0.1:9099");connectFirestoreEmulator(db,"127.0.0.1",8790);const notice=');
    }
    if (name === "tienda.html")
      s = s.replace(
        "const money=",
        extra + 'connectFirestoreEmulator(store,"127.0.0.1",8790);const money=',
      );
  }
  if (s.includes("feriapp-35fc3")) {
    res.writeHead(500);
    return res.end("Se requiere el emulador");
  }
  res.end(s);
});
const email = "demo" + Date.now() + "@example.org",
  pass = "offline-test";
let browser,
  env,
  errors = [],
  current;
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const loaded = (p) =>
  p.waitForFunction(
    () =>
      window.getAppState?.().uid &&
      !getAppState().loading &&
      !getAppState().busy &&
      document.querySelector("#refresh"),
  );
const state = (p) => p.evaluate(() => getAppState());
const ready = (p) => p.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated");
const tab = async (p, name) => {
  current = p;
  await btn(p, name).click();
};
async function page() {
  let ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.PHOTO_SCREEN ? 2 : 1 });
  let p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  current = p;
  p.on("pageerror", (e) => {
    console.error("page error", e.message);
    errors.push(e);
  });
  p.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("Failed to load resource"))
      console.log("browser", m.text().slice(0, 260));
  });
  await p.route("https://**/*", (r) => r.abort());
  return p;
}
async function open(p, register = false, account = email) {
  // La versión previa a 1.7 solo conoce cuentas sin plan. Crear el caso histórico
  // en los emuladores y abrirlo con el mismo cliente que una cuenta existente.
  if (register && process.env.LEGACY) {
    const result=await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-test-key",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({email:account,password:pass,returnSecureToken:true})
    });
    const {localId}=await result.json();
    assert(localId && result.ok);
    const db=env.authenticatedContext(localId,{email:account}).firestore();
    await setDoc(doc(db,"subscriptions",localId),{email:account,createdAt:require("firebase/firestore").serverTimestamp()});
    register=false;
  }
  await p.goto(origin + "/cloud.html");
  await p.fill("#email", account);
  await p.fill("#password", pass);
  if (register) {
    await p.click("#register");
    await p.locator("dialog").waitFor();
    console.log(await p.locator("dialog p").textContent());
    await p.locator("dialog button").first().click();
  } else await p.locator("#login button.primary").click();
  await loaded(p);
  await ready(p);
}
async function trust(p) {
  await tab(p, "Configuración");
  await p.locator("#offline-toggle").click();
  await btn(p, "Aceptar").click();
  await btn(p, "Aceptar").click();
  assert((await state(p)).trusted);
}
async function sell(p, id, option) {
  await tab(p, "Vender");
  await p.selectOption("#product", id);
  if (option) await p.locator("#sale-options button").filter({ hasText: option }).first().click();
  await p.click("#form > button.primary");
  await loaded(p);
  if (await p.locator("#stock-notice").count()) await btn(p, "Entendido").click();
}
async function quickTests(a, publicPage, pinId) {
  await tab(a, "Productos");
  await a.click("#new-product");
  await a.fill("#name", "Dije de amatista");
  await a.selectOption("#cat-select", "");
  await a.fill("#cat", "Dijes");
  await a.fill("#cost", "250");
  await a.fill("#price", "1800");
  await a.uncheck("#track-stock");
  assert(await a.locator("#stock").isHidden());
  await a.click("#form button.primary");
  await loaded(a);
  const item = (await state(a)).db.products.find((p) => p.name === "Dije de amatista");
  assert.equal(item.trackStock, false);
  await tab(a, "Vender");
  await a.click("#add-line");
  await tab(a, "Venta rápida");
  await tab(a, "Cancelar");
  assert(await a.locator("#basket [data-remove]").isVisible());
  await a.click("#basket [data-remove]");
  await tab(a, "Venta rápida");
  assert.equal(await a.locator("[data-quick-id]").count(), 2);
  await tab(a, "Transferencia");
  await a.click("#quick-plus");
  await a.fill("#quick-search", "aMaTisTa");
  await tab(a, "Dijes");
  assert.equal(await a.locator("[data-quick-id]:visible").count(), 1);
  const initial = (await state(a)).db.sales.length;
  await a.locator("[data-quick-id]:visible").evaluate((b) => {
    b.click();
    b.click();
  });
  await a.locator(".quick-toast").waitFor();
  let db = (await state(a)).db;
  assert.equal(db.sales.length, initial + 1);
  const sale = db.sales.at(-1);
  assert.equal(sale.qty, 2);
  assert.equal(sale.pay, "Transferencia");
  assert.equal(sale.price, 180000);
  assert.equal(sale.cost, 25000);
  assert.equal(db.products.find((x) => x.id === item.id).stock, 0);
  assert.equal(await a.locator("#quick-qty").inputValue(), "1");
  assert.equal(await a.locator("[data-payment][aria-pressed=true]").textContent(), "Transferencia");
  assert.equal(await a.locator("#quick-search").inputValue(), "aMaTisTa");
  assert.equal(await a.locator("[data-cat][aria-pressed=true]").textContent(), "Dijes");
  await a.reload();
  await loaded(a);
  await tab(a, "Vender");
  await tab(a, "QR");
  await a.fill("#quick-qty", "6");
  const pins = a.locator('[data-quick-id="' + pinId + '"]');
  assert(await pins.isDisabled());
  await a.fill("#quick-qty", "2");
  await pins.click();
  await tab(a, "Entendido");
  await loaded(a);
  db = (await state(a)).db;
  assert.equal(db.products.find((x) => x.id === pinId).stock, 3);
  assert.equal(db.sales.at(-1).pay, "QR");
  await tab(a, "Inicio");
  assert((await a.locator("tr").filter({ hasText: "QR" }).textContent()).includes("2.000"));
  await tab(a, "Stock");
  assert.equal(await a.locator(".stock-entry").count(), 1);
  await tab(a, "Mi tienda online");
  await a.click("#shop-all");
  await a.click("#form button.primary");
  await tab(a, "Aceptar");
  await publicPage.reload();
  const card = publicPage.locator("article").filter({ hasText: "Dije de amatista" });
  await card.waitFor();
  assert((await card.textContent()).includes("Disponible"));
  await card.locator("button").click();
  await card.locator("button").click();
  assert(
    (
      await publicPage.locator(".cartrow").filter({ hasText: "Dije de amatista" }).textContent()
    ).includes("2"),
  );
  await tab(a, "Vender");
  await tab(a, "Venta completa");
  await a.selectOption("#product", item.id);
  await a.fill("#qty", "8");
  await a.click("#add-line");
  await a.selectOption("#product", pinId);
  await a.fill("#qty", "1");
  await a.click("#add-line");
  await a.locator("#packing summary").click();
  await a.fill("#pack-name", "Bolsa");
  await a.fill("#pack-price", "30");
  await a.fill("#pack-used", "1");
  await a.click("#form > button.primary");
  await loaded(a);
  db = (await state(a)).db;
  assert.equal(db.sales.at(-2).packaging.total, 3000);
  assert.equal(db.sales.at(-2).ticket, db.sales.at(-1).ticket);
  assert.equal(db.products.find((x) => x.id === pinId).stock, 2);
  assert.equal(db.products.find((x) => x.id === item.id).stock, 0);
  assert.equal(db.sales.length, initial + 4);
  await tab(a, "Productos");
  await a.click('[data-edit="' + pinId + '"]');
  await a.uncheck("#track-stock");
  await a.click("#form button.primary");
  await loaded(a);
  await a.click('[data-edit="' + pinId + '"]');
  await a.check("#track-stock");
  assert.equal(await a.locator("#stock").inputValue(), "2");
  await a.click("#form button.primary");
  await loaded(a);
  assert(!errors.length);
  console.log(
    "PASS quick sale, payment, quantities, search, double tap, stock opt-out, public shop, cart and packaging",
  );
}

async function setup() {
  server.listen(8912, "127.0.0.1");
  env = await initializeTestEnvironment({
    projectId: "demo-feria",
    firestore: { host: "127.0.0.1", port: 8790, rules },
  });
  browser = process.env.WK_PATH ? await require(process.env.WK_PATH).webkit.launch() : await require("playwright-core").chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
}
async function contactTests(app) {
  // Inspect the links locally. Never open an external chat or send a message.
  const check = async (p, count) => {
    const links = await p.locator("a.wa-contact").evaluateAll(rows => rows.map(el => ({
      href:el.href, label:el.getAttribute("aria-label"), plan:el.closest(".plan")?.querySelector("h3").textContent,
      icon:getComputedStyle(el,"::before").content, width:el.getBoundingClientRect().width
    })));
    assert.equal(links.length,count);
    for (const {href,label,plan,icon,width} of links) {
      const link = new URL(href);
      assert.equal(link.origin + link.pathname,"https://wa.me/5491172639584");
      const draft = link.searchParams.get("text");
      assert(draft.includes("FeriaApp") && !draft.includes(email));
      if (plan) assert(draft.includes(plan));
      assert(label.includes("WhatsApp") && icon !== "none" && width >= 40);
    }
  };
  await check(app,2);
  const p = await page();
  await p.goto(origin+"/presentacion.html#contratar");
  await check(p,4);
  assert.equal(await p.locator(".plan a[href^='mailto:']").count(),3);
  await p.goto(origin+"/ayuda.html");
  await check(p,1);
  await p.goto(origin+"/instalar.html");
  await check(p,1);
  assert.match(await p.getAttribute("#whatsapp","href"),/^https:\/\/wa\.me\/\?text=/);
  await p.close();
  console.log("PASS FeriaApp WhatsApp, plan-specific drafts, email and separate share link");
}
async function helpTests(app) {
  const popup = app.waitForEvent("popup");
  await app.click("a.help-link");
  const help = await popup;
  await help.waitForSelector("#inicio h2");
  assert.equal(await help.locator("#topics a").count(), 17);
  assert.equal(await help.locator("article img").count(), 33);
  await help.fill("#query", "corregir cobro");
  await help.locator('#matches a[href="#historial"]').click();
  await help.waitForSelector("#historial h2");
  await help.locator('#historial img[src$="cobro.webp"]').evaluate(img=>{img.loading="eager";return img.decode();});
  await help.goBack();
  await help.waitForSelector("#inicio h2");
  await help.fill("#query", "cartel qr");
  await help.locator('#matches a[href="#tienda"]').click();
  await help.waitForSelector("#tienda h2");
  await help.locator('#tienda img[src$="cartel.webp"]').evaluate(img=>{img.loading="eager";return img.decode();});
  await help.goBack();
  await help.waitForSelector("#inicio h2");
  await help.fill("#query", "cartoncitos");
  await help.locator('#matches a[href="#imprimibles"]').click();
  await help.waitForSelector("#imprimibles h2");
  await help.locator("#imprimibles img").evaluate(img=>{img.loading="eager";return img.decode();});
  await help.goBack();
  await help.waitForSelector("#inicio h2");
  await help.fill("#query", "empleado");
  await help.locator('#matches a[href="#puestos"]').click();
  await help.waitForSelector("#puestos h2");
  await help.locator("#puestos img").evaluateAll(imgs => Promise.all(imgs.map(img => {
    img.loading = "eager";
    return img.decode();
  })));
  await help.goBack();
  await help.waitForSelector("#inicio h2");
  await help.fill("#query", "venta rapida");
  await help.locator("#matches a").first().click();
  await help.waitForSelector("#venta-rapida h2");
  await help.locator("#venta-rapida figure a").first().click();
  await help.locator("#viewer img").evaluate(img => img.decode());
  await help.keyboard.press("Escape");
  await help.goBack();
  await help.waitForSelector("#inicio h2");
  await help.close();
  assert(await app.locator("#refresh").isVisible());

  // Reopen the guide offline on the same device, including an image already viewed.
  await app.context().setOffline(true);
  try {
    const saved = await app.context().newPage();
    await saved.goto(origin + "/ayuda.html#venta-rapida");
    await saved.waitForSelector("#venta-rapida h2");
    await saved.locator("#venta-rapida figure img").first().evaluate(img => img.decode());
    await saved.close();
  } finally {
    await app.context().setOffline(false);
  }
  console.log("PASS help link, search, enlarged image, return and offline guide");
}

async function freePlanTests() {
  const p=await page(), panel=await page();
  await p.setViewportSize({width:390,height:844});
  async function capture(name,selector) {
    if (!process.env.FREE_SHOTS) return;
    const session=await p.context().newCDPSession(p);
    const clip=await p.locator(selector).evaluate(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return {x:x+scrollX,y:y+scrollY,width,height,scale:2};
    });
    const {data}=await session.send("Page.captureScreenshot",{format:"webp",quality:92,clip,captureBeyondViewport:true});
    fs.writeFileSync("/tmp/"+name+".webp",Buffer.from(data,"base64"));
    await session.detach();
  }
  async function closeChannels(page) {
    if (!process.env.WK_PATH) return;
    await page.evaluate(async()=>{
      const sdk=await import("./firebase-firestore.js");
      await sdk.terminate(sdk.getFirestore());
    });
  }
  await p.goto(origin+"/presentacion.html#contratar");
  for (const width of [320,390,760,1024,390]) {
    await p.setViewportSize({width,height:844});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  await capture("gratis","[data-plan=gratis]");
  await p.click("[data-plan=gratis] a");
  await p.waitForSelector("#register");
  await capture("acceso","#view section");
  await closeChannels(p);await open(p,true);
  const {uid}=await state(p);
  await open(panel,true,"admin-"+email);
  const admin=(await state(panel)).uid;
  const products=Array.from({length:9},(_,i)=>({id:"p"+i,name:"Pin "+i,cat:"Pines",stock:5,price:30000,cost:0,extra:0}));
  products[1].trashed=true;
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    const sub=doc(db,"subscriptions",uid);
    assert.equal((await getDoc(sub)).data().plan,"gratis");
    await updateDoc(sub,{createdAt:new Date(Date.now()-400*86400000)});
    await setDoc(doc(db,"admins",admin),{enabled:true});
    await setDoc(doc(db,"businesses",uid),{revision:1,state:{name:"Artesanías",event:"Plaza",products,sales:[],expenses:[]}});
  });
  await closeChannels(p);await p.reload();await loaded(p);
  await tab(p,"Productos");
  assert.match(await p.innerText("#brand"),/Gratis.*Sin vencimiento/);
  await capture("contratar","header");
  assert.match(await p.innerText("#catalog-quota"),/9 de 10 productos/);
  await p.click("#new-product");await p.fill("#name","Última ficha");
  await p.fill("#price","500");await p.fill("#stock","4");
  await p.click("#form > button.primary");await loaded(p);
  await p.locator("#catalog-quota").filter({hasText:"10 de 10 productos"}).waitFor();
  await p.click("#new-product");
  assert(await p.locator("#form button.primary").isDisabled());
  await p.click("[data-edit=p0]");
  assert(await p.locator("#form button.primary").isEnabled());
  await sell(p,"p0");
  assert.equal((await state(p)).db.sales.length,1);
  await trust(p);
  await p.context().setOffline(true);
  await p.waitForFunction(()=>!navigator.onLine);
  await sell(p,"p0");
  await p.waitForFunction(()=>getAppState().pending===1);
  // Chromium permite recargar la página desde la caché con la red cortada.
  // En WebKit comprobamos la venta y la sincronización con la pestaña abierta.
  if (!process.env.WK_PATH) {await p.reload();await loaded(p);}
  assert.match(await p.innerText("#brand"),/Gratis.*Sin vencimiento/);
  await p.context().setOffline(false);
  await p.waitForFunction(()=>!getAppState().offline && !getAppState().loading && !getAppState().pending);
  await tab(p,"Productos");
  await closeChannels(panel);await panel.goto(origin+"/admin.html");
  await panel.fill("#search",uid);
  await panel.selectOption("#filter","gratis");
  await panel.locator("#list article").waitFor();
  assert.match(await panel.innerText("#list"),/Sin vencimiento/);
  await panel.selectOption("#filter","trial");
  assert.equal(await panel.locator("#list article").count(),0);
  await panel.selectOption("#filter","gratis");
  await panel.click('[data-action="renew"]');
  assert.equal(await panel.locator('[name="paymentPlan"] option[value="gratis"]').count(),0);
  await panel.selectOption('[name="paymentPlan"]',"basico");
  await btn(panel,"Aceptar").click();
  await p.locator("#catalog-quota").filter({hasText:"10 de 100 productos"}).waitFor();
  assert.equal((await state(p)).db.sales.length,2);
  assert(!errors.length);
  console.log("PASS Gratis tras 400 días, cupo de 10 con papelera, venta, sin señal, filtro y pase a Básico");
}
async function planTests() {
  const client = await page();
  const panel = await page();
  await open(client, true);
  const uid = (await state(client)).uid;
  const db = env.authenticatedContext(uid, {email}).firestore();
  const sub = doc(db, "subscriptions", uid);
  const root = doc(db, "businesses", uid);
  const products = Array.from({length:100}, (_,i) => ({
    id:"p"+i, name:"Pin " + i, cat:"Pines", stock:5, price:30000, cost:0, extra:0
  }));
  products[1].trashed = true;
  const adminEmail = "admin-" + email;
  await open(panel, true, adminEmail);
  const admin = (await state(panel)).uid;
  await env.withSecurityRulesDisabled(async c => {
    const store = c.firestore();
    await setDoc(doc(store, "admins", admin), {enabled:true});
    // Caso anterior al lanzamiento de Gratis, con prueba de 30 días.
    const legacySub = doc(store,"subscriptions",uid);
    const {plan,...prior} = (await getDoc(legacySub)).data();
    await setDoc(legacySub,prior);
    await setDoc(doc(store, "businesses", uid), {
      state: {name:"Artesanías del Sol", event:"Feria", products, sales:[], expenses:[]}, revision:1
    });
  });
  await client.reload();
  await loaded(client);
  await tab(client, "Productos");
  assert.equal((await state(client)).db.products.length, 100);
  await client.click("#new-product");
  await client.fill("#name", "Abanico");
  await client.fill("#price", "9500");
  await client.fill("#stock", "2");
  await panel.goto(origin + "/admin.html");
  await panel.waitForSelector("#list article");
  await panel.fill("#search", uid);
  await panel.selectOption("#plan-filter", "none");
  assert.equal(await panel.locator("#list article").count(), 1);
  await panel.click(".plan-button");
  await panel.check('input[value="basico"]');
  await panel.click("#cancel-plan");
  assert.equal((await getDoc(sub)).data().plan, undefined);
  await panel.selectOption("#plan-filter", "all");
  const original = (await getDoc(sub)).data();
  // Older installations may still lack plan management.
  // Check the 1.7 rules directly in the emulator, then restore the proposed set.
  const rulesURL = "http://127.0.0.1:8790/emulator/v1/projects/demo-feria:securityRules";
  async function installRules(content) {
    const response = await fetch(rulesURL, {
      method:"PUT", headers:{"Content-Type":"application/json","Authorization":"Bearer owner"},
      body:JSON.stringify({rules:{files:[{name:"firestore.rules",content}]}})
    });
    assert(response.ok, await response.text());
  }
  const previous = process.env.PRE_PLAN_RULES ? fs.readFileSync(process.env.PRE_PLAN_RULES,"utf8") :
    require("node:child_process").execFileSync("git", ["show", "690ca58:firestore.rules"], {
    cwd: dir, encoding: "utf8"
  });
  await installRules(previous);
  try {
    await panel.click(".plan-button");
    await panel.check('input[value="basico"]');
    await panel.click("#save-plan");
    await panel.locator("#plan-feedback.error").filter({hasText:"reglas"}).waitFor();
    assert.equal((await getDoc(sub)).data().plan,undefined);
    assert(await client.locator("#form button.primary").isEnabled());
  } finally { await installRules(rules); }
  const numbered = client.locator("#catalog-quota progress");
  const submit = client.locator("#form button.primary");
  async function changePlan(plan, label) {
    current = panel;
    await panel.click(".plan-button");
    await panel.check('input[value="'+plan+'"]');
    if (process.env.PLAN_SCREENSHOTS) {
      await panel.screenshot({path:"/tmp/picker-"+plan+".png"});
    }
    await panel.click("#save-plan");
    await panel.locator("#plan-feedback").filter({hasText: "guardado"}).waitFor();
    await client.locator("#catalog-quota").filter({hasText: label}).waitFor();
    assert.equal((await getDoc(sub)).data().plan, plan);
    current = client;
  }
  await changePlan("basico", "Básico");
  assert.equal(await numbered.getAttribute("max"), "100");
  assert.equal(await numbered.getAttribute("value"), "100");
  assert(await submit.isDisabled());
  assert.equal(await client.inputValue("#name"), "Abanico");
  await panel.selectOption("#plan-filter", "emprendedor");
  assert.equal(await panel.locator("#list article").count(), 0);
  await panel.selectOption("#plan-filter", "basico");
  assert.equal(await panel.locator("#list article").count(), 1);
  await panel.selectOption("#plan-filter", "all");
  if (process.env.PLAN_SCREENSHOTS) {
    await client.locator("#catalog-quota").evaluate(x => x.scrollIntoView());
    await client.screenshot({path:"/tmp/quota.png"});
    await panel.screenshot({path:"/tmp/admin-small.png"});
    assert(await panel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await panel.click("#theme");
    await panel.click(".plan-button");
    await panel.check('input[value="emprendedor"]');
    await panel.screenshot({path:"/tmp/phone-dark.png"});
    await panel.click("#cancel-plan");
    await panel.click("#theme");
    await panel.setViewportSize({width:1240,height:900});
    await panel.screenshot({path:"/tmp/admin-large.png"});
  }
  await changePlan("emprendedor", "Emprendedor");
  assert(await submit.isEnabled());
  assert.equal(await client.inputValue("#name"), "Abanico");
  await submit.click();
  await loaded(client);
  assert.equal((await state(client)).db.products.length, 101);
  await changePlan("basico", "Básico");
  assert(await submit.isDisabled());
  assert((await client.locator("#catalog-quota").textContent()).includes("101 de 100"));
  await client.click('[data-edit="p0"]');
  assert(await submit.isEnabled());
  await client.fill("#name", "Pin editado");
  await submit.click();
  await loaded(client);
  assert.equal((await state(client)).db.products.find(p=>p.id==="p0").name,"Pin editado");
  await sell(client,"p0");
  const business = (await getDoc(root)).data();
  assert.equal(business.saleCount,1);
  assert.equal(business.state.products.length,101);
  await tab(client,"Configuración");
  await changePlan("profesional", "Profesional");
  const changed = (await getDoc(sub)).data();
  for (const field of ["paidUntil","lastPaymentAt","blocked","createdAt"]) assert.deepEqual(changed[field],original[field]);
  await trust(client);
  await client.context().setOffline(true);
  await client.reload();
  await loaded(client);
  await tab(client,"Configuración");
  assert((await client.locator("#catalog-quota").textContent()).includes("Profesional"));
  await client.context().setOffline(false);
  await panel.click('[data-action="renew"]');
  assert((await panel.locator("dialog[open]").textContent()).includes("$80.000"));
  await btn(panel,"Aceptar").click();
  await panel.locator("article .status").filter({hasText:"Activo"}).waitFor();
  const renewed = (await getDoc(sub)).data();
  assert.equal(renewed.plan,"profesional");
  assert(renewed.lastPaymentAt && renewed.paidUntil);
  assert.equal(renewed.paidUntil.toMillis()-original.createdAt.toMillis(),60*86400000);
  assert(!errors.length);
  console.log("PASS admin cancel, filter, assignment, live quota, preserved draft, downgrade, editing, selling, offline and renewal");
}

async function adminShopTests() {
  const panel = await page();
  await open(panel,true);
  const admin = (await state(panel)).uid;
  const prefix = "feria-" + Date.now() + "_";
  const catalog = {
    name:"Artesanías del Sol", description:"Catálogo público", delivery:"Retiro en feria",
    color:"#087f72", showStock:false, selected:["a"], phone:"5491100000000",
    products:[{id:"a",name:"Pañuelo",cat:"Accesorios",price:350000,stock:1}]
  };
  await env.withSecurityRulesDisabled(async c => {
    const store = c.firestore();
    await setDoc(doc(store,"admins",admin),{enabled:true});
    for (const key of ["activa","borrador","sin-tienda","bloqueada","vencida"]) {
      const id = prefix + key;
      await setDoc(doc(store,"subscriptions",id),{
        name:key==="activa"?catalog.name:key, email:key+"@example.org",
        createdAt:new Date(Date.now() - (key==="vencida"?40:1)*86400000),
        blocked:key==="bloqueada"
      });
      if (key !== "sin-tienda") await setDoc(doc(store,"shops",id),{
        ...catalog,published:key!=="borrador"
      });
    }
  });
  await panel.goto(origin+"/admin.html");
  const find = async key => {
    await panel.fill("#search",prefix+key);
    await panel.locator("#list article").waitFor();
    assert.equal(await panel.locator("#list article").count(),1);
    await panel.locator("#list article").scrollIntoViewIfNeeded();
  };
  await find("activa");
  const link = panel.getByRole("link",{name:"Ver tienda"});
  await link.waitFor();
  const url = origin+"/tienda.html?local="+prefix+"activa";
  assert.equal(await link.getAttribute("href"),url);
  assert.match(await link.getAttribute("rel"),/noopener/);
  await panel.setViewportSize({width:340,height:760});
  assert(await panel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.SHOP_SHOTS) await panel.locator("#list article").screenshot({path:"/tmp/tienda-admin.png"});
  await panel.click("#theme");
  if (process.env.SHOP_SHOTS) await panel.locator("#list article").screenshot({path:"/tmp/tienda-admin-dark.png"});
  const popup = panel.waitForEvent("popup");
  await link.click();
  const shop = await popup;
  await shop.waitForSelector("#catalog");
  assert.equal(shop.url(),url);
  assert.equal(await shop.locator("#name").textContent(),catalog.name);
  assert.match(await shop.locator("#products").innerText(),/Pañuelo/);
  assert.equal(await panel.inputValue("#search"),prefix+"activa");
  await shop.close();
  for (const key of ["borrador","sin-tienda","bloqueada","vencida"]) {
    await find(key);
    if (key==="borrador" || key==="sin-tienda") {
      await panel.getByText("Sin tienda pública",{exact:true}).waitFor();
    } else assert.equal(await panel.locator("[data-shop]").count(),0);
    assert.equal(await link.count(),0);
  }
  await find("activa");
  await link.waitFor();
  await env.withSecurityRulesDisabled(async c => {
    await updateDoc(doc(c.firestore(),"shops",prefix+"activa"),{published:false});
  });
  await panel.click("#refresh");
  await panel.getByText("Sin tienda pública",{exact:true}).waitFor();
  assert.equal(await link.count(),0);
  await panel.click("#logout");
  await panel.locator("#login").waitFor();
  assert.equal(await panel.locator("#list article").count(),0);
  assert(!errors.length);
  console.log("PASS admin public shop, popup, mobile, drafts, missing, blocked, expired, refresh and logout");
}

async function run() {
  await setup();
  if (process.env.BACKUP_TESTS) return require("./copias-ui.cjs")({env,page,open,state,loaded,sell,tab,origin,errors,btn,email,pass});
  if (process.env.INCOME_TESTS) return require("./ingresos-ui.cjs")({env,page,open,state,origin,errors,btn});
  if (process.env.PAY_TESTS) return require("./cobros-ui.cjs")({env,page,open,state,loaded,tab,origin,errors,trust});
  if (process.env.POSTER_TESTS) return require("./cartel-ui.cjs")({env,page,open,state,loaded,tab,origin,errors});
  if (process.env.PRINT_TESTS && !process.env.STALL_TESTS) return require("./imprimibles-ui.cjs").shop({env,page,open,state,loaded,tab,origin,errors,sell,trust});
  if (process.env.DIRECT_TESTS) return require("./foto-directa-ui.cjs")({env,page,open,state,loaded,tab,origin,errors});
  if (process.env.SALE_TESTS) return require('./ventas-ui.cjs')({env,page,open,state,loaded,tab,errors});
  if (process.env.NIGHT_TESTS && !process.env.STALL_TESTS) return require("./nocturnas-ui.cjs").fair({page,open,state,loaded,tab,sell,trust,errors});
  if (process.env.FAIR_TESTS) return require('./ferias-ui.cjs')({page,open,state,loaded,tab,btn,sell,trust,errors});
  if (process.env.STALL_TESTS) return require('./puestos-ui.cjs')({env,page,open,state,loaded,ready,tab,btn,origin,email,pass,errors});
  if (process.env.PHOTO_TESTS) return require("./tienda-ui.cjs")({env,page,open,state,loaded,tab,origin,errors});
  if (process.env.ARCHIVE_TESTS) return require("./archivo-ui.cjs")({env,page,open,state,btn,origin,errors});
  if (process.env.SHOP_TESTS) return adminShopTests();
  if (process.env.PROMO_TESTS) return require('./promos-ui.cjs')({env,page,open,state,loaded,tab,btn,origin,email,pass,errors});
  if (process.env.PLAN_TESTS) return planTests();
  if (process.env.FREE_TESTS) return freePlanTests();
  const a = await page();
  await open(a, true);
  await contactTests(a);
  await helpTests(a);
  const uid = (await state(a)).uid;
  const root = "businesses/" + uid;
  const db = env.authenticatedContext(uid, { email, email_verified: true }).firestore();
  const ref = doc(db, root);
  assert.equal((await state(a)).split, !process.env.LEGACY);
  await a.fill("#welcome-name", "Tienda de prueba");
  await a.click("#form button.primary");
  await loaded(a);
  await tab(a, "Productos");
  await a.fill("#name", "Pines");
  await a.fill("#price", "1000");
  await a.fill("#stock", "7");
  await a.click("#form button.primary");
  await loaded(a);
  const p = (await state(a)).db.products[0];
  assert.equal(p.stock, 7);
  await tab(a, "Stock");
  await a.fill(".stock-entry input", "6");
  await a.click("#bulk-save");
  await loaded(a);
  assert.equal((await state(a)).db.products[0].stock, 6);
  await tab(a, "Mi tienda online");
  await a.fill("#shop-phone", "5491100000000");
  await a.check("#shop-published");
  await a.check("#shop-stock");
  await a.click("#form button.primary");
  await btn(a, "Aceptar").click();
  await sell(a, p.id);
  assert.equal((await state(a)).db.products[0].stock, 5);
  await tab(a, "Gastos");
  await a.locator("#expense-type").selectOption({ index: 1 });
  await a.fill("#amount", "100");
  await a.click("#form button.primary");
  await loaded(a);
  if (process.env.LEGACY) {
    const legacy = (await getDoc(ref)).data();
    assert.equal(legacy.schemaVersion, undefined);
    assert.equal(legacy.state.expenses.length, 1);
    assert.equal(legacy.state.sales.length, 1);
  } else assert.equal((await getDocs(collection(ref, "expenses"))).size, 1);
  const publicPage = await page();
  await publicPage.goto(origin + "/tienda.html?local=" + uid);
  assert.equal(await publicPage.locator("a.wa-contact").count(),0);
  await tab(publicPage, "Agregar al pedido");
  await publicPage.reload();
  await publicPage.locator(".cartrow").waitFor();
  assert((await publicPage.locator(".cartrow").textContent()).includes("Pines"));
  console.log("PASS registration, shop, persistent cart, inventory, expenses, sale");
  await tab(a, "Productos");
  await tab(a, "Ver detalles");
  await a.click("[data-trash]");
  await tab(a, "Cancelar");
  assert(!(await state(a)).db.products[0].trashed);
  await a.click("[data-trash]");
  await tab(a, "Aceptar");
  await a.locator("#trash").waitFor();
  await loaded(a);
  assert((await state(a)).db.products[0].trashed);
  await a.locator("#trash summary").click();
  await a.click("[data-restore]");
  await tab(a, "Aceptar");
  await a.locator("[data-trash]").waitFor();
  await loaded(a);
  assert(!(await state(a)).db.products[0].trashed);
  await quickTests(a, publicPage, p.id);
  if (process.env.LEGACY) {
    await a.reload();
    await loaded(a);
    assert.equal((await state(a)).db.products.find((x) => x.id === p.id).stock, 2);
    assert(!(await state(a)).split);
    const untracked = (await state(a)).db.products.find((x) => x.trackStock === false);
    await tab(a, "Productos");
    await a.click('[data-edit="' + untracked.id + '"]');
    await a.check("#track-stock");
    await a.click("#form button.primary");
    await loaded(a);
    await tab(a, "Vender");
    await tab(a, "Venta rápida");
    await a.fill("#quick-qty", "2");
    await a.click("[data-quick-id]");
    await tab(a, "Entendido");
    await a.locator(".quick-toast").waitFor();
    assert.equal(await a.locator("[data-quick-id]").count(), 0);
    assert.equal((await state(a)).db.sales.at(-1).qty, 2);
    console.log("PASS quick sale of last units in catalog");
    console.log(
      "PASS previous rules, existing trial, sale, shop, cart, expense, trash restore, reload",
    );
    return;
  }
  const product = {
    id: "simple",
    name: "Único",
    stock: 1,
    cost: 0,
    price: 10000,
    extra: 0,
    cat: "General",
  };
  const variant = {
    ...product,
    id: "var",
    name: "Pañuelo",
    mode: "variants",
    axis: "Tamaño",
    stock: 6,
    options: [
      { id: "ch", label: "Chico", stock: 1, size: 1, price: 1000, cost: 10, extra: 0 },
      { id: "gr", label: "Grande", size: 1, stock: 5, price: 2000, cost: 15, extra: 0 },
    ],
  };
  const packs = {
    ...product,
    id: "packs",
    name: "Calcos",
    stock: 10,
    mode: "packs",
    axis: "Cantidad",
    options: [{ id: "x5", label: "5 un", size: 5, price: 1500 }],
  };
  const old = {
    revision: 22,
    state: {
      name: "Anterior",
      event: "Feria",
      products: [product, variant, packs],
      expenses: [{ id: "e1", date: "2026-01-01", amount: 100, category: "Otros", name: "Prueba" }],
      sales: Array.from({ length: 306 }, (_, i) => ({
        id: "old" + i,
        pid: "simple",
        qty: 1,
        price: 12000,
        cost: 2000,
        date: "2026-01-01",
        event: "Feria",
        name: "Único",
        pay: "Efectivo",
      })),
    },
  };
  await env.withSecurityRulesDisabled(async (c) => {
    const admin = c.firestore();
    await setDoc(doc(admin, root), old);
    for (const group of ["products", "sales", "expenses"]) {
      const rows = await getDocs(collection(admin, root + "/" + group));
      const { deleteDoc } = require("firebase/firestore");
      for (const row of rows.docs) await deleteDoc(row.ref);
    }
    await setDoc(doc(admin, "shops", uid), {
      published: true,
      phone: "5491100000000",
      name: old.state.name,
      description: "tienda",
      delivery: "",
      showStock: true,
      color: "#008877",
      selected: ["simple", "var", "packs"],
      products: [product, variant, packs].map(({ id, name, stock, price }) => ({
        id,
        name,
        stock,
        price,
      })),
    });
  });
  current = a;
  await a.reload();
  await loaded(a);
  assert((await state(a)).split, "migration");
  assert.deepEqual((await state(a)).db, old.state);
  assert.deepEqual((await getDoc(doc(ref, "migration", "v1"))).data(), old);
  await a.reload();
  await loaded(a);
  assert.deepEqual((await state(a)).db, old.state);
  console.log("PASS migration, >300 records, original backup, reload");
  const b = await page();
  await open(b);
  for (const t of [a, b]) await trust(t);
  await tab(a, "Vender");
  await tab(a, "Venta rápida");
  await a.click('[data-quick-id="packs"]');
  await tab(a, "Cancelar");
  assert.equal((await state(a)).db.sales.length, 306);
  await a.click('[data-quick-id="packs"]');
  await a.locator(".quick-options button").filter({ hasText: "5 un" }).click();
  await a.locator(".quick-toast").waitFor();
  await loaded(a);
  assert.equal((await state(a)).db.products[2].stock, 5);
  for (const t of [a, b]) {
    await t.context().setOffline(true);
    await t.waitForFunction(() => !navigator.onLine);
    if (t === a) {
      await t.click('[data-quick-id="var"]');
      await t.locator(".quick-options button").filter({ hasText: "Chico" }).click();
      await tab(t, "Entendido");
      await loaded(t);
      await tab(t, "Venta completa");
    } else await sell(t, "var", "Chico");
    await sell(t, "simple");
    assert.equal((await state(t)).pending, 2);
    await t.goto(origin + "/?from=qr");
    await loaded(t);
    assert.equal((await state(t)).pending, 2);
    assert.equal((await state(t)).db.products[0].stock, 0);
    console.log("PASS offline variant, simple, reload");
  }
  await Promise.all([a, b].map((t) => t.context().setOffline(false)));
  for (const t of [a, b]) {
    current = t;
    await t.waitForFunction(() => getAppState().pending === 0 && !getAppState().loading, null, {
      timeout: 22000,
    });
    await tab(t, "Actualizar");
    await loaded(t);
  }
  await tab(a, "Actualizar");
  await loaded(a);
  const final = await state(a);
  assert.equal(final.db.sales.length, 311);
  assert.deepEqual(
    final.db.products.map((p) => p.stock),
    [-1, 4, 5],
  );
  assert.deepEqual(
    final.db.products[1].options.map((o) => o.stock),
    [-1, 5],
  );
  await tab(a, "Inicio");
  assert((await a.locator(".shortages").textContent()).includes("Falta 1 unidad"));
  const publicData = (await getDoc(doc(db, "shops", uid))).data();
  assert.deepEqual(
    publicData.products.map((p) => p.stock),
    [0, 5, 5],
  );
  assert(!JSON.stringify(publicData).includes('"cost"'));
  await tab(b, "Actualizar");
  await loaded(b);
  assert.equal((await state(b)).db.sales.length, 311);
  console.log(
    "PASS simultaneous sync, both sales per device, no duplicates, shortages, packs, public inventory",
  );
  const repeated = await a.evaluate(async () => {
    const { doc, getFirestore } = await import("./firebase-firestore.js"),
      { commitTicket } = await import("./datos.js"),
      { updateCatalog } = await import("./tienda.js");
    const { uid, db } = getAppState(),
      ref = doc(getFirestore(), "businesses", uid);
    const sale = db.sales.at(-1);
    return await commitTicket(ref, [sale], true, updateCatalog);
  });
  assert(repeated.duplicate);
  assert.equal((await getDoc(ref)).data().saleCount, 311);
  assert.equal((await getDoc(doc(ref, "products", "simple"))).data().stock, -1);
  console.log("PASS retry of already-accepted sale");
  await a.evaluate(async () => {
    const { doc, getFirestore } = await import("./firebase-firestore.js"),
      { commitTicket, checkSize } = await import("./datos.js"),
      { updateCatalog, publicShop } = await import("./tienda.js");
    const { uid, db } = getAppState(),
      ref = doc(getFirestore(), "businesses", uid);
    const base = {
      qty: 1,
      price: 2000,
      cost: 1,
      pay: "Efectivo",
      date: "2026-01-01",
      event: "Test",
      ticket: crypto.randomUUID(),
    };
    const line = {
      ...base,
      id: crypto.randomUUID(),
      pid: "simple",
      name: "Único",
      modeAtSale: "simple",
    };
    let noStock = false;
    try {
      await commitTicket(ref, [line], false, updateCatalog);
    } catch (e) {
      noStock = e.message === "stock";
    }
    if (!noStock) throw Error("online oversale");
    const variant = {
      ...line,
      id: crypto.randomUUID(),
      name: "Pañuelo",
      pid: "var",
      optionId: "gr",
      modeAtSale: "variants",
      packSize: 1,
    };
    const pack = {
      ...line,
      id: crypto.randomUUID(),
      name: "Calcos",
      pid: "packs",
      optionId: "x5",
      modeAtSale: "packs",
      packSize: 5,
    };
    await commitTicket(
      ref,
      [variant, { ...variant, id: crypto.randomUUID() }, pack],
      false,
      updateCatalog,
    );
    const photo = publicShop(
      { selected: ["simple"], showStock: true },
      { name: "Test", products: [{ ...db.products[0], photo: { id: "abc" }, publicPhotoId: "abc" }] },
      true,
    ).products[0];
    if (photo.photoVersion !== "abc" || "cost" in photo) throw Error("photo");
    if (!checkSize("é".repeat(350 * 1024)) || checkSize("a".repeat(680 * 1024)))
      throw Error("size warning");
    try {
      checkSize("a".repeat(970 * 1024));
      throw Error("no size block");
    } catch (e) {
      if (e.message !== "size") throw e;
    }
  });
  await b.waitForFunction(() =>
    document.querySelector("#sync-status").textContent.includes("otro dispositivo"),
  );
  await tab(b, "Actualizar");
  await loaded(b);
  const result = (await state(b)).db;
  assert.equal(result.sales.length, 314);
  assert.equal(result.products[1].options[1].stock, 3);
  assert.equal(result.products[2].stock, 0);
  console.log(
    "PASS online oversale denied, combined cart with repeated variant, incremental history, remote notice, photo version, UTF-8 size limits",
  );
  await env.withSecurityRulesDisabled(async (c) =>
    updateDoc(doc(c.firestore(), "subscriptions", uid), { blocked: true }),
  );
  await a.locator("#locked-backup").waitFor();
  await a.context().setOffline(true);
  await a.reload();
  await loaded(a);
  await a.locator("#locked-backup").waitFor();
  assert(!(await a.locator("#product").count()));
  console.log("PASS subscription blocked, then offline");
  assert(!errors.length);
}
run()
  .catch(async (e) => {
    console.error(e);
    if (current) {
      console.error(
        (
          await current
            .locator("body")
            .innerText()
            .catch(() => "")
        ).slice(0, 850),
      );
      console.error(
        await current
          .evaluate(() => {
            const s = window.getAppState?.();
            if (s) delete s.db;
            return s;
          })
          .catch(() => {}),
      );
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    await env?.cleanup();
    server.close();
  });
