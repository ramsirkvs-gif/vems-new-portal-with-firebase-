(() => {
    const fileInput = document.getElementById('faculty-pdf-file');
    const status = document.getElementById('faculty-pdf-status');
    const review = document.getElementById('faculty-pdf-review');
    const apply = document.getElementById('faculty-pdf-apply');
    const reviewNew = document.getElementById('faculty-new-allotments');
    const ctPdf = '4d5429be27591d16a2d51c67c08bc05e00f948b213833c5bd5b3700f11bb2578';
    const subjectPdf = '06b36cbd552d9a3d7ccb7eee905dbca8801f14da0825fe794673e1e3ae1daa1f';
    const aliases = {
        ADESHCHOUDHARY: ['ADESHCHOUDHRY'], BHAIRVIYADAV: ['BHAIRVI'],
        EJUMTAIPODIAZIRDO: ['ETZIRDO'], LAISHRAMGANGADEVI: ['LGANGADEVI'],
        PARTHAPROTIMBORAH: ['PARTHAPBORAH'], SANTOSHKUMARVERMA: ['SKVERMA'],
        TUSHAR: ['TUSSHAR'], RALLORIPA: ['RALORIPA'],
        SANKHILWILLIAMLAMKANG: ['SWILLIAML'], SUSHIL: ['SUSHILYADAV'],
        ONTASKMRAVINASHXANDXII: ['AVINASHSINGH']
    };
    const newFaculty = {
        NAGENDRARAI: 'PGT-Chemistry', AMALMANDAL: 'PGT-Computer Science',
        TAKENLUCHI: 'Computer Instructor-2', POKLIKAYI: 'Vocational Instructor'
    };
    const subjectAliases = [
        ['AI', 'ARTIFICIALINTELLIGENCE'], ['DL', 'DIGITALLITERACY'],
        ['CS', 'COMPUTERSCIENCE'], ['IP', 'INFORMATICSPRACTICES'],
        ['MATHS', 'MATHEMATICS'], ['WORKEXPERIANCE', 'WORKEXPERIENCE'],
        ['BST', 'BSTD', 'BUSINESSSTUDIES'], ['POLITICALSCIENCE', 'POLSCI'],
        ['SOCIALSCIENCE', 'SOCIALSTUDIES'], ['COMPUTERLITERACY', 'COMPUTERLIT'],
        ['COUNSELING', 'COUNSELLING']
    ];
    let preview;
    let loading = 0;

    function nameKey(name) {
        return finalFacultyNameKey(name);
    }

    function findFaculty(name) {
        const key = nameKey(name);
        const keys = new Set([key, ...(aliases[key] || [])]);
        return teachers.filter(teacher => keys.has(nameKey(teacher.name)));
    }

    function subjectKey(subject) {
        const key = normalizedSubjectMatch(subject);
        return subjectAliases.find(group => group.includes(key))?.[0] || key;
    }

    function eligible() {
        if (selectedAcademicSession !== '2026-27' || (systemSettings.activeSession || DEFAULT_ACADEMIC_SESSION) !== selectedAcademicSession) {
            status.textContent = 'Open the active 2026–27 session to use these PDFs.';
            return false;
        }
        if (!canEditSharedData('principal')) {
            status.textContent = 'Sign in as Principal with live sync connected to update this roster.';
            return false;
        }
        return true;
    }

    function ctChanges(rows) {
        return rows.flatMap(([cls, sec, ct, coCt]) => {
            const key = `${cls}-${sec}`;
            return Object.entries({ ct, coCt }).flatMap(([field, name]) => {
                const label = `${key} · ${field === 'ct' ? 'CT' : 'Co-CT'}`;
                const matches = findFaculty(name);
                const record = classTeacherAssignments[key];
                if (!Object.hasOwn(sectionConfigs, key)) return [{ issue: `${label}: section is missing in VEMS.` }];
                if (matches.length !== 1) return [{ issue: `${label}: check the faculty record for ${name}.` }];
                const after = matches[0].name;
                const before = record?.[field] || '';
                return before === after ? [] : [{ label, before, after, key, field, record }];
            });
        });
    }

    function subjectChanges(rows, onlyNewFaculty = false) {
        const proposals = new Map();
        const changes = [];
        const included = name => !onlyNewFaculty || Object.hasOwn(newFaculty, nameKey(name));
        rows.forEach(([name, cls, sec, sourceSubject]) => {
            const key = `${cls}-${sec}`;
            const config = sectionConfigs[key];
            const subjects = [...new Set(Array.isArray(config) ? config : Object.values(config?.subjects || {}))].filter(s => subjectKey(s) === subjectKey(sourceSubject));
            if (subjects.length !== 1) {
                if (included(name)) changes.push({ issue: `${key} · ${sourceSubject}: check the VEMS subject mapping for ${name}.`, mapping: true });
                return;
            }
            const subject = subjects[0];
            const slot = JSON.stringify([cls, sec, subject]);
            if (!proposals.has(slot)) proposals.set(slot, new Set());
            proposals.get(slot).add(name);
        });
        for (const [slot, names] of proposals) {
            const reviewNames = [...names].filter(included);
            if (!reviewNames.length) continue;
            const [cls, sec, subject] = JSON.parse(slot);
            const label = `${cls}-${sec} · ${subject}`;
            const matchesSlot = allotment => String(allotment.cls) === cls && String(allotment.sec) === sec && allotmentSubjectParts(allotment.subject).some(part => subjectKey(part) === subjectKey(subject));
            const owners = teachers.filter(teacher => (teacher.allotments || []).some(matchesSlot));
            const sharedKeys = ['AMALMANDAL', 'TAKENLUCHI'];
            const shared = cls === '6' && ['A','B','C','D'].includes(sec) && subjectKey(subject) === 'DL' && [...names, ...owners.map(t => t.name)].every(name => sharedKeys.includes(nameKey(name)));
            if (names.size > 1 && !shared) {
                changes.push({ issue: `${label}: review multiple timetable teachers (${[...names].join(', ')}).` });
                continue;
            }
            for (const name of reviewNames) {
                const matches = findFaculty(name);
                const target = matches[0];
                const desig = newFaculty[nameKey(name)];
                if (matches.length > 1 || (!target && !desig)) {
                    changes.push({ issue: `${label}: check the faculty record for ${name}.` });
                    continue;
                }
                if (owners.includes(target)) continue;
                const previous = owners.length === 1 ? owners[0] : null;
                const previousAllotments = (previous?.allotments || []).filter(matchesSlot);
                const transfer = !shared && previousAllotments.length === 1
                    && allotmentSubjectParts(previousAllotments[0].subject).length === 1;
                if (owners.length && !shared && !transfer) {
                    changes.push({ issue: `${label}: review ${owners.map(t => t.name).join(', ')} → ${name}.` });
                    continue;
                }
                const allotment = { cls, sec, subject };
                if (transfer) {
                    const saved = previousAllotments[0];
                    const originalSetter = saved.qpSetter;
                    const qpSetter = !originalSetter || originalSetter === 'Self' ? previous.name
                        : originalSetter.startsWith('TEAM::') ? originalSetter.replace(/\bSelf\b/g, String(previous.id))
                        : originalSetter;
                    const evaluator = !saved.evaluator || saved.evaluator === 'Self' ? previous.name : saved.evaluator;
                    Object.assign(allotment, saved, { cls, sec, subject, qpSetter, evaluator });
                }
                changes.push({ label, before: owners.map(t => t.name).join(', '), after: target?.name || name, target, desig, previous: transfer ? previous : null, matchesSlot, allotment, shared });
            }
        }
        return changes;
    }

    function display(changes) {
        review.replaceChildren();
        const issues = document.createElement('details');
        const summary = document.createElement('summary');
        issues.append(summary);
        let count = 0;
        let unmapped = 0;
        changes.forEach((item, index) => {
            const row = document.createElement(item.issue ? 'p' : 'label');
            row.className = 'block rounded border p-2';
            if (item.issue) {
                row.append(item.issue);
                issues.append(row);
                if (item.mapping) unmapped++;
                return;
            }
            count++;
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = index;
            checkbox.className = 'mr-2';
            row.append(checkbox, item.shared && item.before
                ? `${item.label}: Add ${item.after} alongside ${item.before}`
                : `${item.label}: ${item.before || 'Unassigned'} → ${item.after}`);
            review.append(row);
        });
        const skipped = changes.length - count;
        if (skipped) {
            summary.textContent = `Review ${skipped} excluded rows`;
            review.append(issues);
        }
        status.textContent = count
            ? `${count} changes available. Tick the rows you want to save. ${unmapped} rows have no unique VEMS subject mapping.`
            : `No changes can be saved from this PDF. Matching assignments may already be up to date. ${unmapped} rows have no unique VEMS subject mapping.`;
        apply.disabled = true;
    }

    review.addEventListener('change', () => { apply.disabled = !review.querySelector('input:checked'); });

    function baseline(kind) {
        return JSON.stringify(kind === 'ct' ? [teachers, classTeacherAssignments, sectionConfigs] : [teachers, sectionConfigs]);
    }

    function resetPreview() {
        const request = ++loading;
        preview = null;
        review.replaceChildren();
        apply.disabled = true;
        status.textContent = '';
        return request;
    }

    async function loadRosterPreview(request, key, onlyNewFaculty = false) {
        const response = await fetch('faculty-pdf-rosters.json');
        if (!response.ok) throw new Error('The roster data could not be loaded.');
        const rows = (await response.json())['2026-27'][key];
        if (request !== loading || !eligible()) return;
        if (!Array.isArray(rows)) throw new Error('Choose the supplied 2026–27 master TT.pdf or CTs .PDF. This upload supports those two documents.');
        const kind = key === ctPdf ? 'ct' : 'teachers';
        const changes = kind === 'ct' ? ctChanges(rows) : subjectChanges(rows, onlyNewFaculty);
        preview = { kind, changes, baseline: baseline(kind), store: sharedStore };
        display(changes);
    }

    fileInput.addEventListener('change', async () => {
        const request = resetPreview();
        const file = fileInput.files[0];
        if (!file || !eligible()) return;
        status.textContent = 'Checking the uploaded PDF…';
        try {
            const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
            const key = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
            await loadRosterPreview(request, key);
        } catch (error) {
            if (request === loading) status.textContent = error.message;
        }
    });

    reviewNew.addEventListener('click', async () => {
        const request = resetPreview();
        fileInput.value = '';
        if (!eligible()) return;
        status.textContent = 'Checking the saved class and subject allotments…';
        try {
            await loadRosterPreview(request, subjectPdf, true);
        } catch (error) {
            if (request === loading) status.textContent = error.message;
        }
    });

    apply.addEventListener('click', async () => {
        if (!preview || !eligible()) return;
        const { kind, changes, store, baseline: before } = preview;
        if (store !== sharedStore || before !== baseline(kind)) {
            status.textContent = 'VEMS changed while you were reviewing. Open the roster review again to refresh the comparison.';
            apply.disabled = true;
            fileInput.value = '';
            return;
        }
        const selected = [...review.querySelectorAll('input:checked')].map(input => changes[Number(input.value)]);
        if (!selected.length) return;
        apply.disabled = fileInput.disabled = reviewNew.disabled = true;
        const collection = kind === 'ct' ? 'classTeacherAssignments' : 'teachers';
        const expected = new Map();
        const snapshot = store.view(collection) || {};
        const expect = key => expected.set(String(key), { path: [String(key)], value: cloneData(snapshot[key] ?? null) });
        try {
            if (kind === 'ct') {
                classTeacherAssignments = { ...classTeacherAssignments };
                selected.forEach(({ key, field, after }) => {
                    expect(key);
                    classTeacherAssignments[key] = { ...classTeacherAssignments[key], [field]: after };
                });
            } else {
                teachers = cloneData(teachers);
                const created = new Map();
                for (const change of selected) {
                    if (change.previous) {
                        const previous = teachers.find(teacher => teacher.id === change.previous.id);
                        expect(previous.id);
                        previous.allotments = previous.allotments.filter(item => !change.matchesSlot(item));
                    }
                    let target = change.target ? teachers.find(teacher => teacher.id === change.target.id) : created.get(change.after);
                    if (!target) {
                        target = { id: newRecordId(), name: change.after, desig: change.desig, allotments: [] };
                        created.set(change.after, target);
                        teachers.push(target);
                    }
                    expect(target.id);
                    target.allotments = sortedFacultyAllotments([...(target.allotments || []), change.allotment]);
                }
            }
            const saved = await saveData([collection], { [collection]: [...expected.values()] });
            status.textContent = saved ? `Saved ${selected.length} selected roster changes.` : 'VEMS did not confirm the update. Check the sync status and reopen the review.';
            if (saved) {
                renderTeachers();
                renderFacultyDisplayOrder();
                renderClassTeacherCoordinationTable();
            }
        } catch (error) {
            restoreSharedValues([collection]);
            status.textContent = error.message;
        } finally {
            preview = null;
            review.replaceChildren();
            fileInput.value = '';
            fileInput.disabled = reviewNew.disabled = false;
        }
    });
})();
