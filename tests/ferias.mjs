import assert from "node:assert/strict";
import {eventForSale, eventKey, eventLabel, fairInfo, portions} from "../ferias.js";
import {historySelection, selectHistory} from "../historial.js";

const dates = ["2024-12-31","2025-01-01","2025-01-04"];
const name = "San Pedro";
const event = eventKey(name,[dates[2],dates[0],dates[1],dates[2]]);
assert.deepEqual(fairInfo(event), {name, days:dates});
assert.equal(eventLabel(event), "San Pedro · 31/12/2024 al 01/01/2025, 04/01/2025");
assert.equal(eventForSale(event,dates[1]),event);
assert.equal(eventForSale(event,"2025-01-02"),"General");
assert.equal(eventForSale("Local","2025-01-02"),"Local");
assert.deepEqual(fairInfo("Feria · 📅 31/02/2025").days,[]);
assert.deepEqual(fairInfo(eventKey("Plaza",["2024-02-29"])).days,["2024-02-29"]);
assert.deepEqual(fairInfo("Plaza · 2022"), {name:"Plaza · 2022", days:[]});

for (const amount of [1,2,3,100,101,102,10000000]) {
  const parts = portions({amount,allocationDates:dates});
  assert.equal(parts.reduce((total,item)=>total+item.amount,0),amount);
  assert.equal(parts.length,3);
  assert(parts[0].amount - parts[2].amount <= 1);
  assert(parts.every(item=>Number.isSafeInteger(item.amount)));
}
const previous = {amount:1000, date:dates[0], event:name};
const shared = {amount:10000, date:dates[0], event, allocationDates:dates};
const db = {expenses:[previous, shared], sales:[{date:dates[0],event},{date:dates[1],event:name}]};
const original = structuredClone(db);
const select = fields => selectHistory(db,{...historySelection(dates[0]), ...fields});
assert.deepEqual(select({period:"year"}).expenses.map(e=>e.amount),[1000,3334]);
assert.deepEqual(select({period:"month",month:"2025-01"}).expenses.map(e=>e.amount),[3333,3333]);
assert.deepEqual(select({period:"range",from:dates[1],to:dates[2],event}).expenses.map(e=>e.amount),[3333,3333]);
assert.equal(select({period:"range",from:dates[2],to:dates[1]}).expenses.length,0);
assert.equal(select({period:"day",day:"2025-01-02"}).expenses.length,0);
assert.equal(select({period:"day",day:dates[2]}).expenses[0].amount,3333);
assert.deepEqual(select({event:name}).expenses,[previous]);
assert.deepEqual(select({event}).sales,[db.sales[0]]);
assert.deepEqual(db, original);
console.log("PASS fechas, edición, prorrateo exacto, años, meses, períodos y registros anteriores");
