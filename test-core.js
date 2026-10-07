/* Node test for VQ Inventory Manager core.js (DOM-free layer).
   Runs: node test-core.js — uses a localStorage shim. */
'use strict';

// localStorage shim
var mem = {};
globalThis.localStorage = {
  getItem: function (k) { return (k in mem) ? mem[k] : null; },
  setItem: function (k, v) { mem[k] = String(v); },
  removeItem: function (k) { delete mem[k]; }
};

var fs = require('fs');
var src = fs.readFileSync(__dirname + '/core.js', 'utf8');
eval(src); // defines globalThis.VQIM
var C = globalThis.VQIM;

var pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
}
function throws(fn, name) {
  try { fn(); fail++; console.log('  ✗ FAIL (no throw): ' + name); }
  catch (e) { pass++; console.log('  ✓ ' + name + ' → threw: ' + e.message); }
}
function eq(a, b, name) { ok(a === b, name + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); }

console.log('== VQ Inventory Manager core tests ==');
C.reset();

// 1. products + warehouses
var w1 = C.addWarehouse({ name: 'Main Warehouse', location: 'Mumbai' });
var w2 = C.addWarehouse({ name: 'Branch', location: 'Thane' });
ok(w1.id && w2.id, 'add 2 warehouses');
var p1 = C.addProduct({ sku: 'TST-001', name: 'Test Widget', unit: 'pcs', category: 'Test', purchasePrice: 100, sellingPrice: 250, reorderPoint: 10, minStock: 5, maxStock: 200 });
var p2 = C.addProduct({ sku: 'TST-002', name: 'Test Gadget', unit: 'pcs', category: 'Test', purchasePrice: 50, sellingPrice: 120, reorderPoint: 5 });
ok(p1.sku === 'TST-001', 'add product with SKU');
throws(function () { C.addProduct({ sku: 'tst-001', name: 'Dup' }); }, 'duplicate SKU (case-insensitive) rejected');
throws(function () { C.addProduct({ sku: '', name: 'No SKU' }); }, 'blank SKU rejected');

// 2. stock-in movement
C.stockIn(w1.id, p1.id, 40, 'OPENING', 'opening stock');
eq(C.getStock(w1.id, p1.id), 40, 'stock-in 40 → warehouse stock 40');
eq(C.totalStock(p1.id), 40, 'total stock 40');
eq(C.listMovements({}).length, 1, 'ledger has 1 row');
eq(C.listMovements({})[0].type, 'in', 'ledger row type = in (immutable append)');

// 3. transfer
C.transfer(w1.id, w2.id, p1.id, 15, 'branch replenishment');
eq(C.getStock(w1.id, p1.id), 25, 'transfer: source 40-15=25');
eq(C.getStock(w2.id, p1.id), 15, 'transfer: dest 15');
throws(function () { C.transfer(w1.id, w2.id, p1.id, 999, 'over'); }, 'transfer exceeding stock rejected');
throws(function () { C.transfer(w1.id, w1.id, p1.id, 1, 'same wh'); }, 'transfer to same warehouse rejected');

// 4. stock-out + adjustment
C.stockOut(w1.id, p1.id, 5, 'SO-1', 'sale');
eq(C.getStock(w1.id, p1.id), 20, 'stock-out: 25-5=20');
throws(function () { C.stockOut(w1.id, p1.id, 999, 'SO-2'); }, 'stock-out exceeding stock rejected');
C.adjust(w1.id, p1.id, 2, 'up', 'cycle count correction');
eq(C.getStock(w1.id, p1.id), 22, 'adjustment up +2 → 22');
C.adjust(w1.id, p1.id, 2, 'down', 'damaged');
eq(C.getStock(w1.id, p1.id), 20, 'adjustment down -2 → 20');
throws(function () { C.adjust(w1.id, p1.id, 1, 'up', ''); }, 'adjustment without reason rejected');
throws(function () { C.adjust(w1.id, p1.id, 999, 'down', 'too much'); }, 'adjustment below zero rejected');

// 5. vendors + PO lifecycle with partial receive
var v = C.addVendor({ name: 'Acme Supplies', phone: '+91 90000 00000', email: 'a@acme.in' });
var po = C.createPO({ vendorId: v.id, items: [{ productId: p1.id, qty: 60, unitCost: 95 }, { productId: p2.id, qty: 30, unitCost: 45 }] });
eq(po.status, 'Draft', 'PO starts as Draft');
ok(/^PO-0001$/.test(po.number), 'PO numbered PO-0001 (got ' + po.number + ')');
eq(C.poTotal(po), 60 * 95 + 30 * 45, 'PO total = 7050');
throws(function () { C.receivePO(po.id, w1.id, [{ productId: p1.id, qty: 10 }]); }, 'receive before Sent rejected');
C.setPOStatus(po.id, 'Sent');
eq(C.findPO(po.id).status, 'Sent', 'PO → Sent');
var r1 = C.receivePO(po.id, w1.id, [{ productId: p1.id, qty: 25 }]);
eq(r1.po.status, 'Partially Received', 'partial receive → Partially Received');
eq(C.getStock(w1.id, p1.id), 20 + 25, 'partial receive added 25 to stock (20+25=45)');
eq(C.findPO(po.id).items[0].received, 25, 'line received = 25');
throws(function () { C.receivePO(po.id, w1.id, [{ productId: p1.id, qty: 999 }]); }, 'receive more than remaining rejected');
var r2 = C.receivePO(po.id, w1.id, [{ productId: p1.id, qty: 35 }, { productId: p2.id, qty: 30 }]);
eq(r2.po.status, 'Received', 'full receive → Received');
eq(C.getStock(w1.id, p1.id), 80, 'p1 in main = 45+35 = 80');
eq(C.getStock(w1.id, p2.id), 30, 'p2 in main = 30');
var poMoves = C.listMovements({ docRef: po.number });
eq(poMoves.length, 3, '3 po-receive ledger rows tied to ' + po.number);
ok(poMoves.every(function (m) { return m.type === 'po-receive'; }), 'all PO receipts typed po-receive');
throws(function () { C.setPOStatus(po.id, 'Draft'); }, 'closed PO cannot change status');

// 6. low-stock alerts
var alerts = C.lowStockAlerts();
var p1w2alert = alerts.find(function (a) { return a.productId === p1.id && a.warehouseId === w2.id; });
ok(!p1w2alert, 'no low-stock alert: p1 in branch (15 > reorder 10)');
eq(alerts.length, 1, 'exactly 1 low-stock alert line (p2 in branch, qty 0)');
var p2alerts = alerts.filter(function (a) { return a.productId === p2.id; });
ok(p2alerts.length === 1 && p2alerts[0].qty === 0, 'low-stock alert: p2 in branch qty 0 ≤ reorder 5');
ok(alerts.every(function (a) { return a.qty <= a.reorderPoint; }), 'every alert is at/below reorder point');

// 7. valuation math
var rep = C.valuationReport();
var main = rep.perWarehouse.find(function (w) { return w.warehouseId === w1.id; });
var expectMain = 80 * 100 + 30 * 50; // p1 80@100, p2 30@50
eq(main.total, expectMain, 'main warehouse valuation = 9500');
var branch = rep.perWarehouse.find(function (w) { return w.warehouseId === w2.id; });
eq(branch.total, 15 * 100, 'branch valuation = 1500');
eq(rep.grandTotal, expectMain + 1500, 'grand total = 11000');

// 8. dashboard
var d = C.dashboardStats();
eq(d.stockValue, 11000, 'dashboard stock value 11000');
eq(d.lowStockCount, alerts.length, 'dashboard low-stock count matches');
eq(d.products, 2, 'dashboard product count 2');
eq(d.openPOs, 0, 'no open POs (received PO is closed)');
ok(d.inToday > 0, 'inToday > 0');
ok(d.recent.length > 0, 'recent movements present');

// 9. CSV round-trip
var csv = C.exportProductsCSV();
ok(csv.indexOf('TST-001') >= 0, 'products CSV contains SKU');
var before = C.getState().products.length;
var imp = C.importProductsCSV('sku,name,unit,category,purchase_price,selling_price,reorder_point,min_stock,max_stock\nTST-003,New Thing,box,Hardware,10,25,3,1,50\nTST-001,Test Widget Updated,pcs,Test,110,260,12,5,200');
eq(imp.added, 1, 'CSV import: 1 added');
eq(imp.updated, 1, 'CSV import: 1 updated (existing SKU)');
eq(imp.errors.length, 0, 'CSV import: no errors');
eq(C.getState().products.length, before + 1, 'product count +1 after import');
eq(C.findProductBySku('TST-001').purchasePrice, 110, 'existing SKU row updated via CSV');
throws(function () { C.importProductsCSV('name,price\nfoo,10'); }, 'CSV without sku column rejected');
var mvCsv = C.exportMovementsCSV();
ok(mvCsv.split('\n').length > 8, 'movements CSV has rows');
var valCsv = C.exportValuationCSV();
ok(valCsv.indexOf('Main Warehouse') >= 0, 'valuation CSV has warehouse rows');

// 10. guards: delete protections, PO cancel flow
throws(function () { C.deleteProduct(p1.id); }, 'delete product with stock/ledger rejected');
throws(function () { C.deleteWarehouse(w1.id); }, 'delete warehouse with stock rejected');
var po2 = C.createPO({ vendorId: v.id, items: [{ productId: p2.id, qty: 5, unitCost: 40 }] });
C.setPOStatus(po2.id, 'Cancelled');
eq(C.findPO(po2.id).status, 'Cancelled', 'PO cancel from Draft works');
throws(function () { C.deleteVendor(v.id); }, 'delete vendor with POs rejected');

// 11. ledger immutability: no delete/update API exists
ok(typeof C.deleteMovement === 'undefined' && typeof C.updateMovement === 'undefined', 'ledger has no delete/update functions');
var n0 = C.listMovements({}).length;
C.stockIn(w2.id, p2.id, 7, 'T-IMM', '');
eq(C.listMovements({}).length, n0 + 1, 'append-only: count grows, never shrinks');

// 12. persistence round-trip (localStorage)
C.save();
var raw = globalThis.localStorage.getItem('vqim.data.v1');
ok(!!raw && raw.indexOf('TST-001') >= 0, 'state persisted to localStorage');

console.log('\n== ' + pass + ' passed, ' + fail + ' failed ==');
process.exit(fail ? 1 : 0);
