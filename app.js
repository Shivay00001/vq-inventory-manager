/* VQ Inventory Manager — UI layer (requires core.js) */
(function () {
  'use strict';
  var C = window.VQIM;
  C.load();

  var root = document.getElementById('view');
  var navBtns = Array.prototype.slice.call(document.querySelectorAll('.nav button'));
  var current = 'dashboard';
  var whFilter = '';

  /* ---------- helpers ---------- */
  function inr(n) {
    return '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(ts) { return new Date(ts).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function fmtDay(ts) { return new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); }
  function toast(msg, isErr) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'show' + (isErr ? ' err' : '');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.className = ''; }, 2600);
  }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }

  /* ---------- modal ---------- */
  var modalBack = document.getElementById('modal');
  var modalBox = document.getElementById('modal-box');
  function openModal(title, html, wide) {
    modalBox.className = 'modal' + (wide ? ' wide' : '');
    modalBox.innerHTML = '<h3>' + esc(title) + '</h3><div class="modal-body">' + html + '</div><div class="modal-foot" id="modal-foot"></div>';
    modalBack.classList.add('open');
  }
  function modalButtons(btns) {
    var f = document.getElementById('modal-foot');
    f.innerHTML = '';
    btns.forEach(function (b) {
      var el = document.createElement('button');
      el.className = 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : '');
      el.textContent = b.label;
      el.onclick = b.onClick;
      f.appendChild(el);
    });
  }
  function closeModal() { modalBack.classList.remove('open'); }
  modalBack.addEventListener('click', function (e) { if (e.target === modalBack) closeModal(); });

  function productOptions(sel) {
    return C.getState().products.map(function (p) {
      return '<option value="' + p.id + '"' + (p.id === sel ? ' selected' : '') + '>' + esc(p.sku + ' — ' + p.name) + '</option>';
    }).join('');
  }
  function warehouseOptions(sel) {
    return C.getState().warehouses.map(function (w) {
      return '<option value="' + w.id + '"' + (w.id === sel ? ' selected' : '') + '>' + esc(w.name) + '</option>';
    }).join('');
  }
  function vendorOptions(sel) {
    return C.getState().vendors.map(function (v) {
      return '<option value="' + v.id + '"' + (v.id === sel ? ' selected' : '') + '>' + esc(v.name) + '</option>';
    }).join('');
  }

  /* ---------- DASHBOARD ---------- */
  function viewDashboard() {
    var s = C.dashboardStats();
    var alerts = C.lowStockAlerts();
    var html = '<div class="view-head"><div><h2>Dashboard</h2><p>Live snapshot of your inventory.</p></div>' +
      '<div class="actions"><button class="btn" onclick="VQUI.go(\'reports\')">Valuation report</button></div></div>';

    if (alerts.length) {
      var items = alerts.slice(0, 6).map(function (a) {
        var p = C.findProduct(a.productId), w = C.findWarehouse(a.warehouseId);
        return '<li><strong>' + esc(p ? p.sku : '') + '</strong> ' + esc(p ? p.name : '') +
          ' — ' + esc(w ? w.name : '') + ': <strong>' + a.qty + '</strong> left (reorder at ' + a.reorderPoint + ')</li>';
      }).join('');
      html += '<div class="alert-banner"><strong>⚠ Low stock — ' + alerts.length + ' item(s) at or below reorder point</strong><ul style="margin:6px 0 0 18px;padding:0">' + items + '</ul></div>';
    }

    html += '<div class="cards">' +
      card('Inventory value', inr(s.stockValue), s.products + ' products · ' + s.warehouses + ' warehouses', '') +
      card('Low stock', s.lowStockCount, 'products ≤ reorder point', s.lowStockCount ? 'warn' : 'good') +
      card('Open POs', s.openPOs, 'sent / partially received', '') +
      card('Stock in today', s.inToday, 'units received', 'good') +
      card('Stock out today', s.outToday, 'units issued', '') +
      '</div>';

    html += '<div class="panel"><h3>Last 7 days — in vs out (units)</h3><canvas class="chart" id="mv-chart"></canvas></div>';

    html += '<div class="panel"><h3>Recent movements</h3>' + movementTable(s.recent) + '</div>';
    root.innerHTML = html;
    drawChart();
  }
  function card(label, big, sub, cls) {
    return '<div class="card ' + cls + '"><div class="label">' + esc(label) + '</div><div class="big">' + big + '</div><div class="sub">' + esc(sub) + '</div></div>';
  }
  function drawChart() {
    var cv = document.getElementById('mv-chart');
    if (!cv) return;
    var dpr = window.devicePixelRatio || 1;
    var W = cv.clientWidth || 600, H = 190;
    cv.width = W * dpr; cv.height = H * dpr;
    var ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    var days = [];
    for (var i = 6; i >= 0; i--) {
      var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
      days.push({ start: d.getTime(), end: d.getTime() + 86400000, ins: 0, outs: 0, label: fmtDay(d.getTime()) });
    }
    C.getState().movements.forEach(function (mv) {
      for (var j = 0; j < days.length; j++) {
        if (mv.ts >= days[j].start && mv.ts < days[j].end) {
          if (mv.type === 'in' || mv.type === 'po-receive') days[j].ins += mv.qty;
          if (mv.type === 'out') days[j].outs += mv.qty;
        }
      }
    });
    var max = 1;
    days.forEach(function (d) { max = Math.max(max, d.ins, d.outs); });
    var bw = W / days.length;
    days.forEach(function (d, j) {
      var x = j * bw + bw / 2;
      var h1 = (d.ins / max) * (H - 40), h2 = (d.outs / max) * (H - 40);
      ctx.fillStyle = '#15803d';
      ctx.fillRect(x - 14, H - 24 - h1, 12, h1);
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(x + 2, H - 24 - h2, 12, h2);
      ctx.fillStyle = '#667085'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(d.label, x, H - 8);
    });
    ctx.fillStyle = '#15803d'; ctx.fillRect(8, 6, 10, 10);
    ctx.fillStyle = '#1c2333'; ctx.textAlign = 'left'; ctx.fillText('In', 22, 15);
    ctx.fillStyle = '#b91c1c'; ctx.fillRect(52, 6, 10, 10);
    ctx.fillStyle = '#1c2333'; ctx.fillText('Out', 66, 15);
  }

  /* ---------- PRODUCTS ---------- */
  function viewProducts() {
    var st = C.getState();
    var whCols = st.warehouses.map(function (w) { return '<th class="num">' + esc(w.name) + '</th>'; }).join('');
    var rows = st.products.map(function (p) {
      var cells = st.warehouses.map(function (w) {
        var q = C.getStock(w.id, p.id);
        var low = p.reorderPoint > 0 && q <= p.reorderPoint;
        return '<td class="num"' + (low ? ' style="color:#b45309;font-weight:700"' : '') + '>' + q + '</td>';
      }).join('');
      var tot = C.totalStock(p.id);
      return '<tr><td class="mono">' + esc(p.sku) + '</td><td><strong>' + esc(p.name) + '</strong><br><span class="progress">' + esc(p.category) + ' · ' + esc(p.unit) + '</span></td>' +
        cells + '<td class="num"><strong>' + tot + '</strong></td><td class="num">' + inr(tot * p.purchasePrice) + '</td>' +
        '<td class="num">' + p.reorderPoint + '</td>' +
        '<td><button class="btn small" onclick="VQUI.editProduct(\'' + p.id + '\')">Edit</button> ' +
        '<button class="btn small danger" onclick="VQUI.delProduct(\'' + p.id + '\')">Delete</button></td></tr>';
    }).join('');
    root.innerHTML =
      '<div class="view-head"><div><h2>Products</h2><p>' + st.products.length + ' products · stock shown per warehouse.</p></div>' +
      '<div class="actions"><button class="btn" onclick="VQUI.importProducts()">Import CSV</button>' +
      '<button class="btn" onclick="VQUI.exportProducts()">Export CSV</button>' +
      '<button class="btn primary" onclick="VQUI.addProduct()">+ Add product</button></div></div>' +
      '<div class="panel"><table><thead><tr><th>SKU</th><th>Product</th>' + whCols + '<th class="num">Total</th><th class="num">Value</th><th class="num">Reorder</th><th></th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="9" class="empty">No products yet. Add one, import a CSV, or load demo data in Settings.</td></tr>') + '</tbody></table></div>';
  }

  function productForm(p) {
    p = p || {};
    return '<div class="form-grid">' +
      f('SKU *', '<input id="pf-sku" value="' + esc(p.sku || '') + '" placeholder="e.g. VQE-1001">') +
      f('Name *', '<input id="pf-name" value="' + esc(p.name || '') + '" placeholder="Product name">') +
      f('Unit', '<input id="pf-unit" value="' + esc(p.unit || 'pcs') + '">') +
      f('Category', '<input id="pf-cat" value="' + esc(p.category || 'General') + '">') +
      f('Purchase price (₹)', '<input id="pf-pp" type="number" min="0" step="0.01" value="' + (p.purchasePrice || 0) + '">') +
      f('Selling price (₹)', '<input id="pf-sp" type="number" min="0" step="0.01" value="' + (p.sellingPrice || 0) + '">') +
      f('Reorder point', '<input id="pf-rp" type="number" min="0" step="1" value="' + (p.reorderPoint || 0) + '">') +
      f('Min stock', '<input id="pf-min" type="number" min="0" step="1" value="' + (p.minStock || 0) + '">') +
      f('Max stock', '<input id="pf-max" type="number" min="0" step="1" value="' + (p.maxStock || 0) + '">') +
      '</div>';
  }
  function f(label, inner) { return '<div class="field"><label>' + label + '</label>' + inner + '</div>'; }

  /* ---------- WAREHOUSES ---------- */
  function viewWarehouses() {
    var st = C.getState();
    var rows = st.warehouses.map(function (w) {
      var lines = st.products.filter(function (p) { return C.getStock(w.id, p.id) > 0; });
      var units = lines.reduce(function (a, p) { return a + C.getStock(w.id, p.id); }, 0);
      var val = lines.reduce(function (a, p) { return a + C.getStock(w.id, p.id) * p.purchasePrice; }, 0);
      var detail = lines.map(function (p) {
        return '<tr><td class="mono">' + esc(p.sku) + '</td><td>' + esc(p.name) + '</td><td class="num">' + C.getStock(w.id, p.id) + '</td><td class="num">' + inr(C.getStock(w.id, p.id) * p.purchasePrice) + '</td></tr>';
      }).join('');
      return '<div class="panel"><div class="view-head"><div><h3>' + esc(w.name) + '</h3><p class="progress">' + esc(w.location || '—') + ' · ' + lines.length + ' SKUs · ' + units + ' units · ' + inr(val) + '</p></div>' +
        '<div class="actions"><button class="btn small" onclick="VQUI.editWarehouse(\'' + w.id + '\')">Rename</button> ' +
        '<button class="btn small danger" onclick="VQUI.delWarehouse(\'' + w.id + '\')">Delete</button></div></div>' +
        (detail ? '<table><thead><tr><th>SKU</th><th>Product</th><th class="num">Qty</th><th class="num">Value</th></tr></thead><tbody>' + detail + '</tbody></table>' : '<p class="progress">No stock in this warehouse yet.</p>') + '</div>';
    }).join('');
    root.innerHTML =
      '<div class="view-head"><div><h2>Warehouses</h2><p>Per-warehouse stock. Transfers move stock between warehouses.</p></div>' +
      '<div class="actions"><button class="btn primary" onclick="VQUI.addWarehouse()">+ Add warehouse</button></div></div>' +
      (rows || '<div class="panel"><p class="empty">No warehouses yet.</p></div>');
  }

  /* ---------- MOVEMENTS ---------- */
  function moveBadge(t) {
    var map = { 'in': ['b-in', 'IN'], 'out': ['b-out', 'OUT'], 'transfer': ['b-transfer', 'TRANSFER'], 'adjustment': ['b-adj', 'ADJUST'], 'po-receive': ['b-poreceive', 'PO RECEIVE'] };
    var m = map[t] || ['b-draft', t.toUpperCase()];
    return '<span class="badge ' + m[0] + '">' + m[1] + '</span>';
  }
  function movementTable(rows) {
    var body = rows.map(function (mv) {
      var p = C.findProduct(mv.productId);
      var fw = mv.fromWarehouse ? C.findWarehouse(mv.fromWarehouse) : null;
      var tw = mv.toWarehouse ? C.findWarehouse(mv.toWarehouse) : null;
      var route = mv.type === 'transfer' ? esc(fw ? fw.name : '') + ' → ' + esc(tw ? tw.name : '')
        : mv.type === 'out' ? esc(fw ? fw.name : '')
        : esc(tw ? tw.name : '');
      return '<tr><td class="progress" style="white-space:nowrap">' + fmtDate(mv.ts) + '</td><td>' + moveBadge(mv.type) + '</td>' +
        '<td><span class="mono">' + esc(p ? p.sku : '?') + '</span><br><span class="progress">' + esc(p ? p.name : '') + '</span></td>' +
        '<td class="num"><strong>' + mv.qty + '</strong></td><td>' + route + '</td>' +
        '<td class="mono">' + esc(mv.docRef || '—') + '</td><td class="progress">' + esc(mv.reason || mv.note || '—') + '</td></tr>';
    }).join('');
    return '<table><thead><tr><th>Date</th><th>Type</th><th>Product</th><th class="num">Qty</th><th>Warehouse(s)</th><th>Doc ref</th><th>Reason / note</th></tr></thead>' +
      '<tbody>' + (body || '<tr><td colspan="7" class="empty">No movements yet.</td></tr>') + '</tbody></table>';
  }
  function viewStock() {
    root.innerHTML =
      '<div class="view-head"><div><h2>Stock movements</h2><p>Immutable ledger — stock changes only through documents below.</p></div>' +
      '<div class="actions"><button class="btn primary" onclick="VQUI.newMove(\'in\')">+ Stock in</button>' +
      '<button class="btn" onclick="VQUI.newMove(\'out\')">− Stock out</button>' +
      '<button class="btn" onclick="VQUI.newMove(\'transfer\')">⇄ Transfer</button>' +
      '<button class="btn" onclick="VQUI.newMove(\'adjustment\')">⚖ Adjustment</button>' +
      '<button class="btn" onclick="VQUI.exportMovements()">Export CSV</button></div></div>' +
      '<div class="panel"><div class="filters">' +
      '<select id="flt-type"><option value="">All types</option>' + C.MOVE_TYPES.map(function (t) { return '<option value="' + t + '">' + t + '</option>'; }).join('') + '</select>' +
      '<select id="flt-wh"><option value="">All warehouses</option>' + warehouseOptions('') + '</select>' +
      '<input id="flt-q" placeholder="Search SKU, doc ref, note…">' +
      '<button class="btn small" onclick="VQUI.applyFilters()">Filter</button></div>' +
      '<div id="mv-list">' + movementTable(C.listMovements({})) + '</div></div>';
  }

  /* ---------- PURCHASE ORDERS ---------- */
  function poBadge(s) {
    var map = { 'Draft': 'b-draft', 'Sent': 'b-sent', 'Partially Received': 'b-partial', 'Received': 'b-received', 'Cancelled': 'b-cancelled' };
    return '<span class="badge ' + (map[s] || 'b-draft') + '">' + esc(s.toUpperCase()) + '</span>';
  }
  function viewPOs() {
    var st = C.getState();
    var rows = st.pos.slice().reverse().map(function (po) {
      var v = C.findVendor(po.vendorId);
      var rec = po.items.reduce(function (a, it) { return a + it.received; }, 0);
      var ord = po.items.reduce(function (a, it) { return a + it.qty; }, 0);
      return '<tr><td class="mono"><strong>' + esc(po.number) + '</strong></td><td>' + esc(v ? v.name : '?') + '</td>' +
        '<td class="progress">' + fmtDay(po.date) + '</td><td class="num">' + po.items.length + '</td>' +
        '<td><div class="bar"><div style="width:' + (ord ? Math.round(rec / ord * 100) : 0) + '%"></div></div><span class="progress">' + rec + '/' + ord + ' received</span></td>' +
        '<td class="num">' + inr(C.poTotal(po)) + '</td><td>' + poBadge(po.status) + '</td>' +
        '<td><button class="btn small" onclick="VQUI.poDetail(\'' + po.id + '\')">Open</button></td></tr>';
    }).join('');
    root.innerHTML =
      '<div class="view-head"><div><h2>Purchase orders</h2><p>' + st.pos.length + ' orders · partial receive supported.</p></div>' +
      '<div class="actions"><button class="btn primary" onclick="VQUI.addPO()">+ New purchase order</button></div></div>' +
      '<div class="panel"><table><thead><tr><th>PO #</th><th>Vendor</th><th>Date</th><th class="num">Lines</th><th>Received</th><th class="num">Total</th><th>Status</th><th></th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="8" class="empty">No purchase orders yet.</td></tr>') + '</tbody></table></div>';
  }

  /* ---------- VENDORS ---------- */
  function viewVendors() {
    var st = C.getState();
    var rows = st.vendors.map(function (v) {
      var n = st.pos.filter(function (p) { return p.vendorId === v.id; }).length;
      return '<tr><td><strong>' + esc(v.name) + '</strong></td><td>' + esc(v.phone || '—') + '</td><td>' + esc(v.email || '—') + '</td>' +
        '<td class="progress">' + esc(v.address || '—') + '</td><td class="num">' + n + '</td>' +
        '<td><button class="btn small" onclick="VQUI.editVendor(\'' + v.id + '\')">Edit</button> ' +
        '<button class="btn small danger" onclick="VQUI.delVendor(\'' + v.id + '\')">Delete</button></td></tr>';
    }).join('');
    root.innerHTML =
      '<div class="view-head"><div><h2>Vendors</h2><p>Supplier contacts linked to purchase orders.</p></div>' +
      '<div class="actions"><button class="btn primary" onclick="VQUI.addVendor()">+ Add vendor</button></div></div>' +
      '<div class="panel"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Address</th><th class="num">POs</th><th></th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="6" class="empty">No vendors yet.</td></tr>') + '</tbody></table></div>';
  }

  /* ---------- REPORTS ---------- */
  function viewReports() {
    var rep = C.valuationReport();
    var whHtml = rep.perWarehouse.map(function (w) {
      var rows = w.lines.map(function (l) {
        return '<tr><td class="mono">' + esc(l.sku) + '</td><td>' + esc(l.name) + '</td><td class="num">' + l.qty + '</td>' +
          '<td class="num">' + inr(l.unitCost) + '</td><td class="num"><strong>' + inr(l.value) + '</strong></td></tr>';
      }).join('');
      return '<div class="panel"><h3>' + esc(w.warehouseName) + ' — ' + inr(w.total) + '</h3>' +
        (rows ? '<table><thead><tr><th>SKU</th><th>Product</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Value</th></tr></thead><tbody>' + rows + '</tbody></table>' : '<p class="progress">No stock.</p>') + '</div>';
    }).join('');

    var alerts = C.lowStockAlerts();
    var alertRows = alerts.map(function (a) {
      var p = C.findProduct(a.productId), w = C.findWarehouse(a.warehouseId);
      return '<tr><td class="mono">' + esc(p ? p.sku : '') + '</td><td>' + esc(p ? p.name : '') + '</td><td>' + esc(w ? w.name : '') + '</td><td class="num"><strong>' + a.qty + '</strong></td><td class="num">' + a.reorderPoint + '</td></tr>';
    }).join('');

    root.innerHTML =
      '<div class="view-head"><div><h2>Reports</h2><p>Generated ' + fmtDate(rep.generatedAt) + '</p></div>' +
      '<div class="actions no-print"><button class="btn" onclick="VQUI.exportValuation()">Valuation CSV</button>' +
      '<button class="btn" onclick="window.print()">Print</button></div></div>' +
      '<div class="cards"><div class="card"><div class="label">Total inventory value</div><div class="big">' + inr(rep.grandTotal) + '</div><div class="sub">qty × purchase price</div></div>' +
      '<div class="card ' + (alerts.length ? 'warn' : 'good') + '"><div class="label">Low-stock lines</div><div class="big">' + alerts.length + '</div><div class="sub">at or below reorder point</div></div></div>' +
      '<h3 style="margin:18px 0 10px">Stock valuation by warehouse</h3>' + whHtml +
      '<h3 style="margin:18px 0 10px">Low-stock report</h3><div class="panel">' +
      (alertRows ? '<table><thead><tr><th>SKU</th><th>Product</th><th>Warehouse</th><th class="num">On hand</th><th class="num">Reorder point</th></tr></thead><tbody>' + alertRows + '</tbody></table>' : '<p class="progress">Nothing at or below reorder point. 🎉</p>') + '</div>';
  }

  /* ---------- SETTINGS ---------- */
  function viewSettings() {
    var st = C.getState();
    var size = 0;
    try { size = (localStorage.getItem('vqim.data.v1') || '').length; } catch (e) {}
    root.innerHTML =
      '<div class="view-head"><div><h2>Settings & data</h2><p>Your data lives in this browser (localStorage) — works fully offline.</p></div></div>' +
      '<div class="panel"><h3>Data</h3>' +
      '<p class="progress">' + st.products.length + ' products · ' + st.warehouses.length + ' warehouses · ' + st.vendors.length + ' vendors · ' + st.movements.length + ' ledger rows · ' + st.pos.length + ' POs · ~' + Math.round(size / 1024) + ' KB stored</p>' +
      '<div class="actions">' +
      '<button class="btn" onclick="VQUI.backup()">Download backup (JSON)</button>' +
      '<button class="btn" onclick="document.getElementById(\'restore-file\').click()">Restore backup</button>' +
      '<input type="file" id="restore-file" accept=".json" style="display:none" onchange="VQUI.restore(this)">' +
      '<button class="btn" onclick="VQUI.seed()">Load demo data</button>' +
      '<button class="btn danger" onclick="VQUI.wipe()">Erase all data</button>' +
      '</div></div>' +
      '<div class="panel"><h3>About</h3><p class="progress">VQ Inventory Manager v1.0 — standalone, offline-first inventory for small businesses. Inspired by Zoho Inventory\'s document-driven workflow: every stock change goes through a movement document, and the ledger is append-only.</p></div>';
  }

  /* ---------- router ---------- */
  var views = { dashboard: viewDashboard, products: viewProducts, warehouses: viewWarehouses, stock: viewStock, pos: viewPOs, vendors: viewVendors, reports: viewReports, settings: viewSettings };
  function go(name) {
    current = name;
    navBtns.forEach(function (b) { b.classList.toggle('active', b.dataset.view === name); });
    views[name]();
    window.scrollTo(0, 0);
  }

  /* ---------- public actions ---------- */
  var UI = {
    go: go,

    /* products */
    addProduct: function () {
      openModal('Add product', productForm());
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Save product', primary: true, onClick: function () {
          try {
            C.addProduct({
              sku: document.getElementById('pf-sku').value, name: document.getElementById('pf-name').value,
              unit: document.getElementById('pf-unit').value, category: document.getElementById('pf-cat').value,
              purchasePrice: document.getElementById('pf-pp').value, sellingPrice: document.getElementById('pf-sp').value,
              reorderPoint: document.getElementById('pf-rp').value, minStock: document.getElementById('pf-min').value,
              maxStock: document.getElementById('pf-max').value
            });
            closeModal(); toast('Product added.'); go('products');
          } catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    editProduct: function (id) {
      var p = C.findProduct(id);
      openModal('Edit product', productForm(p));
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Save changes', primary: true, onClick: function () {
          try {
            C.updateProduct(id, {
              sku: document.getElementById('pf-sku').value, name: document.getElementById('pf-name').value,
              unit: document.getElementById('pf-unit').value, category: document.getElementById('pf-cat').value,
              purchasePrice: document.getElementById('pf-pp').value, sellingPrice: document.getElementById('pf-sp').value,
              reorderPoint: document.getElementById('pf-rp').value, minStock: document.getElementById('pf-min').value,
              maxStock: document.getElementById('pf-max').value
            });
            closeModal(); toast('Product updated.'); go('products');
          } catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    delProduct: function (id) {
      var p = C.findProduct(id);
      if (!confirm('Delete "' + p.name + '"? Only possible with no stock, ledger, or PO history.')) return;
      try { C.deleteProduct(id); toast('Product deleted.'); go('products'); }
      catch (e) { toast(e.message, true); }
    },
    importProducts: function () {
      openModal('Import products (CSV)',
        '<p class="progress">Columns: <span class="mono">sku, name, unit, category, purchase_price, selling_price, reorder_point, min_stock, max_stock</span>. Existing SKUs are updated.</p>' +
        '<div class="field"><label>CSV file</label><input type="file" id="imp-file" accept=".csv"></div>');
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Import', primary: true, onClick: function () {
          var inp = document.getElementById('imp-file');
          if (!inp.files.length) { toast('Choose a CSV file first.', true); return; }
          var rd = new FileReader();
          rd.onload = function () {
            try {
              var r = C.importProductsCSV(rd.result);
              closeModal();
              toast('Imported: ' + r.added + ' added, ' + r.updated + ' updated' + (r.errors.length ? ' · ' + r.errors.length + ' errors' : '') + '.');
              if (r.errors.length) console.warn(r.errors);
              go('products');
            } catch (e) { toast(e.message, true); }
          };
          rd.readAsText(inp.files[0]);
        } }
      ]);
    },
    exportProducts: function () { download('products.csv', C.exportProductsCSV()); toast('Products CSV downloaded.'); },
    exportMovements: function () { download('movements.csv', C.exportMovementsCSV()); toast('Movements CSV downloaded.'); },
    exportValuation: function () { download('valuation.csv', C.exportValuationCSV()); toast('Valuation CSV downloaded.'); },

    /* warehouses */
    addWarehouse: function () {
      openModal('Add warehouse',
        f('Name *', '<input id="wf-name" placeholder="e.g. Main Warehouse">') +
        f('Location', '<input id="wf-loc" placeholder="City / address">'));
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Save', primary: true, onClick: function () {
          try { C.addWarehouse({ name: document.getElementById('wf-name').value, location: document.getElementById('wf-loc').value }); closeModal(); toast('Warehouse added.'); go('warehouses'); }
          catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    editWarehouse: function (id) {
      var w = C.findWarehouse(id);
      openModal('Rename warehouse',
        f('Name *', '<input id="wf-name" value="' + esc(w.name) + '">') +
        f('Location', '<input id="wf-loc" value="' + esc(w.location) + '">'));
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Save', primary: true, onClick: function () {
          try { C.updateWarehouse(id, { name: document.getElementById('wf-name').value, location: document.getElementById('wf-loc').value }); closeModal(); toast('Warehouse updated.'); go('warehouses'); }
          catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    delWarehouse: function (id) {
      var w = C.findWarehouse(id);
      if (!confirm('Delete warehouse "' + w.name + '"? Only possible when empty with no ledger history.')) return;
      try { C.deleteWarehouse(id); toast('Warehouse deleted.'); go('warehouses'); }
      catch (e) { toast(e.message, true); }
    },

    /* movements */
    newMove: function (type) {
      var st = C.getState();
      if (!st.products.length || !st.warehouses.length) { toast('Add a product and a warehouse first.', true); return; }
      var html = '<div class="form-grid">' +
        f('Product *', '<select id="mv-prod">' + productOptions('') + '</select>') +
        f('Quantity *', '<input id="mv-qty" type="number" min="1" step="1" value="1">') +
        (type === 'transfer'
          ? f('From warehouse *', '<select id="mv-from">' + warehouseOptions('') + '</select>') + f('To warehouse *', '<select id="mv-to">' + warehouseOptions(st.warehouses[1] ? st.warehouses[1].id : '') + '</select>')
          : f('Warehouse *', '<select id="mv-wh">' + warehouseOptions('') + '</select>')) +
        (type === 'adjustment'
          ? f('Direction', '<select id="mv-dir"><option value="up">Increase</option><option value="down">Decrease</option></select>') +
            f('Reason *', '<input id="mv-reason" placeholder="e.g. cycle count correction">')
          : f('Doc ref', '<input id="mv-doc" placeholder="e.g. SO-0001">')) +
        f('Note', '<input id="mv-note" placeholder="Optional note">') +
        '</div>';
      openModal({ 'in': 'Stock in', 'out': 'Stock out', 'transfer': 'Transfer stock', 'adjustment': 'Stock adjustment' }[type], html);
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Record movement', primary: true, onClick: function () {
          try {
            var prod = document.getElementById('mv-prod').value;
            var qty = Number(document.getElementById('mv-qty').value);
            var note = document.getElementById('mv-note').value;
            if (type === 'in') C.stockIn(document.getElementById('mv-wh').value, prod, qty, document.getElementById('mv-doc').value, note);
            else if (type === 'out') C.stockOut(document.getElementById('mv-wh').value, prod, qty, document.getElementById('mv-doc').value, note);
            else if (type === 'transfer') C.transfer(document.getElementById('mv-from').value, document.getElementById('mv-to').value, prod, qty, note);
            else C.adjust(document.getElementById('mv-wh').value, prod, qty, document.getElementById('mv-dir').value, document.getElementById('mv-reason').value, note);
            closeModal(); toast('Movement recorded.'); go('stock');
          } catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    applyFilters: function () {
      var rows = C.listMovements({
        type: document.getElementById('flt-type').value || undefined,
        warehouseId: document.getElementById('flt-wh').value || undefined,
        q: document.getElementById('flt-q').value || undefined
      });
      document.getElementById('mv-list').innerHTML = movementTable(rows);
    },

    /* purchase orders */
    addPO: function () {
      var st = C.getState();
      if (!st.vendors.length) { toast('Add a vendor first.', true); return; }
      if (!st.products.length) { toast('Add a product first.', true); return; }
      openModal('New purchase order',
        '<div class="form-grid">' +
        f('Vendor *', '<select id="po-vendor">' + vendorOptions('') + '</select>') +
        f('Expected date', '<input id="po-exp" type="date">') +
        '</div><h4 style="margin:14px 0 8px">Lines</h4><div id="po-lines"></div>' +
        '<button class="btn small" onclick="VQUI.poAddLine()">+ Add line</button>' +
        f('Notes', '<textarea id="po-notes"></textarea>'), true);
      UI.poAddLine();
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Create PO (Draft)', primary: true, onClick: function () {
          try {
            var items = [];
            Array.prototype.slice.call(document.querySelectorAll('.po-line')).forEach(function (el) {
              items.push({
                productId: el.querySelector('.pl-prod').value,
                qty: Number(el.querySelector('.pl-qty').value),
                unitCost: Number(el.querySelector('.pl-cost').value)
              });
            });
            var po = C.createPO({ vendorId: document.getElementById('po-vendor').value, items: items, expectedDate: document.getElementById('po-exp').value, notes: document.getElementById('po-notes').value });
            closeModal(); toast('PO ' + po.number + ' created as Draft.'); go('pos');
          } catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    poAddLine: function () {
      var div = document.getElementById('po-lines');
      var el = document.createElement('div');
      el.className = 'po-line';
      el.innerHTML = '<div class="field"><label>Product</label><select class="pl-prod">' + productOptions('') + '</select></div>' +
        '<div class="field"><label>Qty</label><input class="pl-qty" type="number" min="1" step="1" value="10"></div>' +
        '<div class="field"><label>Unit cost (₹)</label><input class="pl-cost" type="number" min="0" step="0.01" value="0"></div>' +
        '<div><button class="btn small danger" onclick="this.closest(\'.po-line\').remove()">✕</button></div>';
      div.appendChild(el);
    },
    poDetail: function (id) {
      var po = C.findPO(id);
      var v = C.findVendor(po.vendorId);
      var lines = po.items.map(function (it, i) {
        var p = C.findProduct(it.productId);
        var rem = it.qty - it.received;
        return '<tr><td><span class="mono">' + esc(p ? p.sku : '') + '</span> ' + esc(p ? p.name : '') + '</td>' +
          '<td class="num">' + it.qty + '</td><td class="num">' + inr(it.unitCost) + '</td>' +
          '<td class="num">' + it.received + '</td><td class="num"><strong>' + rem + '</strong></td>' +
          '<td class="num">' + inr(it.qty * it.unitCost) + '</td>' +
          ((po.status === 'Sent' || po.status === 'Partially Received')
            ? '<td><input type="number" min="0" max="' + rem + '" step="1" value="' + rem + '" id="rc-' + i + '" style="width:80px;border:1px solid var(--line);border-radius:6px;padding:5px 8px"></td>'
            : '<td></td>') + '</tr>';
      }).join('');
      var canReceive = (po.status === 'Sent' || po.status === 'Partially Received');
      openModal('PO ' + po.number,
        '<p class="progress">Vendor: <strong>' + esc(v ? v.name : '') + '</strong> · Created ' + fmtDay(po.date) + (po.expectedDate ? ' · Expected ' + esc(po.expectedDate) : '') + '</p>' +
        '<p>' + poBadge(po.status) + '</p>' +
        '<table><thead><tr><th>Product</th><th class="num">Ordered</th><th class="num">Unit cost</th><th class="num">Received</th><th class="num">Remaining</th><th class="num">Line total</th>' + (canReceive ? '<th>Receive qty</th>' : '<th></th>') + '</tr></thead>' +
        '<tbody>' + lines + '</tbody></table>' +
        '<p style="text-align:right"><strong>PO total: ' + inr(C.poTotal(po)) + '</strong></p>' +
        (canReceive ? '<div class="form-grid">' + f('Receive into warehouse *', '<select id="rc-wh">' + warehouseOptions('') + '</select>') + '</div>' : '') +
        (po.notes ? '<p class="progress">Notes: ' + esc(po.notes) + '</p>' : ''), true);
      var btns = [{ label: 'Close', onClick: closeModal }];
      if (po.status === 'Draft') btns.push({ label: 'Mark as Sent', primary: true, onClick: function () { try { C.setPOStatus(id, 'Sent'); closeModal(); toast('PO sent to vendor.'); go('pos'); } catch (e) { toast(e.message, true); } } });
      if (po.status === 'Draft' || po.status === 'Sent') btns.push({ label: 'Cancel PO', danger: true, onClick: function () { if (!confirm('Cancel this PO?')) return; try { C.setPOStatus(id, 'Cancelled'); closeModal(); toast('PO cancelled.'); go('pos'); } catch (e) { toast(e.message, true); } } });
      if (canReceive) btns.push({ label: 'Receive stock', primary: true, onClick: function () {
        try {
          var receipts = [];
          po.items.forEach(function (it, i) {
            var el = document.getElementById('rc-' + i);
            var q = el ? Number(el.value) : 0;
            if (q > 0) receipts.push({ productId: it.productId, qty: q });
          });
          if (!receipts.length) { toast('Enter a receive quantity on at least one line.', true); return; }
          var r = C.receivePO(id, document.getElementById('rc-wh').value, receipts);
          closeModal(); toast('Received. PO is now ' + r.po.status + '.'); go('pos');
        } catch (e) { toast(e.message, true); }
      } });
      modalButtons(btns);
    },

    /* vendors */
    vendorForm: function (v) {
      v = v || {};
      return '<div class="form-grid">' +
        f('Name *', '<input id="vf-name" value="' + esc(v.name || '') + '">') +
        f('Phone', '<input id="vf-phone" value="' + esc(v.phone || '') + '">') +
        f('Email', '<input id="vf-email" value="' + esc(v.email || '') + '">') +
        f('Address', '<textarea id="vf-addr">' + esc(v.address || '') + '</textarea>') +
        '</div>';
    },
    addVendor: function () {
      openModal('Add vendor', UI.vendorForm());
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Save', primary: true, onClick: function () {
          try { C.addVendor({ name: document.getElementById('vf-name').value, phone: document.getElementById('vf-phone').value, email: document.getElementById('vf-email').value, address: document.getElementById('vf-addr').value }); closeModal(); toast('Vendor added.'); go('vendors'); }
          catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    editVendor: function (id) {
      openModal('Edit vendor', UI.vendorForm(C.findVendor(id)));
      modalButtons([
        { label: 'Cancel', onClick: closeModal },
        { label: 'Save', primary: true, onClick: function () {
          try { C.updateVendor(id, { name: document.getElementById('vf-name').value, phone: document.getElementById('vf-phone').value, email: document.getElementById('vf-email').value, address: document.getElementById('vf-addr').value }); closeModal(); toast('Vendor updated.'); go('vendors'); }
          catch (e) { toast(e.message, true); }
        } }
      ]);
    },
    delVendor: function (id) {
      if (!confirm('Delete this vendor?')) return;
      try { C.deleteVendor(id); toast('Vendor deleted.'); go('vendors'); }
      catch (e) { toast(e.message, true); }
    },

    /* settings */
    backup: function () { download('vq-inventory-backup.json', JSON.stringify(C.getState(), null, 2), 'application/json'); toast('Backup downloaded.'); },
    restore: function (inp) {
      if (!inp.files.length) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var data = JSON.parse(rd.result);
          if (!data.products || !data.warehouses) throw new Error('Not a valid backup file.');
          localStorage.setItem('vqim.data.v1', JSON.stringify(data));
          C.load(); toast('Backup restored.'); go('dashboard');
        } catch (e) { toast(e.message, true); }
      };
      rd.readAsText(inp.files[0]);
      inp.value = '';
    },
    seed: function () {
      if (!confirm('Load demo data? This replaces current data.')) return;
      C.seedDemo(); toast('Demo data loaded.'); go('dashboard');
    },
    wipe: function () {
      if (!confirm('Erase ALL data? This cannot be undone.')) return;
      C.reset(); toast('All data erased.'); go('dashboard');
    }
  };

  window.VQUI = UI;
  navBtns.forEach(function (b) { b.addEventListener('click', function () { go(b.dataset.view); }); });
  go('dashboard');
})();
