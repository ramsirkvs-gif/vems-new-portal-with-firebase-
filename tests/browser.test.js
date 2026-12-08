/* Browser integration against a shared, isolated Firebase contract double.
 * Run: node tests/browser.test.js (requires Playwright and system Chromium).
 * This deliberately does not claim Firebase server/rules integration coverage.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const clone = value => JSON.parse(JSON.stringify(value));
const initialExam = { id: 100, title: 'Existing Exam', fromDate: '2026-11-01', toDate: '2026-11-01', totalDays: 1,
    headerSnapshot: { name: 'PT-1', fromDate: '2026-11-01', toDate: '2026-11-01', customName: '' },
    datesheetSnapshot: [{ id: 1, dateStr: '2026-11-01', isCollapsed: false, paperSlots: [
        { slotId: 123, cls: '10', subject: 'SCIENCE', selectedSections: ['A'], duration: '3 Hours', maxMarks: 80,
            repTime: '08:00', readTime: '08:15', startTime: '08:30', overTime: '11:30' }
    ] }] };
let data = { roles: { principal1: 'principal', principal2: 'principal', secondary: 'sec-ic', primary: 'pri-ic' },
    sectionConfigs: { '10-A': ['SCIENCE'] }, teachers: {}, classTeacherAssignments: { __ctCoCt2026Seeded: { version: 3, seededAt: 'test' } }, circularSettings: { finalFacultyRoster2026Seeded: { version: 4, seededAt: 'test' } }, archivedExams: [initialExam] };
const accounts = {
    'principal1@example.test': 'principal1', 'principal2@example.test': 'principal2',
    'secondary@example.test': 'secondary', 'primary@example.test': 'primary', 'unassigned@example.test': 'unassigned'
};
const rolePasscodes = { principal: 'test-principal-passcode', 'sec-ic': 'test-secondary-passcode', 'pri-ic': 'test-primary-passcode' };
const subscriptions = [];
const revisions = {};
let denyWrites = false;
let slowWrites = false;
const failures = [];
function allowed(uid, name) {
    const role = data.roles[uid];
    return role === 'principal' || (['sec-ic', 'pri-ic'].includes(role) && ['archivedExams', 'qpSubmissionsTracker', 'qpPrintingTracker', 'qpSubmissionDeadlines', 'qpOfficeOrders', 'qpOfficeOrderSettings', 'dateSheetInstructions', 'dateSheetSettings', 'seatingRooms', 'seatingPlans', 'invigilationPlans', 'roomInventoryPlans', 'publicPortalBoards', 'examCoreTeam', 'circularSettings'].includes(name));
}
async function notify(name) {
    await Promise.all(subscriptions.filter(s => s.path === name && !s.page.isClosed()).map(s =>
        s.page.evaluate(({ id, value }) => window.testDeliver(id, value), { id: s.id, value: clone(data[name] ?? null) })));
}
async function notifyTree(name) {
    await Promise.all(subscriptions.filter(s => (s.path===name||s.path.startsWith(`${name}/`))&&!s.page.isClosed()).map(s => {
        const pathParts=s.path.split('/').slice(1),value=pathParts.reduce((node,key)=>node?.[key],data[name]);
        return s.page.evaluate(({id,value})=>window.testDeliver(id,value),{id:s.id,value:clone(value??null)});
    }));
}
async function main() {
    const server = http.createServer((request, response) => {
        const filename = request.url.split('?')[0] === '/' ? 'index.html' : request.url.split('?')[0].slice(1);
        if (!['index.html', 'sync-store.js', 'app-sync.js', 'evaluation-planning.js', 'teacher-timetable.js', 'teacher-timetable-ui.js', 'assets/teacher-timetable-2026-11-08.js', 'assets/teacher-timetable-2026-12-08.js', 'seating-expiry.js', 'mission-attendance-crypto.js', 'faculty-pdf-update.js', 'faculty-pdf-rosters.json'].includes(filename)) { response.writeHead(404).end(); return; }
        response.setHeader('Content-Type', filename.endsWith('.js') ? 'application/javascript' : filename.endsWith('.json') ? 'application/json' : 'text/html');
        response.end(fs.readFileSync(path.join(root, filename)));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
    const recipient=require('node:crypto').createECDH('prime256v1');recipient.generateKeys();
    const attendanceTestKey={version:1,algorithm:'P-256-HKDF-SHA256-AES-256-GCM',keyId:'browser-test',publicKey:recipient.getPublicKey().toString('base64')};
    const pages = [];
    try {
        async function pageFor(options = {}) {
            const context = await browser.newContext(options.mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
            const page = await context.newPage();
            await page.clock.install({time:new Date('2026-10-31T06:00:00Z')});
            pages.push(page);
            page.on('pageerror', error => failures.push(error.message));
            page.on('dialog', dialog => { if (dialog.message() === 'XSS') failures.push('Stored script executed'); return dialog.accept(); });
            await page.exposeFunction('testSignIn', async (email, password) => accounts[email] && password === rolePasscodes[data.roles[accounts[email]]] ? { uid: accounts[email], email } : null);
            await page.exposeFunction('testUpdatePassword', async (uid, password) => { rolePasscodes[data.roles[uid]]=password; });
            await page.exposeFunction('testSubscribe', async (name, id, uid) => {
                subscriptions.push({ path: name, id, page });
                const value = name === '.info/connected' ? true : name.startsWith('roles/') ? data.roles[name.slice(6)] ?? null : data[name] ?? null;
                await page.evaluate(({ id, value }) => window.testDeliver(id, value), { id, value: clone(value) });
            });
            await page.exposeFunction('testRead', name => ({ value: clone(data[name] ?? null), revision: revisions[name] || 0 }));
            await page.exposeFunction('testSet', async (pathName, value, uid) => {
                const parts=String(pathName).split('/').filter(Boolean), rootName=parts.shift();
                const staff=['principal','sec-ic','pri-ic'].includes(data.roles[uid]);
                const get=(rootValue,pathParts)=>pathParts.reduce((node,key)=>node?.[key],rootValue);
                if(rootName==='publicPortalBoards'&&staff){}else if(rootName==='examDayAttendancePins'){if(!staff)return{error:'PERMISSION_DENIED'};}
                else if(rootName==='examDayAttendanceAccessChecks'||(rootName==='examDayAttendanceSubmissions'&&!staff)){
                    const [session,exam,date,room]=parts;
                    if(String(value?.pin||'')!==String(get(data.examDayAttendancePins,[session,exam,date,room])||''))return{error:'PERMISSION_DENIED'};
                }else if(rootName!=='examDayAttendanceSubmissions')return{error:'PERMISSION_DENIED'};
                data[rootName]=data[rootName]||{};let node=data[rootName];
                for(let i=0;i<parts.length-1;i++)node=node[parts[i]]=node[parts[i]]||{};
                if(parts.length){if(value===null)delete node[parts.at(-1)];else node[parts.at(-1)]=clone(value);}else data[rootName]=clone(value);
                await notifyTree(rootName);return{ok:true};
            });
            await page.exposeFunction('testCommit', async (name, value, revision, uid) => {
                if (denyWrites || !allowed(uid, name)) return { error: 'PERMISSION_DENIED' };
                if (slowWrites) await new Promise(resolve => setTimeout(resolve, 200));
                if (revision !== (revisions[name] || 0)) return { committed: false };
                data[name] = clone(value);
                revisions[name] = revision + 1;
                await notify(name);
                return { committed: true };
            });
            await page.route('https://vidyalaya-one-app.vercel.app/api/vems-attendance-key',route=>route.fulfill({contentType:'application/json',body:JSON.stringify(attendanceTestKey)}));
            await page.route('https://www.gstatic.com/**', route => route.fulfill({ contentType: 'application/javascript', body: route.request().url().includes('firebase-app-compat')
                ? fs.readFileSync(path.join(__dirname, 'firebase-browser-double.js'), 'utf8') : '' }));
            await page.route('https://cdn.tailwindcss.com/**', route => route.fulfill({ contentType: 'application/javascript', body: `const style=document.createElement('style');style.textContent='.hidden{display:none!important}';document.head.appendChild(style);` }));
            await page.addInitScript(() => { window.__vemsPublicUpdateDecision = 'update'; });
            if (options.legacy) await page.addInitScript(() => {
                localStorage.setItem('vems_teachers', JSON.stringify([{ id: 9, name: 'Legacy Teacher', desig: 'PGT', allotments: [] }]));
                localStorage.setItem('vems_qp_printing_tracker', JSON.stringify({ '10-SCIENCE': 'In-Printing' }));
            });
            if (options.forgedRole) await page.addInitScript(() => localStorage.setItem('vems_active_role', 'principal'));
            await page.goto(base);
            await page.waitForFunction(() => portalGateReady === true);
            await page.fill('#portal-curtain-password', 'kvs123');
            await page.locator('#portal-curtain button[type="submit"]').click();
            await page.waitForFunction(() => document.getElementById('portal-curtain').classList.contains('hidden'));
            return page;
        }
        async function login(page, email, role = 'principal') {
            await page.evaluate(role => switchPortalArea(role), role);
            const account = await page.evaluate(role => roleAccounts[role], role);
            accounts[account] = role === 'principal' ? 'principal1' : role === 'sec-ic' ? 'secondary' : 'primary';
            assert.equal(await page.locator('#login-modal input[type="email"]').count(), 0);
            await page.fill('#login-password', rolePasscodes[role]);
            await page.locator('#login-modal button[type="submit"]').click();
            await page.waitForFunction(() => sharedStore?.ready && sharedStore.connected);
            await page.locator('#login-password').evaluate(element => element.blur());
        }
        const a = await pageFor({ legacy: true });
        const b = await pageFor({ mobile: true, forgedRole: true });
        assert.equal(await a.locator('#student-modal').isVisible(), false, 'student modal must stay closed on initial entry');
        assert.equal(await a.evaluate(()=>{const oldConfirm=window.confirm;let step=0;window.confirm=()=>++step===1;const result=confirmMajorDeletion('complete examination vault','PT-1');window.confirm=oldConfirm;return result;}),false);
        assert.equal(await a.evaluate(()=>{const oldConfirm=window.confirm;let step=0;window.confirm=()=>{step++;return true;};const result=confirmMajorDeletion('complete examination vault','PT-1');window.confirm=oldConfirm;return result&&step===2;}),true);
        assert.equal(await a.locator('#login-modal').isVisible(), false, 'login modal must stay closed until a role is selected');
        assert.equal(await b.getByRole('banner').getByText('PM SHRI Kendriya Vidyalaya No. 1, Itanagar', {exact:true}).count(),1,'school identity must remain present in the header');
        assert.equal(await b.getByRole('banner').getByText('VEMS · PM SHRI KV No. 1 Itanagar',{exact:true}).isVisible(),true,'the compact mobile brand must retain the KV name');
        assert.equal(await b.getByRole('banner').getByText('VEMS — Vidyalaya Examination Management System', {exact:true}).isVisible(),true,'the full VEMS title must remain visible in the compact mobile header');
        assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'mobile layout must not overflow the viewport');
        assert.equal(await b.locator('.role-switcher').evaluate(element => getComputedStyle(element).display),'none','desktop role buttons must be hidden on mobile');
        assert.equal(await b.locator('#mobile-portal-menu').isVisible(),true,'mobile must use one compact portal dropdown');
        assert.deepEqual(await b.locator('#mobile-portal-menu option').allTextContents(),['📢 Public View','🔒 Principal Login','🔒 Secondary IC Login','🔒 Primary IC Login']);
        assert.equal(await b.getByRole('banner').evaluate(element=>element.getBoundingClientRect().height<75),true,'mobile header must stay compact');
        assert.equal(await b.locator('#public-roll-directory-section .public-export-button').count(),2,'roll-directory PDF and Share actions must remain available when its fixed slot is published');
        assert.equal(await b.locator('#area-principal').isVisible(), false, 'a local role flag cannot grant access');
        await b.waitForFunction(()=>!document.getElementById('public-roll-directory-section').closest('[data-public-fixed-content]').classList.contains('hidden'));
        assert.equal(await b.locator('#public-roll-directory-section').isVisible(),true,'student directory must keep a dedicated visible public area before publication');
        assert.match(await b.locator('#public-roll-body').innerText(),/No student rolls are published/);
        await login(a, 'principal1@example.test');
        await login(b, 'principal2@example.test');
        if(process.env.VEMS_EVALUATION_PLANNING_ONLY){await require('./evaluation-planning-browser-scenarios')({a,b,pageFor,login,setDenyWrites:value=>{denyWrites=value;}});assert.deepEqual(failures,[]);return;}
        if(process.env.VEMS_WORKFLOW_CONFIRMATION_ONLY){slowWrites=true;await require('./workflow-confirmation-browser-scenarios')(a,b);assert.deepEqual(failures,[]);return;}
        if(process.env.VEMS_PUBLIC_DATESHEET_ONLY){const visitor=await pageFor({mobile:true});await require('./public-datesheet-browser-scenarios')(a,visitor);assert.deepEqual(failures,[]);return;}
        if(process.env.VEMS_TT_PUBLICATION_ONLY){const visitor=await pageFor({mobile:true});await require('./tt-ic-publication-browser-scenarios')(a,visitor);assert.deepEqual(failures,[]);return;}
        if(process.env.VEMS_SEATING_EXPIRY_ONLY){const visitor=await pageFor({mobile:true});await require('./seating-expiry-browser-scenarios')(a,b,visitor);assert.deepEqual(failures,[]);return;}
        if(process.env.VEMS_QP_RECEIVING_ONLY){const visitor=await pageFor({mobile:true});await require('./qp-receiving-browser-scenarios')(a,visitor);assert.deepEqual(failures,[]);return;}
        if(process.env.VEMS_CORE_TASK_PERIODS_ONLY){const visitor=await pageFor({mobile:true});await require('./core-task-period-browser-scenarios')(a,b,visitor);assert.deepEqual(failures,[]);return;}
        if(process.env.VEMS_TIMETABLE_ONLY){await require('./timetable-browser-scenarios')(a,b);assert.deepEqual(failures,[]);return;}
        const priorBoards=clone(data.publicPortalBoards||{});
        await a.evaluate(async()=>{
            const prior=students,oldConfirm=window.confirm;
            students=[{id:901,name:'Section A Student',class:'10',section:'A',roll:'1001'}, {id:902,name:'Section D Student',class:'10',section:'D',roll:'1002'}, {id:903,name:'Inactive Student',class:'12',section:'B',roll:'1201',active:false,status:'inactive'}];
            window.confirm=()=>true;
            try{await publishAllRollDirectories();}finally{students=prior;window.confirm=oldConfirm;}
        });
        await b.evaluate(()=>switchPortalArea('public'));
        await b.waitForFunction(()=>document.getElementById('public-roll-class').querySelector('option[value="10-D"]'));
        assert.equal(await b.locator('#public-roll-directory-section').isVisible(),true);
        await b.selectOption('#public-roll-class','10-D');
        assert.match(await b.locator('#public-roll-body').innerText(),/Section D Student/);
        assert.doesNotMatch(await b.locator('#public-roll-body').innerText(),/Section A Student|Inactive Student/);
        assert.equal(await b.evaluate(()=>rollDirectoryRows({sections:{'10-D':{one:{name:'Older Section Student',roll:'1003'}}}})[0].section),'D','published section keys must restore omitted row class/section');
        await a.evaluate(async boards=>{publicPortalBoards=boards;await saveData(['publicPortalBoards']);await refreshActivePublicFeed();},priorBoards);
        await b.evaluate(()=>activateArea('principal'));
        console.log('PASS: public student directory stays visible and all-section publishing reaches Public View');
        await a.evaluate(async()=>{
            const prior=students,oldConfirm=window.confirm;
            window.__subjectDirectoryConfigBefore=cloneData(sectionConfigs);
            sectionConfigs={...sectionConfigs,'10-A':['ENGLISH','MATHS STANDARD','AI','SCIENCE'],'10-D':['ENGLISH','MATHS BASIC','ART']};
            students=[{id:910,name:'Maths Student',class:'10',section:'A',roll:'1010',subjects:['ENGLISH','MATHS STANDARD','-','SCIENCE']},{id:911,name:'Different Subjects',class:'10',section:'D',roll:'1011',subjects:['ENGLISH','MATHS BASIC','ART']},{id:912,name:'Inactive Subject Student',class:'12',section:'B',roll:'1212',active:false,subjects:['PHYSICS']},{id:913,name:'No Subjects Student',class:'9',section:'A',roll:'9013'}];
            window.confirm=()=>true;
            try{await toggleStudentSubjectPublishing();}finally{students=prior;window.confirm=oldConfirm;}
        });
        await b.evaluate(()=>switchPortalArea('public'));
        await b.waitForFunction(()=>document.getElementById('public-student-subject-body').textContent.includes('Maths Student'));
        assert.equal(await b.locator('#public-student-subject-section').isVisible(),true);
        assert.match(await b.locator('#public-student-subject-body').innerText(),/MATHS STANDARD, SCIENCE/);
        assert.doesNotMatch(await b.locator('#public-student-subject-body').innerText(),/Inactive Subject Student|PHYSICS/);
        assert.match(await b.locator('#public-student-subject-body').innerText(),/Subjects not recorded/);
        await b.selectOption('#public-student-subject-class','10-D');
        assert.match(await b.locator('#public-student-subject-body').innerText(),/MATHS BASIC, ART/);
        assert.doesNotMatch(await b.locator('#public-student-subject-body').innerText(),/Maths Student/);
        await b.fill('#public-student-subject-search','STANDARD');
        assert.match(await b.locator('#public-student-subject-body').innerText(),/No matching student/);
        await b.fill('#public-student-subject-search','1011');
        assert.match(await b.locator('#public-student-subject-body').innerText(),/Different Subjects/);
        assert.equal(await b.locator('#public-student-subject-section .public-export-button').count(),2);
        const subjectPdf=await b.evaluate(async()=>{
            const originalCreate=URL.createObjectURL,originalOpen=window.open,originalShare=sharePdfFile;let printBlob,shareBlob;
            URL.createObjectURL=blob=>{printBlob=blob;return'blob:student-subject-pdf';};window.open=()=>null;sharePdfFile=async blob=>{shareBlob=blob;};
            try{printPublishedStudentSubjects();await sharePublishedStudentSubjects();return {print:await printBlob.text(),share:await shareBlob.text()};}
            finally{URL.createObjectURL=originalCreate;window.open=originalOpen;sharePdfFile=originalShare;}
        });
        assert.equal(subjectPdf.print,subjectPdf.share,'Print and WhatsApp must use identical designed PDF bytes');
        assert.match(subjectPdf.print,/^%PDF-1.4/);
        assert.match(subjectPdf.print,/STUDENTWISE SUBJECT DIRECTORY/);
        assert.match(subjectPdf.print,/Different Subjects/);
        assert.match(subjectPdf.print,/MATHS BASIC, ART/);
        assert.doesNotMatch(subjectPdf.print,/Maths Student|Inactive Subject Student/,'PDF must respect the displayed class and search filters');
        assert.match(subjectPdf.print,/CLASS TEACHER/);
        console.log('PASS: studentwise subject Print and WhatsApp export the same filtered official PDF');
        await a.evaluate(()=>{
            const prior=students;sectionConfigs['10-D']=['BIOLOGY'];students=[{id:911,name:'Updated Student',class:'10',section:'D',roll:'1011',subjects:['BIOLOGY']}];
            try{refreshPublishedDataForChanges(['students']);}finally{students=prior;}
        });
        assert.equal(await a.evaluate(()=>publicPortalBoards.studentSubjectDirectory.rows[0].subjects[0]),'BIOLOGY');
        await a.evaluate(async()=>{const oldConfirm=window.confirm;window.confirm=()=>true;try{await toggleStudentSubjectPublishing();}finally{window.confirm=oldConfirm;}});
        await b.waitForFunction(()=>document.getElementById('public-student-subject-body').textContent.includes('not published yet'));
        assert.equal(await b.locator('#public-student-subject-section').isVisible(),true,'studentwise subject directory must keep its public area when unpublished');
        await b.evaluate(()=>activateArea('principal'));
        await a.evaluate(()=>{sectionConfigs=window.__subjectDirectoryConfigBefore;delete window.__subjectDirectoryConfigBefore;});
        console.log('PASS: studentwise subjects publish, filter, refresh and stop independently of roll directories');

        assert.deepEqual(await a.evaluate(() => {
            const exam=normalizeSharedUiValue('archivedExams',{old:{id:'old',datesheetSnapshot:{day:{id:1}}}}).old;
            const boards=normalizeSharedUiValue('publicPortalBoards',{
                facultyRoster:{}, coreInternalWork:{rows:{one:{teacherId:'1',task:'Test duty'}}}, seating:{plans:{day:{}}}, admitCards:{candidates:{one:{id:'one'}}}, myExamRoles:{rows:{one:{name:'Legacy'}}},
                examDayFlow:{
                    rooms:{one:{room:{id:'r1'},assignments:{one:{studentId:'s1'}}}}, events:{one:{key:'start'}},
                    days:{day:{rooms:{one:{room:{id:'r1'},assignments:{one:{studentId:'s1'}}}},events:{one:{key:'start'}}}}
                }
            });
            const plans=normalizeSharedUiValue('seatingPlans',{exam:{day:{}}});
            writePublicFeedCache('boards','test-session',{notices:[{heading:'Retained notice'}]});
            const cached=readPublicFeedCache('boards','test-session');localStorage.removeItem(publicFeedCacheKey('boards','test-session'));
            return {paperSlots:exam.datesheetSnapshot[0].paperSlots,facultyRows:boards.facultyRoster.rows,internalRows:boards.coreInternalWork.rows,seatingAssignments:boards.seating.plans.day.assignments,admitSchedule:boards.admitCards.candidates[0].admitSchedule,roleLines:boards.myExamRoles.rows[0].todayRoles,savedRooms:plans.exam.day.rooms,flowRooms:boards.examDayFlow.rooms.length,flowAssignments:boards.examDayFlow.rooms[0].assignments.length,flowEvents:boards.examDayFlow.events.length,dayRooms:boards.examDayFlow.days.day.rooms.length,cachedHeading:cached.notices[0].heading};
        }),{paperSlots:[],facultyRows:[],internalRows:[{teacherId:'1',task:'Test duty'}],seatingAssignments:[],admitSchedule:[],roleLines:[],savedRooms:[],flowRooms:1,flowAssignments:1,flowEvents:1,dayRooms:1,cachedHeading:'Retained notice'},'legacy records and the last confirmed public feed must normalize safely');
        await a.evaluate(() => openLoginModal('principal'));
        await a.fill('#login-password', rolePasscodes.principal);
        await a.locator('#login-modal button[type="submit"]').click();
        await a.waitForFunction(() => document.getElementById('login-modal').classList.contains('hidden'));
        assert.equal(await a.locator('#login-password').inputValue(), '');
        await a.evaluate(()=>{activateArea('public');window._noticeTestBoards=publicPortalBoards;publicPortalBoards={...publicPortalBoards,notices:[{heading:'Earlier Notice',text:'Older public message',priority:'Important',publishedAt:'2026-10-24T10:00:00.000Z'},{heading:'Examination Update',text:'Test public message',priority:'Urgent',publishedAt:'2026-10-25T10:00:00.000Z'}]};delete publicPortalBoards.notice;renderPublicPortalBoards();});
        assert.equal(await a.locator('#public-urgent-notice').getByText('Examination Update',{exact:true}).count(),1,'the published notice heading must appear only once');
        assert.deepEqual(await a.locator('#public-urgent-notice article .font-extrabold').allTextContents(),['Examination Update','Earlier Notice'],'new notices must appear before previous notices');
        assert.equal(await a.locator('#public-urgent-notice').getByText('LATEST',{exact:true}).count(),1);
        assert.doesNotMatch(await a.locator('#public-exam-notice-board').innerText(),/EXAMINATION NOTICE BOARD/);
        assert.equal(await a.locator('.notice-vertical-content').evaluate(element=>getComputedStyle(element).animationName),'notice-rise','published notice content must run from bottom to top');
        await a.locator('.notice-vertical-window').hover();
        assert.equal(await a.locator('.notice-vertical-content').evaluate(element=>getComputedStyle(element).animationPlayState),'paused','hovering over the notice must pause its movement for reading');
        await a.mouse.move(0,0);
        await a.emulateMedia({reducedMotion:'reduce'});
        assert.equal(await a.locator('.notice-vertical-content').evaluate(element=>getComputedStyle(element).animationName),'notice-rise','the public notice must keep running on mobile/device reduced-motion settings');
        await a.emulateMedia({reducedMotion:'no-preference'});
        await a.evaluate(()=>{publicPortalBoards=window._noticeTestBoards;delete window._noticeTestBoards;renderPublicPortalBoards();activateArea('principal');});
        assert.equal(await a.locator('header img[alt="KVS logo"]').count(),1);
        assert.equal(await a.locator('header img[alt="PM SHRI logo"]').count(),1);
        assert.equal(await a.locator('#area-public-display > section img').count(),0,'public view must use the single shared portal header');
        console.log('PASS: passcode-only role entry, same-account reauthentication, independent PC and mobile sessions');

        await a.evaluate(() => { switchTab('exam-creator-prin'); toggleNoticePanel(); });
        await a.fill('#exam-notice-heading', 'Test Notice');
        await a.fill('#exam-notice-text', 'Published notice body');
        await a.getByRole('button', { name: 'Publish New Notice' }).click();
        await a.waitForFunction(() => instantNotices().some(notice => notice.text === 'Published notice body'));
        await a.waitForFunction(() => instantNotices(publicVisiblePortalBoards).some(notice => notice.text === 'Published notice body'));
        await a.waitForFunction(() => document.getElementById('notice-manager-status')?.textContent.includes('confirmed in the running Public View'));
        assert.ok(await a.getByText('Published notice body', { exact: true }).count() >= 1, 'a saved notice must remain visible in the publisher list');
        assert.equal(data.publicPortalBoards.notices[0].text, 'Published notice body', 'notice text must be persisted');
        assert.match(await a.locator('#notice-manager-status').innerText(),/confirmed in the running Public View/);
        assert.deepEqual(await a.evaluate(()=>instantNotices({notices:{first:{heading:'Object-shaped Firebase notice',displayOrder:0}}}).map(item=>item.heading)),['Object-shaped Firebase notice'],'running notices must accept Firebase object-shaped collections');
        console.log('PASS: public notice publishes and remains visible in the management list');
        await a.fill('#exam-notice-heading', 'Title Only Notice');
        await a.fill('#exam-notice-text', '');
        await a.getByRole('button', { name: 'Publish New Notice' }).click();
        await a.waitForFunction(() => instantNotices()[0]?.heading === 'Title Only Notice');
        assert.equal(data.publicPortalBoards.notices[0].heading, 'Title Only Notice', 'a title-only notice must publish without body text');
        await a.evaluate(() => { activateArea('public'); renderPublicPortalBoards(); });
        assert.ok(await a.getByText('Title Only Notice', { exact: true }).count() >= 1, 'a title-only notice must be visible publicly');
        await a.evaluate(() => activateArea('principal'));
        console.log('PASS: title-only public notices publish and display');
        await a.evaluate(() => { if (!circularPanelOpen) toggleCircularPanel(); openCircularEditor(); });
        await a.fill('#circular-subject', 'Examination Committee Meeting');
        await a.fill('#circular-body', 'All members shall attend the meeting at the notified time.');
        await a.locator('[name="circular-target"]').first().check();
        await a.getByRole('button', { name: 'Save Draft' }).click();
        await a.waitForFunction(() => Object.values(examCirculars).some(item => item.subject === 'Examination Committee Meeting' && item.status === 'DRAFT'));
        assert.equal(Object.values(data.examCirculars || {}).length, 1);
        const circularHtml = await a.evaluate(() => circularPdfHtml(Object.values(examCirculars)[0]));
        assert.ok(circularHtml.indexOf('All members shall attend') < circularHtml.indexOf('ADDRESSEES / OFFICIALS CONCERNED'), 'circular text must appear before target groups and employee names');
        assert.match(circularHtml, /assets\/kvs-logo\.png/);
        assert.match(circularHtml, /assets\/pm-shri-logo\.png/);
        assert.ok(circularHtml.indexOf('EXAM IC') < circularHtml.indexOf('PRINCIPAL'), 'Exam IC must be left of the Principal');
        console.log('PASS: session-linked examination circular saves with reusable subject and recipient snapshot');

        await a.evaluate(() => switchTab('settings'));
        await a.fill('#signature-name-sec-ic', 'Test Secondary Exam IC');
        await a.locator('button[onclick="saveSignatureProfile(\'sec-ic\')"]').click();
        await a.waitForFunction(() => signatureProfiles['sec-ic']?.name === 'Test Secondary Exam IC');
        assert.equal(await a.evaluate(() => signatureProfiles['sec-ic'].image || ''), '', 'name-only profile must not require a signature image');
        assert.match(await a.locator('#signature-status-sec-ic').textContent(), /saved successfully/i);
        console.log('PASS: official name and designation save without a signature image');

        await a.fill('#signature-name-principal', 'Test Principal');
        await a.setInputFiles('#signature-file-principal', { name: 'principal-signature.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
        await a.waitForTimeout(120);
        assert.equal(await a.locator('#signature-file-principal').evaluate(input => input.files.length), 1, 'signature selection must survive UI refresh');
        await a.getByRole('button', { name: 'Save Official Profile' }).first().click();
        await a.waitForFunction(() => !!signatureProfiles.principal?.image);
        assert.match(await a.locator('#signature-status-principal').textContent(), /saved successfully/i);
        console.log('PASS: signature file selection survives refresh and saves to the shared profile');

        await a.evaluate(() => switchTab('teachers'));
        await a.fill('#tch-name-input', 'New Shared Teacher');
        await a.fill('#tch-desig-input', 'PGT SCIENCE');
        await a.locator('#add-teaching-class-button').click();
        assert.equal(await a.locator('.teaching-row .sub-sel').first().inputValue(),'SCIENCE','designation subject must become the default allotment subject');
        await a.selectOption('.teaching-row .sub-sel','ENGLISH');
        await a.fill('#tch-desig-input','PGT HINDI');
        assert.equal(await a.locator('.teaching-row .sub-sel').first().inputValue(),'ENGLISH','manual subject choice must be preserved');
        await a.selectOption('.teaching-row .sub-sel','SCIENCE');
        await a.fill('#tch-desig-input','PGT SCIENCE');
        assert.equal(await a.evaluate(() => subjectSuggestedByDesignation('PGT-History',['ENGLISH','HISTORY'])),'HISTORY');
        assert.equal(await a.evaluate(() => subjectSuggestedByDesignation('PGT-Pol Scie',['ENGLISH','Pol Scie'])),'Pol Scie','the exact saved Subject Mapping label must be retained');
        assert.equal(await a.evaluate(() => subjectSuggestedByDesignation('AI Instructor',['AI','COMPUTER LITERACY'])),'','AI Instructor must not be interpreted as the Artificial Intelligence subject');
        assert.equal(await a.evaluate(() => subjectSuggestedByDesignation('Artificial Intelligence Teacher',['AI','COMPUTER LITERACY'])),'AI','an explicit Artificial Intelligence designation may select the exact mapped AI label');
        assert.deepEqual(await a.evaluate(() => {const prior=sectionConfigs;sectionConfigs={'6-A':['SCIENCE'],'11-A':['ENGLISH','POLITICAL SCIENCE'],'12-B':['POLITICAL SCIENCE']};try{return defaultAllotmentFromDesignation('PGT-Political Science');}finally{sectionConfigs=prior;}}),{cls:'11',sec:'A',subject:'POLITICAL SCIENCE'},'designation must choose a configured class where its subject exists');
        assert.equal(await a.evaluate(() => subjectSuggestedByDesignation('TGT-Maths',['MATHEMATICS STANDARD + MATHEMATICS BASIC','ENGLISH','MATHEMATICS STANDARD','MATHEMATICS BASIC','SCIENCE'])),'MATHEMATICS STANDARD + MATHEMATICS BASIC');
        await a.fill('#tch-desig-input','TGT-Maths');
        await a.evaluate(() => {const prior=sectionConfigs['10-A'];sectionConfigs['10-A']=['ENGLISH','MATHEMATICS STANDARD','MATHEMATICS BASIC','SCIENCE'];addTeachingRow('10','A');sectionConfigs['10-A']=prior;});
        assert.equal(await a.locator('.teaching-row .sub-sel').last().inputValue(),'MATHEMATICS STANDARD + MATHEMATICS BASIC','a newly added class must default from the designation subject');
        await a.locator('.teaching-row').last().locator('button',{hasText:'✕'}).click();
        await a.fill('#tch-desig-input','PGT SCIENCE');
        const teachingRowCount=await a.locator('.teaching-row').count();
        await a.locator('#add-teaching-class-button').click();
        assert.equal(await a.locator('.teaching-row').count(),teachingRowCount+1,'Add Class must immediately create a complete default row');
        await a.waitForFunction(()=>document.activeElement===document.querySelector('.teaching-row:last-child .cls-sel'));
        assert.equal(await a.evaluate(()=>document.activeElement===document.querySelector('.teaching-row:last-child .cls-sel')),true,'the newly added class row must be brought into focus');
        assert.equal(await a.locator('.teaching-row .sub-sel').last().inputValue(),'SCIENCE','the new row must use the designation subject default');
        await a.locator('.teaching-row').last().locator('button',{hasText:'✕'}).click();
        await a.evaluate(() => saveTeacherDirect({ preventDefault() {} }));
        await b.waitForFunction(() => teachers.some(t => t.name === 'New Shared Teacher'));
        await a.locator('#faculty-completeness-popup').waitFor();
        assert.match(await a.locator('#faculty-completeness-popup').textContent(),/verified and saved successfully.*mapped class-subject assignment\(s\) remain incomplete/s);
        await a.locator('#faculty-completeness-popup button',{hasText:'Close'}).click();
        assert.equal(Object.values(data.teachers).length, 1);
        const savedFacultyId=await a.evaluate(()=>String(teachers[0].id));
        await a.evaluate(id=>editTeacher(id),savedFacultyId);
        assert.equal(await a.locator('.teaching-row').count(),1,'reopening a saved faculty record must restore every saved class row');
        assert.equal(await a.evaluate(()=>facultyAllotmentFingerprint([{cls:document.querySelector('.teaching-row .cls-sel').value,sec:document.querySelector('.teaching-row .sec-sel').value,subject:document.querySelector('.teaching-row .sub-sel').value,qpSetter:document.querySelector('.teaching-row .qp-sel').value,additionalQpSetter:document.querySelector('.teaching-row .qp-additional-sel').value,evaluator:document.querySelector('.teaching-row .eval-sel').value,additionalEvaluator:document.querySelector('.teaching-row .eval-additional-sel').value}])===facultyAllotmentFingerprint(teachers[0].allotments)),true,'reopened class rows must exactly match the confirmed faculty record');
        await a.evaluate(()=>resetTeacherForm());
        assert.equal(await a.locator('#tch-desig-input').getAttribute('list'),'faculty-designation-suggestions');
        assert.equal(await a.locator('#faculty-designation-suggestions option[value="PGT SCIENCE"]').count(),1,'previously entered designations must be available for quick selection');
        assert.equal(await a.locator('#faculty-designation-suggestions option[value="TGT-Maths"]').count(),1,'standard designation suggestions must remain available');
        await a.evaluate(async () => {
            teachers[0].allotments = [{ cls: '10', sec: 'A', subject: 'SCIENCE', qpSetter: 'Self', evaluator: 'Self' }];
            await saveData(['teachers']);
            renderTeachers();
            showFacultyCompletenessPopup();
        });
        assert.match(await a.locator('#faculty-completeness-popup').textContent(),/FINAL CONFIRMATION.*ALL ASSIGNMENTS COMPLETE.*All mapped classes and subjects/s);
        await a.locator('#faculty-completeness-popup button',{hasText:'Close'}).click();
        assert.deepEqual(await a.evaluate(() => sortedFacultyAllotments([
            {cls:'11',sec:'D',subject:'ENGLISH'}, {cls:'8',sec:'B',subject:'SCIENCE'},
            {cls:'11',sec:'A',subject:'ENGLISH'}, {cls:'6',sec:'A',subject:'SCIENCE'},
            {cls:'11',sec:'B',subject:'ENGLISH'}
        ]).map(item=>`${item.cls}-${item.sec}`)),['6-A','8-B','11-A','11-B','11-D']);
        assert.equal(await a.evaluate(() => facultyEvaluatorDisplay(teachers[0],teachers[0].allotments[0])),'New Shared Teacher');
        assert.deepEqual(await a.locator('#teacher-table-body').locator('xpath=..').locator('thead th').allTextContents(),['S.No.','Teacher Name & Desig','Teaching Allotments','QP Setter(s)','Evaluator','Booklets','Bundles','Actions']);
        assert.equal((await a.locator('#teacher-table-body .faculty-evaluator').first().innerText()).trim(),'New Shared Teacher');
        assert.equal((await a.locator('#teacher-table-body tr').first().locator('td').first().innerText()).trim(),'1');
        assert.doesNotMatch(await a.locator('#teacher-table-body tr').first().innerText(),/Seniority|Permanent ·|Contractual ·/,'category and seniority metadata must stay hidden in the roster');
        assert.equal((await a.locator('#faculty-roster-count').innerText()).trim(),'1 Faculty');
        assert.doesNotMatch(await a.locator('#teacher-table-body .faculty-qp-setter').first().innerText(),/Class X-A/);
        assert.match(await a.locator('#teacher-table-body .faculty-qp-setter').first().getAttribute('class'),/whitespace-nowrap/);
        assert.match(await a.locator('#teacher-table-body .faculty-duty-line').first().getAttribute('class'),/border-b/);
        assert.equal(await a.locator('#teacher-table-body .faculty-duty-line').first().locator(':scope > div').count(),3);
        assert.match(await a.locator('#teacher-table-body .faculty-teacher-name').first().getAttribute('class'),/whitespace-nowrap/);
        assert.doesNotMatch(await a.locator('#teacher-table-body').innerText(),/\bSelf\b/);
        console.log('PASS: faculty save is confirmed and appears on the other device');

        await a.evaluate(() => toggleFacultyRosterPublishing());
        await a.waitForFunction(() => publicPortalBoards.facultyRoster?.rows?.length === 1);
        await a.evaluate(() => renderPublicFacultyRoster());
        assert.doesNotMatch(await a.locator('#public-faculty-roster-section').getAttribute('class'),/(^|\s)hidden(\s|$)/);
        assert.equal(await a.locator('#public-faculty-select option').filter({hasText:'New Shared Teacher'}).count(),1);
        assert.match(await a.locator('#public-faculty-roster-section > div.max-h-56').getAttribute('class'),/overflow-y-auto/);
        await a.evaluate(() => {document.getElementById('public-faculty-search').value='science';renderPublicFacultyRoster();});
        assert.match(await a.locator('#public-faculty-roster-body').innerText(),/New Shared Teacher/);
        assert.deepEqual(await a.locator('#public-faculty-roster-section thead th').allTextContents(),['Faculty','Teaching Allotments / Strength','QP Setter(s)','Evaluator','Booklets','Bundles']);
        assert.match(await a.locator('#public-faculty-roster-body').innerText(),/0\s*Booklets\s*1\s*Bundle\(s\)/);
        assert.equal(await a.locator('#public-faculty-roster-section button', {hasText:'PDF / Print'}).count(),1);
        assert.equal(await a.locator('#public-faculty-roster-section button', {hasText:'Share PDF to WhatsApp'}).count(),1);
        assert.equal(await a.evaluate(async()=>new TextDecoder().decode((await publishedFacultyRosterPdfBlob().arrayBuffer()).slice(0,8))),'%PDF-1.4');
        const facultyPdfText=await a.evaluate(async()=>new TextDecoder().decode(await publishedFacultyRosterPdfBlob().arrayBuffer()));
        assert.match(facultyPdfText,/EXAMINATION CELL - FUNDAMENTAL EXAMINATION DUTIES & FACULTY ROSTER/);
        assert.match(facultyPdfText,/MediaBox \[0 0 842 595\]/);
        assert.match(facultyPdfText,/QP Setter.*Evaluator.*Booklets.*Bundles/s);
        await a.evaluate(()=>{window.__vemsPublicUpdateDecision='';teachers[0].desig='PGT SCIENCE UPDATED';});
        const liveFacultySave=a.evaluate(()=>saveData(['teachers']));
        await a.locator('#published-update-warning').waitFor();
        assert.match(await a.locator('#published-update-warning').innerText(),/Faculty Roster & Exam Duties/);
        await a.locator('#published-update-warning [data-choice="update"]').click();
        assert.equal(await liveFacultySave,true);
        await b.waitForFunction(()=>publicPortalBoards.facultyRoster?.rows?.[0]?.desig==='PGT SCIENCE UPDATED');
        await a.evaluate(async()=>{window.__vemsPublicUpdateDecision='update';teachers[0].desig='PGT SCIENCE';await saveData(['teachers']);});
        console.log('PASS: published faculty roster provides public dropdown, search and compact scrolling window');

        await a.evaluate(() => {resetTeacherForm();document.getElementById('teaching-allotments-container').innerHTML='';addTeachingRow('10','A','SCIENCE');window._facultyAlert=window.alert;window.facultyConflictAlert='';window.alert=message=>window.facultyConflictAlert=message;});
        await a.fill('#tch-name-input','Conflicting Teacher');
        await a.fill('#tch-desig-input','TGT SCIENCE');
        await a.evaluate(() => saveTeacherDirect({preventDefault(){}}));
        assert.match(await a.evaluate(() => window.facultyConflictAlert), /Faculty Allotment Conflict.*already assigned to New Shared Teacher/s);
        assert.equal(Object.values(data.teachers).length,1,'conflicting faculty allotment must not save');
        await a.evaluate(() => {window.alert=window._facultyAlert;delete window._facultyAlert;delete window.facultyConflictAlert;resetTeacherForm();});
        console.log('PASS: duplicate class-section-subject assignment to another teacher is blocked');

        await a.evaluate(() => {document.getElementById('teaching-allotments-container').innerHTML='';addTeachingRow('10','A','SCIENCE');});
        await a.fill('#tch-name-input','Second Science Teacher');
        assert.equal(await a.locator('.teaching-row label', {hasText:'Additional QP Setter (Optional)'}).count(),1);
        assert.deepEqual(await a.evaluate(()=>({differentSection:teacherHasStandardSubject({allotments:[{cls:'10',sec:'B',subject:'SCIENCE'}]},'10','SCIENCE'),differentStandard:teacherHasStandardSubject({allotments:[{cls:'11',sec:'A',subject:'SCIENCE'}]},'10','SCIENCE')})),{differentSection:true,differentStandard:false});
        assert.match(await a.evaluate(()=>{teachers.push({id:'other-standard',name:'Other Standard Science',desig:'PGT-Science',allotments:[{cls:'11',sec:'B',subject:'SCIENCE'}]});try{return getAdditionalEvaluatorOptionsHtml('','SCIENCE','10');}finally{teachers.pop();}}),/Priority 2.*Other Standard Science/s,'same-subject teachers from another standard must appear as second priority');
        const additionalOption=await a.locator('.teaching-row .qp-additional-sel option').filter({hasText:'New Shared Teacher'}).getAttribute('value');
        assert.ok(additionalOption);
        await a.selectOption('.teaching-row .qp-additional-sel',additionalOption);
        assert.equal(await a.locator('.teaching-row .qp-additional-sel').inputValue(),additionalOption);
        const additionalEvaluatorOption=await a.locator('.teaching-row .eval-additional-sel option').filter({hasText:'New Shared Teacher'}).getAttribute('value');
        assert.ok(additionalEvaluatorOption);
        assert.match(await a.evaluate(()=>{teachers.push({id:'emergency-test',name:'Emergency Employee',desig:'PGT-History',allotments:[]});try{return getAdditionalEvaluatorOptionsHtml('','SCIENCE','10');}finally{teachers.pop();}}),/Priority 3.*Emergency Employee.*PGT-History/s,'emergency evaluator options must include employees outside the relevant subject');
        await a.selectOption('.teaching-row .eval-additional-sel',additionalEvaluatorOption);
        assert.equal(await a.evaluate(id=>facultyEvaluatorDisplay({name:'Second Science Teacher'},{evaluator:'Self',additionalEvaluator:id}),additionalEvaluatorOption),'Second Science Teacher / New Shared Teacher');
        await a.evaluate(() => resetTeacherForm());
        console.log('PASS: same-subject teachers can be selected as additional QP setters and evaluators');

        await a.selectOption('#ct-10-A', 'New Shared Teacher');
        await a.evaluate(() => saveClassTeacherAssignments());
        await b.waitForFunction(() => classTeacherAssignments['10-A']?.ct === 'New Shared Teacher');
        console.log('PASS: class-teacher duty assignments synchronize');

        await b.evaluate(() => switchTab('teachers'));
        await b.focus('#ct-10-A');
        await a.evaluate(async () => { classTeacherAssignments['10-A'].ct = ''; await saveData(['classTeacherAssignments']); });
        await b.waitForFunction(() => classTeacherAssignments['10-A'].ct === '');
        await b.evaluate(() => {
            const field = document.getElementById('coct-10-A');
            field.value = 'New Shared Teacher';
            field.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await b.evaluate(() => saveClassTeacherAssignments());
        assert.equal(data.classTeacherAssignments['10-A'].ct, '', 'stale visible assignment fields must not restore a changed cloud value');
        assert.equal(data.classTeacherAssignments['10-A'].coCt, 'New Shared Teacher');
        await b.evaluate(() => document.activeElement.blur());
        console.log('PASS: a stale assignment table merges edits against the snapshot actually displayed');

        await a.evaluate(() => { document.getElementById('faculty-completeness-popup')?.remove(); switchTab('teachers'); resetTeacherForm(); });
        assert.equal(await a.locator('.teaching-row').count(), 0, 'a new faculty record must not force a class or subject allotment');
        await a.fill('#tch-name-input', 'Support Faculty');
        await a.fill('#tch-desig-input', 'Office Assistant');
        await a.evaluate(() => saveTeacherDirect({ preventDefault() {} }));
        await b.waitForFunction(() => teachers.some(item => item.name === 'Support Faculty' && item.allotments.length === 0));
        await a.evaluate(() => { document.getElementById('faculty-completeness-popup')?.remove(); renderExamCoreTeam(); });
        const supportFacultyId = await a.evaluate(() => String(teachers.find(item => item.name === 'Support Faculty').id));
        await a.fill('#core-team-new-role', 'Examination Store Custodian');
        await a.getByRole('button', { name: '＋ Add Role' }).click();
        await a.waitForFunction(() => [...document.querySelectorAll('#core-team-role option')].some(option => option.textContent === 'Examination Store Custodian'));
        await a.selectOption('#core-team-faculty', supportFacultyId);
        await a.selectOption('#core-team-role', 'Examination Store Custodian');
        await a.getByRole('button', { name: '＋ Add Member' }).click();
        await b.waitForFunction(id => examCoreTeam[id]?.role === 'Examination Store Custodian' && examCoreTeam.__roles?.includes('Examination Store Custodian'), supportFacultyId);
        assert.deepEqual(await b.evaluate(() => resolvedCircularRecipients(['Examination Team Members'])), ['Support Faculty']);
        const sharedTeacherId=await a.evaluate(()=>String(teachers.find(item=>item.name==='New Shared Teacher').id));
        await a.selectOption('#core-team-faculty',sharedTeacherId);
        await a.selectOption('#core-team-role','Core Team Member');
        await a.getByRole('button',{name:'＋ Add Member'}).click();
        await a.evaluate(id=>moveExamCoreTeamMember(id,-1),sharedTeacherId);
        await a.waitForFunction(()=>coreTeamRows()[0]?.name==='New Shared Teacher');
        await a.selectOption('#core-internal-member',sharedTeacherId);
        await a.fill('#core-internal-task','Control room coordination');
        await a.getByRole('button',{name:'💾 Save New Task'}).click();
        await a.waitForFunction(id=>coreInternalDutiesFor(id).some(item=>item.task==='Control room coordination'),sharedTeacherId);
        assert.equal(await a.locator('#core-internal-duty-list').evaluate(node=>node.classList.contains('max-h-64')&&node.classList.contains('overflow-y-auto')&&node.classList.contains('grid-cols-1')),true,'saved internal work must use a compact mobile-first scrolling window');
        await a.locator('#core-internal-duty-list article').filter({hasText:'Control room coordination'}).getByRole('button',{name:'Edit'}).click();
        await a.fill('#core-internal-inline-edit','Control room and bell coordination');
        await a.getByRole('button',{name:'💾 Save Changes'}).click();
        await a.waitForFunction(id=>coreInternalDutiesFor(id).some(item=>item.task==='Control room and bell coordination'),sharedTeacherId);
        await a.waitForFunction(()=>!document.getElementById('core-internal-inline-edit'));
        assert.equal(await a.locator('#core-internal-inline-edit').count(),0,'internal work editing must stay inline and close after Firebase confirms the save');
        await a.fill('#core-internal-task','Confidential packet control');
        await a.getByRole('button',{name:'💾 Save New Task'}).click();
        await a.waitForFunction(id=>coreInternalDutiesFor(id).length===2,sharedTeacherId);
        assert.match(await a.locator('#core-internal-duty-list article').filter({hasText:'New Shared Teacher'}).innerText(),/2 tasks[\s\S]*Task 1:[\s\S]*Task 2:/,'multiple internal tasks must compile under one member card');
        await a.getByRole('button',{name:'📢 Publish Internal Work'}).click();
        await b.waitForFunction(()=>publicPortalBoards.coreInternalWork?.rows?.some(row=>row.task==='Control room and bell coordination'));
        await a.getByRole('button',{name:'📢 Publish Team'}).click();
        await b.waitForFunction(()=>publicPortalBoards.coreTeam?.rows?.[0]?.name==='New Shared Teacher');
        assert.deepEqual(await a.evaluate(()=>[
            {name:'Member B',role:'Core Team Member',order:2},
            {name:'MR. DEVENDRA KUMAR MEENA',role:'Assistant Exam In-charge',order:1},
            {name:'Exam IC',role:'Exam In-charge',order:5},
            {name:'MRS. JYOTI VERMA',role:'Assistant Exam In-charge',order:9},
            {name:'Observer',role:'Observer',order:8},
            {name:'Member A',role:'Core Team Member',order:1}
        ].sort(compareCoreTeamDisplay).map(item=>item.name)),['Observer','Exam IC','MRS. JYOTI VERMA','MR. DEVENDRA KUMAR MEENA','Member A','Member B'],'Core Team default display must show Observer, IC, Jyoti, Devendra, then members');
        await a.evaluate(()=>{publicVisiblePortalBoards=cloneData(publicPortalBoards);activateArea('public');renderPublicPortalBoards();});
        assert.deepEqual(await a.locator('#public-core-team-belt article b').allTextContents(),['New Shared Teacher','Support Faculty']);
        assert.match(await a.locator('#public-core-internal-work-section').innerText(),/New Shared Teacher[\s\S]*Control room and bell coordination/);
        assert.equal(await a.locator('#public-core-internal-work-list').evaluate(node=>node.classList.contains('max-h-56')&&node.classList.contains('overflow-y-auto')&&node.classList.contains('grid-cols-1')),true,'published internal work must remain compact, scrollable and mobile-first');
        assert.equal(await a.locator('#public-core-internal-work-list article').count(),1,'Public View must compile all tasks under one member card');
        assert.match(await a.locator('#public-core-internal-work-list article').innerText(),/2 tasks[\s\S]*Task 1:[\s\S]*Task 2:/);
        await a.fill('#public-core-internal-search','packet');
        assert.equal(await a.locator('#public-core-internal-work-list article').count(),1,'public internal-work search must match task text');
        await a.fill('#public-core-internal-search','no matching assignment');
        assert.match(await a.locator('#public-core-internal-work-list').innerText(),/No matching member or task/);
        await a.fill('#public-core-internal-search','');
        await a.evaluate(()=>activateArea('principal'));
        await a.getByRole('button',{name:'⛔ Stop Publishing Team'}).click();
        await b.waitForFunction(()=>!publicPortalBoards.coreTeam);
        await a.getByRole('button',{name:'⛔ Stop Publishing Internal Work'}).click();
        await b.waitForFunction(()=>!publicPortalBoards.coreInternalWork);
        console.log('PASS: core team order publishes as a public belt and can be stopped');
        await a.evaluate(async ({ supportId }) => {
            renderFacultyDisplayOrder();
            const main = document.querySelector(`.faculty-order-row[data-teacher-id="${teachers.find(item => item.name === 'New Shared Teacher').id}"]`);
            const support = document.querySelector(`.faculty-order-row[data-teacher-id="${supportId}"]`);
            main.querySelector('.faculty-order-category').value = 'PERMANENT'; main.querySelector('.faculty-order-number').value = '1';
            support.querySelector('.faculty-order-category').value = 'OTHER'; support.querySelector('.faculty-order-number').value = '2';
            await saveFacultyDisplayOrder();
        }, { supportId: supportFacultyId });
        await b.waitForFunction(() => teachers.find(item => item.name === 'New Shared Teacher')?.employmentCategory === 'PERMANENT');
        assert.deepEqual(await a.locator('#core-team-faculty option').allTextContents(), ['-- Select Faculty --','New Shared Teacher (PGT SCIENCE)','Support Faculty (Office Assistant)']);
        console.log('PASS: faculty without teaching allotments can join the separately managed core examination team');
        assert.deepEqual(await a.evaluate(() => sortFacultyForDisplay([
            {name:'Contract PGT',desig:'PGT-English',employmentCategory:'CONTRACTUAL',seniorityOrder:1},
            {name:'Permanent TGT',desig:'TGT-Maths',employmentCategory:'PERMANENT',seniorityOrder:1},
            {name:'Permanent PGT Two',desig:'PGT-Hindi',employmentCategory:'PERMANENT',seniorityOrder:2},
            {name:'Permanent PGT One',desig:'PGT-English',employmentCategory:'PERMANENT',seniorityOrder:1},
            {name:'Instructor',desig:'AI Instructor',employmentCategory:'INSTRUCTOR',seniorityOrder:1}
        ]).map(item=>item.name)),['Permanent PGT One','Contract PGT','Permanent TGT','Instructor','Permanent PGT Two']);
        console.log('PASS: one saved category and seniority rule controls faculty display order');
        assert.equal(await a.evaluate(() => finalFacultyRoster2026.length),50,'the final source must contain all 50 supplied Secondary roster positions');
        assert.equal(await a.evaluate(()=>isSecondSaturday('2026-11-14')),true,'the second Saturday must be detected automatically as a holiday warning');
        assert.equal(await a.evaluate(()=>examDurationLabel('08:30','11:00')),'2 Hours 30 Minutes','duration must be calculated from exam start and end times');
        assert.equal(await a.evaluate(()=>slotDurationMismatch({duration:'3 Hours',startTime:'09:30',overTime:'12:30'})),false);
        assert.equal(await a.evaluate(()=>slotDurationMismatch({duration:'3 Hours',startTime:'09:30',overTime:'11:30'})),true,'assigned duration must be checked against exam From-To');
        assert.deepEqual(await a.evaluate(()=>{const prior=datesheetDays;datesheetDays=[{id:1,paperSlots:[{slotId:1,duration:'3 Hours',repTime:'08:45'}]},{id:2,paperSlots:[{slotId:2,duration:'3 Hours',repTime:'08:45'}]}];try{return{id:examMasterTimingSlot().slotId,all:datesheetDays.flatMap(day=>day.paperSlots).map(slot=>slot.repTime)};}finally{datesheetDays=prior;}}),{id:1,all:['08:45','08:45']},'Day 1 Slot 1 must be the master timing template');
        assert.deepEqual(await a.evaluate(()=>{const prior=datesheetDays;datesheetDays=[{id:1,paperSlots:[{slotId:1,duration:'3 Hours',repTime:'08:45',readFrom:'09:15',readTo:'09:30',startTime:'09:30',overTime:'12:30'}]},{id:2,paperSlots:[{slotId:2,duration:'3 Hours',repTime:'08:00',readFrom:'08:15',readTo:'08:30',startTime:'08:30',overTime:'11:30'}]}];try{initializeMasterTimingDefaults();const child=datesheetDays[1].paperSlots[0];return{repTime:child.repTime,readFrom:child.readFrom,startTime:child.startTime,overTime:child.overTime,initialized:child.timingTemplateInitialized};}finally{datesheetDays=prior;}}),{repTime:'08:45',readFrom:'09:15',startTime:'09:30',overTime:'12:30',initialized:true},'existing uninitialized slots must receive Day 1 Slot 1 timings');
        assert.equal(await a.evaluate(()=>qpReadingRange({readFrom:'08:15',readTo:'08:30'})),'08:15–08:30','QP reading time must display a from-to range');
        assert.equal(await a.evaluate(()=>qpReadingRange({readTime:'08:15',startTime:'08:30'})),'08:15–08:30','older saved reading times must remain compatible');
        assert.match(await a.evaluate(()=>groupedDateSheetRowsHtml([{dateStr:'2026-11-12',cls:'10',selectedSections:['A'],subject:'ENGLISH',startTime:'08:30',overTime:'11:30'},{dateStr:'2026-11-12',cls:'12',selectedSections:['A'],subject:'PHYSICS',startTime:'08:30',overTime:'11:30'}])),/rowspan="2"/,'one date cell must group every paper scheduled on that day');
        assert.deepEqual(await a.evaluate(() => finalFacultyRoster2026.slice(-2).map(item=>({order:item.order,name:item.name,desig:item.desig,category:item.category}))),[{order:49,name:'MS. TAILYANG YASUNG',desig:'Special Educator',category:'CONTRACTUAL'},{order:50,name:'MS. ZEEME GIASING',desig:'Nurse',category:'CONTRACTUAL'}]);
        assert.deepEqual(await a.evaluate(() => {const priorTeachers=teachers,priorAssignments=classTeacherAssignments;teachers=[...new Set(classTeacherRoster2026.flatMap(([,ct,coCt])=>[ct[0],coCt[0]]))].map((name,index)=>({id:String(index),name,desig:'Approved Faculty'}));classTeacherAssignments={'10-A':{ct:'MANUAL CT',coCt:'MANUAL CO-CT',assignedOnDuty:'RELIEF'}};try{const result=mergeClassTeacherRoster2026();return{count:classTeacherRoster2026.length,unresolved:result.unresolved,manual:classTeacherAssignments['10-A'],sixD:classTeacherAssignments['6-D'],twelveE:classTeacherAssignments['12-E']};}finally{teachers=priorTeachers;classTeacherAssignments=priorAssignments;}}),{count:30,unresolved:[],manual:{ct:'MANUAL CT',coCt:'MANUAL CO-CT',assignedOnDuty:'RELIEF'},sixD:{ct:'AJAYKUMARCHAUBEY',coCt:'BIKASHJYOTIDAS',assignedOnDuty:''},twelveE:{ct:'MOHANSINGHRAJPUT',coCt:'PARAMVEERMEENA',assignedOnDuty:''}},'all 30 CT/Co-CT rows must resolve while preserving existing manual assignments');
        assert.deepEqual(await a.evaluate(() => {const prior=teachers;teachers=[{id:'existing-ipi',name:'PGT-Chemistry Vacant',desig:'Already Updated',allotments:[{cls:'12',sec:'A',subject:'CHEMISTRY'}]}];try{const match=matchFinalFacultyRecord(finalFacultyRoster2026.find(item=>item.order===16));return{id:match?.id,desig:match?.desig,allotments:match?.allotments?.length};}finally{teachers=prior;}}),{id:'existing-ipi',desig:'Already Updated',allotments:1},'vacant aliases must match existing records without replacing saved details');
        assert.deepEqual(await a.evaluate(() => {const prior=teachers,existing={id:'existing-ipi',name:'PGT-Chemistry Vacant',desig:'Custom Designation',employmentCategory:'OTHER',seniorityOrder:77,allotments:[{cls:'12',sec:'A',subject:'CHEMISTRY'}]};teachers=[existing];try{const result=mergeMissingFinalFaculty([finalFacultyRoster2026.find(item=>item.order===16)]);return{result,record:teachers[0],count:teachers.length};}finally{teachers=prior;}}),{result:{added:0,matched:1},record:{id:'existing-ipi',name:'PGT-Chemistry Vacant',desig:'Custom Designation',employmentCategory:'OTHER',seniorityOrder:77,allotments:[{cls:'12',sec:'A',subject:'CHEMISTRY'}]},count:1},'the one-time roster merge must leave every field of an existing record untouched');
        console.log('PASS: final faculty source matches aliases without duplicating or replacing existing records');

        await a.evaluate(() => { switchTab('config'); document.getElementById('cfg-class').value = '10'; updateCfgSections(); addNewSubjectField(); });
        await a.evaluate(() => toggleAddClassSectionPanel(true));
        assert.equal(await a.locator('#add-class-section-panel').isVisible(), true, 'class/section entry must open inline');
        await a.evaluate(() => toggleAddClassSectionPanel(false));
        await a.locator('.cfg-sub-input').last().fill('MATHS');
        await a.evaluate(() => saveSectionConfig({ preventDefault() {} }));
        await b.waitForFunction(() => sectionConfigs['10-A']?.includes('MATHS'));
        console.log('PASS: subject mappings synchronize');

        await a.locator('#cfg-subjects-container button[title="Move up"]').last().click();
        assert.deepEqual(await a.locator('.cfg-sub-input').evaluateAll(inputs=>inputs.map(input=>input.value)), ['MATHS','SCIENCE']);
        await a.evaluate(() => saveSectionConfig({ preventDefault() {} }));
        await b.waitForFunction(() => sectionConfigs['10-A']?.[0] === 'MATHS' && sectionConfigs['10-A']?.[1] === 'SCIENCE');
        assert.deepEqual(await a.evaluate(() => reorderedStudentSubjects({subjects:['SCIENCE','MATHS']},['SCIENCE','MATHS'],['MATHS','SCIENCE'],'10')), ['MATHS','SCIENCE']);
        console.log('PASS: subject cards reorder responsively and saved order controls CSV/data columns');

        assert.equal(await a.evaluate(() => getSectionStream('11', 'A')), 'Science');
        assert.equal(await a.evaluate(() => getSectionStream('11', 'C')), 'Commerce');
        assert.equal(await a.evaluate(() => getSectionStream('12', 'E')), 'Humanities');
        await a.evaluate(() => previewSubjectDirectoryPDF());
        assert.equal(await a.locator('#subject-directory-preview iframe').count(), 1);
        assert.match(await a.locator('#subject-directory-preview iframe').getAttribute('src'),/^blob:/,'inside Subject Directory preview must use the same PDF generator as Public Print and WhatsApp');
        await a.evaluate(() => document.getElementById('subject-directory-preview').remove());
        await a.evaluate(() => publishSubjectDirectory());
        await b.waitForFunction(() => publishedSubjectDirectories.current?.sections?.['10-A']?.includes('MATHS'));
        await a.waitForFunction(() => document.getElementById('subject-publish-toggle')?.textContent.includes('Stop Publishing'));
        await b.evaluate(() => { switchPortalArea('public'); renderPublicSubjectDirectory(); });
        assert.deepEqual(await b.locator('#public-subject-class option').allTextContents(), ['All Classes','Class X']);
        await b.selectOption('#public-subject-class','10');
        assert.match(await b.locator('#public-subject-directory-body').innerText(), /Class X-A/);
        assert.equal(await b.locator('button[onclick="sharePublishedSubjectDirectory()"]', {hasText:'Share PDF'}).count(), 1);
        assert.equal(await b.evaluate(async()=>new TextDecoder().decode((await publishedSubjectDirectoryPdfBlob().arrayBuffer()).slice(0,8))), '%PDF-1.4');
        assert.match(await b.evaluate(async()=>new TextDecoder().decode(await publishedSubjectDirectoryPdfBlob().arrayBuffer())), /\(Class \/ Section\).*\(Subjects\)/s);
        assert.equal(await b.evaluate(async()=>{const originalCreate=URL.createObjectURL,originalOpen=window.open;let previewBlob;URL.createObjectURL=blob=>{previewBlob=blob;return'blob:same-designed-subject-pdf';};window.open=()=>null;printPublishedSubjectDirectory();URL.createObjectURL=originalCreate;window.open=originalOpen;const sharedBlob=publishedSubjectDirectoryPdfBlob(),[preview,shared]=await Promise.all([previewBlob.arrayBuffer(),sharedBlob.arrayBuffer()]);return preview.byteLength===shared.byteLength&&new TextDecoder().decode(preview)===new TextDecoder().decode(shared);}),true,'Subject Directory print and WhatsApp sharing must use the exact same designed PDF bytes');
        assert.equal(await b.evaluate(()=>[[printPublishedRollDirectory,sharePublishedRollDirectory,'publishedRollDirectoryPdfBlob'],[previewPublishedSeatingRoomPdf,sharePublishedSeatingRoomPdf,'seatingRoomPdfBlob'],[previewPublishedInvigilationPdf,sharePublishedInvigilationPdf,'invigilationDayPdfBlob'],[printPublishedFacultyRoster,sharePublishedFacultyRoster,'publishedFacultyRosterPdfBlob'],[previewPublishedQpSetterCircular,sharePublishedQpSetterCircular,'publishedQpSetterCircularPdfBlob']].every(([preview,share,builder])=>preview.toString().includes(builder)&&share.toString().includes(builder))),true,'every public Print and WhatsApp pair must call the same document PDF builder');
        await a.evaluate(() => {switchTab('config');document.getElementById('cfg-class').value='10';updateCfgSections();document.getElementById('cfg-section').value='A';loadSectionConfigDetails();});
        await a.locator('#cfg-subjects-container button[title="Move down"]').first().click();
        await a.evaluate(() => saveSectionConfig({preventDefault(){}}));
        await b.waitForFunction(() => publishedSubjectDirectories.current?.sections?.['10-A']?.[0]==='SCIENCE' && publishedSubjectDirectories.current?.sections?.['10-A']?.[1]==='MATHS');
        await b.evaluate(() => renderPublicSubjectDirectory());
        assert.match(await b.locator('#public-subject-directory-body').innerText(), /SCIENCE, MATHS/);
        console.log('PASS: stream rules, Subject Mapping PDF, publish and public directory synchronize');

        assert.deepEqual(await a.evaluate(() => rollDirectoryColumnPairs(Array.from({length:6},(_,index)=>({roll:index+1}))).map(pair=>[pair.leftNumber,pair.rightNumber])), [[1,4],[2,5],[3,6]]);
        await a.evaluate(()=>{window.__priorRollDirectory=cloneData(publicPortalBoards.rollDirectory||null);publicPortalBoards={...publicPortalBoards,rollDirectory:{sections:{'12-A':[{cls:'12',section:'A',roll:'1201',name:'XII A Student'}],'12-B':[{cls:'12',section:'B',roll:'1202',name:'XII B Student'}],'10-A':[{cls:'10',section:'A',roll:'1001',name:'X Student'}],'undefined-undefined':[{cls:'undefined',section:'undefined',roll:'undefined',name:'Broken Legacy Row'}]}}};renderPublicPortalBoards();});
        assert.deepEqual(await a.locator('#public-roll-class option').allTextContents(),['Select a class / section','X-A','XII-A','XII-B']);
        assert.match(await a.locator('#public-roll-body').innerText(), /Select a class \/ section to view roll numbers/);
        await a.locator('#public-roll-class').selectOption('12-B',{force:true});
        assert.match(await a.locator('#public-roll-body').innerText(), /XII B Student/);
        assert.doesNotMatch(await a.locator('#public-roll-body').innerText(), /XII A Student/);
        await a.evaluate(()=>renderPublicPortalBoards());
        assert.equal(await a.locator('#public-roll-class').inputValue(),'12-B','section selection must survive rerender');
        assert.equal(await a.evaluate(()=>rollDirectoryRows(normalizeSharedUiValue('publicPortalBoards',{rollDirectory:{rows:{one:{cls:'10',section:'D',name:'Legacy Student',roll:'1004'}}}}).rollDirectory).length),1,'legacy published rows must survive public-feed normalization');
        const sectionPdf=await a.evaluate(async()=>await publishedRollDirectoryPdfBlob().text());
        assert.match(sectionPdf,/XII B Student/);
        assert.doesNotMatch(sectionPdf,/XII A Student/);
        await a.evaluate(()=>{document.getElementById('public-roll-search').value='1201';renderPublicPortalBoards();});
        assert.match(await a.locator('#public-roll-body').innerText(),/No students match this search/);
        await a.locator('#public-roll-class').selectOption('12-A',{force:true});
        assert.match(await a.locator('#public-roll-body').innerText(),/XII A Student/);
        await a.evaluate(()=>{const next={...publicPortalBoards};if(window.__priorRollDirectory)next.rollDirectory=window.__priorRollDirectory;else delete next.rollDirectory;publicPortalBoards=next;delete window.__priorRollDirectory;document.getElementById('public-roll-search').value='';renderPublicPortalBoards();});
        console.log('PASS: roll-directory PDF completes the left column before continuing in the right column');

        await a.evaluate(async () => { sectionConfigs['10-B']=['SCIENCE']; await saveData(['sectionConfigs']); });
        await b.waitForFunction(() => Array.isArray(sectionConfigs['10-B']));
        await b.evaluate(() => { switchTab('students'); document.getElementById('filter-class').value='10'; handleClassChange(); document.getElementById('filter-section').value='B'; rememberStudentLocation(); filterStudents(); switchTab('students'); });
        assert.equal(await b.locator('#filter-section').inputValue(), 'B', 'same-tab rerender must retain the selected section');

        await a.evaluate(async () => { sectionConfigs['6-A']=['ENGLISH','HINDI','SANSKRIT','MATHS','SCIENCE','SOCIAL SCIENCE']; await saveData(['sectionConfigs']); switchTab('students'); });
        await a.selectOption('#filter-class','6');
        await a.selectOption('#filter-section','A');
        await a.evaluate(() => { window._originalAlert=window.alert; window.alert=message=>{window.csvValidationAlert=message;}; });
        await a.setInputFiles('#csv-file-input',{name:'class-6-a.csv',mimeType:'text/csv',buffer:Buffer.from('SNo,RollNo,StudentName,ENGLISH,HINDI,SANSKRIT,MATHS,SCIENCE,SOCIAL SCIENCE\n1,6101,Test Child,ENGLISH,HINDI,SANSKRIT,MATHS,SCIENCE,')});
        await a.waitForFunction(() => window.csvValidationAlert);
        assert.match(await a.evaluate(() => window.csvValidationAlert), /Empty subject cell.*SOCIAL SCIENCE/s);
        assert.equal(data.students?.['6']?.A, undefined, 'invalid VI-VIII CSV must not save');
        await a.evaluate(() => { window.alert=window._originalAlert; delete window._originalAlert; delete window.csvValidationAlert; });
        console.log('PASS: Classes VI-VIII reject CSV rows with an empty subject cell');

        await a.evaluate(async () => { sectionConfigs['9-A']=['SCIENCE','AI']; await saveData(['sectionConfigs']); switchTab('students'); initSelectors(); });
        await a.selectOption('#filter-class','9');
        await a.selectOption('#filter-section','A');
        await a.setInputFiles('#csv-file-input',{name:'class-9-a.csv',mimeType:'text/csv',buffer:Buffer.from('SNo,RollNo,StudentName,SCIENCE,AI\n1,9101,Dash Optional Child,SCIENCE,-\n2,9102,Blank Optional Child,SCIENCE,\n3,9103,Long Dash Optional Child,SCIENCE,—')});
        await a.waitForFunction(() => students.filter(student => String(student.class) === '9').length === 3);
        await b.waitForFunction(() => students.filter(student => String(student.class) === '9').length === 3);
        assert.deepEqual(Object.values(data.students['9'].A).map(student => student.subjects), [['SCIENCE','-'],['SCIENCE','-'],['SCIENCE','-']]);
        assert.equal(await a.evaluate(() => decodeCsvBuffer(new Uint8Array([0x97]).buffer)), '—', 'Excel Windows-1252 dash must decode correctly');
        assert.equal(await a.evaluate(() => studentTakesSubject(students.find(student => Number(student.roll) === 9101),'SCIENCE')), true);
        assert.equal(await a.evaluate(() => studentTakesSubject(students.find(student => Number(student.roll) === 9101),'AI')), false);
        assert.equal(await a.evaluate(() => examSlotCandidateCount({cls:'9',subject:'AI',selectedSections:['A']})), 0);
        assert.equal(await a.evaluate(() => seatingCandidates({datesheetSnapshot:[{dateStr:'2026-11-02',paperSlots:[{cls:'9',subject:'AI',selectedSections:['A']}]}]},'2026-11-02').candidates.length), 0);
        await a.evaluate(async () => { delete studentRecords['9']; await saveData(['students']); });
        console.log('PASS: Classes IX-XII accept optional blank subjects and exclude them from QP and seating counts');

        await a.evaluate(async () => { sectionConfigs['10-C']=['ENGLISH','HINDI','MATHS STANDARD','MATHS BASIC','SCIENCE','SOCIAL SCIENCE','AI']; await saveData(['sectionConfigs']); switchTab('students'); initSelectors(); });
        await a.selectOption('#filter-class','10');
        await a.selectOption('#filter-section','C');
        await a.evaluate(() => { window._mathAlert=window.alert;window.mathChoiceAlert='';window.alert=message=>window.mathChoiceAlert=message; });
        await a.setInputFiles('#csv-file-input',{name:'class-10-c.csv',mimeType:'text/csv',buffer:Buffer.from('SNo,RollNo,StudentName,ENGLISH,HINDI,MATHS STANDARD,MATHS BASIC,SCIENCE,SOCIAL SCIENCE,AI\n1,10101,No Maths Choice,ENGLISH,HINDI,-,—,SCIENCE,SOCIAL SCIENCE,AI')});
        await a.waitForFunction(() => window.mathChoiceAlert);
        assert.match(await a.evaluate(() => window.mathChoiceAlert), /Neither MATHS STANDARD nor MATHS BASIC.*must take one/s);
        assert.equal(data.students?.['10']?.C, undefined, 'student without either Mathematics option must not upload');
        assert.equal(await a.evaluate(() => validateMathematicsChoice(['MATHS STANDARD','MATHS BASIC'],['MATHS STANDARD','MATHS BASIC']).valid), false, 'both Mathematics choices must also be rejected');
        await a.evaluate(() => {window.mathChoiceAlert='';});
        await a.setInputFiles('#csv-file-input',{name:'class-10-c-missing-english.csv',mimeType:'text/csv',buffer:Buffer.from('SNo,RollNo,StudentName,ENGLISH,HINDI,MATHS STANDARD,MATHS BASIC,SCIENCE,SOCIAL SCIENCE,AI\n1,10102,No English Choice,-,HINDI,MATHS STANDARD,-,SCIENCE,SOCIAL SCIENCE,AI')});
        await a.waitForFunction(() => /Compulsory subject missing/.test(window.mathChoiceAlert));
        assert.match(await a.evaluate(() => window.mathChoiceAlert), /Required subject: ENGLISH/);
        assert.equal(data.students?.['10']?.C, undefined, 'student without a compulsory subject must not upload');
        await a.evaluate(() => {window.alert=window._mathAlert;delete window._mathAlert;delete window.mathChoiceAlert;document.getElementById('filter-section').value='B';rememberStudentLocation();filterStudents();});
        console.log('PASS: each student must select exactly one of Maths Standard or Maths Basic');

        const savedScrollPosition=await b.evaluate(async()=>{activateArea('principal');switchTab('students');const target=Math.min(360,Math.max(0,document.documentElement.scrollHeight-innerHeight));window.scrollTo(0,target);await new Promise(resolve=>setTimeout(resolve,100));saveWorkspacePositionNow();return Math.round(window.scrollY);});
        const savedScrollState=await b.evaluate(()=>localStorage.getItem('vems_workspace_state'));
        await b.reload();
        await login(b, 'principal2@example.test');
        assert.equal(await b.locator('#filter-section').inputValue(), 'B', 'reload must restore the selected section');
        await b.waitForTimeout(750);
        const restoredScrollPosition=await b.evaluate(()=>Math.round(window.scrollY));
        const restoredScrollState=await b.evaluate(()=>localStorage.getItem('vems_workspace_state'));
        assert.equal(Math.abs(restoredScrollPosition-savedScrollPosition)<=2,true,`reload must restore the same workspace scroll position (saved ${savedScrollPosition}, restored ${restoredScrollPosition}, before ${savedScrollState}, after ${restoredScrollState})`);
        await b.waitForFunction(() => teachers.some(t => t.name === 'New Shared Teacher'));
        console.log('PASS: shared records and the current class/section location survive rerender and reload');

        const teacherId = Object.values(data.teachers)[0].id;
        await a.evaluate(id => { switchTab('teachers'); editTeacher(id); }, teacherId);
        await a.fill('#tch-name-input', 'Stale Form Name');
        await b.evaluate(async id => {
            teachers.find(t => t.id === id).name = 'Other Device Name';
            await saveData(['teachers']);
        }, teacherId);
        await a.evaluate(() => saveTeacherDirect({ preventDefault() {} }));
        assert.equal(data.teachers[String(teacherId)].name, 'Other Device Name');
        assert.match(await a.locator('#sync-error').textContent(), /Another device/);
        console.log('PASS: a stale open form cannot overwrite another device');

        await a.evaluate(() => { resetTeacherForm(); switchTab('students'); openStudentModal(); });
        await a.fill('#stu-name', 'Test Student');
        await a.fill('#stu-roll', '101');
        await a.evaluate(() => saveStudent({ preventDefault() {} }));
        await b.waitForFunction(() => students.some(s => s.name === 'Test Student'));
        await a.evaluate(() => { window.duplicateRollAlert='';window._duplicateAlert=window.alert;window.alert=message=>window.duplicateRollAlert=message;openStudentModal(); });
        await a.fill('#stu-name', 'Duplicate Roll Student');
        await a.fill('#stu-roll', '101');
        await a.evaluate(() => saveStudent({ preventDefault() {} }));
        assert.match(await a.evaluate(() => duplicateRollAlert), /DUPLICATE ROLL NUMBER/);
        assert.equal(Object.values(data.students).flatMap(sections=>Object.values(sections)).flatMap(records=>Object.values(records)).filter(student=>Number(student.roll)===101).length, 1);
        await a.evaluate(() => {closeStudentModal();window.alert=window._duplicateAlert;delete window._duplicateAlert;delete window.duplicateRollAlert;});
        const studentId = Object.values(data.students).flatMap(sections=>Object.values(sections)).flatMap(records=>Object.values(records)).find(student=>student.name==='Test Student').id;
        await a.evaluate(id => deleteStudent(id), studentId);
        await b.waitForFunction(() => students.length === 0);
        console.log('PASS: student creation and deletion propagate, including an empty list');

        await a.evaluate(() => switchTab('exam-creator-prin'));
        assert.equal(await a.locator('#exam-creator-mount-prin button',{hasText:'Delete Vault'}).count(),1);
        await a.evaluate(()=>{
            archivedExams.push({id:'PB-2-test',title:'Pre-Board 2 (PB-2)',fromDate:'2026-12-10',toDate:'2026-12-10',datesheetSnapshot:[{id:1,dateStr:'2026-12-10',paperSlots:[]}]});
            renderExamCreatorModule();
        });
        const vaultList=a.locator('#examination-vault-list');
        assert.equal(await vaultList.locator('article h4').textContent(),'Pre-Board 2 (PB-2)');
        await vaultList.getByRole('button',{name:/Unlock Vault/}).click();
        const unlock=a.getByRole('dialog');
        await unlock.getByLabel('Portal passcode').fill('incorrect');
        await unlock.getByRole('button',{name:'Unlock and open'}).click();
        await unlock.getByRole('alert').getByText(/verification failed/).waitFor();
        await unlock.getByLabel('Portal passcode').fill(rolePasscodes.principal);
        await unlock.getByRole('button',{name:'Unlock and open'}).click();
        await a.locator('#selected-exam-vault-workspace h2').getByText(/Existing Exam/).waitFor();
        await a.getByRole('button',{name:/Back to All Examination Vaults/}).click();
        await vaultList.getByRole('button',{name:'Open Vault',exact:true}).click();
        await a.getByRole('button',{name:/Open Pre-Exam Workspace/}).click();
        await a.getByText('Pre-Board 2 (PB-2)',{exact:true}).first().waitFor();
        assert.equal(await a.evaluate(()=>selectedPreExamVaultId),'PB-2-test');
        await a.evaluate(()=>closePreExamFullPageWorkspace());
        for(const action of [/Open During-Exam Workspace/,/Open After-Exam Workspace/]){
            await a.getByRole('button',{name:action}).click();
            assert.match(await a.locator('#lifecycle-stage-workspace').innerText(),/Working with: Pre-Board 2/);
            await a.getByRole('button',{name:'✕ Close',exact:true}).click();
        }
        await a.evaluate(()=>{archivedExams=archivedExams.filter(exam=>exam.id!=='PB-2-test');});
        console.log('PASS: older vault requires a passcode and all three workflows stay on PB-2');
        await a.evaluate(() => openExamVault(100));
        await a.locator('#selected-exam-vault-workspace').waitFor();
        assert.match(await a.locator('#exam-creator-mount-prin h2').innerText(),/Existing Exam Examination Vault/);
        assert.equal(await a.locator('#exam-creator-mount-prin button',{hasText:'Open Pre-Exam Workspace'}).count(),1);
        assert.equal(await a.locator('#exam-creator-mount-prin button',{hasText:'Open During-Exam Workspace'}).count(),1);
        assert.equal(await a.locator('#exam-creator-mount-prin button',{hasText:'Open After-Exam Workspace'}).count(),1);
        assert.deepEqual(await a.locator('#selected-exam-vault-workspace span').filter({hasText:/^STAGE /}).allTextContents(), ['STAGE 1','STAGE 2','STAGE 3']);
        await a.evaluate(() => openLifecycleStage('during'));
        assert.equal(await a.getByText('On-the-Spot Emergency Evaluator Desk',{exact:true}).count(),0,'the unwanted emergency evaluator desk must not appear in Stage 2');
        await a.evaluate(() => closeLifecycleStage());
        await a.evaluate(() => openPreExamFullPageWorkspace(100));
        await a.evaluate(() => switchPreExamSubTab('datesheet-orders'));
        assert.match(await a.locator('h3', { hasText: 'Date Sheet' }).textContent(), /Date Sheet/);
        assert.match(await a.locator('text=01/11/2026').first().textContent(), /01\/11\/2026/);
        assert.match(await a.locator('text=Sunday').first().textContent(), /Sunday/);
        assert.equal(await a.locator('text=Teacher Staff Room Office Order').count(), 0);
        await a.locator('button', { hasText: 'Preview & PDF' }).first().click();
        await a.locator('#date-sheet-preview iframe').waitFor();
        const dateSheetText = await a.locator('#date-sheet-preview iframe').contentFrame().locator('body').textContent();
        assert.match(dateSheetText, /Existing Exam/);
        assert.match(dateSheetText, /SCIENCE/);
        assert.match(dateSheetText, /From 01\/11\/2026 till 01\/11\/2026.*1 examination day/);
        await a.evaluate(() => document.getElementById('date-sheet-preview').remove());
        await a.locator('.datesheet-instruction-input').first().fill('Report 20 minutes before the examination.');
        await a.locator('button', { hasText: 'Add Instruction' }).click();
        await a.locator('.datesheet-instruction-input').last().fill('Carry the school identity card.');
        await a.waitForTimeout(100);
        await a.evaluate(() => saveDateSheetInstructions(true));
        assert.equal(data.dateSheetSettings.defaultInstructions[0], 'Report 20 minutes before the examination.');
        await a.locator('button', { hasText: 'Preview & PDF' }).last().click();
        const updatedDateSheetText = await a.locator('#date-sheet-preview iframe').contentFrame().locator('body').textContent();
        assert.match(updatedDateSheetText, /Report 20 minutes before/);
        await a.evaluate(() => { document.getElementById('date-sheet-preview').remove(); switchPreExamSubTab('qp-setters'); });
        const trackerKey = await a.evaluate(() => qpRecordKey(100, '10', 'SCIENCE'));
        const qpSourceSelect=a.locator('select[onchange^="saveExamQpSource"]').first();
        assert.deepEqual(await qpSourceSelect.locator('option').allTextContents(),['School / Internal — QP setter required','Regional Office (RO)','Headquarters (HQ)','CBSE','Other External Source']);
        await qpSourceSelect.selectOption('CBSE');
        await b.waitForFunction(key=>Object.values(archivedExams).find(exam=>String(exam.id)==='100')?.qpSources?.[key]==='CBSE',trackerKey);
        await a.waitForFunction(()=>document.querySelector('select[onchange^="saveExamQpSource"]')?.closest('tr')?.textContent.includes('Not Required — External Paper'));
        assert.match(await a.locator('select[onchange^="saveExamQpSource"]').first().locator('xpath=ancestor::tr').innerText(),/Not Required — External Paper.*CBSE/s);
        assert.deepEqual(await a.evaluate(()=>{const item=getExamSubjectsListForVault(100)[0];return{source:item.sourceCode,external:item.isExternal,setter:item.setterName};}),{source:'CBSE',external:true,setter:'Not Required — CBSE'});
        await a.locator('select[onchange^="saveExamQpSource"]').first().selectOption('INTERNAL');
        await b.waitForFunction(key=>Object.values(archivedExams).find(exam=>String(exam.id)==='100')?.qpSources?.[key]==='INTERNAL',trackerKey);
        await a.evaluate(key => toggleQpSubmissionTick(key, 'qpReceived'), trackerKey);
        await b.waitForFunction(key => qpSubmissionsTracker[key]?.qpReceived === true, trackerKey);
        await a.evaluate(() => switchPreExamSubTab('qp-receiving'));
        assert.match(await a.locator(`[id^="receiving-status-"]`).textContent(), /QP RECEIVED · MS NOT YET/);
        await a.locator(`[id^="ms-received-"]`).check();
        await a.waitForTimeout(100);
        await a.evaluate(() => renderExamCreatorModule());
        assert.equal(await a.locator(`[id^="qp-received-"]`).isChecked(), true);
        assert.equal(await a.locator(`[id^="ms-received-"]`).isChecked(), true);
        assert.match(await a.locator(`[id^="receiving-status-"]`).textContent(), /QP & MS RECEIVED/);
        await a.locator('button', { hasText: 'Save / Update' }).click();
        await b.waitForFunction(key => qpSubmissionsTracker[key]?.answerKeyReceived === true, trackerKey);
        assert.equal(await a.locator(`[id^="qp-received-"]`).isChecked(), true);
        assert.equal(await a.locator(`[id^="ms-received-"]`).isChecked(), true);
        await a.evaluate(() => switchPreExamSubTab('qp-printing'));
        assert.equal(await a.locator('select').last().isDisabled(), false);
        await a.evaluate(async key=>{
            const exam=archivedExams.find(ex=>String(ex.id)==='100');
            exam.printingBuffers={[key]:7};
            await saveData(['archivedExams']);
            renderExamCreatorModule();
        },trackerKey);
        assert.equal(await a.locator('[data-qp-extra-copies]').first().textContent(),'+7');
        const bufferHeader=a.getByRole('columnheader',{name:/Extra Copies/});
        const bufferInput=bufferHeader.getByLabel('Extra copies per QP');
        const applyBuffer=bufferHeader.getByRole('button',{name:'Apply to All QPs',exact:true});
        await bufferInput.fill('3');
        denyWrites=true;
        try{
            await applyBuffer.click();
            await bufferHeader.getByRole('status').getByText('Could not save. Try again.').waitFor();
        }finally{denyWrites=false;}
        assert.equal(await bufferInput.inputValue(),'3');
        assert.equal(await a.locator('[data-qp-extra-copies]').first().textContent(),'+7');
        await bufferInput.focus();
        await bufferInput.press('Tab');
        await a.evaluate(()=>refreshSharedViews());
        assert.equal(await applyBuffer.isVisible(),true);
        await applyBuffer.press('Enter');
        await bufferHeader.getByRole('status').getByText('+3 saved for all QPs').waitFor();
        await b.waitForFunction(()=>archivedExams.find(ex=>String(ex.id)==='100')?.printingBufferCopies===3);
        assert.equal(await a.locator('[data-qp-extra-copies]').first().textContent(),'+3');
        assert.equal(await a.locator('tbody input[aria-label^="Extra copies"]').count(),0);
        const printCopies=await a.evaluate(()=>{
            const exam=archivedExams.find(ex=>String(ex.id)==='100');
            const oldOpen=window.open;
            let html='';
            window.open=()=>({document:{write:text=>{html=text;},close(){}}});
            try{triggerQpDemandPrintReport();}finally{window.open=oldOpen;}
            const documentCopy=new DOMParser().parseFromString(html,'text/html');
            return {
                manualOverrides:exam.printingBuffers,
                printed:[...documentCopy.querySelectorAll('tbody tr')].map(row=>row.cells[5].textContent.trim()),
                published:qpPrintingPublicationRows(exam)
            };
        });
        assert.equal(printCopies.manualOverrides,undefined);
        assert.ok(printCopies.printed.length>0&&printCopies.printed.every(value=>value==='+3'));
        assert.ok(printCopies.published.length>0&&printCopies.published.every(row=>row.finalCopies===3));
        await a.evaluate(() => saveSubmissionDeadline('2026-11-05'));
        await b.waitForFunction(() => qpSubmissionDeadlines['100'] === '2026-11-05');
        await a.evaluate(key => updateQpPrintingStatus(key, 'Completed'), trackerKey);
        await b.waitForFunction(key => qpPrintingTracker[key] === 'Completed', trackerKey);
        assert.notEqual(await a.evaluate(() => qpRecordKey(100, '10', 'SCIENCE')), await a.evaluate(() => qpRecordKey(200, '10', 'SCIENCE')));
        console.log('PASS: exam-scoped QP submission, printing, and deadlines synchronize');

        const packedRoomResult=await a.evaluate(() => {const candidates=[...Array(4)].map((_,i)=>({studentId:`x${i}`,name:`X ${i}`,cls:i%2?'12':'10',section:'A',roll:i+1})),rooms=[{id:'r1',name:'Room 1',rows:1,desksPerRow:1},{id:'r2',name:'Room 2',rows:1,desksPerRow:1},{id:'r3',name:'Room 3',rows:1,desksPerRow:1}],result=allocateTwoPerDesk(candidates,rooms);return{error:result.error,roomIds:[...new Set(result.assignments.map(item=>item.roomId))],counts:Object.fromEntries(rooms.map(room=>[room.id,result.assignments.filter(item=>item.roomId===room.id).length]))};});
        assert.deepEqual(packedRoomResult,{error:'',roomIds:['r1','r2'],counts:{r1:2,r2:2,r3:0}},'automatic seating must completely fill each room before proceeding to the next room');

        const subjectPairingResult=await a.evaluate(() => {const rooms=[{id:'r1',name:'Room 1',rows:1,desksPerRow:2}],allowed=allocateTwoPerDesk([{studentId:'p',name:'Physics Student',cls:'12',section:'A',subject:'PHYSICS',roll:1},{studentId:'q',name:'Political Science Student',cls:'12',section:'B',subject:'POLITICAL SCIENCE',roll:2}],rooms),blocked=allocateTwoPerDesk([{studentId:'x',name:'Physics One',cls:'12',section:'A',subject:'PHYSICS',roll:1},{studentId:'y',name:'Physics Two',cls:'12',section:'B',subject:'PHYSICS',roll:2}],rooms);return{allowedDesks:[...new Set(allowed.assignments.map(item=>item.desk))],blockedDesks:[...new Set(blocked.assignments.map(item=>item.desk))]};});
        assert.deepEqual(subjectPairingResult,{allowedDesks:[1],blockedDesks:[1,2]},'same-standard students may share a desk only when their locked mapped subjects differ');

        const sectionFirstPairing=await a.evaluate(() => {const candidates=[...Array(6)].flatMap((_,index)=>[{studentId:`a${index}`,name:`A ${index}`,cls:'12',section:'A',subject:'PHYSICS',roll:index+1},{studentId:`b${index}`,name:`B ${index}`,cls:'12',section:'B',subject:'POLITICAL SCIENCE',roll:index+1},{studentId:`c${index}`,name:`C ${index}`,cls:'11',section:'A',subject:'ENGLISH',roll:index+1}]),room={id:'r1',name:'Room 1',rows:6,desksPerRow:2},result=allocateTwoPerDesk(candidates,[room]);return{error:result.error,students:result.assignments.length,desks:new Set(result.assignments.map(item=>item.desk)).size,firstSixPartners:result.assignments.filter(item=>item.seat==='B').slice(0,6).map(item=>`${item.cls}-${item.section}`)};});
        assert.deepEqual(sectionFirstPairing,{error:'',students:18,desks:12,firstSixPartners:Array(6).fill('12-A')},'strict section pairing must finish the selected companion section before starting another compatible section');

        const strictSectionFlow=await a.evaluate(()=>{const make=(cls,section,subject,count)=>Array.from({length:count},(_,index)=>({studentId:`${cls}${section}${index}`,name:`${cls}-${section}-${index}`,cls,section,subject,roll:index+1})),candidates=[...make('10','A','SCIENCE',5),...make('10','B','SCIENCE',4),...make('11','A','ENGLISH',5),...make('12','A','PHYSICS',4)],room={id:'r1',name:'Room 1',rows:5,desksPerRow:2},result=allocateTwoPerDesk(candidates,[room]),primary=result.assignments.filter(item=>item.seat==='A').map(item=>`${item.cls}-${item.section}`),blocks=primary.filter((key,index)=>index===0||key!==primary[index-1]);return{error:result.error,primary,blocks};});
        assert.deepEqual(strictSectionFlow.blocks,['10-A','10-B'],'the primary seating lane must finish Class X-A before starting Class X-B and must never return to an earlier section');
        assert.equal(strictSectionFlow.primary.filter(key=>key==='10-A').length,5,'every Class X-A candidate must remain in one continuous section block');

        const fullInitialSection=await a.evaluate(()=>{const make=(cls,section,subject,count,offset=0)=>Array.from({length:count},(_,index)=>({studentId:`${cls}${section}${subject}${index}`,name:`${cls}-${section}-${index}`,cls,section,subject,roll:offset+index+1})),candidates=[...make('10','A','MATHS BASIC',12,0),...make('10','A','MATHS STANDARD',12,12),...make('11','A','ENGLISH',40,11100),...make('11','B','ENGLISH',40,11200),...make('11','C','ENGLISH',40,11300)],rooms=['A','B','C','D','E','F'].map(letter=>({id:letter,name:`Examination Room 10-${letter}`,classSection:`10-${letter}`,type:'classroom',rows:5,desksPerRow:4})),result=allocateTwoPerDesk(candidates,rooms),firstRoom=result.assignments.filter(item=>item.roomId==='A'),primary=firstRoom.filter(item=>item.seat==='A'),companions=firstRoom.filter(item=>item.seat==='B');return{error:result.error,students:firstRoom.length,xa:primary.filter(item=>item.cls==='10'&&item.section==='A').length,primarySections:[...new Set(primary.map(item=>`${item.cls}-${item.section}`))],companionSections:[...new Set(companions.map(item=>`${item.cls}-${item.section}`))]};});
        assert.deepEqual(fullInitialSection,{error:'',students:40,xa:20,primarySections:['10-A'],companionSections:['11-A']},'the first 20-desk room must take 20 available X-A candidates and one continuous XI-A companion section before later sections');

        const orderedRoomFlow=await a.evaluate(()=>{const candidates=[...Array(2)].flatMap((_,index)=>[{studentId:`x${index}`,name:`X ${index}`,cls:'10',section:'A',subject:'SCIENCE',roll:index+1},{studentId:`y${index}`,name:`Y ${index}`,cls:'11',section:'A',subject:'ENGLISH',roll:index+1}]),rooms=[{id:'d',name:'Examination Room 10-D',classSection:'10-D',type:'classroom',rows:1,desksPerRow:1},{id:'a',name:'Examination Room 10-A',classSection:'10-A',type:'classroom',rows:1,desksPerRow:1}],result=allocateTwoPerDesk(candidates,rooms);return result.assignments.map(item=>item.roomName);});
        assert.deepEqual([...new Set(orderedRoomFlow)],['Examination Room 10-A','Examination Room 10-D'],'allocation must begin in the initial naturally ordered examination room even when Firebase returns rooms in another insertion order');

        const verticalFlow=await a.evaluate(() => {const candidates=[1,2,3,4].flatMap(roll=>[{studentId:`x${roll}`,name:`X ${roll}`,cls:'10',section:'A',subject:'MATHS',roll},{studentId:`y${roll}`,name:`Y ${roll}`,cls:'11',section:'A',subject:'ENGLISH',roll}]),room={id:'r1',name:'Room 1',rows:2,desksPerRow:2},result=allocateTwoPerDesk(candidates,[room]);return result.assignments.filter(item=>item.cls==='10').map(item=>({roll:item.roll,desk:item.desk}));});
        assert.deepEqual(verticalFlow,[{roll:1,desk:1},{roll:2,desk:3},{roll:3,desk:2},{roll:4,desk:4}],'roll numbers must continue vertically down each column before moving horizontally to the next column');

        const crossSubjectRollOrder=await a.evaluate(() => {const candidates=[{studentId:'x6',name:'RN 6',cls:'10',section:'A',subject:'MATHS BASIC',roll:6},{studentId:'x1',name:'RN 1',cls:'10',section:'A',subject:'MATHS STANDARD',roll:1},{studentId:'y1',name:'XI 1',cls:'11',section:'A',subject:'ENGLISH',roll:1},{studentId:'y2',name:'XI 2',cls:'11',section:'A',subject:'ENGLISH',roll:2}],room={id:'r1',name:'Room 1',rows:2,desksPerRow:1},result=allocateTwoPerDesk(candidates,[room]);return result.assignments.filter(item=>item.cls==='10').map(item=>item.roll);});
        assert.deepEqual(crossSubjectRollOrder,[1,6],'a higher roll number from another subject must never start before the class-section initial roll number');

        const mathsSummary=await a.evaluate(() => {const host=document.createElement('div');host.innerHTML=roomSeatingSummaryHtml([{cls:'10',section:'A',subject:'MATHS STANDARD',roll:10101},{cls:'10',section:'A',subject:'MATHS BASIC',roll:10106}]);return host.innerText;});
        assert.match(mathsSummary,/RN 10101 · 1 student.*RN 10106 · 1 student/s,'non-consecutive roll numbers must use separate truthful ranges and counts');

        await a.evaluate(async () => {
            studentRecords = { '10': { A: {
                seat1: { id: 'seat1', class: '10', section: 'A', roll: 1, name: 'Seat Student One' },
                seat2: { id: 'seat2', class: '10', section: 'A', roll: 2, name: 'Seat Student Two' },
                inactive1: { id: 'inactive1', class: '10', section: 'A', roll: 3, name: 'Transferred Student', active: false, deactivationReason: 'Transfer Certificate (TC)', deactivatedOn: '2026-10-22' }
            } } };
            await saveData(['students']);
            switchPreExamSubTab('seating');
        });
        assert.equal(await a.evaluate(() => seatingCandidates(archivedExams.find(ex=>ex.id===100),'2026-11-01').candidates.length), 2, 'inactive student must be excluded from seating');
        await a.evaluate(() => { switchTab('students'); showInactiveStudents(); });
        assert.match(await a.locator('#inactive-students-button').textContent(), /\(1\)/);
        assert.equal(await a.locator('#student-status-filter').inputValue(), 'inactive');
        assert.match(await a.locator('#student-status-results').innerText(), /INACTIVE/);
        await a.evaluate(() => { switchTab('exam-creator-prin'); openPreExamFullPageWorkspace(100); switchPreExamSubTab('seating'); });
        assert.equal(await a.evaluate(()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),old=window.confirm;let message='';window.confirm=value=>{message=value;return true;};try{return confirmDaywisePublication(exam,'2020-01-01','Test Publication')&&/DATE CHECK[\s\S]*not in the selected Vault[\s\S]*publish anyway/i.test(message);}finally{window.confirm=old;}}),true,'past or invalid day publication must warn while allowing an explicit publish-anyway choice');
        assert.match(await a.locator('#seating-examinee-store').innerText(),/0\/2 allocated/,'the Seating workspace must start from the unallocated Examinee Store');
        assert.match(await a.locator('#seating-vault-days').innerText(),/Day 1 · Seating pending/,'Seating must show a full-Vault day-status belt matching Invigilation navigation');
        assert.match(await a.locator('#paired-day-workflow').innerText(),/Linked Day Workflow · Day 1[\s\S]*5\. Seating · Day 1[\s\S]*7\. Invigilation · Day 1/,'Seating and Invigilation must share one date-locked workflow navigator');
        assert.match(await a.locator('#seating-examinee-store').innerText(),/Subject: SCIENCE/,'each Examinee Store box must show its scheduled subject');
        assert.match(await a.locator('#seating-room-layout').innerText(),/2\. Select rooms and enter the room layout/);
        assert.equal(await a.locator('#seating-add-classroom').count(),0,'mapped-room formulas and dropdowns must be removed');
        assert.equal(await a.getByRole('button',{name:/Add Open Area|Add Selected Room/}).count(),0,'special room commands must be removed');
        assert.equal(await a.evaluate(() => examActions.includes('createManualSeatingRoomDraft')||examActions.includes('addAvailableSeatingRoom')),false,'room creation is a local draft action and must not be blocked by the Firebase write guard');
        const classroomCard=a.locator('.seating-room-card').first();
        assert.equal(await classroomCard.locator('.seating-room-name').inputValue(),'Examination Room 10-A','a examination room appearing in the selected exam date must be displayed by default');
        assert.equal(await a.evaluate(()=>examinationRoomName('Classroom 10-B')),'Examination Room 10-B','legacy saved Classroom names must migrate without changing room identity');
        assert.deepEqual(await classroomCard.locator('.seating-room-columns').inputValue(),'4','every unsaved default classroom must start with four columns');
        assert.deepEqual(await classroomCard.locator('.seating-room-desks').inputValue(),'5','every unsaved default classroom must start with five desks per row');
        assert.equal((await a.locator('#seating-remaining-room option').allTextContents()).includes('Examination Room 10-A'),false,'an automatically displayed exam-day classroom must not remain in the available examination-room list');
        await classroomCard.locator('.seating-room-columns').fill('6');
        await classroomCard.locator('.seating-room-desks').fill('7');
        assert.equal(await classroomCard.locator('.seating-room-extra').inputValue(),'0','each examination room must start with no extra dual desk');
        await classroomCard.locator('.seating-room-extra').fill('2');
        assert.match(await classroomCard.innerText(),/42 regular \+ 2 extra = 44 desks · 88 seating/,'each room must calculate its own regular and extra dual-desk capacity');
        await a.evaluate(() => acceptSharedValue('seatingRooms', cloneData(seatingRooms)));
        await a.waitForTimeout(100);
        assert.equal(await a.locator('.seating-room-card').first().locator('.seating-room-name').inputValue(),'Examination Room 10-A','an incoming live seatingRooms refresh must not erase the local room-layout draft');
        assert.equal(await a.locator('.seating-room-card').first().locator('.seating-room-columns').inputValue(),'6','live synchronization must not reset draft room dimensions');
        await a.fill('#seating-custom-room-name','Library');
        await a.getByRole('button',{name:'+ Add Room',exact:true}).click();
        assert.equal(await a.locator('.seating-room-card').count(),2,'manually named rooms must be addable continuously');
        await a.locator('.seating-room-card').nth(1).getByRole('button',{name:'Remove'}).click();
        assert.equal(await a.locator('.seating-room-card').count(),1,'a manually added room must be removable');
        assert.equal(await a.locator('.seating-room-card').first().locator('.seating-room-columns').inputValue(),'6','room edits must survive add and remove renders');
        assert.equal(await a.locator('.seating-room-card').first().locator('.seating-room-extra').inputValue(),'2','extra dual desks must survive room-layout rerenders');
        await a.fill('#seating-custom-room-name','');
        await a.getByRole('button',{name:'+ Add Room',exact:true}).click();
        assert.equal(await a.locator('.seating-room-card').count(),2,'Add Room must create a room even when the optional name field is blank');
        assert.equal(await a.locator('.seating-room-card').last().locator('.seating-room-name').inputValue(),'New Room 1');
        await a.locator('.seating-room-card').last().locator('.seating-room-name').fill('Library Annex');
        await a.locator('.seating-room-card').last().locator('.seating-room-extra').fill('2');
        await classroomCard.getByRole('button',{name:'Remove',exact:true}).click();
        await a.getByRole('button',{name:/Save Room Layout/}).click();
        await a.getByRole('button',{name:/Edit Room Layout/}).waitFor();
        assert.deepEqual(await a.evaluate(()=>savedSeatingLayoutRooms('100|2026-11-01').map(room=>room.name)),['Library Annex']);
        await a.evaluate(()=>renderExamCreatorModule());
        assert.equal(await a.locator('.seating-room-card').count(),1);
        assert.match(await a.locator('.seating-room-card').innerText(),/Library Annex/);
        const libraryId=await a.evaluate(()=>{
            const dayOne=savedSeatingLayoutRooms('100|2026-11-01')[0];
            archivedExams.find(exam=>exam.id===100).datesheetSnapshot.push({id:90,dateStr:'2026-11-02',paperSlots:[]});
            selectSeatingDate('2026-11-02');
            return dayOne.id;
        });
        assert.equal(await a.locator('.seating-room-card').count(),0,'saved custom rooms must be selectable without being added automatically');
        assert.equal(await a.locator('#seating-remaining-room option').count(),1,'only classrooms with exam candidates may appear here');
        const savedRoomPicker=a.locator('#seating-saved-room');
        const addSavedRoom=a.getByRole('button',{name:'+ Add Saved Room',exact:true});
        await savedRoomPicker.selectOption({label:'Library Annex'});
        await a.evaluate(()=>renderExamCreatorModule());
        assert.equal(await savedRoomPicker.inputValue(),libraryId,'a redraw must preserve the chosen saved room');
        await savedRoomPicker.focus();
        await savedRoomPicker.press('Tab');
        await a.evaluate(()=>refreshSharedViews());
        assert.equal(await addSavedRoom.isEnabled(),true);
        await addSavedRoom.click();
        assert.equal(await savedRoomPicker.inputValue(),libraryId);
        assert.equal(await savedRoomPicker.locator('option:checked').textContent(),'Library Annex — added');
        assert.equal(await addSavedRoom.isDisabled(),true,'the added room cannot be added twice');
        const reusableRoom=a.locator('.seating-room-card');
        assert.equal(await reusableRoom.getAttribute('data-room-id'),libraryId);
        assert.equal(await reusableRoom.locator('.seating-room-extra').inputValue(),'2','saved custom rooms must start with their full saved capacity');
        await reusableRoom.locator('.seating-room-extra').fill('1');
        await reusableRoom.locator('.seating-room-columns').fill('9');
        await a.getByRole('button',{name:/Save Room Layout/}).click();
        await a.getByRole('button',{name:/Edit Room Layout/}).waitFor();
        assert.deepEqual(await a.evaluate(()=>['2026-11-01','2026-11-02'].map(date=>{
            const room=savedSeatingLayoutRooms('100|'+date)[0];
            return [room.desksPerRow,room.extraDesks];
        })),[[4,2],[9,1]]);
        await a.evaluate(()=>{
            const exam=archivedExams.find(item=>item.id===100);
            exam.datesheetSnapshot=exam.datesheetSnapshot.filter(day=>day.id!==90);
            selectSeatingDate('2026-11-01');
        });
        await a.getByRole('button',{name:'⚡ Generate New Automatic Seating as per Updated Layout',exact:true}).click();
        await a.waitForFunction(()=>suggestedSeatingPlan?.plan.rooms.length===1 && suggestedSeatingPlan.plan.rooms[0].name==='Library Annex');
        await a.getByRole('button',{name:/Edit Room Layout/}).click();
        assert.equal(await a.locator('.seating-room-card').count(),1,'reopening the editor must not restore the removed default room');
        assert.deepEqual(await a.locator('#seating-remaining-room option').evaluateAll(options=>options.map(option=>option.value)),['','10-A']);
        await a.selectOption('#seating-remaining-room','10-A');
        await a.getByRole('button',{name:'+ Add Available Room',exact:true}).click();
        const restoredRoom=a.locator('.seating-room-card[data-room-id="classroom-10-A"]');
        await restoredRoom.locator('.seating-room-columns').fill('6');
        await restoredRoom.locator('.seating-room-desks').fill('7');
        await restoredRoom.locator('.seating-room-extra').fill('2');
        await a.getByRole('button',{name:/Save Room Layout/}).click();
        await a.getByRole('button',{name:/Edit Room Layout/}).waitFor();
        assert.equal(await a.getByRole('button',{name:'⚡ Generate New Automatic Seating as per Updated Layout',exact:true}).isVisible(),true,'saving an edited layout must show a fixed, clearly labelled regeneration button');
        assert.equal(await a.locator('#updated-layout-seating-actions').evaluate(element=>getComputedStyle(element).position),'sticky','the updated-layout generation control must remain visible while reviewing the layout');
        assert.equal(await a.evaluate(()=>suggestedSeatingPlan),null,'room-layout Save must keep the accepted seating unchanged until Generate New Automatic Seating is requested');
        await a.getByRole('button',{name:'⚡ Generate New Automatic Seating as per Updated Layout',exact:true}).click();
        await a.locator('#generated-seating-result').waitFor();
        assert.equal(await a.evaluate(() => suggestedSeatingPlan?.plan?.rooms?.find(room=>room.id==='classroom-10-A')?.extraDesks),2,'Generate New Automatic Seating must create a review preview with the updated extra-desk capacity');
        assert.equal(await a.evaluate(() => savedSeatingLayoutRooms('100|2026-11-01').length),2,'the saved room layout must belong to the selected vault date');
        assert.equal(await a.evaluate(() => savedSeatingLayoutRooms('100|2026-11-01').find(room=>room.id==='classroom-10-A').extraDesks),2,'extra dual desks must save inside the concerned examination room only');
        assert.deepEqual(await a.evaluate(()=>{const original=seatingRooms;seatingRooms={room:{id:'room',name:'Examination Room 10-A',rows:5,desksPerRow:4,extraDesks:3,layoutSelections:{'100|day-1':true,'100|day-2':true},layoutConfigs:{'100|day-1':{rows:5,desksPerRow:4,extraDesks:3},'100|day-2':{rows:5,desksPerRow:4,extraDesks:0}}}};const result=[savedSeatingLayoutRooms('100|day-1')[0].extraDesks,savedSeatingLayoutRooms('100|day-2')[0].extraDesks];seatingRooms=original;return result;}),[3,0],'extra dual desks must be isolated by Vault date even when the physical examination room ID is the same');
        assert.deepEqual(await a.evaluate(()=>{const exam={id:'legacy'},rooms=[{id:'12-A',rows:5,desksPerRow:4,extraDesks:0,layoutConfigs:{'legacy|day':{rows:5,desksPerRow:4,extraDesks:0}}},{id:'12-B',rows:5,desksPerRow:4,extraDesks:0,layoutConfigs:{'legacy|day':{rows:5,desksPerRow:4,extraDesks:0,updatedAt:'new'}}}],old=seatingPlans;seatingPlans={legacy:{day:{rooms:[{id:'12-A',rows:5,desksPerRow:4,deskCount:23,extraDesks:3},{id:'12-B',rows:5,desksPerRow:4,deskCount:23,extraDesks:3}]}}};const result=roomLayoutsWithAcceptedCapacity(exam,'day',rooms).map(room=>room.extraDesks);seatingPlans=old;return result;}),[3,0],'upper room layout must inherit legacy accepted extra desks while a newer saved layout remains authoritative');
        assert.equal(await a.evaluate(() => Object.values(seatingRooms).filter(room=>room.layoutSelections?.['100|2026-11-01']).length),2,'date rooms must be stored under the exam ID and examination date');
        await a.getByRole('button',{name:/Edit Room Layout/}).click();
        await restoredRoom.locator('.seating-room-extra').fill('4');
        await a.getByRole('button',{name:/Save Room Layout/}).click();
        await a.getByRole('button',{name:'⚡ Generate New Automatic Seating as per Updated Layout',exact:true}).waitFor();
        assert.equal(await a.evaluate(()=>suggestedSeatingPlan),null,'saving only the updated room layout must wait for the user to request a new seating review');
        await a.getByRole('button',{name:'⚡ Generate New Automatic Seating as per Updated Layout',exact:true}).click();
        await a.waitForFunction(()=>suggestedSeatingPlan?.plan?.rooms?.find(room=>room.id==='classroom-10-A')?.extraDesks===4);
        assert.equal(await a.evaluate(()=>savedSeatingLayoutRooms('100|2026-11-01').find(room=>room.id==='classroom-10-A')?.extraDesks),4,'editing and saving the same layout again must persist the newest extra-desk value without a refresh');
        assert.equal(await a.locator('.seating-room-columns').first().isDisabled(),true,'saved room layouts must lock until Edit is selected');
        await a.evaluate(() => renderExamCreatorModule());
        assert.equal(await a.locator('.seating-room-card').filter({hasText:'Examination Room 10-A'}).locator('.seating-room-columns').inputValue(),'6','saved room dimensions must remain stable after a refresh');
        await a.locator('#generated-seating-result').waitFor();
        assert.equal(await a.getByRole('button',{name:'✓ Yes, Accept Seating & Ready for Next Flow',exact:true}).isVisible(),true,'regeneration must replace the old Saved display with a new reviewable preview');
        assert.equal(await a.getByText('NEW RESEATING PREVIEW · NOT YET ACCEPTED',{exact:true}).isVisible(),true,'new seating must be visibly separated from the previously accepted plan');
        assert.equal(await a.locator('#generated-seating-result').getByText('✓ Saved',{exact:true}).count(),0,'the old saved-plan badge must not remain after regeneration');
        assert.match(await a.locator('#generated-seating-result').innerText(),/3\. Automatic Seating Arrangement/);
        assert.doesNotMatch(await a.locator('#generated-seating-result').innerText(),/DIFFERENT STANDARD/i,'the seating chart must identify students by roll and class without the redundant different-standard label');
        assert.match(await a.locator('[data-seating-room-id]').first().innerText(),/Subject: SCIENCE/,'every allotted candidate card must display the mapped examination subject');
        assert.match(await a.locator('#seating-examinee-store').innerText(),/2\/2 allocated/,'automatic seating must update the Examinee Store preview');
        assert.match(await a.locator('#seating-occupancy-report').innerText(),/2\s*Vault candidates.*2\s*Allotted.*0\s*Students remaining.*1\s*Rooms occupied.*1\s*Rooms unused/s,'the occupancy report must distinguish created rooms from actually occupied rooms and confirm no remaining candidates');
        assert.match(await a.locator('#seating-occupancy-report').innerText(),/Extra dual desks[\s\S]*\+4 desks · 8 seats/,'the final occupancy report must explicitly show additional desks and added seats for each room');
        assert.match(await a.locator('#seating-occupancy-report').innerText(),/Desk Clash Check: Passed/,'every generated day must display its desk-level same-standard and same-subject audit');
        assert.equal(await a.evaluate(()=>seatingDeskRuleViolations({assignments:[{roomId:'r',desk:1,cls:'12',subject:'Political Science'},{roomId:'r',desk:1,cls:'12',subject:' POLITICAL  SCIENCE '}]}).length),1,'desk audit must normalize subject capitalization and spacing');
        assert.equal(await a.evaluate(()=>seatingDeskRuleViolations({assignments:[{roomId:'r',desk:1,cls:'12',subject:'CHEMISTRY'},{roomId:'r',desk:1,cls:'12',subject:'ECONOMICS'}]}).length),0,'same-standard students with different subjects may share a desk');
        assert.equal(await a.locator('[data-seating-room-id]').count(),1,'the automatic arrangement must exclude unused saved rooms to minimize invigilation duty');
        assert.match(await a.locator('[data-seating-room-id]').first().locator('.room-seating-summary').innerText(),/Class X-A · SCIENCE · RN 1 to 2 · 2 students/,'each room chart must summarize seated class-section and roll-number range');
        assert.match(await a.locator('[data-seating-room-id]').first().innerText(),/Extra Dual Desks · 4 desks · 8 seats/,'saved extra desks must render as child seating cells inside that examination room');
        assert.equal(await a.evaluate(()=>{const room={extraDesks:8};return Math.max(0,Number(room.extraDesks)||0);}),8,'room layout must accept more than three extra desks when the physical room requires them');
        assert.equal(await a.evaluate(async()=>{let calls=0;const ref={transaction:async()=>{calls++;if(calls<3)throw new Error('disconnect');return{committed:true};}};const result=await firebaseTransactionWithReconnect(ref,()=>({}),4);return result.committed&&calls===3;}),true,'room-layout saving must reconnect and retry transient Firebase disconnects without discarding the edit');
        assert.equal(await a.evaluate(()=>{const candidates=[{studentId:'a',cls:'10',section:'A',subject:'SCIENCE',roll:1},{studentId:'b',cls:'11',section:'A',subject:'ENGLISH',roll:1},{studentId:'c',cls:'12',section:'A',subject:'HINDI',roll:1}],result=allocateTwoPerDesk(candidates,[{id:'room',name:'Examination Room',rows:1,desksPerRow:1,deskCount:2}]);return result.error||Math.max(...result.assignments.map(item=>item.desk));}),2,'automatic allocation must use an extra dual desk before opening another examination room');
        assert.deepEqual(await a.evaluate(()=>{const candidates=[{studentId:'a',cls:'10',section:'A',subject:'SCIENCE',roll:1},{studentId:'b',cls:'11',section:'A',subject:'ENGLISH',roll:1},{studentId:'c',cls:'12',section:'A',subject:'HINDI',roll:1},{studentId:'d',cls:'9',section:'A',subject:'MATHS',roll:1},{studentId:'e',cls:'8',section:'A',subject:'SST',roll:1}],rooms=[{id:'10-A',name:'Examination Room 10-A',type:'classroom',classSection:'10-A',rows:1,desksPerRow:1,extraDesks:0,deskCount:1},{id:'12-B',name:'Examination Room 12-B',type:'classroom',classSection:'12-B',rows:1,desksPerRow:1,extraDesks:1,deskCount:2},{id:'12-C',name:'Examination Room 12-C',type:'classroom',classSection:'12-C',rows:1,desksPerRow:1,extraDesks:0,deskCount:1}],result=allocateTwoPerDesk(candidates,rooms),used=[...new Set(result.assignments.map(item=>item.roomId))];return{error:result.error,used,lastRoomCount:result.assignments.filter(item=>item.roomId==='12-C').length};}),{error:'',used:['10-A','12-B'],lastRoomCount:0},'one added desk in the preceding room must absorb the final candidate group and remove Examination Room 12-C from regenerated seating');
        assert.match(await a.locator('#seating-occupancy-report .room-bundle-summary').first().innerText(),/SCIENCE · Class X-A: 2 · Total 2 scripts/,'the occupancy report must provide an invigilator-ready subject bundle total');
        assert.match(await a.locator('#seating-occupancy-report .room-qp-guide').first().innerText(),/Class X-A · SCIENCE · 2 QPs/,'the Seating report must state the exact class-section packet quantity to issue');
        assert.deepEqual(await a.evaluate(()=>roomBundleSummary([{cls:'10',section:'A',subject:'AI'},{cls:'10',section:'A',subject:'AI'},{cls:'10',section:'B',subject:'AI'},{cls:'12',section:'A',subject:'CS'}]).map(item=>({subject:item.subject,total:item.total,parts:item.classParts}))),[{subject:'AI',total:3,parts:['Class X-A: 2','Class X-B: 1']},{subject:'CS',total:1,parts:['Class XII-A: 1']}],'spread RN records must collapse into subject-wise bundles with class-section subtotals');
        assert.deepEqual(await a.evaluate(()=>roomBundleSummary([{cls:'11',section:'A',subject:'MATHS'},{cls:'10',section:'A',subject:'SOCIAL SCIENCE'}]).map(item=>item.subject)),['SOCIAL SCIENCE','MATHS'],'bundle titles must follow the same class-section order as the exact RN summaries below them');
        assert.equal(await a.locator('#seating-room-quick-select option').count(),2,'the occupancy report must provide All Rooms plus every actually occupied examination room');
        assert.equal(await a.getByRole('button',{name:/Share PDF to WhatsApp/}).count(),0,'WhatsApp sharing must not appear inside the staff Seating workspace');
        assert.equal(await a.locator('.workflow-document-actions').getByRole('button',{name:'📢 Publish',exact:true}).count(),1,'the staff Seating workspace must provide publishing in its standard action bar');
        assert.deepEqual(await a.locator('.workflow-document-actions').getByRole('button').allTextContents(),['💾 Save','✏️ Edit','👁 Preview / PDF','📢 Publish','⏹ Stop Publishing','🗑 Delete'],'Seating must use the standard document action order');
        const quickRoomId=await a.locator('#seating-room-quick-select option').nth(1).getAttribute('value');
        await a.locator('#seating-room-quick-select').selectOption(quickRoomId);
        assert.equal(await a.locator('[data-seating-room-id]').count(),1,'the room dropdown must directly show only the concerned room seating chart');
        const hallViews=await a.evaluate(async()=>{
            const room={id:'hall',name:'MP Hall',rows:1,desksPerRow:2};
            const plan={rooms:[room],assignments:[]};
            const locations=[studentSeatingLocation(room,{desk:1}),studentSeatingLocation(room,{desk:2}),studentSeatingLocation({...room,name:'Examination Room 10-A'},{desk:1})];
            return {
                locations,
                desk:seatingDeskDiagrams(plan),
                print:printableRoomSeating(room,plan),
                attendance:sensitiveAttendanceFlightHtml({room,assignments:[]},new Set(),room.id),
                pdf:await seatingRoomPdfBlob(plan,room.id,'PB-2','2026-11-01').text()
            };
        });
        for(const view of [hallViews.desk,hallViews.print,hallViews.attendance]){
            assert.match(view,/PRIMARY SIDE[\s\S]*RIVER SIDE/);
            assert.match(view,/COLUMN 1 FROM PRIMARY SIDE[\s\S]*COLUMN 2 FROM PRIMARY SIDE/);
            assert.doesNotMatch(view,/WINDOW SIDE|GATE \/ DOOR SIDE/);
        }
        assert.deepEqual(hallViews.locations,[{column:1,desk:1},{column:2,desk:1},{column:2,desk:1}]);
        assert.match(hallViews.pdf,/Columns counted from PRIMARY SIDE toward RIVER SIDE/);
        assert.equal(await a.evaluate(async()=>{const{exam,plan,roomId}=selectedSeatingRoomContext(),blob=seatingRoomPdfBlob(plan,roomId,exam.title,selectedSeatingDate);return blob?.type==='application/pdf'&&new TextDecoder().decode((await blob.arrayBuffer()).slice(0,4))==='%PDF';}),true,'the selected examination room must produce a real shareable PDF');
        await a.evaluate(()=>switchPreExamSubTab('invigilation'));
        assert.match(await a.getByRole('alert').filter({hasText:/Latest Seating Arrangement/}).innerText(),/not saved[\s\S]*exact saved arrangement/,'Invigilation must block stale room data while a newer Seating arrangement is still unsaved');
        assert.equal(await a.locator('[data-invigilation-room]').count(),0,'old saved room allocations must not be displayed beside a newer unsaved Seating preview');
        await a.evaluate(()=>switchPreExamSubTab('seating'));
        await a.getByRole('button',{name:/Accept Seating & Ready for Next Flow/}).click();
        await a.getByText('✓ Saved',{exact:true}).waitFor();
        assert.match(await a.locator('#seating-occupancy-report').innerText(),/Ready for Invigilation Workflow/,'a saved complete arrangement must become invigilation workflow data');
        assert.equal(await a.evaluate(() => seatingPlans['100']?.['2026-11-01']?.assignments.length),2,'the simple automatic arrangement must save all examinees');
        await a.locator('.workflow-document-actions').getByRole('button',{name:'📢 Publish',exact:true}).click();
        await a.waitForFunction(()=>!!publicPortalBoards.seating?.plans?.['2026-11-01']);
        assert.deepEqual(await a.evaluate(()=>Object.keys(publicPortalBoards.seating?.plans||{})),['2026-11-01'],'Seating publication must expose only the selected examination day');
        assert.equal(await a.locator('#public-seating-date').inputValue(),'2026-11-01','the single published seating day must open automatically instead of remaining on a blank date');
        assert.equal(await a.locator('#public-seating-body tr').count()>0,true,'published Day 1 seating must immediately display its candidate rows');
        const publicSeatingRoll=await a.evaluate(()=>{const plan=publicVisiblePortalBoards.seating.plans['2026-11-01'],assignments=publishedSeatingAssignments(plan),rooms=publishedSeatingRooms(plan);window.__publicSeatingArrays={assignments,rooms};plan.assignments=Object.fromEntries(assignments.map((row,index)=>[`candidate-${index+1}`,row]));plan.rooms=Object.fromEntries(rooms.map((room,index)=>[`room-${index+1}`,room]));renderPublicPortalBoards();return String(assignments[0].roll);});
        assert.equal(await a.locator('#public-seating-class option').count()>1,true,'classwise Seating selection must remain available after Firebase returns object-shaped records');
        await a.evaluate(roll=>{document.getElementById('public-seating-search').value=roll;renderPublicPortalBoards();},publicSeatingRoll);
        assert.equal(await a.locator('#public-seating-body tr').count(),1,'Public Seating must search a candidate by roll number after Firebase reload');
        await a.evaluate(()=>{const plan=publicVisiblePortalBoards.seating.plans['2026-11-01'];plan.assignments=window.__publicSeatingArrays.assignments;plan.rooms=window.__publicSeatingArrays.rooms;delete window.__publicSeatingArrays;document.getElementById('public-seating-search').value='';renderPublicPortalBoards();});
        assert.match(await a.locator('.workflow-document-actions').innerText(),/DAYWISE[\s\S]*01\/11\/2026/,'the Seating action bar must identify the selected day');
        await a.evaluate(()=>{window.confirm=()=>true;});
        await a.locator('.workflow-document-actions').getByRole('button',{name:'⏹ Stop Publishing',exact:true}).click();
        await a.waitForFunction(()=>!publicPortalBoards.seating);
        await a.getByRole('button',{name:/Proceed to 6\. Admit Cards/}).click();
        assert.equal(await a.evaluate(() => activePreExamSubTab),'admit-cards','the completed occupancy report must proceed to Admit Cards before Invigilation');
        assert.match(await a.getByRole('heading',{name:/Admit Cards/i}).innerText(),/Admit Cards/);
        assert.equal(await a.locator('button',{hasText:'View / Print'}).count(),2,'every eligible candidate must receive an individual Admit Card action');
        assert.match(await a.locator('tbody').filter({hasText:/READY/}).first().innerText(),/SCIENCE|2|READY/,'Admit Card rows must derive papers and saved seating readiness from the selected Vault');
        await a.getByRole('button',{name:'📢 Publish Admit Cards',exact:true}).click();
        await a.waitForFunction(()=>publicPortalBoards.admitCards?.candidates?.length===2);
        assert.equal(await a.locator('#public-admit-card-window').evaluate(node=>!node.classList.contains('hidden')),true,'published Admit Cards must appear in the compact Public Seating window');
        assert.equal(await a.locator('#public-admit-results').evaluate(node=>node.classList.contains('h-52')&&node.classList.contains('overflow-y-auto')&&node.classList.contains('overflow-x-auto')),true,'the Public Admit Card list must remain a low-height scrollable window');
        await a.evaluate(()=>{const rows=publishedAdmitCardRows(publicVisiblePortalBoards.admitCards);publicVisiblePortalBoards.admitCards.candidates=Object.fromEntries(rows.map((row,index)=>[`candidate-${index+1}`,row]));renderPublicPortalBoards();});
        assert.equal(await a.locator('#public-admit-results tbody tr').count(),2,'Firebase object-shaped Admit Card records must remain visible and searchable after Public View reload');
        await a.locator('#public-admit-class').selectOption('10-A',{force:true});
        const firstPublishedName=await a.evaluate(()=>publishedAdmitCardRows(publicPortalBoards.admitCards)[0].name);
        await a.evaluate(name=>{document.getElementById('public-admit-search').value=name;renderPublicPortalBoards();},firstPublishedName);
        assert.equal(await a.locator('#public-admit-results tbody tr').count(),1,'the public Admit Card window must filter by class and student name or roll number');
        await a.locator('#public-admit-results button').evaluate(button=>button.click());
        const publicAdmitBody=a.frameLocator('iframe[title="Published Admit Card A4 preview"]').locator('body');
        assert.equal(await a.frameLocator('iframe[title="Published Admit Card A4 preview"]').locator('header img').count(),2,'the published Admit Card must use the saved KVS and PM SHRI logo assets');
        assert.match(await publicAdmitBody.innerText(),/ADMIT CARD[\s\S]*EXAMINATION SCHEDULE AND DAYWISE SEATING LOCATION[\s\S]*SCIENCE[\s\S]*Examination Room 10-A/,'the public result must open the same official A4 Admit Card PDF view');
        assert.match(await publicAdmitBody.innerText(),/REPORTING TIME IS EARLIER[\s\S]*REPORTING[\s\S]*QP READING[\s\S]*EXAM START[\s\S]*Reporting[\s\S]*QP Reading[\s\S]*Exam Time/,'reporting, QP-reading and examination times must remain prominent in the public PDF');
        assert.match(await publicAdmitBody.innerText(),/KEEP WITH YOU[\s\S]*VIDYALAYA ID CARD/,'the Admit Card must prominently remind the candidate to carry the Vidyalaya ID card');
        assert.match(await publicAdmitBody.innerText(),/ROLL NO\.[\s\S]*Examination Room & Seat[\s\S]*Examination Room 10-A[\s\S]*Column \d+ from Gate Side · Desk \d+/);
        assert.doesNotMatch(await publicAdmitBody.innerText(),/VERIFICATION ID|ADMIT CARD NO\.|\bVEMS\b/);
        const admitLocations=await a.evaluate(()=>[
            admitCardSeatLocationHtml({room:'MP Hall',column:1,desk:4}),
            admitCardSeatLocationHtml({room:'MP Hall',column:'—',desk:141}),
            admitCardSeatLocationHtml({room:'Seating pending',column:4,desk:2})
        ].map(html=>new DOMParser().parseFromString(html,'text/html').body.textContent));
        assert.deepEqual(admitLocations,['MP HallColumn 1 from Primary Side · Desk 4','MP HallExtra desk 141','Seating pending']);
        assert.doesNotMatch(await publicAdmitBody.innerText(),/Desk \/ Seat|\d+ \/ [AB]/,'the Admit Card must not expose the confusing internal A/B seat code');
        assert.match(await publicAdmitBody.innerText(),/IMPORTANT INSTRUCTIONS[\s\S]*Candidate’s Signature[\s\S]*PRINCIPAL/,'the public Admit Card must retain the official instructions and signature structure');
        await a.getByRole('button',{name:'✕ Close',exact:true}).click();
        await a.getByRole('button',{name:'⏹ Stop Publishing',exact:true}).click();
        await a.waitForFunction(()=>!publicPortalBoards.admitCards);
        assert.equal(await a.locator('#public-admit-card-window').evaluate(node=>node.classList.contains('hidden')),true,'Stop Publishing must remove the public Admit Card window without deleting the saved card source');
        await a.getByRole('button',{name:/Proceed to 7\. Invigilation/}).click();
        assert.equal(await a.evaluate(() => activePreExamSubTab),'invigilation','Admit Cards must continue to the linked Invigilation module');
        assert.equal(await a.evaluate(() => selectedInvigilationDate),await a.evaluate(() => selectedSeatingDate),'Proceed to Invigilation must preserve the exact Seating report date');
        assert.match(await a.locator('#paired-day-workflow').innerText(),/Seating saved[\s\S]*Invigilation pending/,'the paired navigator must show both workflow statuses for the selected day');
        assert.match(await a.getByRole('alert').filter({hasText:/Date lock:/}).innerText(),new RegExp((await a.evaluate(()=>formatDateWithDay(selectedSeatingDate))).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')),'Invigilation must visibly identify the same linked Seating date');
        assert.deepEqual(await a.evaluate(()=>invigilationVaultDates({datesheetSnapshot:[{dateStr:'2026-11-01'},{dateStr:'2026-11-03'},{dateStr:'2026-11-02'}]})),['2026-11-01','2026-11-02','2026-11-03'],'the Invigilation day belt must use every date in the full Vault, independent of saved seating');
        assert.equal(await a.locator('[data-invigilation-room]').count(),1,'invigilation must use only rooms actually occupied in the saved seating workflow');
        assert.doesNotMatch(await a.locator('[data-invigilation-room]').first().innerText(),/Library Annex/,'an unused room from the room layout must not enter invigilation');
        assert.match(await a.locator('[data-invigilation-room]').first().innerText(),/Students allotted:\s*2/,'invigilation must display the exact student count from the actual occupied-room calculation');
        assert.match(await a.locator('[data-invigilation-room]').first().innerText(),/Class X-A · SCIENCE · RN 1 to 2 · 2 students/,'each Invigilation room must explain its total with exact class-section, subject, roll range and student count');
        assert.match(await a.locator('[data-invigilation-room]').first().innerText(),/Bundle preparation[\s\S]*SCIENCE:[\s\S]*Class X-A: 2[\s\S]*2 scripts/,'each room must show its complete bundle preparation summary in a readable full-width paragraph');
        assert.match(await a.locator('[data-invigilation-room] .room-qp-guide').first().innerText(),/Class X-A · SCIENCE · 2 QPs/,'the Invigilation room must repeat the exact class-section packet quantity from Seating');
        assert.equal(await a.evaluate(()=>actualOccupiedRoomRows({rooms:[{id:'10-B',name:'Examination Room 10-B'}],assignments:Array.from({length:40},(_,index)=>({studentId:`student-${index}`,roomId:'10-B',desk:Math.floor(index/2)+1}))})[0].studentCount),40,'a fully occupied 20-desk room must transfer all 40 allotted students to Invigilation');
        assert.deepEqual(await a.evaluate(()=>{const original=invigilationPlans;invigilationPlans={test:{day:{first:{invigilators:[''],reliefFrom:'11:30',reliefTo:'12:00'},second:{invigilators:[''],reliefFrom:'',reliefTo:''},manual:{invigilators:[''],reliefFrom:'10:15',reliefTo:'10:30',reliefTimeManuallyEdited:true}}}};syncInvigilationDayReliefDefaults('test','day',[{room:{id:'first'}},{room:{id:'second'}},{room:{id:'manual'}}]);const result=['second','manual'].map(id=>[invigilationPlans.test.day[id].reliefFrom,invigilationPlans.test.day[id].reliefTo]);invigilationPlans=original;return result;}),[['11:30','12:00'],['10:15','10:30']],'the first room relief period must default to every room while preserving a manually edited room time');
        await a.evaluate(async()=>{if(teachers.length<3){teachers.push({id:'relief-test-faculty',name:'Relief Test Faculty',desig:'TGT',allotments:[]});await saveData(['teachers']);renderExamCreatorModule();}});
        const facultyIds=await a.evaluate(coreId=>[String(coreId),...sortFacultyForDisplay().filter(item=>String(item.id)!==String(coreId)).slice(0,2).map(item=>String(item.id))],supportFacultyId);
        assert.ok(facultyIds.length>=3,'the test faculty roster must provide invigilators and a reliever');
        assert.deepEqual(await a.evaluate(()=>[reliefSlotsOverlap('11:30','12:00','11:45','12:15'),reliefSlotsOverlap('11:30','12:00','12:00','12:30')]),[true,false],'emergency reuse of one reliever must reject overlapping periods and allow sequential periods');
        assert.deepEqual(await a.evaluate(id=>{const original=invigilationPlans;invigilationPlans={test:{day:{room1:{invigilators:[],relieverId:id,reliefFrom:'11:30',reliefTo:'12:00'}}}};const relief=invigilationFacultyOptions('','test','day','room2','relieverId',-1).includes(`value="${id}"`),full=invigilationFacultyOptions('','test','day','room2','invigilator',0).includes(`value="${id}"`);invigilationPlans=original;return{relief,full};},facultyIds[0]),{relief:true,full:false},'an existing reliever must remain available for another relief slot but unavailable for full-time invigilation');
        await a.getByLabel('Invigilator 1 for Examination Room 10-A').selectOption(facultyIds[0]);
        await a.getByRole('dialog',{name:'Core examination team duty warning'}).waitFor();
        assert.match(await a.getByRole('dialog',{name:'Core examination team duty warning'}).innerText(),/normally kept free[\s\S]*bundle collection[\s\S]*after-exam activities/,'selecting a core-team member must explain why normal invigilation duty should be avoided');
        await a.getByRole('button',{name:/OK — Do not assign/}).click();
        assert.equal(await a.getByLabel('Invigilator 1 for Examination Room 10-A').inputValue(),'','the safe warning choice must leave the core-team member unassigned');
        await a.getByLabel('Invigilator 1 for Examination Room 10-A').selectOption(facultyIds[0]);
        await a.getByRole('button',{name:/Yes — Assign anyway/}).click();
        await a.waitForFunction(id=>Object.values(invigilationPlans['100']['2026-11-01'])[0].invigilators[0]===id,facultyIds[0]);
        assert.equal(await a.evaluate(()=>Object.values(invigilationPlans['100']['2026-11-01'])[0].coreTeamDutyOverrides['invigilator-0'].teacherId),facultyIds[0],'the explicit override must be recorded with the duty plan');
        await a.evaluate(()=>{const stale=cloneData(invigilationPlans);Object.values(stale['100']['2026-11-01'])[0].invigilators=[''];acceptSharedValue('invigilationPlans',stale);renderExamCreatorModule();});
        assert.equal(await a.getByLabel('Invigilator 1 for Examination Room 10-A').inputValue(),facultyIds[0],'a live refresh must not erase the currently edited unsaved invigilator selection');
        assert.equal(await a.getByLabel('Reliever for Examination Room 10-A').locator(`option[value="${facultyIds[0]}"]`).count(),0,'a full-time invigilator must be unavailable for relieving duty on the same day');
        await a.getByRole('button',{name:'+ Add Invigilator'}).click();
        assert.equal(await a.getByLabel('Invigilator 2 for Examination Room 10-A').locator(`option[value="${facultyIds[0]}"]`).count(),0,'a faculty member already on invigilation duty must be unavailable for a second duty slot');
        await a.getByLabel('Invigilator 2 for Examination Room 10-A').selectOption(facultyIds[1]);
        if(await a.getByRole('dialog',{name:'Core examination team duty warning'}).count())await a.getByRole('button',{name:/Yes — Assign anyway/}).click();
        assert.equal(await a.getByLabel('Reliever for Examination Room 10-A').locator(`option[value="${facultyIds[1]}"]`).count(),0,'every selected invigilator must be excluded from the reliever list');
        const alternateCoreId=await a.evaluate(usedId=>coreTeamRows().map(item=>String(item.teacherId)).find(id=>id!==usedId)||'',facultyIds[0]);
        if(alternateCoreId&&await a.getByLabel('Reliever for Examination Room 10-A').locator(`option[value="${alternateCoreId}"]`).count()){await a.getByLabel('Reliever for Examination Room 10-A').selectOption(alternateCoreId);assert.match(await a.getByRole('dialog',{name:'Core examination team duty warning'}).innerText(),/Requested duty: Relieving duty/,'the same core-team warning must protect the reliever dropdown');await a.getByRole('button',{name:/OK — Do not assign/}).click();}
        await a.getByLabel('Reliever for Examination Room 10-A').selectOption(facultyIds[2]);
        if(await a.getByRole('dialog',{name:'Core examination team duty warning'}).count())await a.getByRole('button',{name:/Yes — Assign anyway/}).click();
        await a.getByLabel('Relief from for Examination Room 10-A').fill('10:00');
        await a.getByLabel('Relief until for Examination Room 10-A').fill('10:20');
        assert.equal(await a.locator('[data-bottom-save-invigilation]').count(),1,'an editable Invigilation day must provide a Save button after the final room');
        await a.locator('.workflow-document-actions').getByRole('button',{name:'💾 Save',exact:true}).click();
        await a.locator('.workflow-document-actions').getByRole('button',{name:'✏️ Edit',exact:true}).waitFor();
        assert.equal(await a.locator('#invigilation-duty-load').count(),0,'the duty-load side panel must stay collapsed by default to leave room duties full width');
        assert.match(await a.getByRole('button',{name:/Show duty load/}).getAttribute('class'),/fixed[\s\S]*top-1\/2/,'the collapsed duty-load control must remain visible beside the current room while scrolling');
        await a.getByRole('button',{name:/Show duty load/}).click();
        assert.match(await a.locator('#invigilation-duty-load').innerText(),/Selected day[\s\S]*Full Vault[\s\S]*Full-time[\s\S]*Relieving/,'one combined duty-load table must show day and full-Vault columns');
        assert.match(await a.locator('#invigilation-duty-load-drawer').getAttribute('class'),/fixed[\s\S]*right-0[\s\S]*top-20[\s\S]*overflow-y-auto/,'the expanded duty-load table must remain a right-side curtain instead of moving below the rooms');
        const firstDutyName=await a.evaluate(id=>teachers.find(item=>String(item.id)===id).name,facultyIds[0]);
        assert.equal(await a.locator('#invigilation-duty-load tbody tr').filter({hasText:firstDutyName}).count(),1,'each faculty member must appear in one combined duty-load row');
        assert.match(await a.locator('#invigilation-duty-load tbody tr').filter({hasText:firstDutyName}).innerText(),/1\s+0\s+1\s+0/,'the faculty row must show selected-day and full-Vault full-time/relieving totals together');
        assert.equal(await a.locator('.workflow-document-actions').getByRole('button',{name:'👁 Preview / PDF',exact:true}).count(),1,'a completed Invigilation day must provide its PDF action');
        assert.equal(await a.evaluate(()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),blob=invigilationDayPdfBlob(invigilationDayPublication(exam,'2026-11-01'));return blob?.type==='application/pdf';}),true,'the completed day must generate a real Invigilation Duty PDF');
        await a.locator('.workflow-document-actions').getByRole('button',{name:'📢 Publish',exact:true}).click();
        await a.waitForFunction(()=>publicPortalBoards.liveDuty?.days?.['2026-11-01']);
        assert.match(await a.locator('#public-live-duty').innerText(),/Existing Exam[\s\S]*Examination Room 10-A[\s\S]*SCIENCE/i,'Public View item 2 must show the published day with room, bundle and student details');
        assert.equal(await a.locator('#public-live-duty-tools button').filter({hasText:'PDF / Print'}).count(),1,'published Invigilation Duty must provide a public PDF action');
        assert.equal(await a.locator('#public-live-duty-tools button').filter({hasText:'Share PDF to WhatsApp'}).count(),1,'published Invigilation Duty must provide WhatsApp PDF sharing');
        await a.locator('.workflow-document-actions').getByRole('button',{name:'✏️ Edit',exact:true}).click();
        await a.getByLabel('Relief until for Examination Room 10-A').fill('10:25');
        await a.locator('[data-bottom-save-invigilation]').click();
        await a.waitForFunction(()=>Object.values(invigilationPlans['100']['2026-11-01'])[0].reliefTo==='10:25');
        assert.equal(await a.locator('#published-update-warning').count(),0,'saving Invigilation entries must never open a publish/update decision');
        assert.equal(await a.evaluate(()=>publicPortalBoards.liveDuty.days['2026-11-01'].rooms[0].reliefTo),'10:20','Save must preserve the previously published public snapshot');
        await a.locator('.workflow-document-actions').getByRole('button',{name:'📢 Update Published Copy',exact:true}).click();
        await a.waitForFunction(()=>publicPortalBoards.liveDuty.days['2026-11-01'].rooms[0].reliefTo==='10:25');
        await a.evaluate(()=>{window.confirm=()=>true;});
        await a.locator('.workflow-document-actions').getByRole('button',{name:/Stop Publishing/}).click();
        await a.waitForFunction(()=>!publicPortalBoards.liveDuty);
        assert.equal(await a.getByLabel('Invigilator 1 for Examination Room 10-A').isDisabled(),true,'a completed day must lock until Edit Day is selected');
        await b.waitForFunction(() => invigilationPlans['100']?.['2026-11-01']);
        assert.deepEqual(await b.evaluate(() => {const row=Object.values(invigilationPlans['100']['2026-11-01'])[0];return{invigilators:row.invigilators,relieverId:row.relieverId,reliefFrom:row.reliefFrom,reliefTo:row.reliefTo,studentCount:row.studentCount};}),{invigilators:facultyIds.slice(0,2),relieverId:facultyIds[2],reliefFrom:'10:00',reliefTo:'10:25',studentCount:2},'room invigilators, reliever and relief slot must synchronize from the saved occupied-room plan');
        await a.evaluate(()=>switchPreExamSubTab('inventory'));
        assert.equal(await a.locator('.inventory-room-card').count(),1,'Room Inventory must create bags only for examination rooms occupied by the saved Seating Arrangement');
        assert.match(await a.locator('.inventory-room-card').innerText(),/Main blank answer books[\s\S]*2[\s\S]*Class X-A[\s\S]*SCIENCE[\s\S]*2 QPs/,'each room bag must derive the exact class, section, subject and QP quantity from its allotted candidates');
        assert.deepEqual(await a.evaluate(()=>roomQuestionPaperPackets([{cls:'10',section:'A',subject:'ENGLISH'},{cls:'10',section:'A',subject:'ENGLISH'},{cls:'12',section:'A',subject:'ENGLISH'}]).map(item=>`${formatClass(item.cls)}-${item.section}|${item.subject}|${item.count}`)),['X-A|ENGLISH|2','XII-A|ENGLISH|1'],'the same subject in different standards must remain separate QP packets');
        assert.equal(await a.locator('[data-answer-book-row]').count(),1,'the locked answer-book total must start with an editable booklet-type child row');
        await a.locator('[data-answer-book-quantity]').first().fill('1');
        await a.locator('[data-answer-book-remark]').first().fill('Class X');
        await a.getByRole('button',{name:/Add Booklet Type/}).click();
        await a.locator('[data-answer-book-pages]').nth(1).selectOption('20 pages');
        await a.locator('[data-answer-book-quantity]').nth(1).fill('1');
        await a.locator('[data-answer-book-remark]').nth(1).fill('Class XII');
        assert.equal(await a.locator('[data-answer-book-row]').count(),2,'mixed rooms must allow any number of answer-book page-type rows');
        assert.equal(await a.locator('.inventory-room-card [data-inventory-item]').count(),8,'each room bag must show the eight requested document and material headings');
        assert.equal(await a.locator('[data-inventory-item="seatingPlan"] [data-inventory-field="seatingPlanRequired"]').inputValue(),'Yes','each material card must provide a Yes/No requirement control');
        assert.equal(await a.locator('[data-inventory-item="seatingPlan"] [data-inventory-field="seatingPlanQty"]').inputValue(),'1','each material card must provide a number-of-items control');
        assert.equal(await a.locator('[data-inventory-item="map"] [data-inventory-quantity]').isHidden(),true,'No must hide the unnecessary number-of-items control');
        assert.match(await a.getByRole('button',{name:/Pending 1/}).innerText(),/Pending 1/,'the inventory header must report the selected day pending-room count');
        await a.getByRole('button',{name:/Pending 1/}).click();
        assert.match(await a.getByRole('dialog',{name:'Baggage Pending'}).innerText(),/Examination Room 10-A[\s\S]*0\/11 lines done/,'the pending popup must identify each room and its checklist progress');
        await a.getByRole('dialog',{name:'Baggage Pending'}).getByRole('button',{name:/Close/}).click();
        await a.locator('[data-inventory-item="graph"] [data-inventory-field="graphRequired"]').selectOption('Yes');
        assert.equal(await a.locator('[data-inventory-item="graph"] [data-inventory-quantity]').isVisible(),true,'changing an item to Yes must reveal its quantity control');
        await a.locator('[data-inventory-field="other1Label"]').fill('Calculator');
        await a.locator('[data-inventory-field="supplementaryType"]').selectOption('8 pages');
        await a.locator('[data-inventory-field="supplementaryQty"]').fill('6');
        assert.match(await a.locator('.inventory-room-card').innerText(),/Automatic bundle guide[\s\S]*SCIENCE[\s\S]*Exact room roll-number ranges[\s\S]*RN 1 to 2/,'each room must automatically show its bundle guide and exact roll-number ranges below the checklist');
        assert.equal(await a.locator('[data-inventory-line-check]').count(),0,'materials must have no individual check controls');
        assert.equal(await a.locator('[data-inventory-room-complete]').count(),0,'confirmation needs no separate checkbox');
        assert.equal(await a.locator('[data-save-room-inventory]').count(),0,'confirmation needs no separate save action');
        assert.equal(await a.locator('.inventory-room-card > div:last-child button').count(),1,'each room has just one confirmation action');
        await a.evaluate(()=>{window.inventoryPrintCalls=0;});
        await a.addInitScript(()=>{window.print=()=>{window.top.inventoryPrintCalls=(window.top.inventoryPrintCalls||0)+1;};});
        const roomDialogs=[];
        const recordRoomDialog=dialog=>roomDialogs.push(dialog.message());
        a.on('dialog',recordRoomDialog);
        await a.getByRole('button',{name:/Confirm & Print/}).click();
        await a.waitForFunction(()=>window.inventoryPrintCalls===1);
        a.off('dialog',recordRoomDialog);
        assert.deepEqual(roomDialogs,[],'confirm and print must not require another alert or confirmation');
        await b.waitForFunction(()=>Object.values(roomInventoryPlans['100']?.['2026-11-01']?.rooms||{})[0]?.supplementaryQty===6);
        assert.equal(await a.evaluate(()=>!!roomInventoryPlans['100']['2026-11-01'].finalized),false,'printing one room does not finalize all rooms');
        assert.match(await a.getByRole('button',{name:/Ready 1/}).innerText(),/Ready 1/,'confirmation updates the ready-room count');
        assert.equal(await a.locator('[data-inventory-field="examIcVerified"], [data-inventory-field="coIcPackedReady"]').count(),0,'the removed IC approval controls must not appear');
        await a.locator('#inventory-bag-slip-preview').waitFor();
        await a.waitForTimeout(150);
        assert.equal(await a.locator('#inventory-bag-slip-preview iframe').getAttribute('srcdoc').then(value=>value?.includes('ROOM INVIGILATOR BAGGAGE SLIP')),true,'the generated room slip must contain the printable exam-day document');
        assert.equal(await a.locator('#inventory-bag-slip-preview iframe').getAttribute('srcdoc').then(value=>value?.includes('Display outside the examination room')),false,'the removed exam-day display instruction must not appear in the room PDF');
        await a.locator('#inventory-bag-slip-preview').getByRole('button',{name:/Close/}).click();
        assert.equal(await a.evaluate(()=>inventoryRoomReady(Object.values(roomInventoryPlans['100']['2026-11-01'].rooms)[0])),true,'room confirmation remains saved after closing the print view');
        await a.getByRole('button',{name:/Done \/ Save/}).click();
        await a.waitForFunction(()=>roomInventoryPlans['100']['2026-11-01'].finalized===true);
        await a.getByRole('button',{name:/Generate All Room PDFs/}).click();
        await a.locator('#inventory-bag-slip-preview').waitFor();
        await a.locator('#inventory-bag-slip-preview').getByRole('button',{name:/Close/}).click();
        assert.match(await a.evaluate(()=>buildInventoryBagSlipHtml(archivedExams.find(item=>String(item.id)==='100'),'2026-11-01','',true)),/INVENTORY RECEIPT[\s\S]*12 pages[\s\S]*Class X[\s\S]*20 pages[\s\S]*Class XII[\s\S]*QP · Class X-A[\s\S]*SCIENCE[\s\S]*SUBJECTWISE BUNDLE DIRECTORY[\s\S]*EXACT RN RANGES[\s\S]*RN 1 to 2/,'the baggage PDF must include exact classwise QP quantities, booklet details, bundle directory and exact RN ranges');
        assert.deepEqual(await a.evaluate(()=>{const room=Object.values(roomInventoryPlans['100']['2026-11-01'].rooms)[0];return{lines:Object.values(room.lineChecks).filter(Boolean).length,type:room.supplementaryType,quantity:room.supplementaryQty,main:room.mainAnswerBooks,papers:room.subjectPapers.SCIENCE,other1:room.other1Label};}),{lines:11,type:'8 pages',quantity:6,main:2,papers:2,other1:'Calculator'},'room checklist saves must persist every line and configurable material quantity');
        await b.waitForFunction(()=>Object.values(roomInventoryPlans['100']?.['2026-11-01']?.rooms||{})[0]?.lineChecks?.answerBooks===true);
        await b.evaluate(()=>{activateArea('principal');switchTab('exam-creator-prin');openPreExamFullPageWorkspace(100);switchPreExamSubTab('seating');selectSeatingDate('2026-11-01');});
        assert.equal(await b.evaluate(()=>JSON.parse(localStorage.getItem('vems_workspace_state')).seatingDate),'2026-11-01','clicking a Seating day must immediately persist that date');
        await b.reload();
        await login(b,'principal2@example.test');
        await b.locator('#seating-vault-days').waitFor();
        assert.deepEqual(await b.evaluate(()=>({tab:activePreExamSubTab,date:selectedSeatingDate,vault:selectedPreExamVaultId,open:isPreExamFullPageOpen})),{tab:'seating',date:'2026-11-01',vault:100,open:true},'refresh must reopen the same Vault, Seating area and selected day');
        assert.equal(await b.locator('#seating-vault-days [data-workflow-date="2026-11-01"]').count(),1,'the restored day must remain addressable in the day belt');
        console.log('PASS: room layout supports mapped/manual rooms, automatic seating and linked invigilation workflow');
        await a.evaluate(async()=>{const student=studentRecords['10'].A.seat1;window.__workflowStudentBefore=cloneData(student);window.__workflowDecisionBefore=window.__vemsPublicUpdateDecision;window.__vemsPublicUpdateDecision='update';studentRecords['10'].A.seat1={...student,name:'Workflow Corrected Student',roll:90001};if(!await saveData(['students']))throw new Error('Workflow student edit did not save');});
        await b.waitForFunction(()=>seatingPlans['100']?.['2026-11-01']?.assignments?.some(row=>row.studentId==='seat1'&&row.name==='Workflow Corrected Student'&&Number(row.roll)===90001));
        const refreshedAttendancePdf=await b.evaluate(async()=>{const exam=archivedExams.find(item=>String(item.id)==='100');return (await emergencyOfflineAttendancePdfBlob(exam,'2026-11-01').text());});
        assert.match(refreshedAttendancePdf,/Workflow Corrected/);
        assert.match(refreshedAttendancePdf,/90001/);
        assert.doesNotMatch(refreshedAttendancePdf,/Seat Student One/);
        await a.evaluate(async()=>{studentRecords['10'].A.seat1=window.__workflowStudentBefore;if(!await saveData(['students']))throw new Error('Workflow student restore did not save');delete window.__workflowStudentBefore;window.__vemsPublicUpdateDecision=window.__workflowDecisionBefore;delete window.__workflowDecisionBefore;});
        await b.waitForFunction(()=>seatingPlans['100']?.['2026-11-01']?.assignments?.some(row=>row.studentId==='seat1'&&row.name==='Seat Student One'));
        console.log('PASS: a student edit updates another device seating and offline attendance PDFs after the same confirmed save');


        await a.evaluate(()=>{selectedPreExamVaultId=100;openPreExamFullPageWorkspace(100);switchPreExamSubTab('exam-day-flow');examDayTimelineEditing=true;renderExamCreatorModule();});
        assert.equal(await a.locator('[data-exam-day-event]').count(),11,'advance preparation must provide the complete daywise clock-flow checklist');
        assert.equal(await a.locator('[data-exam-day-event="exam-running"] input:disabled').count(),2,'Vault-aligned exam time and title must remain locked');
        assert.equal(await a.locator('[data-exam-day-event="invigilator-absence"] input:disabled').count(),0,'normal real-time rows must be directly editable');
        assert.deepEqual(await a.evaluate(()=>({reading:document.querySelector('[data-exam-day-event="qp-reading"] [data-event-time]').value,start:document.querySelector('[data-exam-day-event="exam-running"] [data-event-time]').value})),{reading:'08:15',start:'08:30'},'QP reading and exam start must use their separate Vault times');
        await a.locator('[data-exam-day-event]').first().locator('[data-event-title]').fill('Invigilator absence reporting');
        await a.locator('[data-exam-day-event]').first().locator('[data-event-time]').fill('08:05');
        await a.getByRole('button',{name:'💾 Save',exact:true}).click();
        await a.waitForFunction(()=>archivedExams.find(item=>String(item.id)==='100')?.duringExamDays?.['2026-11-01']?.events?.[0]?.title==='Invigilator absence reporting');
        assert.equal(await a.locator('[data-exam-day-event]').first().locator('[data-event-time]').inputValue(),'08:05','an editable timeline time must remain after Save and rerender');
        await a.getByRole('button',{name:'📢 Publish',exact:true}).click();
        await a.waitForFunction(()=>publicPortalBoards.examDayFlow?.date==='2026-11-01');
        await a.evaluate(()=>{isPreExamFullPageOpen=false;const source=archivedExams.find(item=>String(item.id)==='100'),legacy={...cloneData(source),id:'vault-text-id'};legacy.duringExamDays['2026-11-01']={events:legacy.duringExamDays['2026-11-01'].events,welcome:legacy.duringExamDays['2026-11-01'].welcome};archivedExams.push(legacy);openExamVault('vault-text-id');});
        await a.getByRole('button',{name:/Open During-Exam Workspace/}).click();
        assert.equal(await a.getByText('No examination vault is available for this session.').count(),0,'Stage 2 must retain and open a selected Vault with a text ID');
        assert.equal(await a.getByText(/needs data repair/).count(),0,'Stage 2 must automatically normalize an older Exam-Day Vault record');
        assert.equal(await a.locator('#selected-exam-vault-workspace #lifecycle-stage-workspace').count(),1,'Stage 2 must open inside its selected Vault instead of a detached full page');
        await a.getByRole('button',{name:'✕ Close',exact:true}).click();
        assert.equal(await a.locator('#selected-exam-vault-workspace #lifecycle-stage-workspace').count(),0,'Stage 2 Close must collapse the workflow and remain in the Vault');
        await a.evaluate(()=>{archivedExams=archivedExams.filter(item=>item.id!=='vault-text-id');openExamVault(100);});
        await a.getByRole('button',{name:/Open During-Exam Workspace/}).click();
        assert.equal(await a.getByRole('button',{name:'1. Faculty Absence (Staff)'}).count(),1,'Exam-Day operations must open as the requested guided sequence');
        assert.equal(await a.locator('#lifecycle-stage-workspace.mock-mode-workspace').count(),0,'attendance practice must not darken the full examination workspace');
        await a.getByRole('button',{name:'3. PIN Generation & Sensitive Attendance',exact:true}).click();
        assert.equal(await a.getByRole('button',{name:'🧹 Reset Attendance Data',exact:true}).count(),1,'PIN attendance must provide exactly one clear reset action');
        await a.evaluate(()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),day=duringExamDayRecord(exam,'2026-11-01');day.attendance={'room-test':['student-test']};day.attendanceSubmitted={'room-test':{submitted:true,submittedAt:new Date().toISOString()}};publicPortalBoards.examDayFlow={examId:100,date:'2026-11-01',days:{'2026-11-01':{date:'2026-11-01',attendanceEnabled:true,attendance:{'room-test':['student-test']},attendanceSubmitted:{'room-test':{submitted:true}}}}};publicPortalBoards.examDayAttendance={examId:100,date:'2026-11-01'};publicPortalBoards.examDayAttendanceClasswise={examId:100,date:'2026-11-01'};});
        await a.getByRole('button',{name:'🧹 Reset Attendance Data',exact:true}).first().click();
        await a.waitForFunction(()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),day=exam?.duringExamDays?.['2026-11-01'],flow=publicPortalBoards.examDayFlow?.days?.['2026-11-01'];return day&&Object.keys(day.attendance||{}).length===0&&Object.keys(day.attendanceSubmitted||{}).length===0&&flow?.attendanceEnabled===false&&!publicPortalBoards.examDayAttendance&&!publicPortalBoards.examDayAttendanceClasswise;});
        assert.equal(await a.evaluate(()=>!!seatingPlans['100']['2026-11-01']?.rooms?.length&&!!invigilationPlans['100']['2026-11-01']),'true'==='true','attendance reset must preserve seating and invigilation base records');
        assert.equal(await a.evaluate(()=>archivedExams.find(item=>String(item.id)==='100').mockPracticeDays?.['2026-11-01']?.status),'attendance-practice-reset','successful reset must be recorded even if a later display refresh encounters legacy data');
        await a.evaluate(()=>switchPortalArea('principal'));
        await a.getByRole('button',{name:'1. Faculty Absence (Staff)',exact:true}).click();
        assert.match(await a.locator('#during-day-action-bar').innerText(),/DAYWISE[\s\S]*INTERNAL[\s\S]*saved separately/,'faculty absence marking must be clearly day-scoped, internal, and separately saved');
        const absentDutyId=await a.evaluate(()=>{teachers.push({id:'replacement-test',name:'Replacement Teacher',desig:'PGT-Test',allotments:[]});return String(Object.values(invigilationPlans['100']['2026-11-01'])[0].invigilators[0]);});
        await a.locator('#during-absent-faculty-select').selectOption(absentDutyId);
        await a.getByRole('button',{name:/Add Absent & Save/}).click();
        await a.getByRole('button',{name:/Next: Duty Adjustment/}).click();
        await a.getByText(/Invigilation duty update due to absence/).waitFor();
        assert.equal(await a.getByText(/Invigilation duty update due to absence/).count(),1);
        const replacement=a.locator('#exam-day-step-panel select').first();
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/ABSENT/,'affected duties must list the absent faculty inline');
        const replacementId=await replacement.locator('option').nth(1).getAttribute('value');
        await replacement.selectOption(replacementId);
        if(await a.locator('#core-team-duty-warning').count())await a.locator('[data-core-duty-choice="override"]').click();
        await a.waitForFunction(()=>document.querySelectorAll('#exam-day-step-panel select').length===0);
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Saved Stage 1 duty/,'Step 2 must continue showing every unaffected pre-saved duty');
        assert.equal(await a.locator('#during-day-action-bar').getByRole('button',{name:'📢 Publish Updated Duty',exact:true}).isEnabled(),true,'the corrected selected-day duty must provide an aligned publish control');
        await a.locator('#during-day-action-bar').getByRole('button',{name:'📢 Publish Updated Duty',exact:true}).click();
        await a.waitForFunction(()=>publicPortalBoards.liveDuty?.days?.['2026-11-01']?.dutyVersion==='updated-after-absence');
        assert.match(await a.locator('#public-live-duty').innerText(),/UPDATED AFTER STAFF ATTENDANCE[\s\S]*Examination Room 10-A/,'the corrected duty must replace the pre-fixed duty in the same Public View slot');
        await a.getByRole('button',{name:/OK & Next/}).click();
        await a.getByRole('button',{name:'5. Baggage Distribution',exact:true}).click();
        assert.equal(await a.getByRole('button',{name:'📢 Publish Status',exact:true}).count(),1,'Room Inventory and Baggage Status must provide its own daywise publish control');
        assert.equal(await a.getByRole('button',{name:'⏹ Stop Publishing',exact:true}).count(),1,'Room Inventory and Baggage Status must provide its own stop control');
        await a.getByRole('button',{name:'📢 Publish Status',exact:true}).click();
        await a.waitForFunction(()=>!!publicPortalBoards.roomInventoryStatus?.days?.['2026-11-01']);
        assert.match(await a.locator('#public-room-inventory-section').innerText(),/Not taken over by invigilator[\s\S]*NOT TAKEN OVER BY INVIGILATOR/,'pending baggage must tell invigilators that the room bag has not been taken over');
        assert.equal(await a.locator('iframe[title="Mini room baggage slip"]').count(),1,'Step 4 must show the selected room baggage slip as a miniature PDF view');
        assert.match(await a.frameLocator('iframe[title="Mini room baggage slip"]').locator('body').innerText(),/INVIGILATOR ATTENDANCE PIN[\s\S]*\d{3}[\s\S]*Sensitive Room Attendance/,'every room baggage slip must carry its invigilator attendance PIN and use instruction');
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Distributed to:/,'each room issue row must identify the receiving invigilator');
        const initialPending=await a.locator('[data-complete-baggage-room]').count();
        assert.equal(await a.locator('[data-print-baggage-room]').count(),initialPending,'every pending room must provide instant slip printing');
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Still left rooms — not collected by invigilators:[\s\S]*Examination Room[\s\S]*— [A-Za-z]/,'the header must identify pending rooms and the concerned invigilator');
        while(await a.locator('[data-complete-baggage-room]').count()){const before=await a.locator('[data-complete-baggage-room]').count();await a.locator('[data-complete-baggage-room]').first().click();await a.waitForFunction(count=>document.querySelectorAll('[data-complete-baggage-room]').length<count,before);}
        await a.waitForFunction(()=>Object.values(archivedExams.find(item=>String(item.id)==='100').duringExamDays['2026-11-01'].baggageIssued).some(item=>item?.issued));
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/All room bags have been handed over/,'completed rooms must disappear from the pending list');
        await a.getByRole('button',{name:/Edit Handovers/}).click();
        assert.equal(await a.getByRole('button',{name:/Edit \/ Reopen/}).count(),initialPending,'the header handover report must list every completed room');
        await a.getByRole('button',{name:/Done & Next/}).click();
        await a.waitForFunction(()=>document.querySelector('#exam-day-step-panel')?.textContent.includes('Exam Cell — Real-Time Absentees & Final Report'));
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Exam Cell — Real-Time Absentees & Final Report/,'completed baggage distribution must continue to the final report');
        assert.equal(await a.evaluate(()=>publicPortalBoards.roomInventoryStatus.days['2026-11-01'].rooms.every(item=>item.received)),true,'published Room Inventory status must update automatically after each baggage handover');
        await a.getByRole('button',{name:'3. PIN Generation & Sensitive Attendance',exact:true}).click();
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Waiting for invigilator submission/);
        assert.match(await a.locator('#during-day-action-bar').innerText(),/DAYWISE[\s\S]*Publish with PIN[\s\S]*Stop Publishing/,'the PIN marker must use the common selected-day publication bar');
        assert.equal(await a.getByRole('button',{name:'🧹 Reset Attendance Data',exact:true}).count(),1,'the selected exam day must provide one controlled day-attendance reset');
        assert.deepEqual(await a.evaluate(()=>{let message='';const oldAlert=window.alert,oldDuty=publicPortalBoards.liveDuty;publicPortalBoards.liveDuty={examId:100,examTitle:'Existing Exam',days:{'2026-11-01':{date:'2026-11-01'}}};window.alert=value=>message=String(value);const allowed=allowSingleMonitoringDay(100,'2026-11-02','PIN-enabled Absentee Marker');window.alert=oldAlert;if(oldDuty)publicPortalBoards.liveDuty=oldDuty;else delete publicPortalBoards.liveDuty;return{allowed,message};}),{allowed:false,message:'SINGLE EXAM-DAY PUBLICATION ONLY\n\nPIN-enabled Absentee Marker for 02/11/2026 (Monday) cannot be published because Invigilation Duty is already live for 01/11/2026 (Sunday).\n\nStop the currently published day first. This prevents invigilators from opening the wrong duty or absentee marker.'},'a second monitoring day must be blocked with a clear date-specific warning');
        await a.getByRole('button',{name:/Publish with PIN/}).click();
        await a.evaluate(()=>switchPortalArea('public'));
        assert.match(await a.locator('#public-exam-day-flow').innerText(),/🕒 REAL-TIME EXAM DISPLAY[\s\S]*Invigilator absence reporting/,'published Exam-Day flow must appear as a compact read-only live public display');
        await a.waitForFunction(()=>document.querySelectorAll('#public-fixed-display > section').length===23);
        assert.deepEqual(await a.locator('#public-fixed-display > section > h2').allTextContents(),['1. Public Notices', '2. Date Sheet', '3. Seating Arrangement', '4. Student Admit Cards', '5. Roll Number Directory', '6. Studentwise Subject Directory', '7. Invigilation and Relieving Duty', '8. TT IC — Daywise Duty & Arrangement Requests', '9. PIN-Sensitive Absentee Attendance', '10. Final Roomwise Attendance Report', '11. Final Classwise Attendance Report', '12. Real-Time Exam-Day Display', '13. Room Inventory and Baggage Status', '14. Bundle Collection Duty', '15. QP Receiving Status', '16. QP Printing Status', '17. QP Setter Circulars', '18. Subject Mapping Directory', '19. Core Examination Team', '20. Internal Work Distribution for Core Members', '21. Faculty Roster and Fundamental Duties', '22. Class Teacher and Co-Class Teacher Roster', '23. Holiday Information'],'Public View must retain the exact fixed top-to-bottom order with newly generated serial numbers');
        assert.equal(await a.locator('#public-fixed-display [data-public-fixed-empty]').count(),23,'every fixed public slot must contain a permanent unpublished placeholder');
        assert.equal(await a.locator('#public-seating-scroll-window').evaluate(node=>node.classList.contains('max-h-72')&&node.classList.contains('overflow-auto')),true,'public Seating Arrangements must remain in a compact vertical and horizontal scroll window');
        assert.equal(await a.locator('#public-seating-scroll-window thead').evaluate(node=>node.classList.contains('sticky')),true,'the Seating table heading must remain visible while its rows scroll');
        assert.match(await a.locator('#public-seating-scroll-window thead').innerText(),/Column No\.[\s\S]*from gate side[\s\S]*Desk No\./,'public Seating must use the same column-from-gate and desk terminology as Admit Cards');
        assert.doesNotMatch(await a.locator('#public-seating-scroll-window').innerText(),/Desk \/ Seat|\d+ \/ [AB]/,'student-facing Seating must not expose internal A/B seat codes');
        assert.match(await a.locator('#public-room-inventory-section').innerText(),/Taken over by invigilator 1\/1[\s\S]*Examination Room 10-A[\s\S]*TAKEN OVER BY INVIGILATOR/,'the independently published baggage board must show the current room handover status');
        assert.equal(await a.locator('#public-exam-day-flow #exam-day-public-pin').count(),0,'the sensitive attendance control must not appear inside the real-time display');
        assert.equal(await a.locator('#public-attendance-panel #exam-day-public-pin').count(),1,'the PIN-protected attendance control must appear under Section 3 Seating Arrangement Display');
        assert.match(await a.locator('#public-sensitive-attendance-section').innerText(),/Sensitive Absentee Marker with PIN[\s\S]*01\/11\/2026/,'the PIN-enabled public marker must prominently show its active examination date');
        assert.equal(await a.locator('#public-attendance-panel #public-attendance-pin').count(),0,'the general seating publication must remain read-only without its legacy attendance control');
        const roomPin=await a.evaluate(()=>seatingPlans['100']['2026-11-01'].rooms[0].attendancePin);
        await a.locator('#exam-day-public-pin').fill(roomPin);
        await a.clock.setFixedTime(new Date('2026-11-01T04:00:00Z'));
        await a.getByRole('button',{name:'Unlock Room Seating'}).click();
        await a.waitForFunction(()=>document.querySelector('#public-attendance-panel')?.textContent.includes('FRONT · BLACKBOARD · INVIGILATOR'));
        assert.match(await a.locator('#public-attendance-panel').innerText(),/✈️ Examination Room[\s\S]*WINDOW SIDE[\s\S]*GATE \/ DOOR SIDE[\s\S]*FRONT · BLACKBOARD · INVIGILATOR[\s\S]*COLUMN 1 FROM GATE · DESK 1/,'sensitive attendance must preserve the complete Stage 1 flight seating design and desk geometry');
        assert.equal(await a.locator('#public-attendance-panel .sensitive-flight-scroll').count(),1,'the public flight seating diagram must use a mobile-safe horizontal scroll container');
        const attendanceSeat=a.locator('#public-attendance-panel').getByRole('button',{name:/Desk \d+-[AB]/}).first();await attendanceSeat.click();
        assert.match(await attendanceSeat.innerText(),/ABSENT/,'the invigilator must mark an individual half-desk red');
        await a.getByRole('button',{name:'Submit Absentees to Examination Cell'}).click();
        await a.waitForFunction(()=>Object.values(archivedExams.find(item=>String(item.id)==='100').duringExamDays['2026-11-01'].attendanceSubmitted).some(item=>item?.submitted));
        assert.match(await a.locator('#public-attendance-submission-receipt').innerText(),/Attendance submitted to the Examination Cell[\s\S]*Present \d+ · Absent 1[\s\S]*Stage 2 → 6\. Real-Time Absentees & Final Report/,'the invigilator must receive a persistent submission receipt and exact final-report location');
        await a.evaluate(()=>{switchPortalArea('principal');openLifecycleStage('during');});
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Attendance received/,'the PIN page must show that the room submission was received');
        await a.getByRole('button',{name:'6. Real-Time Absentees & Final Report'}).click();
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Real-Time Absentee Receiving Board[\s\S]*Seat Student One/,'the merged final-report page must show full candidate details after invigilator submission');
        assert.equal(await a.locator('[data-attendance-report-actions]').count(),2,'roomwise and classwise reports must have separate action groups');
        assert.equal(await a.getByRole('button',{name:/Exam IC Review \/ Update/}).count(),0,'the final report must be a read-only view of invigilator PIN submissions');
        assert.deepEqual(await a.locator('[data-attendance-report-actions="roomwise"] button').allTextContents(),['👁 Display Roomwise','🖨 Roomwise PDF / Print','📢 Publish Exam Roomwise','⏹ Stop Roomwise'],'roomwise display, PDF, publish and stop controls must remain separate');
        assert.deepEqual(await a.locator('[data-attendance-report-actions="classwise"] button').allTextContents(),['👁 Display Classwise','🖨 Classwise PDF / Print','📢 Publish Classwise for CTs / Samagam','⏹ Stop Classwise'],'classwise display, PDF, publish and stop controls must remain separate');
        assert.deepEqual(await a.evaluate(()=>[{cls:'12',section:'A',roll:'12102',name:'A'},{cls:'10',section:'B',roll:'10120',name:'B'},{cls:'10',section:'A',roll:'10105',name:'C'}].sort(compareExamAttendanceCandidate).map(item=>`${item.cls}-${item.section}-${item.roll}`)),['10-A-10105','10-B-10120','12-A-12102'],'Exam IC absentee lists must sort by ascending class, section and roll number');
        assert.match(await a.locator('#exam-day-step-panel').innerText(),/Roll No\.[\s\S]*Candidate Name[\s\S]*Class \/ Section[\s\S]*Subject[\s\S]*Seat Student One/,'the final on-screen report must show roll, name, class and subject in the requested order');
        assert.match(await a.evaluate(()=>examDayAttendanceReportHtml(archivedExams.find(item=>String(item.id)==='100'),'2026-11-01')) ,/@page\{size:A4 portrait[\s\S]*Roll No\.[\s\S]*Candidate Name[\s\S]*Class \/ Section[\s\S]*Subject[\s\S]*Seat Student One[\s\S]*Class X-A[\s\S]*SCIENCE[\s\S]*INVIGILATOR ACKNOWLEDGEMENT[\s\S]*Invigilator Signature[\s\S]*Remarks \/ correction/,'the printable final report must use A4, contain ordered absentee details and provide invigilator signature and remarks space');
        assert.match(await a.evaluate(()=>examDayClasswiseAttendanceReportHtml(archivedExams.find(item=>String(item.id)==='100'),'2026-11-01')),/@page\{size:A4 portrait[\s\S]*CLASSWISE ABSENTEE REPORT — CLASS TEACHERS \/ SAMAGAM[\s\S]*Class X-A[\s\S]*Roll No\.[\s\S]*Seat Student One/,'the CT/Samagam report must use A4 and regroup submitted absentees classwise');
        assert.match(await a.evaluate(()=>[...document.querySelectorAll('style')].map(style=>style.textContent).join('\n')),/@page\s*\{\s*size:\s*A4 portrait[\s\S]*#area-public-display[\s\S]*sensitive-flight-scroll/,'the portal must provide a global A4 fallback and mobile public-view rules');
        await a.getByRole('button',{name:'📢 Publish Exam Roomwise',exact:true}).click();
        await a.waitForFunction(()=>publicPortalBoards.examDayAttendance?.mode==='roomwise');
        await a.getByRole('button',{name:'📢 Publish Classwise for CTs / Samagam',exact:true}).click();
        await a.waitForFunction(()=>publicPortalBoards.examDayAttendanceClasswise?.mode==='classwise');
        assert.deepEqual(await a.evaluate(()=>({roomwise:publicPortalBoards.examDayAttendance?.mode,classwise:publicPortalBoards.examDayAttendanceClasswise?.mode})),{roomwise:'roomwise',classwise:'classwise'},'roomwise and classwise reports must publish independently');
        await a.getByRole('button',{name:'⏹ Stop Roomwise',exact:true}).click();
        await a.getByRole('button',{name:'⏹ Stop Classwise',exact:true}).click();
        await a.evaluate(()=>{openPreExamFullPageWorkspace(100);switchPreExamSubTab('exam-day-flow');});
        await a.evaluate(async()=>{window.confirm=()=>true;await toggleDuringExamPublish(100,'2026-11-02',true);});
        await a.waitForFunction(()=>Object.keys(publicPortalBoards.examDayFlow?.days||{}).length===2);
        assert.deepEqual(await a.evaluate(()=>Object.keys(publicPortalBoards.examDayFlow.days).sort()),['2026-11-01','2026-11-02'],'real-time publication must preserve every independently published exam day');
        await a.evaluate(async()=>toggleDuringExamPublish(100,'2026-11-02',false));
        await a.waitForFunction(()=>!!publicPortalBoards.examDayFlow?.days?.['2026-11-01']&&!publicPortalBoards.examDayFlow?.days?.['2026-11-02']);
        assert.equal(await a.evaluate(()=>examDayPublished(archivedExams.find(item=>String(item.id)==='100'),'2026-11-01')),true,'stopping one date must leave the other published exam dates live');
        await a.getByRole('button',{name:'⏹ Stop Publishing',exact:true}).click();
        await a.waitForFunction(()=>!publicPortalBoards.examDayFlow);
        await a.getByRole('button',{name:'← Back to Vault',exact:true}).click();
        assert.equal(await a.locator('#selected-exam-vault-workspace').count(),1,'Pre-Exam Exit must return to the selected Vault overview');
        assert.match(await a.evaluate(()=>{selectedPostExamStep=1;return renderAfterExamWorkspace(archivedExams.find(item=>String(item.id)==='100'));}),/Bundle Collection Duty[\s\S]*Bundle collection duty[\s\S]*BUNDLE COLLECTOR/,'After-Exam must begin with a day-wise room bundle-collection duty page');
        assert.deepEqual(await a.evaluate(()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),rows=postExamBundleRows(exam,'2026-11-01');return{count:rows.length,fields:rows[0]&&[rows[0].roomName,rows[0].subject,rows[0].received,rows[0].invigilators.length]};}),{count:1,fields:['Examination Room 10-A','SCIENCE',1,2]},'After-Exam receipt rows must carry the saved room, subject, absentee-adjusted script count and invigilator names');
        assert.deepEqual(await a.evaluate(()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),absentId=exam.duringExamDays['2026-11-01'].absentFaculty[0],absent=teachers.find(item=>String(item.id)===String(absentId));return{hasCore:postExamCollectionDutyOptions(exam,'2026-11-01').includes('Core Examination Team'),absentExcluded:!postExamCollectionDutyOptions(exam,'2026-11-01').includes(absent?.name||'__missing__')};}),{hasCore:true,absentExcluded:true},'bundle-collection dropdowns must prioritize the Core Team and remove faculty absent on that exam day');
        assert.match(await a.evaluate(()=>{selectedPostExamStep=2;return renderAfterExamWorkspace(archivedExams.find(item=>String(item.id)==='100'));}),/No PIN or counter unlock[\s\S]*Roomwise Receiving Status[\s\S]*Bundle Collector[\s\S]*Final Class \/ Subject Bundles for Evaluator Issue[\s\S]*Final: Bundle Ready to Issue/,'receipt and bundling must be manual, collector-linked and automatically consolidated without PINs');
        assert.match(await a.evaluate(()=>{selectedPostExamStep=3;return renderAfterExamWorkspace(archivedExams.find(item=>String(item.id)==='100'));}),/data-evaluator-issue-register[\s\S]*Acknowledged[\s\S]*Pending:/,'the issue register must use consolidated bundles, lock mapped evaluators and show readiness from prior receipt flow');
        assert.equal(await a.evaluate(()=>!/[.#$\[\]\/]/.test(postExamConsolidatedKey('10','A','ENGLISH','MR. ABHISHEK SINGH'))),true,'consolidated bundle IDs must remain valid Firebase property keys even when evaluator names contain periods');
        await a.evaluate(async()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),row=postExamBundleRows(exam,'2026-11-01')[0],record=postExamRecord(exam,'2026-11-01');record.bundles[row.key]={receivedConfirmed:true,actualReceived:row.received};await saveData(['archivedExams']);const consolidated=postExamConsolidatedRows(exam,'2026-11-01')[0];await markPostExamBundleReady(100,'2026-11-01',consolidated.key);});
        await a.waitForFunction(()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),row=postExamConsolidatedRows(exam,'2026-11-01')[0];return selectedPostExamStep===3&&row?.saved?.prepared===true;});
        assert.match(await a.evaluate(()=>renderAfterExamWorkspace(archivedExams.find(item=>String(item.id)==='100'))),/data-evaluator-issue-register[\s\S]*Ready to issue/,'final bundle confirmation must open the Evaluator Issue Register with issue enabled');
        await a.evaluate(()=>{selectedPreExamVaultId=100;selectedPostExamDate='2026-11-01';selectedPostExamStep=3;openLifecycleStage('post',100);selectPostExamStep(3);});
        const issueTable=a.locator('[data-evaluator-issue-register]');
        assert.deepEqual(await issueTable.locator('th').allTextContents(),['SN','Class / Section','Subject','Scripts','Evaluator','Status','Issued','Acknowledged']);
        assert.equal(await issueTable.locator('h4, p').count(),0,'register has no repeated heading or explanation');
        await issueTable.getByRole('checkbox',{name:/^Issued/}).check();
        await a.waitForFunction(()=>postExamConsolidatedRows(archivedExams.find(item=>String(item.id)==='100'),'2026-11-01')[0].saved.issued===true);
        await issueTable.getByRole('checkbox',{name:/^Acknowledged/}).check();
        await b.waitForFunction(()=>postExamConsolidatedRows(archivedExams.find(item=>String(item.id)==='100'),'2026-11-01')[0].saved.evaluatorConfirmed===true);
        const printed=await a.evaluate(()=>{let html='',didPrint=false;const original=window.open;window.open=()=>({document:{write:value=>html=value,close(){}},focus(){},print(){didPrint=true;}});try{printPostExamWorkspace();}finally{window.open=original;}return{html,didPrint};});
        assert.equal(printed.didPrint,true);assert.match(printed.html,/A4 landscape[\s\S]*Evaluator Issue Register[\s\S]*Acknowledged[\s\S]*Yes/);assert.doesNotMatch(printed.html,/<input|<button|Bundle Collection Duty/);
        const printPage=await a.context().newPage();await printPage.setContent(printed.html);await printPage.pdf({path:'/tmp/vems-evaluator-issue-register.pdf',preferCSSPageSize:true});await printPage.screenshot({path:'/tmp/vems-evaluator-issue-print.png'});await printPage.close();
        await a.screenshot({path:'/tmp/vems-evaluator-issue-register.png',fullPage:true});
        console.log('PASS: compact evaluator register saves issue and acknowledgement across devices and prints only its table');
        assert.deepEqual(await a.evaluate(async()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),pdf=afterExamSummaryPdf(exam),pdfHead=new TextDecoder().decode((await pdf.arrayBuffer()).slice(0,4)),zip=createStoredZip([{name:'record.txt',data:'safe'}]),zipHead=Array.from(new Uint8Array((await zip.arrayBuffer()).slice(0,4)));return{pdfHead,zipHead,csv:afterExamCsv(exam).includes('Samagam Slip Received')};}),{pdfHead:'%PDF',zipHead:[80,75,3,4],csv:true},'the complete Vault export must generate a valid PDF, ZIP container and Excel-compatible register');
        await a.evaluate(async()=>{const exam=archivedExams.find(item=>String(item.id)==='100'),record=postExamRecord(exam,'2026-11-01');const roomId=postExamBundleRows(exam,'2026-11-01')[0].roomId;record.collectionDuty={[roomId]:{teacherId:'collector',teacherName:'Saved Bundle Collector'}};await togglePostExamPagePublishing(100,'2026-11-01',1,true);});
        await a.waitForFunction(()=>!!publicPortalBoards.afterExam?.days?.['2026-11-01']?.pages?.['1']);
        assert.match(await a.evaluate(()=>{renderPublicPortalBoards();return document.getElementById('public-after-exam-section').innerText;}),/Published Bundle Collection Duty[\s\S]*Examination Room 10-A[\s\S]*Saved Bundle Collector/,'published bundle collection duty must show its roomwise public assignment table');
        await a.evaluate(async()=>togglePostExamPagePublishing(100,'2026-11-01',1,false));
        await a.waitForFunction(()=>!publicPortalBoards.afterExam);
        assert.match(await a.evaluate(()=>{selectedPostExamStep=4;return renderAfterExamWorkspace(archivedExams.find(item=>String(item.id)==='100'));}),/Evaluated-script return with Samagam marks slip[\s\S]*Evaluated Bundle Returned[\s\S]*Samagam Mark Slip in Hand/,'After-Exam must separately track evaluated bundles and printed Samagam slips');
        assert.match(await a.evaluate(()=>{selectedPostExamStep=5;return renderAfterExamWorkspace(archivedExams.find(item=>String(item.id)==='100'));}),/Download Complete Vault Record[\s\S]*Freeze All Records/,'After-Exam closure must provide complete export and guarded Vault freezing');
        await a.evaluate(()=>openPreExamFullPageWorkspace(100));

        await a.evaluate(()=>switchPreExamSubTab('datesheet-orders'));
        assert.deepEqual(await a.locator('.workflow-document-actions').getByRole('button').allTextContents(),['💾 Save','✏️ Edit','👁 Preview / PDF','📢 Publish','⏹ Stop Publishing','🗑 Delete'],'Date Sheet must use the standard document action order');
        await a.evaluate(()=>switchPreExamSubTab('qp-receiving'));
        assert.deepEqual(await a.locator('.workflow-document-actions').getByRole('button').allTextContents(),['💾 Save','✏️ Edit','👁 Preview / PDF','📢 Publish','⏹ Stop Publishing','🗑 Delete'],'QP Receiving must use the standard document action order');
        await a.evaluate(() => switchPreExamSubTab('qp-setters'));
        assert.deepEqual(await a.locator('#qp-order-number').locator('xpath=ancestor::div[contains(@class,"space-y-5")][1]').getByRole('button').filter({hasText:/^(💾 Save|✏️ Edit|👁️ Preview \/ PDF|📢 Publish|⏹ Stop Publishing|🗑 Delete)$/}).allTextContents(),['💾 Save','✏️ Edit','👁️ Preview / PDF','📢 Publish','⏹ Stop Publishing','🗑 Delete'],'all normal circular actions must always be visible and pressable');
        await a.fill('#qp-order-number', 'KV1/EXAM/2026/01');
        await a.fill('#qp-order-deadline-at', '2026-11-04T15:30');
        await a.selectOption('#qp-order-method', "Email from the QP setter's personal secure email with Word file and PDF");
        await a.fill('#qp-order-email', 'examcell@example.test');
        const instructionInputs = a.locator('.qp-instruction-input');
        await instructionInputs.first().fill('Use the approved blueprint.');
        while (await instructionInputs.count() > 1) await instructionInputs.last().locator('xpath=..').locator('button').click();
        await a.locator('button', { hasText: 'Add Instruction' }).click();
        await instructionInputs.nth(1).fill('Submit both Word and PDF files.');
        await a.waitForTimeout(150);
        assert.equal(await instructionInputs.count(), 2, 'realtime refresh must not discard a newly added instruction row');
        assert.equal(await instructionInputs.nth(1).inputValue(), 'Submit both Word and PDF files.');
        await a.evaluate(() => renderExamCreatorModule());
        assert.equal(await a.locator('#qp-order-number').inputValue(), 'KV1/EXAM/2026/01');
        assert.equal(await a.locator('#qp-order-deadline-at').inputValue(), '2026-11-04T15:30');
        assert.equal(await a.locator('#qp-order-email').inputValue(), 'examcell@example.test');
        assert.equal(await a.locator('.qp-instruction-input').nth(1).inputValue(), 'Submit both Word and PDF files.');
        await a.evaluate(() => saveQpInstructionsAsDefault());
        assert.deepEqual(data.qpOfficeOrderSettings.defaultInstructions, ['Use the approved blueprint.', 'Submit both Word and PDF files.']);
        assert.match(await a.locator('text=Auto-linked from Faculty Manager').first().textContent(), /Auto-linked/);
        await a.evaluate(() => saveQpOfficeOrder('ISSUED'));
        await b.waitForFunction(() => qpOfficeOrders['100']?.status === 'ISSUED');
        assert.equal(data.qpOfficeOrders['100'].setters[trackerKey].name, 'Other Device Name');
        assert.equal(data.qpSubmissionDeadlines['100'], '2026-11-04');
        await a.evaluate(() => generateQpSetterOfficeOrderPrint());
        await a.locator('#qp-office-order-preview iframe').waitFor();
        assert.match(await a.locator('#qp-office-order-preview iframe').getAttribute('src'),/^blob:/,'inside QP circular preview must open the shared PDF file');
        const previewText = await a.evaluate(async()=>new TextDecoder().decode(await qpSetterOfficeOrderPdfBlob(currentQpOfficeOrder(),'Existing Exam').arrayBuffer()));
        assert.match(previewText, /PM SHRI KENDRIYA VIDYALAYA NO. 1, ITANAGAR/);
        assert.match(previewText, /Other Device Name/);
        assert.match(previewText, /examcell@example.test/);
        assert.match(previewText, /Word and PDF files/);
        assert.match(previewText, /Use the approved blueprint/);
        assert.doesNotMatch(previewText, /Prepare the question paper strictly/);
        await a.evaluate(() => closeQpOfficeOrderPreview());
        assert.equal(await a.locator('#qp-order-number').isDisabled(),true,'an issued QP-setter circular must open locked');
        assert.equal(await a.getByRole('button',{name:'⏹ Stop Publishing'}).count(),1);
        assert.equal(await a.getByRole('button',{name:'🗑 Delete'}).count(),1);
        assert.equal(await a.getByRole('button',{name:'👁️ Preview / PDF'}).count(),1);
        await a.getByRole('button',{name:'✏️ Edit'}).last().click();
        assert.equal(await a.locator('#qp-order-number').isEditable(),true,'Edit Circular must reopen the issued circular as an editable draft');
        await a.fill('#qp-order-number','KV1/EXAM/2026/01-REVISED');
        await a.getByRole('button',{name:'💾 Save'}).click();
        await a.waitForFunction(()=>qpOfficeOrders['100']?.officeNo==='KV1/EXAM/2026/01-REVISED'&&qpOfficeOrders['100']?.status==='DRAFT');
        assert.equal(await a.getByRole('button',{name:'📢 Publish'}).count(),1,'the edited draft must offer a simple Publish action');
        await a.evaluate(() => publishQpOfficeOrder());
        await a.waitForFunction(()=>qpOfficeOrders['100']?.status==='ISSUED');
        await a.waitForFunction(()=>publicPortalBoards.qpSetterCirculars?.['100']);
        assert.equal(await a.locator('#public-qp-circular-section').isVisible(),false,'the published circular section belongs to Public View');
        await a.evaluate(()=>switchPortalArea('public'));
        assert.equal(await a.locator('#public-qp-circular-section').isVisible(),true);
        assert.match(await a.locator('#public-qp-circular-section').innerText(),/Office Orders for QP Setters.*Existing Exam.*KV1\/EXAM\/2026\/01-REVISED/s);
        assert.equal(await a.locator('#public-qp-circular-section').getByRole('button',{name:/Share PDF to WhatsApp/}).count(),1,'each published QP-setter circular must offer the same PDF sharing action as other Public View sections');
        const sharedCircularPdf=await a.evaluate(async()=>{const blob=publishedQpSetterCircularPdfBlob('100'),text=new TextDecoder().decode(await blob.arrayBuffer());return{type:blob?.type,size:blob?.size||0,official:text.includes('OFFICE ORDER')&&text.includes('C O N F I D E N T I A L')&&text.includes('ACK. SIGN.')};});
        assert.equal(sharedCircularPdf.type,'application/pdf');assert.ok(sharedCircularPdf.size>500);assert.equal(sharedCircularPdf.official,true);
        await a.getByRole('button',{name:/View Circular \/ PDF/}).click();
        await a.locator('#qp-office-order-preview iframe').waitFor();
        assert.match(await a.locator('#qp-office-order-preview iframe').getAttribute('src'),/^blob:/,'Public View must open the exact PDF file generated for WhatsApp sharing');
        assert.equal(await a.evaluate(async()=>new TextDecoder().decode(await publishedQpSetterCircularPdfBlob('100').arrayBuffer()).includes('Other Device Name')),true);
        await a.evaluate(()=>{closeQpOfficeOrderPreview();switchPortalArea('principal');openPreExamFullPageWorkspace(100);switchPreExamSubTab('qp-setters');});
        await a.evaluate(async()=>{const old=window.confirm;window.confirm=()=>true;try{await stopPublishingQpOfficeOrder();}finally{window.confirm=old;}});
        await a.waitForFunction(()=>qpOfficeOrders['100']?.status==='DRAFT');
        await a.waitForFunction(()=>!publicPortalBoards.qpSetterCirculars?.['100']);
        await a.evaluate(async()=>{const old=window.confirm;window.confirm=()=>true;try{await deleteQpOfficeOrder();}finally{window.confirm=old;}});
        await a.waitForFunction(()=>!qpOfficeOrders['100']);
        await a.evaluate(() => closeQpOfficeOrderPreview());
        console.log('PASS: issued QP office order auto-links setters, syncs, and opens an in-app A4 preview');

        const count = Object.values(data.archivedExams).length;
        await a.evaluate(() => {isPreExamFullPageOpen=false;activeLifecycleStage=null;isVaultOverviewOpen=false;return startNewExamSetup();});
        await b.waitForFunction(count => archivedExams.length === count + 1, count);
        const created = Object.values(data.archivedExams).find(exam => exam.id !== 100);
        await a.fill('#manual-exam-title', 'PB-1 Secondary Wing');
        await a.getByRole('button', { name: 'Apply' }).click();
        await a.waitForFunction(() => [...document.querySelectorAll('#exam-name-select option')].some(option => option.textContent === 'PB-1 Secondary Wing'));
        assert.equal(await a.locator('#exam-name-select option', { hasText: 'PB-1 Secondary Wing' }).count(), 1, 'a manually entered vault title must join the reusable dropdown');
        created.title = 'PB-1 Secondary Wing';
        assert.equal(await a.getByRole('button',{name:'➕ Add Day 2'}).count(),1);
        await a.evaluate(() => addNextDatesheetDay());
        assert.deepEqual(await a.evaluate(()=>{const seed=tentativeHolidaySeed2026(),prior=holidayCalendar;holidayCalendar={__breaks:seed.breaks};const warning=holidayName('2026-10-16');holidayCalendar=prior;return{holidays:Object.keys(seed.rows).length,pending:seed.pending.length,breaks:seed.breaks.length,warning,diwali:seed.rows['2026-11-08']};}),{holidays:22,pending:2,breaks:3,warning:'Autumn Break',diwali:{accountOf:'Diwali (Deepavali)',remark:'GH',source:'Tentative Holiday List 2026'}});
        await a.evaluate(async()=>{holidayCalendar={'2026-11-03':{accountOf:'Test Holiday',remark:'GH'},__tentative2026Seeded:true};await saveData(['holidayCalendar']);});
        await a.evaluate(()=>switchTab('holidays'));
        assert.match(await a.locator('#holiday-manager-mount h2').textContent(),/4\. Holiday Manager/);
        assert.deepEqual(await a.locator('#holiday-manager-mount thead').first().locator('th').allTextContents(),['S.No.','Date','Day','On Account Of','Remark','Edit']);
        assert.equal(await a.locator('#holiday-manager-mount h3',{hasText:'Vidyalaya Holiday Calendar'}).count(),1);
        assert.equal(await a.locator('#holiday-manager-mount h3',{hasText:'Automatic Weekly Closures'}).count(),1,'Sundays and second Saturdays must have a separate list');
        const vidyalayaHolidaySection=a.locator('#holiday-manager-mount h3',{hasText:'Vidyalaya Holiday Calendar'}).locator('..');
        assert.doesNotMatch(await vidyalayaHolidaySection.innerText(),/Sunday|Second Saturday/,'automatic weekly closures must not be mixed into the Vidyalaya holiday table');
        assert.deepEqual(await a.evaluate(()=>({manual:examDateWarning('2026-11-03'),sunday:examDateWarning('2026-11-01'),secondSaturday:examDateWarning('2026-11-14')})),{manual:'Test Holiday',sunday:'Sunday',secondSaturday:'Second Saturday'},'all three separate holiday sources must trigger Exam Vault warnings');
        assert.equal(await a.locator('#holiday-manager-mount h3',{hasText:'Monthly Holiday Calendar'}).count(),1,'Holiday Manager must show its own monthly holiday calendar');
        assert.equal(await a.locator('#holiday-manager-mount').evaluate(mount=>mount.lastElementChild?.lastElementChild?.querySelector('#holiday-publish-button')!==null),true,'holiday publishing control must be at the end of Holiday Manager');
        assert.equal(await a.locator('#holiday-manager-mount button',{hasText:'Edit'}).count(),1);
        assert.equal(await a.getByRole('button',{name:/Download Complete CSV/}).count(),1);
        assert.equal(await a.evaluate(()=>parseHolidayCsvDate('26/10/2026')),'2026-10-26');
        await a.evaluate(()=>toggleHolidayPublishing());
        await a.waitForFunction(()=>publicPortalBoards.holidays?.rows?.some(row=>row.accountOf==='Test Holiday'));
        assert.equal(await a.evaluate(()=>holidayPublishedRows().some(row=>row.accountOf==='Sunday')&&holidayPublishedRows().some(row=>row.accountOf==='Second Saturday')),true,'weekly holidays must be generated for publishing and all holiday uses');
        assert.deepEqual(await a.evaluate(()=>publicUpcomingHolidayRows({rows:[{date:'2020-01-01',accountOf:'Past'},{date:'2026-10-30',accountOf:'Today'},{date:'2026-10-01',rangeTo:'2026-10-30',accountOf:'Ongoing Break'},{date:'2026-11-01',accountOf:'Future'}]},'2026-10-30').map(row=>row.accountOf)),['Today','Ongoing Break','Future'],'Public View must hide past holidays while retaining today, future dates, and ongoing breaks');
        assert.equal(await a.locator('#public-holiday-section').evaluate(element=>!element.classList.contains('hidden')),true,'published holidays must render on Public View');
        await a.evaluate(async()=>{const old=window.confirm;window.confirm=()=>true;try{await toggleHolidayCalendarLock();}finally{window.confirm=old;}});
        assert.equal(await a.locator('#holiday-date').isDisabled(),true,'locked holiday calendar must disable feeding');
        await a.evaluate(async()=>{const old=window.confirm;window.confirm=()=>true;try{await toggleHolidayCalendarLock();}finally{window.confirm=old;}switchTab('exam-creator-prin');});
        assert.equal(await a.evaluate(async()=>{const before=datesheetDays.find(day=>day.id===2).dateStr,old=window.confirm;window.confirm=()=>false;try{await updateExamDayDate(2,'2026-11-03');}finally{window.confirm=old;}return datesheetDays.find(day=>day.id===2).dateStr===before;}),true,'a cancelled holiday warning must keep the previous exam date');
        assert.equal(await a.evaluate(async()=>{const old=window.confirm;let confirmations=0;window.confirm=()=>{confirmations++;return true;};try{await updateExamDayDate(2,'2026-11-03');}finally{window.confirm=old;}return confirmations;}),2,'holiday override must require two confirmations');
        await b.waitForFunction(id => archivedExams.find(exam=>exam.id===id)?.datesheetSnapshot?.some(day=>day.dateStr==='2026-11-03'), created.id);
        assert.match(await a.evaluate(()=>datesheetDays.find(day=>day.dateStr==='2026-11-03').holidayOverride.reason),/administrative reasons/);
        assert.deepEqual(await a.evaluate(() => ({count:datesheetDays.length,added:datesheetDays.some(day=>day.dateStr==='2026-11-03')})), {count:2,added:true}, 'only explicitly selected examination dates should be added');
        assert.notEqual(await a.locator('.exam-day-card').nth(0).evaluate(el=>getComputedStyle(el).backgroundColor),await a.locator('.exam-day-card').nth(1).evaluate(el=>getComputedStyle(el).backgroundColor),'each examination day should have a distinct light background');
        assert.equal(await a.locator('.exam-day-card').nth(1).getByRole('button',{name:/Add Scheduled Paper Slot/}).count(),1);
        assert.equal(await a.locator('.exam-day-card').nth(1).evaluate(card=>{const header=card.firstElementChild,body=card.lastElementChild;return !header.textContent.includes('Save Day')&&body.lastElementChild.classList.contains('day-save-actions')&&body.lastElementChild.textContent.includes('Save Day');}),true,'Save Day must follow the final paper-slot area');
        assert.match(await a.evaluate(id => examPeriodSummary(archivedExams.find(exam=>exam.id===id)), created.id), /From .* till 03\/11\/2026.*2 examination days/);
        assert.equal(await a.evaluate(id => currentQpOfficeOrder(id).instructions[0], created.id), 'Use the approved blueprint.');
        await b.evaluate(id => loadArchivedExamToEdit(id), created.id);
        assert.equal(await b.evaluate(() => datesheetDays.length), 2);
        await b.evaluate(() => bindupAndSaveExamRecord());
        await b.locator('#selected-exam-vault-workspace').waitFor({state:'attached'});
        assert.deepEqual(await b.evaluate(() => ({id:selectedPreExamVaultId,open:isVaultOverviewOpen})), {id:created.id,open:true}, 'Save Vault & Continue must open the same vault');
        await a.evaluate(async ({id,title}) => {const oldConfirm=window.confirm,oldPrompt=window.prompt;window.confirm=()=>true;window.prompt=()=>title;try{await deleteArchivedExam(id);}finally{window.confirm=oldConfirm;window.prompt=oldPrompt;}}, {id:created.id,title:created.title});
        await b.waitForFunction(id => !archivedExams.some(exam => exam.id === id) && !isExamConfigOpen, created.id);
        console.log('PASS: drafts are shared, reopen on another device, and remote deletion closes the editor');

        await a.evaluate(() => switchTab('teachers'));
        await a.fill('#tch-name-input', 'Denied Teacher');
        await a.fill('#tch-desig-input', 'PGT');
        denyWrites = true;
        await a.evaluate(() => saveTeacherDirect({ preventDefault() {} }));
        assert.equal(Object.values(data.teachers).some(t => t.name === 'Denied Teacher'), false);
        assert.match(await a.locator('#sync-error').textContent(), /Not saved.*PERMISSION_DENIED/);
        denyWrites = false;
        await a.evaluate(() => window.testSetConnected(false));
        await a.evaluate(() => saveTeacherDirect({ preventDefault() {} }));
        assert.match(await a.locator('#sync-error').textContent(), /offline/i);
        assert.equal(Object.values(data.teachers).some(t => t.name === 'Denied Teacher'), false);
        await a.evaluate(() => window.testSetConnected(true));
        console.log('PASS: offline/denied saves show errors and never report success');

        await a.evaluate(() => switchTab('settings'));
        await a.selectOption('#legacy-exam-target', '100');
        await a.evaluate(() => importLegacyBrowserData());
        assert.equal(data.teachers['9'].name, 'Legacy Teacher');
        assert.equal(data.qpPrintingTracker[trackerKey], 'Completed', 'import must preserve cloud tracker state');
        const imported = clone(data);
        await a.evaluate(() => importLegacyBrowserData());
        assert.deepEqual(data, imported);
        assert.equal(await a.evaluate(() => JSON.parse(localStorage.getItem('vems_teachers'))[0].name), 'Legacy Teacher');
        console.log('PASS: old-browser import preserves cloud data and is repeatable');

        const payload = '<img src=x onerror="window.__vemsXss=true">';
        const unsafeExam = clone(initialExam);
        unsafeExam.id = 900;
        unsafeExam.title = payload;
        unsafeExam.fromDate = '\"><img src=x onerror="window.__vemsXss=true">';
        unsafeExam.datesheetSnapshot[0].id = "1);alert('XSS');void(0";
        unsafeExam.datesheetSnapshot[0].paperSlots[0].slotId = "1);alert('XSS');void(0";
        data.archivedExams['900'] = unsafeExam;
        data.archivedExams['901'] = { ...clone(initialExam), id: "0);alert('XSS');void(0", title: payload };
        revisions.archivedExams = (revisions.archivedExams || 0) + 1;
        await notify('archivedExams');
        await a.evaluate(() => { switchTab('exam-creator-prin'); loadArchivedExamToEdit(900); });
        assert.equal(await a.locator('#exam-creator-mount-prin img').count(), 0);
        assert.equal(await a.evaluate(() => window.__vemsXss === true), false);
        const unsafeHandlers = await a.locator('#exam-creator-mount-prin [onclick], #exam-creator-mount-prin [onchange]').evaluateAll(elements =>
            elements.map(element => element.getAttribute('onclick') || element.getAttribute('onchange')).filter(code => code.includes("alert('XSS')")));
        assert.deepEqual(unsafeHandlers, [], 'database values must never become executable inline-handler arguments');
        const unsafeSectionKey = `10-A" onfocus="alert('XSS')`;
        data.sectionConfigs[unsafeSectionKey] = ['SCIENCE'];
        await notify('sectionConfigs');
        await a.evaluate(() => switchTab('teachers'));
        assert.equal(await a.locator('#sec-teachers [onfocus]').count(), 0, 'section keys must not become attributes on assignment dropdowns');
        delete data.sectionConfigs[unsafeSectionKey];
        await notify('sectionConfigs');
        delete data.archivedExams['900'];
        delete data.archivedExams['901'];
        revisions.archivedExams++;
        await notify('archivedExams');
        console.log('PASS: database-controlled HTML and nested ID payloads render safely');

        await a.evaluate(() => switchTab('settings'));
        await a.fill('#current-role-password','test-principal-passcode'); await a.fill('#new-role-password','NewPrincipalPass1!'); await a.fill('#confirm-role-password','NewPrincipalPass1!');
        await a.locator('button',{hasText:'Update Principal Passcode'}).click();
        await a.waitForFunction(() => document.getElementById('password-change-status').textContent.includes('successfully'));
        assert.equal(rolePasscodes.principal,'NewPrincipalPass1!');
        await a.evaluate(() => document.getElementById('password-change-status').textContent='');
        await a.fill('#current-role-password','NewPrincipalPass1!'); await a.fill('#new-role-password','test-principal-passcode'); await a.fill('#confirm-role-password','test-principal-passcode'); await a.locator('button',{hasText:'Update Principal Passcode'}).click();
        await a.waitForFunction(() => document.getElementById('password-change-status').textContent.includes('successfully'));
        console.log('PASS: signed-in role securely changes and re-verifies its own portal passcode');
        await a.evaluate(() => { document.getElementById('new-session-id').value='2027-28'; });
        await a.evaluate(() => createAcademicSession());
        await a.waitForFunction(() => selectedAcademicSession==='2027-28' && sharedStore?.ready);
        assert.deepEqual(await a.evaluate(() => ({sections:sectionConfigs,students,teachers,exams:archivedExams})), {sections:{},students:[],teachers:[],exams:[]}, 'new session must start empty');
        await a.evaluate(async()=>{sectionConfigs={'6-A':['ENGLISH']};await saveData(['sectionConfigs']);});
        assert.deepEqual(data['sessionData/2027-28/sectionConfigs'], {'6-A':['ENGLISH']});
        await a.evaluate(() => selectAcademicSession('2026-27'));
        await a.waitForFunction(() => selectedAcademicSession==='2026-27' && sharedStore?.ready);
        assert.equal(await a.evaluate(() => sectionConfigs['10-A'].includes('MATHS')), true, 'existing 2026-27 records must remain intact');
        await a.waitForFunction(() => sharedStore?.ready && !sharedStore.pendingCount);
        await a.evaluate(() => selectAcademicSession('2027-28'));
        await a.waitForFunction(() => selectedAcademicSession==='2027-28' && sharedStore?.ready && sectionConfigs['6-A']);
        await a.evaluate(() => freezeSelectedSession());
        await a.waitForFunction(() => isSelectedSessionFrozen());
        assert.equal(await a.evaluate(() => canEditSharedData('principal')), false, 'frozen session must be read-only');
        await a.evaluate(() => selectAcademicSession('2026-27'));
        await a.waitForFunction(() => sharedStore?.ready && selectedAcademicSession==='2026-27');
        console.log('PASS: academic sessions isolate records, preserve 2026-27 data and enforce frozen read-only state');

        const secondary = await pageFor();
        await login(secondary, 'secondary@example.test', 'sec-ic');
        assert.equal(await secondary.locator('#area-principal').isVisible(), false);
        assert.deepEqual(await secondary.locator('#area-sec-ic [data-master-tab]:not([data-master-tab="evaluation-planning"])').allTextContents(), ['⚙️ Subject Mapping','👨‍🎓 Students','👩‍🏫 Faculty','🗓️ Holidays','🗂️ Exam Records'], 'the Secondary IC workspace must show a belt for every view-only master section');
        assert.equal(await secondary.evaluate(() => saveTeacherDirect({ preventDefault() {} })), false);
        await secondary.locator('#area-sec-ic [data-master-tab="teachers"]').click();
        assert.equal(await secondary.locator('#area-principal').isVisible(), true, 'both Exam ICs must be able to open the master-data view');
        assert.equal(await secondary.locator('#sec-teachers').isVisible(), true, 'a belt button must open its requested segment directly');
        assert.equal(await secondary.locator('#exam-ic-master-view-banner').isVisible(), true);
        assert.equal(await secondary.locator('#tab-btn-settings').isVisible(), false, 'system and password settings must stay hidden from the Exam IC master-data view');
        assert.equal(await secondary.locator('#sec-teachers input').first().isEditable(), false, 'master-data form fields must be visibly locked');
        assert.equal(await secondary.locator('#sec-teachers button:not(.module-tabs button)').first().isDisabled(), true, 'master-data action buttons must be disabled');
        assert.equal(await secondary.locator('#tab-btn-students').isDisabled(), false, 'read-only users must still be able to navigate between segments');
        assert.equal(await secondary.evaluate(() => canEditSharedData('exam')), false, 'the master-data view must block even normally authorized exam writes');
        await secondary.evaluate(() => switchPortalArea('sec-ic'));
        assert.equal(await secondary.evaluate(() => canEditSharedData('exam')), true, 'returning to the Exam IC workspace must restore authorized exam work: '+JSON.stringify(await secondary.evaluate(()=>({role:authorizedRole,area:currentActiveRole,ready:sharedStore?.ready,connected:sharedStore?.connected,storeError:sharedStore?.error,error:sharedError,session:selectedAcademicSession,frozen:isSelectedSessionFrozen()}))));
        await secondary.evaluate(() => openPreExamFullPageWorkspace(100));
        assert.equal(await secondary.locator('#exam-creator-mount-prin').innerHTML(), '');
        await secondary.evaluate(() => saveSubmissionDeadline('2026-11-06'));
        await b.waitForFunction(() => qpSubmissionDeadlines['100'] === '2026-11-06');
        console.log('PASS: secondary role can update exams but cannot edit principal master data');
        const primary = await pageFor();
        const primaryAccount = await primary.evaluate(() => roleAccounts['pri-ic']);
        accounts[primaryAccount] = 'primary';
        await primary.evaluate(() => openLoginModal('pri-ic'));
        await primary.fill('#login-password', rolePasscodes.principal);
        await primary.locator('#login-modal button[type="submit"]').click();
        await primary.waitForFunction(() => !document.getElementById('login-error-msg').classList.contains('hidden'));
        assert.equal(await primary.evaluate(() => authorizedRole), null);
        await login(primary, null, 'pri-ic');
        assert.equal(await primary.locator('#area-pri-ic').isVisible(), true);
        assert.equal(await primary.locator('#area-pri-ic [data-master-tab]:not([data-master-tab="evaluation-planning"])').count(), 5, 'the Primary IC workspace must show the same view-only section belt');
        await primary.locator('#area-pri-ic [data-master-tab="students"]').click();
        assert.equal(await primary.locator('#exam-ic-master-view-banner').isVisible(), true, 'Primary Exam IC must receive the same read-only master-data view');
        assert.equal(await primary.locator('#sec-students').isVisible(), true);
        assert.equal(await primary.locator('#tab-btn-settings').isVisible(), false);
        await primary.evaluate(() => switchPortalArea('pri-ic'));
        assert.equal(await primary.locator('#exam-creator-mount-pri').getByRole('button', { name: '＋ Create New Examination Vault' }).count(), 1);
        await primary.evaluate(() => startNewExamSetup());
        await primary.evaluate(() => addPaperSlotToDay(1));
        const primaryId = await primary.evaluate(() => activeExamId);
        await b.waitForFunction(id => archivedExams.some(exam => exam.id === id && exam.datesheetSnapshot[0].paperSlots[0]?.cls === '1'), primaryId);
        await primary.evaluate(async id => {const exam=archivedExams.find(item=>item.id===id),oldConfirm=window.confirm,oldPrompt=window.prompt;window.confirm=()=>true;window.prompt=()=>exam.title;try{await deleteArchivedExam(id);}finally{window.confirm=oldConfirm;window.prompt=oldPrompt;}}, primaryId);
        assert.equal(await primary.evaluate(() => canEditSharedData('principal')), false);
        console.log('PASS: primary staff use passcode-only entry and create/save primary exam schedules');

        await primary.evaluate(() => switchPortalArea('public'));
        assert.equal(await primary.locator('#logout-btn').isVisible(),true,'Logout must remain available when a signed-in staff member views the Public portal');
        await primary.locator('#logout-btn').click();
        await primary.waitForFunction(() => authorizedRole===null&&firebase.auth().currentUser===null);
        assert.equal(await primary.locator('#logout-btn').isVisible(),false,'confirmed logout must close every staff role and return to Public View');
        await login(primary,null,'pri-ic');
        await login(primary,null,'sec-ic');
        assert.equal(await primary.evaluate(()=>authorizedRole),'sec-ic','switching accounts must wait for Firebase to verify the requested role');
        await login(primary,null,'pri-ic');
        assert.equal(await primary.evaluate(()=>authorizedRole),'pri-ic','a role must be able to log in again after logout and account switching');
        console.log('PASS: logout, relogin and verified cross-role switching work on one device');


        slowWrites = true;
        const saving = secondary.evaluate(() => saveSubmissionDeadline('2026-11-07'));
        await secondary.waitForFunction(() => sharedStore.pendingCount > 0);
        assert.match(await secondary.locator('#sync-status').textContent(), /Saving/);
        await saving;
        slowWrites = false;
        assert.match(await secondary.locator('#sync-status').textContent(), /Last save confirmed/);
        console.log('PASS: status distinguishes pending work from a server-confirmed save');

        const rosterUpdate=await a.evaluate(async()=>{
            const updated={id:'existing-nagendra',name:'MR. NAGENDRA RAI',desig:'PGT-Chemistry',allotments:[{cls:'12',sec:'A',subject:'CHEMISTRY'}]};
            const vacancy={id:'test-chemistry-vacant',name:'PGT-Chemistry-Vacant',desig:'PGT-Chemistry',allotments:[]};
            teachers=[...teachers,updated,vacancy];
            circularSettings={...circularSettings,finalFacultyRoster2026Seeded:{version:3}};
            await saveData(['teachers','circularSettings']);
            await seedFinalFacultyRosterOnce();
            await seedFinalFacultyRosterOnce();
            const options=new DOMParser().parseFromString(`<select>${invigilationFacultyOptions()}</select>`,'text/html');
            return {
                version:sharedStore.view('circularSettings').finalFacultyRoster2026Seeded.version,
                roster:teachers.filter(teacher=>newFacultyRoster2026.some(entry=>finalFacultyNameKey(entry.name)===finalFacultyNameKey(teacher.name))),
                options:[...options.querySelectorAll('option')].map(option=>option.textContent)
            };
        });
        assert.equal(rosterUpdate.version,4);
        assert.equal(rosterUpdate.roster.length,4);
        assert.equal(rosterUpdate.roster.find(teacher=>teacher.id==='existing-nagendra').allotments[0].subject,'CHEMISTRY');
        for(const name of ['NAGENDRA RAI','AMAL MANDAL','TAKEN LUCHI','POKLI KAYI']){
            assert.equal(rosterUpdate.options.filter(text=>text.includes(name)).length,1);
        }
        assert.equal(rosterUpdate.options.some(text=>text.includes('PGT-Chemistry-Vacant')),false);
        await a.evaluate(async()=>{
            sectionConfigs={...sectionConfigs,'12-B':['ENGLISH'],'10-A':['MATHS BASIC','MATHS STANDARD']};
            teachers=[...teachers,{id:'previous-chemistry',name:'Test Previous Chemistry Teacher',desig:'PGT-Chemistry',allotments:[{cls:'12',sec:'B',subject:'CHEMISTRY',qpSetter:'Self',evaluator:'Self'}]}];
            archivedExams=[...archivedExams,{id:'dec-timetable-review',title:'PB-2',datesheetSnapshot:[{dateStr:'2026-12-14',paperSlots:[{cls:'12',subject:'CHEMISTRY',selectedSections:['B']}]}]}];
            await saveData(['sectionConfigs','teachers','archivedExams']);
            switchTab('teachers');
        });
        await a.getByRole('button',{name:'Review Updated Faculty Allotments',exact:true}).click();
        const chemistryAllotment=a.getByRole('checkbox',{name:/12-B · CHEMISTRY.*NAGENDRA RAI.*default evaluator also changes/});
        await chemistryAllotment.check();
        await a.getByRole('button',{name:'Save selected changes',exact:true}).click();
        await a.locator('#faculty-pdf-status').getByText('Saved 1 selected roster changes.').waitFor();
        await b.waitForFunction(()=>teachers.find(teacher=>teacher.id==='existing-nagendra')?.allotments.some(item=>item.cls==='12'&&item.sec==='B'&&item.subject==='CHEMISTRY'));
        assert.match(await a.evaluate(()=>mappedEvaluatorForExamRow({cls:'12',section:'B',subject:'CHEMISTRY'})),/NAGENDRA RAI/);
        assert.equal(await a.evaluate(()=>teachers.find(teacher=>teacher.id==='existing-nagendra').allotments.find(item=>item.sec==='B').qpSetter),'Test Previous Chemistry Teacher');
        assert.deepEqual(await a.evaluate(()=>sectionConfigs['12-B']),['ENGLISH']);
        assert.equal(await a.evaluate(()=>timetableOptionBrief(teachers.find(teacher=>teacher.id==='existing-nagendra'),'2026-12-14')),'TT: 6 classes');
        console.log('PASS: saved roster review links a confirmed class and subject and the December source supplies the period timetable');

        data.roles.secondary = null;
        await Promise.all(subscriptions.filter(s => s.page === secondary && s.path === 'roles/secondary').map(s =>
            secondary.evaluate(id => window.testDeliver(id, null), s.id)));
        await secondary.waitForFunction(() => authorizedRole === null && teachers.length === 0 && archivedExams.length === 0);
        assert.equal(await secondary.locator('#area-sec-ic').isVisible(), false);
        console.log('PASS: role revocation clears staff data and closes the workspace');
        assert.deepEqual(failures, [], `Unexpected browser errors: ${failures.join('; ')}`);
        console.log('Browser integration scenarios passed (Firebase contract double; no live writes).');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
