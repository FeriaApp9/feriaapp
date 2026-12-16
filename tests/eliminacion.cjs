const {initializeTestEnvironment, assertFails, assertSucceeds} = require("@firebase/rules-unit-testing");
const {doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, serverTimestamp} = require("firebase/firestore");
const fs = require("fs");
const path = require("node:path").resolve(__dirname, "..");
(async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-feria",
    firestore: {host: "127.0.0.1", port: 8790, rules: fs.readFileSync(path + "/firestore.rules", "utf8")},
  });
  try {
    const uid = "titular" + Date.now(), adminUid = "admin" + Date.now();
    await env.withSecurityRulesDisabled(async c => setDoc(doc(c.firestore(), "admins", adminUid), {enabled: true}));
    const owner = env.authenticatedContext(uid, {email: "t@test.com"}).firestore();
    const stranger = env.authenticatedContext("otro", {email: "o@test.com"}).firestore();
    const admin = env.authenticatedContext(adminUid, {email: "a@test.com"}).firestore();
    const guest = env.unauthenticatedContext().firestore();
    const ref = doc(owner, "deletionRequests", uid);
    const body = {email: "t@test.com", requestedAt: serverTimestamp(), status: "pending"};

    // Crear: solo el titular, sin suscripción activa, con los campos exactos.
    await assertFails(setDoc(doc(guest, "deletionRequests", uid), body));
    await assertFails(setDoc(doc(stranger, "deletionRequests", uid), body));
    await assertFails(setDoc(ref, {...body, email: "otro@test.com"}));
    await assertFails(setDoc(ref, {...body, status: "done"}));
    await assertFails(setDoc(ref, {...body, extra: 1}));
    await assertSucceeds(setDoc(ref, body));

    // Leer: titular y admin; nadie más; el listado solo el admin.
    await assertSucceeds(getDoc(ref));
    await assertFails(getDoc(doc(stranger, "deletionRequests", uid)));
    await assertSucceeds(getDoc(doc(admin, "deletionRequests", uid)));
    await assertFails(getDocs(collection(owner, "deletionRequests")));
    await assertSucceeds(getDocs(collection(admin, "deletionRequests")));

    // Actualizar: el titular no puede marcarla como hecha; el admin sí, solo ese cambio.
    await assertFails(updateDoc(ref, {status: "done", processedAt: serverTimestamp()}));
    await assertFails(updateDoc(doc(admin, "deletionRequests", uid), {status: "done"}));
    await assertFails(updateDoc(doc(admin, "deletionRequests", uid), {status: "done", processedAt: serverTimestamp(), email: "x@test.com"}));
    await assertSucceeds(updateDoc(doc(admin, "deletionRequests", uid), {status: "done", processedAt: serverTimestamp()}));

    // Cancelar: el titular puede borrar la suya; un tercero no.
    const uid2 = uid + "b", ref2 = doc(env.authenticatedContext(uid2, {email: "b@test.com"}).firestore(), "deletionRequests", uid2);
    await assertSucceeds(setDoc(ref2, {...body, email: "b@test.com"}));
    await assertFails(deleteDoc(doc(stranger, "deletionRequests", uid2)));
    await assertSucceeds(deleteDoc(ref2));
    console.log("PASS deletionRequests");
  } finally {
    await env.cleanup();
  }
})().catch(e => { console.error(e); process.exit(1); });
