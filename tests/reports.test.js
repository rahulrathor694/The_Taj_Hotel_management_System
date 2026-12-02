// Isolated report regression database; never uses configured hotel credentials.
process.env.NODE_ENV='test';process.env.LOCAL_DATABASE_PATH=':memory:';process.env.DB_ENGINE='postgres';process.env.DATABASE_URL='';process.env.POSTGRES_URL='';process.env.DEMO_MODE='false';process.env.DEBUG='true';process.env.SECRET_KEY='isolated-report-test-not-a-production-secret';
const {before,after,it}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const db=require('../src/config/database');const {upgradeDatabase}=require('../src/scripts/upgradeDb');const report=require('../src/services/reportService');
before(async()=>{await db.pool.embedded.exec(fs.readFileSync(path.resolve('database/schema_postgres.sql'),'utf8'));await upgradeDatabase();});
after(async()=>db.pool.end());
it('operational reports return their own columns rather than falling through financial profit',async()=>{
 const expected={cash:'Collection ID',restaurant:'Order ID',events:'Event ID',housekeeping:'Task ID',maintenance:'Task ID',attendance:'Employee',services:'Request ID',complaints:'Complaint ID'};
 for(const [kind,column] of Object.entries(expected)){const result=await report.build(kind,'2026-01-01','2026-12-31');assert.equal(result.columns[0],column,kind);assert.deepEqual(result.rows,[],kind);}
});
it('restaurant report excludes cancelled order value and honors requested date range',async()=>{
 const user=await db.query("INSERT INTO users (email,password,full_name,mobile,role) VALUES (?,?,?,?,?)",['report@example.test','unused','Report Guest','9876543210','CUSTOMER']);
 await db.query("INSERT INTO restaurant_orders(customer_id,status,total,created_at) VALUES(?,?,?,?)",[user.insertId,'DELIVERED',225,'2026-05-03T12:00:00+05:30']);
 await db.query("INSERT INTO restaurant_orders(customer_id,status,total,created_at) VALUES(?,?,?,?)",[user.insertId,'CANCELLED',150,'2026-05-03T14:00:00+05:30']);
 const rows=(await report.build('restaurant','2026-05-03','2026-05-03')).rows;assert.equal(rows.length,2);assert.equal(rows.reduce((s,r)=>s+Number(r[5]),0),225);assert.deepEqual((await report.build('restaurant','2026-05-04','2026-05-04')).rows,[]);
 const xlsx=await report.toExcel('Restaurant', ['Guest','Amount'], [['=cmd',225]]);assert.ok(xlsx.length>1000);
});
it('daily revenue and cash exports include standalone restaurant collections and refunds once',async()=>{
 const user=await db.query("INSERT INTO users (email,password,full_name,mobile,role) VALUES (?,?,?,?,?)",['cash-report@example.test','unused','Cash Report Guest','9876543210','CUSTOMER']);
 const order=await db.query("INSERT INTO restaurant_orders(customer_id,status,total,created_at) VALUES(?,?,?,?)",[user.insertId,'DELIVERED',100,'2026-07-03T12:00:00+05:30']);
 await db.query("INSERT INTO restaurant_bills(order_id,subtotal,tax_rate,tax,total,invoice_data) VALUES(?,?,?,?,?,?)",[order.insertId,100,0,0,100,'']);
 await db.query("INSERT INTO restaurant_cash_entries(order_id,kind,amount,entry_key,note,actor_id,created_at) VALUES(?,?,?,?,?,?,?)",[order.insertId,'COLLECT',100,'test-cash-collect-2026','Test collection',user.insertId,'2026-07-03T12:00:00+05:30']);
 await db.query("INSERT INTO restaurant_cash_entries(order_id,kind,amount,entry_key,note,actor_id,created_at) VALUES(?,?,?,?,?,?,?)",[order.insertId,'REFUND',15,'test-cash-refund-2026','Test refund',user.insertId,'2026-07-03T13:00:00+05:30']);
 const daily=await report.build('daily','2026-07-03','2026-07-03');assert.deepEqual(daily.rows,[['2026-07-03','100.00','15.00','85.00']]);
 const cash=await report.build('cash','2026-07-03','2026-07-03');assert.equal(cash.rows.length,2);assert.equal(cash.rows.reduce((sum,row)=>sum+Number(row[5]),0),85);
 assert.equal(await report.revenueBetween('2026-07-03','2026-07-03'),85);
});
