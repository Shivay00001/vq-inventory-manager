/* ============================================================
   VQ Inventory Manager — core data layer (DOM-free)
   Runs in the browser (localStorage) and in Node (inject a
   storage shim on globalThis.localStorage before loading).
   ============================================================ */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'vqim.data.v1';
  var SCHEMA_VERSION = 1;

  var store = (root.localStorage) || null;

  function uid(prefix) {
    return (prefix || 'id') + '_' +
      Date.now().toString(36) + '_' +
      Math.random().toString(36).slice(2, 9);
  }

  function blankState() {
    return {
      version: SCHEMA_VERSION,
      seq: { po: 0 },
      products: [],      // {id, sku, name, unit, category, purchasePrice, sellingPrice, reorderPoint, minStock, maxStock}
      warehouses: [],     // {id, name, location}
      stock: {},          // "warehouseId:productId" -> qty
      movements: [],      // immutable ledger rows
      pos: [],            // purchase orders
      vendors: []         // {id, name, phone, email, address}
    };
  }

  var S = null;

  function getStore() { return store; }

  function save() {
    if (!store) return;
    try { store.setItem(STORAGE_KEY, JSON.stringify(S)); } catch (e) { /* quota */ }
  }

  function load() {
    S = blankState();
    if (store) {
      try {
        var raw = store.getItem(STORAGE_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            S = Object.assign(blankState(), parsed);
          }
        }
      } catch (e) { S = blankState(); }
    }
    return S;
  }

  function reset() { S = blankState(); save(); return S; }

  function ensureLoaded() { if (!S) load(); }

  /* ---------- lookups ---------- */
  function findById(arr, id) {
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }
  function findProduct(id) { ensureLoaded(); return findById(S.products, id); }
  function findWarehouse(id) { ensureLoaded(); return findById(S.warehouses, id); }
  function findVendor(id) { ensureLoaded(); return findById(S.vendors, id); }
  function findPO(id) { ensureLoaded(); return findById(S.pos, id); }
  function findProductBySku(sku) {
    ensureLoaded();
    sku = String(sku || '').trim().toLowerCase();
    for (var i = 0; i < S.products.length; i++)
      if (String(S.products[i].sku).trim().toLowerCase() === sku) return S.products[i];
    return null;
  }

  /* ---------- products ---------- */
  function addProduct(p) {
    ensureLoaded();
    p = p || {};
    var sku = String(p.sku || '').trim();
    var name = String(p.name || '').trim();
    if (!sku) throw new Error('SKU is required.');
    if (!name) throw new Error('Product name is required.');
    if (findProductBySku(sku)) throw new Error('SKU "' + sku + '" already exists.');
    var prod = {
      id: uid('p'),
      sku: sku,
      name: name,
      unit: String(p.unit || 'pcs'),
      category: String(p.category || 'General'),
      purchasePrice: Math.max(0, Number(p.purchasePrice) || 0),
      sellingPrice: Math.max(0, Number(p.sellingPrice) || 0),
      reorderPoint: Math.max(0, Number(p.reorderPoint) || 0),
      minStock: Math.max(0, Number(p.minStock) || 0),
      maxStock: Math.max(0, Number(p.maxStock) || 0)
    };
    S.products.push(prod);
    save();
    return prod;
  }

  function updateProduct(id, patch) {
    ensureLoaded();
    var prod = findProduct(id);
    if (!prod) throw new Error('Product not found.');
    patch = patch || {};
    if (patch.sku !== undefined) {
      var sku = String(patch.sku).trim();
      if (!sku) throw new Error('SKU is required.');
      var dup = findProductBySku(sku);
      if (dup && dup.id !== id) throw new Error('SKU "' + sku + '" already exists.');
      prod.sku = sku;
    }
    ['name', 'unit', 'category'].forEach(function (k) {
      if (patch[k] !== undefined) prod[k] = String(patch[k]);
    });
    ['purchasePrice', 'sellingPrice', 'reorderPoint', 'minStock', 'maxStock'].forEach(function (k) {
      if (patch[k] !== undefined) prod[k] = Math.max(0, Number(patch[k]) || 0);
    });
    save();
    return prod;
  }

  function deleteProduct(id) {
    ensureLoaded();
    var prod = findProduct(id);
    if (!prod) throw new Error('Product not found.');
    for (var k in S.stock) {
      if (k.split(':')[1] === id && S.stock[k] > 0)
        throw new Error('Cannot delete: product has stock on hand.');
    }
    for (var i = 0; i < S.movements.length; i++)
      if (S.movements[i].productId === id)
        throw new Error('Cannot delete: product has ledger history.');
    for (var j = 0; j < S.pos.length; j++) {
      var items = S.pos[j].items || [];
      for (var m = 0; m < items.length; m++)
        if (items[m].productId === id)
          throw new Error('Cannot delete: product is on a purchase order.');
    }
    S.products = S.products.filter(function (x) { return x.id !== id; });
    save();
    return true;
  }

  /* ---------- warehouses ---------- */
  function addWarehouse(w) {
    ensureLoaded();
    w = w || {};
    var name = String(w.name || '').trim();
    if (!name) throw new Error('Warehouse name is required.');
    var wh = { id: uid('w'), name: name, location: String(w.location || '') };
    S.warehouses.push(wh);
    save();
    return wh;
  }

  function updateWarehouse(id, patch) {
    ensureLoaded();
    var wh = findWarehouse(id);
    if (!wh) throw new Error('Warehouse not found.');
    patch = patch || {};
    if (patch.name !== undefined) wh.name = String(patch.name).trim() || wh.name;
    if (patch.location !== undefined) wh.location = String(patch.location);
    save();
    return wh;
  }

  function deleteWarehouse(id) {
    ensureLoaded();
    var wh = findWarehouse(id);
    if (!wh) throw new Error('Warehouse not found.');
    for (var k in S.stock) {
      if (k.split(':')[0] === id && S.stock[k] > 0)
        throw new Error('Cannot delete: warehouse has stock on hand.');
    }
    for (var i = 0; i < S.movements.length; i++) {
      var mv = S.movements[i];
      if (mv.fromWarehouse === id || mv.toWarehouse === id)
        throw new Error('Cannot delete: warehouse has ledger history.');
    }
    S.warehouses = S.warehouses.filter(function (x) { return x.id !== id; });
    save();
    return true;
  }

  /* ---------- stock ---------- */
  function stockKey(whId, prodId) { return whId + ':' + prodId; }
  function getStock(whId, prodId) {
    ensureLoaded();
    return Number(S.stock[stockKey(whId, prodId)] || 0);
  }
  function totalStock(prodId) {
    ensureLoaded();
    var t = 0;
    for (var k in S.stock) if (k.split(':')[1] === prodId) t += Number(S.stock[k] || 0);
    return t;
  }
  function applyDelta(whId, prodId, delta) {
    var k = stockKey(whId, prodId);
    var next = Number(S.stock[k] || 0) + delta;
    if (next < 0) throw new Error('Insufficient stock (would go negative).');
    S.stock[k] = next;
  }

  /* ---------- movement ledger (immutable — append only) ---------- */
  var MOVE_TYPES = ['in', 'out', 'transfer', 'adjustment', 'po-receive'];

  function recordMovement(m) {
    ensureLoaded();
    m = m || {};
    var type = m.type;
    if (MOVE_TYPES.indexOf(type) < 0) throw new Error('Invalid movement type.');
    var prod = findProduct(m.productId);
    if (!prod) throw new Error('Product not found.');
    var qty = Number(m.qty);
    if (!(qty > 0)) throw new Error('Quantity must be greater than zero.');

    var fromWh = m.fromWarehouse || null;
    var toWh = m.toWarehouse || null;

    if (type === 'in' || type === 'po-receive') {
      if (!toWh || !findWarehouse(toWh)) throw new Error('Destination warehouse is required.');
      applyDelta(toWh, prod.id, qty);
    } else if (type === 'out') {
      if (!fromWh || !findWarehouse(fromWh)) throw new Error('Source warehouse is required.');
      if (getStock(fromWh, prod.id) < qty) throw new Error('Insufficient stock in warehouse.');
      applyDelta(fromWh, prod.id, -qty);
    } else if (type === 'transfer') {
      if (!fromWh || !toWh || !findWarehouse(fromWh) || !findWarehouse(toWh))
        throw new Error('Both warehouses are required.');
      if (fromWh === toWh) throw new Error('Source and destination must differ.');
      if (getStock(fromWh, prod.id) < qty) throw new Error('Insufficient stock to transfer.');
      applyDelta(fromWh, prod.id, -qty);
      applyDelta(toWh, prod.id, qty);
    } else if (type === 'adjustment') {
      if (!toWh || !findWarehouse(toWh)) throw new Error('Warehouse is required.');
      var reason = String(m.reason || '').trim();
      if (!reason) throw new Error('A reason is required for adjustments.');
      var dir = (m.direction === 'down') ? -1 : 1;
      if (dir < 0 && getStock(toWh, prod.id) < qty)
        throw new Error('Adjustment would take stock below zero.');
      applyDelta(toWh, prod.id, dir * qty);
    }

    var row = {
      id: uid('mv'),
      ts: Date.now(),
      type: type,
      productId: prod.id,
      qty: qty,
      fromWarehouse: fromWh,
      toWarehouse: toWh,
      reason: String(m.reason || ''),
      docRef: String(m.docRef || ''),
      note: String(m.note || ''),
      user: 'local'
    };
    S.movements.push(row);
    save();
    return row;
  }

  function stockIn(whId, prodId, qty, docRef, note) {
    return recordMovement({ type: 'in', toWarehouse: whId, productId: prodId, qty: qty, docRef: docRef, note: note });
  }
  function stockOut(whId, prodId, qty, docRef, note) {
    return recordMovement({ type: 'out', fromWarehouse: whId, productId: prodId, qty: qty, docRef: docRef, note: note });
  }
  function transfer(fromWh, toWh, prodId, qty, note) {
    return recordMovement({ type: 'transfer', fromWarehouse: fromWh, toWarehouse: toWh, productId: prodId, qty: qty, note: note });
  }
  function adjust(whId, prodId, qty, direction, reason, note) {
    return recordMovement({ type: 'adjustment', toWarehouse: whId, productId: prodId, qty: qty, direction: direction, reason: reason, note: note });
  }

  function listMovements(filter) {
    ensureLoaded();
    filter = filter || {};
    var rows = S.movements.slice().sort(function (a, b) { return b.ts - a.ts; });
    return rows.filter(function (mv) {
      if (filter.type && mv.type !== filter.type) return false;
      if (filter.productId && mv.productId !== filter.productId) return false;
      if (filter.warehouseId && mv.fromWarehouse !== filter.warehouseId && mv.toWarehouse !== filter.warehouseId) return false;
      if (filter.docRef && String(mv.docRef).toLowerCase().indexOf(String(filter.docRef).toLowerCase()) < 0) return false;
      if (filter.from && mv.ts < filter.from) return false;
      if (filter.to && mv.ts > filter.to) return false;
      if (filter.q) {
        var p = findProduct(mv.productId);
        var hay = ((p ? p.sku + ' ' + p.name : '') + ' ' + mv.docRef + ' ' + mv.reason + ' ' + mv.note).toLowerCase();
        if (hay.indexOf(String(filter.q).toLowerCase()) < 0) return false;
      }
      return true;
    });
  }

  /* ---------- vendors ---------- */
  function addVendor(v) {
    ensureLoaded();
    v = v || {};
    var name = String(v.name || '').trim();
    if (!name) throw new Error('Vendor name is required.');
    var ven = {
      id: uid('v'),
      name: name,
      phone: String(v.phone || ''),
      email: String(v.email || ''),
      address: String(v.address || '')
    };
    S.vendors.push(ven);
    save();
    return ven;
  }
  function updateVendor(id, patch) {
    ensureLoaded();
    var ven = findVendor(id);
    if (!ven) throw new Error('Vendor not found.');
    patch = patch || {};
    ['name', 'phone', 'email', 'address'].forEach(function (k) {
      if (patch[k] !== undefined) ven[k] = String(patch[k]);
    });
    save();
    return ven;
  }
  function deleteVendor(id) {
    ensureLoaded();
    var ven = findVendor(id);
    if (!ven) throw new Error('Vendor not found.');
    for (var i = 0; i < S.pos.length; i++)
      if (S.pos[i].vendorId === id)
        throw new Error('Cannot delete: vendor has purchase orders.');
    S.vendors = S.vendors.filter(function (x) { return x.id !== id; });
    save();
    return true;
  }

  /* ---------- purchase orders ---------- */
  var PO_STATUS = ['Draft', 'Sent', 'Partially Received', 'Received', 'Cancelled'];

  function nextPONumber() {
    ensureLoaded();
    S.seq.po = (S.seq.po || 0) + 1;
    return 'PO-' + String(S.seq.po).padStart(4, '0');
  }

  function createPO(p) {
    ensureLoaded();
    p = p || {};
    var ven = findVendor(p.vendorId);
    if (!ven) throw new Error('Vendor is required.');
    var items = p.items || [];
    if (!items.length) throw new Error('PO needs at least one item.');
    var norm = items.map(function (it) {
      var prod = findProduct(it.productId);
      if (!prod) throw new Error('Product not found on PO line.');
      var qty = Number(it.qty);
      if (!(qty > 0)) throw new Error('Line quantity must be > 0.');
      return {
        productId: prod.id,
        qty: qty,
        received: 0,
        unitCost: Math.max(0, Number(it.unitCost) || 0)
      };
    });
    var po = {
      id: uid('po'),
      number: nextPONumber(),
      vendorId: ven.id,
      date: Date.now(),
      expectedDate: p.expectedDate || '',
      status: 'Draft',
      items: norm,
      notes: String(p.notes || '')
    };
    S.pos.push(po);
    save();
    return po;
  }

  function setPOStatus(id, status) {
    ensureLoaded();
    var po = findPO(id);
    if (!po) throw new Error('PO not found.');
    if (PO_STATUS.indexOf(status) < 0) throw new Error('Invalid status.');
    if (po.status === 'Received' || po.status === 'Cancelled')
      throw new Error('PO is closed and cannot change status.');
    if (status === 'Partially Received' || status === 'Received')
      throw new Error('Use Receive to move a PO to received states.');
    po.status = status;
    save();
    return po;
  }

  // receipts: [{productId, qty}] — applied to a single warehouse
  function receivePO(id, warehouseId, receipts) {
    ensureLoaded();
    var po = findPO(id);
    if (!po) throw new Error('PO not found.');
    if (po.status !== 'Sent' && po.status !== 'Partially Received')
      throw new Error('PO must be Sent before receiving (current: ' + po.status + ').');
    if (!findWarehouse(warehouseId)) throw new Error('Receiving warehouse is required.');
    receipts = receipts || [];
    if (!receipts.length) throw new Error('Nothing to receive.');

    var applied = [];
    receipts.forEach(function (r) {
      var line = null;
      for (var i = 0; i < po.items.length; i++)
        if (po.items[i].productId === r.productId) { line = po.items[i]; break; }
      if (!line) throw new Error('Receipt line not on PO.');
      var qty = Number(r.qty);
      if (!(qty > 0)) throw new Error('Receive quantity must be > 0.');
      var remaining = line.qty - line.received;
      if (qty > remaining)
        throw new Error('Cannot receive more than remaining (' + remaining + ').');
      var mv = recordMovement({
        type: 'po-receive',
        toWarehouse: warehouseId,
        productId: line.productId,
        qty: qty,
        docRef: po.number,
        note: 'PO receipt'
      });
      line.received += qty;
      applied.push({ movementId: mv.id, productId: line.productId, qty: qty });
    });

    var allDone = po.items.every(function (it) { return it.received >= it.qty; });
    po.status = allDone ? 'Received' : 'Partially Received';
    save();
    return { po: po, applied: applied };
  }

  function poTotal(po) {
    var t = 0;
    (po.items || []).forEach(function (it) { t += it.qty * (it.unitCost || 0); });
    return t;
  }

  /* ---------- alerts ---------- */
  function lowStockAlerts() {
    ensureLoaded();
    var out = [];
    S.warehouses.forEach(function (wh) {
      S.products.forEach(function (p) {
        if (p.reorderPoint > 0) {
          var q = getStock(wh.id, p.id);
          if (q <= p.reorderPoint)
            out.push({ warehouseId: wh.id, productId: p.id, qty: q, reorderPoint: p.reorderPoint });
        }
      });
    });
    return out;
  }

  /* ---------- valuation (weighted: qty x purchase price) ---------- */
  function valuationReport() {
    ensureLoaded();
    var perWarehouse = S.warehouses.map(function (wh) {
      var lines = [];
      var total = 0;
      S.products.forEach(function (p) {
        var q = getStock(wh.id, p.id);
        if (q > 0) {
          var v = q * (p.purchasePrice || 0);
          total += v;
          lines.push({ productId: p.id, sku: p.sku, name: p.name, qty: q, unitCost: p.purchasePrice || 0, value: v });
        }
      });
      return { warehouseId: wh.id, warehouseName: wh.name, lines: lines, total: total };
    });
    var grand = perWarehouse.reduce(function (a, w) { return a + w.total; }, 0);
    return { perWarehouse: perWarehouse, grandTotal: grand, generatedAt: Date.now() };
  }

  /* ---------- dashboard ---------- */
  function dayStart(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }

  function dashboardStats() {
    ensureLoaded();
    var val = valuationReport();
    var alerts = lowStockAlerts();
    var today = dayStart(Date.now());
    var inT = 0, outT = 0;
    S.movements.forEach(function (mv) {
      if (mv.ts >= today) {
        if (mv.type === 'in' || mv.type === 'po-receive') inT += mv.qty;
        if (mv.type === 'out') outT += mv.qty;
      }
    });
    return {
      stockValue: val.grandTotal,
      lowStockCount: alerts.length,
      products: S.products.length,
      warehouses: S.warehouses.length,
      openPOs: S.pos.filter(function (p) { return p.status === 'Sent' || p.status === 'Partially Received'; }).length,
      inToday: inT,
      outToday: outT,
      recent: listMovements({}).slice(0, 8)
    };
  }

  /* ---------- CSV ---------- */
  function esc(v) {
    v = String(v == null ? '' : v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  function exportProductsCSV() {
    ensureLoaded();
    var head = 'sku,name,unit,category,purchase_price,selling_price,reorder_point,min_stock,max_stock';
    var rows = S.products.map(function (p) {
      return [p.sku, p.name, p.unit, p.category, p.purchasePrice, p.sellingPrice, p.reorderPoint, p.minStock, p.maxStock]
        .map(esc).join(',');
    });
    return head + '\n' + rows.join('\n');
  }

  function exportMovementsCSV() {
    ensureLoaded();
    var head = 'id,date,type,sku,product,qty,from_warehouse,to_warehouse,doc_ref,reason,note';
    var rows = listMovements({}).map(function (mv) {
      var p = findProduct(mv.productId);
      var fw = mv.fromWarehouse ? (findWarehouse(mv.fromWarehouse) || {}).name : '';
      var tw = mv.toWarehouse ? (findWarehouse(mv.toWarehouse) || {}).name : '';
      return [mv.id, new Date(mv.ts).toISOString(), mv.type,
        p ? p.sku : '', p ? p.name : '', mv.qty, fw, tw, mv.docRef, mv.reason, mv.note]
        .map(esc).join(',');
    });
    return head + '\n' + rows.join('\n');
  }

  function exportValuationCSV() {
    ensureLoaded();
    var rep = valuationReport();
    var head = 'warehouse,sku,product,qty,unit_cost,value';
    var rows = [];
    rep.perWarehouse.forEach(function (w) {
      w.lines.forEach(function (l) {
        rows.push([w.warehouseName, l.sku, l.name, l.qty, l.unitCost, l.value].map(esc).join(','));
      });
    });
    return head + '\n' + rows.join('\n');
  }

  function parseCSV(text) {
    var rows = [], row = [], cur = '', inQ = false;
    text = String(text || '').replace(/^\uFEFF/, '');
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
        } else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.length > 1 || row[0].trim() !== '') rows.push(row);
        row = [];
      } else cur += c;
    }
    row.push(cur);
    if (row.length > 1 || row[0].trim() !== '') rows.push(row);
    return rows;
  }

  function importProductsCSV(text) {
    ensureLoaded();
    var rows = parseCSV(text);
    if (!rows.length) throw new Error('CSV is empty.');
    var head = rows[0].map(function (h) { return h.trim().toLowerCase().replace(/[\s-]+/g, '_'); });
    var idx = {};
    head.forEach(function (h, i) { idx[h] = i; });
    if (idx.sku === undefined || idx.name === undefined)
      throw new Error('CSV needs at least "sku" and "name" columns.');
    var added = 0, updated = 0, errors = [];
    for (var r = 1; r < rows.length; r++) {
      var cells = rows[r];
      var get = function (k) { return idx[k] === undefined ? '' : (cells[idx[k]] || '').trim(); };
      try {
        var sku = get('sku'), name = get('name');
        if (!sku || !name) { errors.push('Row ' + (r + 1) + ': sku and name required.'); continue; }
        var existing = findProductBySku(sku);
        var data = {
          sku: sku, name: name,
          unit: get('unit') || 'pcs',
          category: get('category') || 'General',
          purchasePrice: Number(get('purchase_price')) || 0,
          sellingPrice: Number(get('selling_price')) || 0,
          reorderPoint: Number(get('reorder_point')) || 0,
          minStock: Number(get('min_stock')) || 0,
          maxStock: Number(get('max_stock')) || 0
        };
        if (existing) { updateProduct(existing.id, data); updated++; }
        else { addProduct(data); added++; }
      } catch (e) { errors.push('Row ' + (r + 1) + ': ' + e.message); }
    }
    return { added: added, updated: updated, errors: errors };
  }

  /* ---------- demo seed ---------- */
  function seedDemo() {
    reset();
    var w1 = addWarehouse({ name: 'Main Warehouse', location: 'Mumbai' });
    var w2 = addWarehouse({ name: 'Branch Store', location: 'Navi Mumbai' });
    var v1 = addVendor({ name: 'Sharma Traders', phone: '+91 98200 12345', email: 'orders@sharmatraders.in', address: 'Andheri, Mumbai' });
    var v2 = addVendor({ name: 'Gupta Electronics', phone: '+91 98110 67890', email: 'sales@guptaelec.in', address: 'Lamington Rd, Mumbai' });
    var p1 = addProduct({ sku: 'VQE-1001', name: 'USB-C Cable 1m', unit: 'pcs', category: 'Accessories', purchasePrice: 120, sellingPrice: 299, reorderPoint: 20, minStock: 10, maxStock: 500 });
    var p2 = addProduct({ sku: 'VQE-1002', name: 'Wireless Mouse', unit: 'pcs', category: 'Accessories', purchasePrice: 450, sellingPrice: 899, reorderPoint: 15, minStock: 5, maxStock: 300 });
    var p3 = addProduct({ sku: 'VQE-2001', name: 'Mechanical Keyboard', unit: 'pcs', category: 'Peripherals', purchasePrice: 1800, sellingPrice: 3499, reorderPoint: 8, minStock: 2, maxStock: 100 });
    stockIn(w1.id, p1.id, 100, 'OPENING', 'Opening stock');
    stockIn(w1.id, p2.id, 50, 'OPENING', 'Opening stock');
    stockIn(w1.id, p3.id, 10, 'OPENING', 'Opening stock');
    stockIn(w2.id, p1.id, 30, 'OPENING', 'Opening stock');
    transfer(w1.id, w2.id, p2.id, 10, 'Branch replenishment');
    stockOut(w1.id, p1.id, 5, 'SO-0001', 'Counter sale');
    var po = createPO({
      vendorId: v1.id,
      items: [
        { productId: p1.id, qty: 60, unitCost: 115 },
        { productId: p3.id, qty: 20, unitCost: 1750 }
      ],
      notes: 'Demo restock PO'
    });
    setPOStatus(po.id, 'Sent');
    save();
    return S;
  }

  root.VQIM = {
    load: load, save: save, reset: reset, seedDemo: seedDemo, getState: function () { ensureLoaded(); return S; },
    uid: uid,
    addProduct: addProduct, updateProduct: updateProduct, deleteProduct: deleteProduct, findProduct: findProduct, findProductBySku: findProductBySku,
    addWarehouse: addWarehouse, updateWarehouse: updateWarehouse, deleteWarehouse: deleteWarehouse, findWarehouse: findWarehouse,
    getStock: getStock, totalStock: totalStock,
    recordMovement: recordMovement, stockIn: stockIn, stockOut: stockOut, transfer: transfer, adjust: adjust, listMovements: listMovements,
    MOVE_TYPES: MOVE_TYPES,
    addVendor: addVendor, updateVendor: updateVendor, deleteVendor: deleteVendor, findVendor: findVendor,
    createPO: createPO, setPOStatus: setPOStatus, receivePO: receivePO, findPO: findPO, poTotal: poTotal, PO_STATUS: PO_STATUS,
    lowStockAlerts: lowStockAlerts, valuationReport: valuationReport, dashboardStats: dashboardStats,
    exportProductsCSV: exportProductsCSV, exportMovementsCSV: exportMovementsCSV, exportValuationCSV: exportValuationCSV, importProductsCSV: importProductsCSV,
    setStorage: function (s) { store = s; }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
