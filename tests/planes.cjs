// Only synthetic accounts on a local emulator. Never connect to the live store.
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { doc, collection, getDoc, updateDoc, setDoc, deleteField, serverTimestamp, Timestamp, runTransaction } = require("firebase/firestore");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const stamp = Date.now();

function header(count, revision = 1) {
  const products = Array.from({length: count}, (_, index) => ({id: "id" + index}));
  return {schemaVersion: 2, revision, saleCount: 0, expenseCount: 0, state: {name: "Demo", event: "Feria", products}};
}

async function run() {
  const env = await initializeTestEnvironment({
    projectId: "demo-feria",
    firestore: {host: "127.0.0.1", port: 8790, rules: fs.readFileSync(path.join(__dirname, "../firestore.rules"), "utf8")}
  });
  try {
    const operator = "operator" + stamp;
    const admin = env.authenticatedContext(operator).firestore();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), "admins", operator), {enabled: true}));
    const nobody = env.unauthenticatedContext().firestore();
    {
      const uid = "migrated"+stamp;
      const app = env.authenticatedContext(uid).firestore();
      const root = doc(app,"businesses",uid), sub=doc(app,"subscriptions",uid);
      const until = Timestamp.fromMillis(Date.now()+86400000);
      await assertFails(setDoc(sub,{createdAt:serverTimestamp(),plan:"gratis",trialUntil:until}));
      await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),"subscriptions",uid),{plan:"gratis",createdAt:serverTimestamp(),trialUntil:until}));
      await assertFails(updateDoc(sub,{trialUntil:Timestamp.fromMillis(Date.now()+2*86400000)}));
      await assertSucceeds(setDoc(root,header(12)));
      const catalog={schemaVersion:2,published:true,name:"Demo",description:"",phone:"12345678",color:"#087f72",showStock:true,delivery:"",products:header(12).state.products,selected:header(12).state.products.map(p=>p.id)};
      const shop=doc(app,"shops",uid);
      await assertSucceeds(setDoc(shop,catalog));
      await env.withSecurityRulesDisabled(c=>updateDoc(doc(c.firestore(),"subscriptions",uid),{trialUntil:Timestamp.fromMillis(Date.now()-86400000)}));
      await assertSucceeds(setDoc(root,header(12,2)));
      await assertFails(setDoc(root,header(13,3)));
      await assertSucceeds(setDoc(shop,{...catalog,name:"Demo dos"}));
      await assertFails(setDoc(shop,{...catalog,products:header(13).state.products}));
      await assertSucceeds(setDoc(root,header(10,3)));
      await assertFails(setDoc(root,header(11,4)));
      console.log("PASS grace period, protected cutoff, retained catalog, shop and subsequent free quota");
    }
    for (const [plan, limit] of [["gratis", 10], ["basico", 100], ["emprendedor", 200], ["profesional", 1000], [null, 1000]]) {
      const uid = (plan || "legacy") + stamp;
      const email = uid + "@example.org";
      const db = env.authenticatedContext(uid, {email}).firestore();
      const ownerSub = doc(db, "subscriptions", uid);
      const adminSub = doc(admin, "subscriptions", uid);
      const root = doc(db, "businesses", uid);
      await assertFails(setDoc(ownerSub, {createdAt:serverTimestamp(), plan:"profesional"}));
      await assertFails(setDoc(ownerSub, {createdAt:serverTimestamp()}));
      await assertFails(setDoc(ownerSub, {createdAt:serverTimestamp(),plan:"gratis",bonusDays:300}));
      if (plan) await assertSucceeds(setDoc(ownerSub, {plan:"gratis",createdAt:serverTimestamp()}));
      else await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),"subscriptions",uid),{createdAt:serverTimestamp()}));
      await assertFails(updateDoc(ownerSub, {email,name:"Test",lastSeenAt:serverTimestamp(),bonusDays:10}));
      await assertFails(updateDoc(doc(nobody, "subscriptions", uid), {plan:"basico"}));
      await assertFails(updateDoc(ownerSub, {email, name:"Test", lastSeenAt:serverTimestamp(), plan:"profesional"}));
      await assertFails(updateDoc(adminSub, {plan:"irrestricto"}));
      await assertFails(updateDoc(adminSub, {plan:null}));
      await assertFails(updateDoc(adminSub, {plan:"basico", limit:800}));
      await assertFails(getDoc(doc(admin, "businesses", uid)));
      if (plan) {
        await assertSucceeds(updateDoc(adminSub, {plan}));
        await assertFails(updateDoc(adminSub, {plan:deleteField()}));
        await assertFails(updateDoc(ownerSub, {email, name:"Test", lastSeenAt:serverTimestamp(), plan:deleteField()}));
        await assertFails(updateDoc(ownerSub, {email, name:"Test", lastSeenAt:serverTimestamp(), plan:plan==="basico"?"emprendedor":"basico"}));
      }
      await assertSucceeds(updateDoc(ownerSub, {email, name:"Test", lastSeenAt:serverTimestamp()}));
      await assertFails(setDoc(root, header(limit+1)));
      await assertSucceeds(setDoc(root, header(limit)));
      await assertFails(setDoc(root, header(limit+1,2)));
      await assertSucceeds(setDoc(root, header(limit,2)));
      if (plan === "gratis") {
        await env.withSecurityRulesDisabled(c=>updateDoc(doc(c.firestore(),"subscriptions",uid),{createdAt:Timestamp.fromMillis(Date.now()-366*86400000)}));
        await assertSucceeds(setDoc(root,header(10,3)));
        const shop=doc(db,"shops",uid);
        const catalog={schemaVersion:2,published:true,name:"Demo",description:"",phone:"12345678",color:"#087f72",showStock:true,delivery:"",products:header(10).state.products,selected:header(10).state.products.map(p=>p.id)};
        await assertFails(setDoc(shop,{...catalog,products:header(11).state.products}));
        await assertSucceeds(setDoc(shop,catalog));
        await assertSucceeds(getDoc(doc(nobody,"shops",uid)));
        await assertSucceeds(updateDoc(adminSub,{blocked:true}));
        await assertFails(getDoc(doc(nobody,"shops",uid)));
        await assertFails(setDoc(root,header(10,4)));
        await assertSucceeds(updateDoc(adminSub,{blocked:false,plan:"basico",paidUntil:Timestamp.fromMillis(Date.now()+86400000)}));
        await assertSucceeds(setDoc(root,header(11,4)));
        await assertFails(updateDoc(adminSub,{plan:"gratis"}));
      }
      if (plan === "emprendedor") {
        await assertSucceeds(updateDoc(adminSub, {plan:"basico"}));
        const over = header(limit,3);
        over.state.products.reverse();
        await assertSucceeds(setDoc(root, over));
        await assertFails(setDoc(root, header(limit+1,4)));
        const swap = header(limit,4);
        swap.state.products[0] = {id: "other"};
        await assertFails(setDoc(root, swap));
        await assertSucceeds(runTransaction(db, async tx => {
          tx.set(doc(root, "sales", "demo"), {item:{id:"demo"}, position:0});
          tx.update(root, {saleCount:1, revision:4});
        }));
        const until=Timestamp.fromMillis(Date.now()+60*86400000);
        const receipt=doc(collection(admin,"adminPayments"));
        const changes={paidUntil:until,lastPaymentAt:serverTimestamp(),blocked:false};
        await assertFails(updateDoc(adminSub,changes));
        await assertSucceeds(runTransaction(admin,async tx=>{
          tx.update(adminSub,{...changes,lastReceiptId:receipt.id});
          tx.set(receipt,{uid,plan:"basico",first:true,days:60,amountCents:3000000,paidAt:serverTimestamp(),until});
        }));
        assert.equal((await getDoc(ownerSub)).data().plan, "basico");
        await assertSucceeds(updateDoc(adminSub, {blocked:true}));
        const before = (await getDoc(ownerSub)).data();
        await assertSucceeds(updateDoc(adminSub, {plan:"profesional"}));
        assert.deepEqual((await getDoc(ownerSub)).data(), {...before, plan:"profesional"});
        await assertFails(updateDoc(root, {revision:5}));
        await assertSucceeds(updateDoc(adminSub, {blocked:false}));
        await assertSucceeds(setDoc(root, {...header(201,5), saleCount:1}));
      }
      console.log("PASS subscription boundary", plan, limit);
    }
    const uid = "existing" + stamp;
    const legacy = env.authenticatedContext(uid).firestore();
    const root = doc(legacy,"businesses",uid);
    const old = {revision:1, state:{...header(101).state, sales:[], expenses:[]}};
    await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),"subscriptions",uid),{createdAt:serverTimestamp()}));
    await setDoc(root, old);
    await updateDoc(doc(admin,"subscriptions",uid), {plan:"basico"});
    await assertFails(updateDoc(root, {revision:2,"state.products":header(102).state.products}));
    await assertSucceeds(runTransaction(legacy, async tx => {
      tx.set(doc(root,"migration","v1"),old);
      tx.set(root,header(101,2));
    }));
    assert.deepEqual((await getDoc(doc(root,"migration","v1"))).data(), old);
    console.log("PASS assignment before migration, access isolation, downgrade, edits, sales and renewal");
  } finally {
    await env.cleanup();
  }
}
run().catch(e => {console.error(e);process.exitCode = 1});
