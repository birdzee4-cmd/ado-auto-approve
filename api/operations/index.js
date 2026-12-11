const auth = require('../shared/auth');
const sharePoint = require('../shared/operations-sharepoint-client');
const operationsService = require('../shared/operations-service');
const alertService = require('../shared/operations-alert-service');
const crypto = require('crypto');
const ado = require('../shared/ado-client');
const globalSettings = require('../shared/operations-global-settings');
const incidentReadModel = require('../shared/operations-incident-read-model');
let recentIncidentHeadCache = { expiresAt: 0, items: [] };

async function recentIncidentHead() {
  if (recentIncidentHeadCache.expiresAt > Date.now()) return recentIncidentHeadCache.items;
  try {
    const page = await sharePoint.listIncidentPage(100, '');
    recentIncidentHeadCache = { expiresAt: Date.now() + 60000, items: page.items || [] };
  } catch (_) {
    recentIncidentHeadCache = { expiresAt: Date.now() + 10000, items: [] };
  }
  return recentIncidentHeadCache.items;
}

async function recentIncidentHeadFast() {
  return Promise.race([
    recentIncidentHead(),
    new Promise(resolve => setTimeout(() => resolve([]), 1500))
  ]);
}

function mergeIncidentHead(cached, recent) {
  const byId = new Map((cached || []).map(item => [String(item.incidentId || item.displayId || '').toLowerCase(), item]));
  for (const item of recent || []) {
    const key = String(item.incidentId || item.displayId || '').toLowerCase();
    if (key) byId.set(key, { ...byId.get(key), ...item });
  }
  return [...byId.values()].sort((a, b) => {
    const date = (Date.parse(b.firstSeen || '') || 0) - (Date.parse(a.firstSeen || '') || 0);
    return date || String(b.incidentId || '').localeCompare(String(a.incidentId || ''), undefined, { numeric: true });
  });
}

module.exports = async function (context, req) {
  const path = normalizePath(req.params && req.params.path);
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'POST' && path === 'alert-events' && automationAuthorized(req)) {
    try {
      const result = await alertService.ingest(parseBody(req.body), automationActionContext(req));
      return jsonResponse(context, result.duplicate ? 200 : 202, { ok: true, data: result });
    } catch (err) {
      return jsonResponse(context, Number(err.status) || 503, { ok: false, error: err.code || 'ALERT_EVENT_INGEST_FAILED', detail: err.message });
    }
  }
  const roleCheck = auth.requireAnyRole(context, req, ['it_support_approve', 'admin']);
  if (!roleCheck.ok) return jsonResponse(context, roleCheck.status, roleCheck.body);
  // One-time admin migration can be invoked from an authenticated browser session.
  // It is intentionally limited to this exact route and requires confirmWrite=true.
  if (method === 'GET' && path === 'legacy-resolved-migration') {
    const query = req.query || {};
    return handleWrite(context, { ...req, method: 'POST', body: { ...query, confirmWrite: String(query.confirmWrite || '').toLowerCase() === 'true' } }, path, roleCheck.principal);
  }
  if (method === 'GET' && path === 'legacy-timezone-migration') {
    const query = req.query || {};
    return handleWrite(context, { ...req, method: 'POST', body: { ...query, confirmWrite: String(query.confirmWrite || '').toLowerCase() === 'true' } }, path, roleCheck.principal);
  }
  try {
    if (method === 'GET' && path === 'repair-closed-incidents') {
      return await handleWrite(context, { ...req, method: 'POST', body: { confirmWrite: String(req.query?.confirmWrite || '').toLowerCase() === 'true' } }, path, roleCheck.principal);
    }
    if (method === 'POST') {
      // Await inside this try/catch so rejected write operations are converted
      // into the same sanitized JSON error contract as read operations.
      return await handleWrite(context, req, path, roleCheck.principal);
    }

    if (path === 'reports') {
      // Reports require related work items/audit data, so keep the authoritative SharePoint source.
      const incidents = await sharePoint.listReportIncidents();
      let summaries = [];
      try { summaries = await sharePoint.listAllAudit(5000); } catch (error) { context.log.warn('Operational summary history unavailable:', error.message); }
      const latestSummary = new Map();
      for (const event of summaries) {
        if (String(event.eventType || '').toUpperCase() !== 'INCIDENT_SUMMARY_UPDATED' || String(event.result || '').toUpperCase() !== 'SUCCEEDED') continue;
        const key = String(event.incidentId || '').trim().toLowerCase();
        if (!key || latestSummary.has(key)) continue;
        try { latestSummary.set(key, JSON.parse(event.detail || '{}')); } catch (_) { /* ignore malformed history */ }
      }
      const enrichedIncidents = incidents.map(item => ({ ...item, operationalSummary: latestSummary.get(String(item.incidentId || '').trim().toLowerCase()) }));
      const data = require('../shared/operations-report').buildReport(enrichedIncidents, req.query || {});
      await enrichHandoffDiscussionSummaries(data);
      return jsonResponse(context, 200, { ok: true, data });
    }

    const discussionMatch = /^work-items\/(\d+)\/discussions$/.exec(path);
    if (method === 'GET' && discussionMatch) {
      const workItemId = Number(discussionMatch[1]);
      const incidents = await sharePoint.listReportIncidents();
      const tracked = incidents.some(item => (item.workItems || []).some(ticket => ticket.workItemId === workItemId && ticket.role === 'RELATED' && ['APP_SUPPORT', 'TIER2'].includes(ticket.supportTeam)));
      if (!tracked) return jsonResponse(context, 404, { ok: false, error: 'Work item is not a tracked App Support or IT Tier2 handoff' });
      const result = await ado.listWorkItemComments(workItemId);
      if (!result.ok) return jsonResponse(context, result.status || 502, { ok: false, error: 'ADO_DISCUSSION_UNAVAILABLE', detail: 'Azure DevOps discussion could not be loaded' });
      const comments = Array.isArray(result.body && result.body.comments) ? result.body.comments : Array.isArray(result.body && result.body.value) ? result.body.value : [];
      return jsonResponse(context, 200, { ok: true, data: {
        workItemId,
        comments: comments.map(comment => ({
          id: comment.id,
          text: stripCommentHtml(comment.text || comment.renderedText || comment.htmlContent || ''),
          images: extractSafeAdoImages([comment.text, comment.renderedText, comment.htmlContent].filter(Boolean).join('\n')),
          author: comment.createdBy && (comment.createdBy.displayName || comment.createdBy.uniqueName) || 'Unknown author',
          createdAt: comment.createdDate || comment.createdDateTime || ''
        }))
      }});
    }
    if (path === 'dashboard') {
      let incidents;
      if (incidentReadModel.enabled()) {
        try {
          incidents = await incidentReadModel.list({ limit: 1000 });
          incidents = mergeIncidentHead(incidents, await recentIncidentHeadFast()).slice(0, 1000);
        } catch (error) {
          context.log.warn('Operations dashboard read model unavailable; falling back to SharePoint:', error.message);
        }
      }
      if (!incidents) incidents = await sharePoint.listIncidents(5000);
      return jsonResponse(context, 200, { ok: true, data: dashboardSummary(incidents, req.query || {}) });
    }

    if (path === 'capabilities') {
      // Capabilities must not block the entire page on a slow Audit read.
      // The setting is refreshed opportunistically and defaults safely to OFF.
      const autoRestart = await Promise.race([
        globalSettings.getAutoRestart(sharePoint),
        new Promise(resolve => setTimeout(() => resolve({ enabled: false, configured: false, changedAt: '', changedBy: '' }), 5000))
      ]);
      return jsonResponse(context, 200, {
        ok: true,
        data: {
          createRelated: operationsService.featureEnabled('OPERATIONS_CREATE_ENABLED'),
          linkExisting: operationsService.featureEnabled('OPERATIONS_LINK_ENABLED'),
          synchronize: operationsService.featureEnabled('OPERATIONS_SYNC_ENABLED'),
          closeIncident: operationsService.featureEnabled('OPERATIONS_CLOSE_ENABLED'),
          manualCloseIncident: operationsService.featureEnabled('OPERATIONS_MANUAL_CLOSE_ENABLED'),
          manualAlertStatus: operationsService.featureEnabled('OPERATIONS_MANUAL_ALERT_STATUS_ENABLED'),
          restartAppService: operationsService.featureEnabled('OPERATIONS_RESTART_ENABLED'),
          globalAutoRestart: autoRestart.enabled,
          globalAutoRestartChangedAt: autoRestart.changedAt,
          globalAutoRestartChangedBy: autoRestart.changedBy,
          alertEventWrite: alertService.featureEnabled('OPERATIONS_ALERT_EVENT_WRITE_ENABLED')
        }
      });
    }

    if (path === 'settings/auto-restart') {
      return jsonResponse(context, 200, { ok: true, data: await globalSettings.getAutoRestart(sharePoint) });
    }

    if (path === 'incidents') {
      const query = req.query || {};
      if (String(query.summary || '').toLowerCase() === 'follow-up') {
        const requestedLimit = 10000;
        let incidents = incidentReadModel.enabled()
          ? await incidentReadModel.list({ limit: requestedLimit, scanLimit: requestedLimit, partitionKey: query.partitionKey })
          : await sharePoint.listIncidentRows(requestedLimit);
        try { incidents = await sharePoint.attachConfiguredWorkItems(incidents, Infinity); }
        catch (error) { context.log.warn('Operations follow-up summary enrichment unavailable:', error.message); }
        const count = incidents.reduce((total, incident) => total + (incident.workItems || [])
          .filter(workItem => workItem.role === 'RELATED' && !isClosedWorkItemState(workItem.state)).length, 0);
        return jsonResponse(context, 200, { ok: true, data: { count, source: 'all-time-open-related-follow-up-summary' } });
      }
      if (query.cursor || query.pageSize) {
        const page = await sharePoint.listIncidentPage(query.pageSize, query.cursor);
        return jsonResponse(context, 200, { ok: true, data: { items: page.items, nextCursor: page.nextCursor, hasMore: Boolean(page.nextCursor) } });
      }
      // The explorer does not need audit/work-item enrichment for every row.
      // Keep that enrichment for the detail endpoint and reports only.
      if (incidentReadModel.enabled()) {
        try {
          const requestedLimit = String(query.limit || '').toLowerCase() === 'all'
            ? 10000
            : Math.max(1, Math.min(Number(query.limit) || 1000, 2000));
          const cached = await incidentReadModel.list({ limit: requestedLimit, scanLimit: requestedLimit, partitionKey: query.partitionKey });
          const recent = query.partitionKey ? [] : await recentIncidentHeadFast();
          const merged = mergeIncidentHead(cached, recent).slice(0, requestedLimit);
          // The read model intentionally stores lightweight incident rows, but
          // the explorer still needs the authoritative related-work mapping.
          // Without this enrichment, incidents with child tickets appear to
          // have no related work and can be misread as fully closed.
          let enriched = merged;
          try {
            enriched = await sharePoint.attachConfiguredWorkItems(merged);
          } catch (error) {
            // Keep the read-model response available during a transient
            // supporting-list failure; detail can still retry enrichment.
            context.log.warn('Operations related-work enrichment unavailable:', error.message);
          }
          const filtered = filterIncidents(enriched, query);
          return jsonResponse(context, 200, { ok: true, data: { items: filtered, count: filtered.length, source: 'azure-table-read-model' } });
        } catch (error) {
          context.log.warn('Operations incident read model unavailable; falling back to SharePoint:', error.message);
        }
      }
      const requestedLimit = String(query.limit || '').toLowerCase() === 'all'
        ? 10000
        : Math.max(1, Math.min(Number(query.limit) || 1000, 2000));
      let incidents = await sharePoint.listIncidentRows(requestedLimit);
      try {
        incidents = await sharePoint.attachConfiguredWorkItems(incidents, Infinity);
      } catch (error) {
        context.log.warn('Operations related-work fallback enrichment unavailable:', error.message);
      }
      incidents = filterIncidents(incidents, query);
      return jsonResponse(context, 200, { ok: true, data: { items: incidents, count: incidents.length } });
    }

    // Additive read-model route. It is deliberately opt-in so existing
    // Operations Hub, Power Automate and API behaviour remains unchanged.
    if (path === 'incidents-read-model') {
      if (!incidentReadModel.enabled()) return jsonResponse(context, 404, { ok: false, error: 'READ_MODEL_DISABLED' });
      const items = await incidentReadModel.list({ limit: req.query && req.query.limit, partitionKey: req.query && req.query.partitionKey });
      return jsonResponse(context, 200, { ok: true, data: { items, count: items.length, source: 'azure-table-read-model' } });
    }

    if (path === 'alert-events') {
      const status = String(req.query && req.query.status || '').trim().toUpperCase();
      const top = Math.max(1, Math.min(Number(req.query && req.query.top) || 200, 1000));
      const events = await sharePoint.listAlertEvents(top, status);
      return jsonResponse(context, 200, { ok: true, data: { items: events, count: events.length } });
    }

    if (path === 'mappings') {
      const admin = auth.requireAnyRole(context, req, ['admin']);
      if (!admin.ok) return jsonResponse(context, admin.status, admin.body);
      const mappings = await sharePoint.listMappings({ includeDisabled: true });
      return jsonResponse(context, 200, { ok: true, data: { items: mappings, count: mappings.length } });
    }

    const detailMatch = /^incidents\/([A-Za-z0-9._:-]+)$/.exec(path);
    if (detailMatch) {
      // Detail is opened from the explorer and must not be held hostage by a
      // throttled Audit/Work Items read. Use the read model as the fast
      // skeleton, then enrich opportunistically within a bounded deadline.
      const cached = incidentReadModel.enabled()
        ? await incidentReadModel.get(detailMatch[1]).catch(() => null)
        : null;
      const bounded = (promise, fallback, timeoutMs) => Promise.race([
        Promise.resolve(promise).catch(() => fallback),
        new Promise(resolve => setTimeout(() => resolve(fallback), timeoutMs))
      ]);
      let [incident, audit] = await Promise.all([
        bounded(sharePoint.getIncident(detailMatch[1]), cached, 8000),
        bounded(sharePoint.listAudit(detailMatch[1]), [], 5000)
      ]);
      incident = incident || cached;
      audit = Array.isArray(audit) ? audit : [];
      if (!incident) return jsonResponse(context, 404, { ok: false, error: 'Incident not found' });
      const closure = audit
        .filter(event => ['INCIDENT_CLOSED', 'INCIDENT_MANUAL_OVERRIDE_CLOSED'].includes(String(event.eventType || '').toUpperCase()) && String(event.result || '').toUpperCase() === 'SUCCEEDED')
        .sort((left, right) => (Date.parse(right.timestamp || '') || 0) - (Date.parse(left.timestamp || '') || 0))[0];
      if (closure) {
        incident = {
          ...incident,
          operationsStatus: 'CLOSED',
          operationsClosedBy: closure.operationsUserEmail || '',
          operationsClosedAt: closure.timestamp || ''
        };
      }
      const summaryEvent = audit
        .filter(event => String(event.eventType || '').toUpperCase() === 'INCIDENT_SUMMARY_UPDATED' && String(event.result || '').toUpperCase() === 'SUCCEEDED')
        .sort((left, right) => (Date.parse(right.timestamp || '') || 0) - (Date.parse(left.timestamp || '') || 0))[0];
      if (summaryEvent) {
        try { incident = { ...incident, operationalSummary: JSON.parse(summaryEvent.detail || '{}') }; } catch (_) { /* keep incident readable */ }
      }
      return jsonResponse(context, 200, {
        ok: true,
        data: {
          incident: { ...incident, closeEligibility: operationsService.closeEligibility(incident) },
          timeline: [...audit, ...buildTimeline(incident)]
            .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
        }
      });
    }

    if (path === 'mappings/resolve') {
      const incident = await sharePoint.getIncident(req.query && req.query.incidentId);
      if (!incident) return jsonResponse(context, 404, { ok: false, error: 'Incident not found' });
      const mapping = operationsService.resolveMapping(await sharePoint.listMappings(), incident, req.query && req.query.supportTeam);
      return jsonResponse(context, 200, { ok: true, data: { mapping } });
    }

    return jsonResponse(context, 404, { ok: false, error: 'Operations API route not found' });
  } catch (err) {
    context.log.error('Operations SharePoint API failed:', sanitizeError(err));
    return jsonResponse(context, Number(err.status) || 503, {
      ok: false,
      error: err.code || 'OPERATIONS_REQUEST_FAILED',
      detail: err.message || 'Check the Operations Hub SharePoint List and API settings.',
      data: err.data
    });
  }
};

async function handleWrite(context, req, path, principal) {
  const writer = auth.requireOperationsWriter(context, req);
  if (!writer.ok) return jsonResponse(context, writer.status, writer.body);
  const body = parseBody(req.body);
  const actionContext = userActionContext(req, principal);
  if (path === 'settings/auto-restart') {
    const admin = auth.requireAnyRole(context, req, ['admin']);
    if (!admin.ok) return jsonResponse(context, admin.status, admin.body);
    if (body.enabled !== true && body.enabled !== false) return jsonResponse(context, 400, { ok: false, error: 'INVALID_ENABLED', detail: 'enabled must be true or false' });
    if (body.confirm !== true) return jsonResponse(context, 400, { ok: false, error: 'CONFIRMATION_REQUIRED', detail: 'confirm=true is required to change the global auto-restart setting' });
    const setting = await globalSettings.setAutoRestart(sharePoint, actionContext, body.enabled);
    return jsonResponse(context, 200, { ok: true, data: setting });
  }
  if (path === 'alert-events') {
    return jsonResponse(context, 405, {
      ok: false,
      error: 'ALERT_EVENTS_READ_ONLY',
      detail: 'Alert Events ingestion is restricted to the authenticated Production Power Automate endpoint.'
    });
  }
  const summaryMatch = /^incidents\/([A-Za-z0-9._:-]+)\/summary$/.exec(path);
  if (summaryMatch) {
    const incident = await sharePoint.getIncident(summaryMatch[1]);
    if (!incident) return jsonResponse(context, 404, { ok: false, error: 'INCIDENT_NOT_FOUND' });
    const summary = {
      overall: String(body.overall || '').trim().slice(0, 10000),
      appSupport: String(body.appSupport || '').trim().slice(0, 10000),
      tier2: String(body.tier2 || '').trim().slice(0, 10000)
    };
    await sharePoint.appendAudit({
      Title: 'INCIDENT_SUMMARY_UPDATED', EventId: crypto.randomUUID(),
      EventKey: `INCIDENT_SUMMARY_UPDATED:${incident.incidentId}:${Date.now()}`,
      CorrelationId: crypto.randomUUID(), IncidentId: incident.incidentId,
      Action: 'INCIDENT_SUMMARY_UPDATED', Result: 'SUCCEEDED',
      OperationsUserId: principal.userId || '', OperationsUserName: principal.userDetails || '',
      OperationsUserEmail: auth.getUserEmail(principal) || '', Detail: JSON.stringify(summary),
      OccurredAt: new Date().toISOString()
    });
    return jsonResponse(context, 200, { ok: true, data: { operationalSummary: summary } });
  }
  const legacyResolved = /^legacy-resolved-migration$/.test(path);
  if (legacyResolved) {
    const admin = auth.requireAnyRole(context, req, ['admin']);
    if (!admin.ok) return jsonResponse(context, admin.status, admin.body);
    if (body.confirmWrite !== true) {
      const incidents = (await sharePoint.listIncidents(5000)).filter(item => inLegacyRange(item.incidentId, body.from, body.to));
      return jsonResponse(context, 200, { ok: true, dryRun: true, data: incidents.map(legacyMigrationPreview) });
    }
    const incidents = (await sharePoint.listIncidents(5000)).filter(item => inLegacyRange(item.incidentId, body.from, body.to));
    const results = [];
    for (const incident of incidents) {
      const resolvedAt = legacyResolvedAt(incident);
      if (String(incident.status || '').toUpperCase() === 'RESOLVED' && incident.resolvedAt) {
        results.push({ incidentId: incident.incidentId, skipped: true, reason: 'ALREADY_RESOLVED' });
        continue;
      }
      await sharePoint.updateIncidentRecord(incident.sharePointId, {
        AlertStatus: 'RESOLVED',
        ResolvedAt: resolvedAt,
        LastSyncedAt: new Date().toISOString(),
        LastSourceMessageId: `legacy-resolved-migration:${incident.incidentId}`
      });
      await sharePoint.appendAudit({
        Title: 'LEGACY_RESOLVED_MIGRATION', EventId: crypto.randomUUID(),
        EventKey: `LEGACY_RESOLVED_MIGRATION:${incident.incidentId}`,
        CorrelationId: String(req.headers && (req.headers['x-correlation-id'] || req.headers['x-ms-request-id']) || crypto.randomUUID()),
        IncidentId: incident.incidentId, Action: 'LEGACY_RESOLVED_MIGRATION', Result: 'SUCCEEDED',
        OperationsUserId: principal.userId || '', OperationsUserName: principal.userDetails || '',
        OperationsUserEmail: auth.getUserEmail(principal) || '',
        Detail: 'One-time legacy migration: AlertStatus set to RESOLVED; related work and Operations status preserved.',
        OccurredAt: new Date().toISOString()
      });
      results.push({ incidentId: incident.incidentId, updated: true, resolvedAt });
    }
    return jsonResponse(context, 200, { ok: true, dryRun: false, data: results });
  }
  const legacyTimezone = /^legacy-timezone-migration$/.test(path);
  if (legacyTimezone) {
    const admin = auth.requireAnyRole(context, req, ['admin']);
    if (!admin.ok) return jsonResponse(context, admin.status, admin.body);
    const requestedIncidentId = String(body.incidentId || '').trim().toLowerCase();
    const incidents = requestedIncidentId
      ? [await sharePoint.getIncident(requestedIncidentId)].filter(Boolean)
      : await sharePoint.listIncidents(5000);
    // Legacy timezone repair is intentionally bounded to the historical case
    // range.  The IncidentId timestamp is the source of truth for FirstSeenAt;
    // do not infer the correction from the current offset because old records
    // contain both seven- and eight-hour variants.
    const candidates = incidents
      // The public INC-YYYY-NNNNNN suffix is the SharePoint item ID.
      // displayId is derived from FirstSeenAt and is therefore not a safe
      // filter key while repairing the timestamp that feeds that display.
      .filter(item => requestedIncidentId
        ? String(item.incidentId || '').trim().toLowerCase().includes(requestedIncidentId)
        : Number.isSafeInteger(Number(item.sharePointId)) && Number(item.sharePointId) >= Number(body.from || 1) && Number(item.sharePointId) <= Number(body.to || 894))
      .map(legacyTimezonePreview)
      .filter(item => item.eligible);
    if (body.confirmWrite !== true) return jsonResponse(context, 200, { ok: true, dryRun: true, data: candidates });
    const results = [];
    for (const candidate of candidates) {
      await sharePoint.updateIncidentRecord(candidate.sharePointId, {
        FirstSeenAt: candidate.newFirstSeenAt,
        ...(candidate.newResolvedAt ? { ResolvedAt: candidate.newResolvedAt } : {})
      });
      await sharePoint.appendAudit({
        Title: 'LEGACY_TIMEZONE_MIGRATION', EventId: crypto.randomUUID(),
        EventKey: `LEGACY_TIMEZONE_MIGRATION:${candidate.incidentId}`,
        CorrelationId: String(req.headers && (req.headers['x-correlation-id'] || req.headers['x-ms-request-id']) || crypto.randomUUID()),
        IncidentId: candidate.incidentId, Action: 'LEGACY_TIMEZONE_MIGRATION', Result: 'SUCCEEDED',
        OperationsUserId: principal.userId || '', OperationsUserName: principal.userDetails || '',
        OperationsUserEmail: auth.getUserEmail(principal) || '',
        Detail: JSON.stringify({ oldFirstSeenAt: candidate.firstSeenAt, newFirstSeenAt: candidate.newFirstSeenAt, oldResolvedAt: candidate.resolvedAt, newResolvedAt: candidate.newResolvedAt }),
        OccurredAt: new Date().toISOString()
      });
      results.push({ ...candidate, updated: true });
    }
    return jsonResponse(context, 200, { ok: true, dryRun: false, data: results });
  }
  if (path === 'repair-closed-incidents') {
    const admin = auth.requireAnyRole(context, req, ['admin']);
    if (!admin.ok) return jsonResponse(context, admin.status, admin.body);
    // Keep the repair read within the same practical range as the UI list.
    // The current store is just over 1,000 rows; asking Graph for 5,000 here
    // can time out even though the paged UI request succeeds.
    // Process a bounded batch so SharePoint/Function execution stays within
    // its request window. Repaired rows are excluded using recent closure
    // audit events; repeated invocations therefore advance through history.
    let incidents;
    let lastReadError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        incidents = await sharePoint.listIncidentRecords(1200);
        break;
      } catch (error) {
        lastReadError = error;
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)));
      }
    }
    if (!incidents) throw lastReadError || new Error('Unable to read Operations Hub incidents from SharePoint');
    let audits = [];
    try { audits = await sharePoint.listAllAudit(1500); } catch (error) { audits = []; }
    const closedByIncident = new Map();
    for (const event of audits) {
      if (String(event.eventType || '').toUpperCase() !== 'INCIDENT_CLOSED' || String(event.result || '').toUpperCase() !== 'SUCCEEDED') continue;
      const key = String(event.incidentId || '').trim().toLowerCase();
      if (!key) continue;
      const previous = closedByIncident.get(key);
      if (!previous || Date.parse(event.timestamp || '') > Date.parse(previous.timestamp || '')) closedByIncident.set(key, event);
    }
    const allCandidates = incidents.filter(item => {
      const key = String(item.incidentId || '').trim().toLowerCase();
      if (closedByIncident.has(key)) return false;
      return String(item.operationsStatus || '').toUpperCase() !== 'CLOSED' &&
        ['CLOSED', 'DONE', 'COMPLETED', 'RESOLVED'].includes(String(item.adoState || '').toUpperCase()) &&
        ['RESOLVED', 'RECOVERED', 'CLOSED'].includes(String(item.status || '').toUpperCase());
    });
    const candidates = allCandidates.slice(0, 20);
    if (body.confirmWrite !== true) {
      return jsonResponse(context, 200, { ok: true, dryRun: true, data: { scanned: incidents.length, auditEvents: audits.length, candidateCount: allCandidates.length, batchSize: candidates.length, candidates: candidates.map(item => ({ incidentId: item.incidentId, sharePointId: item.sharePointId, currentStatus: item.operationsStatus || '', closedAt: closedByIncident.get(String(item.incidentId).toLowerCase())?.timestamp || '' })) } });
    }
    const results = [];
    for (const incident of candidates) {
      const event = closedByIncident.get(String(incident.incidentId || '').trim().toLowerCase());
      try {
        const event = closedByIncident.get(String(incident.incidentId || '').trim().toLowerCase());
        const occurredAt = event?.timestamp || new Date().toISOString();
        await sharePoint.updateIncidentRecord(incident.sharePointId, {
          OperationsStatus: 'CLOSED',
          OperationsClosedAt: occurredAt,
          OperationsClosedBy: event?.operationsUserEmail || principal.userDetails || '',
          LastSyncedAt: new Date().toISOString()
        });
        await sharePoint.appendAudit({
          Title: 'INCIDENT_CLOSED', EventId: crypto.randomUUID(),
          EventKey: `INCIDENT_CLOSED:${incident.incidentId}:REPAIR`,
          CorrelationId: crypto.randomUUID(), IncidentId: incident.incidentId,
          Action: 'INCIDENT_CLOSED', Result: 'SUCCEEDED',
          OperationsUserEmail: event?.operationsUserEmail || principal.userDetails || '',
          Detail: JSON.stringify({ repair: true, source: event ? 'closure-audit' : 'recovered-ado-closed' }),
          OccurredAt: occurredAt
        });
        results.push({ incidentId: incident.incidentId, repaired: true });
      } catch (error) {
        results.push({ incidentId: incident.incidentId, repaired: false, error: error.message || 'Update failed' });
      }
    }
    return jsonResponse(context, 200, { ok: true, dryRun: false, data: { scanned: incidents.length, auditEvents: audits.length, candidateCount: allCandidates.length, batchSize: candidates.length, remaining: Math.max(0, allCandidates.length - candidates.length), repaired: results.filter(item => item.repaired).length, failed: results.filter(item => !item.repaired).length, results } });
  }
  // Alert Events is intentionally a read-only monitoring surface. Event
  // ingestion remains automation-only above; reconciliation is owned by the
  // scheduled service and must not be triggered from the UI.
  if (/^alert-events\/[A-Za-z0-9._:-]+\/(process|confirm|reject)$/.test(path)) {
    return jsonResponse(context, 405, {
      ok: false,
      error: 'ALERT_EVENTS_READ_ONLY',
      detail: 'Alert Events is read-only. The production Flow and scheduled reconciliation own lifecycle updates.'
    });
  }
  const backfill = /^incidents\/([A-Za-z0-9._:-]+)\/resolved-backfill$/.exec(path);
  if (backfill) {
    const incident = await sharePoint.getIncident(backfill[1]);
    if (!incident) return jsonResponse(context, 404, { ok: false, error: 'INCIDENT_NOT_FOUND' });
    const result = await alertService.ingest({
      ...body, eventType: 'RESOLVED', incidentId: incident.incidentId,
      messageId: body.messageId || `resolved-backfill:${incident.incidentId}:${body.resolvedAt || ''}`,
      alertName: body.alertName || incident.alertName, resource: body.resource || incident.resource,
      firstSeenAt: body.firstSeenAt || incident.firstSeen, receivedAt: body.receivedAt || body.resolvedAt
    }, actionContext);
    return jsonResponse(context, result.duplicate ? 200 : 202, { ok: true, data: result });
  }
  const manualClose = /^incidents\/([A-Za-z0-9._:-]+)\/manual-close$/.exec(path);
  if (manualClose) {
    const data = await operationsService.manualCloseIncident({ ...body, incidentId: manualClose[1] }, actionContext);
    return jsonResponse(context, 200, { ok: true, data });
  }
  const manualAlert = /^incidents\/([A-Za-z0-9._:-]+)\/manual-alert-status$/.exec(path);
  if (manualAlert) {
    const data = await operationsService.manualAlertStatus({ ...body, incidentId: manualAlert[1] }, actionContext);
    return jsonResponse(context, 200, { ok: true, data });
  }
  const delegated = require('../shared/ado-user-token');
  const token = await delegated.getValidAccessToken(req, principal);
  if (!token.ok) {
    return jsonResponse(context, token.status || 428, {
      ok: false,
      error: token.error || 'Azure DevOps connection required',
      connectUrl: '/api/ado-auth-start?returnTo=/operations.html'
    });
  }
  const verified = await require('../shared/ado-identity').verifyAdoIdentity(token.accessToken);
  if (!verified.ok) {
    return jsonResponse(context, 428, {
      ok: false,
      error: verified.error,
      connectUrl: '/api/ado-auth-start?returnTo=/operations.html'
    }, token.setCookie);
  }
  const match = /^incidents\/([A-Za-z0-9._:-]+)\/(.+)$/.exec(path);
  if (!match && path !== 'incidents/synchronize') return jsonResponse(context, 404, { ok: false, error: 'Operations write route not found' }, token.setCookie);
  const incidentId = match?.[1];
  const action = match?.[2];
  const adoActionContext = {
    accessToken: token.accessToken,
    correlationId: String(req.headers && (req.headers['x-correlation-id'] || req.headers['x-ms-request-id']) || require('crypto').randomUUID()),
    operationsIdentity: {
      id: principal.userId || '',
      name: principal.userDetails || '',
      email: principal.userDetails || ''
    },
    adoIdentity: verified.identity,
    principalHeader: req.headers && (req.headers['x-ms-client-principal'] || req.headers['X-MS-CLIENT-PRINCIPAL'] || '')
  };
  if (path === 'incidents/synchronize') {
    if (!operationsService.featureEnabled('OPERATIONS_SYNC_ENABLED')) return jsonResponse(context, 503, { ok: false, error: 'FEATURE_DISABLED' }, token.setCookie);
    if (!Array.isArray(body.incidentIds) || !body.incidentIds.length || body.incidentIds.length > 5 || body.incidentIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(id))) return jsonResponse(context, 400, { ok: false, error: 'Provide 1 to 5 incident IDs' }, token.setCookie);
    const results = [];
    for (const id of new Set(body.incidentIds)) {
      try {
        const incident = await sharePoint.getIncident(id);
        if (!incident) throw new Error('Incident not found');
        if (String(incident.operationsStatus || '').toUpperCase() === 'CLOSED' && body.includeClosed !== true) { results.push({ incidentId: id, ok: true, skipped: true }); continue; }
        const result = await operationsService.synchronize({ incidentId: id }, adoActionContext);
        const failed = result.items.filter(item => !item.ok).length;
        results.push({ incidentId: id, ok: failed === 0, detail: failed ? failed + ' work item(s) failed' : '' });
      } catch (err) { results.push({ incidentId: id, ok: false, detail: err.message || 'Synchronization failed' }); }
    }
    return jsonResponse(context, 200, { ok: true, data: { results } }, token.setCookie);
  }
  let data;
  if (action === 'work-items/related/preview') data = await operationsService.previewRelatedBatch({ ...body, incidentId }, adoActionContext);
  else if (action === 'work-items/related') data = await operationsService.createRelated({ ...body, incidentId }, adoActionContext);
  else if (action === 'work-items/related/batch') data = await operationsService.createRelatedBatch({ ...body, incidentId }, adoActionContext);
  else if (action === 'work-items/link') data = await operationsService.linkExisting({ ...body, incidentId }, adoActionContext);
  else if (action === 'synchronize') data = await operationsService.synchronize({ ...body, incidentId }, adoActionContext);
  else if (action === 'close') data = await operationsService.closeIncident({ ...body, incidentId }, adoActionContext);
  else if (action === 'tier1/restart-app-service') data = await operationsService.restartAppService({ ...body, incidentId }, adoActionContext);
  else return jsonResponse(context, 404, { ok: false, error: 'Operations write route not found' }, token.setCookie);
  return jsonResponse(context, 200, { ok: true, data }, token.setCookie);
}

function extractSafeAdoImages(html) {
  const images = [];
  // ADO returns comment rich text in several forms depending on how the
  // image was added: HTML, HTML-encoded HTML, or Markdown. Normalize the
  // common entity encoding first, then inspect all supported forms.
  const source = String(html || '')
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/gi, '"')
    .replace(/&#x22;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
  const candidates = [];
  const htmlPattern = /<img\b[^>]*\bsrc\s*=\s*["'](https:\/\/[^"']+)["'][^>]*>/gi;
  const markdownPattern = /!\[[^\]]*\]\(\s*<?(https:\/\/[^\s)>]+)>?\s*\)/gi;
  let match;
  while ((match = htmlPattern.exec(source))) candidates.push(match[1]);
  while ((match = markdownPattern.exec(source))) candidates.push(match[1]);
  for (const candidate of candidates) {
    if (images.length >= 20) break;
    try {
      const url = new URL(candidate);
      const host = url.hostname.toLowerCase();
      if ((host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) && !images.some(image => image.url === url.toString())) {
        images.push({ url: url.toString() });
      }
    } catch (_) { /* ignore malformed image URLs */ }
  }
  return images;
}

function stripCommentHtml(value) {
  return String(value || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/div\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function enrichHandoffDiscussionSummaries(report) {
  const tickets = report && report.handoffs && report.handoffs.tickets || [];
  await Promise.all(tickets.map(async ticket => {
    try {
      const result = await ado.listWorkItemComments(ticket.workItemId);
      if (!result.ok) throw new Error(`ADO comments returned ${result.status}`);
      const comments = Array.isArray(result.body && result.body.comments) ? result.body.comments : [];
      const text = comments.map(comment => stripCommentHtml(comment.text || comment.renderedText || comment.htmlContent || '')).join('\n');
      ticket.discussionSummary = buildDiscussionSummary(comments, text);
    } catch (_) {
      ticket.discussionSummary = { discussionCount: 0, hasDiscussion: false, rootCauseStatus: 'UNAVAILABLE', resolutionStatus: 'UNAVAILABLE', rootCause: '', resolution: '', lastDiscussionAt: '' };
    }
  }));
}

function buildDiscussionSummary(comments, text) {
  const extract = (labels) => {
    const label = labels.join('|');
    const match = new RegExp(`(?:${label})\\s*[:：-]?\\s*([^\\n]+)`, 'i').exec(text);
    const value = String(match && match[1] || '').trim();
    return /^(\[?\s*(รอข้อมูล|ยังไม่ทราบ|ยังไม่มี|pending|n\/?a|unknown)\s*\]?)$/i.test(value) ? '' : value;
  };
  const rootCause = extract(['Root Cause', 'Root cause', 'สาเหตุ']);
  const resolution = extract(['Issue Resolution', 'Resolution', 'วิธีแก้ไข', 'แก้ไข']);
  const last = comments.slice().sort((a, b) => (Date.parse(b.createdDate || b.createdDateTime || '') || 0) - (Date.parse(a.createdDate || a.createdDateTime || '') || 0))[0];
  return { discussionCount: comments.length, hasDiscussion: comments.length > 0, rootCauseStatus: rootCause ? 'IDENTIFIED' : 'PENDING', resolutionStatus: resolution ? 'IDENTIFIED' : 'PENDING', rootCause, resolution, lastDiscussionAt: last && (last.createdDate || last.createdDateTime) || '' };
}

function inLegacyRange(id, from = 180, to = 278) {
  const match = /^INC-\d{4}-(\d+)$/.exec(String(id || '').trim().toUpperCase());
  if (!match) return false;
  const number = Number(match[1]);
  return number >= Number(from) && number <= Number(to);
}

function legacyResolvedAt(incident) {
  const candidates = [incident.lastAlertAt, incident.lastSeen, incident.firstSeen];
  const first = Date.parse(incident.firstSeen || '');
  for (const value of candidates) {
    const parsed = Date.parse(value || '');
    if (Number.isFinite(parsed) && (!Number.isFinite(first) || parsed > first)) return new Date(parsed).toISOString();
  }
  return new Date((Number.isFinite(first) ? first : Date.now()) + 1000).toISOString();
}

function legacyTimezonePreview(incident) {
  const match = /^inc-(\d{14})-/.exec(String(incident.incidentId || ''));
  if (!match) return { incidentId: incident.incidentId, eligible: false, reason: 'NO_CANONICAL_INCIDENT_TIME' };
  const raw = match[1];
  // IncidentId timestamps are generated from the canonical UTC FirstSeenAt.
  const expectedFirst = Date.parse(`${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}Z`);
  const currentFirst = Date.parse(incident.firstSeen || '');
  if (!Number.isFinite(currentFirst) || !Number.isFinite(expectedFirst)) return { incidentId: incident.incidentId, eligible: false, reason: 'INVALID_TIMESTAMP' };
  if (currentFirst === expectedFirst) return { incidentId: incident.incidentId, eligible: false, reason: 'ALREADY_CANONICAL' };
  const currentResolved = Date.parse(incident.resolvedAt || '');
  // Preserve the observed incident duration while moving the event to the
  // canonical UTC start. This avoids applying a guessed fixed offset to old
  // ResolvedAt values and guarantees the lifecycle remains chronological.
  const duration = Number.isFinite(currentResolved) ? Math.max(1000, currentResolved - currentFirst) : 0;
  const newResolved = duration ? new Date(expectedFirst + duration).toISOString() : '';
  if (newResolved && Date.parse(newResolved) <= expectedFirst) return { incidentId: incident.incidentId, eligible: false, reason: 'INVALID_RESOLUTION_SEQUENCE' };
  return {
    eligible: true, sharePointId: incident.sharePointId, incidentId: incident.incidentId,
    firstSeenAt: incident.firstSeen, newFirstSeenAt: new Date(expectedFirst).toISOString(),
    resolvedAt: incident.resolvedAt || '', newResolvedAt: newResolved
  };
}

function legacyMigrationPreview(incident) {
  return { incidentId: incident.incidentId, currentAlertStatus: incident.status || '', operationsStatus: incident.operationsStatus || '', resolvedAt: legacyResolvedAt(incident), action: String(incident.status || '').toUpperCase() === 'RESOLVED' && incident.resolvedAt ? 'SKIP' : 'UPDATE_ALERT_TO_RESOLVED' };
}

function userActionContext(req, principal) {
  return {
    correlationId: String(req.headers && (req.headers['x-correlation-id'] || req.headers['x-ms-request-id']) || crypto.randomUUID()),
    operationsIdentity: { id: principal.userId || '', name: principal.userDetails || '', email: principal.userDetails || '' }
  };
}

function automationActionContext(req) {
  return {
    correlationId: String(req.headers && (req.headers['x-correlation-id'] || req.headers['x-ms-workflow-run-id']) || crypto.randomUUID()),
    operationsIdentity: { id: 'power-automate', name: 'Power Automate', email: '' }, shadow: true
  };
}

function automationAuthorized(req) {
  const expected = String(process.env.OPERATIONS_AUTOMATION_KEY || '');
  const actual = String(req.headers && req.headers['x-operations-automation-key'] || '');
  return Boolean(expected && actual && expected.length === actual.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual)));
}

function parseBody(body) {
  if (!body) return {};
  if (typeof body === 'object') return body;
  try { return JSON.parse(body); } catch (err) {
    throw Object.assign(new Error('Request body must be valid JSON'), { status: 400, code: 'INVALID_JSON' });
  }
}

function normalizePath(path) {
  const value = String(path || '').replace(/^\/+|\/+$/g, '');
  if (!value || value.includes('..') || value.includes('\\') || /%2f|%5c/i.test(value)) return '';
  return value;
}

function filterIncidents(items, query) {
  const status = String(query.status || '').trim().toUpperCase();
  const search = String(query.search || '').trim().toLowerCase();
  const from = Date.parse(String(query.from || ''));
  const to = Date.parse(String(query.to || ''));
  return (items || []).filter(item => {
    const firstSeen = Date.parse(item.firstSeen || item.receivedAt || item.createdAt || '');
    if (Number.isFinite(from) && (!Number.isFinite(firstSeen) || firstSeen < from)) return false;
    if (Number.isFinite(to) && (!Number.isFinite(firstSeen) || firstSeen >= to)) return false;
    const statusMatch = !status || [item.status, item.trackingStatus, item.workflowStatus, item.adoState]
      .some(value => String(value || '').toUpperCase() === status);
    const workItemSearch = (item.workItems || []).flatMap(workItem => [
      workItem.workItemId,
      workItem.role,
      workItem.supportTeam,
      workItem.state,
      workItem.assignedTo
    ]);
    const haystack = [item.displayId, item.sharePointId, item.incidentId, item.alertName, item.resource, item.service, item.environment, item.workItemId, item.assignedTo, ...workItemSearch]
      .join(' ').toLowerCase();
    return statusMatch && (!search || haystack.includes(search));
  });
}

function dashboardSummary(incidents, query = {}, now = new Date()) {
  const items = incidents || [];
  const selectedDate = validBangkokDate(query.date) || bangkokDateKey(now);
  const dailyItems = items
    .filter(item => incidentDateKey(item) === selectedDate)
    .sort((a, b) => incidentTimestamp(b) - incidentTimestamp(a));
  const resolvedToday = items.filter(item => dateKey(item.resolvedAt) === selectedDate);
  const adoCreatedToday = items.filter(item => dateKey(item.adoCreatedAt) === selectedDate);
  const activeItems = items.filter(item => !isOperationsClosed(item));
  const lifecycleConflicts = activeItems.filter(item => item.hasLifecycleConflict && !isWaitingForResolved(item));
  const needsAttention = activeItems
    .filter(item => isBacklogItem(item))
    .sort((a, b) => incidentTimestamp(b) - incidentTimestamp(a))
    .slice(0, 8);

  return {
    totalIncidents: items.length,
    adoWorkItems: items.reduce((sum, item) => sum + workItemCount(item, 'total'), 0),
    openWorkItems: items.reduce((sum, item) => sum + workItemCount(item, 'open'), 0),
    closedWorkItems: items.reduce((sum, item) => sum + workItemCount(item, 'closed'), 0),
    awaitingApproval: items.filter(item => item.workflowStatus === 'AWAITING_APPROVAL' || item.trackingStatus === 'PENDING').length,
    cancelledItems: items.filter(item => item.trackingStatus === 'CANCELLED').length,
    failedItems: items.filter(item => item.trackingStatus === 'FAILED').length,
    lifecycleConflicts: lifecycleConflicts.length,
    recentIncidents: items.slice(0, 10),
    selectedDate,
    daily: {
      newIncidents: dailyItems.length,
      resolvedIncidents: resolvedToday.length,
      adoCreated: adoCreatedToday.length,
      failedIncidents: dailyItems.filter(item => item.trackingStatus === 'FAILED').length,
      pendingApproval: dailyItems.filter(item => item.workflowStatus === 'AWAITING_APPROVAL' || item.trackingStatus === 'PENDING').length,
      openBacklog: items.filter(item => {
        const openedDate = dateKey(item.firstSeen || item.receivedAt || item.createdAt);
        return activeItems.includes(item) && isBacklogItem(item) && openedDate && openedDate <= selectedDate;
      }).length,
      lifecycleConflicts: lifecycleConflicts.length,
      incidents: dailyItems.slice(0, 25),
      totalIncidents: dailyItems.length
    },
    dailySeries: buildDailySeries(items, selectedDate, 14),
    needsAttention,
    generatedAt: new Date().toISOString()
  };
}

function isOperationsClosed(item) {
  if (String(item.operationsStatus || '').toUpperCase() !== 'CLOSED') return false;

  // OperationsStatus is a historical/manual closure marker.  Do not let a
  // stale closure event hide an open related work item from the dashboard.
  // The work-item aggregate is the authoritative signal for outstanding team
  // work, including App Support tickets.
  if (workItemCount(item, 'open') > 0) return false;
  return !(item.workItems || []).some(workItem => !isClosedWorkItemState(workItem.state));
}

function isWaitingForResolved(item) {
  return !isOperationsClosed(item)
    && item.status === 'FIRING'
    && workItemCount(item, 'total') > 0
    && workItemCount(item, 'open') === 0;
}

function isWaitingForSupport(item) {
  return !isOperationsClosed(item)
    && !['PENDING', 'FAILED', 'NOT_CREATED'].includes(item.trackingStatus)
    && (item.workItems || []).some(workItem => workItem.role === 'RELATED' && !isClosedWorkItemState(workItem.state));
}

function isReadyToClose(item) {
  return !isOperationsClosed(item)
    && item.status === 'RESOLVED'
    && workItemCount(item, 'total') > 0
    && workItemCount(item, 'open') === 0;
}

function isActionRequired(item) {
  return !isOperationsClosed(item)
    && !isWaitingForSupport(item)
    && !isWaitingForResolved(item)
    && !isReadyToClose(item)
    && (['PENDING', 'FAILED', 'NOT_CREATED'].includes(item.trackingStatus)
      || Boolean(item.hasLifecycleConflict));
}

function isFollowUpItem(item) {
  return !isOperationsClosed(item)
    && !isActionRequired(item)
    && !isWaitingForResolved(item)
    && !isReadyToClose(item);
}

function isBacklogItem(item) {
  return !isOperationsClosed(item) && (
    ['NEW', 'OPEN', 'IN_PROGRESS'].includes(String(item.trackingStatus || '').toUpperCase())
    || isActionRequired(item) || isWaitingForSupport(item) || isWaitingForResolved(item) || isReadyToClose(item)
  );
}

function isClosedWorkItemState(value) {
  return ['CLOSED', 'DONE', 'REMOVED', 'RESOLVED', 'REJECT', 'REJECTED'].includes(String(value || '').trim().toUpperCase());
}

function workItemCount(item, kind) {
  if (item.workItemSummary && Number.isFinite(Number(item.workItemSummary[kind]))) {
    return Number(item.workItemSummary[kind]);
  }
  if (!item.workItemId) return 0;
  if (kind === 'total') return 1;
  if (kind === 'open') return item.trackingStatus === 'OPEN' ? 1 : 0;
  if (kind === 'closed') return item.trackingStatus === 'CLOSED' ? 1 : 0;
  return 0;
}

function buildDailySeries(items, endDate, days) {
  const end = bangkokDateToUtc(endDate);
  const series = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const point = new Date(end.getTime() - offset * 86400000);
    const date = bangkokDateKey(point);
    series.push({
      date,
      opened: items.filter(item => incidentDateKey(item) === date).length,
      resolved: items.filter(item => dateKey(item.resolvedAt) === date).length,
      failed: items.filter(item => incidentDateKey(item) === date && item.trackingStatus === 'FAILED').length
    });
  }
  return series;
}

function incidentDateKey(item) {
  return dateKey(item.firstSeen || item.receivedAt || item.createdAt || item.lastSeen);
}

function incidentTimestamp(item) {
  return Date.parse(item.firstSeen || item.receivedAt || item.createdAt || item.lastSeen || '') || 0;
}

function dateKey(value) {
  const parsed = Date.parse(value || '');
  return Number.isFinite(parsed) ? bangkokDateKey(new Date(parsed)) : '';
}

function bangkokDateKey(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function bangkokDateToUtc(value) {
  return new Date(`${value}T00:00:00+07:00`);
}

function validBangkokDate(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const parsed = bangkokDateToUtc(text);
  return !Number.isNaN(parsed.getTime()) && bangkokDateKey(parsed) === text ? text : '';
}

function buildTimeline(incident) {
  const events = [];
  addTimeline(events, incident.receivedAt, 'ALERT_RECEIVED', 'RECEIVED', 'Power Automate recorded the alert.');
  addTimeline(events, incident.firstSeen, 'ALERT_FIRING', 'FIRING', 'Monitoring first detected the incident.');
  addTimeline(events, incident.approvalRequestedAt, 'APPROVAL_REQUESTED', 'AWAITING_APPROVAL', 'Approval was requested.');
  addTimeline(events, incident.approvalCompletedAt, 'APPROVAL_COMPLETED', incident.approvalOutcome || 'COMPLETED', incident.approvalComment || 'Approval completed.');
  addTimeline(events, incident.adoCreatedAt, 'ADO_WORK_ITEM_CREATED', incident.adoState || 'CREATED', incident.workItemId ? `Work item #${incident.workItemId}` : '');
  addTimeline(events, incident.resolvedAt, 'ALERT_RESOLVED', 'RESOLVED', incident.durationMinutes == null ? 'Monitoring reported that the alert was resolved.' : `Alert resolved after ${incident.durationMinutes} minutes.`);
  addTimeline(events, incident.adoClosedAt, 'ADO_WORK_ITEM_CLOSED', incident.adoState || 'CLOSED', 'Azure DevOps work item closed.');
  addTimeline(events, incident.lastSyncedAt, 'LAST_SYNCED', incident.workflowStatus || 'SYNCED', incident.errorDetail || 'Latest status synchronized from Power Automate.');
  return events.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
}

function addTimeline(events, timestamp, eventType, result, detail) {
  if (!timestamp) return;
  events.push({ eventId: `${eventType}:${timestamp}`, timestamp, eventType, result, detail });
}

function jsonResponse(context, status, payload, setCookie) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate' };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  context.res = {
    status,
    headers,
    body: JSON.stringify(payload)
  };
}

function sanitizeError(err) {
  return { name: err && err.name, code: err && err.code, message: err && err.message };
}

module.exports.dashboardSummary = dashboardSummary;
module.exports.filterIncidents = filterIncidents;
module.exports.normalizePath = normalizePath;
