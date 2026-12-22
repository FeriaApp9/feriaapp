const {initializeTestEnvironment, assertFails, assertSucceeds} = require("@firebase/rules-unit-testing");
const {doc, collection, query, where, getDocs, getDoc, updateDoc, setDoc, deleteDoc, serverTimestamp, Timestamp} = require("firebase/firestore");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

async function run() {
  const env = await initializeTestEnvironment({
    projectId:"demo-feria",
    firestore:{host:"127.0.0.1", port:8790, rules:fs.readFileSync(path.join(__dirname,"../firestore.rules"),"utf8")}
  });
  try {
    const uid = "dueño-" + Date.now(), email = "ana@example.org", stall = randomUUID();
    const login = (name, mail, verified=true) =>
      env.authenticatedContext(name,{email:mail,email_verified:verified}).firestore();
    const owner = login(uid,"owner@example.org"), seller = login("seller",email);
    const outsider = login("outsider","otro@example.org");
    const root = db => doc(db,"businesses",uid);
    const stand = db => doc(root(db),"stalls",stall);
    const receipt = (db,id=randomUUID()) => doc(root(db),"staffOrders",id);
    const edit = changes => env.withSecurityRulesDisabled(c =>
      updateDoc(doc(c.firestore(),"subscriptions",uid),changes));
    const choice = {price:10000,label:"Par",size:2};
    const entry = {name:"Pines",cat:"Accesorios",mode:"packs",axis:"Pack",choices:{par:choice}};
    const data = {employee:"Ana", name:"Playa", email, selected:["p"], enabled:true, version:randomUUID(), menu:{p:entry}};
    const order = {seller:"seller",stall,employee:"Ana",stallName:data.name,pid:"p",name:entry.name,cat:entry.cat,
      mode:entry.mode,option:"par",choice,qty:1,pay:"QR",date:"2026-12-13",pending:true,received:serverTimestamp()};
    await setDoc(doc(owner,"subscriptions",uid),{plan:"gratis",createdAt:serverTimestamp()});
    await setDoc(root(owner),{schemaVersion:2,state:{name:"Demo",event:"Playa",products:[{id:"p"}]},revision:1,saleCount:0,expenseCount:0});
    await assertFails(setDoc(stand(owner),data));
    await edit({plan:"emprendedor"});
    const invitation = doc(root(owner),"stalls",randomUUID());
    await assertFails(setDoc(invitation,{...data,inviteAt:Timestamp.fromMillis(10)}));
    await assertSucceeds(setDoc(invitation,{...data,inviteAt:serverTimestamp()}));
    const sent = (await getDoc(invitation)).data().inviteAt;
    await assertFails(updateDoc(invitation,{inviteAt:serverTimestamp()}));
    await assertFails(updateDoc(invitation,{inviteAt:null}));
    await assertFails(updateDoc(doc(seller,invitation.path),{email:"other@example.org",inviteAt:serverTimestamp()}));
    await assertSucceeds(updateDoc(invitation,{menu:{},version:randomUUID()}));
    assert(sent.isEqual((await getDoc(invitation)).data().inviteAt));
    await assertFails(updateDoc(invitation,{email:"other@example.org",inviteAt:sent}));
    await assertSucceeds(updateDoc(invitation,{email:"other@example.org",inviteAt:serverTimestamp()}));
    await assertFails(getDoc(doc(seller,invitation.path)));
    await assertSucceeds(updateDoc(invitation,{enabled:false}));
    await assertFails(updateDoc(invitation,{email,inviteAt:serverTimestamp()}));
    await assertSucceeds(updateDoc(invitation,{email,inviteAt:null}));
    await assertSucceeds(updateDoc(invitation,{enabled:true,inviteAt:serverTimestamp()}));
    await assertSucceeds(updateDoc(invitation,{enabled:false}));
    await assertFails(updateDoc(invitation,{enabled:true,inviteAt:serverTimestamp()}));
    await assertSucceeds(updateDoc(invitation,{enabled:true}));
    console.log("PASS invitation is stamped only on creation and reassignment, including paused stalls");
    await assertSucceeds(setDoc(stand(owner),data));
    await assertFails(updateDoc(stand(owner),{inviteAt:serverTimestamp()}));
    await assertSucceeds(getDoc(stand(seller)));
    await assertSucceeds(getDoc(stand(login("case","ANA@example.org"))));
    for (const other of [env.unauthenticatedContext().firestore(), outsider,login("seller",email,false)]) {
      await assertFails(getDoc(stand(other)));
      await assertFails(setDoc(receipt(other),{...order,seller:other===outsider?"outsider":"seller"}));
    }
    await assertFails(getDoc(root(seller)));
    await assertFails(getDoc(doc(seller,"subscriptions",uid)));
    for (const key of ["products","sales","expenses","stalls","staffOrders","migration"]) {
      await assertFails(getDocs(collection(root(seller),key)));
      await assertFails(getDoc(doc(root(seller),key,"p")));
      await assertFails(setDoc(doc(root(seller),key,"p"),{item:{id:"p"},position:0}));
    }
    await assertFails(updateDoc(root(seller),{revision:2}));
    await assertFails(updateDoc(stand(seller),{enabled:false}));
    await assertFails(deleteDoc(stand(seller)));
    console.log("PASS stall requires verified, assigned email and isolates the private business");
    for (const changes of [{qty:0},{qty:-1},{qty:1.5},{qty:100000},{pay:"Otro"},{name:"Falso"},{pid:"oculto"},
      {stall:randomUUID()},{option:"otro"},{choice:{...choice,price:1}},{choice:{...choice,size:1}},
      {seller:"other"},{employee:"Otro"},{stallName:"Otro"},{cost:55},{stock:1},{pending:false},{received:Timestamp.now()},
      {date:"hoy"},{mode:"simple"},{time:"24:00:00"},{time:"12:60:00"},{time:"02:00:61"},
      {time:"9:45"},{time:0},{time:null},{time:"<b>hora</b>"},{receivedAt:12345}]) {
      await assertFails(setDoc(receipt(seller),{...order,...changes}));
    }
    const id = randomUUID();
    await assertSucceeds(setDoc(receipt(seller,id),{...order,time:"23:59:59"}));
    const stamped = (await getDoc(receipt(owner,id))).data();
    assert.equal(stamped.time,"23:59:59");
    assert(stamped.received.toMillis() > 0);
    await assertFails(updateDoc(receipt(seller,id),{time:"12:00:00"}));
    await assertFails(updateDoc(receipt(owner,id),{time:"12:00:00"}));
    await assertFails(setDoc(receipt(seller,id),order));
    await assertSucceeds(getDoc(receipt(seller,id)));
    const receipts = (db, who="seller", standId=stall) => getDocs(query(collection(root(db),"staffOrders"),
      where("seller","==",who),where("stall","==",standId),where("date","==",order.date)));
    assert.equal((await assertSucceeds(receipts(seller))).size,1);
    await assertFails(receipts(outsider));
    await assertFails(receipts(login("seller",email,false)));
    await assertFails(receipts(seller,"outsider"));
    await assertFails(receipts(seller,"seller",randomUUID()));
    await assertFails(getDocs(query(collection(root(seller),"staffOrders"),where("seller","==","seller"))));
    await assertFails(getDocs(query(collection(root(seller),"staffOrders"),where("stall","==",stall))));
    console.log("PASS seller reads only own receipts of an assigned stall");
    await assertFails(getDoc(receipt(outsider,id)));
    await assertFails(updateDoc(receipt(seller,id),{pending:false}));
    await assertFails(updateDoc(receipt(owner,id),{pending:false}));
    await assertFails(deleteDoc(receipt(seller,id)));
    await assertSucceeds(updateDoc(stand(owner),{enabled:false}));
    await assertFails(receipts(seller));
    await assertFails(getDoc(receipt(seller,id)));
    await assertFails(getDoc(stand(seller)));
    await assertFails(setDoc(receipt(seller),order));
    await assertSucceeds(updateDoc(stand(owner),{enabled:true}));
    for (const fields of [{plan:"basico"},{plan:"profesional",blocked:true},{blocked:false,paidUntil:Timestamp.fromMillis(1)}]) {
      await edit(fields);
      await assertFails(receipts(seller));
      await assertFails(getDoc(stand(seller)));
      await assertFails(setDoc(receipt(seller),order));
      await assertSucceeds(getDoc(receipt(owner,id)));
    }
    await edit({paidUntil:Timestamp.fromMillis(Date.now()+86400000)});
    await assertSucceeds(setDoc(receipt(seller),order)); // Cola guardada antes de incorporar la hora.
    await assertSucceeds(setDoc(receipt(seller),{...order,time:"00:00:00"}));
    console.log("PASS clock format, immutable receipt time, server timestamp and legacy offline orders");
    await assertSucceeds(updateDoc(stand(owner),{cutoff:"04:00"}));
    await assertFails(updateDoc(stand(seller),{cutoff:"05:00"}));
    for (const cutoff of ["00:00","04:60","12:00",true,3]) await assertFails(updateDoc(stand(owner),{cutoff}));
    const night = {...order,date:"2026-12-31",time:"02:15:00",calendarDate:"2027-01-01"};
    await assertSucceeds(setDoc(receipt(seller),night));
    await assertSucceeds(setDoc(receipt(seller),{...night,date:"2028-02-29",calendarDate:"2028-03-01"}));
    for (const calendarDate of ["hoy","2026-12-31","2027-01-02",null]) {
      await assertFails(setDoc(receipt(seller),{...night,calendarDate}));
    }
    await assertFails(setDoc(receipt(seller),{...night,time:"13:15:00"}));
    await assertFails(setDoc(receipt(seller),{...order,calendarDate:"2026-12-14"}));
    console.log("PASS night cutoff private to owner, next calendar day only and midnight times");
    await updateDoc(stand(owner),{email:"otro@example.org"});
    await assertFails(receipts(seller));
    await assertFails(receipts(outsider));
    assert.equal((await assertSucceeds(receipts(outsider,"outsider"))).size,0);
    await assertFails(getDoc(stand(seller)));
    await assertFails(setDoc(receipt(seller),order));
    console.log("PASS prices, quantities, attribution, replay, suspension, plan and reassignment");
  } finally { await env.cleanup(); }
}
run().catch(e => { console.error(e); process.exitCode=1; });
