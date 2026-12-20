const {initializeTestEnvironment,assertFails,assertSucceeds}=require("@firebase/rules-unit-testing");
const {doc,setDoc,writeBatch,getDoc,serverTimestamp,Timestamp}=require("firebase/firestore");
const assert=require("node:assert/strict");
const fs=require("node:fs");

(async()=>{
  const env=await initializeTestEnvironment({projectId:"demo-feria",firestore:{
    host:"127.0.0.1",port:8790,rules:fs.readFileSync(__dirname+"/../firestore.rules","utf8")}});
  try {
    const owner=env.authenticatedContext("titular").firestore();
    const seller=env.authenticatedContext("vendedor",{email:"prueba@example.org",email_verified:true}).firestore();
    const base="businesses/titular";
    const root=doc(owner,base);
    const first=doc(root,"sales","uno"), second=doc(root,"sales","dos"), order=doc(root,"staffOrders","dos");
    const item={id:"uno",pay:"Transferencia",qty:1,price:50000};
    const seed=async (path,data)=>env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),path),data));
    const subscription={plan:"profesional",createdAt:Timestamp.now()};
    await seed("subscriptions/titular",subscription);
    await seed(base,{schemaVersion:2,state:{name:"Marca",event:"Feria",products:[]},revision:4,saleCount:2,expenseCount:1});
    await seed(first.path,{position:0,item});
    await seed(base+"/expenses/gasto",{position:0,item});
    await seed(second.path,{position:1,item:{...item,id:"dos",stallId:"puesto",seller:"vendedor"}});
    await seed(order.path,{seller:"vendedor",stall:"puesto",pending:false,pay:item.pay});
    await seed(base+"/stalls/puesto",{enabled:true,email:"prueba@example.org"});
    const correct=(pay="Efectivo",revision=5)=>({payment:{pay,at:serverTimestamp(),revision},pastPayments:[]});
    const commit=(db,target,edits,revision=5,staff=null,header={})=>{
      const batch=writeBatch(db);
      batch.update(doc(db,base),{revision,...header});
      if(target)batch.update(doc(db,target.path),edits);
      if(staff)batch.update(doc(db,order.path),staff);
      return batch.commit();
    };
    const paired={correctedPay:"Efectivo"};
    await assertSucceeds(getDoc(doc(seller,order.path)));
    await assertFails(getDoc(doc(seller,first.path)));
    await assertFails(commit(seller,second,correct(),5,paired));
    await assertFails(commit(env.authenticatedContext("otro").firestore(),first,correct()));
    await assertFails(commit(owner,doc(root,"expenses","gasto"),correct()));
    await assertFails(commit(owner,first,correct(),5,null,{saleCount:3}));
    await assertFails(commit(owner,first,correct("Falso")));
    await assertFails(commit(owner,first,correct("Transferencia")));
    await assertFails(commit(owner,first,correct("QR",6)));
    await assertFails(commit(owner,first,{...correct(),position:1}));
    await assertFails(commit(owner,first,{...correct(),item:{...item,price:0}}));
    await assertFails(commit(owner,first,{...correct(),item:{...item,pay:"QR"}}));
    await assertFails(commit(owner,first,{...correct(),payment:{pay:"QR",at:Timestamp.fromMillis(1),revision:5}}));
    await assertFails(commit(owner,second,correct()));
    await assertFails(commit(owner,null,null,5,paired));
    await assertFails(commit(owner,second,correct(),5,{correctedPay:"QR"}));
    await assertFails(commit(owner,second,correct(),5,{...paired,pay:"Efectivo"}));
    await assertSucceeds(commit(owner,second,correct(),5,paired));
    await assertSucceeds(commit(owner,first,correct("Efectivo",6),6));
    const {payment}= (await getDoc(first)).data();
    await assertFails(commit(owner,first,correct("QR",7),7));
    const restored={...correct("Transferencia",7),pastPayments:[payment]};
    await seed("subscriptions/titular",{...subscription,blocked:true});
    await assertFails(commit(owner,first,restored,7));
    await seed("subscriptions/titular",subscription);
    await assertSucceeds(commit(owner,first,restored,7));
    assert.deepEqual((await getDoc(first)).data().item,item);
    assert.equal((await getDoc(order)).data().pay,"Transferencia");
    assert.equal((await getDoc(order)).data().correctedPay,"Efectivo");
    console.log("PASS cobros, titular activo, original intacto, auditoría, puesto sincronizado, vendedor y terceros sin edición");
  }finally{await env.cleanup()}
})().catch(err=>{console.error(err);process.exitCode=1;});
