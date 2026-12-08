const assert=require('node:assert/strict');
module.exports=async function(staff,visitor){
    await staff.evaluate(async()=>{
        const date='2026-11-09',exam={id:904,title:'TT IC Publication Test',datesheetSnapshot:[{id:1,dateStr:date,paperSlots:[{slotId:1,cls:'12',subject:'ENGLISH',selectedSections:['E'],repTime:'08:00',startTime:'08:30',overTime:'11:30'}]}]};
        await sharedStore.save('teachers',{tt1:{id:'tt1',name:'MRS. E.T. ZIRDO',desig:'PGT-English',allotments:[{cls:'12',sec:'E',subject:'ENGLISH'}]},tt2:{id:'tt2',name:'MR. JENLAN MONYAK',desig:'TGT-English',allotments:[]}});
        exam.datesheetSnapshot.push({id:2,dateStr:'2026-11-10',paperSlots:[{slotId:2,cls:'12',subject:'ENGLISH',selectedSections:['E'],repTime:'08:00',startTime:'08:30',overTime:'11:30'}]});
        await sharedStore.save('archivedExams',{904:exam});
        await sharedStore.save('seatingPlans',{904:{[date]:{date,method:'manual',rooms:[{id:'r1',name:'Room 1',rows:2,desksPerRow:2,deskCount:4}],assignments:[{studentId:'s1',roomId:'r1',name:'Candidate',roll:'1201',cls:'12',section:'E',subject:'ENGLISH',desk:0,seat:0}]}}});
        await sharedStore.save('invigilationPlans',{904:{[date]:{r1:{invigilators:['tt1'],relieverId:'',reliefFrom:'',reliefTo:''}}}});
        const plans=cloneData(seatingPlans);plans['904']['2026-11-10']=cloneData(plans['904'][date]);plans['904']['2026-11-10'].date='2026-11-10';await sharedStore.save('seatingPlans',plans);
        const duties=cloneData(invigilationPlans);duties['904']['2026-11-10']={r1:{invigilators:['tt1'],relieverId:'tt2',reliefFrom:'10:20',reliefTo:'10:40'}};await sharedStore.save('invigilationPlans',duties);
        selectedPreExamVaultId=904;selectedInvigilationDate=date;suggestedSeatingPlan=null;
        document.getElementById('area-principal').innerHTML='<div id="tt-public-test-workspace"></div>';
        renderExamCreatorModule=()=>document.getElementById('tt-public-test-workspace').innerHTML=renderInvigilationOverview(archivedExams[0]);renderExamCreatorModule();
    });
    const panel=staff.locator('#timetable-ic-report');
    await staff.locator('select[aria-label^="Invigilator 1 for"]').selectOption('tt2');
    await panel.getByRole('button',{name:'Publish TT IC Report',exact:true}).click();
    assert.equal(await staff.evaluate(()=>publicPortalBoards.ttIcReports),undefined,'unsaved duties cannot become public');
    await staff.evaluate(()=>saveInvigilationPlan(904,'2026-11-09'));
    await panel.getByRole('button',{name:'Publish TT IC Report',exact:true}).click();
    await visitor.waitForFunction(()=>!!visiblePortalBoards().ttIcReports?.days?.['2026-11-09']);
    const section=visitor.locator('#public-tt-ic-report-section');await section.waitFor({state:'visible'});
    assert.equal(await visitor.evaluate(()=>authorizedRole),null);assert.equal(await visitor.evaluate(()=>archivedExams.length),0);
    assert.equal(await visitor.locator('#public-fixed-display > section').count(),23);
    assert.equal(await visitor.locator('#public-fixed-display-slot-8 > h2').innerText(),'8. TT IC — Daywise Duty & Arrangement Requests');
    assert.equal(await section.locator('.public-export-button').count(),2);assert.equal(await section.locator('[data-tt-arrangement-table]').count(),3);assert.equal(await section.locator('thead th').count(),9);assert.match(await section.locator('thead').first().innerText(),/SN[\s\S]*Name & Designation/);assert.match(await section.innerText(),/MR. JENLAN MONYAK/);assert.doesNotMatch(await section.innerText(),/Timetable name links/);
    const pdf=await visitor.evaluate(async()=>{let blob;URL.createObjectURL=value=>{blob=value;return 'blob:public-tt';};window.open=()=>{};document.querySelector('#public-tt-ic-report-content [onclick="printPublicTimetableIcReport()"]').click();return await blob.text();});require('node:fs').writeFileSync('/tmp/vems-numbered-tt-report.pdf',pdf);assert.match(pdf,/Published report/);assert.match(pdf,/SN/);assert.match(pdf,/Periods on Exam Duty/);assert.match(pdf,/JENLAN MONYAK/);
    await visitor.evaluate(()=>{Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});Object.defineProperty(navigator,'share',{configurable:true,value:async payload=>window.__ttShared=payload});});
    await section.getByRole('button',{name:'Share PDF to WhatsApp',exact:true}).click();assert.equal(await visitor.evaluate(()=>window.__ttShared.files[0].text()),pdf);
    await staff.evaluate(()=>editInvigilationDay(904,'2026-11-09'));
    await staff.locator('select[aria-label^="Invigilator 1 for"]').selectOption('tt1');assert.match(await section.innerText(),/JENLAN MONYAK/,'private draft must not change the published copy');
    await staff.evaluate(()=>saveInvigilationPlan(904,'2026-11-09'));
    await panel.getByRole('button',{name:'Update Published Copy',exact:true}).click();await visitor.waitForFunction(()=>!document.getElementById('public-tt-ic-report-content').textContent.includes('JENLAN MONYAK'));
    await staff.locator('select[aria-label="TT IC report date"]').selectOption('2026-11-10');await panel.getByRole('button',{name:'Publish TT IC Report',exact:true}).click();
    await visitor.waitForFunction(()=>Object.keys(visiblePortalBoards().ttIcReports.days).length===2);
    await visitor.selectOption('#public-tt-ic-report-date','2026-11-10');assert.match(await section.innerText(),/Relieving[\s\S]*JENLAN MONYAK/);assert.doesNotMatch(await section.innerText(),/yesterday|evaluation|all additional arrangements/);
    await staff.evaluate(async()=>{
        const duties=cloneData(invigilationPlans);duties['904']['2026-11-10'].r1.invigilators=['tt2'];duties['904']['2026-11-10'].r1.relieverId='';await sharedStore.save('invigilationPlans',duties);
        renderExamCreatorModule=()=>document.getElementById('tt-public-test-workspace').innerHTML=renderInvigilationOverview(archivedExams[0])+timetableMorningControls(archivedExams[0],'2026-11-10');renderExamCreatorModule();
    });
    await staff.getByRole('button',{name:'Preview Changes',exact:true}).click();
    await staff.locator('#tt-morning-preview').waitFor();assert.match(await staff.locator('#tt-morning-preview').innerText(),/Morning Changes/);
    assert.equal(await staff.evaluate(()=>publicPortalBoards.ttIcReports.days['2026-11-10'].revision),1);
    await staff.locator('#tt-morning-preview button').click();
    const download=staff.waitForEvent('download');await staff.getByRole('button',{name:'Download PDF / Print',exact:true}).click();assert.match((await download).suggestedFilename(),/TT-IC-Changes/);
    await staff.getByRole('button',{name:'Publish / Update TT IC Changes',exact:true}).click();
    await visitor.waitForFunction(()=>visiblePortalBoards().ttIcReports.days['2026-11-10'].revision===2);
    assert.match(await section.innerText(),/Morning Changes/);assert.equal(await section.locator('[data-tt-arrangement-table] th').count()%3,0);
    assert.equal(await staff.evaluate(()=>timetableMorningChanges(904,'2026-11-10').rows.length),0);
    await panel.getByRole('button',{name:'Stop Publishing This Date',exact:true}).click();await visitor.waitForFunction(()=>Object.keys(visiblePortalBoards().ttIcReports.days).length===1);assert.equal(await visitor.locator('#public-tt-ic-report-date').inputValue(),'2026-11-09');
    await staff.locator('select[aria-label="TT IC report date"]').selectOption('2026-11-09');await panel.getByRole('button',{name:'Stop Publishing This Date',exact:true}).click();await visitor.waitForFunction(()=>!visiblePortalBoards().ttIcReports);
    await visitor.locator('#public-fixed-display-slot-8').waitFor({state:'hidden'});
    await staff.evaluate(async()=>{
        const exam=archivedExams.find(item=>String(item.id)==='904');
        selectedDuringExamDate='2026-11-09';
        duringExamStep=5;
        if(!renderDuringExamOperations(exam).includes('Mini room baggage slip'))throw Error('Stage 2 did not render the bag slip without saved inventory');
        publicPortalBoards={
            ...publicPortalBoards,
            ttIcReports:{examId:904,examTitle:exam.title,days:{'2026-11-09':{},'2026-11-10':{}}},
            dateSheet:{examId:904,rows:[{subject:'ENGLISH'}]},
            liveDuty:{examId:905,days:{'2026-11-12':{date:'2026-11-12'}}},
            rollDirectory:{sections:{'12-E':[{cls:'12',section:'E',name:'Candidate',roll:'1201'}]}},
            studentSubjectDirectory:{rows:[{cls:'12',section:'E',name:'Candidate',subjects:['ENGLISH']}]},
            qpSetterCirculars:{904:{examId:904,examTitle:exam.title},905:{examId:905,examTitle:'New Exam'}}
        };
        if(!await saveData(['publicPortalBoards']))throw Error('Publication fixture save failed');
        renderExamCreatorModule=()=>document.getElementById('tt-public-test-workspace').innerHTML=renderSelectedVaultOverview();
        renderExamCreatorModule();
    });
    await visitor.waitForFunction(()=>visiblePortalBoards().ttIcReports?.examId===904);
    const withdrawal=await staff.evaluate(async()=>{
        const messages=[],oldAlert=window.alert,oldConfirm=window.confirm;
        window.alert=message=>messages.push(message);
        window.confirm=()=>true;
        try{return {saved:await stopVaultPublications(904),messages,status:document.getElementById('sync-error')?.textContent};}
        finally{window.alert=oldAlert;window.confirm=oldConfirm;}
    });
    assert.equal(withdrawal.saved,true,JSON.stringify(withdrawal));
    await visitor.waitForFunction(()=>!visiblePortalBoards().ttIcReports && !visiblePortalBoards().dateSheet);
    const records=await visitor.evaluate(()=>visiblePortalBoards());
    assert.equal(records.liveDuty.examId,905);
    assert.deepEqual(Object.keys(records.qpSetterCirculars),['905']);
    assert.equal(records.rollDirectory.sections['12-E'][0].roll,'1201');
    assert.deepEqual(records.studentSubjectDirectory.rows[0].subjects,['ENGLISH']);
    assert.equal(await staff.evaluate(()=>archivedExams[0].datesheetSnapshot.length),2);
    assert.equal(await staff.getByRole('button',{name:'Stop Publishing This Vault',exact:true}).count(),0);
    await visitor.evaluate(()=>{
        const old={examId:904,examTitle:'Preboard-1 + XI Half yearly Nov-2026'};
        publicVisiblePortalBoards={
            ...publicVisiblePortalBoards,
            ttIcReports:{...old,days:{'2026-11-21':{}}},
            examDayFlow:{examId:904,days:{'2026-11-21':{attendanceEnabled:true}}},
            examDayAttendance:{examId:904,html:'Old roomwise report'},
            examDayAttendanceClasswise:{examId:904,html:'Old classwise report'},
            qpSetterCirculars:{904:{examId:904},905:{examId:905}}
        };
        renderPublicPortalBoards();
    });
    const nextVault=await visitor.evaluate(()=>visiblePortalBoards());
    for(const key of ['ttIcReports','examDayFlow','examDayAttendance','examDayAttendanceClasswise'])assert.equal(nextVault[key],undefined);
    assert.deepEqual(Object.keys(nextVault.qpSetterCirculars),['905']);
    assert.equal(nextVault.liveDuty.examId,905);
    assert.equal(nextVault.rollDirectory.sections['12-E'][0].roll,'1201');
    await visitor.locator('#public-fixed-display-slot-8').waitFor({state:'hidden'});
    for(const slot of [8,9,10,11,12,13,14]){
        await visitor.locator('#public-fixed-display-slot-'+slot).waitFor({state:'hidden'});
    }
    assert.equal(await visitor.locator('#public-fixed-display-slot-1-A').count(),0);
    assert.equal(await visitor.locator('#public-fixed-display-slot-5').isVisible(),true);
    assert.equal(await visitor.evaluate(()=>{
        const previous=publicPortalBoards;
        try{
            publicPortalBoards=publicVisiblePortalBoards;
            return monitoringPublicationConflict(905,'2026-11-12');
        }finally{publicPortalBoards=previous;}
    }),null);
    await staff.evaluate(async()=>{
        const date='2026-11-09',plans=cloneData(seatingPlans),duties=cloneData(invigilationPlans);
        Object.assign(plans['904'][date].rooms[0],{name:'MP Hall',attendancePin:'731'});
        plans['904'][date].assignments[0].desk=1;
        duties['904'][date].r1={invigilators:['tt1','tt2'],relieverId:'',reliefFrom:'',reliefTo:''};
        await sharedStore.save('seatingPlans',plans);
        await sharedStore.save('invigilationPlans',duties);
        publicPortalBoards={...publicPortalBoards};
        delete publicPortalBoards.liveDuty;
        await persistExamDayPublicBoardKeys(['liveDuty']);
        selectedInvigilationDate=date;
        renderExamCreatorModule=()=>document.getElementById('tt-public-test-workspace').innerHTML=renderInvigilationOverview(archivedExams[0]);
        editInvigilationDay(904,date);
    });
    await staff.getByLabel('Lead Invigilator').selectOption('tt1');
    await staff.getByRole('checkbox',{name:'MRS. E.T. ZIRDO column 1',exact:true}).check();
    assert.equal(await staff.getByRole('checkbox',{name:'MR. JENLAN MONYAK column 1',exact:true}).isDisabled(),true);
    await staff.getByRole('checkbox',{name:'MR. JENLAN MONYAK column 2',exact:true}).check();
    await staff.evaluate(()=>saveInvigilationPlan(904,'2026-11-09'));
    const result=await staff.evaluate(()=>{
        const exam=archivedExams[0],date='2026-11-09';
        return {duty:invigilationDayPublication(exam,date).rooms[0].attendanceDuty,slip:new DOMParser().parseFromString(buildInventoryBagSlipHtml(exam,date,'r1',true),'text/html').body.textContent};
    });
    assert.equal(result.duty.lead,'MRS. E.T. ZIRDO');
    assert.deepEqual(result.duty.members.map(member=>member.columns),[[1],[2]]);
    assert.match(result.slip,/INVIGILATOR ATTENDANCE PIN731[\s\S]*Lead invigilator: MRS. E.T. ZIRDO[\s\S]*JENLAN MONYAK · Columns 2 from Primary Side/);
    const pinPublication=await staff.evaluate(async()=>{
        const messages=[],originalAlert=window.alert;
        window.alert=message=>messages.push(message);
        try{await toggleDuringAttendancePortal(904,'2026-11-09',true);}
        finally{window.alert=originalAlert;}
        return {messages,enabled:publicPortalBoards.examDayFlow?.days?.['2026-11-09']?.attendanceEnabled};
    });
    assert.equal(pinPublication.enabled,true,JSON.stringify(pinPublication));
    const pinPanel=visitor.locator('#public-attendance-panel');
    await pinPanel.getByText(/Lead invigilator: MRS. E.T. ZIRDO/).waitFor();
    assert.match(await pinPanel.innerText(),/JENLAN MONYAK · Columns 2 from Primary Side/);
    assert.doesNotMatch(await pinPanel.innerText(),/731/);
    console.log('PASS: MP Hall lead and non-overlapping columns appear on the baggage slip and public PIN screen');
    console.log('PASS: Stage 2 opens without saved room inventory and vault withdrawal preserves shared directories and other exams');
    console.log('PASS: TT IC report publishes from inside the planner to numbered public slot 8, updates explicitly, shares a public PDF, preserves multiple dates and stops one date at a time');
};
