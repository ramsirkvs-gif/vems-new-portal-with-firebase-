const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),sync=fs.readFileSync(path.join(__dirname,'../app-sync.js'),'utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
function install(context,source,name){const expression=new RegExp(`^(?:        )?(?:async )?function ${name}\\(`,'m'),start=source.search(expression);assert(start>=0,name);const next=/^(?:        )?(?:async )?function /gm;next.lastIndex=start+20;const end=next.exec(source)?.index||source.length;vm.runInContext(source.slice(start,end),context);}
function setup(){
    const date='2026-11-04',exam={id:7,title:'PT-1',datesheetSnapshot:[{id:1,dateStr:date,paperSlots:[{cls:'10',subject:'SCIENCE',selectedSections:['A']},{cls:'9',subject:'SCIENCE',selectedSections:['A']}]}]},records={'10':{A:{a:{id:'a',class:'10',section:'A',name:'Old Name',roll:'1001',subjects:['SCIENCE','-']}}},'9':{A:{b:{id:'b',class:'9',section:'A',name:'Other Student',roll:'901',subjects:['SCIENCE']}}}};
    const context={Blob,Date,Set,Map,Promise,console,selectedAcademicSession:'2026-27',DEFAULT_ACADEMIC_SESSION:'2026-27',authorizedRole:'principal',studentRecords:copy(records),students:Object.values(records).flatMap(sections=>Object.values(sections).flatMap(Object.values)),sectionConfigs:{'10-A':['SCIENCE','ART'],'9-A':['SCIENCE']},archivedExams:[exam],seatingPlans:{},invigilationPlans:{7:{[date]:{r1:{invigilators:['teacher']}}}},roomInventoryPlans:{},teachers:[{id:'teacher',name:'Exam Teacher',desig:'TGT'}],classTeacherAssignments:{},publishedSubjectDirectories:{current:{sections:{'10-A':['SCIENCE','ART'],'9-A':['SCIENCE']}}},publicPortalBoards:{},systemSettings:{activeSession:'2026-27'},suggestedSeatingPlan:null,sharedStore:null,sessionStorage:{removeItem(){}},cloneData:copy,normalizedSubjectMatch:value=>String(value).trim().toUpperCase(),formatClass:String,formatDateWithDay:String,examinationRoomName:String,escapeHtml:value=>String(value).replace(/[<>&]/g,'_'),jsArg:JSON.stringify,duringExamDefaultEvents:()=>[],invigilationVaultDates:exam=>exam.datesheetSnapshot.map(day=>day.dateStr),invigilationDutyWindow:()=>'',examDatesheetRows:exam=>exam.datesheetSnapshot.flatMap(day=>day.paperSlots.map(slot=>({...slot,dateStr:day.dateStr}))),getAllSectionsForClass:cls=>Object.keys(context.sectionConfigs).filter(key=>key.startsWith(`${cls}-`)).map(key=>key.split('-')[1]),facultyPublishedRows:()=>context.students.filter(student=>student.active!==false).map(student=>({name:student.name})),renderExamCreatorModule(){},renderPublicPortalBoards(){},renderPublicSubjectDirectory(){},signatureProfiles:{},publicExamDayDate:date,window:{__vemsPublicUpdateDecision:'update'},editorBaselines:{},principalCollections:['students','sectionConfigs','teachers','publishedSubjectDirectories'],canEditSharedData:()=>true,showSyncError(){},runSharedRenderer(){},writePublicFeedCache(){},normalizeSharedUiValue:(name,value)=>copy(value),publicDisplayPublishedKeys:board=>Object.keys(board),lastConfirmedSave:'',alert(){}};
    for(const name of ['dateSheetInstructions','dateSheetSettings','seatingRooms','examCoreTeam','examOptionsList','qpSubmissionsTracker','qpPrintingTracker','qpSubmissionDeadlines','qpOfficeOrders','qpOfficeOrderSettings','examCirculars','circularSettings','documentApprovals'])context[name]={};
    context.getExamSubjectsListForVault=id=>{const target=context.archivedExams.find(exam=>String(exam.id)===String(id));return (target?.datesheetSnapshot||[]).flatMap(day=>day.paperSlots.map(slot=>({key:`${id}|${slot.cls}|${slot.subject}`,cls:slot.cls,subject:slot.subject,sections:slot.selectedSections||[]})));};
    const expiry=require('../seating-expiry.js');context.seatingPublicationPlan=expiry.planFor;
    vm.createContext(context);
    for(const name of ['isStudentActive','studentTakesSubject','reorderedStudentSubjects','studentCsvReplacementRows','saveStudent','seatingCandidates','examSubjectMappingIssues','qpPrintBufferCopies','qpPrintingPublicationRows','allocateTwoPerDesk','seatingDeskRuleViolations','actualOccupiedRoomRows','occupiedInvigilationRooms','publicExamDayRoom','duringExamDayRecord','duringRoomInvigilatorNames','roomQuestionPaperPackets','mpHallAttendanceDuty','roomRelieverSlots','publishedRoomRelievers','invigilationDayPublication','roomInventoryStatusDay','seatingPlanFor','admitCardCandidates','seatingRoomOrientation','seatingColumnNumber','studentSeatingLocation','admitCardSchedule','admitCardPublicationRows','examDayFlowDays','examDayFlowForDate','examDaySubmissionDate','examDaySubmissionValid','compareExamAttendanceCandidate','examDayAttendanceReportHtml','examDayClasswiseAttendanceReportHtml','studentSubjectDirectoryRows','rollDirectorySections','validRollDirectoryField','applyExamDayAttendanceSubmissions','workflowSeatingReviewMessage','emergencyOfflineAttendanceRooms','emergencyOfflineAttendancePdfBlob','createPdfFromStreams'])install(context,app,name);
    for(const name of ['samePublishedData','liveFacultyRosterRows','synchronizeStudentWorkflow','refreshPublishedDataForChanges','publishedImpactsForChanges','askPublishedUpdateDecision','sharedValue','workflowReceiptRows','workflowReceiptSnapshot','studentWorkflowConfirmationMessage','waitForWorkflowConfirmationIdle','saveData'])install(context,sync,name);
    const room={id:'r1',name:'Room 1',rows:2,desksPerRow:1,deskCount:2,attendancePin:'123'},assignments=context.allocateTwoPerDesk(context.seatingCandidates(exam,date).candidates,[room]).assignments;
    context.seatingPlans={7:{[date]:{method:'auto',rooms:[room],assignments}}};
    const day=context.duringExamDayRecord(exam,date);day.attendance={r1:['a']};day.attendanceSubmitted={r1:{submitted:true,submittedAt:'2099-01-01T00:00:00Z'}};
    context.publicPortalBoards={studentSubjectDirectory:{rows:context.studentSubjectDirectoryRows()},rollDirectory:{sections:{'10-A':[{name:'Old Name',roll:'1001',cls:'10',section:'A'}]}},seating:{examId:7,plans:{[date]:copy(context.seatingPlans[7][date])}},admitCards:{examId:7,candidates:context.admitCardPublicationRows(exam)},examDayFlow:{examId:7,date,days:{[date]:{date,attendanceEnabled:true,publishedAt:'2020-01-01',rooms:context.occupiedInvigilationRooms(exam).map(context.publicExamDayRoom),attendance:copy(day.attendance),attendanceSubmitted:copy(day.attendanceSubmitted)}}},liveDuty:{examId:7,days:{[date]:context.invigilationDayPublication(exam,date)}},roomInventoryStatus:{examId:7,days:{[date]:context.roomInventoryStatusDay(exam,date)}},examDayAttendance:{examId:7,date,html:context.examDayAttendanceReportHtml(exam,date)},examDayAttendanceClasswise:{examId:7,date,html:context.examDayClasswiseAttendanceReportHtml(exam,date)}};
    const remote=copy(Object.fromEntries(['students','sectionConfigs','seatingPlans','archivedExams','publicPortalBoards','publishedSubjectDirectories','roomInventoryPlans'].map(name=>[name,name==='students'?records:context[name]]))),calls=[];
    context.sharedStore={active:true,loaded:new Set(Object.keys(remote)),view:name=>copy(remote[name]||{}),status(){},async save(name,value){calls.push(name);remote[name]=copy(value);}};
    context.restoreSharedValues=names=>{for(const name of names){if(name==='students'){context.studentRecords=copy(remote.students);context.students=Object.values(remote.students).flatMap(sections=>Object.values(sections).flatMap(Object.values));}else if(remote[name]!==undefined)context[name]=copy(remote[name]);}};
    const refresh=()=>{context.students=Object.values(context.studentRecords).flatMap(sections=>Object.values(sections).flatMap(Object.values));return context.refreshPublishedDataForChanges(['students']);};
    return{c:context,exam,date,remote,calls,refresh};
}
test('name and roll edits reach seating, public directories, admit cards, PIN pages, reports and offline PDFs without moving seats',async()=>{
    const {c,exam,date,remote,calls}=setup(),before=copy(c.seatingPlans[7][date].assignments);
    c.studentRecords['10'].A.a={...c.studentRecords['10'].A.a,name:'Corrected Name',roll:'1999'};
    assert.equal(await c.saveData(['students']),true);
    assert.equal(calls[0],'students','source commit precedes every derived save');
    const plan=remote.seatingPlans[7][date],student=plan.assignments.find(row=>row.studentId==='a');assert.equal(student.name,'Corrected Name');assert.equal(student.roll,'1999');assert.equal(student.desk,before.find(row=>row.studentId==='a').desk);
    const boards=remote.publicPortalBoards;assert.equal(boards.studentSubjectDirectory.rows.find(row=>row.roll==='1999').name,'Corrected Name');assert.equal(boards.rollDirectory.sections['10-A'][0].name,'Corrected Name');assert.equal(boards.admitCards.candidates.find(row=>row.id==='a').name,'Corrected Name');assert.equal(boards.examDayFlow.days[date].rooms[0].assignments.find(row=>row.studentId==='a').name,'Corrected Name');assert.match(boards.examDayAttendance.html,/Corrected Name/);assert.doesNotMatch(JSON.stringify(boards),/Old Name/);
    assert.ok(exam.duringExamDays[date].attendanceSubmitted.r1,'identity edits preserve an existing attendance submission');
    const pdf=await c.emergencyOfflineAttendancePdfBlob(exam,date).text();assert.match(pdf,/Corrected Name/);assert.match(pdf,/1999/);assert.doesNotMatch(pdf,/Old Name/);
});
test('subject withdrawal removes ineligible seats, resets submitted attendance, and rejects delayed old PIN submissions',()=>{
    const {c,exam,date,refresh}=setup();c.studentRecords['10'].A.a.subjects=['-','ART'];refresh();
    assert.deepEqual(Array.from(c.seatingPlans[7][date].assignments,row=>row.studentId),['b']);
    assert.equal(c.publicPortalBoards.admitCards.candidates.find(row=>row.id==='a').admitSchedule.length,0);
    const day=exam.duringExamDays[date];assert.equal(Object.keys(day.attendanceSubmitted).length,0);assert.equal(day.attendance.r1.length,0);assert.ok(day.rosterRevision);assert.equal(c.publicPortalBoards.examDayAttendance,undefined);assert.equal(c.publicPortalBoards.examDayFlow.days[date].rosterRevision,day.rosterRevision);
    c.applyExamDayAttendanceSubmissions({7:{[date]:{r1:{submittedAt:'2099-01-02',absentIds:['b']}}}});assert.equal(Object.keys(day.attendanceSubmitted).length,0,'old clients cannot restore attendance for an obsolete roster');
    c.applyExamDayAttendanceSubmissions({7:{[date]:{r1:{submittedAt:'2099-01-02',rosterRevision:day.rosterRevision,absentIds:['b','deleted-student']}}}});assert.equal(day.attendance.r1.length,1);assert.equal(day.attendance.r1[0],'b');
});
test('deletions and inactive students disappear from every copied workflow and occupied-room totals',()=>{
    const {c,exam,date,refresh}=setup();delete c.studentRecords['10'].A.a;refresh();assert.equal(c.seatingPlans[7][date].assignments.length,1);assert.doesNotMatch(JSON.stringify(c.publicPortalBoards),/Old Name|1001/);assert.equal(c.publicPortalBoards.liveDuty.days[date].rooms[0].studentCount,1);assert.equal(c.publicPortalBoards.roomInventoryStatus.days[date].rooms[0].studentCount,1);
    c.studentRecords['9'].A.b.active=false;refresh();assert.equal(c.occupiedInvigilationRooms(exam).length,0);assert.equal(c.publicPortalBoards.admitCards.candidates.length,0);assert.equal(c.publicPortalBoards.examDayFlow.days[date].rooms.length,0);
});
test('new eligible students are seated automatically when capacity exists',()=>{
    const {c,date,refresh}=setup();c.studentRecords['10'].A.new={id:'new',class:'10',section:'A',name:'New Candidate',roll:'1002',subjects:['SCIENCE']};refresh();assert.equal(c.seatingPlans[7][date].assignments.length,3);assert.equal(c.seatingPlans[7][date].rosterReview,undefined);assert.match(JSON.stringify(c.publicPortalBoards.seating),/New Candidate/);assert.equal(c.seatingDeskRuleViolations(c.seatingPlans[7][date]).length,0);
});
test('capacity shortages and manual-plan changes are flagged, not silently omitted from published or printable attendance',()=>{
    const {c,exam,date,refresh}=setup();c.seatingPlans[7][date].rooms[0].deskCount=1;c.studentRecords['10'].A.new={id:'new',class:'10',section:'A',name:'Unseated Candidate',roll:'1002',subjects:['SCIENCE']};refresh();assert.ok(c.seatingPlans[7][date].rosterReview);assert.equal(c.publicPortalBoards.seating,undefined);assert.equal(c.publicPortalBoards.examDayFlow.days[date].attendanceEnabled,false);assert.equal(c.emergencyOfflineAttendancePdfBlob(exam,date),null);
    c.seatingPlans[7][date].rooms[0].deskCount=3;refresh();assert.equal(c.seatingPlans[7][date].rosterReview,undefined);
    c.seatingPlans[7][date].method='manual';c.studentRecords['10'].A.another={id:'another',class:'10',section:'A',name:'Manual Candidate',roll:'1003',subjects:['SCIENCE']};refresh();assert.match(c.workflowSeatingReviewMessage(exam,date),/need seats/);
});
test('section mapping removal stops obsolete subjects, including middle-school implicit compulsory subjects',()=>{
    const {c,date}=setup();c.sectionConfigs['10-A']=['ART'];c.refreshPublishedDataForChanges(['sectionConfigs']);assert.equal(c.seatingPlans[7][date].assignments.some(row=>row.studentId==='a'),false);assert.deepEqual(Array.from(c.publishedSubjectDirectories.current.sections['10-A']),['ART']);c.sectionConfigs['6-A']=['ENGLISH'];assert.equal(c.studentTakesSubject({class:'6',section:'A'},'SCIENCE'),false);assert.equal(c.studentTakesSubject({class:'6',section:'A'},'ENGLISH'),true);assert.equal(c.studentTakesSubject({class:'10',section:'A',subjects:[]},'ART'),false);
});
test('a rejected source edit never writes changed downstream snapshots',async()=>{
    const {c,calls,remote}=setup(),before=copy(remote.publicPortalBoards);c.studentRecords['10'].A.a.name='Rejected Name';c.sharedStore.save=async name=>{calls.push(name);throw new Error('Source conflict');};assert.equal(await c.saveData(['students']),false);assert.deepEqual(calls,['students']);assert.deepEqual(remote.publicPortalBoards,before);
});
test('switching an elective updates paper-demand counts, seating subjects and the published student directory',()=>{
    const {c,exam,date,refresh}=setup();exam.datesheetSnapshot[0].paperSlots.push({cls:'10',subject:'ART',selectedSections:['A']});c.publicPortalBoards.qpPrinting={examId:7,rows:c.qpPrintingPublicationRows(exam)};c.studentRecords['10'].A.a.subjects=['-','ART'];refresh();
    assert.equal(c.seatingPlans[7][date].assignments.find(row=>row.studentId==='a').subject,'ART');assert.deepEqual(Array.from(c.publicPortalBoards.studentSubjectDirectory.rows.find(row=>row.name==='Old Name').subjects),['ART']);
    assert.equal(c.publicPortalBoards.qpPrinting.rows.find(row=>row.cls==='10'&&row.subject==='SCIENCE').finalCopies,0);assert.equal(c.publicPortalBoards.qpPrinting.rows.find(row=>row.subject==='ART').finalCopies,2);
});
test('accepting a changed seat plan also invalidates the earlier room-attendance submission',()=>{
    const {c,exam,date}=setup();c.seatingPlans[7][date].assignments[0].desk=2;c.refreshPublishedDataForChanges(['seatingPlans']);assert.ok(exam.duringExamDays[date].rosterRevision);assert.equal(Object.keys(exam.duringExamDays[date].attendanceSubmitted).length,0);
});
test('a downstream failure reports that the source edit succeeded and still needs workflow repair',async()=>{
    const {c,calls,remote}=setup();let message='';c.showSyncError=value=>{message=value;};c.studentRecords['10'].A.a.name='Saved Source';c.sharedStore.save=async(name,value)=>{calls.push(name);if(name==='students')remote[name]=copy(value);else throw new Error('Dependent save denied');};assert.equal(await c.saveData(['students']),false);assert.equal(remote.students['10'].A.a.name,'Saved Source');assert.match(message,/changes were saved, but the workflow refresh is incomplete/);
});
test('closed examination records are preserved',()=>{
    const {c,exam,refresh}=setup();exam.afterExamFrozen=true;const plan=copy(c.seatingPlans);c.studentRecords['10'].A.a.name='Current Name';refresh();assert.deepEqual(copy(c.seatingPlans),plan);
});

test('student propagation does not publish private invigilation edits',()=>{const {c,date,refresh}=setup();c.publicPortalBoards.liveDuty.days[date].rooms[0].reliefTo='10:20';c.invigilationPlans[7][date].r1.reliefTo='10:25';c.refreshPublishedDataForChanges(['invigilationPlans']);assert.equal(c.publicPortalBoards.liveDuty.days[date].rooms[0].reliefTo,'10:20');delete c.studentRecords['10'].A.a;refresh();assert.equal(c.publicPortalBoards.liveDuty.days[date].rooms[0].reliefTo,'10:20');assert.equal(c.publicPortalBoards.liveDuty.days[date].rooms[0].studentCount,1);});

test('reordering subject columns preserves per-student choices and updates every dependent snapshot',async()=>{const {c,date}=setup(),old=c.sectionConfigs['10-A'],next=['ART','SCIENCE'];c.studentRecords['10'].A.a.subjects=c.reorderedStudentSubjects(c.studentRecords['10'].A.a,old,next,'10');c.sectionConfigs['10-A']=next;assert.equal(await c.saveData(['sectionConfigs','students']),true);assert.equal(c.seatingPlans[7][date].assignments.find(row=>row.studentId==='a').subject,'SCIENCE');assert.deepEqual(Array.from(c.publicPortalBoards.studentSubjectDirectory.rows.find(row=>row.name==='Old Name').subjects),['SCIENCE']);});

test('CSV replacement preserves stable student IDs, extra admit-card data and inactive status',()=>{const {c}=setup(),old={...c.studentRecords['10'].A,a2:{id:'a2',class:'10',section:'A',name:'Inactive',roll:'1002',active:false,deactivationReason:'TC',photo:'photo-url'}};old.a.admissionNo='ADM-1';let created=0;const result=c.studentCsvReplacementRows([{roll:'1001',name:'CSV Updated',class:'10',section:'A',subjects:['SCIENCE']},{roll:'1002',name:'CSV Inactive',class:'10',section:'A',subjects:['SCIENCE']},{roll:'1003',name:'New CSV',class:'10',section:'A',subjects:['SCIENCE']}],old,()=>`new-${++created}`);assert.equal(result.a.id,'a');assert.equal(result.a.admissionNo,'ADM-1');assert.equal(result.a.name,'CSV Updated');assert.equal(result.a2.active,false);assert.equal(result.a2.photo,'photo-url');assert.equal(result.a2.deactivationReason,'TC');assert.equal(created,1);});

test('editing a student into another section moves the same record and preserves admit-card metadata',async()=>{const {c,remote}=setup();c.studentRecords['10'].A.a.admissionNo='ADM-7';c.editorBaselines.student={path:['10','A','a'],value:copy(c.studentRecords['10'].A.a)};c.sectionConfigs['10-B']=['SCIENCE'];const values={'filter-class':'10','filter-section':'B','stu-id':'a','stu-roll':'1001','stu-sno':'1','stu-name':'Moved Student'};c.document={getElementById:id=>({value:values[id]}),querySelectorAll:()=>[{value:'SCIENCE'}]};c.schoolwideRollConflict=()=>null;c.validateMathematicsChoice=()=>({valid:true});c.validateCompulsorySubjects=()=>({valid:true});c.sanitizeText=String;c.db={ref:()=>({})};c.closeStudentModal=()=>{};c.switchTab=()=>{};await c.saveStudent({preventDefault(){}});assert.equal(remote.students['10'].A.a,undefined);assert.equal(remote.students['10'].B.a.name,'Moved Student');assert.equal(remote.students['10'].B.a.id,'a');assert.equal(remote.students['10'].B.a.admissionNo,'ADM-7');});

test('class or section changes flag manual column plans for review',()=>{const {c,exam,date,refresh}=setup();c.seatingPlans[7][date].method='manual';c.sectionConfigs['10-B']=['SCIENCE'];exam.datesheetSnapshot[0].paperSlots[0].selectedSections.push('B');c.studentRecords['10'].A.a.section='B';refresh();assert.match(c.workflowSeatingReviewMessage(exam,date),/manual seating plan/);assert.equal(c.publicPortalBoards.seating,undefined);});

test('Stop Publishing & Save updates private records without reviving public workflow copies',async()=>{const {c,remote}=setup();c.window.__vemsPublicUpdateDecision='stop';c.publicPortalBoards.qpPrinting={examId:7,rows:[]};c.studentRecords['10'].A.a.name='Private Updated Student';assert.equal(await c.saveData(['students']),true);assert.equal(remote.students['10'].A.a.name,'Private Updated Student');for(const name of ['studentSubjectDirectory','seating','admitCards','examDayFlow','liveDuty','roomInventoryStatus','qpPrinting'])assert.equal(remote.publicPortalBoards[name],undefined,name);});
test('canceling a published-data change restores the source and performs no writes',async()=>{const {c,remote,calls}=setup();c.window.__vemsPublicUpdateDecision='cancel';c.studentRecords['10'].A.a.name='Canceled Name';assert.equal(await c.saveData(['students']),false);assert.equal(remote.students['10'].A.a.name,'Old Name');assert.equal(c.students.find(student=>student.id==='a').name,'Old Name');assert.equal(calls.length,0);});

const confirmationScope={label:'Subject selection saved.',studentId:'a',sections:['10-A']};
test('workflow confirmation waits for every dependent save before confirming seating and admit cards',async()=>{
 const {c,remote}=setup(),alerts=[];c.alert=message=>alerts.push(message);c.studentRecords['10'].A.a.subjects=['-','ART'];let release;const gate=new Promise(resolve=>release=resolve),original=c.sharedStore.save;c.sharedStore.save=async(name,value)=>{if(name==='publicPortalBoards')await gate;return original(name,value);};const job=c.saveData(['students'],{}, {workflowConfirmation:confirmationScope});await new Promise(setImmediate);assert.equal(alerts.length,0);release();assert.equal(await job,true);assert.equal(alerts.length,1);assert.match(alerts[0],/UPDATE CONFIRMED/);assert.match(alerts[0],/Seating arrangements: 1 saved day plan/);assert.match(alerts[0],/Published admit cards: updated and save confirmed/);assert.equal(remote.students['10'].A.a.subjects[1],'ART');
});
test('manual/capacity seating issues are reported as review required, not all records ready',async()=>{
 const {c}=setup(),alerts=[];c.alert=message=>alerts.push(message);c.seatingPlans[7]['2026-11-04'].method='manual';c.studentRecords['10'].A.new={id:'new',class:'10',section:'A',name:'New',roll:'1002',subjects:['SCIENCE']};assert.equal(await c.saveData(['students'],{}, {workflowConfirmation:confirmationScope}),true);assert.match(alerts[0],/WORKFLOW REVIEW REQUIRED/);assert.match(alerts[0],/need seats/);assert.doesNotMatch(alerts[0],/Admit cards: updated subjects and seating data are ready/);
});
test('confirmation distinguishes ungenerated seating and unpublished cards',async()=>{
 const {c,remote}=setup(),alerts=[];c.alert=message=>alerts.push(message);delete c.publicPortalBoards.admitCards;delete remote.publicPortalBoards.admitCards;delete c.seatingPlans[7]['2026-11-04'];delete remote.seatingPlans[7]['2026-11-04'];delete c.publicPortalBoards.seating;delete remote.publicPortalBoards.seating;c.studentRecords['10'].A.a.name='Updated';assert.equal(await c.saveData(['students','seatingPlans','publicPortalBoards'],{}, {workflowConfirmation:confirmationScope}),true);assert.match(alerts[0],/SEATING STILL PENDING/);assert.match(alerts[0],/Seating not yet generated/);assert.match(alerts[0],/Published admit cards: not published/);
});
test('frozen historical exam copies are explicitly preserved in the confirmation',async()=>{
 const {c,remote}=setup(),alerts=[];c.alert=message=>alerts.push(message);c.archivedExams[0].afterExamFrozen=true;Object.values(remote.archivedExams)[0].afterExamFrozen=true;c.studentRecords['10'].A.a.name='Current';await c.saveData(['students'],{}, {workflowConfirmation:confirmationScope});assert.match(alerts[0],/NO ACTIVE EXAM WORKFLOW/);assert.match(alerts[0],/closed\/frozen examination/);assert.match(alerts[0],/Published admit cards: closed\/frozen copy preserved unchanged/);assert.doesNotMatch(alerts[0],/Admit cards: updated subjects and seating data are ready/);
});
test('a failed dependent save produces a partial-update alert, never a completion alert',async()=>{
 const {c,remote}=setup(),alerts=[];c.alert=message=>alerts.push(message);c.studentRecords['10'].A.a.name='Saved Source';c.sharedStore.save=async(name,value)=>{if(name==='students')remote[name]=copy(value);else throw Error('Dependent write denied');};assert.equal(await c.saveData(['students'],{}, {workflowConfirmation:confirmationScope}),false);assert.equal(remote.students['10'].A.a.name,'Saved Source');assert.equal(alerts.length,1);assert.match(alerts[0],/PARTIAL UPDATE/);assert.match(alerts[0],/NOT fully confirmed/);assert.doesNotMatch(alerts[0],/UPDATE CONFIRMED/);
});
test('Stop Publishing choice is respected in the confirmation',async()=>{
 const {c}=setup(),alerts=[];c.alert=message=>alerts.push(message);c.window.__vemsPublicUpdateDecision='stop';c.studentRecords['10'].A.a.name='Updated';await c.saveData(['students'],{}, {workflowConfirmation:confirmationScope});assert.match(alerts[0],/publishing stopped as requested/);assert.equal(c.publicPortalBoards.admitCards,undefined);
});
test('no completion popup appears while other Firebase writes are still pending',async()=>{
 const {c}=setup(),alerts=[];c.alert=message=>alerts.push(message);c.setTimeout=setTimeout;c.sharedStore.pendingCount=1;c.studentRecords['10'].A.a.name='Updated';const job=c.saveData(['students'],{}, {workflowConfirmation:confirmationScope});await new Promise(setImmediate);assert.equal(alerts.length,0);c.sharedStore.pendingCount=0;assert.equal(await job,true);assert.equal(alerts.length,1);assert.match(alerts[0],/All saves for this update have finished/);
});
test("unrelated section updates do not inherit another section's seating review warning",async()=>{
 const {c}=setup();c.studentRecords['8']={B:{x:{id:'x',class:'8',section:'B',name:'Unrelated',subjects:['SCIENCE']}}};const alerts=[];c.alert=message=>alerts.push(message);c.seatingPlans[7]['2026-11-04'].rosterReview={reason:'Old other-section warning'};await c.saveData(['students'],{}, {workflowConfirmation:{label:'Other section saved',sections:['8-B']}});assert.match(alerts[0],/NO ACTIVE EXAM WORKFLOW/);assert.doesNotMatch(alerts[0],/Old other-section warning/);
});

test('student workflow refresh preserves both published MP Hall relievers in their shared time slot',async()=>{
    const {c,exam,date,refresh}=setup();
    c.seatingPlans[7][date].rooms[0].name='MP Hall';
    c.teachers.push({id:'first',name:'First Reliever'},{id:'second',name:'Second Reliever'});
    const record=c.invigilationPlans[7][date].r1;
    Object.assign(record,{relieverId:'first',additionalRelieverIds:['second'],reliefFrom:'10:00',reliefTo:'10:30'});
    const published=c.invigilationDayPublication(exam,date);
    const expected=[
        {name:'First Reliever',roomName:'MP Hall',from:'10:00',to:'10:30'},
        {name:'Second Reliever',roomName:'MP Hall',from:'10:00',to:'10:30'}
    ];
    assert.deepEqual(copy(published.relievers),expected);
    c.publicPortalBoards.liveDuty.days[date]=published;
    record.additionalRelieverIds=[];
    await refresh();
    assert.deepEqual(copy(c.publicPortalBoards.liveDuty.days[date].relievers),expected);
});
