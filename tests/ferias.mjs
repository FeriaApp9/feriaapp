import assert from "node:assert/strict";
import {eventForSale, eventKey, eventLabel, fairInfo, portions, fairCutoff, fairMoment, setFair, workMoment} from "../ferias.js";
import {historySelection, salesByTime, selectHistory} from "../historial.js";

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

const jan = ["2027-01-19","2027-01-20","2027-01-21"];
const summer = eventKey("Verano",jan);
const closed = {sales:[],expenses:[],event:summer};
const night = setFair(closed,summer,"04:00");
const sale = (date,time,active=night) => {
  const moment = fairMoment(active,{date,time});
  return {...moment,event:eventForSale(active.event,moment.date)};
};
assert.equal(fairCutoff(closed),"");
assert.equal(sale(jan[1],"00:45:00",closed).date,jan[1]);
assert.equal(sale(jan[0],"02:00:00").date,jan[0]);
assert.deepEqual(sale(jan[1],"00:45:00"),{date:jan[0],time:"00:45:00",calendarDate:jan[1],event:summer});
assert.equal(sale(jan[2],"02:15:00").date,jan[1]);
assert.equal(sale(jan[2],"23:40:00").date,jan[2]);
assert.equal(sale("2027-01-22","03:59:59").event,summer);
assert.equal(sale("2027-01-22","04:00:00").event,"General");
assert.equal(sale(jan[1],"04:00:00").date,jan[1]);
assert.equal(sale(jan[1],"00:00:00").date,jan[0]);
const oldSale=sale(jan[1],"02:15:00");
const earlier=setFair({...night,sales:[oldSale]},summer,"02:15");
assert.equal(sale(jan[1],"02:15:00",earlier).date,jan[1]);
assert.equal(selectHistory(earlier,{period:"day",day:jan[0]}).sales.length,1);
assert.equal(fairCutoff(setFair(night,summer,"")),"");
const alternate=setFair(night,event,"03:30");
assert.equal(fairCutoff(alternate,summer),"04:00");
assert.equal(sale("2025-01-01","03:29:59",alternate).date,"2024-12-31");
assert.equal(sale("2025-01-03","02:15:00",alternate).event,"General");
assert.equal(sale("2025-01-04","02:15:00",alternate).date,"2025-01-04");
assert.equal(workMoment({date:"2028-03-01",time:"00:35:00"},"04:00").date,"2028-02-29");
const atNight=sale("2025-01-01","00:05:00",alternate);
const days=[{...atNight,id:"a"},{date:atNight.date,time:"23:58:00",id:"b",event},
  {date:atNight.date,time:"00:05:01",id:"c",event}];
const sorted=salesByTime(days);
assert.deepEqual(sorted.map(row=>row.s.id),["a","b","c"]);
assert.equal(sorted[0].minute.size,1);
for(const period of ["month","year"]) {
  const select={...historySelection("2024-12-31"),period};
  assert.equal(selectHistory({sales:days,expenses:[]},select).sales.length,3);
}
console.log("PASS nocturnas, cortes, días separados, orden real, mes, año, bisiesto y cambios de horario");
