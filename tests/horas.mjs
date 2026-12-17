import assert from "node:assert/strict";
import {saleMoment} from "../ventas.js";
import {salesByTime} from "../historial.js";
assert.deepEqual(saleMoment(new Date(2027,0,19,23,59,59,999)),{date:"2027-01-19",time:"23:59:59"});
assert.deepEqual(saleMoment(new Date(2027,0,20,0,0,0,1)),{date:"2027-01-20",time:"00:00:00"});
const base={date:"2027-01-19",stallId:"a",seller:"s",time:"23:58:06",receivedAt:Date.parse("2027-01-20T03:01:10Z")};
const pack={...base,qty:1,modeAtSale:"packs",packSize:3,price:5000,ticket:"p"};
const single={...base,qty:1,price:2000,ticket:"u"};
const input=[pack,single,{...base,time:"23:58:59",ticket:"v"},{...base,seller:"otro"},
  {...base,stallId:"b"},{...base,date:"2027-01-20"},{...base,time:"23:59:00"},
  {...base,time:undefined},{...base,time:"<b>9</b>"},{date:base.date}];
const saved=structuredClone(input);
const rows=salesByTime(input);
assert.deepEqual(input,saved);
assert.equal(rows[0].s.date,"2027-01-20");
assert.equal(rows[1].time,"23:59:00");
assert.equal(rows.find(r=>r.pack).arrival,"20/01/2027 00:01:10");
assert.equal(rows.find(r=>r.pack).minute.size,3);
assert.equal(rows.filter(r=>r.minute?.size>1).length,3);
assert.equal(rows.filter(r=>!r.time).length,3);
assert.equal(rows.filter(r=>!r.arrival).length,1);
const cart=salesByTime([single,{...single,pid:"otro"}]);
assert.equal(cart[0].minute.size,1);
assert.equal(cart[1].minute.size,1);
console.log("PASS midnight, separate receipts, delayed delivery, packs, unknown times and seller isolation");
