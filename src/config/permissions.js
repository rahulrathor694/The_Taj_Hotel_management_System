const GROUPS = {
  rooms: ["view", "create", "update", "delete"],
  bookings: ["view", "create", "update", "cancel", "confirm"],
  guests: ["view", "checkin", "checkout"],
  payments: ["view", "record", "verify"], refunds: ["approve"],
  housekeeping: ["view", "assign", "update", "inspect"],
  maintenance: ["view", "assign", "update", "approve"],
  staff: ["view", "create", "update", "assign_permissions", "salary"],
  reports: ["view", "export"], services: ["view", "update", "manage"], inventory: ["manage"], restaurant: ["manage"],
  banquet: ["manage"], hr: ["manage"], settings: ["manage"], audit_logs: ["view"],
  content: ["manage"], expenses: ["manage"], support: ["manage"],
};
const CODES = Object.entries(GROUPS).flatMap(([g, actions]) => actions.map((a) => `${g}.${a}`));
// Existing installations keep their explicitly granted permissions until migrated to a role.
const LEGACY = {
  view_bookings: ["bookings.view", "guests.view"],
  checkin_checkout: ["bookings.confirm", "guests.checkin", "guests.checkout"],
  update_room_status: ["rooms.view", "rooms.update"],
  housekeeping: ["housekeeping.view", "housekeeping.update"],
  maintenance: ["maintenance.view", "maintenance.update"],
  complaints: ["support.manage"], service_requests: ["restaurant.manage"],
  manage_payments: ["payments.view", "payments.record", "payments.verify"],
  view_reports: ["reports.view", "reports.export"],
};
const templates = {
  HOTEL_MANAGER: CODES.filter((c) => !["staff.assign_permissions", "staff.salary", "settings.manage", "audit_logs.view"].includes(c)),
  FRONT_OFFICE_MANAGER: ["rooms.view", "rooms.update", "bookings.view", "bookings.create", "bookings.update", "bookings.cancel", "bookings.confirm", "guests.view", "guests.checkin", "guests.checkout", "support.manage"],
  RECEPTIONIST: ["rooms.view", "bookings.view", "bookings.create", "bookings.confirm", "guests.view", "guests.checkin", "guests.checkout", "payments.record"],
  RESERVATION_STAFF: ["rooms.view", "bookings.view", "bookings.create", "bookings.update", "bookings.confirm", "bookings.cancel"],
  HOUSEKEEPING_MANAGER: ["housekeeping.view", "housekeeping.assign", "housekeeping.update", "housekeeping.inspect", "services.view", "services.manage"],
  HOUSEKEEPING_STAFF: ["housekeeping.view", "housekeeping.update"],
  GUEST_SERVICES_MANAGER: ["services.view", "services.manage"],
  GUEST_SERVICES_STAFF: ["services.view", "services.update"],
  MAINTENANCE_MANAGER: ["maintenance.view", "maintenance.assign", "maintenance.update", "maintenance.approve"],
  MAINTENANCE_STAFF: ["maintenance.view", "maintenance.update"],
  ACCOUNTS_MANAGER: ["payments.view", "payments.record", "payments.verify", "refunds.approve", "reports.view", "reports.export", "expenses.manage"],
  ACCOUNTS_STAFF: ["payments.view", "payments.record", "reports.view"],
  RESTAURANT_MANAGER: ["restaurant.manage"], RESTAURANT_STAFF: ["restaurant.manage"],
  INVENTORY_MANAGER: ["inventory.manage"],
  KITCHEN_STAFF: ["restaurant.manage"],
  EVENT_MANAGER: ["banquet.manage"],
  HR_MANAGER: ["hr.manage", "staff.view", "staff.create", "staff.update"],
  HR_STAFF: ["hr.manage", "staff.view"],
  DEPARTMENT_MANAGER: ["housekeeping.view", "housekeeping.assign", "housekeeping.update", "housekeeping.inspect", "maintenance.view", "maintenance.assign", "maintenance.update", "maintenance.approve", "staff.view", "staff.create", "staff.update", "services.view", "services.manage"],
};
module.exports = { GROUPS, CODES, LEGACY, templates };
