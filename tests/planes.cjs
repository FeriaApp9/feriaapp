// Only synthetic accounts on a local emulator. Never connect to the live store.
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { doc, getDoc, updateDoc, setDoc, deleteField, serverTimestamp, Timestamp, runTransaction } = require("firebase/firestore");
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
    for (const [plan, limit] of [["basico", 100], ["emprendedor", 200], ["profesional", 1000], [null, 1000]]) {
      const uid = (plan || "legacy") + stamp;
      const email = uid + "@example.org";
      const db = env.authenticatedContext(uid, {email}).firestore();
      const ownerSub = doc(db, "subscriptions", uid);
      const adminSub = doc(admin, "subscriptions", uid);
      const root = doc(db, "businesses", uid);
      await assertFails(setDoc(ownerSub, {createdAt:serverTimestamp(), plan:"profesional"}));
      await assertSucceeds(setDoc(ownerSub, {createdAt:serverTimestamp()}));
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
        await assertSucceeds(updateDoc(adminSub, {paidUntil: Timestamp.fromMillis(Date.now()+86400000),lastPaymentAt:serverTimestamp(),blocked:false}));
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
    await setDoc(doc(legacy,"subscriptions",uid), {createdAt:serverTimestamp()});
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
