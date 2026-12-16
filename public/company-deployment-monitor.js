import { escapeHtml } from './core.js';
import { bangkokToday } from './deployment-dates.js';
const esc = value => escapeHtml(String(value ?? ''));
const requestByOf = item => String(item?.requestedBy || item?.requestBy || item?.RequestBy || item?.requestedFor || '').trim();
const labels = { complete: 'สำเร็จ', 'build fail': 'Build ล้มเหลว', 'deploy fail': 'Deploy ล้มเหลว', 'cancel deploy': 'ยกเลิก', building: 'กำลัง Build' };
const isComplete = item => String(item?.status || '').trim().toLowerCase() === 'complete';
const environments = ['Development', 'Staging', 'Production', 'Other'];
export function initCompanyMonitor() {
  const host = document.createElement('section'); host.id = 'companyMonitor'; host.hidden = true;
  host.innerHTML = `<div class="deployment-heading"><div><p class="deployment-kicker">Company deployment monitor</p><h1>Monitor งานประจำวัน</h1><p>ข้อมูลจากระบบ Monitor บริษัท · จบทั้งหมดรวมงานสำเร็จ ล้มเหลว และยกเลิก</p></div><div class="heading-actions"><button type="button" class="secondary-button" id="companyExport">Export Log</button><button type="button" class="primary-button" id="companyRefresh">Refresh</button></div></div>
    <div class="deployment-card tracking-filters"><label>ค้นหา Project / ประเภท / Build / Commit / ผู้ขอ<input id="companySearch" type="search"></label><label>วันที่ข้อมูล<input id="companyDate" type="date" value="${bangkokToday()}" max="${bangkokToday()}"></label></div>
    <p id="companyMessage" role="status" aria-live="polite">ยังไม่ได้โหลดข้อมูล</p><p id="companyCoverage" class="heading-help">อ่านประวัติจาก Azure ตามวัน Update ของ Monitor · เก็บเบื้องหลังทุก 1 นาที · หน้าจอ Refresh ด้วยตนเอง</p><p class="heading-help">กดชื่อ Project เพื่อดูทุกงานของวันนั้น · กลับมาสำเร็จอิง Monitor ใน Project / Environment / ประเภท / Branch เดียวกัน ยังไม่ยืนยัน Commit หรือ Artifact</p><div id="companyBoard" class="company-board"></div><dialog id="companyProjectDetail" class="company-project-detail" aria-labelledby="companyProjectTitle"><button type="button" id="companyProjectClose" class="secondary-button">ปิด</button><div id="companyProjectBody"></div></dialog>`;
  document.querySelector('.deployment-content').append(host);
  const developmentToggle = document.createElement('button');
  developmentToggle.type = 'button'; developmentToggle.className = 'secondary-button';
  developmentToggle.textContent = 'View Development'; developmentToggle.style.margin = '0 0 8px';
  host.querySelector('#companyBoard').classList.add('company-hide-development');
  host.querySelector('#companyBoard').before(developmentToggle);
  const nav = document.querySelector('.nav-links');
  const tab = document.createElement('button'); tab.type = 'button'; tab.className = 'nav-link'; tab.textContent = 'Monitor งานประจำวัน'; nav.prepend(tab);
  nav.addEventListener('click', event => {
    if (!event.target.closest('.nav-link')) return;
    for (const id of ['view-events', 'prTracking', 'companyMonitor']) document.getElementById(id).hidden = true;
    nav.querySelectorAll('.nav-link').forEach(link => link.classList.remove('nav-link-active'));
  }, true);
  const $ = id => document.getElementById(id);
  let items = null, pending = false, tracking = null;
  const selectedStatuses = new Map();
  const projectViews = new Map();
  const time = value => value ? new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '-';
  const elapsed = seconds => seconds < 60 ? `${seconds} วินาที` : seconds < 3600 ? `${Math.floor(seconds / 60)} นาที` : `${Math.floor(seconds / 3600)} ชม. ${Math.floor(seconds % 3600 / 60)} นาที`;
  const buildLink = item => item ? `<a href="https://dev.azure.com/buzzebees/Buzzebees/_build/results?buildId=${encodeURIComponent(item.azureBuildId || item.id.replace(/_[MP]$/, ''))}" target="_blank" rel="noreferrer">${esc(item.id)}</a>` : '-';
  const projectLink = (project, environment) => `<button type="button" class="company-project-link" data-project="${esc(project)}" data-env="${esc(environment)}">${esc(project)}</button>`;
  const matchForItem = item => {
    for (const project of tracking?.projects || []) for (const failure of project.failures || []) {
      if (String(failure.failed?.id) === String(item.id)) return { side: 'failed', match: failure };
      if (String(failure.recovery?.id) === String(item.id)) return { side: 'recovery', match: failure };
    }
    return null;
  };
  const correlationText = failure => ({
    'same-build': 'จับคู่แล้ว · Build เดิม',
    'same-pipeline': 'จับคู่แล้ว · Pipeline เดิม',
    'same-commit-cross-pipeline': 'จับคู่แล้ว · Pipeline เปลี่ยน',
    'same-commit-cross-project': 'จับคู่แล้ว · Project/Type เปลี่ยน',
    'legacy-replacement': 'จับคู่แล้ว · Legacy Mapping'
  }[failure?.correlationType] || 'ยังไม่ยืนยันการจับคู่');
  const correlationClass = failure => failure?.manual ? 'company-correlation company-correlation-manual' : failure?.recovery ? `company-correlation company-correlation-${String(failure.correlationType || 'matched').replace(/[^a-z0-9-]/gi, '-')}` : 'company-correlation company-correlation-pending';
  const correlationReason = failure => {
    if (failure?.manual) return { label: 'ยืนยันโดยผู้ดูแล', tone: 'manual', detail: 'ปิดประเด็นด้วยการยืนยันแบบ manual' };
    if (!failure?.recovery) return { label: failure?.candidate ? 'หลักฐานไม่พอ' : 'ยังไม่พบคู่', tone: 'pending', detail: failure?.candidate ? 'พบ Complete ภายหลัง แต่ยังยืนยันว่าเป็นงานใหม่หลัง Fail ไม่ได้' : 'ยังไม่พบ Build Success ที่ผ่านเงื่อนไขภายในวันเดียวกัน' };
    const map = { 'same-build': ['Build เดิม', 'Build ID เดียวกันเปลี่ยนจาก Fail เป็น Success'], 'same-pipeline': ['Pipeline เดิม', 'Project / Environment / Type / Branch เดียวกัน และเป็นงานถัดไป'], 'same-commit-cross-pipeline': ['Commit เดียวกัน · Pipeline เปลี่ยน', 'Commit ตรงกัน แม้ Pipeline ต่างกัน'], 'same-commit-cross-project': ['Commit เดียวกัน · Project/Type เปลี่ยน', 'Commit ตรงกัน แต่ Project หรือประเภทต่างกัน'], 'legacy-replacement': ['Legacy Mapping', 'จับคู่จากกฎ mapping เดิมของระบบ'] };
    const [label, detail] = map[failure.correlationType] || ['จับคู่แล้ว', 'ระบบพบงาน Success ที่สัมพันธ์กับ Fail'];
    return { label, tone: failure.confidence === 'high' ? 'high' : 'medium', detail, confidence: failure.confidence === 'high' ? 'ความมั่นใจสูง' : 'ความมั่นใจปานกลาง' };
  };
  const matchEvidence = failure => { const reason = correlationReason(failure); return `<div class="match-evidence match-evidence-${reason.tone}"><strong>${esc(reason.label)}</strong><span>${esc(reason.detail)}</span>${reason.confidence ? `<small>${esc(reason.confidence)}${failure.evidence === 'complete-after-deploy-failure-same-commit' ? ' · Success เสร็จหลัง Deploy fail' : ''}</small>` : ''}${failure.recovery ? `<small>Fail ${esc(failure.failed?.id)} → Success ${esc(failure.recovery.id)}</small>` : ''}</div>`; };
  function card(item) {
    const link = item.azureBuildId ? `https://dev.azure.com/buzzebees/Buzzebees/_build/results?buildId=${encodeURIComponent(item.azureBuildId)}` : '';
    const tone = item.status === 'complete' ? 'success' : item.status.includes('fail') ? 'failure' : 'pending';
    const relation = matchForItem(item);
    const relationText = relation?.match?.manual ? 'ยืนยันโดยผู้ดูแล' : relation?.match?.recovery ? correlationText(relation.match) : item.status.includes('fail') ? 'รอตรวจสอบ Build Success' : '';
    const relationDetail = relation?.match?.recovery ? ` · ${relation.side === 'failed' ? `Success ${relation.match.recovery.id}` : `แก้ไข Fail ${relation.match.failed.id}`} · ${relation.match.confidence === 'high' ? 'ความมั่นใจสูง' : 'ความมั่นใจปานกลาง'}${relation.match.evidence === 'complete-after-deploy-failure-same-commit' ? ' · Success เสร็จหลัง Deploy fail' : ''}` : '';
    const manualAction = item.status.includes('fail') && relation?.side === 'failed' && !relation.match.recovery && !relation.match.manual ? `<button type="button" class="company-manual-confirm" data-manual-confirm="${esc(item.azureBuildId || item.id)}">ยืนยันโดยผู้ดูแล</button>` : '';
    const resolvedClass = relation?.match?.recovery ? ' company-card-recovered' : relation?.match?.manual ? ' company-card-manual' : '';
    const commit = String(item.commitId || '').trim();
    const commitLabel = commit ? commit.slice(0, 8) : 'ไม่พบ Commit';
    const cdLabel = item.cdResult === 'failed' ? 'failed' : item.cdResult === 'succeeded' ? 'succeeded' : item.cdResult === 'inProgress' ? 'in progress' : 'unknown / not found';
    const cdLine = item.cdPipelineId ? `<p class="deployment-line"><strong>CI:</strong> ${esc(item.ciResult || item.adoResult || '-')} · <strong>CD:</strong> ${item.cdUrl ? `<a href="${esc(item.cdUrl)}" target="_blank" rel="noreferrer">${esc(item.cdPipelineName || item.cdPipelineId)} ${esc(cdLabel)}</a>` : `${esc(item.cdPipelineName || item.cdPipelineId)} ${esc(cdLabel)}`}</p>` : '';
    return `<article class="company-job company-${tone}${item.status === 'build fail' ? ' company-build-failed' : ''}${resolvedClass}"><div class="tracking-project-heading"><h3>${projectLink(item.project, item.environment)}</h3><span class="result-pill">${esc(labels[item.status] || item.status)}</span></div>${relationText ? `<p class="${correlationClass(relation?.match)}"><strong>${esc(relation?.match?.manual ? '✓ ยืนยันโดยผู้ดูแล' : relation?.match?.recovery ? '✓ ยืนยันการจับคู่' : '⚠ รอตรวจสอบ')}</strong> <span>${esc(relationText)}</span>${esc(relationDetail)}</p>` : ''}${manualAction}<p>${esc(item.projectType || 'ไม่ระบุประเภท')}</p>${cdLine}<dl><dt>Build / งาน</dt><dd>${link ? `<a href="${esc(link)}" target="_blank" rel="noreferrer">${esc(item.id)}</a>` : esc(item.id)}</dd><dt>Commit</dt><dd title="${esc(commit || 'ไม่พบ Commit')}">${esc(commitLabel)}</dd><dt>Branch</dt><dd>${esc(item.branch.replace(/^refs\/heads\//, ''))}</dd><dt>Request By</dt><dd>${esc(requestByOf(item) || '-')}</dd><dt>Update</dt><dd>${esc(item.updatedText)}</dd><dt>ระยะเวลา</dt><dd>${esc(item.duration || '-')}</dd></dl></article>`;
  }
  function projectSummary(env, jobs) {
    if (!tracking) return '<p>ยังไม่มีข้อมูลติดตาม Project</p>';
    const names = new Set(jobs.map(item => item.project));
    const projects = tracking.projects.filter(item => item.environment === env && names.has(item.name));
    const mode = projectViews.get(env) || 'open';
    const shown = projects.filter(item => mode === 'all' || (mode === 'open' ? item.openCount > 0 : item.failedCount > 0 && !item.openCount)).sort((a, b) => {
      const latestTime = item => Math.max(Date.parse(item.lastFailureAt) || 0, Date.parse(item.latest?.updatedAt) || 0, Date.parse(item.latest?.latestUpdateAt) || 0, Date.parse(item.asOf) || 0);
      return latestTime(b) - latestTime(a) || String(a.name).localeCompare(String(b.name));
    });
    const button = (view, label, count) => `<button type="button" class="company-status-link" data-project-view="${view}" data-env="${env}" aria-pressed="${mode === view}">${label} ${count}</button>`;
    return `<div class="company-project-summary"><h3>ติดตามปัญหาภายในวัน</h3><p>${button('open', 'ยังมีปัญหา', projects.filter(item => item.openCount).length)} · ${button('recovered', 'กลับมาสำเร็จ', projects.filter(item => item.failedCount && !item.openCount).length)} · ${button('all', 'ทุก Project', projects.length)}</p><small>จำนวน Project · Fail แยกประเภท/Branch · กดชื่อดูประวัติทั้งวัน</small>${shown.map(project => {
      const latestFailure = project.failures.find(failure => failure.failed && !failure.recovery && !failure.replacement && !failure.manual) || project.failures[0];
      const latestRecovery = project.failures.find(failure => failure.recovery)?.recovery;
      const failedCommit = String(latestFailure?.failed?.commitId || '').trim().toLowerCase();
      const projectSourceItems = [...(project.timeline || []), project.latest].filter(Boolean);
      const sameCommitSuccesses = failedCommit ? [...items, ...projectSourceItems].filter(item => isComplete(item) && String(item.commitId || '').trim().toLowerCase() === failedCommit).sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)).filter((item, index, list) => list.findIndex(candidate => String(candidate.azureBuildId || candidate.id) === String(item.azureBuildId || item.id)) === index) : [];
      if (project.latest && isComplete(project.latest) && !sameCommitSuccesses.some(item => String(item.azureBuildId || item.id) === String(project.latest.azureBuildId || project.latest.id))) sameCommitSuccesses.push(project.latest);
      const latestFailureForDisplay = project.failures.find(failure => String(failure.failed?.id) === String(project.latest?.id) && !failure.recovery && !failure.retry)?.failed;
      const latestForDisplay = latestFailureForDisplay || project.latest;
      const relationText = latestFailure?.manual ? 'ยืนยันโดยผู้ดูแล' : latestFailure?.recovery ? correlationText(latestFailure) : latestFailure?.failed?.status?.includes('fail') ? 'รอตรวจสอบ Build Success' : '';
      const relationDetail = latestFailure?.recovery ? ` · ${latestFailure.recovery.id}` : '';
      const manualAction = latestFailure?.failed?.status?.includes('fail') && !latestFailure.recovery && !latestFailure.manual ? `<button type="button" class="company-manual-confirm" data-manual-confirm="${esc(latestFailure.failed.azureBuildId || latestFailure.failed.id)}">ยืนยันโดยผู้ดูแล</button>` : '';
      const relationClass = correlationClass(latestFailure);
      const commit = String(latestFailure?.failed?.commitId || project.latest?.commitId || '').trim();
      const commitLabel = commit ? commit.slice(0, 8) : 'ไม่พบ Commit';
      return `<article class="company-job ${project.openCount ? 'company-build-failed' : 'company-success'}"><h3>${projectLink(project.name, env)}</h3><p><strong>${project.openCount ? project.retrying ? 'ยังมี Fail · กำลังลองใหม่' : 'ยังไม่พบงานสำเร็จที่ยืนยันได้' : project.failedCount ? 'กลับมาสำเร็จตาม Monitor' : 'ไม่พบ Fail'}</strong></p>${relationText ? `<p class="${relationClass}"><strong>${latestFailure.manual ? '✓ ยืนยันโดยผู้ดูแล' : latestFailure.recovery ? '✓ ยืนยันการจับคู่' : '⚠ รอตรวจสอบ'}</strong> <span>${esc(relationText)}</span>${esc(relationDetail)}</p>` : ''}${manualAction}<p>Request By : ${esc(requestByOf(latestForDisplay) || '-')}</p><p>Build fail ค้าง ${project.openBuild} · Deploy fail ค้าง ${project.openDeploy} ครั้ง</p><p>ทั้งวัน ${project.totalRuns} งาน · Fail ${project.failedCount} · กลับมาสำเร็จ ${project.recoveredCount} ครั้ง</p><p>Commit ล่าสุด <code title="${esc(commit || 'ไม่พบ Commit')}">${esc(commitLabel)}</code></p><p>ล่าสุด ${buildLink(latestForDisplay)} · ${esc(labels[latestForDisplay.status] || latestForDisplay.status)} · ${esc(time(latestForDisplay.latestUpdateAt || latestForDisplay.updatedAt))}</p>${project.openCount ? `<p>Fail ล่าสุด ${esc(time(project.lastFailureAt))} · ค้างนานสุด ${esc(elapsed(Math.max(...project.failures.filter(f => !f.recovery).map(f => f.durationSeconds))))}</p>` : ''}</article>${latestRecovery ? `<div class="company-tracked-recovery"><small>Build Success ที่จับคู่กับปัญหานี้ · ไม่นับซ้ำใน “จบทั้งหมด”</small>${card(latestRecovery)}</div>` : ''}${sameCommitSuccesses.filter(item => !latestRecovery || String(item.id) !== String(latestRecovery.id)).map(item => `<div class="company-tracked-recovery"><small>Build Success · Commit เดียวกับ Fail (${esc(commitLabel)}) · ไม่นับซ้ำใน “จบทั้งหมด”</small>${card(item)}</div>`).join('')}`;
    }).join('') || '<p>ไม่พบ Project ในกลุ่มนี้</p>'}</div>`;
  }
  function openProject(name, environment) {
    const project = tracking?.projects.find(item => item.name === name && item.environment === environment);
    if (!project) return;
    const commit = item => { const value = String(item?.commitId || '').trim(); return value ? `<span title="${esc(value)}">${esc(value.slice(0, 8))}</span>` : 'ไม่พบ Commit'; };
    $('companyProjectBody').innerHTML = `<h2 id="companyProjectTitle">${esc(name)}</h2><p>${esc(environment)} · วันที่ ${esc(tracking.date)} · ประวัติทั้งวัน ไม่จำกัดตัวกรองสถานะบนหน้าหลัก</p><p>${project.totalRuns} งาน · Fail ${project.failedCount} ครั้ง · กลับมาสำเร็จ ${project.recoveredCount} ครั้ง · Build fail ค้าง ${project.openBuild} · Deploy fail ค้าง ${project.openDeploy}</p><p class="heading-help">${esc(tracking.note)} · ระยะเวลาค้างนับถึง ${esc(time(tracking.asOf))}</p><h3>Fail และงานสำเร็จถัดไป</h3><div class="table-wrap"><table class="records-table"><thead><tr><th>งานที่ Fail / ประเภท / Branch</th><th>Commit</th><th>เวลา Fail</th><th>งานสำเร็จถัดไป</th><th>ผลติดตาม</th></tr></thead><tbody>${project.failures.map(failure => `<tr><td>${buildLink(failure.failed)} · ${esc(labels[failure.failed.status])}<br>${esc(failure.failed.projectType)} · ${esc(failure.failed.branch)}</td><td>${commit(failure.failed)}</td><td>${esc(time(failure.failed.updatedAt))}</td><td>${failure.recovery ? `${buildLink(failure.recovery)}<br>Commit ${commit(failure.recovery)}<br>${esc(time(failure.recovery.updatedAt))}<br>กลับมาสำเร็จภายใน ${esc(elapsed(failure.durationSeconds))}` : failure.candidate ? `${buildLink(failure.candidate)}<br>พบ Complete ภายหลัง แต่ยังยืนยันว่าเป็น Build ใหม่หลัง Fail ไม่ได้` : '-'}</td><td>${failure.recovery ? 'กลับมาสำเร็จตาม Monitor' : failure.retry ? `กำลังลองใหม่: ${buildLink(failure.retry)}` : failure.candidate ? 'ยังไม่ปิด Fail · หลักฐานไม่พอ' : 'ยังไม่พบงานสำเร็จภายในวันนี้'}${!failure.recovery ? `<br>ค้าง ${esc(elapsed(failure.durationSeconds))}` : ''}</td></tr>`).join('') || '<tr><td colspan="5">ไม่พบ Fail ในประวัติที่เก็บได้</td></tr>'}</tbody></table></div><h3>ทุกงานและสถานะที่ตรวจพบ · ล่าสุดก่อน</h3><div class="table-wrap"><table class="records-table"><thead><tr><th>เวลา Update</th><th>Build / งาน</th><th>Commit</th><th>ผล</th><th>ประเภท / Branch</th><th>ผู้ขอ</th><th>ระยะเวลา</th></tr></thead><tbody>${project.timeline.map(item => `<tr class="${item.status.includes('fail') ? 'company-history-failed' : ''}"><td>${esc(time(item.updatedAt))}</td><td>${buildLink(item)}</td><td>${commit(item)}</td><td>${esc(labels[item.status] || item.status)}</td><td>${esc(item.projectType)}<br>${esc(item.branch)}</td><td>${esc(item.requestedBy || '-')}</td><td>${esc(item.duration || '-')}</td></tr>`).join('')}</tbody></table></div><p class="heading-help">Build เดิมเปลี่ยนสถานะจะแสดงหลายแถว แต่ไม่นับการ polling ซ้ำเป็นงานใหม่ ประวัติจำกัดเฉพาะวันที่เลือกและข้อมูลที่ระบบเคยตรวจพบ</p>`;
    const matched = project.failures.filter(failure => failure.recovery || failure.manual).length;
    const guide = document.createElement('div');
    guide.className = 'match-inspection-guide';
    guide.innerHTML = `<strong>สรุปการจับคู่: ${matched} จับคู่แล้ว · ${project.failures.length - matched} รอตรวจสอบ</strong><span>ตรวจตามลำดับ Build เดิม → Pipeline / Project / Branch เดิม → Commit เดียวกัน โดยแต่ละแถวจะแสดงเหตุผลและความมั่นใจของระบบ</span>`;
    $('companyProjectBody').prepend(guide);
    const inspector = document.createElement('section');
    inspector.className = 'match-inspector';
    inspector.innerHTML = `<div class="match-inspector-head"><div><h3>มุมมองตรวจสอบการจับคู่</h3><p>แสดงข้อมูลจากผลจับคู่เดิมเพื่อเทียบหลักฐานได้ในจุดเดียว</p></div><div class="match-inspector-filters"><button type="button" data-match-filter="all" class="active">ทั้งหมด ${project.failures.length}</button><button type="button" data-match-filter="matched">จับคู่แล้ว ${matched}</button><button type="button" data-match-filter="pending">ต้องตรวจ ${project.failures.length - matched}</button></div></div><div class="match-inspector-list"></div>`;
    const inspectorList = inspector.querySelector('.match-inspector-list');
    const renderInspector = filter => {
      inspectorList.innerHTML = project.failures.filter(failure => filter === 'all' || (filter === 'matched' ? failure.recovery || failure.manual : !(failure.recovery || failure.manual))).map((failure, index) => {
        const failed = failure.failed || {}, recovery = failure.recovery || failure.candidate;
        const reason = correlationReason(failure);
        const field = (label, left, right) => `<div><small>${label}</small><span>${esc(left || '-')}</span><b>${right ? esc(right) : '—'}</b></div>`;
        return `<article class="match-inspector-row"><div class="match-inspector-status ${reason.tone}"><strong>${esc(reason.label)}</strong><span>${esc(reason.confidence || 'รอตรวจสอบ')}</span></div><div class="match-side match-side-fail"><label>Fail</label><strong>${buildLink(failed)}</strong>${field('Project / Type', failed.project, failed.projectType)}${field('Branch', failed.branch)}${field('Commit', failed.commitId)}${field('เวลา', time(failed.updatedAt))}</div><div class="match-arrow">→</div><div class="match-side match-side-success"><label>${failure.recovery ? 'Success' : 'Candidate'}</label>${recovery ? `<strong>${buildLink(recovery)}</strong>${field('Project / Type', recovery.project, recovery.projectType)}${field('Branch', recovery.branch)}${field('Commit', recovery.commitId)}${field('เวลา', time(recovery.updatedAt))}` : '<p>ยังไม่มีงานที่ยืนยันเป็นคู่</p>'}</div></article>`;
      }).join('') || '<p class="match-inspector-empty">ไม่พบรายการตามตัวกรอง</p>';
      inspector.querySelectorAll('[data-match-filter]').forEach(button => button.classList.toggle('active', button.dataset.matchFilter === filter));
    };
    renderInspector('all');
    inspector.addEventListener('click', event => { const button = event.target.closest('[data-match-filter]'); if (button) renderInspector(button.dataset.matchFilter); });
    guide.after(inspector);
    $('companyProjectDetail').showModal();
  }
  function render() {
    if (!items) return;
    const search = $('companySearch').value.trim().toLowerCase(), day = $('companyDate').value;
    const filteredRows = items.filter(item => (!day || item.updatedAt.startsWith(day)) && (!search || [item.project, item.projectType, item.id, item.requestedBy, item.branch, item.commitId].join(' ').toLowerCase().includes(search)));
    const latest = new Map();
    for (const item of filteredRows) {
      const buildId = String(item.azureBuildId || item.id || '').replace(/_[MP]$/, '');
      // Azure Build ID is globally unique; project type can vary between monitor sources.
      // Keep the latest metadata instead of rendering the same build as multiple cards.
      const key = buildId ? `build:${buildId}` : ['fallback', item.environment, item.project, item.projectType, item.branch, item.id].join('|');
      const previous = latest.get(key);
      if (!previous || Date.parse(item.updatedAt) >= Date.parse(previous.updatedAt)) latest.set(key, item);
    }
    const rows = [...latest.values()];
    const recoveryPairs = new Map();
    tracking?.projects?.forEach(project => project.failures?.forEach(failure => {
      if (!failure.recovery) return;
      const failedId = String(failure.failed?.id || '');
      const recoveryId = String(failure.recovery?.id || '');
      if (failedId && recoveryId) { recoveryPairs.set(failedId, failedId); recoveryPairs.set(recoveryId, failedId); }
    }));
    rows.sort((a, b) => {
      const pairA = recoveryPairs.get(String(a.id)) || '';
      const pairB = recoveryPairs.get(String(b.id)) || '';
      if (pairA !== pairB) return pairA.localeCompare(pairB) || String(a.project).localeCompare(String(b.project));
      return (Date.parse(a.updatedAt) || 0) - (Date.parse(b.updatedAt) || 0);
    });
    $('companyBoard').innerHTML = environments.filter(env => env !== 'Other' || rows.some(item => item.environment === env)).map(env => {
      const sourceJobs = filteredRows.filter(item => item.environment === env), jobs = rows.filter(item => item.environment === env), finished = jobs.filter(item => item.terminal), running = jobs.filter(item => !item.terminal);
      const count = status => jobs.filter(item => item.status === status).length;
      const selected = selectedStatuses.get(env) || '';
      const newestFirst = (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0);
      const visible = (selected ? finished.filter(item => item.status === selected) : finished).sort(newestFirst);
      const statusButton = (status, label, number) => `<button type="button" class="company-status-link" data-env="${env}" data-status="${status}" aria-pressed="${selected === status}" aria-label="${esc(env)}: ${esc(label)} ${number} รายการ">${esc(label)} ${number}</button>`;
      const duplicateCount = Math.max(0, sourceJobs.length - jobs.length);
      return `<section class="company-column company-env-${env.toLowerCase()}"><h2>${env}</h2><div class="deployment-card"><strong>${statusButton('', 'จบทั้งหมด', finished.length)} Build ไม่ซ้ำ</strong><p class="company-status-links">${statusButton('complete', 'สำเร็จ', count('complete'))} · ${statusButton('build fail', 'Build fail', count('build fail'))} · ${statusButton('deploy fail', 'Deploy fail', count('deploy fail'))} · ${statusButton('cancel deploy', 'ยกเลิก', count('cancel deploy'))}</p><small>รายการจาก API: ${sourceJobs.length} · Build ไม่ซ้ำที่แสดง: ${jobs.length} · รวมรายการซ้ำ: ${duplicateCount}<br>${new Set(jobs.map(item => item.project)).size} Project · กดสถานะเพื่อดูรายการ</small></div>${projectSummary(env, jobs)}${selected ? '' : `<h3>กำลังทำ ${running.length}</h3>${running.sort(newestFirst).map(card).join('') || '<p>ไม่มีงานกำลังทำ</p>'}`}<h3 aria-live="polite">${esc(selected ? labels[selected] : 'จบแล้ว')} ${visible.length}</h3>${visible.map(card).join('') || '<p>ไม่พบรายการสถานะนี้</p>'}</section>`;
    }).join('');
    document.querySelectorAll('.company-project-summary').forEach(summary => {
      [...summary.querySelectorAll(':scope > article.company-job')].forEach(article => {
        if (article.parentElement.classList.contains('company-pair-group')) return;
        const group = document.createElement('div');
        group.className = `company-pair-group ${article.classList.contains('company-build-failed') ? 'pair-open' : 'pair-resolved'}`;
        const heading = document.createElement('div');
        heading.className = 'company-pair-heading';
        heading.innerHTML = `<strong>${article.classList.contains('company-build-failed') ? 'Fail ที่ต้องติดตาม' : 'คู่ที่ติดตามแล้ว'}</strong><span>กดดูรายละเอียดเพื่อเทียบ Fail กับ Success</span>`;
        article.before(group); group.append(heading, article);
        let next = group.nextElementSibling;
        while (next?.classList.contains('company-tracked-recovery')) { const recovery = next; next = next.nextElementSibling; group.append(recovery); }
        const hasRelatedSuccess = Boolean(group.querySelector('.company-tracked-recovery'));
        heading.innerHTML = `<strong>${hasRelatedSuccess ? '⚠️ Fail ที่ต้องติดตาม' : '🚨 Fail ที่ต้องติดตาม'}</strong><span>${hasRelatedSuccess ? 'มี Success ที่สัมพันธ์กันแล้ว · รอตรวจสอบ' : 'ยังไม่มี Success ที่จับคู่ได้'}</span>`;
        group.classList.toggle('pair-review', hasRelatedSuccess);
        group.classList.toggle('pair-unmatched', !hasRelatedSuccess);
      });
      summary.querySelectorAll('.company-pair-group > article.company-job').forEach(article => {
        const factLabels = ['Request By :', 'Build fail ค้าง', 'ทั้งวัน', 'Commit ล่าสุด', 'ล่าสุด', 'Fail ล่าสุด'];
        const facts = [...article.querySelectorAll(':scope > p')].filter(p => factLabels.some(label => p.textContent.trim().startsWith(label)));
        if (!facts.length) return;
        const panel = document.createElement('div'); panel.className = 'company-summary-facts';
        const left = document.createElement('div'); left.className = 'company-summary-facts-left';
        const right = document.createElement('div'); right.className = 'company-summary-facts-right';
        facts.forEach((fact, index) => (index < 3 ? left : right).append(fact));
        panel.append(left, right); article.append(panel);
      });
    });
  }
  async function load() {
    if (pending) return;
    const requestedDay = $('companyDate').value;
    if (!requestedDay) { items = null; $('companyBoard').replaceChildren(); $('companyMessage').textContent = 'กรุณาเลือกวันที่ในปฏิทิน'; return; }
    pending = true; $('companyRefresh').disabled = true; items = null; tracking = null; $('companyProjectDetail').close(); $('companyBoard').replaceChildren(); $('companyMessage').textContent = `กำลังอ่านประวัติวันที่ ${requestedDay} จาก Azure...`;
    try {
      const response = await fetch(`/api/company-deployment-monitor?date=${encodeURIComponent(requestedDay)}`, { credentials: 'same-origin', signal: AbortSignal.timeout(30000) });
      const body = await response.json(); if (!response.ok || !body.ok || !Array.isArray(body.items)) throw new Error(body.error || 'อ่านข้อมูลไม่สำเร็จ');
      if ($('companyDate').value !== requestedDay) return;
      items = body.items;
      tracking = body.tracking || null;
      const info = body.archive || {};
      const time = value => value ? new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : 'ยังไม่มี';
      $('companyMessage').textContent = info.snapshotId ? `ประวัติวันที่ ${requestedDay} · รายการจาก API ${items.length} รายการ · Card ใช้ Build ไม่ซ้ำ · บันทึกล่าสุด ${time(info.savedAt)}` : `ยังไม่มีข้อมูลที่บันทึกไว้สำหรับวันที่ ${requestedDay} (ไม่ได้หมายความว่าวันนี้ไม่มีงาน)`;
      const stale = !info.lastSuccessAt || Date.now() - Date.parse(info.lastSuccessAt) > 5 * 60000;
      $('companyCoverage').textContent = `${info.note || ''} · เริ่มเก็บ ${time(info.collectionStartedAt)} · เก็บสำเร็จล่าสุด ${time(info.lastSuccessAt)}${info.lastAttemptStatus === 'failed' || stale ? ' · ⚠ ข้อมูลอาจไม่ล่าสุด: งานเก็บข้อมูลขัดข้องหรือยังไม่สำเร็จใน 5 นาทีที่ผ่านมา' : ''}`;
      render();
    } catch (error) { if ($('companyDate').value === requestedDay) { items = null; $('companyBoard').replaceChildren(); $('companyMessage').textContent = error.name === 'TimeoutError' ? 'อ่านข้อมูลเกินเวลา กรุณากด Refresh อีกครั้ง' : error.message; } }
    finally { pending = false; $('companyRefresh').disabled = false; if ($('companyDate').value !== requestedDay) load(); }
  }
  tab.addEventListener('click', () => { document.body.classList.add('monitor-default'); host.hidden = false; tab.classList.add('nav-link-active'); if (!items) load(); });
  $('companyRefresh').addEventListener('click', load);
  $('companyExport').addEventListener('click', async () => {
    const day = $('companyDate').value;
    if (!day) { $('companyMessage').textContent = 'กรุณาเลือกวันที่ก่อน Export'; return; }
    const button = $('companyExport');
    button.disabled = true;
    try {
      const response = await fetch(`/api/company-deployment-monitor-export?date=${encodeURIComponent(day)}`, { credentials: 'same-origin', signal: AbortSignal.timeout(60000) });
      if (!response.ok) {
        const contentType = response.headers.get('content-type') || '';
        const body = contentType.includes('application/json') ? await response.json() : null;
        throw new Error(body?.error || `Export failed (${response.status})`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = `deployment-monitor-${day}.xlsx`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      $('companyMessage').textContent = `สร้าง Deployment Log สำหรับวันที่ ${day} แล้ว`;
    } catch (error) { $('companyMessage').textContent = `Export ไม่สำเร็จ: ${error.message}`; }
    finally { button.disabled = false; }
  });
  $('companyBoard').addEventListener('click', event => {
    const manual = event.target.closest('[data-manual-confirm]');
    if (manual) {
      if (!confirm('ยืนยันว่าได้ตรวจสอบ Build นี้แล้ว และไม่ต้องติดตามต่อใช่หรือไม่?')) return;
      manual.disabled = true;
      fetch('/api/company-deployment-monitor/override', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ date: $('companyDate').value, buildId: manual.dataset.manualConfirm }) }).then(response => response.json().then(body => ({ response, body }))).then(({ response, body }) => { if (!response.ok || !body.ok) throw new Error(body.error || 'ยืนยันไม่สำเร็จ'); load(); }).catch(error => { manual.disabled = false; $('companyMessage').textContent = error.message; });
      return;
    }
    const project = event.target.closest('.company-project-link');
    if (project) { openProject(project.dataset.project, project.dataset.env); return; }
    const view = event.target.closest('[data-project-view]');
    if (view) {
      projectViews.set(view.dataset.env, view.dataset.projectView); render();
      [...$('companyBoard').querySelectorAll('[data-project-view]')].find(item => item.dataset.env === view.dataset.env && item.dataset.projectView === view.dataset.projectView)?.focus({ preventScroll: true });
      return;
    }
    const button = event.target.closest('.company-status-link');
    if (!button) return;
    const { env, status } = button.dataset;
    selectedStatuses.set(env, selectedStatuses.get(env) === status ? '' : status);
    render();
    [...$('companyBoard').querySelectorAll('.company-status-link')].find(item => item.dataset.env === env && item.dataset.status === status)?.focus({ preventScroll: true });
  });
  $('companySearch').addEventListener('input', render);
  $('companyProjectClose').addEventListener('click', () => $('companyProjectDetail').close());
  $('companyProjectDetail').addEventListener('click', event => {
    if (event.target === $('companyProjectDetail')) $('companyProjectDetail').close();
  });
  $('companyDate').addEventListener('change', () => { selectedStatuses.clear(); load(); });
  developmentToggle.addEventListener('click', () => {
    const hidden = $('companyBoard').classList.toggle('company-hide-development');
    developmentToggle.textContent = hidden ? 'View Development' : 'Hide Development';
  });
  return { activate: () => tab.click() };
}
