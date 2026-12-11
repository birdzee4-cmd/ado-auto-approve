import { useEffect, useRef, useState } from 'react';
import { operationsApi } from '../api';
import { EmptyState, ErrorState, formatBangkokDateKey, formatBangkokTimestamp, LoadingState, PageHeading, parseUtcTimestamp, StatusBadge } from '../components';
import type { IncidentReport } from '../types';

const bangkokToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const REPORT_PAGE_SIZE = 20;
const INCIDENT_PAGE_SIZE = 10;
function ReportPagination({ page, total, onChange, label }: { page: number; total: number; onChange: (page: number) => void; label: string }) {
  const pages = Math.ceil(total / REPORT_PAGE_SIZE);
  if (!total) return null;
  return <nav className="ops-report-pagination" aria-label={label}>
    <button className="ops-button ops-button-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
    <span aria-live="polite">{(page - 1) * REPORT_PAGE_SIZE + 1}–{Math.min(page * REPORT_PAGE_SIZE, total)} of {total} · Page {page} of {pages}</span>
    <button className="ops-button ops-button-secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
  </nav>;
}

export function Reports() {
  const [period, setPeriod] = useState('week');
  const [date, setDate] = useState(bangkokToday);
  const [data, setData] = useState<IncidentReport | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [resource, setResource] = useState('');
  const [repeatsOnly, setRepeatsOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [resourcePage, setResourcePage] = useState(1);
  const [day, setDay] = useState('');
  const [handoffTeam, setHandoffTeam] = useState('');
  const [handoffPage, setHandoffPage] = useState(1);
  const [handoffStatus, setHandoffStatus] = useState('');
  const [handoffSort, setHandoffSort] = useState('SOURCE_INCIDENT');
  const [discussion, setDiscussion] = useState<Record<number, import('../types').WorkItemDiscussion[]>>({});
  const [discussionLoading, setDiscussionLoading] = useState<number | null>(null);
  const [discussionError, setDiscussionError] = useState<Record<number, string>>({});
  const ticketStatus = (state?: string) => state?.trim() || 'Unknown state';
  async function toggleDiscussion(workItemId: number) {
    if (discussion[workItemId]) { setDiscussion(current => { const next = { ...current }; delete next[workItemId]; return next; }); return; }
    setDiscussionLoading(workItemId); setDiscussionError(current => ({ ...current, [workItemId]: '' }));
    try { const result = await operationsApi.workItemDiscussions(workItemId); setDiscussion(current => ({ ...current, [workItemId]: result.comments })); }
    catch (err) { setDiscussionError(current => ({ ...current, [workItemId]: err instanceof Error ? err.message : 'Discussion unavailable' })); }
    finally { setDiscussionLoading(null); }
  }
  const handoffStatuses = [...new Set((data?.handoffs?.tickets || []).map(ticket => ticketStatus(ticket.state)))].sort((a, b) => a.localeCompare(b));
  const handoffTickets = (data?.handoffs?.tickets || []).filter(ticket => (!handoffTeam || ticket.supportTeam === handoffTeam) && (!handoffStatus || ticketStatus(ticket.state) === handoffStatus)).sort((a, b) => {
    const closed = (value?: string) => ['CLOSED', 'DONE', 'RESOLVED', 'REJECTED', 'REMOVED'].includes(String(value || '').toUpperCase());
    const aOpen = !closed(a.state), bOpen = !closed(b.state);
    const actionRank = (ticket: typeof a) => !closed(ticket.state) && ticket.discussionSummary?.rootCauseStatus !== 'IDENTIFIED' ? 0 : !closed(ticket.state) ? 1 : ticket.discussionSummary?.rootCauseStatus !== 'IDENTIFIED' ? 2 : 3;
    if (handoffSort === 'SOURCE_INCIDENT') return String(a.displayId || a.incidentId).localeCompare(String(b.displayId || b.incidentId)) || Number(a.workItemId) - Number(b.workItemId);
    if (handoffSort === 'ACTION_REQUIRED' && actionRank(a) !== actionRank(b)) return actionRank(a) - actionRank(b);
    if (handoffSort === 'OLDEST_OPEN' && aOpen !== bOpen) return aOpen ? -1 : 1;
    return (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0);
  });
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => {
    let cancelled = false;
    setData(null); setResourcePage(1); setError(''); setHandoffPage(1); setHandoffStatus(''); setResource(''); setDay(''); setPage(1);
    operationsApi.report(period, date).then(result => {
      if (cancelled) return;
      const incidents = result.incidents.map(item => {
        if (item.operationalSummary) return item;
        try {
          const cached = window.localStorage.getItem(`operations-summary:${item.incidentId}`);
          return cached ? { ...item, operationalSummary: JSON.parse(cached) } : item;
        } catch (_) { return item; }
      });
      setData({ ...result, incidents });
    }).catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [period, date, refresh]);
  useEffect(() => {
    if (period !== 'today') return;
    setDate(bangkokToday());
    const timer = window.setInterval(() => setDate(bangkokToday()), 30000);
    return () => window.clearInterval(timer);
  }, [period]);
  const resourceKey = (item: IncidentReport['incidents'][number]) => JSON.stringify([item.subscription || '', item.resourceGroup || '', item.resource?.trim() || 'Unknown resource'].map(value => value.trim().toLowerCase()));
  const incidentsWithSummaries = data?.incidents.map(item => {
    if (item.operationalSummary) return item;
    try {
      const cached = window.localStorage.getItem(`operations-summary:${item.incidentId}`);
      return cached ? { ...item, operationalSummary: JSON.parse(cached) } : item;
    } catch (_) { return item; }
  }) || [];
  const resourceIncidents = data?.incidents.filter(item => !resource || resourceKey(item) === resource) || [];
  const started = (item: IncidentReport['incidents'][number]) => item.firstSeen || item.receivedAt || item.createdAt;
  const dateKey = (value?: string) => formatBangkokDateKey(value);
  const incidents = resourceIncidents.filter(item => !day || dateKey(started(item)) === day);
  const daily = (data?.daily || []).map(entry => ({ ...entry, count: resourceIncidents.filter(item => dateKey(started(item)) === entry.date).length }));
  const alerts = [...new Set(resourceIncidents.map(item => item.alertName || item.metric || 'Unknown alert'))];
  const tickets = (item: IncidentReport['incidents'][number]) => item.workItems?.length ? item.workItems : item.workItemId ? [{ workItemId: item.workItemId, url: item.workItemUrl, role: 'PRIMARY', state: item.adoState, assignedTo: item.assignedTo }] : [];
  const duration = (item: IncidentReport['incidents'][number]) => {
    const start = parseUtcTimestamp(started(item))?.getTime() || NaN, end = parseUtcTimestamp(item.resolvedAt)?.getTime() || NaN;
    return item.status === 'RESOLVED' && Number.isFinite(start) && Number.isFinite(end) && end >= start ? `${Math.round((end - start) / 60000)} min` : '—';
  };
  function selectResource(key: string) {
    setResource(key); setDay(''); setPage(1);
    requestAnimationFrame(() => { detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); detailRef.current?.focus({ preventScroll: true }); });
  }
  const rows = data?.resources.filter(item => !repeatsOnly || item.total > 1) || [];
  const max = Math.max(1, ...daily.map(day => day.count));
  function exportCsv() {
    if (!data) return;
    const cells = [['Incident', 'Resource', 'Resource group', 'Subscription', 'Alert', 'Status', 'First seen (Asia/Bangkok)', 'Recovered (Asia/Bangkok)', 'Recovery duration', 'Environment', 'App Service Plan', 'Metric', 'Value', 'Threshold', 'Severity', 'ADO work items', 'ADO URLs', 'ADO states', 'Assignees'], ...incidents.map(item => [item.displayId || item.incidentId, item.resource, item.resourceGroup || '', item.subscription || '', item.alertName, item.status, formatBangkokTimestamp(started(item)), item.status === 'RESOLVED' ? formatBangkokTimestamp(item.resolvedAt) : '', duration(item), item.environment || '', item.appServicePlan || '', item.metric || '', item.currentValue || '', item.thresholdDetail || '', item.severity || item.priority || '', tickets(item).map(t => '#' + t.workItemId + ' (' + t.role + ')').join('; '), tickets(item).map(t => t.url || '').join('; '), tickets(item).map(t => t.state || '').join('; '), tickets(item).map(t => t.assignedTo || '').join('; ')])];
    const csv = '\uFEFF' + cells.map(row => row.map(value => '"' + String(value).replace(/^[=+@-]/, "'$&").replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `Incident-report-${data.start}-${data.end}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  function exportHandoffs() {
    if (!data?.handoffs) return;
    const cells = [['Work item', 'Team', 'Created (Asia/Bangkok)', 'Incident', 'Resource', 'Alert', 'State', 'Assignee', 'URL'], ...handoffTickets.map(ticket => [ticket.workItemId, ticket.supportTeam === 'APP_SUPPORT' ? 'App Support' : 'IT Tier2', formatBangkokTimestamp(ticket.createdAt), ticket.displayId, ticket.resource, ticket.alertName, ticket.state, ticket.assignedTo || '', ticket.url || ''])];
    const csv = '\uFEFF' + cells.map(row => row.map(value => '"' + String(value).replace(/^[=+@-]/, "'$&").replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'Team-handoffs-' + data.start + '-' + data.end + '.csv'; link.click(); URL.revokeObjectURL(url);
  }
  return <section className="ops-report-page">
    <PageHeading eyebrow="Daily, weekly & monthly insights" title="Incident Report" actions={<>
      <label className="ops-date-control"><span>Period</span><select value={period} onChange={event => { const value = event.target.value; setPeriod(value); if (value === 'today') setDate(bangkokToday()); else if (value === 'month') setDate(`${date.slice(0, 7)}-01`); }}><option value="today">Today</option><option value="week">Weekly</option><option value="month">Monthly</option></select></label>
      <label className="ops-date-control"><span>{period === 'today' ? 'Today · Bangkok' : period === 'month' ? 'Month · Bangkok' : 'Date within period'}</span><input type={period === 'month' ? 'month' : 'date'} disabled={period === 'today'} required value={period === 'month' ? date.slice(0, 7) : date} onChange={event => { if (event.target.value) setDate(period === 'month' ? `${event.target.value}-01` : event.target.value); }} /></label>
      <button className="ops-button" onClick={() => setRefresh(value => value + 1)}>Refresh</button>
      <button className="ops-button ops-button-secondary" disabled={!data} onClick={exportCsv}>Export CSV</button>
    </>} />
    {error ? <ErrorState message={error} onRetry={() => setRefresh(value => value + 1)} /> : !data ? <LoadingState label="Preparing incident report…" /> : <>
      <div className="ops-day-banner"><div><span>{data.period === 'today' ? 'TODAY REPORT' : data.period === 'week' ? 'WEEKLY REPORT · MON–SUN' : 'MONTHLY REPORT'} · ASIA/BANGKOK</span><strong>{data.start} — {data.end}</strong></div></div>
      {data.unknownDates > 0 && <p role="status">{data.unknownDates} records have no valid start date and are excluded from period totals.</p>}
      <div className="ops-kpi-grid ops-kpi-grid-daily">{[
        ['Total incidents', data.total, ''], ['Affected resources', data.resources.length, ''],
        ['Recurring resources', data.resources.filter(item => item.total > 1).length, ''], ['Active incidents', data.active, '']
      ].map(([label, value, detail]) => <article className="ops-kpi" key={label}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>)}</div>
      {data.incidents.some(item => item.operationalSummary && (item.operationalSummary.overall || item.operationalSummary.appSupport || item.operationalSummary.tier2)) && <article className="ops-panel ops-report-panel ops-operational-summary-report"><div className="ops-panel-heading"><div><p>OPERATIONAL SUMMARIES</p><h2>Incident discussion summaries</h2></div></div><div className="ops-report-summary-list">{data.incidents.filter(item => item.operationalSummary && (item.operationalSummary.overall || item.operationalSummary.appSupport || item.operationalSummary.tier2)).map(item => <article key={item.incidentId}><a href={'#/incidents?id=' + encodeURIComponent(item.incidentId)}>{item.displayId}</a><strong>{item.resource}</strong>{item.operationalSummary?.overall && <p><b>Overall:</b> {item.operationalSummary.overall}</p>}{item.operationalSummary?.appSupport && <p><b>App Support:</b> {item.operationalSummary.appSupport}</p>}{item.operationalSummary?.tier2 && <p><b>IT Tier2:</b> {item.operationalSummary.tier2}</p>}</article>)}</div></article>}
      <article className="ops-panel ops-report-panel ops-report-handoffs"><div className="ops-panel-heading"><div><p>TEAM HANDOFFS</p><h2>Tickets opened for App Support / IT Tier2</h2></div></div>
        {data.handoffs ? <>
          <div className="ops-kpi-grid ops-kpi-grid-daily">{[
            ['Total handoff tickets', data.handoffs.incidentCount], ['Related tickets', data.handoffs.total], ['With Discussion', data.handoffs.tickets.filter(ticket => ticket.discussionSummary?.hasDiscussion).length], ['Root Cause identified', data.handoffs.tickets.filter(ticket => ticket.discussionSummary?.rootCauseStatus === 'IDENTIFIED').length]
          ].map(([label, value]) => <article className="ops-kpi" key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
          {data.handoffs.unknownDates > 0 && <p role="status">{data.handoffs.unknownDates} related tickets have no valid creation date and are excluded from handoff totals across all periods.</p>}
          <div className="ops-panel-heading ops-handoff-controls" style={{ flexWrap: 'wrap', gap: 16 }}><div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}><label>Destination team <select value={handoffTeam} onChange={event => { setHandoffTeam(event.target.value); setHandoffPage(1); }}><option value="">All teams</option><option value="APP_SUPPORT">App Support</option><option value="TIER2">IT Tier2 / Infra</option></select></label><label>Status <select value={handoffStatus} onChange={event => { setHandoffStatus(event.target.value); setHandoffPage(1); }}><option value="">All statuses</option>{handoffStatuses.map(state => <option key={state} value={state}>{state}</option>)}</select></label><label>Sort <select value={handoffSort} onChange={event => { setHandoffSort(event.target.value); setHandoffPage(1); }}><option value="SOURCE_INCIDENT">Source incident → Work item</option><option value="ACTION_REQUIRED">Action required</option><option value="OLDEST_OPEN">Oldest open</option><option value="LATEST_CREATED">Latest created</option></select></label></div><button className="ops-button ops-button-secondary" disabled={!handoffTickets.length} onClick={exportHandoffs}>Export handoffs CSV ({handoffTickets.length})</button></div>
          {handoffTickets.length ? <><div className="ops-report-table"><table><thead><tr><th>Work item</th><th>Destination team</th><th>Created · Bangkok</th><th>Resource / alert</th><th>State / assignee</th><th>Root Cause</th><th>Resolution</th><th>Discussion</th></tr></thead><tbody>{handoffTickets.slice((handoffPage - 1) * 20, handoffPage * 20).map((ticket, index, pageTickets) => <>{(index === 0 || pageTickets[index - 1].incidentId !== ticket.incidentId) && <tr key={`${ticket.incidentId}-group`} className="ops-handoff-group-row"><td colSpan={8}><div className="ops-handoff-group"><div><span>Source incident</span><a href={'#/incidents?id=' + encodeURIComponent(ticket.incidentId)}>{ticket.displayId}</a><strong>{ticket.resource || 'Unknown resource'}</strong><small>{ticket.alertName}</small></div><div className="ops-handoff-group-meta"><span>{pageTickets.filter(item => item.incidentId === ticket.incidentId).length} child tickets</span><span>{pageTickets.filter(item => item.incidentId === ticket.incidentId && item.supportTeam === 'APP_SUPPORT').length} App Support</span><span>{pageTickets.filter(item => item.incidentId === ticket.incidentId && item.supportTeam === 'TIER2').length} IT Tier2</span></div></div></td></tr>}<tr key={ticket.workItemId}><td>{ticket.url ? <a href={ticket.url} target="_blank" rel="noreferrer">#{ticket.workItemId}</a> : <strong>#{ticket.workItemId}</strong>}</td><td>{ticket.supportTeam === 'APP_SUPPORT' ? 'App Support' : 'IT Tier2 / Infra'}</td><td>{formatBangkokTimestamp(ticket.createdAt)}</td><td>{ticket.resource || 'Unknown resource'}<small>{ticket.alertName}</small></td><td>{ticket.state || 'Unknown state'}<small>{ticket.assignedTo || 'Unassigned'}</small></td><td><span className={`ops-evidence-status is-${ticket.discussionSummary?.rootCauseStatus?.toLowerCase() || 'pending'}`}>{ticket.discussionSummary?.rootCauseStatus === 'IDENTIFIED' ? 'Identified' : ticket.discussionSummary?.rootCauseStatus === 'UNAVAILABLE' ? 'Unavailable' : 'Pending'}</span><small>{ticket.discussionSummary?.rootCause || 'Not identified'}</small></td><td><span className={`ops-evidence-status is-${ticket.discussionSummary?.resolutionStatus?.toLowerCase() || 'pending'}`}>{ticket.discussionSummary?.resolutionStatus === 'IDENTIFIED' ? 'Identified' : ticket.discussionSummary?.resolutionStatus === 'UNAVAILABLE' ? 'Unavailable' : 'Pending'}</span><small>{ticket.discussionSummary?.resolution || 'Not identified'}</small></td><td><button className="ops-button ops-button-secondary" onClick={() => toggleDiscussion(ticket.workItemId)}>{discussion[ticket.workItemId] ? 'Hide discussion' : discussionLoading === ticket.workItemId ? 'Loading…' : `View discussion${ticket.discussionSummary?.discussionCount ? ` (${ticket.discussionSummary.discussionCount})` : ''}`}</button>{discussionError[ticket.workItemId] && <small role="alert">{discussionError[ticket.workItemId]}</small>}</td></tr>{discussion[ticket.workItemId] && <tr key={`${ticket.workItemId}-discussion`}><td colSpan={8} className="ops-discussion-cell"><div className="ops-discussion-panel"><div className="ops-discussion-heading"><strong>Discussion · #{ticket.workItemId}</strong><span>{discussion[ticket.workItemId].length} comments</span></div>{discussion[ticket.workItemId].length ? <div className="ops-discussion-list">{discussion[ticket.workItemId].map(comment => <article key={comment.id || comment.createdAt}><small>{comment.author} · {formatBangkokTimestamp(comment.createdAt)}</small><p>{comment.text || 'Image / rich content'}</p>{comment.images?.length ? <div className="ops-discussion-gallery">{comment.images.map(image => <a key={image.url} href={image.url} target="_blank" rel="noreferrer"><img src={image.url} alt="VSTS discussion attachment" loading="lazy" /></a>)}</div> : null}</article>)}</div> : <p className="ops-muted">No discussion recorded</p>}</div></td></tr>}</>)}</tbody></table></div><div className="ops-report-pagination"><button className="ops-button ops-button-secondary" disabled={handoffPage === 1} onClick={() => setHandoffPage(value => value - 1)}>Previous</button><span>Page {handoffPage} of {Math.ceil(handoffTickets.length / 20)}</span><button className="ops-button ops-button-secondary" disabled={handoffPage * 20 >= handoffTickets.length} onClick={() => setHandoffPage(value => value + 1)}>Next</button></div></> : <EmptyState title="No handoff tickets in this period" detail="Select another period, destination team or status to inspect handoffs." />}
        </> : <p role="status">Handoff report is unavailable. Update the report API and refresh.</p>}
      </article>
      <article className="ops-panel ops-report-panel ops-report-frequency"><div className="ops-panel-heading"><div><p>INCIDENT FREQUENCY</p><h2>Daily trend</h2></div></div>
        <div className="ops-report-chart" role="group" aria-label={daily.map(day => `${day.date}: ${day.count} incidents`).join('; ')}>{daily.map(day => <div key={day.date} title={`${day.date}: ${day.count} incidents`}><strong>{day.count}</strong><button type="button" className="ops-report-bar" aria-label={`${day.date}: ${day.count} incidents. Show incidents for this date`} onClick={() => { setDay(day.date); setPage(1); detailRef.current?.scrollIntoView({ behavior: 'smooth' }); }}><i style={{ height: `${day.count / max * 140}px` }} /></button><small>{day.date.slice(8)}</small></div>)}</div>
      </article>
      <article className="ops-panel ops-report-panel ops-report-reliability"><div className="ops-panel-heading"><div><p>RESOURCE RELIABILITY</p><h2>Incidents by App Service / resource</h2></div><label><input type="checkbox" checked={repeatsOnly} onChange={event => { setRepeatsOnly(event.target.checked); setResourcePage(1); }} /> Recurring only (&gt;1)</label></div>
        {rows.length ? <><ReportPagination page={resourcePage} total={rows.length} onChange={setResourcePage} label="Resource pages, top" /><div className="ops-report-table"><table><thead><tr><th>App Service / resource</th><th>Incidents</th><th>Active</th><th>Recovered</th><th>Days affected</th><th>Latest incident · Bangkok</th><th>Share</th></tr></thead><tbody>{rows.slice((resourcePage - 1) * REPORT_PAGE_SIZE, resourcePage * REPORT_PAGE_SIZE).map(row => <tr key={row.key}><td><button className="ops-report-link" onClick={() => selectResource(row.key)}>{row.resource}</button><small>{row.resourceGroup || 'Unknown resource group'} · {row.subscription || 'Unknown subscription'}</small></td><td><strong>{row.total}</strong></td><td>{row.active}</td><td>{row.recovered}</td><td>{new Set(data.incidents.filter(item => resourceKey(item) === row.key).map(item => dateKey(started(item)))).size}</td><td>{formatBangkokTimestamp(started(data.incidents.find(item => resourceKey(item) === row.key)!))}</td><td>{Math.round(row.total / data.total * 100)}%</td></tr>)}</tbody></table></div><ReportPagination page={resourcePage} total={rows.length} onChange={setResourcePage} label="Resource pages, bottom" /></> : <EmptyState title={repeatsOnly ? 'No recurring resources' : 'No incidents in this period'} detail="Select Today, another week or month to explore incident history." />}
      </article>
      <article ref={detailRef} tabIndex={-1} className="ops-panel ops-report-panel ops-investigation"><div className="ops-panel-heading"><div><p>INCIDENT LOG</p><h2>{resource ? data.resources.find(row => row.key === resource)?.resource : 'All incidents'} <span className="ops-report-count">{incidents.length} records</span></h2></div>{resource && <button className="ops-button ops-button-secondary" onClick={() => selectResource('')}>Show all resources</button>}</div>
        <div className="ops-investigation-summary">
          <p>Incidents started in this period. Recovery duration describes monitoring recovery, not confirmed downtime. Work item states reflect the latest stored sync.</p>
          {resource && <><p><strong>{new Set(resourceIncidents.map(item => dateKey(started(item)))).size} days affected</strong> · {resourceIncidents.length} incidents</p><p>Environment: {[...new Set(resourceIncidents.map(item => item.environment || 'Unknown'))].join(', ')} · App Service Plan: {[...new Set(resourceIncidents.map(item => item.appServicePlan || 'Unknown'))].join(', ')}</p><p>Alerts: {alerts.map(name => name + ' (' + resourceIncidents.filter(item => (item.alertName || item.metric || 'Unknown alert') === name).length + ')').join(' · ')}</p></>}
          <label>Incident date · Bangkok <select value={day} onChange={event => { setDay(event.target.value); setPage(1); }}><option value="">All dates in period</option>{daily.filter(entry => entry.count > 0).map(entry => <option key={entry.date} value={entry.date}>{entry.date} ({entry.count})</option>)}</select></label>
          <button className="ops-button ops-button-secondary" disabled={!incidents.length} onClick={exportCsv}>Export matching incidents ({incidents.length})</button>
        </div>
        {incidents.length ? <><ReportPagination page={page} total={incidents.length} onChange={setPage} label="Incident pages, top" /><div className="ops-report-table"><table><thead><tr><th>Incident</th><th>Resource / alert</th><th>First seen · Bangkok</th><th>Recovered · Bangkok / duration</th><th>Monitoring / Severity</th><th>ADO work items / owner</th></tr></thead><tbody>{incidents.slice((page - 1) * INCIDENT_PAGE_SIZE, page * INCIDENT_PAGE_SIZE).map(item => <tr key={item.incidentId}><td><a href={`#/incidents?id=${encodeURIComponent(item.incidentId)}`}>{item.displayId || item.incidentId}</a></td><td>{item.resource || 'Unknown resource'}<small>{item.alertName}</small></td><td>{formatBangkokTimestamp(item.firstSeen || item.receivedAt || item.createdAt)}</td><td>{item.status === 'RESOLVED' ? formatBangkokTimestamp(item.resolvedAt) : item.status === 'FIRING' ? 'Still active' : 'Unknown recovery status'}<small>{duration(item)}</small></td><td><StatusBadge value={item.status} /><small>{item.severity || item.priority || 'Unknown severity'}</small></td><td>{tickets(item).length ? tickets(item).map(ticket => <div key={ticket.workItemId}>{ticket.url ? <a href={ticket.url} target="_blank" rel="noreferrer">#{ticket.workItemId}</a> : <strong>#{ticket.workItemId}</strong>}<small>{ticket.role} · {ticket.state || 'Unknown state'} · {ticket.assignedTo || 'Unassigned'}</small></div>) : 'No work item recorded'}</td></tr>)}</tbody></table></div><div className="ops-report-pagination"><button className="ops-button ops-button-secondary" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page} of {Math.ceil(incidents.length / INCIDENT_PAGE_SIZE)} · Showing up to {INCIDENT_PAGE_SIZE} records</span><button className="ops-button ops-button-secondary" disabled={page * INCIDENT_PAGE_SIZE >= incidents.length} onClick={() => setPage(value => value + 1)}>Next</button></div></> : <EmptyState title="No incidents" detail="No incident records started within this period." />}
      </article>
    </>}
  </section>;
}
