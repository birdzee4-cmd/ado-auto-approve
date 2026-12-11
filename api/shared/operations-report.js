const dateKey = value => {
  if (!value) return '';
  const text = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date) : '';
};
const bangkokKey = date => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);
const bangkokMidnight = value => new Date(`${value}T00:00:00+07:00`);
function buildReport(items, query = {}, now = new Date()) {
  const period = query.period || 'week';
  const selected = period === 'today' ? dateKey(now.toISOString()) : query.date || dateKey(now.toISOString());
  const anchor = bangkokMidnight(selected);
  if (!['today', 'week', 'month'].includes(period) || !/^\d{4}-\d{2}-\d{2}$/.test(selected) || !Number.isFinite(anchor.getTime()) || bangkokKey(anchor) !== selected) {
    throw Object.assign(new Error('Select a valid date and today, week or month period'), { status: 400, code: 'INVALID_REPORT_PERIOD' });
  }
  const start = new Date(anchor);
  if (period === 'week') {
    // The Bangkok midnight instant is the previous UTC date (17:00Z), so its
    // UTC weekday is not the Bangkok weekday. Use a safe midday instant for
    // weekday arithmetic, then return to Bangkok midnight for the range.
    const bangkokNoon = new Date(`${selected}T12:00:00+07:00`);
    bangkokNoon.setUTCDate(bangkokNoon.getUTCDate() - (bangkokNoon.getUTCDay() + 6) % 7);
    start.setTime(bangkokMidnight(bangkokKey(bangkokNoon)).getTime());
  }
  else if (period === 'month') start.setTime(bangkokMidnight(`${selected.slice(0, 7)}-01`).getTime());
  const next = new Date(start);
  if (period === 'week') next.setUTCDate(next.getUTCDate() + 7);
  else if (period === 'month') {
    const nextMonth = new Date(Date.UTC(Number(selected.slice(0, 4)), Number(selected.slice(5, 7)) - 1, 1));
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    next.setTime(bangkokMidnight(`${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}-01`).getTime());
  }
  else next.setUTCDate(next.getUTCDate() + 1);
  const startKey = bangkokKey(start), nextKey = bangkokKey(next);
  const dated = items.map(item => ({ item, date: dateKey(item.firstSeen || item.receivedAt || item.createdAt) }));
  const incidents = dated.filter(row => row.date >= startKey && row.date < nextKey).map(row => row.item)
    .sort((a, b) => Date.parse(b.firstSeen || b.receivedAt || b.createdAt) - Date.parse(a.firstSeen || a.receivedAt || a.createdAt));
  // Handoffs use the related ticket creation date, independently of incident start.
  const seenTickets = new Set();
  const handoffTickets = [];
  let unknownHandoffDates = 0;
  for (const item of items) {
    for (const ticket of item.workItems || []) {
      if (ticket.role !== 'RELATED' || !['APP_SUPPORT', 'TIER2'].includes(ticket.supportTeam) || !ticket.workItemId) continue;
      const key = String(ticket.workItemId);
      if (seenTickets.has(key)) continue;
      seenTickets.add(key);
      const created = dateKey(ticket.createdAt);
      if (!created) { unknownHandoffDates++; continue; }
      if (created < startKey || created >= nextKey) continue;
      handoffTickets.push({ ...ticket, incidentId: item.incidentId, displayId: item.displayId || item.incidentId, resource: item.resource || '', alertName: item.alertName || '', operationalSummary: item.operationalSummary });
    }
  }
  handoffTickets.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || Number(a.workItemId) - Number(b.workItemId));
  const handoffs = {
    total: handoffTickets.length,
    incidentCount: new Set(handoffTickets.map(ticket => ticket.incidentId)).size,
    appSupport: handoffTickets.filter(ticket => ticket.supportTeam === 'APP_SUPPORT').length,
    tier2: handoffTickets.filter(ticket => ticket.supportTeam === 'TIER2').length,
    unknownDates: unknownHandoffDates,
    tickets: handoffTickets
  };
  const resources = new Map();
  for (const item of incidents) {
    const resource = String(item.resource || '').trim() || 'Unknown resource';
    const key = JSON.stringify([item.subscription || '', item.resourceGroup || '', resource].map(value => value.trim().toLowerCase()));
    if (!resources.has(key)) resources.set(key, { key, resource, resourceGroup: item.resourceGroup || '', subscription: item.subscription || '', total: 0, recovered: 0, active: 0 });
    const row = resources.get(key); row.total++;
    if (item.status === 'RESOLVED') row.recovered++;
    if (item.status === 'FIRING') row.active++;
  }
  const daily = [];
  // Iterate using Bangkok calendar dates. Incrementing UTC dates from a
  // Bangkok-midnight instant shifts the displayed day by one at UTC+07.
  const dailyStart = new Date(`${startKey}T12:00:00+07:00`);
  const dailyEnd = new Date(`${nextKey}T12:00:00+07:00`);
  for (const day = dailyStart; day < dailyEnd; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = bangkokKey(day); daily.push({ date, count: dated.filter(row => row.date === date).length });
  }
  const end = new Date(dailyEnd); end.setUTCDate(end.getUTCDate() - 1);
  return { handoffs, period, start: startKey, end: bangkokKey(end), generatedAt: now.toISOString(), total: incidents.length,
    recovered: incidents.filter(item => item.status === 'RESOLVED').length,
    active: incidents.filter(item => item.status === 'FIRING').length,
    unknownDates: dated.filter(row => !row.date).length,
    resources: [...resources.values()].sort((a, b) => b.total - a.total || a.resource.localeCompare(b.resource)), daily, incidents };
}
module.exports = { buildReport };
