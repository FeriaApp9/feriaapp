const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const {
  doc,
  getDoc,
  collection,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  Timestamp,
  serverTimestamp,
  runTransaction,
} = require("firebase/firestore");
const fs = require("fs");
const path = require("node:path").resolve(__dirname, "..");
const assert = require("node:assert/strict");
(async () => {
  const proj = "demo-feria";
  const env = await initializeTestEnvironment({
    projectId: proj,
    firestore: {
      host: "127.0.0.1",
      port: 8790,
      rules: fs.readFileSync(path + "/firestore.rules", "utf8"),
    },
  });
  try {
    const uid = "user" + Date.now();
    const a = env.authenticatedContext(uid, { email: "test@test.com" }).firestore();
    const other = env.authenticatedContext("stranger").firestore(),
      guest = env.unauthenticatedContext().firestore();
    const ref = doc(a, "businesses", uid),
      sub = doc(a, "subscriptions", uid);
    await assertSucceeds(setDoc(sub, { plan:"gratis", createdAt: serverTimestamp() }));
    await assertFails(updateDoc(sub, { paidUntil: Timestamp.now() }));
    const old = {
      state: {
        name: "Test",
        event: "Centro",
        products: [{ id: "p", stock: 1 }],
        sales: [{ id: "s" }],
        expenses: [{ id: "e" }],
      },
      revision: 1,
    };
    await assertSucceeds(setDoc(ref, old));
    await assertFails(updateDoc(ref, { "state.products": Array(1001).fill({ id: "p" }), revision: 2 }));
    await assertSucceeds(getDoc(doc(ref, "migration", "access")));
    await assertFails(getDoc(doc(other, "businesses", uid, "migration", "access")));
    const next = {
      schemaVersion: 2,
      revision: 2,
      saleCount: 1,
      expenseCount: 1,
      state: { name: "Test", event: "Centro", products: [{ id: "p" }] },
    };
    await assertFails(setDoc(ref, next));
    await runTransaction(a, async (tx) => {
      tx.set(doc(ref, "migration", "v1"), old);
      tx.set(doc(ref, "products", "p"), { item: { id: "p" }, position: 0, stock: 1, variants: {} });
      for (const g of ["sales", "expenses"])
        tx.set(doc(ref, g, "v1-0"), { item: old.state[g][0], position: 0 });
      tx.set(ref, next);
    });
    assert.deepEqual((await getDoc(doc(ref, "migration", "v1"))).data(), old);
    await assertFails(setDoc(ref, { ...old, revision: 3 }));
    await assertFails(updateDoc(doc(ref, "migration", "v1"), { revision: 3 }));
    for (const g of ["products", "sales", "expenses"]) {
      for (const client of [other, guest]) {
        await assertFails(getDocs(collection(client, "businesses", uid, g)));
        await assertFails(getDoc(doc(client, "businesses", uid, g, "p")));
        await assertFails(
          setDoc(doc(client, "businesses", uid, g, "p"), { item: { id: "p" }, stock: 2, variants: {} }),
        );
      }
      await assertSucceeds(getDocs(collection(ref, g)));
    }
    await assertFails(deleteDoc(doc(ref, "sales", "v1-0")));
    await assertFails(updateDoc(doc(ref, "products", "p"), { stock: 3 }));
    await assertSucceeds(
      runTransaction(a, async (tx) => {
        tx.update(doc(ref, "products", "p"), { stock: -1 });
        tx.set(doc(ref, "sales", "newId"), { item: { id: "newId" }, position: 1 });
        tx.update(ref, { revision: 3, saleCount: 2 });
      }),
    );
    await assertFails(
      runTransaction(a, async (tx) => {
        tx.set(doc(ref, "products", "other"), { item: { id: "other" }, stock: 1, variants: {} });
        tx.update(ref, { revision: 4 });
      }),
    );
    await env.withSecurityRulesDisabled(async (c) =>
      updateDoc(doc(c.firestore(), "subscriptions", uid), { blocked: true }),
    );
    await assertFails(updateDoc(ref, { revision: 4 }));
    await assertFails(
      runTransaction(a, async (tx) => {
        tx.update(doc(ref, "products", "p"), { stock: 1 });
        tx.update(ref, { revision: 4 });
      }),
    );
    console.log("PASS permissions, migration, backup, append, limits and suspend");
  } finally {
    await env.cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
