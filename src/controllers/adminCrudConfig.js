const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const {
  GALLERY_SECTIONS,
  ROOM_STATUSES,
  STOCK_KINDS,
  TASK_KINDS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  displayLabel,
} = require("../config/constants");
const {
  DEMO_AMENITIES,
  DEMO_EXPENSE_CATEGORIES,
  DEMO_INVENTORY,
  DEMO_ROOM_TYPES,
  DEMO_ROOMS,
  DEMO_SUPPLIERS,
  DEMO_USERS,
} = require("../config/demoData");
const { cleanMobile } = require("../utils/validators");

async function loadCrudLookups() {
  if (!database.isDatabaseAvailable) {
    return {
      roomTypes: DEMO_ROOM_TYPES.map(({ id, name }) => ({ id, name })),
      amenities: DEMO_AMENITIES,
      rooms: DEMO_ROOMS.map(({ id, number }) => ({ id, number })),
      staffUsers: DEMO_USERS.filter((u) => u.role === "STAFF").map(({ id, full_name }) => ({ id, full_name })),
      suppliers: DEMO_SUPPLIERS.map(({ id, name }) => ({ id, name })),
      inventoryItems: DEMO_INVENTORY.map(({ id, name, quantity }) => ({ id, name, quantity })),
      expenseCategories: DEMO_EXPENSE_CATEGORIES,
    };
  }
  const [roomTypes, amenities, rooms, staffUsers, suppliers, inventoryItems, expenseCategories] = await Promise.all([
    query("SELECT id, name FROM room_types ORDER BY price"),
    query("SELECT id, name FROM amenities ORDER BY name"),
    query("SELECT id, number FROM rooms ORDER BY number"),
    query("SELECT id, full_name FROM users WHERE role = 'STAFF' ORDER BY full_name"),
    query("SELECT id, name FROM suppliers ORDER BY name"),
    query("SELECT id, name, quantity FROM inventory ORDER BY name"),
    query("SELECT id, name FROM expense_categories ORDER BY name"),
  ]);
  return { roomTypes, amenities, rooms, staffUsers, suppliers, inventoryItems, expenseCategories };
}

function getCrudSpecs(lookups) {
  const { roomTypes, amenities, rooms, staffUsers, suppliers, inventoryItems, expenseCategories } = lookups;

  return {
    rooms: {
      title: "Rooms",
      table: "rooms",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: `SELECT r.*, rt.name AS room_type_name FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id`,
      searchCol: "r.number",
      orderBy: "r.number ASC",
      columns: [
        { heading: "Number", get: (r) => r.number },
        { heading: "Floor", get: (r) => r.floor },
        { heading: "Category", get: (r) => r.room_type_name },
        { heading: "Status", get: (r) => displayLabel(r.status) },
        { heading: "Active", get: (r) => (r.is_active ? "Yes" : "No") },
      ],
      fields: [
        { name: "number", label: "Number", type: "text", required: true, maxLength: 10 },
        { name: "floor", label: "Floor", type: "number", required: true, value: 1 },
        {
          name: "room_type_id",
          label: "Room type",
          type: "select",
          required: true,
          options: roomTypes.map((rt) => ({ value: String(rt.id), label: rt.name })),
        },
        {
          name: "status",
          label: "Status",
          type: "select",
          required: true,
          value: "AVAILABLE",
          options: ROOM_STATUSES.map((s) => ({ value: s, label: displayLabel(s) })),
        },
        { name: "is_active", label: "Active", type: "checkbox", value: true },
      ],
      validateAndSave: async ({ body, existing }) => {
        const number = String(body.number || "").trim();
        const floor = Number(body.floor || 1);
        const roomTypeId = Number(body.room_type_id);
        const status = String(body.status || "AVAILABLE");
        const isActive = body.is_active ? 1 : 0;
        const errors = {};
        if (!number) errors.number = ["This field is required."];
        if (!Number.isInteger(floor)) errors.floor = ["Enter a valid floor number."];
        if (!roomTypeId) errors.room_type_id = ["Select a room category."];
        if (!ROOM_STATUSES.includes(status)) errors.status = ["Invalid status."];

        if (existing) {
          const occupied = await queryOne("SELECT id FROM bookings WHERE room_id = ? AND status = 'CHECKED_IN' LIMIT 1", [existing.id]);
          const manual = ["OCCUPIED", "RESERVED"].includes(status) && status !== existing.status;
          if (manual || (occupied && status !== "OCCUPIED")) {
            errors.status = ["Occupied and Reserved are managed by check-in and bookings."];
          }
        } else if (["OCCUPIED", "RESERVED"].includes(status)) {
          errors.status = ["Occupied and Reserved are managed by check-in and bookings."];
        }

        if (existing && status !== existing.status) errors.status = ["Change room status through Room Operations so operational checks are enforced."];
        if (existing && (roomTypeId !== Number(existing.room_type_id) || isActive !== Number(existing.is_active))) {
          const future = await queryOne("SELECT id FROM bookings WHERE room_id = ? AND status IN ('PENDING','CONFIRMED','CHECKED_IN') LIMIT 1", [existing.id]);
          if (future) errors.room_type_id = ["A room with active reservations cannot be recategorized or deactivated."];
        }
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query("UPDATE rooms SET number = ?, floor = ?, room_type_id = ?, status = ?, is_active = ? WHERE id = ?", [
            number,
            floor,
            roomTypeId,
            status,
            isActive,
            existing.id,
          ]);
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO rooms (number, floor, room_type_id, status, is_active) VALUES (?, ?, ?, ?, ?)",
          [number, floor, roomTypeId, status, isActive]
        );
        return { id: res.insertId };
      },
    },

    "room-types": {
      title: "Room categories",
      table: "room_types",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM room_types",
      searchCol: "name",
      orderBy: "price ASC",
      columns: [
        { heading: "Name", get: (r) => r.name },
        { heading: "Price", get: (r) => r.price },
        { heading: "Capacity", get: (r) => r.capacity },
        { heading: "Active", get: (r) => (r.is_active ? "Yes" : "No") },
      ],
      fields: [
        { name: "name", label: "Name", type: "text", required: true, maxLength: 60 },
        { name: "description", label: "Description", type: "textarea", rows: 3, required: true },
        { name: "price", label: "Price", type: "number", step: "0.01", min: 0, required: true },
        { name: "capacity", label: "Capacity", type: "number", min: 1, value: 2, required: true },
        {
          name: "amenities",
          label: "Amenities",
          type: "checkboxes",
          options: amenities.map((a) => ({ value: String(a.id), label: a.name })),
        },
        { name: "is_active", label: "Active", type: "checkbox", value: true },
      ],
      loadExtra: async (existing) => {
        if (!existing) return {};
        const rows = await query("SELECT amenity_id FROM room_amenities WHERE roomtype_id = ?", [existing.id]);
        return { amenities: rows.map((r) => String(r.amenity_id)) };
      },
      validateAndSave: async ({ body, existing }) => {
        const name = String(body.name || "").trim();
        const description = String(body.description || "").trim();
        const price = Number(body.price);
        const capacity = Number(body.capacity);
        const isActive = body.is_active ? 1 : 0;
        const selectedAmenities = [].concat(body.amenities || []).map(Number).filter(Boolean);
        const errors = {};
        if (!name) errors.name = ["This field is required."];
        if (!description) errors.description = ["This field is required."];
        if (!Number.isFinite(price) || price < 0) errors.price = ["Enter a valid price."];
        if (!Number.isInteger(capacity) || capacity < 1) errors.capacity = ["Capacity must be at least 1."];
        if (Object.keys(errors).length) return { errors };

        return withTransaction(async (conn) => {
          let id;
          if (existing) {
            await query(
              "UPDATE room_types SET name = ?, description = ?, price = ?, capacity = ?, is_active = ? WHERE id = ?",
              [name, description, price, capacity, isActive, existing.id],
              conn
            );
            id = existing.id;
            await query("DELETE FROM room_amenities WHERE roomtype_id = ?", [id], conn);
          } else {
            const res = await query(
              "INSERT INTO room_types (name, description, price, capacity, is_active) VALUES (?, ?, ?, ?, ?)",
              [name, description, price, capacity, isActive],
              conn
            );
            id = res.insertId;
          }
          for (const amId of selectedAmenities) {
            await query("INSERT IGNORE INTO room_amenities (roomtype_id, amenity_id) VALUES (?, ?)", [id, amId], conn);
          }
          return { id };
        });
      },
    },

    "room-images": {
      title: "Room photographs",
      table: "room_images",
      editable: true,
      deletable: true,
      uploadSubfolder: "rooms",
      listQuery: `SELECT ri.*, rt.name AS room_type_name FROM room_images ri JOIN room_types rt ON ri.room_type_id = rt.id`,
      searchCol: "ri.caption",
      orderBy: "ri.position ASC, ri.id ASC",
      columns: [
        { heading: "Category", get: (r) => r.room_type_name },
        { heading: "Caption", get: (r) => r.caption || "—" },
        { heading: "Order", get: (r) => r.position },
      ],
      fields: [
        {
          name: "room_type_id",
          label: "Room type",
          type: "select",
          required: true,
          options: roomTypes.map((rt) => ({ value: String(rt.id), label: rt.name })),
        },
        { name: "image", label: "Image", type: "file", accept: "image/*" },
        { name: "caption", label: "Caption", type: "text", maxLength: 120 },
        { name: "position", label: "Position", type: "number", min: 0, value: 0 },
      ],
      validateAndSave: async ({ body, file, existing }) => {
        const roomTypeId = Number(body.room_type_id);
        const caption = String(body.caption || "").trim();
        const position = Number(body.position || 0);
        const errors = {};
        if (!roomTypeId) errors.room_type_id = ["Select a room type."];
        if (!existing && !file) errors.image = ["Please upload an image file."];
        if (Object.keys(errors).length) return { errors };
        const imgPath = file ? (file.storedPath || `rooms/${file.filename}`) : existing.image;
        if (existing) {
          await query("UPDATE room_images SET room_type_id = ?, image = ?, caption = ?, position = ? WHERE id = ?", [
            roomTypeId,
            imgPath,
            caption,
            position,
            existing.id,
          ]);
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO room_images (room_type_id, image, caption, position) VALUES (?, ?, ?, ?)",
          [roomTypeId, imgPath, caption, position]
        );
        return { id: res.insertId };
      },
    },

    amenities: {
      title: "Room facilities",
      table: "amenities",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM amenities",
      searchCol: "name",
      orderBy: "name ASC",
      columns: [{ heading: "Name", get: (r) => r.name }],
      fields: [{ name: "name", label: "Name", type: "text", required: true, maxLength: 60 }],
      validateAndSave: async ({ body, existing }) => {
        const name = String(body.name || "").trim();
        if (!name) return { errors: { name: ["This field is required."] } };
        if (existing) {
          await query("UPDATE amenities SET name = ? WHERE id = ?", [name, existing.id]);
          return { id: existing.id };
        }
        const res = await query("INSERT INTO amenities (name) VALUES (?)", [name]);
        return { id: res.insertId };
      },
    },

    offers: {
      title: "Offers",
      table: "offers",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM offers",
      searchCol: "code",
      orderBy: "valid_to DESC",
      columns: [
        { heading: "Code", get: (r) => r.code },
        { heading: "Title", get: (r) => r.title },
        { heading: "Percent", get: (r) => r.percent },
        { heading: "Valid to", get: (r) => r.valid_to },
        { heading: "Active", get: (r) => (r.is_active ? "Yes" : "No") },
      ],
      fields: [
        { name: "code", label: "Code", type: "text", required: true, maxLength: 20 },
        { name: "title", label: "Title", type: "text", required: true, maxLength: 120 },
        { name: "percent", label: "Percent", type: "number", step: "0.01", min: 0, max: 90, required: true },
        { name: "min_nights", label: "Min nights", type: "number", min: 1, value: 1, required: true },
        { name: "valid_from", label: "Valid from", type: "date", required: true },
        { name: "valid_to", label: "Valid to", type: "date", required: true },
        { name: "is_active", label: "Active", type: "checkbox", value: true },
      ],
      validateAndSave: async ({ body, existing }) => {
        const code = String(body.code || "").trim().toUpperCase();
        const title = String(body.title || "").trim();
        const percent = Number(body.percent);
        const minNights = Number(body.min_nights || 1);
        const validFrom = String(body.valid_from || "").trim();
        const validTo = String(body.valid_to || "").trim();
        const isActive = body.is_active ? 1 : 0;
        const errors = {};
        if (!code) errors.code = ["This field is required."];
        if (!title) errors.title = ["This field is required."];
        if (!Number.isFinite(percent) || percent < 0 || percent > 90) errors.percent = ["Enter 0 to 90."];
        if (!validFrom) errors.valid_from = ["Required."];
        if (!validTo) errors.valid_to = ["Required."];
        if (validFrom && validTo && validTo < validFrom) errors.valid_to = ["Valid to must be on or after Valid from."];
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query(
            "UPDATE offers SET code = ?, title = ?, percent = ?, min_nights = ?, valid_from = ?, valid_to = ?, is_active = ? WHERE id = ?",
            [code, title, percent, minNights, validFrom, validTo, isActive, existing.id]
          );
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO offers (code, title, percent, min_nights, valid_from, valid_to, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [code, title, percent, minNights, validFrom, validTo, isActive]
        );
        return { id: res.insertId };
      },
    },

    services: {
      title: "Guest services",
      table: "services",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM services",
      searchCol: "name",
      orderBy: "name ASC",
      columns: [
        { heading: "Name", get: (r) => r.name },
        { heading: "Price", get: (r) => r.price },
        { heading: "Active", get: (r) => (r.is_active ? "Yes" : "No") },
      ],
      fields: [
        { name: "name", label: "Name", type: "text", required: true, maxLength: 80 },
        { name: "price", label: "Price", type: "number", step: "0.01", min: 0, required: true },
        { name: "is_active", label: "Active", type: "checkbox", value: true },
      ],
      validateAndSave: async ({ body, existing }) => {
        const name = String(body.name || "").trim();
        const price = Number(body.price);
        const isActive = body.is_active ? 1 : 0;
        const errors = {};
        if (!name) errors.name = ["This field is required."];
        if (!Number.isFinite(price) || price < 0) errors.price = ["Enter a valid price."];
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query("UPDATE services SET name = ?, price = ?, is_active = ? WHERE id = ?", [name, price, isActive, existing.id]);
          return { id: existing.id };
        }
        const res = await query("INSERT INTO services (name, price, is_active) VALUES (?, ?, ?)", [name, price, isActive]);
        return { id: res.insertId };
      },
    },

    tasks: {
      title: "Staff tasks",
      table: "tasks",
      editable: false,
      deletable: false,
      uploadSubfolder: null,
      listQuery: `SELECT t.*, r.number AS room_number, u.full_name AS assigned_name
                  FROM tasks t LEFT JOIN rooms r ON t.room_id = r.id LEFT JOIN users u ON t.assigned_to_id = u.id`,
      searchCol: "t.title",
      orderBy: "t.created_at DESC",
      columns: [
        { heading: "Title", get: (r) => r.title },
        { heading: "Type", get: (r) => displayLabel(r.kind) },
        { heading: "Room", get: (r) => r.room_number || "—" },
        { heading: "Assigned to", get: (r) => r.assigned_name || "—" },
        { heading: "Status", get: (r) => displayLabel(r.status) },
      ],
      fields: [
        { name: "kind", label: "Kind", type: "select", value: "GENERAL", options: TASK_KINDS.map((k) => ({ value: k, label: displayLabel(k) })) },
        { name: "title", label: "Title", type: "text", required: true, maxLength: 150 },
        { name: "details", label: "Details", type: "textarea", rows: 3 },
        { name: "room_id", label: "Room", type: "select", options: [{ value: "", label: "---------" }, ...rooms.map((r) => ({ value: String(r.id), label: `Room ${r.number}` }))] },
        { name: "assigned_to_id", label: "Assigned to", type: "select", options: [{ value: "", label: "---------" }, ...staffUsers.map((u) => ({ value: String(u.id), label: u.full_name }))] },
        { name: "priority", label: "Priority", type: "select", value: "NORMAL", options: TASK_PRIORITIES.map((p) => ({ value: p, label: displayLabel(p) })) },
        { name: "status", label: "Status", type: "select", value: "OPEN", options: TASK_STATUSES.map((s) => ({ value: s, label: displayLabel(s) })) },
      ],
      validateAndSave: async ({ body, existing }) => {
        const kind = String(body.kind || "GENERAL");
        const title = String(body.title || "").trim();
        const details = String(body.details || "").trim();
        const roomId = body.room_id ? Number(body.room_id) : null;
        const assignedId = body.assigned_to_id ? Number(body.assigned_to_id) : null;
        const priority = String(body.priority || "NORMAL");
        const status = String(body.status || "OPEN");
        const errors = {};
        if (!title) errors.title = ["This field is required."];
        if (!TASK_KINDS.includes(kind)) errors.kind = ["Invalid type."];
        if (!TASK_PRIORITIES.includes(priority)) errors.priority = ["Invalid priority."];
        if (!TASK_STATUSES.includes(status)) errors.status = ["Invalid status."];
        if (status !== "OPEN") errors.status = ["New tasks start open. Use the task workflow for progress and inspection."];
        if (existing) errors.status = ["Use the task workflow for all updates."];
        if (assignedId) {
          const employee = await queryOne("SELECT s.user_id FROM staff s JOIN users u ON s.user_id = u.id WHERE s.user_id = ? AND u.is_active = 1 AND s.department = ?", [assignedId, kind]);
          if (!employee) errors.assigned_to_id = ["Choose an active employee in this task's department."];
        }
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query(
            "UPDATE tasks SET kind = ?, title = ?, details = ?, room_id = ?, assigned_to_id = ?, priority = ?, status = ? WHERE id = ?",
            [kind, title, details, roomId, assignedId, priority, status, existing.id]
          );
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO tasks (kind, title, details, room_id, assigned_to_id, priority, status) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [kind, title, details, roomId, assignedId, priority, status]
        );
        return { id: res.insertId };
      },
    },

    suppliers: {
      title: "Suppliers",
      table: "suppliers",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM suppliers",
      searchCol: "name",
      orderBy: "name ASC",
      columns: [
        { heading: "Name", get: (r) => r.name },
        { heading: "Contact", get: (r) => r.contact_person || "—" },
        { heading: "Mobile", get: (r) => r.mobile || "—" },
      ],
      fields: [
        { name: "name", label: "Name", type: "text", required: true, maxLength: 120 },
        { name: "contact_person", label: "Contact person", type: "text", maxLength: 80 },
        { name: "mobile", label: "Mobile", type: "text", maxLength: 15 },
        { name: "email", label: "Email", type: "email" },
        { name: "address", label: "Address", type: "text", maxLength: 200 },
      ],
      validateAndSave: async ({ body, existing }) => {
        const name = String(body.name || "").trim();
        const contactPerson = String(body.contact_person || "").trim();
        let mobile = String(body.mobile || "").trim();
        const email = String(body.email || "").trim();
        const address = String(body.address || "").trim();
        const errors = {};
        if (!name) errors.name = ["This field is required."];
        if (mobile) {
          try {
            mobile = cleanMobile(mobile);
          } catch (err) {
            errors.mobile = [err.message];
          }
        }
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query("UPDATE suppliers SET name = ?, contact_person = ?, mobile = ?, email = ?, address = ? WHERE id = ?", [
            name,
            contactPerson,
            mobile,
            email,
            address,
            existing.id,
          ]);
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO suppliers (name, contact_person, mobile, email, address) VALUES (?, ?, ?, ?, ?)",
          [name, contactPerson, mobile, email, address]
        );
        return { id: res.insertId };
      },
    },

    inventory: {
      title: "Inventory",
      table: "inventory",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM inventory",
      searchCol: "name",
      orderBy: "name ASC",
      columns: [
        { heading: "Item", get: (r) => r.name },
        { heading: "Stock", get: (r) => r.quantity },
        { heading: "Unit", get: (r) => r.unit },
        { heading: "Reorder at", get: (r) => r.reorder_level },
        { heading: "Low", get: (r) => (r.quantity <= r.reorder_level ? "Yes" : "No") },
      ],
      fields: [
        { name: "name", label: "Name", type: "text", required: true, maxLength: 100 },
        { name: "unit", label: "Unit", type: "text", value: "pcs", required: true, maxLength: 20 },
        { name: "reorder_level", label: "Reorder level", type: "number", min: 0, value: 10, required: true },
        {
          name: "supplier_id",
          label: "Supplier",
          type: "select",
          options: [{ value: "", label: "---------" }, ...suppliers.map((s) => ({ value: String(s.id), label: s.name }))],
        },
      ],
      validateAndSave: async ({ body, existing }) => {
        const name = String(body.name || "").trim();
        const unit = String(body.unit || "pcs").trim();
        const reorderLevel = Number(body.reorder_level || 0);
        const supplierId = body.supplier_id ? Number(body.supplier_id) : null;
        const errors = {};
        if (!name) errors.name = ["This field is required."];
        if (!unit) errors.unit = ["This field is required."];
        if (!Number.isInteger(reorderLevel) || reorderLevel < 0) errors.reorder_level = ["Enter 0 or higher."];
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query("UPDATE inventory SET name = ?, unit = ?, reorder_level = ?, supplier_id = ? WHERE id = ?", [
            name,
            unit,
            reorderLevel,
            supplierId,
            existing.id,
          ]);
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO inventory (name, unit, quantity, reorder_level, supplier_id) VALUES (?, ?, 0, ?, ?)",
          [name, unit, reorderLevel, supplierId]
        );
        return { id: res.insertId };
      },
    },

    stock: {
      title: "Purchases and stock issues",
      table: "stock_movements",
      editable: false,
      deletable: false,
      uploadSubfolder: null,
      listQuery: `SELECT sm.*, i.name AS item_name FROM stock_movements sm JOIN inventory i ON sm.item_id = i.id`,
      searchCol: "i.name",
      orderBy: "sm.date DESC, sm.id DESC",
      columns: [
        { heading: "Date", get: (r) => r.date },
        { heading: "Item", get: (r) => r.item_name },
        { heading: "Type", get: (r) => displayLabel(r.kind) },
        { heading: "Qty", get: (r) => r.quantity },
        { heading: "Unit cost", get: (r) => r.unit_cost },
      ],
      fields: [
        {
          name: "item_id",
          label: "Item",
          type: "select",
          required: true,
          options: inventoryItems.map((i) => ({ value: String(i.id), label: `${i.name} (stock: ${i.quantity})` })),
        },
        { name: "kind", label: "Kind", type: "select", required: true, options: STOCK_KINDS.map((k) => ({ value: k, label: displayLabel(k) })) },
        { name: "quantity", label: "Quantity", type: "number", min: 1, required: true },
        { name: "unit_cost", label: "Unit cost", type: "number", step: "0.01", min: 0, value: "0.00", required: true },
        { name: "date", label: "Date", type: "date", required: true },
        { name: "note", label: "Note", type: "text", maxLength: 200 },
      ],
      validateAndSave: async ({ body }) => {
        const itemId = Number(body.item_id);
        const kind = String(body.kind || "");
        const qty = Number(body.quantity);
        const unitCost = Number(body.unit_cost || 0);
        const date = String(body.date || "").trim();
        const note = String(body.note || "").trim();
        const errors = {};
        if (!itemId) errors.item_id = ["Select an item."];
        if (!STOCK_KINDS.includes(kind)) errors.kind = ["Invalid type."];
        if (!Number.isInteger(qty) || qty < 1) errors.quantity = ["Quantity must be at least 1."];
        if (!date) errors.date = ["Required."];
        if (!Number.isFinite(unitCost) || unitCost < 0) errors.unit_cost = ["Unit cost cannot be negative."];
        if (Object.keys(errors).length) return { errors };

        return withTransaction(async (conn) => {
          const item = await queryOne("SELECT * FROM inventory WHERE id = ? FOR UPDATE", [itemId], conn);
          if (!item) return { errors: { item_id: ["Item not found."] } };
          const change = kind === "PURCHASE" ? qty : -qty;
          if (item.quantity + change < 0) {
            return { errors: { quantity: [`Only ${item.quantity} in stock.`] } };
          }
          await query("UPDATE inventory SET quantity = quantity + ? WHERE id = ?", [change, item.id], conn);
          const res = await query(
            "INSERT INTO stock_movements (item_id, kind, quantity, unit_cost, date, note) VALUES (?, ?, ?, ?, ?, ?)",
            [item.id, kind, qty, unitCost, date, note],
            conn
          );
          return { id: res.insertId };
        });
      },
    },

    "expense-categories": {
      title: "Expense categories",
      table: "expense_categories",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM expense_categories",
      searchCol: "name",
      orderBy: "name ASC",
      columns: [{ heading: "Name", get: (r) => r.name }],
      fields: [{ name: "name", label: "Name", type: "text", required: true, maxLength: 60 }],
      validateAndSave: async ({ body, existing }) => {
        const name = String(body.name || "").trim();
        if (!name) return { errors: { name: ["This field is required."] } };
        if (existing) {
          await query("UPDATE expense_categories SET name = ? WHERE id = ?", [name, existing.id]);
          return { id: existing.id };
        }
        const res = await query("INSERT INTO expense_categories (name) VALUES (?)", [name]);
        return { id: res.insertId };
      },
    },

    expenses: {
      title: "Expenses",
      table: "expenses",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: `SELECT e.*, ec.name AS category_name FROM expenses e JOIN expense_categories ec ON e.category_id = ec.id`,
      searchCol: "e.description",
      orderBy: "e.date DESC, e.id DESC",
      columns: [
        { heading: "Date", get: (r) => r.date },
        { heading: "Category", get: (r) => r.category_name },
        { heading: "Description", get: (r) => r.description },
        { heading: "Amount", get: (r) => r.amount },
      ],
      fields: [
        {
          name: "category_id",
          label: "Category",
          type: "select",
          required: true,
          options: expenseCategories.map((c) => ({ value: String(c.id), label: c.name })),
        },
        { name: "description", label: "Description", type: "text", required: true, maxLength: 200 },
        { name: "amount", label: "Amount", type: "number", step: "0.01", min: 0, required: true },
        { name: "date", label: "Date", type: "date", required: true },
        {
          name: "supplier_id",
          label: "Supplier",
          type: "select",
          options: [{ value: "", label: "---------" }, ...suppliers.map((s) => ({ value: String(s.id), label: s.name }))],
        },
      ],
      validateAndSave: async ({ body, existing }) => {
        const categoryId = Number(body.category_id);
        const description = String(body.description || "").trim();
        const amount = Number(body.amount);
        const date = String(body.date || "").trim();
        const supplierId = body.supplier_id ? Number(body.supplier_id) : null;
        const errors = {};
        if (!categoryId) errors.category_id = ["Select a category."];
        if (!description) errors.description = ["This field is required."];
        if (!Number.isFinite(amount) || amount < 0) errors.amount = ["Enter a valid amount."];
        if (!date) errors.date = ["Required."];
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query(
            "UPDATE expenses SET category_id = ?, description = ?, amount = ?, date = ?, supplier_id = ? WHERE id = ?",
            [categoryId, description, amount, date, supplierId, existing.id]
          );
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO expenses (category_id, description, amount, date, supplier_id) VALUES (?, ?, ?, ?, ?)",
          [categoryId, description, amount, date, supplierId]
        );
        return { id: res.insertId };
      },
    },

    gallery: {
      title: "Website banners and photographs",
      table: "gallery_images",
      editable: true,
      deletable: true,
      uploadSubfolder: "gallery",
      listQuery: "SELECT * FROM gallery_images",
      searchCol: "title",
      orderBy: "section ASC, position ASC, id ASC",
      columns: [
        { heading: "Title", get: (r) => r.title },
        { heading: "Section", get: (r) => displayLabel(r.section) },
        { heading: "Active", get: (r) => (r.is_active ? "Yes" : "No") },
      ],
      fields: [
        { name: "section", label: "Section", type: "select", value: "GALLERY", options: GALLERY_SECTIONS.map((s) => ({ value: s, label: displayLabel(s) })) },
        { name: "title", label: "Title", type: "text", required: true, maxLength: 100 },
        { name: "text", label: "Text", type: "text", maxLength: 300 },
        { name: "image", label: "Image", type: "file", accept: "image/*" },
        { name: "position", label: "Position", type: "number", min: 0, value: 0 },
        { name: "is_active", label: "Active", type: "checkbox", value: true },
      ],
      validateAndSave: async ({ body, file, existing }) => {
        const section = String(body.section || "GALLERY");
        const title = String(body.title || "").trim();
        const text = String(body.text || "").trim();
        const position = Number(body.position || 0);
        const isActive = body.is_active ? 1 : 0;
        const errors = {};
        if (!GALLERY_SECTIONS.includes(section)) errors.section = ["Invalid section."];
        if (!title) errors.title = ["This field is required."];
        if (!existing && !file) errors.image = ["Please upload an image file."];
        if (Object.keys(errors).length) return { errors };
        const imgPath = file ? (file.storedPath || `gallery/${file.filename}`) : existing.image;
        if (existing) {
          await query(
            "UPDATE gallery_images SET section = ?, title = ?, text = ?, image = ?, position = ?, is_active = ? WHERE id = ?",
            [section, title, text, imgPath, position, isActive, existing.id]
          );
          return { id: existing.id };
        }
        const res = await query(
          "INSERT INTO gallery_images (section, title, text, image, position, is_active) VALUES (?, ?, ?, ?, ?, ?)",
          [section, title, text, imgPath, position, isActive]
        );
        return { id: res.insertId };
      },
    },

    faqs: {
      title: "FAQs",
      table: "faqs",
      editable: true,
      deletable: true,
      uploadSubfolder: null,
      listQuery: "SELECT * FROM faqs",
      searchCol: "question",
      orderBy: "position ASC, id ASC",
      columns: [
        { heading: "Question", get: (r) => r.question },
        { heading: "Order", get: (r) => r.position },
      ],
      fields: [
        { name: "question", label: "Question", type: "text", required: true, maxLength: 200 },
        { name: "answer", label: "Answer", type: "textarea", rows: 4, required: true },
        { name: "position", label: "Position", type: "number", min: 0, value: 0 },
      ],
      validateAndSave: async ({ body, existing }) => {
        const question = String(body.question || "").trim();
        const answer = String(body.answer || "").trim();
        const position = Number(body.position || 0);
        const errors = {};
        if (!question) errors.question = ["This field is required."];
        if (!answer) errors.answer = ["This field is required."];
        if (Object.keys(errors).length) return { errors };
        if (existing) {
          await query("UPDATE faqs SET question = ?, answer = ?, position = ? WHERE id = ?", [question, answer, position, existing.id]);
          return { id: existing.id };
        }
        const res = await query("INSERT INTO faqs (question, answer, position) VALUES (?, ?, ?)", [question, answer, position]);
        return { id: res.insertId };
      },
    },
  };
}

module.exports = {
  loadCrudLookups,
  getCrudSpecs,
};
