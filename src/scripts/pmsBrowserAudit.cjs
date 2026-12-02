const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const base=process.env.PMS_PREVIEW_URL||'http://localhost:8011';
const output=path.resolve('docs/screenshots');
const modules=[['dashboard','/panel/'],['reservations','/staff/bookings/'],['front-desk','/staff/front-desk/'],['rooms','/staff/rooms/'],['guests','/panel/customers/'],['housekeeping-maintenance','/staff/tasks/?scope=management'],['my-tasks','/staff/tasks/?scope=mine'],['restaurant','/operations/restaurant/'],['events','/operations/banquet/'],['service-requests','/staff/services/'],['complaints','/staff/complaints/'],['billing','/panel/payments/'],['employees','/panel/staff/'],['shifts','/operations/workforce/'],['reports','/panel/reports/'],['settings','/panel/settings/']];
(async()=>{
fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.101'},viewport:{width:1440,height:1000},deviceScaleFactor:1});
const errors=[];page.on('pageerror',e=>errors.push({url:page.url(),message:e.message}));
await page.goto(base+'/login/');await page.locator('[name=email]').fill('admin@thetaj.example');await page.locator('[name=password]').fill('Taj@Demo2026');await Promise.all([page.waitForURL('**/panel/'),page.getByRole('button',{name:'Sign in',exact:true}).click()]);
const results=[];
for(const [name,url] of modules){
try{ const response=await page.goto(base+url);await page.waitForLoadState('networkidle');
const record={name,url,status:response.status(),title:await page.locator('h1').first().textContent().catch(()=>''),overflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),active:await page.locator('[data-pms-nav][aria-current=page]').count(),screenshots:[]};
await page.screenshot({path:path.join(output,name+'-list.png'),fullPage:true});record.screenshots.push(name+'-list.png');
record.tabs=[];const tabs=page.locator('[data-tab-target]:visible');const tabCount=await tabs.count();
for(let index=0;index<tabCount;index++){const tab=tabs.nth(index),target=await tab.getAttribute('data-tab-target');await tab.click();record.tabs.push({target,visible:await page.locator('#'+target).isVisible()});}
if(tabCount)await tabs.first().click();
let view=page.getByRole('button',{name:/^View(?: |$)/}).filter({visible:true}).first();
if(!await view.count())view=page.locator('[data-pms-drawer-url],[data-pms-drawer-open],[data-drawer-open],[data-open-room]').filter({visible:true}).first();
if(await view.count()){await view.click();await page.waitForTimeout(350);const dialog=page.locator('dialog[open],.rms-drawer.is-open').first();if(await dialog.count()){await page.screenshot({path:path.join(output,name+'-drawer.png'),fullPage:true});record.screenshots.push(name+'-drawer.png');await page.keyboard.press('Escape');}}
results.push(record);console.log(JSON.stringify(record));
}catch(e){results.push({name,url,error:e.message});console.log(name,e.message);}}
for(const width of [320,360,375,390,430,768,1024,1280,1366,1440,1920,2560]){
await page.setViewportSize({width,height:900});for(const [name,url] of modules){try{const response=await page.goto(base+url);const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);results.push({responsive:true,width,name,status:response.status(),overflow});}catch(e){results.push({responsive:true,width,name,error:e.message});}}
await page.goto(base+'/panel/');await page.screenshot({path:path.join(output,'dashboard-'+width+'.png'),fullPage:true});}
await page.setViewportSize({width:390,height:844});await page.goto(base+'/panel/');
const menu=page.locator('#pms-sidebar-toggle');if(await menu.count()){await menu.click();const opened=await menu.getAttribute('aria-expanded');await page.keyboard.press('Escape');results.push({interaction:'mobile sidebar Escape',opened,closed:await menu.getAttribute('aria-expanded')});}
await page.setViewportSize({width:1440,height:1000});
for(const kind of ['cash','restaurant','events','housekeeping','maintenance','attendance','services','complaints']){const response=await page.request.get(base+'/panel/reports/?kind='+kind+'&start=2026-01-01&end=2026-12-31');results.push({report:kind,status:response.status()});}
for(const format of ['csv','pdf','xlsx']){const response=await page.request.get(base+'/panel/reports/?kind=cash&start=2026-01-01&end=2026-12-31&format='+format);results.push({export:format,status:response.status(),contentType:response.headers()['content-type'],bytes:(await response.body()).length});}
// Public, authentication and guest workspaces use separate browser sessions.
const publicPage=await browser.newPage({extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.102'},viewport:{width:1440,height:1000}});publicPage.on('pageerror',e=>errors.push({url:publicPage.url(),message:e.message}));
const publicPaths=['/','/rooms/','/rooms/1/','/search/','/dining/','/banquets/','/facilities/','/gallery/','/about/','/contact/','/reviews/','/faq/','/policies/privacy/','/policies/terms/','/policies/cancellation/','/login/','/register/','/password-reset/','/missing-page-audit/'];
for(const url of publicPaths){const response=await publicPage.goto(base+url);const name='public-'+(url==='/'?'home':url.replaceAll('/','-').replace(/^-|-$/g,''));await publicPage.screenshot({path:path.join(output,name+'.png'),fullPage:true});results.push({public:true,url,status:response.status(),overflow:await publicPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),screenshot:name+'.png'});}
await publicPage.goto(base+'/login/');await publicPage.locator('[name=email]').fill('guest@thetaj.example');await publicPage.locator('[name=password]').fill('Taj@Demo2026');await Promise.all([publicPage.waitForURL('**/account/'),publicPage.getByRole('button',{name:'Sign in',exact:true}).click()]);
const guestPaths=['/account/','/account/bookings/','/account/profile/','/account/reviews/','/account/housekeeping/','/account/bills/','/account/support/','/operations/restaurant/','/operations/banquet/','/notifications/','/password/','/panel/'];
for(const url of guestPaths){const response=await publicPage.goto(base+url);const name='guest-'+url.replaceAll('/','-').replace(/^-|-$/g,'');await publicPage.screenshot({path:path.join(output,name+'.png'),fullPage:true});results.push({guest:true,url,status:response.status(),overflow:await publicPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),screenshot:name+'.png'});}
for(const width of [320,360,375,390,430,768,1024,1280,1366,1440,1920,2560]){await publicPage.setViewportSize({width,height:900});for(const url of ['/','/rooms/','/account/','/account/bookings/','/account/support/']){const response=await publicPage.goto(base+url);results.push({publicOrGuestResponsive:true,width,url,status:response.status(),overflow:await publicPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth)});}}
await publicPage.close();
const credentialFile=path.resolve('.data/pms-preview-credentials.json');
const roleAccounts=fs.existsSync(credentialFile)?JSON.parse(fs.readFileSync(credentialFile,'utf8')):[];
let roleClient=110;
for(const account of [...['reception','housekeeping','maintenance','accounts'].map(department=>({role:department,email:department+'@thetaj.example',password:'Taj@Demo2026'})),...roleAccounts]){
const department=account.role;
const staffPage=await browser.newPage({extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.'+(roleClient++)},viewport:{width:1440,height:1000}});await staffPage.goto(base+'/login/');await staffPage.locator('[name=email]').fill(account.email);await staffPage.locator('[name=password]').fill(account.password);await Promise.all([staffPage.waitForURL('**/staff/'),staffPage.getByRole('button',{name:'Sign in',exact:true}).click()]);
await staffPage.screenshot({path:path.join(output,'role-'+department+'.png'),fullPage:true});
const links=await staffPage.locator('[data-pms-nav]').evaluateAll(nodes=>nodes.map(n=>({url:n.getAttribute('href'),label:n.textContent.trim()})));
for(const link of links){const response=await staffPage.goto(base+link.url);results.push({role:department,url:link.url,label:link.label,status:response.status(),active:await staffPage.locator('[data-pms-nav][aria-current=page]').count()});}
const logoutToken=await staffPage.locator('form[action="/logout/"] input[name="_csrf"]').first().inputValue();
await staffPage.request.post(base+'/logout/',{form:{_csrf:logoutToken}});await staffPage.goto(base+'/staff/');results.push({role:department,logout:true,redirectedToLogin:staffPage.url().includes('/login/')});
await staffPage.close();}

fs.writeFileSync(path.join(output,'browser-results.json'),JSON.stringify({base,isolatedSampleData:true,results,errors},null,2));console.log('PAGE_ERRORS',JSON.stringify(errors));
const screenshots=fs.readdirSync(output).filter(name=>name.endsWith('.png')).sort();
fs.writeFileSync(path.join(output,'README.md'),'# Browser screenshots\n\nCaptured from an explicitly isolated local preview database containing labeled sample records. These are actual Chromium screenshots, not production hotel data.\n\nSee [browser-results.json](browser-results.json) for HTTP responses, tested widths, role navigation, tabs, exports and JavaScript errors.\n\n'+screenshots.map(name=>'['+name+']('+name+')').join('\n\n')+'\n');
await browser.close();
})().catch(e=>{console.error(e);process.exitCode=1});
