const { query, queryOne, withTransaction } = require('../config/database');
const { can } = require('./authorizationService');
const { notify } = require('./auditService');
const { getSiteSettings } = require('./siteService');
const rules = require('./rulesService');
const crypto = require('crypto');

const CONFIG = {
  SERVICE: { parent:'service_orders', prefix:'service_request', key:'service_order_id', permission:'services.view', department:'HOUSEKEEPING', initial:'REQUESTED', finished:['DELIVERED','CANCELLED'], states:['REQUESTED','IN_PROGRESS','DELIVERED','CANCELLED'] },
  COMPLAINT: { parent:'complaints', prefix:'complaint', key:'complaint_id', permission:'support.manage', department:'RECEPTION', initial:'OPEN', finished:['RESOLVED'], states:['OPEN','IN_PROGRESS','RESOLVED'] },
  TICKET: { parent:'support_tickets', prefix:'support_ticket', key:'ticket_id', permission:'support.manage', department:'RECEPTION', initial:'OPEN', finished:['CLOSED'], states:['OPEN','ANSWERED','CLOSED'] },
};
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function config(kind){ if(!CONFIG[kind])throw fail('Unknown case type.');return CONFIG[kind]; }
function positive(value,label){ const n=Number(value);if(!Number.isSafeInteger(n)||n<1)throw fail(`Choose a valid ${label}.`);return n; }
function clean(value,max,label,required=false){const s=String(value||'').trim();if((required&&!s)||s.length>max)throw fail(`${label} must ${required?'be provided and ':''}contain at most ${max} characters.`);return s;}
function hasAccess(actor,kind,resource=null){
  const c=config(kind);
  return can(actor,c.permission,resource)||(kind==='SERVICE'&&(can(actor,'services.update',resource)||can(actor,'services.manage',resource)||can(actor,'restaurant.manage',resource)));
}
function canManage(actor,kind,resource=null){
  if(actor?.role==='ADMIN')return true;
  const codes=kind==='SERVICE'?['services.manage','restaurant.manage']:['support.manage'];
  return (actor.grants||[]).some(g=>codes.includes(g.code)&&g.scope!=='assigned')&&codes.some(code=>can(actor,code,resource));
}
function scope(actor,kind,alias='d'){
  const c=config(kind), codes=kind==='SERVICE'?['services.view','services.update','services.manage','restaurant.manage']:[c.permission];
  if(actor?.role==='ADMIN'||(actor.grants||[]).some(g=>codes.includes(g.code)&&g.scope==='hotel'))return{sql:'1=1',params:[]};
  const parts=[`${alias}.assigned_to_id = ?`],params=[actor.id];
  if((actor.grants||[]).some(g=>codes.includes(g.code)&&g.scope==='department')){parts.push(`COALESCE(${alias}.department,?) = ?`);params.push(c.department,actor.staffProfile?.department||'');}
  if(!hasAccess(actor,kind))return{sql:'1=0',params:[]};
  return{sql:`(${parts.join(' OR ')})`,params};
}
async function metadata(kind,id,conn){
  const c=config(kind);
  await query(`INSERT IGNORE INTO ${c.prefix}_details (${c.key},internal_notes) VALUES (?,'')`,[id],conn);
  return queryOne(`SELECT * FROM ${c.prefix}_details WHERE ${c.key}=?`,[id],conn);
}
async function history(kind,id,actor,action,from,to,note,conn){
  const c=config(kind);
  await query(`INSERT INTO ${c.prefix}_history (${c.key},actor_id,action,from_status,to_status,note) VALUES (?,?,?,?,?,?)`,[id,actor.id,action,from,to,note],conn);
  await query('INSERT INTO activity_logs(user_id,action) VALUES (?,?)',[actor.id,`${kind} #${id}: ${action} ${from} → ${to}`.slice(0,250)],conn);
}
async function list(actor,kind,filters={}){
  const c=config(kind), access=scope(actor,kind);
  if(!hasAccess(actor,kind))throw fail('This workspace is not permitted.',403);
  const common=`COALESCE(d.department,'${c.department}') AS department, COALESCE(d.priority,'NORMAL') AS priority,
    d.assigned_to_id, d.due_at, d.escalated_at, d.resolved_at, d.internal_notes, staff.full_name AS assigned_name`;
  const join=kind==='SERVICE'?`SELECT p.*, ${common}, b.reference AS booking_reference, b.customer_id, r.number AS room_number,
    u.full_name AS customer_name, sv.name AS subject, sv.name AS service_name, p.note AS details
    FROM service_orders p JOIN bookings b ON b.id=p.booking_id JOIN users u ON u.id=b.customer_id
    JOIN rooms r ON r.id=b.room_id JOIN services sv ON sv.id=p.service_id`:
    kind==='COMPLAINT'?`SELECT p.*, ${common}, b.reference AS booking_reference, r.number AS room_number, u.full_name AS customer_name
    FROM complaints p JOIN users u ON u.id=p.customer_id LEFT JOIN bookings b ON b.id=p.booking_id LEFT JOIN rooms r ON r.id=b.room_id`:
    `SELECT p.*, ${common}, u.full_name AS customer_name, '' AS room_number, '' AS booking_reference, '' AS details
    FROM support_tickets p JOIN users u ON u.id=p.customer_id`;
  const source=`${join} LEFT JOIN ${c.prefix}_details d ON d.${c.key}=p.id LEFT JOIN users staff ON staff.id=d.assigned_to_id WHERE ${access.sql}`;
  const all=await query(source+' ORDER BY p.created_at DESC,p.id DESC',access.params);
  const q=String(filters.q||'').trim().toLowerCase();
  const records=all.filter(r=>(!q||[r.id,r.subject,r.customer_name,r.room_number,r.assigned_name].join(' ').toLowerCase().includes(q))&&(!filters.status||r.status===filters.status)&&(!filters.department||r.department===filters.department)&&(!filters.priority||r.priority===filters.priority));
  const ids=records.slice(0,250).map(r=>r.id), events=ids.length?await query(`SELECT h.*,u.full_name AS actor_name FROM ${c.prefix}_history h JOIN users u ON u.id=h.actor_id WHERE h.${c.key} IN (${ids.map(()=>'?').join(',')}) ORDER BY h.created_at,h.id`,ids):[];
  for(const r of records.slice(0,250)){r.history=events.filter(e=>String(e[c.key])===String(r.id));r.canManage=canManage(actor,kind,r);r.canUpdate=kind!=='SERVICE'||r.canManage||can(actor,'services.update',r);}
  const now=Date.now(),isDone=r=>c.finished.includes(r.status);
  const metrics={total:all.length,pending:all.filter(r=>r.status===c.initial).length,assigned:all.filter(r=>r.assigned_to_id&&!isDone(r)).length,inProgress:all.filter(r=>r.status==='IN_PROGRESS'||r.status==='ANSWERED').length,completed:all.filter(r=>isDone(r)&&r.status!=='CANCELLED').length,high:all.filter(r=>['HIGH','CRITICAL'].includes(r.priority)&&!isDone(r)).length,escalated:all.filter(r=>r.escalated_at&&!isDone(r)).length,overdue:all.filter(r=>r.due_at&&new Date(r.due_at).getTime()<now&&!isDone(r)).length};
  return{records:records.slice(0,250),metrics,total:records.length};
}
async function options(actor,kind){
  const broad=canManage(actor,kind);
  const departments=await query('SELECT name FROM departments ORDER BY name');
  const employees=await query(`SELECT u.id,u.full_name,s.department FROM users u JOIN staff s ON s.user_id=u.id WHERE u.is_active=1 ORDER BY u.full_name`);
  return {departments:departments.map(d=>d.name).filter(d=>broad&&(actor.role==='ADMIN'||canManage(actor,kind,{department:d}))),employees:employees.filter(e=>broad&&canManage(actor,kind,{department:e.department}))};
}
async function ensureAssignment(actor,kind,body,existing,conn){
  const department=clean(body.department||existing.department,20,'Department',true);
  if(!await queryOne('SELECT name FROM departments WHERE name=?',[department],conn))throw fail('Choose a configured department.');
  const assigned=body.employee===''||body.employee===undefined?null:positive(body.employee,'employee');
  if(!canManage(actor,kind,{department,assigned_to_id:assigned}))throw fail('Assignment is outside your authorized scope.',403);
  if(assigned&&!await queryOne('SELECT s.user_id FROM staff s JOIN users u ON u.id=s.user_id WHERE s.user_id=? AND s.department=? AND u.is_active=1',[assigned,department],conn))throw fail('Choose an active employee in the selected department.');
  const priority=String(body.priority||existing.priority||'NORMAL');
  if(!['LOW','NORMAL','HIGH','CRITICAL'].includes(priority))throw fail('Choose a valid priority.');
  let due=null;
  if(body.due_at){due=require('./operationsService').instant(body.due_at);}
  return{department,assigned,priority,due};
}
async function createService(actor,body){
  if(!canManage(actor,'SERVICE'))throw fail('Service management permission required.',403);
  const bookingId=positive(body.booking,'booking'),serviceId=positive(body.service,'service');
  const quantity=positive(body.quantity,'quantity');if(quantity>50)throw fail('Quantity must be between 1 and 50.');
  const key=clean(body.request_key,80,'Request key',true);if(!/^[a-zA-Z0-9_-]{16,80}$/.test(key))throw fail('Reload the request form and try again.');
  return withTransaction(async conn=>{
    const booking=await queryOne('SELECT * FROM bookings WHERE id=? FOR UPDATE',[bookingId],conn);
    if(!booking||booking.status!=='CHECKED_IN')throw fail('Select a currently checked-in booking.',409);
    const previous=await queryOne('SELECT p.* FROM service_orders p JOIN service_request_details d ON d.service_order_id=p.id WHERE d.request_key=?',[key],conn);
    if(previous){if(Number(previous.booking_id)!==bookingId||Number(previous.service_id)!==serviceId||Number(previous.quantity)!==quantity)throw fail('This request key was already used for another request.',409);return previous.id;}
    const service=await queryOne('SELECT * FROM services WHERE id=? AND is_active=1',[serviceId],conn);if(!service)throw fail('Choose an available configured service.');
    const assignment=await ensureAssignment(actor,'SERVICE',body,{department:'HOUSEKEEPING',priority:'NORMAL'},conn);
    const settings=await getSiteSettings(conn);
    const created=await query("INSERT INTO service_orders(booking_id,service_id,quantity,unit_price,tax_rate,status,note) VALUES (?,?,?,?,?,'REQUESTED',?)",[bookingId,serviceId,quantity,service.price,settings.service_gst,clean(body.note,200,'Request notes')],conn);
    await query('INSERT INTO service_request_details(service_order_id,department,priority,assigned_to_id,due_at,internal_notes,request_key) VALUES (?,?,?,?,?,?,?)',[created.insertId,assignment.department,assignment.priority,assignment.assigned,assignment.due,'',key],conn);
    await history('SERVICE',created.insertId,actor,'CREATED','','REQUESTED','Request created and linked to booking '+booking.reference,conn);
    if(assignment.assigned)await notify(assignment.assigned,`New service request #${created.insertId}: ${service.name}`,conn);
    return created.insertId;
  });
}
async function updateCase(actor,kind,idValue,body){
  const c=config(kind),id=positive(idValue,'record');
  return withTransaction(async conn=>{
    // Checkout and billing lock the booking first; follow the same lock order.
    let booking;
    if(kind==='SERVICE'){
      const ref=await queryOne('SELECT booking_id FROM service_orders WHERE id=?',[id],conn);
      if(!ref)throw fail('Request not found.',404);
      booking=await queryOne('SELECT * FROM bookings WHERE id=? FOR UPDATE',[ref.booking_id],conn);
    }
    const record=await queryOne(`SELECT * FROM ${c.parent} WHERE id=? FOR UPDATE`,[id],conn);
    if(!record)throw fail('Record not found.',404);
    const details=await metadata(kind,id,conn),resource={...record,...details};
    if(!hasAccess(actor,kind,resource))throw fail('This record is outside your authorized scope.',403);
    const action=String(body.case_action||'update');
    if(!['update','assign','escalate','reopen'].includes(action))throw fail('Choose a valid support action.');
    const manage=canManage(actor,kind,resource);
    if(kind==='SERVICE'&&!manage&&!can(actor,'services.update',resource))throw fail('Service update permission is required.',403);
    if(['escalate','reopen','assign'].includes(action)&&!manage)throw fail('Management permission is required.',403);
    let status=String(body.status||record.status);
    if(!c.states.includes(status))throw fail('Choose a valid status.');
    if(action==='reopen'){
      if(!c.finished.includes(record.status))throw fail('Only resolved or closed records may be reopened.',409);
      status=c.initial;
    }else if(c.finished.includes(record.status)&&status!==record.status)throw fail('Use the authorized Reopen action.',409);
    if(kind==='SERVICE'){
      if(action==='reopen')throw fail('Delivered services cannot be reopened. Create a new request to preserve billing history.',409);
      const transitions={REQUESTED:['REQUESTED','IN_PROGRESS','CANCELLED'],IN_PROGRESS:['IN_PROGRESS','DELIVERED','CANCELLED'],DELIVERED:['DELIVERED'],CANCELLED:['CANCELLED']};
      if(!transitions[record.status]?.includes(status))throw fail('Start the request before completing it.',409);
      if(status!==record.status&&booking?.status!=='CHECKED_IN')throw fail('This guest folio is closed. Contact reception.',409);
    }
    const note=clean(body.internal_notes,2000,'Internal notes');
    const response=clean(body.response,2000,'Guest response');
    if(kind==='COMPLAINT'&&status==='RESOLVED'&&record.status!=='RESOLVED'&&!response)throw fail('Provide resolution details before resolving the complaint.');
    if(action==='escalate'&&!note)throw fail('Record a reason for escalation.');
    if(status==='CANCELLED'&&record.status!=='CANCELLED'&&!note)throw fail('Record a cancellation reason.');
    let assignment={department:details.department,assigned:details.assigned_to_id,priority:details.priority,due:details.due_at};
    if(manage&&Object.prototype.hasOwnProperty.call(body,'department'))assignment=await ensureAssignment(actor,kind,body,details,conn);
    await query(`UPDATE ${c.parent} SET status=?${kind==='COMPLAINT'?', response=?':''} WHERE id=?`,kind==='COMPLAINT'?[status,response||record.response,id]:[status,id],conn);
    await query(`UPDATE ${c.prefix}_details SET department=?, assigned_to_id=?, priority=?, due_at=?, internal_notes=?,
      escalated_at=?, resolved_at=?,updated_at=? WHERE ${c.key}=?`,[assignment.department,assignment.assigned,assignment.priority,assignment.due,note||details.internal_notes||'',action==='escalate'?new Date():action==='reopen'?null:details.escalated_at,c.finished.includes(status)?details.resolved_at||new Date():null,new Date(),id],conn);
    await history(kind,id,actor,action.toUpperCase(),record.status,status,note||response||'Operational details updated',conn);
    if(assignment.assigned&&String(assignment.assigned)!==String(details.assigned_to_id))await notify(assignment.assigned,`${kind.toLowerCase()} #${id} assigned to you.`,conn);
    const customerId=kind==='SERVICE'?booking.customer_id:record.customer_id;
    if(status!==record.status||response)await notify(customerId,`${kind==='SERVICE'?'Service request':kind==='COMPLAINT'?'Complaint':'Support ticket'} #${id}: ${status.toLowerCase().replace(/_/g,' ')}.`,conn);
  });
}
async function replyTicket(actor,ticketId,body){
  const id=positive(ticketId,'ticket'),message=clean(body.message,2000,'Message',true);
  return withTransaction(async conn=>{
    const ticket=await queryOne('SELECT * FROM support_tickets WHERE id=? FOR UPDATE',[id],conn);if(!ticket)throw fail('Ticket not found.',404);
    const details=await metadata('TICKET',id,conn);if(!hasAccess(actor,'TICKET',{...ticket,...details}))throw fail('Ticket access denied.',403);
    if(ticket.status==='CLOSED')throw fail('Reopen this ticket before sending another reply.',409);
    const status=body.close?'CLOSED':'ANSWERED';
    await query('INSERT INTO support_messages(ticket_id,sender_id,body) VALUES (?,?,?)',[id,actor.id,message],conn);
    await query('UPDATE support_tickets SET status=? WHERE id=?',[status,id],conn);
    await query('UPDATE support_ticket_details SET resolved_at=?,updated_at=? WHERE ticket_id=?',[status==='CLOSED'?new Date():null,new Date(),id],conn);
    await history('TICKET',id,actor,'REPLY',ticket.status,status,'Guest reply sent',conn);
    await notify(ticket.customer_id,`New reply on ticket '${ticket.subject}'.`,conn);
  });
}
module.exports={CONFIG,hasAccess,canManage,scope,list,options,createService,updateCase,replyTicket,newKey:()=>crypto.randomUUID(),fail};
