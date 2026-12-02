const { query, queryOne, withTransaction } = require("../config/database");
const { assertCan } = require("./authorizationService");
const { notify } = require("./auditService");
const rules = require("./rulesService");
const { id, integer, problem } = require("./operationsService");
const { isEmail, cleanMobile } = require("../utils/validators");

function access(actor) { assertCan(actor, "inventory.manage", { department: "INVENTORY" }); }
function note(value) { const s = String(value || "").trim(); if (!s || s.length > 200) throw problem("Enter an audit note of at most 200 characters."); return s; }
function key(value) { const s = String(value || ""); if (!/^[a-zA-Z0-9_-]{16,80}$/.test(s)) throw problem("Reload the stock form and try again."); return s; }
function cost(value) { let amount; try { amount = rules.toPaise(value); } catch { throw problem("Enter a valid unit cost."); } if (!Number.isSafeInteger(amount) || amount < 0) throw problem("Unit cost cannot be negative."); return amount; }
async function log(actor, message, conn) { await query("INSERT INTO activity_logs (user_id, action) VALUES (?, ?)", [actor.id, message.slice(0, 250)], conn); }

async function createSupplier(actor, body) {
  access(actor);
  const name = String(body.name || "").trim(), contact = String(body.contact_person || "").trim(), email = String(body.email || "").trim(), address = String(body.address || "").trim();
  if (!name || name.length > 120 || contact.length > 80 || address.length > 200 || (email && (!isEmail(email) || email.length > 254))) throw problem("Enter a supplier name and valid contact details.");
  let mobile = "";
  if (body.mobile) { try { mobile = cleanMobile(body.mobile); } catch { throw problem("Enter a valid supplier phone number."); } }
  const result = await query("INSERT INTO suppliers (name, contact_person, email, mobile, address) VALUES (?, ?, ?, ?, ?)", [name, contact, email, mobile, address]);
  await log(actor, `Created supplier ${result.insertId}`);
  return result.insertId;
}

async function createInventoryItem(actor, body) {
  access(actor);
  const name = String(body.name || "").trim(), unit = String(body.unit || "").trim();
  if (!name || name.length > 100 || !unit || unit.length > 20) throw problem("Enter an item name and stock unit.");
  const reorder = integer(body.reorder_level || 0, 0, 1000000000, "Reorder level");
  const supplierId = body.supplier_id ? id(body.supplier_id, "supplier") : null;
  if (supplierId && !await queryOne("SELECT id FROM suppliers WHERE id = ?", [supplierId])) throw problem("Supplier not found.");
  const result = await query("INSERT INTO inventory (name, unit, quantity, reorder_level, supplier_id) VALUES (?, ?, 0, ?, ?)", [name, unit, reorder, supplierId]);
  await log(actor, `Created inventory item ${result.insertId}`);
  return result.insertId;
}

async function createPurchaseOrder(actor, body) {
  access(actor);
  const supplierId = id(body.supplier_id, "supplier"), entryKey = key(body.key), auditNote = note(body.note);
  if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 100) throw problem("A purchase order must contain one to one hundred stock items.");
  const lines = body.lines.map((line) => ({ itemId: id(line.item_id, "stock item"), quantity: integer(line.quantity, 1, 1000000000, "Ordered quantity"), unitCost: cost(line.unit_cost) })).sort((a, b) => a.itemId - b.itemId);
  if (new Set(lines.map((line) => line.itemId)).size !== lines.length) throw problem("Add each stock item only once to a purchase order.");
  return withTransaction(async (conn) => {
    const previous = await queryOne("SELECT * FROM purchase_orders WHERE entry_key = ?", [entryKey], conn);
    if (previous) {
      const existing = await query("SELECT * FROM purchase_order_lines WHERE order_id = ? ORDER BY item_id", [previous.id], conn);
      if (String(previous.supplier_id) !== String(supplierId) || existing.length !== lines.length || existing.some((line, i) => String(line.item_id) !== String(lines[i].itemId) || Number(line.ordered_qty) !== lines[i].quantity || rules.toPaise(line.unit_cost) !== lines[i].unitCost)) throw problem("This purchase key was already used for a different order.", 409);
      return previous;
    }
    if (!await queryOne("SELECT id FROM suppliers WHERE id = ?", [supplierId], conn)) throw problem("Supplier not found.");
    for (const line of lines) if (!await queryOne("SELECT id FROM inventory WHERE id = ?", [line.itemId], conn)) throw problem("A stock item no longer exists.");
    const result = await query("INSERT INTO purchase_orders (supplier_id, entry_key, note, actor_id) VALUES (?, ?, ?, ?)", [supplierId, entryKey, auditNote, actor.id], conn);
    for (const line of lines) await query("INSERT INTO purchase_order_lines (order_id, item_id, ordered_qty, unit_cost) VALUES (?, ?, ?, ?)", [result.insertId, line.itemId, line.quantity, rules.fromPaise(line.unitCost)], conn);
    await log(actor, `Created purchase order PO-${result.insertId}`, conn);
    return queryOne("SELECT * FROM purchase_orders WHERE id = ?", [result.insertId], conn);
  });
}

async function receivePurchaseOrder(actor, orderId, body) {
  access(actor);
  const purchaseId = id(orderId, "purchase order"), entryKey = key(body.key), auditNote = note(body.note);
  if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 100) throw problem("Enter at least one received quantity.");
  const received = body.lines.map((line) => ({ lineId: id(line.line_id, "purchase line"), quantity: integer(line.quantity, 1, 1000000000, "Received quantity") })).sort((a, b) => a.lineId - b.lineId);
  if (new Set(received.map((line) => line.lineId)).size !== received.length) throw problem("Receive each purchase line only once per goods receipt.");
  return withTransaction(async (conn) => {
    const order = await queryOne("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE", [purchaseId], conn);
    if (!order) throw problem("Purchase order not found.", 404);
    const previous = await queryOne("SELECT * FROM goods_receipts WHERE entry_key = ?", [entryKey], conn);
    if (previous) {
      const existing = await query("SELECT * FROM goods_receipt_lines WHERE receipt_id = ? ORDER BY order_line_id", [previous.id], conn);
      if (String(previous.order_id) !== String(order.id) || existing.length !== received.length || existing.some((line, i) => String(line.order_line_id) !== String(received[i].lineId) || Number(line.quantity) !== received[i].quantity)) throw problem("This receipt key was already used for different received goods.", 409);
      return previous;
    }
    if (!["OPEN", "PARTIAL"].includes(order.status)) throw problem("Only open purchase orders can receive goods.", 409);
    const lines = await query("SELECT * FROM purchase_order_lines WHERE order_id = ? ORDER BY item_id", [order.id], conn);
    const selected = [];
    for (const line of lines) {
      const delivery = received.find((candidate) => String(candidate.lineId) === String(line.id));
      if (delivery) {
        if (Number(line.received_qty) + delivery.quantity > Number(line.ordered_qty)) throw problem("Received quantity exceeds the purchase order's remaining quantity.", 409);
        const item = await queryOne("SELECT * FROM inventory WHERE id = ? FOR UPDATE", [line.item_id], conn);
        if (!item || Number(item.quantity) + delivery.quantity > 2147483647) throw problem("Stock quantity exceeds the supported limit.", 409);
        selected.push({ line, delivery });
      }
    }
    if (selected.length !== received.length) throw problem("A receipt line does not belong to this purchase order.", 404);
    const receipt = await query("INSERT INTO goods_receipts (order_id, entry_key, note, actor_id) VALUES (?, ?, ?, ?)", [order.id, entryKey, auditNote, actor.id], conn);
    for (const { line, delivery } of selected) {
      await query("UPDATE inventory SET quantity = quantity + ? WHERE id = ?", [delivery.quantity, line.item_id], conn);
      await query("UPDATE purchase_order_lines SET received_qty = received_qty + ? WHERE id = ?", [delivery.quantity, line.id], conn);
      const movement = await query("INSERT INTO stock_movements (item_id, kind, quantity, unit_cost, date, note) VALUES (?, 'PURCHASE', ?, ?, ?, ?)", [line.item_id, delivery.quantity, line.unit_cost, rules.todayIso(), `Goods receipt GRN-${receipt.insertId} / PO-${order.id}: ${auditNote}`.slice(0, 200)], conn);
      await query("INSERT INTO goods_receipt_lines (receipt_id, order_line_id, quantity, stock_movement_id) VALUES (?, ?, ?, ?)", [receipt.insertId, line.id, delivery.quantity, movement.insertId], conn);
    }
    const remaining = await queryOne("SELECT COUNT(*) AS n FROM purchase_order_lines WHERE order_id = ? AND received_qty < ordered_qty", [order.id], conn);
    await query("UPDATE purchase_orders SET status = ? WHERE id = ?", [Number(remaining.n) ? "PARTIAL" : "RECEIVED", order.id], conn);
    await log(actor, `Received goods GRN-${receipt.insertId} against PO-${order.id}`, conn);
    return queryOne("SELECT * FROM goods_receipts WHERE id = ?", [receipt.insertId], conn);
  });
}

async function cancelPurchaseOrder(actor, orderId) {
  access(actor);
  return withTransaction(async (conn) => {
    const order = await queryOne("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE", [id(orderId)], conn);
    if (!order) throw problem("Purchase order not found.", 404);
    if (!["OPEN", "PARTIAL"].includes(order.status)) throw problem("This purchase order cannot be cancelled.", 409);
    await query("UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = ?", [order.id], conn);
    await log(actor, `Cancelled unreceived remainder of PO-${order.id}; received goods preserved`, conn);
  });
}

async function moveInventory(actor, body) {
  access(actor);
  const itemId = id(body.item_id, "stock item"), kind = String(body.kind || ""), entryKey = key(body.key), auditNote = note(body.note);
  const quantity = integer(body.quantity, 1, 1000000000, "Stock quantity");
  if (!["ISSUE", "DAMAGE", "EXPIRY", "ADJUST"].includes(kind)) throw problem("Choose a valid stock movement.");
  if (kind === "ADJUST" && !["IN", "OUT"].includes(body.direction)) throw problem("Choose whether the adjustment increases or decreases stock.");
  const delta = kind === "ADJUST" && body.direction === "IN" ? quantity : -quantity;
  const department = String(body.department || "INVENTORY");
  if (!await queryOne("SELECT id FROM departments WHERE name = ?", [department])) throw problem("Select a configured department.");
  return withTransaction(async (conn) => {
    const item = await queryOne("SELECT * FROM inventory WHERE id = ? FOR UPDATE", [itemId], conn);
    if (!item) throw problem("Stock item not found.", 404);
    const previous = await queryOne("SELECT * FROM inventory_operations WHERE entry_key = ?", [entryKey], conn);
    if (previous) {
      if (String(previous.item_id) !== String(itemId) || previous.kind !== kind || Number(previous.delta) !== delta || previous.department !== department) throw problem("This stock key was already used for a different movement.", 409);
      return previous;
    }
    const balance = Number(item.quantity) + delta;
    if (balance < 0 || balance > 2147483647) throw problem("The stock movement would create an invalid or negative quantity.", 409);
    await query("UPDATE inventory SET quantity = ? WHERE id = ?", [balance, item.id], conn);
    const lastCost = await queryOne("SELECT unit_cost FROM stock_movements WHERE item_id = ? AND kind = 'PURCHASE' ORDER BY date DESC, id DESC LIMIT 1", [item.id], conn);
    const movement = await query("INSERT INTO stock_movements (item_id, kind, quantity, unit_cost, date, note) VALUES (?, ?, ?, ?, ?, ?)", [item.id, delta > 0 ? "PURCHASE" : "ISSUE", quantity, lastCost?.unit_cost || 0, rules.todayIso(), `${kind} / ${department}: ${auditNote}`.slice(0, 200)], conn);
    const result = await query("INSERT INTO inventory_operations (item_id, kind, delta, department, note, entry_key, actor_id, stock_movement_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [item.id, kind, delta, department, auditNote, entryKey, actor.id, movement.insertId], conn);
    await log(actor, `${kind} stock item ${item.id}: ${delta}; department ${department}`, conn);
    if (balance <= Number(item.reorder_level)) {
      const admins = await query("SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1", [], conn);
      for (const admin of admins) await notify(admin.id, `Low stock: ${item.name} has ${balance} ${item.unit} remaining.`, conn);
    }
    return queryOne("SELECT * FROM inventory_operations WHERE id = ?", [result.insertId], conn);
  });
}

module.exports = { createSupplier, createInventoryItem, createPurchaseOrder, receivePurchaseOrder, cancelPurchaseOrder, moveInventory };
