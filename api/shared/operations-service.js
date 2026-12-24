const crypto = require('crypto');
const defaultSharePoint = require('./operations-sharepoint-client');
const defaultAdo = require('./ado-client');
const defaultWorkItems = require('./operations-work-items');
const defaultAppService = require('./appservice-proxy-client');
const defaultAuditLog = require('./appservice-audit-client');

function featureEnabled(name) {
  return String(process.env[name] || '').trim().toLowerCase() === 'true';
}

function requireFeature(name) {
  if (!featureEnabled(name)) {
    const error = new Error(`Operations feature is disabled: ${name}`);
    error.status = 503;
    error.code = 'FEATURE_DISABLED';
    throw error;
  }
}

async function restartAppService(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_RESTART_ENABLED');
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  const appService = dependencies.appService || defaultAppService;
  const auditLog = dependencies.auditLog || defaultAuditLog;
  const incident = await requireIncident(sp, input.incidentId);
  const primary = (incident.workItems || []).find(item => item.role === 'PRIMARY') || {};
  if (!primary.workItemId) throw operationalError(409, 'PRIMARY_REQUIRED', 'The incident does not have a primary work item');
  const resource = String(input.resource || incident.resource || '').trim();
  if (!resource) throw operationalError(422, 'RESOURCE_REQUIRED', 'Incident resource is required');
  const actor = context.operationsIdentity?.email || context.operationsIdentity?.name || 'Operations Hub';
  const automaticRestart = context.operationsIdentity?.id === 'operations-auto-restart';
  let result;
  try {
    let subscriptionId = String(incident.environment || '').toLowerCase().includes('prod')
      ? process.env.APP_SERVICE_PROD_SUBSCRIPTION_ID
      : process.env.APP_SERVICE_SUBSCRIPTION_ID;
    const country = String(incident.country || incident.countryCode || '').trim().toUpperCase();
    const environment = String(incident.environment || '').trim().toUpperCase();
    if (country) {
      try {
        const client = require('./appservice-client');
        subscriptionId = client.getTarget(country, environment).subscriptionId;
      } catch (targetError) {
        throw operationalError(targetError.statusCode || 422, 'AZURE_TARGET_INVALID', targetError.message);
      }
    }
    result = await appService.restartAppService(resource, incident.resourceGroup, subscriptionId, context.principalHeader, {
      incidentId: incident.incidentId,
      workItemId: primary.workItemId,
      country,
      environment,
      source: automaticRestart ? 'Operations Hub Auto-Restart' : 'Operations Hub',
      sourcePage: automaticRestart ? '/operations-auto-restart' : '/operations.html#/incidents',
      reason: automaticRestart ? 'Automatic P1 App Service restart request submitted' : 'Restart request submitted'
    });
    if (!result || result.auditLogged !== true) {
      const fallback = await auditLog.safeAudit(context, {
        action: 'RestartAppService',
        user: actor,
        roles: context.operationsIdentity?.roles || [],
        appServiceName: resource,
        resourceGroup: incident.resourceGroup,
        result: 'Success',
        reason: automaticRestart ? 'Automatic P1 App Service restart request submitted' : 'Restart request submitted',
        logSource: automaticRestart ? 'Operations Hub Auto-Restart' : 'Operations Hub',
        sourcePage: automaticRestart ? '/operations-auto-restart' : '/operations.html#/incidents',
        environment: incident.environment || 'PRD',
        subscriptionId,
        country,
        environment,
        incidentId: incident.incidentId,
        workItemId: primary.workItemId,
        eventKey: `restart:${resource}:${Date.now()}`
      });
      if (!fallback || fallback.ok !== true) {
        throw operationalError(502, 'APP_SERVICE_AUDIT_FAILED', 'App Service restarted, but the Portal audit log could not be written');
      }
    }
    const detail = [
      '✅ TIER1 ACTION COMPLETED', '',
      'Action: Restart App Service', `Resource: ${resource}`,
      `Environment: ${incident.environment || 'Unknown'}`, 'Result: Successfully completed',
      `Performed by: ${actor}`, `Performed at: ${formatBangkokTime(new Date().toISOString())}`,
      'Source: Operations Hub'
    ].join('\n');
    const comment = await ado.addWorkItemComment(primary.workItemId, detail, { accessToken: context.accessToken });
    if (!comment.ok) throw operationalError(comment.status || 502, 'ADO_COMMENT_FAILED', 'App Service restarted, but VSTS Discussion could not be added');
    const workItem = await ado.getWorkItem(primary.workItemId, { accessToken: context.accessToken });
    if (!workItem || !workItem.ok) {
      throw operationalError(workItem?.status || 502, 'ADO_TAG_LOOKUP_FAILED', 'App Service restarted and VSTS Discussion was added, but the VSTS Work Item tags could not be read');
    }
    const currentTags = String(workItem.body?.fields?.['System.Tags'] || '')
      .split(';')
      .map(tag => tag.trim())
      .filter(Boolean);
    const tags = Array.from(new Set([...currentTags, 'ITSupport_Tier1']));
    const tagAdded = !currentTags.some(tag => tag.toLowerCase() === 'itsupport_tier1');
    if (tagAdded) {
      const tagUpdate = await ado.updateWorkItem(primary.workItemId, [
        { op: 'add', path: '/fields/System.Tags', value: tags.join(';') }
      ], { accessToken: context.accessToken });
      if (!tagUpdate || !tagUpdate.ok) {
        throw operationalError(tagUpdate?.status || 502, 'ADO_TAG_UPDATE_FAILED', 'App Service restarted and VSTS Discussion was added, but ITSupport_Tier1 could not be added');
      }
    }
    await audit(sp, context, { incidentId: incident.incidentId, workItemId: primary.workItemId, action: 'TIER1_RESTART_APP_SERVICE', result: 'SUCCEEDED', detail: `${resource}; VSTS Discussion added; ITSupport_Tier1 tag ${tagAdded ? 'added' : 'already present'}` });
    return { incidentId: incident.incidentId, workItemId: primary.workItemId, resource, result: result || {}, discussionAdded: true, tagAdded, tag: 'ITSupport_Tier1' };
  } catch (err) {
    const detail = `Restart App Service failed for ${resource}: ${err.message}`;
    await audit(sp, context, { incidentId: incident.incidentId, workItemId: primary.workItemId, action: 'TIER1_RESTART_APP_SERVICE', result: 'FAILED', detail }).catch(() => {});
    throw err;
  }
}

function resolveMapping(mappings, incident, supportTeam) {
  const team = normalizeTeam(supportTeam);
  const candidates = (mappings || []).filter(mapping => {
    if (!mapping.enabled || normalizeTeam(mapping.supportTeam) !== team) return false;
    if (mapping.service && normalize(mapping.service) !== normalize(incident.service || incident.resource)) return false;
    if (mapping.environment && normalize(mapping.environment) !== normalize(incident.environment)) return false;
    if (mapping.alertNamePattern && !normalize(incident.alertName).includes(normalize(mapping.alertNamePattern))) return false;
    if (mapping.resourcePattern && !normalize(incident.resource).includes(normalize(mapping.resourcePattern))) return false;
    return true;
  }).sort((left, right) => Number(right.priority || 0) - Number(left.priority || 0));
  const mapping = candidates[0];
  if (!mapping) throw operationalError(422, 'MAPPING_NOT_FOUND', `No enabled mapping was found for ${team}`);
  const required = ['adoProject', 'workItemType', 'areaPath'];
  const missing = required.filter(field => !mapping[field]);
  if (missing.length) throw operationalError(422, 'MAPPING_INCOMPLETE', 'Mapping is missing: ' + missing.join(', '));
  // Tier 2 starts unassigned, including when an older mapping names an admin.
  return team === 'TIER2' ? { ...mapping, assignedTeam: '' } : mapping;
}

function findIterationForDate(tree, incidentDate) {
  const timestamp = Date.parse(incidentDate || '');
  if (!Number.isFinite(timestamp)) return '';
  const matches = [];
  function visit(node, parentPath) {
    if (!node || typeof node !== 'object') return;
    const path = node.path || (parentPath ? `${parentPath}\\${node.name || ''}` : node.name || '');
    const attributes = node.attributes || {};
    const start = Date.parse(attributes.startDate || '');
    const finish = Date.parse(attributes.finishDate || '');
    if (path && Number.isFinite(start) && Number.isFinite(finish) && timestamp >= start && timestamp <= finish) {
      matches.push({ path, span: finish - start });
    }
    for (const child of node.children || []) visit(child, path);
  }
  visit(tree, '');
  matches.sort((left, right) => left.span - right.span);
  return matches[0]?.path || '';
}

function buildCreatePatches(incident, mapping, input, primaryWorkItemId, organization, primaryWorkItem) {
  const defaultTitle = `[${incident.displayId || incident.incidentId}] ${incident.alertName || incident.service || 'Operations Hub incident'}${incident.resource ? ` | ${incident.resource}` : ''}`;
  const title = String(input.title || defaultTitle).trim().slice(0, 255);
  const alertDetails = [
    ['Current Alert State', incident.status],
    ['Alert', incident.alertName],
    ['Severity / Priority', [incident.severity, incident.priority].filter(Boolean).join(' / ')],
    ['Service', incident.service || incident.resource],
    ['Resource', incident.resource],
    ['Environment', incident.environment],
    ['Subscription', incident.subscription],
    ['Resource Group', incident.resourceGroup],
    ['Plan', incident.appServicePlan],
    ['Default Host', incident.defaultHost],
    ['Metric', incident.metric],
    ['Current Value', incident.currentValue],
    ['Threshold', incident.thresholdDetail],
    ['Summary', incident.alertSummary],
    ['First Seen', formatBangkokTime(incident.firstSeen)],
    ['Resolved At', formatBangkokTime(incident.resolvedAt)]
  ].filter(([, value]) => value != null && String(value).trim() !== '');
  const generatedDescription = [
    `<p><strong>Case ID:</strong> ${escapeHtml(incident.displayId || incident.incidentId)}</p>`,
    `<p><strong>Incident ID:</strong> ${escapeHtml(incident.incidentId)}</p>`,
    ...alertDetails.map(([label, value]) => `<p><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`),
    input.detail ? `<p><strong>Tier 1 detail:</strong><br>${escapeHtml(input.detail).replace(/\r?\n/g, '<br>')}</p>` : ''
  ].filter(Boolean).join('');
  const sourceDescription = String(primaryWorkItem?.fields?.['System.Description'] || generatedDescription);
  const description = normalizeTeam(mapping.supportTeam) === 'APP_SUPPORT'
    ? withAppSupportInvestigationRequest(sourceDescription)
    : sourceDescription;
  const tags = Array.from(new Set([
    ...String(mapping.defaultTags || '').split(';').map(tag => tag.trim()).filter(Boolean),
    'Operations_Hub'
  ])).join(';');
  const patches = [
    patch('/fields/System.Title', title),
    patch('/fields/System.Description', description),
    patch('/fields/System.AreaPath', mapping.areaPath)
  ];
  if (tags) patches.push(patch('/fields/System.Tags', tags));
  if (normalizeTeam(mapping.supportTeam) === 'TIER2') {
    patches.push(patch('/fields/System.AssignedTo', ''));
  } else if (mapping.assignedTeam) {
    patches.push(patch('/fields/System.AssignedTo', mapping.assignedTeam));
  }
  const iterationPath = mapping.iterationPathForIncident || mapping.iterationPath;
  if (iterationPath) patches.push(patch('/fields/System.IterationPath', iterationPath));
  for (const [field, value] of Object.entries(profileFields(mapping.supportTeam, incident, primaryWorkItem))) {
    if (value != null && String(value).trim() !== '') patches.push(patch(`/fields/${field}`, value));
  }
  if (primaryWorkItemId) {
    patches.push({
      op: 'add',
      path: '/relations/-',
      value: {
        rel: 'System.LinkTypes.Related',
        url: `https://dev.azure.com/${encodeURIComponent(organization)}/_apis/wit/workItems/${primaryWorkItemId}`,
        attributes: { comment: `Related to ${incident.displayId || incident.incidentId} through Operations Hub` }
      }
    });
  }
  return patches;
}

const APP_SUPPORT_INVESTIGATION_MARKER = 'App Support Investigation Request';

function withAppSupportInvestigationRequest(description) {
  if (String(description).includes(APP_SUPPORT_INVESTIGATION_MARKER)) return String(description);
  const standard = [
    '<h3>App Support Investigation Request</h3>',
    '<p>Grafana Monitoring ตรวจพบความผิดปกติของระบบ<br>รบกวนทีม <strong>App Support</strong> ตรวจสอบ Application ที่เกี่ยวข้องในส่วนดังต่อไปนี้:</p>',
    '<ul>',
    '<li><strong>Application Log / Exception</strong> — ตรวจสอบ Error, Exception หรือความผิดปกติของระบบ</li>',
    '<li><strong>Transaction / Process</strong> — ตรวจสอบ Transaction หรือ Process ที่อาจได้รับผลกระทบ</li>',
    '<li><strong>Application Functionality</strong> — ตรวจสอบว่ามี Function หรือ Service ใดไม่สามารถใช้งานได้หรือทำงานผิดปกติ</li>',
    '</ul>',
    '<h3>ผลการตรวจสอบ</h3>',
    '<p>กรุณาระบุผลการตรวจสอบเพื่อใช้ประกอบการติดตาม Incident:</p>',
    '<ul>',
    '<li><strong>Application Status:</strong> Normal / Degraded / Unavailable</li>',
    '<li><strong>Impact:</strong> No Impact / Impact Detected</li>',
    '<li><strong>Remark:</strong> ข้อมูลเพิ่มเติม (ถ้ามี)</li>',
    '</ul>',
    '<hr>'
  ].join('');
  return standard + String(description);
}

async function createRelated(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_CREATE_ENABLED');
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  const incident = await (typeof sp.getIncident === 'function'
    ? sp.getIncident(input.incidentId, { enrich: false })
    : requireIncident(sp, input.incidentId));
  if (!incident) throw operationalError(404, 'INCIDENT_NOT_FOUND', 'Incident not found');
  if (!incident.workItemId) throw operationalError(409, 'PRIMARY_REQUIRED', 'The incident does not have a primary work item');
  const mappings = await sp.listMappings();
  let mapping = resolveMapping(mappings, incident, input.supportTeam);
  if (normalizeTeam(mapping.supportTeam) === 'APP_SUPPORT' && typeof ado.listIterations === 'function') {
    try {
      const iterations = await ado.listIterations(mapping.adoProject, { accessToken: context.accessToken });
      if (iterations.ok && iterations.body) {
        const selected = findIterationForDate(iterations.body, incident.firstSeen);
        if (selected) mapping = { ...mapping, iterationPathForIncident: selected };
      }
    } catch (error) {
      // Iteration lookup is an enhancement; retain the configured mapping path
      // if ADO cannot provide the classification tree.
    }
  }
  const idempotencyKey = makeIdempotencyKey(input.incidentId, mapping.supportTeam, input.idempotencyKey);
  const stored = typeof sp.listConfiguredWorkItemsForIncident === 'function'
    ? await sp.listConfiguredWorkItemsForIncident(input.incidentId, 100)
    : await sp.listConfiguredWorkItems(1000);
  const existingForTeam = stored.find(item =>
    normalize(item.incidentId) === normalize(input.incidentId) &&
    normalizeOptionalTeam(item.supportTeam) === normalizeTeam(mapping.supportTeam)
  );
  if (existingForTeam) {
    await audit(sp, context, {
      incidentId: incident.incidentId,
      workItemId: existingForTeam.workItemId,
      action: 'CREATE_RELATED_WORK_ITEM',
      result: 'EXISTING_TEAM_WORK_ITEM',
      detail: `${normalizeTeam(mapping.supportTeam)} already has a related Work Item`,
      eventKey: `create-existing-team:${incident.incidentId}:${normalizeTeam(mapping.supportTeam)}:${existingForTeam.workItemId}`
    });
    return { incident, workItem: existingForTeam, mapping, duplicate: true };
  }
  const duplicate = stored.find(item => item.idempotencyKey === idempotencyKey);
  if (duplicate) {
    await audit(sp, context, {
      incidentId: incident.incidentId,
      workItemId: duplicate.workItemId,
      action: 'CREATE_RELATED_WORK_ITEM',
      result: 'IDEMPOTENT_REPLAY',
      detail: `${normalizeTeam(mapping.supportTeam)} request reused the existing Work Item`,
      eventKey: `create-replay:${idempotencyKey}:${context.correlationId || ''}`
    });
    return { incident, workItem: duplicate, mapping, duplicate: true };
  }

  const adoConfig = ado.getConfig();
  let credentialMode = 'DELEGATED';
  let primaryResponse = await ado.getWorkItem(incident.workItemId, { accessToken: context.accessToken });
  if (primaryResponse.status === 401 && featureEnabled('OPERATIONS_ADO_PAT_FALLBACK_ENABLED')) {
    primaryResponse = await ado.getWorkItem(incident.workItemId);
    credentialMode = 'PAT_FALLBACK';
  }
  if (!primaryResponse.ok || !primaryResponse.body) {
    const adoMessage = primaryResponse.body && typeof primaryResponse.body === 'object'
      ? String(primaryResponse.body.message || primaryResponse.body.error_description || '').trim()
      : '';
    const diagnostic = [`HTTP ${primaryResponse.status || 502}`, adoMessage].filter(Boolean).join(': ');
    throw operationalError(primaryResponse.status || 502, 'PRIMARY_READ_FAILED', `Primary Work Item could not be read before creating a related ticket (${diagnostic})`);
  }
  const patches = buildCreatePatches(incident, mapping, input, incident.workItemId, adoConfig.org, primaryResponse.body);
  let created = await ado.createWorkItem(mapping.adoProject, mapping.workItemType, patches, credentialMode === 'DELEGATED' ? { accessToken: context.accessToken } : undefined);
  if (created.status === 401 && credentialMode === 'DELEGATED' && featureEnabled('OPERATIONS_ADO_PAT_FALLBACK_ENABLED')) {
    created = await ado.createWorkItem(mapping.adoProject, mapping.workItemType, patches);
    credentialMode = 'PAT_FALLBACK';
  }
  if (!created.ok || !created.body || !created.body.id) {
    const adoMessage = created.body && typeof created.body === 'object'
      ? String(created.body.message || created.body.error_description || '').trim()
      : '';
    const diagnostic = [`HTTP ${created.status || 502}`, adoMessage].filter(Boolean).join(': ');
    throw operationalError(created.status || 502, 'ADO_CREATE_FAILED', `Azure DevOps create failed (${diagnostic})`);
  }
  const normalized = normalizeAdoWorkItem(created.body);
  const workItemUrl = normalized.url || buildWorkItemUrl(adoConfig.org, mapping.adoProject, normalized.workItemId);
  await sp.createWorkItemRecord({
    Title: normalized.title || `Work item #${normalized.workItemId}`,
    IncidentId: incident.incidentId,
    WorkItemId: normalized.workItemId,
    Role: 'RELATED',
    SupportTeam: normalizeTeam(mapping.supportTeam),
    State: normalized.state,
    WorkItemUrl: workItemUrl,
    AssignedTo: normalized.assignedTo || mapping.assignedTeam || '',
    IdempotencyKey: idempotencyKey
  });
  await audit(sp, context, {
    incidentId: incident.incidentId,
    workItemId: normalized.workItemId,
    action: 'CREATE_RELATED_WORK_ITEM',
    result: 'SUCCEEDED',
    detail: `${normalizeTeam(mapping.supportTeam)} via mapping ${mapping.mappingId}; credential ${credentialMode}`,
    eventKey: `create:${idempotencyKey}`
  });
  return { incident, workItem: { ...normalized, url: workItemUrl, role: 'RELATED', supportTeam: normalizeTeam(mapping.supportTeam) }, mapping, duplicate: false, credentialMode };
}

async function createRelatedBatch(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_CREATE_ENABLED');
  const teams = [...new Set((input.supportTeams || []).map(normalizeTeam))];
  if (!teams.length) throw operationalError(400, 'SUPPORT_TEAMS_REQUIRED', 'Select at least one support team');
  const requestKey = String(input.idempotencyKey || '').trim();
  if (!requestKey) throw operationalError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'idempotencyKey is required');
  const results = [];
  for (const supportTeam of teams) {
    try {
      const result = await createRelated({
        incidentId: input.incidentId,
        supportTeam,
        title: input.title,
        detail: input.detail,
        idempotencyKey: requestKey
      }, context, dependencies);
      results.push({ supportTeam, ok: true, duplicate: result.duplicate, workItem: result.workItem, mapping: result.mapping });
    } catch (error) {
      results.push({
        supportTeam,
        ok: false,
        error: error.code || 'CREATE_RELATED_FAILED',
        detail: error.message || 'Related Work Item creation failed'
      });
    }
  }
  return {
    incidentId: input.incidentId,
    succeeded: results.filter(item => item.ok).length,
    failed: results.filter(item => !item.ok).length,
    results
  };
}

async function previewRelatedBatch(input, context, dependencies = {}) {
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  const incident = await (typeof sp.getIncident === 'function'
    ? sp.getIncident(input.incidentId, { enrich: false })
    : requireIncident(sp, input.incidentId));
  if (!incident) throw operationalError(404, 'INCIDENT_NOT_FOUND', 'Incident not found');
  if (!incident.workItemId) throw operationalError(409, 'PRIMARY_REQUIRED', 'The incident does not have a primary work item');
  const teams = [...new Set((input.supportTeams || []).map(normalizeTeam))];
  if (!teams.length) throw operationalError(400, 'SUPPORT_TEAMS_REQUIRED', 'Select at least one support team');

  let primaryResponse = await ado.getWorkItem(incident.workItemId, { accessToken: context.accessToken });
  if (primaryResponse.status === 401 && featureEnabled('OPERATIONS_ADO_PAT_FALLBACK_ENABLED')) primaryResponse = await ado.getWorkItem(incident.workItemId);
  if (!primaryResponse.ok || !primaryResponse.body) {
    throw operationalError(primaryResponse.status || 502, 'PRIMARY_READ_FAILED', 'Primary Work Item could not be read for ticket preview');
  }

  const mappings = await sp.listMappings();
  const adoConfig = ado.getConfig();
  const results = teams.map(supportTeam => {
    const mapping = resolveMapping(mappings, incident, supportTeam);
    const patches = buildCreatePatches(incident, mapping, input, incident.workItemId, adoConfig.org, primaryResponse.body);
    const field = name => patches.find(item => item.path === `/fields/${name}`)?.value;
    const description = String(field('System.Description') || '');
    return {
      supportTeam,
      mapping,
      title: String(field('System.Title') || ''),
      description,
      descriptionText: htmlToPlainText(description),
      tags: String(field('System.Tags') || ''),
      primaryWorkItemId: incident.workItemId
    };
  });
  return { incidentId: incident.incidentId, results };
}

function profileFields(supportTeam, incident, primaryWorkItem) {
  const team = normalizeTeam(supportTeam);
  if (team === 'APP_SUPPORT') {
    return {
      'System.State': 'Assigned',
      // Verified against Production Service Form #881049 on 2026-09-25.
      'Custom.RequestType': 'Incident/Issue',
      'Custom.SeverityIncidentIssue': serviceFormSeverity(incident),
      'Custom.Deadline': serviceFormDeadline(incident.firstSeen),
      'Custom.ServicePriority': serviceFormPriority(incident),
      'Custom.Country': 'Thai',
      'Custom.GroupsofSubject': 'อื่น ๆ (Other)',
      'Custom.MonitoringSourceTracker': 'Not Applicable (N/A)',
      'Custom.ActualIncidentTime': incident.firstSeen || null
    };
  }
  const primary = primaryWorkItem?.fields || {};
  const fields = {};
  const cloneFields = [
    'Custom.Environment',
    'Custom.ApprovalStatus',
    'Custom.Permission',
    'Custom.ImpactCase',
    'Custom.PriorityCase',
    'Custom.TYPE_ALL',
    'Custom.SUBTYPE',
    // Production's SystemProgram field uses this generated reference name.
    'Custom.41f3ce19-9c22-4dda-95b0-f8d89964dfda',
    'Custom.TypeVSTS'
  ];
  for (const field of cloneFields) if (primary[field] != null) fields[field] = primary[field];
  if (!fields['Custom.Environment'] && incident.environment) fields['Custom.Environment'] = incident.environment;
  return fields;
}

function serviceFormSeverity(incident) {
  const severity = `${incident?.severity || ''} ${incident?.priority || ''}`.toUpperCase();
  if (severity.includes('CRITICAL') || severity.includes('P1')) return 'Severity-2';
  return 'Severity-2';
}

function serviceFormPriority(incident) {
  const severity = `${incident?.severity || ''} ${incident?.priority || ''}`.toUpperCase();
  if (severity.includes('CRITICAL') || severity.includes('P1')) return '2-High';
  return '2-High';
}

function serviceFormDeadline(firstSeen) {
  const source = new Date(firstSeen || Date.now());
  const valid = Number.isFinite(source.getTime()) ? source : new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(valid).map(part => [part.type, part.value]));
  const midnightBangkok = new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00+07:00`);
  midnightBangkok.setUTCDate(midnightBangkok.getUTCDate() + 3);
  return midnightBangkok.toISOString();
}

async function linkExisting(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_LINK_ENABLED');
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  const incident = await requireIncident(sp, input.incidentId);
  if (!incident.workItemId) throw operationalError(409, 'PRIMARY_REQUIRED', 'The incident does not have a primary work item');
  const workItemId = positiveInteger(input.workItemId, 'workItemId');
  if (workItemId === incident.workItemId) throw operationalError(409, 'PRIMARY_DUPLICATE', 'The primary work item is already linked');
  const existingRecords = await sp.listConfiguredWorkItems(1000);
  const trackedWorkItem = existingRecords.find(item => item.workItemId === workItemId);
  const duplicate = trackedWorkItem && normalize(trackedWorkItem.incidentId) === normalize(incident.incidentId) ? trackedWorkItem : undefined;
  if (duplicate) return { incident, workItem: duplicate, duplicate: true };
  if (trackedWorkItem) {
    throw operationalError(409, 'WORK_ITEM_ALREADY_TRACKED', `Work Item #${workItemId} is already tracked by another Incident`);
  }
  const supportTeam = normalizeTeam(input.supportTeam);
  const existingForTeam = existingRecords.find(item =>
    normalize(item.incidentId) === normalize(incident.incidentId) &&
    normalizeOptionalTeam(item.supportTeam) === supportTeam
  );
  if (existingForTeam) {
    throw operationalError(409, 'TEAM_WORK_ITEM_EXISTS', `${supportTeam} already has related Work Item #${existingForTeam.workItemId}`);
  }
  const result = await ado.getWorkItem(workItemId, { accessToken: context.accessToken });
  if (!result.ok || !result.body || !result.body.id) throw operationalError(result.status || 404, 'WORK_ITEM_NOT_FOUND', 'Azure DevOps work item could not be read');
  const normalized = normalizeAdoWorkItem(result.body);
  const link = await ado.addRelatedWorkItemLink(workItemId, incident.workItemId, `Related to ${incident.displayId || incident.incidentId} through Operations Hub`, { accessToken: context.accessToken });
  if (!link.ok && link.status !== 409) throw operationalError(link.status || 502, 'ADO_LINK_FAILED', 'Azure DevOps related link could not be created');
  const record = {
    Title: normalized.title || `Work item #${workItemId}`,
    IncidentId: incident.incidentId,
    WorkItemId: workItemId,
    Role: 'RELATED',
    SupportTeam: supportTeam,
    State: normalized.state,
    LastSyncedAt: new Date().toISOString(),
    IdempotencyKey: makeIdempotencyKey(incident.incidentId, supportTeam, `link-${workItemId}`)
  };
  if (normalized.url) record.WorkItemUrl = normalized.url;
  if (normalized.assignedTo) record.AssignedTo = normalized.assignedTo;
  if (normalized.createdAt) record.CreatedAt = normalized.createdAt;
  if (normalized.closedAt) record.ClosedAt = normalized.closedAt;
  await sp.createWorkItemRecord(record);
  await audit(sp, context, { incidentId: incident.incidentId, workItemId, action: 'LINK_EXISTING_WORK_ITEM', result: 'SUCCEEDED' });
  return { incident, workItem: { ...normalized, role: 'RELATED', supportTeam }, duplicate: false };
}

async function synchronize(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_SYNC_ENABLED');
  return synchronizeWorkItems(input, context, dependencies);
}

async function closeResolvedPrimaryIfReady(input, context, dependencies = {}) {
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  let incident = await requireIncident(sp, input.incidentId);
  if (String(incident.status || '').toUpperCase() !== 'RESOLVED') return { closed: false, reason: 'alert-not-resolved' };
  if (hasInvalidResolutionTimeline(incident)) {
    // Older records can contain a RESOLVED timestamp in the wrong timezone.
    // The alert status and receipt sequence are the authoritative recovery
    // signal for reconciliation; repair the stored timestamp before adding
    // the VSTS comment so the incident is not stranded in Processing.
    if (typeof sp.updateIncidentRecord !== 'function') return { closed: false, reason: 'invalid-resolution-timeline' };
    const firstSeen = Date.parse(incident.firstSeen || '');
    const receivedRecovery = Date.parse(incident.lastAlertAt || '');
    const repairedResolvedAt = Number.isFinite(receivedRecovery) && (!Number.isFinite(firstSeen) || receivedRecovery > firstSeen)
      ? new Date(receivedRecovery).toISOString()
      : new Date().toISOString();
    await sp.updateIncidentRecord(incident.sharePointId, { ResolvedAt: repairedResolvedAt, LastSyncedAt: new Date().toISOString() });
    await audit(sp, context, {
      incidentId: incident.incidentId,
      action: 'RESOLVED_TIMELINE_NORMALIZED',
      result: 'SUCCEEDED',
      detail: `Normalized stale ResolvedAt ${incident.resolvedAt || '(missing)'} to ${repairedResolvedAt} before VSTS reconciliation`
    });
    incident = await requireIncident(sp, input.incidentId);
  }
  const primary = (incident.workItems || []).find(item => item.role === 'PRIMARY');
  if (!primary) return { closed: false, reason: 'primary-missing' };
  if (defaultWorkItems.isClosedState(primary.state)) {
    const existingAudit = typeof sp.listAudit === 'function' ? await sp.listAudit(incident.incidentId) : [];
    if (!existingAudit.some(event => event.action === 'INCIDENT_CLOSED' && event.result === 'SUCCEEDED')) {
      await audit(sp, context, {
        incidentId: incident.incidentId,
        workItemId: primary.workItemId,
        action: 'INCIDENT_CLOSED',
        result: 'SUCCEEDED',
        detail: 'VSTS primary Work Item was already Closed; Operations Hub closure reconciled'
      });
    }
    return { closed: true, alreadyClosed: true, workItemId: primary.workItemId };
  }
  // Reconciliation can be retried after an external/manual close. Refresh the
  // authoritative ADO state before attempting comments or another transition.
  const latestPrimaryResponse = typeof ado.getWorkItem === 'function'
    ? await ado.getWorkItem(primary.workItemId, { accessToken: context.accessToken })
    : null;
  if (latestPrimaryResponse && latestPrimaryResponse.ok && latestPrimaryResponse.body) {
    const latestPrimary = normalizeAdoWorkItem(latestPrimaryResponse.body);
    if (defaultWorkItems.isClosedState(latestPrimary.state)) {
      const now = new Date().toISOString();
      await sp.updateIncidentRecord(incident.sharePointId, {
        AdoState: latestPrimary.state,
        AdoClosedAt: latestPrimary.closedAt || now,
        LastSyncedAt: now
      });
      return { closed: true, alreadyClosed: true, workItemId: primary.workItemId };
    }
  }
  const commentResult = await ensureResolvedPrimaryComment(incident, primary, sp, ado, context);
  const openRelated = (incident.workItems || []).filter(item => item.role === 'RELATED' && !defaultWorkItems.isClosedState(item.state));
  if (openRelated.length > 0) return { closed: false, reason: 'related-work-open', commented: commentResult.commented, blockingWorkItems: openRelated.map(item => item.workItemId) };

  const response = await ado.updateWorkItem(primary.workItemId, [
    { op: 'add', path: '/fields/System.State', value: 'Closed' }
  ]);
  if (!response.ok) throw operationalError(response.status || 502, 'PRIMARY_AUTO_CLOSE_FAILED', `Tier 1 Work Item #${primary.workItemId} could not be closed`);
  const normalized = normalizeAdoWorkItem(response.body || {});
  const now = new Date().toISOString();
  await sp.updateIncidentRecord(incident.sharePointId, {
    AdoState: normalized.state || 'Closed',
    AdoClosedAt: normalized.closedAt || now,
    LastSyncedAt: now
  });
  await audit(sp, context, {
    incidentId: incident.incidentId,
    workItemId: primary.workItemId,
    action: 'AUTO_CLOSE_TIER1_AFTER_RESOLVED',
    result: 'SUCCEEDED',
    detail: 'Monitoring is RESOLVED and all related Work Items are closed'
  });
  return { closed: true, commented: commentResult.commented, workItemId: primary.workItemId };
}

async function ensureResolvedPrimaryComment(incident, primary, sp, ado, context) {
  const eventKey = `RESOLVED_TIER1_COMMENT:${incident.incidentId}:${primary.workItemId}`;
  const existing = typeof sp.listAudit === 'function' ? await sp.listAudit(incident.incidentId) : [];
  if (existing.some(event => event.eventKey === eventKey)) return { commented: false, duplicate: true };

  const commentPat = process.env.ADO_RESOLVED_COMMENT_PAT;
  if (!commentPat) throw operationalError(503, 'RESOLVED_COMMENT_CREDENTIAL_MISSING', 'ADO_RESOLVED_COMMENT_PAT is required for the Tier 1 RESOLVED comment');

  const resolvedAt = formatBangkokTime(incident.resolvedAt || new Date().toISOString());
  const comment = `<p><b>✅ MONITORING ALERT RESOLVED</b></p><p>Monitoring reported that this alert is resolved.<br><b>Case ID:</b> ${escapeHtml(incident.displayId || incident.incidentId)}<br><b>Alert:</b> ${escapeHtml(incident.alertName || '')}<br><b>Resource:</b> ${escapeHtml(incident.resource || '')}<br><b>Environment:</b> ${escapeHtml(incident.environment || '')}<br><b>First seen (Asia/Bangkok):</b> ${escapeHtml(formatBangkokTime(incident.firstSeen))}<br><b>Resolved at (Asia/Bangkok):</b> ${escapeHtml(resolvedAt)}<br><b>Incident ID:</b> ${escapeHtml(incident.incidentId)}<br><b>Source:</b> Grafana Monitoring / Operations Hub</p>`;
  const response = await ado.updateWorkItem(primary.workItemId, [
    { op: 'add', path: '/fields/System.History', value: comment }
  ], { pat: commentPat });
  if (!response.ok) throw operationalError(response.status || 502, 'PRIMARY_RESOLVED_COMMENT_FAILED', `RESOLVED comment could not be added to Tier 1 Work Item #${primary.workItemId}`);
  await audit(sp, context, {
    incidentId: incident.incidentId,
    workItemId: primary.workItemId,
    action: 'ADD_RESOLVED_COMMENT_TO_TIER1',
    result: 'SUCCEEDED',
    detail: 'Monitoring RESOLVED comment added to the Tier 1 Work Item',
    eventKey
  });
  return { commented: true, duplicate: false };
}

async function previewWorkItemSynchronization(input, context, dependencies = {}) {
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  const incident = await requireIncident(sp, input.incidentId);
  const requestedRoles = Array.isArray(input.roles)
    ? new Set(input.roles.map(role => String(role || '').trim().toUpperCase()).filter(role => role === 'PRIMARY' || role === 'RELATED'))
    : null;
  const items = [];
  for (const stored of (incident.workItems || []).filter(item => !requestedRoles || requestedRoles.has(String(item.role || '').toUpperCase()))) {
    const response = await ado.getWorkItem(stored.workItemId, { accessToken: context.accessToken });
    if (!response.ok || !response.body) {
      items.push({ workItemId: stored.workItemId, role: stored.role, ok: false, status: response.status });
      continue;
    }
    const current = normalizeAdoWorkItem(response.body);
    const comparison = {
      state: { stored: stored.state || '', ado: current.state || '' },
      assignedTo: { stored: stored.assignedTo || '', ado: current.assignedTo || '' },
      closedAt: { stored: stored.closedAt || null, ado: current.closedAt || null }
    };
    const matches = String(comparison.state.stored || '') === String(comparison.state.ado || '')
      && String(comparison.assignedTo.stored || '') === String(comparison.assignedTo.ado || '')
      && timestampsEquivalent(comparison.closedAt.stored, comparison.closedAt.ado);
    items.push({
      workItemId: stored.workItemId,
      role: stored.role,
      supportTeam: stored.supportTeam,
      ok: true,
      matches,
      comparison
    });
  }
  return { incidentId: incident.incidentId, readOnly: true, items };
}

function timestampsEquivalent(left, right) {
  if (!left && !right) return true;
  if (!left || !right) return false;
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  if (!Number.isFinite(leftTime) || !Number.isFinite(rightTime)) return String(left) === String(right);
  // SharePoint may truncate sub-second precision while Azure DevOps retains it.
  return Math.abs(leftTime - rightTime) < 1000;
}

async function synchronizeWorkItems(input, context, dependencies = {}) {
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  const incident = await requireIncident(sp, input.incidentId);
  const requestedRoles = Array.isArray(input.roles)
    ? new Set(input.roles.map(role => String(role || '').trim().toUpperCase()).filter(role => role === 'PRIMARY' || role === 'RELATED'))
    : null;
  const workItemsToSynchronize = (incident.workItems || [])
    .filter(item => !requestedRoles || requestedRoles.has(String(item.role || '').toUpperCase()));
  const results = [];
  for (const item of workItemsToSynchronize) {
    const response = await ado.getWorkItem(item.workItemId, { accessToken: context.accessToken });
    if (!response.ok || !response.body) {
      results.push({ workItemId: item.workItemId, ok: false, status: response.status });
      continue;
    }
    const current = normalizeAdoWorkItem(response.body);
    const now = new Date().toISOString();
    if (item.role === 'PRIMARY') {
      await sp.updateIncidentRecord(incident.sharePointId, {
        AdoState: current.state,
        AssignedTo: current.assignedTo,
        AdoClosedAt: current.closedAt || null,
        LastSyncedAt: now
      });
    } else if (item.sharePointId) {
      await sp.updateWorkItemRecord(item.sharePointId, {
        State: current.state,
        AssignedTo: current.assignedTo,
        ClosedAt: current.closedAt || null,
        LastSyncedAt: now
      });
    }
    results.push({ ...current, ok: true, role: item.role, supportTeam: item.supportTeam });
  }
  await audit(sp, context, { incidentId: incident.incidentId, action: 'SYNCHRONIZE_WORK_ITEMS', result: results.every(item => item.ok) ? 'SUCCEEDED' : 'PARTIAL', detail: `${results.filter(item => item.ok).length}/${results.length} synchronized` });
  return { incidentId: incident.incidentId, items: results };
}

async function reconcileMissingApprovalAssignees(options = {}, context, dependencies = {}) {
  const sp = dependencies.sharePoint || defaultSharePoint;
  const ado = dependencies.ado || defaultAdo;
  const maximum = Math.max(1, Math.min(Number(options.maxItems) || 100, 250));
  const dryRun = options.dryRun === true;
  const incidents = (await sp.listIncidents(1000))
    .filter(item => !options.incidentId || item.incidentId === options.incidentId || item.displayId === options.incidentId)
    .filter(item => item.workItemId && item.approvalBy && /approve/i.test(String(item.approvalOutcome || '')) && !item.assignedTo)
    .sort(reconciliationOrder)
    .slice(0, maximum);
  const results = [];
  for (const incident of incidents) {
    try {
      const currentResponse = await ado.getWorkItem(incident.workItemId, { accessToken: context && context.accessToken });
      if (!currentResponse.ok || !currentResponse.body) {
        results.push({ incidentId: incident.incidentId, workItemId: incident.workItemId, ok: false, reason: 'ADO_READ_FAILED', status: currentResponse.status });
        continue;
      }
      const current = normalizeAdoWorkItem(currentResponse.body);
      if (current.assignedTo) {
        if (!dryRun) await sp.updateIncidentRecord(incident.sharePointId, { AssignedTo: current.assignedTo, LastSyncedAt: new Date().toISOString() });
        results.push({ incidentId: incident.incidentId, workItemId: incident.workItemId, ok: true, action: 'PERSISTED_EXISTING_ASSIGNEE', assignedTo: current.assignedTo });
        continue;
      }
      const candidate = String(incident.approvalBy).trim();
      if (dryRun) {
        results.push({ incidentId: incident.incidentId, workItemId: incident.workItemId, ok: true, action: 'WOULD_ASSIGN', assignedTo: candidate });
        continue;
      }
      const updateResponse = await ado.updateWorkItem(incident.workItemId, [
        { op: 'test', path: '/rev', value: Number(currentResponse.body.rev) },
        { op: 'add', path: '/fields/System.AssignedTo', value: candidate },
        { op: 'add', path: '/fields/System.History', value: `<p><b>Operations Hub reconciliation: restored assignee</b></p><p>Approval responder: ${candidate}</p>` }
      ], { accessToken: context && context.accessToken });
      if (!updateResponse.ok) {
        results.push({ incidentId: incident.incidentId, workItemId: incident.workItemId, ok: false, reason: 'ADO_WRITE_FAILED', status: updateResponse.status });
        continue;
      }
      const verifiedResponse = await ado.getWorkItem(incident.workItemId, { accessToken: context && context.accessToken });
      const verified = verifiedResponse.ok && verifiedResponse.body ? normalizeAdoWorkItem(verifiedResponse.body) : null;
      if (!verified || !verified.assignedTo) throw new Error('Assignee verification failed after PATCH');
      await sp.updateIncidentRecord(incident.sharePointId, { AssignedTo: verified.assignedTo, LastSyncedAt: new Date().toISOString(), ErrorDetail: '' });
      await audit(sp, context, { incidentId: incident.incidentId, workItemId: incident.workItemId, action: 'RECONCILE_MISSING_APPROVAL_ASSIGNEE', result: 'SUCCEEDED', detail: `${candidate} -> ${verified.assignedTo}` });
      results.push({ incidentId: incident.incidentId, workItemId: incident.workItemId, ok: true, action: 'ASSIGNED_AND_VERIFIED', assignedTo: verified.assignedTo });
    } catch (error) {
      results.push({ incidentId: incident.incidentId, workItemId: incident.workItemId, ok: false, reason: error.code || error.message });
    }
  }
  return { scanned: incidents.length, fixed: results.filter(item => item.action === 'ASSIGNED_AND_VERIFIED').length, results };
}

function reconciliationOrder(left, right) {
  return String(left.lastSyncedAt || '').localeCompare(String(right.lastSyncedAt || ''));
}

async function closeIncident(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_CLOSE_ENABLED');
  const sp = dependencies.sharePoint || defaultSharePoint;
  const synchronization = await synchronizeWorkItems({ ...input, roles: undefined }, context, dependencies);
  const failedItems = synchronization.items.filter(item => !item.ok);
  if (failedItems.length > 0) {
    const detail = `Could not verify the latest state of Work Items: ${failedItems.map(item => `#${item.workItemId}`).join(', ')}`;
    await audit(sp, context, { incidentId: input.incidentId, action: 'INCIDENT_CLOSE_BLOCKED', result: 'BLOCKED', detail });
    throw operationalError(502, 'WORK_ITEM_SYNC_FAILED', detail);
  }
  const incident = await requireIncident(sp, input.incidentId);
  if (String(incident.operationsStatus || '').toUpperCase() === 'CLOSED') {
    return {
      incidentId: incident.incidentId,
      closed: true,
      duplicate: true,
      closedAt: incident.operationsClosedAt || null
    };
  }
  const eligibility = closeEligibility(incident);
  const latestOpenItems = synchronization.items.filter(item => !defaultWorkItems.isClosedState(item.state));
  const invalidBulkTimeline = hasInvalidResolutionTimeline(incident);
  if (input.batchClose === true && (eligibility.readinessStatus !== 'READY_TO_CLOSE' || incident.hasLifecycleConflict || latestOpenItems.length > 0 || invalidBulkTimeline)) {
    const detail = 'Bulk closure requires a recovered alert, closed Work Items and no lifecycle conflict';
    await audit(sp, context, { incidentId: incident.incidentId, action: 'INCIDENT_CLOSE_BLOCKED', result: 'BLOCKED', detail });
    throw operationalError(409, 'BULK_CLOSE_NOT_READY', detail);
  }
  if (!eligibility.allowed) {
    await audit(sp, context, { incidentId: incident.incidentId, action: 'INCIDENT_CLOSE_BLOCKED', result: 'BLOCKED', detail: eligibility.reasons.join('; ') });
    const error = operationalError(409, 'INCIDENT_CLOSE_BLOCKED', 'Incident closure requirements are not complete');
    error.data = eligibility;
    throw error;
  }
  const now = new Date().toISOString();
  await sp.updateIncidentRecord(incident.sharePointId, {
    OperationsStatus: 'CLOSED',
    OperationsClosedAt: now,
    OperationsClosedBy: context?.user?.displayName || context?.user?.email || context?.actor || 'Operations Hub',
    LastSyncedAt: now
  });
  await audit(sp, context, {
    incidentId: incident.incidentId,
    action: 'INCIDENT_CLOSED',
    result: 'SUCCEEDED',
    detail: `Closed at ${now}; monitoring status: ${incident.status || 'UNKNOWN'}${eligibility.warnings?.length ? '; manual monitoring override applied' : ''}${input.batchClose === true ? `; batch: ${String(input.batchId || '').slice(0, 100)}; note: ${String(input.note || '').slice(0, 1000)}` : ''}`
  });
  return { incidentId: incident.incidentId, closed: true, closedAt: now };
}

async function manualCloseIncident(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_MANUAL_CLOSE_ENABLED');
  const sp = dependencies.sharePoint || defaultSharePoint;
  // Bulk legacy closure only needs the primary incident row. The full detail
  // path loads all supporting Work Items and is too expensive per item.
  const incident = typeof sp.getIncident === 'function'
    ? await sp.getIncident(input.incidentId, { enrich: false })
    : await requireIncident(sp, input.incidentId);
  const reason = String(input.reason || '').trim();
  if (reason.length < 10) throw operationalError(422, 'MANUAL_CLOSE_REASON_REQUIRED', 'A manual closure reason of at least 10 characters is required');
  if (String(incident.operationsStatus || '').toUpperCase() === 'CLOSED') return { incidentId: incident.incidentId, closed: true, duplicate: true, closedAt: incident.operationsClosedAt || null };
  const workItems = incident.workItems && incident.workItems.length
    ? incident.workItems
    : incident.workItemId
      ? [{ workItemId: incident.workItemId, state: incident.adoState, role: 'PRIMARY' }]
      : [];
  if (String(incident.status || '').toUpperCase() !== 'RESOLVED') {
    throw operationalError(409, 'LEGACY_CLOSE_ALERT_NOT_RECOVERED', 'Legacy closure requires a recovered alert');
  }
  if (!workItems.length || workItems.some(item => !defaultWorkItems.isClosedState(item.state))) {
    throw operationalError(409, 'LEGACY_CLOSE_WORK_ITEMS_OPEN', 'Legacy closure requires all VSTS Work Items to be closed');
  }
  const now = new Date().toISOString();
  const resolvedAt = incident.resolvedAt || input.resolvedAt || now;
  if (String(incident.status || '').toUpperCase() !== 'RESOLVED' || !incident.resolvedAt) await sp.updateIncidentRecord(incident.sharePointId, { AlertStatus: 'RESOLVED', ResolvedAt: resolvedAt, LastSyncedAt: now });
  await sp.updateIncidentRecord(incident.sharePointId, {
    OperationsStatus: 'CLOSED',
    OperationsClosedAt: now,
    OperationsClosedBy: context?.user?.displayName || context?.user?.email || context?.actor || 'Operations Hub',
    LastSyncedAt: now
  });
  // Use the canonical closure event so list/detail reconciliation marks the
  // incident CLOSED. Audit is best-effort here: waiting for a throttled
  // SharePoint Audit list would hold the browser request open and make a
  // multi-close batch fail after the primary incident write already succeeded.
  void audit(sp, context, { incidentId: incident.incidentId, action: 'INCIDENT_CLOSED', result: 'SUCCEEDED', detail: `Legacy timeline override closed at ${now}; reason: ${reason}; all VSTS Work Items verified closed` })
    .catch(error => console.warn('Manual closure audit write deferred:', error.message));
  return { incidentId: incident.incidentId, closed: true, manualOverride: true, closedAt: now, resolvedAt };
}

async function manualAlertStatus(input, context, dependencies = {}) {
  requireFeature('OPERATIONS_MANUAL_ALERT_STATUS_ENABLED');
  const sp = dependencies.sharePoint || defaultSharePoint;
  // This override only changes the primary incident row. Do not load the
  // complete Work Item list before making the status write.
  const incident = await (typeof sp.getIncident === 'function'
    ? sp.getIncident(input.incidentId, { enrich: false })
    : requireIncident(sp, input.incidentId));
  if (!incident) throw operationalError(404, 'INCIDENT_NOT_FOUND', 'Incident not found');
  const status = String(input.status || '').trim().toUpperCase();
  if (!['FIRING', 'RESOLVED'].includes(status)) throw operationalError(422, 'INVALID_ALERT_STATUS', 'Alert status must be Active or Recovered');
  const reason = String(input.reason || '').trim();
  if (reason.length < 10) throw operationalError(422, 'ALERT_STATUS_REASON_REQUIRED', 'A reason of at least 10 characters is required');
  const previous = String(incident.status || '').toUpperCase();
  if (previous === status) return { incidentId: incident.incidentId, status, duplicate: true };
  const now = new Date().toISOString();
  const fields = { AlertStatus: status === 'RESOLVED' ? 'RESOLVED' : 'FIRING', LastSyncedAt: now, LastSourceMessageId: `manual-alert-status:${incident.incidentId}:${now}` };
  if (status === 'RESOLVED') fields.ResolvedAt = input.resolvedAt || now;
  else fields.ResolvedAt = null;
  await sp.updateIncidentRecord(incident.sharePointId, fields);
  // Audit must not make the user-facing status override fail when the Audit
  // list is throttled. The incident row is the authoritative write.
  void audit(sp, context, { incidentId: incident.incidentId, action: 'ALERT_STATUS_MANUAL_OVERRIDE', result: 'SUCCEEDED', detail: `Alert status changed from ${previous || 'UNKNOWN'} to ${status}; reason: ${reason}` })
    .catch(error => console.warn('Manual alert-status audit write deferred:', error.message));
  return { incidentId: incident.incidentId, status, previousStatus: previous, overriddenAt: now };
}

function hasInvalidResolutionTimeline(incident) {
  // Preserve legacy records without timestamps, but never act on a recovery
  // known to predate this episode or received before this incident was created.
  const firstSeen = Date.parse(incident?.firstSeen || '');
  const resolved = Date.parse(incident?.resolvedAt || '');
  const received = Date.parse(incident?.receivedAt || '');
  const lastAlert = Date.parse(incident?.lastAlertAt || '');
  return (Number.isFinite(firstSeen) && Number.isFinite(resolved) && resolved <= firstSeen)
    || (Number.isFinite(received) && Number.isFinite(lastAlert) && lastAlert < received);
}

function closeEligibility(incident) {
  const items = incident && incident.workItems || [];
  const reasons = [];
  const warnings = [];
  if (String(incident?.status || '').toUpperCase() === 'RESOLVED' && hasInvalidResolutionTimeline(incident)) reasons.push('Resolved event predates this incident episode; verify First Seen and recovery correlation');
  const primary = items.find(item => item.role === 'PRIMARY');
  if (!primary) reasons.push('Primary work item is missing');
  const blockingItems = items.filter(item => !defaultWorkItems.isClosedState(item.state));
  const blockingWorkItems = blockingItems.map(item => item.workItemId);
  for (const item of blockingItems) reasons.push(`${item.supportTeam || item.role || 'Work item'} #${item.workItemId} is ${item.state || 'not closed'}`);
  if (String(incident?.status || '').toUpperCase() !== 'RESOLVED') warnings.push('Monitoring alert is not RESOLVED; manual closure will be recorded in the audit trail');
  return {
    allowed: reasons.length === 0,
    readinessStatus: reasons.length === 0
      ? warnings.length > 0 ? 'READY_TO_CLOSE_WITH_WARNING' : 'READY_TO_CLOSE'
      : readinessStatus(items),
    blockingWorkItems,
    reasons,
    warnings
  };
}

function readinessStatus(items) {
  const openTeams = (items || []).filter(item => !defaultWorkItems.isClosedState(item.state)).map(item => normalizeReadinessTeam(item.supportTeam || item.role));
  if (openTeams.includes('APP_SUPPORT')) return 'WAITING_FOR_APP_SUPPORT';
  if (openTeams.includes('TIER2')) return 'WAITING_FOR_TIER2';
  if (openTeams.includes('TIER1') || openTeams.includes('PRIMARY')) return 'TIER1_INVESTIGATING';
  return 'WAITING_FOR_ALERT_RESOLUTION';
}

function normalizeReadinessTeam(value) {
  return String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
}

async function requireIncident(sp, incidentId) {
  const incident = await sp.getIncident(String(incidentId || ''));
  if (!incident) throw operationalError(404, 'INCIDENT_NOT_FOUND', 'Incident not found');
  return incident;
}

async function audit(sp, context, event) {
  const now = new Date().toISOString();
  const operations = context.operationsIdentity || {};
  const ado = context.adoIdentity || {};
  return sp.appendAudit({
    Title: event.action,
    EventId: crypto.randomUUID(),
    EventKey: event.eventKey || `${event.action}:${event.incidentId}:${event.workItemId || ''}:${now}`,
    CorrelationId: context.correlationId || '',
    IncidentId: event.incidentId,
    WorkItemId: event.workItemId || null,
    Action: event.action,
    Result: event.result,
    OperationsUserId: operations.id || '',
    OperationsUserName: operations.name || '',
    OperationsUserEmail: operations.email || '',
    AdoIdentityId: ado.id || '',
    AdoIdentityName: ado.displayName || '',
    AdoIdentityEmail: ado.email || '',
    Detail: String(event.detail || '').slice(0, 4000),
    OccurredAt: now
  });
}

function normalizeAdoWorkItem(item) {
  const fields = item && item.fields || {};
  const assigned = fields['System.AssignedTo'];
  return {
    workItemId: Number(item.id),
    title: String(fields['System.Title'] || ''),
    state: String(fields['System.State'] || ''),
    assignedTo: typeof assigned === 'object' ? String(assigned.displayName || assigned.uniqueName || '') : String(assigned || ''),
    url: item._links && item._links.html && item._links.html.href || '',
    createdAt: String(fields['System.CreatedDate'] || ''),
    closedAt: String(fields['Microsoft.VSTS.Common.ClosedDate'] || fields['System.ClosedDate'] || '')
  };
}

function buildWorkItemUrl(organization, project, workItemId) {
  if (!organization || !project || !Number.isSafeInteger(Number(workItemId))) return '';
  return `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_workitems/edit/${Number(workItemId)}`;
}

function makeIdempotencyKey(incidentId, supportTeam, requestKey) {
  if (!requestKey) throw operationalError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'idempotencyKey is required');
  return crypto.createHash('sha256').update([incidentId, normalizeTeam(supportTeam), requestKey].join('|')).digest('hex');
}

function normalizeTeam(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!['APP_SUPPORT', 'TIER2'].includes(normalized)) throw operationalError(400, 'INVALID_SUPPORT_TEAM', 'supportTeam must be APP_SUPPORT or TIER2');
  return normalized;
}

function normalizeOptionalTeam(value) {
  const team = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return team === 'APP_SUPPORT' || team === 'TIER2' ? team : '';
}

function positiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw operationalError(400, 'INVALID_INPUT', `${name} must be a positive integer`);
  return parsed;
}

function patch(path, value) { return { op: 'add', path, value }; }
function normalize(value) { return String(value || '').trim().toLowerCase(); }
function escapeHtml(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]); }
function htmlToPlainText(value) {
  return String(value || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p\s*>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/\n{3,}/g, '\n\n').trim();
}
function formatBangkokTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute} น.`;
}
function operationalError(status, code, message) { const error = new Error(message); error.status = status; error.code = code; return error; }

module.exports = {
  audit,
  buildCreatePatches,
  closeEligibility,
  hasInvalidResolutionTimeline,
  closeIncident,
  manualCloseIncident,
  manualAlertStatus,
  restartAppService,
  createRelated,
  createRelatedBatch,
  featureEnabled,
  linkExisting,
  makeIdempotencyKey,
  normalizeAdoWorkItem,
  previewRelatedBatch,
  resolveMapping,
  synchronize,
  closeResolvedPrimaryIfReady,
  previewWorkItemSynchronization,
  synchronizeWorkItems,
  reconcileMissingApprovalAssignees
};
