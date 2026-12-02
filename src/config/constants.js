const ROLES = ["ADMIN", "STAFF", "CUSTOMER"];

const STAFF_PERMISSIONS = [
  { code: "view_bookings", label: "View booking details" },
  { code: "checkin_checkout", label: "Guest check-in and check-out" },
  { code: "update_room_status", label: "Change room availability" },
  { code: "housekeeping", label: "Housekeeping" },
  { code: "maintenance", label: "Maintenance requests" },
  { code: "complaints", label: "Complaints and support tickets" },
  { code: "service_requests", label: "Guest service requests" },
  { code: "manage_payments", label: "Record and verify payments (financial)" },
  { code: "view_reports", label: "View and export reports (financial)" },
];

const ROLE_HOME = {
  ADMIN: "/panel/",
  STAFF: "/staff/",
  CUSTOMER: "/account/",
};

const ROOM_STATUSES = [
  "AVAILABLE",
  "OCCUPIED",
  "RESERVED",
  "CLEANING",
  "DIRTY",
  "INSPECTION",
  "MAINTENANCE",
  "UNAVAILABLE",
];

const STAFF_ROOM_STATUSES = ["AVAILABLE", "UNAVAILABLE", "CLEANING", "MAINTENANCE"];

const BOOKING_STATUSES = ["PENDING", "CONFIRMED", "CHECKED_IN", "CHECKED_OUT", "CANCELLED", "NO_SHOW", "EXPIRED"];

const PAYMENT_METHODS = [
  { value: "CASH", label: "Cash collected at hotel" },
];

const PAYMENT_STATUSES = ["PENDING", "SUCCESS", "FAILED"];
const SERVICE_ORDER_STATUSES = ["REQUESTED", "IN_PROGRESS", "DELIVERED", "CANCELLED"];
const TASK_KINDS = ["HOUSEKEEPING", "MAINTENANCE", "GENERAL"];
const TASK_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "INSPECTED"];
const TASK_PRIORITIES = ["LOW", "NORMAL", "HIGH"];
const COMPLAINT_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED"];
const TICKET_STATUSES = ["OPEN", "ANSWERED", "CLOSED"];
const DEPARTMENTS = ["RECEPTION", "HOUSEKEEPING", "MAINTENANCE", "ACCOUNTS", "RESTAURANT", "INVENTORY", "MANAGEMENT"];
const ID_TYPES = ["AADHAAR", "PASSPORT", "DRIVING_LICENCE", "VOTER_ID"];
const GALLERY_SECTIONS = ["BANNER", "GALLERY", "DINING", "BANQUET", "FACILITY"];
const REVIEW_KINDS = ["HOTEL", "ROOM"];
const STOCK_KINDS = ["PURCHASE", "ISSUE"];

function displayLabel(value) {
  if (value === null || value === undefined || value === "") return "—";
  const map = { UPI: "UPI", CARD: "Debit/Credit Card", CASH: "Cash" };
  if (map[value]) return map[value];
  return String(value)
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function badgeClass(value) {
  const colour = {
    AVAILABLE: "success",
    CONFIRMED: "success",
    SUCCESS: "success",
    DONE: "success",
    RESOLVED: "success",
    DELIVERED: "success",
    Paid: "success",
    PENDING: "warning",
    RESERVED: "warning",
    CLEANING: "warning",
    OPEN: "warning",
    OCCUPIED: "primary",
    CHECKED_IN: "primary",
    IN_PROGRESS: "primary",
    CANCELLED: "danger",
    FAILED: "danger",
    MAINTENANCE: "danger",
  };
  return colour[String(value)] || "secondary";
}

module.exports = {
  ROLES,
  STAFF_PERMISSIONS,
  ROLE_HOME,
  ROOM_STATUSES,
  STAFF_ROOM_STATUSES,
  BOOKING_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  SERVICE_ORDER_STATUSES,
  TASK_KINDS,
  TASK_STATUSES,
  TASK_PRIORITIES,
  COMPLAINT_STATUSES,
  TICKET_STATUSES,
  DEPARTMENTS,
  ID_TYPES,
  GALLERY_SECTIONS,
  REVIEW_KINDS,
  STOCK_KINDS,
  displayLabel,
  badgeClass,
};
