const ExcelJS = require('exceljs');

const ENVIRONMENTS = [
  { key: 'Development', code: 'DEV', sheet: 'DEV' },
  { key: 'Staging', code: 'STG', sheet: 'STG' },
  { key: 'Production', code: 'PRD', sheet: 'PRD' },
  { key: 'Other', code: 'OTHER', sheet: 'OTHER' }
];
const TERMINAL = new Set(['complete', 'build fail', 'deploy fail', 'cancel deploy']);
const STATUS_LABELS = { complete: 'สำเร็จ', 'build fail': 'Build ล้มเหลว', 'deploy fail': 'Deploy ล้มเหลว', 'cancel deploy': 'ยกเลิก', building: 'กำลัง Build' };
const envCode = new Map(ENVIRONMENTS.map(item => [item.key, item.code]));
const idOf = item => String(item.azureBuildId || item.id || '').replace(/_[MP]$/, '');

function uniqueJobs(items, day) {
  const filtered = (items || []).filter(item => !day || String(item.updatedAt || '').startsWith(day));
  const latest = new Map();
  for (const item of filtered) {
    const buildId = idOf(item);
    const key = buildId ? `build:${buildId}` : ['fallback', item.environment, item.project, item.projectType, item.branch, item.id].join('|');
    const previous = latest.get(key);
    if (!previous || (Date.parse(item.updatedAt) || 0) >= (Date.parse(previous.updatedAt) || 0)) latest.set(key, item);
  }
  return { sourceRows: filtered, jobs: [...latest.values()] };
}

function trackingByBuild(tracking) {
  const result = new Map();
  for (const project of tracking?.projects || []) {
    for (const failure of project.failures || []) {
      for (const [side, item] of [['Fail', failure.failed], ['Success', failure.recovery], ['Candidate', failure.candidate], ['Retry', failure.retry]]) {
        if (item) result.set(String(item.id), { side, failure });
      }
    }
  }
  return result;
}

function metric(jobs) {
  const result = { total: jobs.length, completed: 0, running: 0, succeeded: 0, buildFailed: 0, deployFailed: 0, canceled: 0 };
  for (const item of jobs) {
    const status = String(item.status || '').trim().toLowerCase();
    if (TERMINAL.has(status)) result.completed++;
    else result.running++;
    if (status === 'complete') result.succeeded++;
    if (status === 'build fail') result.buildFailed++;
    if (status === 'deploy fail') result.deployFailed++;
    if (status === 'cancel deploy') result.canceled++;
  }
  return result;
}

function addTable(sheet, headers, rows) {
  sheet.addRow(headers);
  rows.forEach(row => sheet.addRow(row));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF343A40' } };
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 32;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: headers.length } };
  sheet.columns.forEach((column, index) => {
    column.width = [25, 30, 24, 22, 20, 46, 24, 24, 24, 26, 25, 28, 20, 18, 18, 38, 38, 28][index] || 18;
    column.alignment = { vertical: 'top', wrapText: true };
  });
}

async function createWorkbook(report, day) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Buzzebees Deployment Report Portal';
  workbook.created = new Date();
  workbook.subject = `Company deployment monitor log for ${day}`;
  const { sourceRows, jobs } = uniqueJobs(report.items, day);
  const pairs = trackingByBuild(report.tracking);
  const summary = workbook.addWorksheet('Summary');
  summary.addRow(['วันที่ข้อมูล', day]);
  summary.addRow(['สร้างรายงาน (เวลาไทย)', new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'medium' }).format(new Date())]);
  summary.addRow(['รายการจาก API ในวันนั้น', sourceRows.length]);
  summary.addRow(['Build ไม่ซ้ำใน Log', jobs.length]);
  summary.addRow([]);
  const summaryHeader = ['Environment', 'รายการจาก API', 'Build ไม่ซ้ำใน Log', 'จบทั้งหมด', 'กำลังทำ', 'สำเร็จ', 'Build fail', 'Deploy fail', 'ยกเลิก'];
  summary.addRow(summaryHeader);
  const detailHeaders = ['Environment', 'Project', 'ประเภท Project', 'Build / งาน', 'Azure Build ID', 'ลิงก์ Build', 'สถานะ Monitor', 'กลุ่มสถานะ', 'ผล CI', 'ผล CD', 'CD Pipeline', 'ลิงก์ CD', 'Commit SHA', 'Branch', 'Request By', 'เวลา Update (ไทย)', 'เวลาเริ่ม', 'ระยะเวลา', 'การติดตาม Fail', 'Build ที่เกี่ยวข้อง', 'ผลจับคู่', 'ความมั่นใจ'];
  for (const environment of ENVIRONMENTS) {
    const envSourceRows = sourceRows.filter(item => (item.environment || 'Other') === environment.key);
    const envJobs = jobs.filter(item => (item.environment || 'Other') === environment.key);
    const counts = metric(envJobs);
    summary.addRow([environment.code, envSourceRows.length, counts.total, counts.completed, counts.running, counts.succeeded, counts.buildFailed, counts.deployFailed, counts.canceled]);
    const rows = envJobs.map(item => {
      const status = String(item.status || '').trim().toLowerCase();
      const linkId = encodeURIComponent(item.azureBuildId || item.id || '');
      const correlation = pairs.get(String(item.id));
      const failure = correlation?.failure;
      const other = correlation?.side === 'Fail' ? failure?.recovery || failure?.candidate || failure?.retry : failure?.failed;
      const trackingStatus = failure ? (failure.manual ? 'ยืนยันโดยผู้ดูแล' : failure.recovery ? 'จับคู่กับ Success' : failure.retry ? 'กำลังลองใหม่' : failure.candidate ? 'พบ Candidate แต่ยังยืนยันไม่ได้' : 'รอตรวจสอบ / ยังเปิดอยู่') : '';
      const evidence = failure?.manual ? 'ยืนยันด้วยตนเอง' : failure?.correlationType || '';
      return [environment.code, item.project || '', item.projectType || '', item.id || '', item.azureBuildId || '', item.azureBuildId || item.id ? `https://dev.azure.com/buzzebees/Buzzebees/_build/results?buildId=${linkId}` : '', STATUS_LABELS[status] || item.status || '', TERMINAL.has(status) ? 'จบทั้งหมด' : 'กำลังทำ', item.ciResult || item.adoResult || '', item.cdResult || '', item.cdPipelineName || item.cdPipelineId || '', item.cdUrl || '', item.commitId || '', String(item.branch || '').replace(/^refs\/heads\//, ''), item.requestedBy || item.requestBy || item.RequestBy || '', item.updatedAt ? new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(item.updatedAt)) : item.updatedText || '', item.startText || '', item.duration || '', trackingStatus, other?.id || '', evidence, failure?.confidence || ''];
    });
    const sheet = workbook.addWorksheet(environment.sheet);
    addTable(sheet, detailHeaders, rows);
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: detailHeaders.length } };
  }
  const summaryHeaderRow = summary.getRow(6);
  summaryHeaderRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summaryHeaderRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF343A40' } };
  summaryHeaderRow.alignment = { vertical: 'middle', wrapText: true };
  summaryHeaderRow.height = 32;
  summary.autoFilter = { from: { row: 6, column: 1 }, to: { row: summary.rowCount, column: summaryHeader.length } };
  summary.columns.forEach((column, index) => { column.width = index === 0 ? 34 : 22; column.alignment = { vertical: 'top', wrapText: true }; });
  summary.views = [{ state: 'frozen', ySplit: 6 }];
  summary.addRow([]);
  summary.addRow(['หมายเหตุ', 'นับ Build ไม่ซ้ำด้วยกติกาเดียวกับการ์ด Monitor; “จบทั้งหมด” รวมสำเร็จ, Build fail, Deploy fail และยกเลิก; “กำลังทำ” คือสถานะที่ยังไม่จบ']);
  summary.getRow(summary.rowCount).getCell(2).alignment = { wrapText: true, vertical: 'top' };
  return workbook.xlsx.writeBuffer();
}

module.exports = { uniqueJobs, metric, createWorkbook };
