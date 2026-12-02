// Explicit isolated-preview accounts; never called by the production server or database seed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { query, queryOne, withTransaction } = require('../config/database');
const { hashPassword } = require('../utils/password');

async function seedPreviewRoles() {
  if (process.env.PREVIEW_MODE !== 'true' || !process.env.LOCAL_DATABASE_PATH || process.env.DATABASE_URL) throw new Error('Preview role provisioning requires an isolated local database.');
  const file = path.resolve(__dirname, '../../.data/pms-preview-credentials.json');
  let credentials = [];
  if (fs.existsSync(file)) credentials = JSON.parse(fs.readFileSync(file, 'utf8'));
  const accounts = [['HOTEL_MANAGER','MANAGEMENT'],['DEPARTMENT_MANAGER','HOUSEKEEPING'],['RECEPTIONIST','RECEPTION'],['HOUSEKEEPING_STAFF','HOUSEKEEPING'],['MAINTENANCE_STAFF','MAINTENANCE'],['RESTAURANT_STAFF','RESTAURANT'],['KITCHEN_STAFF','RESTAURANT'],['ACCOUNTS_STAFF','ACCOUNTS'],['HR_MANAGER','MANAGEMENT'],['EVENT_MANAGER','MANAGEMENT']];
  for (const [roleName, department] of accounts) {
    const email = `${roleName.toLowerCase()}@pms-preview.invalid`;
    const role = await queryOne('SELECT id FROM roles WHERE name = ?', [roleName]);
    if (!role) continue;
    const existing = await queryOne('SELECT id FROM users WHERE email = ?', [email]);
    if (existing) continue;
    const password = crypto.randomBytes(24).toString('base64url') + '!Aa1';
    const hash = await hashPassword(password);
    await withTransaction(async conn => {
      const result = await query('INSERT INTO users (email,password,full_name,role,is_active) VALUES (?,?,?,\'STAFF\',1)', [email,hash,`Preview ${roleName.replaceAll('_',' ')}`],conn);
      await query('INSERT INTO staff (user_id,department,designation) VALUES (?,?,?)',[result.insertId,department,roleName.replaceAll('_',' ')],conn);
      await query('INSERT INTO user_roles (user_id,role_id) VALUES (?,?)',[result.insertId,role.id],conn);
      await query("INSERT INTO employee_details (user_id,employee_code,employment_status) VALUES (?,?,'ACTIVE')",[result.insertId,`PREVIEW-${roleName}`],conn);
    });
    credentials.push({ role:roleName, email, password, department });
  }
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(credentials,null,2),{mode:0o600});
}
module.exports = { seedPreviewRoles };
