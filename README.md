# VQ Inventory Manager

Built by [VisionQuantech](https://visionquantech.com) — AI agents, apps & tools for small businesses.

Standalone, offline-first inventory management for small businesses — modeled on Zoho Inventory's core workflow. One HTML page + localStorage. No backend, no accounts, no monthly fee.

## Run it

```bash
cd ~/workspace/biz-software/inventory-manager
python3 -m http.server 8080
# open http://localhost:8080
```

It also runs by opening `index.html` directly in a browser (use the server for reliability). All data persists in `localStorage` (`vqim.data.v1`) — fully offline after first load.

## Features

| Area | What it does |
|---|---|
| **Product master** | SKU (unique), name, unit, category, purchase/selling price, reorder point, min/max stock |
| **Multi-warehouse** | Warehouses list; every product shows stock **per warehouse** + total — never a single global quantity |
| **Document-driven movements** | No direct quantity editing. Stock changes only via **Stock-In**, **Stock-Out**, **Transfer** (warehouse→warehouse), **Adjustment** (mandatory reason). Insufficient-stock operations are rejected. |
| **Immutable movement ledger** | Every movement = one append-only row (date, product, from/to, qty, doc ref, reason/note). Filterable by type, warehouse, free-text search. |
| **Purchase orders** | Create PO (vendor + line items) → Draft → Sent → **Partially Received** → Received / Cancelled. "Receive stock" posts PO-receive movements into a chosen warehouse and updates line `received` counts automatically. |
| **Vendors-lite** | Name, phone, email, address; linked to POs |
| **Low-stock alerts** | Dashboard banner + Reports page list every product at/below reorder point, per warehouse |
| **Stock valuation report** | Σ(qty × purchase price) per warehouse + grand total, per-product lines, print-friendly + CSV export |
| **CSV import/export** | Bulk product import (existing SKUs update), export products / movements / valuation |
| **Dashboard** | Inventory value, low-stock count, open POs, today's in/out, 7-day in-vs-out chart, recent movements |
| **Data control** | JSON backup download / restore, demo-data loader, full wipe |

## Files

- `index.html` — app shell (sidebar nav, modal, toast)
- `styles.css` — theme (light, responsive, print-friendly reports)
- `core.js` — DOM-free data layer: state, validation, movements, POs, alerts, valuation, CSV. Loadable in Node for tests.
- `app.js` — UI layer (all views, forms, modals) on top of `core.js`
- `README.md` — this file

## Data model (localStorage `vqim.data.v1`)

`products`, `warehouses`, `stock` (`"warehouseId:productId" → qty`), `movements` (append-only), `pos` (with line-level `received`), `vendors`, `seq.po` (PO numbering).

## Tests

`test-core.js` exercises the data layer in Node (localStorage shim): add product + warehouse, stock-in, transfer, PO create → partial receive → full receive, low-stock alerts, valuation math, CSV import/export round-trip. Run: `node test-core.js`.