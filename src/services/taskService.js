const { query, queryOne, withTransaction } = require("../config/database");
const { assertCan, can } = require("./authorizationService");
const { notify } = require("./auditService");

async function updateTask(taskId, status, actor, resolution = "") {
  return withTransaction(async (conn) => {
    const task = await queryOne("SELECT * FROM tasks WHERE id = ? FOR UPDATE", [taskId], conn);
    if (!task) throw Object.assign(new Error("Task not found."), { status: 404 });
    const group = task.kind === "MAINTENANCE" ? "maintenance" : "housekeeping";
    const resource = { ...task, department: task.kind };
    assertCan(actor, `${group}.update`, resource);
    const transitions = { OPEN: ["IN_PROGRESS"], IN_PROGRESS: ["DONE"], DONE: ["IN_PROGRESS", "INSPECTED"], INSPECTED: [] };
    if (!transitions[task.status]?.includes(status)) throw Object.assign(new Error("Invalid task transition."), { status: 400 });
    if (status === "INSPECTED") assertCan(actor, group === "maintenance" ? "maintenance.approve" : "housekeeping.inspect", resource);
    if (status === "DONE" && !String(resolution).trim()) throw Object.assign(new Error("Record the checklist and completion notes before completing this task."), { status: 400 });
    if (task.room_id) {
      const room = await queryOne("SELECT * FROM rooms WHERE id = ? FOR UPDATE", [task.room_id], conn);
      if (room.status === "OCCUPIED") throw Object.assign(new Error("Room is occupied. Coordinate with reception first."), { status: 409 });
      let roomStatus = task.kind === "MAINTENANCE" ? "MAINTENANCE" : status === "DONE" ? "INSPECTION" : "CLEANING";
      if (status === "INSPECTED") {
        const remaining = await queryOne("SELECT id FROM tasks WHERE room_id = ? AND id <> ? AND kind IN ('HOUSEKEEPING', 'MAINTENANCE') AND status <> 'INSPECTED' LIMIT 1", [task.room_id, task.id], conn);
        roomStatus = remaining ? room.status : "AVAILABLE";
      }
      await query("UPDATE rooms SET status = ? WHERE id = ?", [roomStatus, room.id], conn);
    }
    await query("UPDATE tasks SET status = ?, assigned_to_id = ? WHERE id = ?", [status, task.assigned_to_id || actor.id, task.id], conn);
    await query("INSERT IGNORE INTO task_details (task_id, checklist, resolution) VALUES (?, ?, '')", [task.id, "Bathroom sanitized; linen changed; surfaces cleaned; supplies replenished; safety check"], conn);
    const previousDetails = await queryOne('SELECT resolution FROM task_details WHERE task_id = ?', [task.id], conn);
    const completionNotes = String(resolution).trim() ? String(resolution).slice(0,2000) : previousDetails?.resolution || '';
    await query("UPDATE task_details SET resolution = ?, inspected_by = ?, inspected_at = ? WHERE task_id = ?", [completionNotes, status === "INSPECTED" ? actor.id : null, status === "INSPECTED" ? new Date() : null, task.id], conn);
    await query("INSERT INTO activity_logs (user_id, action) VALUES (?, ?)", [actor.id, `Task ${task.id}: ${task.status} → ${status}`], conn);
  });
}

async function assignTask(taskId, employeeId, actor) {
  return withTransaction(async (conn) => {
    const task = await queryOne("SELECT * FROM tasks WHERE id = ? FOR UPDATE", [taskId], conn);
    if (!task) throw Object.assign(new Error("Task not found."), { status: 404 });
    const group = task.kind === "MAINTENANCE" ? "maintenance" : "housekeeping";
    assertCan(actor, `${group}.assign`, { ...task, department: task.kind });
    const employee = await queryOne("SELECT s.user_id FROM staff s JOIN users u ON s.user_id = u.id WHERE s.user_id = ? AND s.department = ? AND u.is_active = 1", [employeeId, task.kind], conn);
    if (!employee) throw Object.assign(new Error("Choose an active employee in the task's department."), { status: 400 });
    await query("UPDATE tasks SET assigned_to_id = ? WHERE id = ?", [employeeId, task.id], conn);
    await query('INSERT INTO activity_logs (user_id, action) VALUES (?, ?)', [actor.id, `Task ${task.id}: assigned employee ${employeeId} (previous ${task.assigned_to_id || 'unassigned'})`], conn);
    await notify(employeeId, `Assigned: ${task.title}`, conn);
  });
}
module.exports = { updateTask, assignTask };
