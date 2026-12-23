import assert from "node:assert/strict";
import {recoveryPlan, recoverySteps} from "../recuperar.js";
const item={id:"uno",name:"Anillo",cat:"Prueba",cost:450,price:900,stock:17};
const pack={...item,id:"dos",mode:"packs",options:[{id:"x3",label:"Tres",price:2500,size:3}]};
const variant={...item,id:"tres",mode:"variants",stock:4,options:[
  {id:"s",label:"Chico",stock:1,price:900,size:1},{id:"m",label:"Mediano",stock:3,price:900,size:1}]};
const sale={id:"a",pid:"uno",qty:1,price:900,cost:450,pay:"Efectivo"};
const copy={name:"Taller",event:"Martínez",products:[item,pack,variant],sales:[sale,{...sale,id:"b"}],expenses:[{id:"g",amount:99}]};
const current={name:"Feria",event:"Plaza",products:[{...item,stock:9,cost:110,trashed:true},{...pack,stock:21},
  {...variant,stock:6,options:[variant.options[0],{...variant.options[1],stock:5}]},{...item,id:"nuevo"}],
  sales:[{...sale,pay:"Tarjeta",originalPay:"Efectivo"}, {...sale,id:"c",pid:"dos",packSize:3,qty:2},
    {...sale,id:"d",pid:"tres",optionId:"m",qty:1},{...sale,id:"e",qty:3},{...sale,id:"f",qty:2,trackStock:false}],
  expenses:[{id:"h",amount:33}]};
const earlier=structuredClone([copy,current]);
const recover=(scope,stock=false,state=current,from=copy)=>[...recoverySteps(state,from,recoveryPlan(state,from,scope,stock))].at(-1);
const products=recover("products");
assert.equal(products.products[0].cost,450);
assert.equal(products.products[0].trashed,undefined);
assert.deepEqual(products.products.map(p=>p.stock),[9,21,6,17]);
assert.equal(products.name,current.name);
assert.deepEqual(products.sales,current.sales);
assert.deepEqual(products.expenses,current.expenses);
const sales=recover("sales");
assert.deepEqual(sales.products,current.products);
assert.deepEqual(sales.sales.map(s=>s.id),["a","c","d","e","f","b"]);
assert.equal(sales.sales[0].pay,"Tarjeta");
assert.deepEqual(sales.expenses,current.expenses);
assert(recoveryPlan(sales,copy,"sales").empty);
const full=recover("all",true);
assert.deepEqual(full.products.map(p=>p.stock),[14,11,3,17]);
assert.deepEqual(full.products[2].options.map(o=>o.stock),[1,2]);
assert.deepEqual(full.expenses.map(e=>e.id),["h","g"]);
assert.equal(full.name,"Taller");
assert.equal(full.event,"Martínez");
assert(recoveryPlan(full,copy,"all",true).empty);
assert.deepEqual([copy,current],earlier);
const protectedState={...current,products:[{...pack,stock:21,stallStock:[{stall:"P1",qty:12,option:null}]}]};
const plan=recoveryPlan(protectedState,copy,"products",true);
assert.equal(plan.skipped.length,1);
assert.deepEqual(recover("products",true,protectedState).products[0],protectedState.products[0]);
const withPhoto={...copy,products:[{...item,photo:{id:"private"},publicPhotoId:"private"}]};
assert.equal(recover("products",false,current,withPhoto).products[0].publicPhotoId,undefined);
const big={...copy,products:Array.from({length:1000},(_,i)=>({...item,id:"p"+i}))};
const steps=[...recoverySteps(current,big,recoveryPlan(current,big,"all"))];
assert.equal(steps.at(-1).products.length,1004);
assert.equal(steps.at(-1).sales.length,6);
assert(recoveryPlan(steps.at(-1),big,"all").empty);
assert.throws(()=>recoveryPlan(current,{...copy,sales:[{id:"bad/id"}]},"all"));
assert.throws(()=>recoveryPlan(current,{...copy,products:[item,item]},"all"));
console.log("PASS recuperación selectiva, ventas sin duplicar, correcciones, reservas, variantes, packs, fotos privadas y 1.000 fichas");
