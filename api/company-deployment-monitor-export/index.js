const auth = require('../shared/auth');
const archive = require('../shared/company-monitor-archive');
const { loadDay } = require('../shared/company-monitor-report');
const { createWorkbook } = require('../shared/company-monitor-excel');

module.exports = async function(context, req) {
  const access = auth.requireAnyRole(context, req, ['it_support_approve', 'admin']);
  if (!access.ok) { context.res = { status: access.status, body: access.body }; return; }
  const day = req.query?.date || archive.today();
  if (!archive.validDay(day)) { context.res = { status: 400, body: { ok: false, error: 'Invalid date (YYYY-MM-DD)' } }; return; }
  try {
    const report = await loadDay(day, context);
    const buffer = await createWorkbook(report, day);
    context.res = {
      status: 200,
      isRaw: true,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="deployment-monitor-${day}.xlsx"`,
        'Cache-Control': 'private, no-store'
      },
      body: Buffer.from(buffer)
    };
  } catch (error) {
    context.log.error('Company deployment monitor export failed:', error.message);
    context.res = { status: 503, body: { ok: false, error: 'สร้างไฟล์ Log จาก Monitor ไม่สำเร็จ กรุณาลองใหม่' } };
  }
};
