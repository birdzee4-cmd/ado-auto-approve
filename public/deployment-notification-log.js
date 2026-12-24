import { escapeHtml } from './core.js';

const $ = id => document.getElementById(id);
const esc = value => escapeHtml(String(value ?? '-'));
const date = value => value ? new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '—';
let items = [];
let connected = false;
let currentPage = 1;
const pageSize = 20;

function currentTargetDate() {
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function badge(value) {
  const status = String(value || 'Unknown');
  const lower = status.toLowerCase();
  const kind = lower === 'sent' || status === 'ส่งแล้ว' ? 'sent' : lower === 'notrequired' || status === 'ไม่ต้องส่ง' ? 'not-required' : lower === 'failed' || status === 'ส่งไม่สำเร็จ' ? 'failed' : lower === 'pending' || status === 'รอดำเนินการ' ? 'pending' : '';
  return `<span class="badge ${kind}">${esc(status)}</span>`;
}

function statusLabel(value) {
  const status = String(value || '').trim().toLowerCase();
  return status === 'sent' ? 'ส่งแล้ว' : status === 'failed' ? 'ส่งไม่สำเร็จ' : status === 'pending' ? 'รอดำเนินการ' : status === 'notrequired' ? 'ไม่ต้องส่ง' : status === 'skipped' ? 'ข้ามการส่ง' : 'ยังไม่ทราบผล';
}

function isNotRequiredProject(value) {
  return /\b(?:UAT|SIT)\b|\bGo\s+Live\b/i.test(String(value || ''));
}

function deliveryStatus(value, sentAt, projectName) {
  if (isNotRequiredProject(projectName)) return 'NotRequired';
  const rawStatus = value && typeof value === 'object' ? value.Value ?? value.value ?? '' : value;
  const status = String(rawStatus || '').trim();
  const lower = status.toLowerCase();
  const isUnconfirmed = !status || lower === 'pending' || lower === 'unknown' || status === 'รอดำเนินการ' || status === 'ยังไม่ทราบผล';
  return sentAt && isUnconfirmed ? 'Sent' : status;
}

function updateSourceStatusOptions() {
  const select = $('sourceStatusFilter');
  const selected = select.value;
  const values = [...new Set(items.map(item => String(item.SourceStatus ?? item.sourceStatus ?? '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  select.innerHTML = '<option value="">ทุกสถานะ</option>' + values.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('');
  if (values.includes(selected)) select.value = selected;
}

function render() {
  const project = $('projectFilter').value.trim().toLowerCase();
  const id = $('idFilter').value.trim();
  const sourceStatus = $('sourceStatusFilter').value;
  const teams = $('teamsFilter').value;
  const line = $('lineFilter').value;
  const rows = items.filter(item => (!project || String(item.ProjectName || item.projectName || '').toLowerCase().includes(project)) && (!id || String(item.TaskPlanningID ?? item.taskPlanningId ?? '').includes(id)) && (!sourceStatus || String(item.SourceStatus ?? item.sourceStatus ?? '').trim() === sourceStatus) && (!teams || deliveryStatus(item.TeamsStatus ?? item.teamsStatus, item.TeamsSentAt || item.teamsSentAt, item.ProjectName || item.projectName) === teams) && (!line || deliveryStatus(item.LineStatus ?? item.lineStatus, item.LineSentAt || item.lineSentAt, item.ProjectName || item.projectName) === line));
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  currentPage = Math.min(currentPage, pageCount);
  const start = (currentPage - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  $('statusLine').textContent = connected
    ? `${rows.length} รายการ · แสดง ${rows.length ? start + 1 : 0}–${Math.min(start + pageSize, rows.length)} · หน้า ${currentPage}/${pageCount} · อ่านจาก Notification Log`
    : 'ยังไม่มีแหล่งข้อมูล Notification Log ที่เชื่อมต่อ';
  $('rows').innerHTML = pageRows.length ? pageRows.map(item => {
    const projectName = item.ProjectName || item.projectName || '';
    const notRequired = isNotRequiredProject(projectName);
    const teamsSent = deliveryStatus(item.TeamsStatus ?? item.teamsStatus, item.TeamsSentAt || item.teamsSentAt, projectName) === 'Sent';
    const projectClass = notRequired ? 'project-not-required' : teamsSent ? 'project-teams-sent' : '';
    return `<tr><td>${date(item.Modified || item.modified || item.Created || item.created)}</td><td>${currentTargetDate()}</td><td class="${projectClass}">${esc(projectName)}</td><td>${esc(item.TaskPlanningID ?? item.taskPlanningId)}</td><td>${esc(item.SourceStatus ?? item.sourceStatus)}</td><td>${badge(statusLabel(deliveryStatus(item.TeamsStatus ?? item.teamsStatus, item.TeamsSentAt || item.teamsSentAt, projectName)))}</td><td>${date(item.TeamsSentAt || item.teamsSentAt)}</td><td>${badge(statusLabel(deliveryStatus(item.LineStatus ?? item.lineStatus, item.LineSentAt || item.lineSentAt, projectName)))}</td><td>${date(item.LineSentAt || item.lineSentAt)}</td><td>${esc(item.ErrorMessage || item.errorMessage || '—')}</td><td>${esc(item.NotificationKey || item.notificationKey)}</td></tr>`;
  }).join('') : `<tr><td colspan="11">${connected ? 'ไม่พบรายการตามตัวกรอง' : 'รอเชื่อมต่อ SharePoint notification log'}</td></tr>`;
  $('pageInfo').textContent = `หน้า ${currentPage} / ${pageCount}`;
  $('previousPage').disabled = currentPage <= 1;
  $('nextPage').disabled = currentPage >= pageCount;
}

async function loadUser() {
  try { const response = await fetch('/.auth/me', { credentials: 'same-origin' }); const body = await response.json(); const principal = body.clientPrincipal; $('userName').textContent = principal?.userDetails || principal?.userId || ''; }
  catch { $('userName').textContent = ''; }
}

async function load() {
  $('refresh').disabled = true;
  $('connectionState').textContent = 'กำลังตรวจสอบ API สำหรับ SharePoint notification log...';
  try {
    const response = await fetch('/api/project-planning-notification-log?top=500', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    const payload = await response.json();
    if (response.status === 404 || response.status === 501 || payload?.code === 'NOT_CONFIGURED') throw new Error('ยังไม่ได้ตั้งค่า API หรือ SharePoint List สำหรับ Notification Log');
    if (!response.ok) throw new Error(payload?.error || `อ่าน Notification Log ไม่สำเร็จ (HTTP ${response.status})`);
    items = Array.isArray(payload.items) ? payload.items : [];
    currentPage = 1;
    updateSourceStatusOptions();
    connected = true;
    $('connectionState').textContent = 'เชื่อมต่อกับ Notification Log แล้ว · แสดงข้อมูลตามสิทธิ์ที่ได้รับ';
  } catch (error) {
    items = [];
    connected = false;
    $('connectionState').textContent = `${error.message} · หน้านี้ยังไม่แสดงข้อมูลจำลอง`;
  } finally {
    render();
    $('refresh').disabled = false;
  }
}

['projectFilter', 'idFilter', 'sourceStatusFilter', 'teamsFilter', 'lineFilter'].forEach(id => $(id).addEventListener(id === 'projectFilter' || id === 'idFilter' ? 'input' : 'change', () => { currentPage = 1; render(); }));
$('previousPage').addEventListener('click', () => { currentPage -= 1; render(); });
$('nextPage').addEventListener('click', () => { currentPage += 1; render(); });
$('refresh').addEventListener('click', load);
loadUser();
load();
window.setInterval(() => { if (!document.hidden) load(); }, 30000);
