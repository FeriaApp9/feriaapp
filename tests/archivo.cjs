const {initializeTestEnvironment,assertFails,assertSucceeds}=require("@firebase/rules-unit-testing");
const {getDoc,doc,setDoc,deleteDoc,updateDoc,serverTimestamp,collection,getDocs}=require("firebase/firestore");
const fs=require("node:fs");
(async()=>{
  const env=await initializeTestEnvironment({projectId:"demo-feria",firestore:{host:"127.0.0.1",port:8790,rules:fs.readFileSync("../firestore.rules","utf8")}});
  try {
    const id="demo-"+Date.now(), adminId="manager-"+Date.now();
    const admin=env.authenticatedContext(adminId).firestore();
    const owner=env.authenticatedContext(id,{email:"prueba@example.org"}).firestore();
    const archive=db=>doc(db,"adminArchives",id);
    const lock=db=>doc(db,"deletionLocks",id);
    const sub=db=>doc(db,"subscriptions",id);
    const data={by:adminId,at:serverTimestamp()};
    await env.withSecurityRulesDisabled(async c=>setDoc(doc(c.firestore(),"admins",adminId),{enabled:true}));
    await setDoc(sub(owner),{plan:"gratis",createdAt:serverTimestamp()});
    await assertFails(setDoc(archive(owner),data));
    await assertFails(getDoc(archive(owner)));
    await assertFails(getDocs(collection(owner,"adminArchives")));
    await assertFails(setDoc(archive(admin),{...data,by:id}));
    await assertSucceeds(setDoc(archive(admin),data));
    await assertSucceeds(getDoc(archive(admin)));
    await assertFails(deleteDoc(archive(owner)));
    await assertSucceeds(deleteDoc(archive(admin)));
    await assertSucceeds(updateDoc(sub(admin),{blocked:true}));
    await assertSucceeds(updateDoc(sub(admin),{blocked:false}));
    await assertFails(setDoc(lock(admin),{phase:"running"}));
    await assertFails(setDoc(lock(owner),{phase:"running"}));
    await env.withSecurityRulesDisabled(c=>setDoc(lock(c.firestore()),{phase:"running"}));
    await assertSucceeds(getDoc(lock(admin)));
    await assertFails(updateDoc(sub(admin),{blocked:false}));
    await assertFails(updateDoc(sub(owner),{email:"prueba@example.org",name:"Tienda",lastSeenAt:serverTimestamp()}));
    await assertFails(setDoc(archive(admin),data));
    await assertFails(setDoc(doc(owner,"businesses",id),{state:{name:"Demo",products:[],expenses:[],sales:[],event:"Lugar"},revision:1}));
    await env.withSecurityRulesDisabled(c=>deleteDoc(sub(c.firestore())));
    await assertFails(setDoc(sub(owner),{plan:"gratis",createdAt:serverTimestamp()}));
    console.log("PASS archivo reversible solo para administración y protección del borrado");
  }finally{await env.cleanup()}
})().catch(e=>{console.error(e);process.exitCode=1});
