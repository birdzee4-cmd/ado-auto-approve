import type { AdoConnectionStatus, AlertEvent, AuditEvent, CurrentUser, DashboardData, Incident, OperationsCapabilities, RelatedTicketPreview, ServiceMapping, SupportTeam } from './types';

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
  detail?: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  // SharePoint-backed closure calls may legitimately wait through a Graph
  // throttling cooldown and retry window. Keep the normal API timeout short,
  // but give close operations enough time to complete without browser abort.
  const isOperationsWrite = init?.method && init.method.toUpperCase() !== 'GET';
  const timeoutMs = isOperationsWrite
    || /\/incidents\/[^/]+\/(?:close|manual-close)$/.test(path)
    || /\/incidents\/[^/]+\/manual-alert-status$/.test(path)
    || /\/settings\/auto-restart$/.test(path)
    || /\/incidents\/[^/]+\/work-items\/related\/(?:preview|batch)$/.test(path)
    ? 120000 : 30000;
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  const response = await fetch(path, {
    ...init,
    signal: init?.signal || controller.signal,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {})
    },
    redirect: 'manual'
  }).finally(() => window.clearTimeout(timeoutId));

  if (response.type === 'opaqueredirect' || response.status === 0 || response.status === 302) {
    window.location.assign('/.auth/login/aad?post_login_redirect_uri=/operations.html');
    throw new Error('Authentication required');
  }

  const body = await response.json().catch(() => null) as ApiEnvelope<T> | null;
  if (!response.ok || !body?.ok) {
    const error = new Error(body?.detail || body?.error || `Request failed (HTTP ${response.status})`) as Error & { status?: number; code?: string; data?: unknown; connectUrl?: string };
    error.status = response.status;
    error.code = body?.error;
    error.data = body?.data;
    error.connectUrl = (body as ApiEnvelope<T> & { connectUrl?: string })?.connectUrl;
    throw error;
  }
  return body.data as T;
}

export async function loadCurrentUser(): Promise<CurrentUser> {
  const response = await fetch('/api/userinfo', { redirect: 'manual' });
  if (!response.ok) throw new Error('Unable to load your user profile');
  const data = await response.json();
  const roles = Array.isArray(data.userRoles) ? data.userRoles : [];
  return {
    name: data.name || data.email || 'Authorized User',
    email: data.email || '',
    userRoles: roles,
    isAdmin: roles.some((role: string) => role.toLowerCase() === 'admin')
  };
}

export async function loadAdoConnection(recover = false): Promise<AdoConnectionStatus> {
  const response = await fetch(`/api/ado-auth-status${recover ? '?recover=1' : ''}`, {
    headers: { Accept: 'application/json' },
    redirect: 'manual'
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    throw new Error(body?.detail || body?.error || 'Unable to check Azure DevOps connection');
  }
  return {
    connected: body.connected === true,
    user: body.user || '',
    reason: body.reason || '',
    connectedAt: body.connectedAt || '',
    expiresAt: body.expiresAt || '',
    adoIdentity: body.adoIdentity,
    operationsIdentity: body.operationsIdentity
  };
}

export async function disconnectAdo(): Promise<void> {
  const response = await fetch('/api/ado-auth-disconnect', {
    method: 'POST',
    headers: { Accept: 'application/json' }
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) throw new Error(body?.error || 'Unable to disconnect Azure DevOps');
}

export const operationsApi = {
  report: (period: string, date: string) => request<import('./types').IncidentReport>(`/api/operations/reports?period=${period}&date=${encodeURIComponent(date)}`),
  workItemDiscussions: (workItemId: number) => request<{ workItemId: number; comments: import('./types').WorkItemDiscussion[] }>(`/api/operations/work-items/${workItemId}/discussions`),
  capabilities: () => request<OperationsCapabilities>('/api/operations/capabilities'),
  setGlobalAutoRestart: (enabled: boolean) => request('/api/operations/settings/auto-restart', { method: 'POST', body: JSON.stringify({ enabled, confirm: true }) }),
  dashboard: (date = '') => request<DashboardData>(`/api/operations/dashboard${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  incidents: (status = '', search = '', options: { limit?: string; from?: string; to?: string; summary?: string } = {}) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (search) query.set('search', search);
    if (options.limit) query.set('limit', options.limit);
    if (options.from) query.set('from', options.from);
    if (options.to) query.set('to', options.to);
    if (options.summary) query.set('summary', options.summary);
    return request<{ items?: Incident[]; count: number }>(`/api/operations/incidents?${query.toString()}`);
  },
  alertEvents: (status = '') => request<{ items: AlertEvent[]; count: number }>(`/api/operations/alert-events${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  processAlertEvent: (eventId: string, dryRun = true) => request<AlertEvent>(`/api/operations/alert-events/${encodeURIComponent(eventId)}/process`, { method: 'POST', body: JSON.stringify({ dryRun }) }),
  confirmAlertEvent: (eventId: string, incidentId: string) => request<AlertEvent>(`/api/operations/alert-events/${encodeURIComponent(eventId)}/confirm`, { method: 'POST', body: JSON.stringify({ incidentId }) }),
  rejectAlertEvent: (eventId: string) => request<AlertEvent>(`/api/operations/alert-events/${encodeURIComponent(eventId)}/reject`, { method: 'POST', body: '{}' }),
  incident: (id: string) => request<{ incident: Incident; timeline: AuditEvent[] }>(`/api/operations/incidents/${encodeURIComponent(id)}`),
  updateIncidentSummary: (id: string, summary: { overall: string; appSupport: string; tier2: string }) => request<{ operationalSummary: Incident['operationalSummary'] }>(`/api/operations/incidents/${encodeURIComponent(id)}/summary`, { method: 'POST', body: JSON.stringify(summary) }),
  mappings: () => request<{ items: ServiceMapping[]; count: number }>('/api/operations/mappings'),
  resolveMapping: (incidentId: string, supportTeam: SupportTeam) => request<{ mapping: ServiceMapping }>(`/api/operations/mappings/resolve?incidentId=${encodeURIComponent(incidentId)}&supportTeam=${encodeURIComponent(supportTeam)}`),
  previewRelatedBatch: (incidentId: string, supportTeams: Array<Exclude<SupportTeam, 'TIER1'>>) => request<{ incidentId: string; results: RelatedTicketPreview[] }>(`/api/operations/incidents/${encodeURIComponent(incidentId)}/work-items/related/preview`, { method: 'POST', body: JSON.stringify({ supportTeams }) }),
  createRelated: (incidentId: string, input: { supportTeam: SupportTeam; title?: string; detail?: string; idempotencyKey: string }) => request(`/api/operations/incidents/${encodeURIComponent(incidentId)}/work-items/related`, { method: 'POST', body: JSON.stringify(input) }),
  createRelatedBatch: (incidentId: string, input: { supportTeams: Array<Exclude<SupportTeam, 'TIER1'>>; idempotencyKey: string }) => request<{ succeeded: number; failed: number; results: Array<{ supportTeam: string; ok: boolean; workItem?: { workItemId: number }; detail?: string }> }>(`/api/operations/incidents/${encodeURIComponent(incidentId)}/work-items/related/batch`, { method: 'POST', body: JSON.stringify(input) }),
  linkExisting: (incidentId: string, input: { supportTeam: SupportTeam; workItemId: number }) => request(`/api/operations/incidents/${encodeURIComponent(incidentId)}/work-items/link`, { method: 'POST', body: JSON.stringify(input) }),
  synchronizeBatch: (incidentIds: string[], includeClosed: boolean) => request<{ results: Array<{ incidentId: string; ok: boolean; skipped?: boolean; detail?: string }> }>('/api/operations/incidents/synchronize', { method: 'POST', body: JSON.stringify({ incidentIds, includeClosed }) }),
  synchronize: (incidentId: string) => request<{ incidentId: string; items: Array<{ workItemId: number; ok: boolean; status?: number }> }>(`/api/operations/incidents/${encodeURIComponent(incidentId)}/synchronize`, { method: 'POST', body: '{}' }),
  close: (incidentId: string) => request(`/api/operations/incidents/${encodeURIComponent(incidentId)}/close`, { method: 'POST', body: '{}' }),
  closeInBatch: (incidentId: string, batchId: string, note: string) => request<{ duplicate?: boolean }>(`/api/operations/incidents/${encodeURIComponent(incidentId)}/close`, { method: 'POST', body: JSON.stringify({ batchClose: true, batchId, note }) }),
  manualClose: async (incidentId: string, reason: string) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await request(`/api/operations/incidents/${encodeURIComponent(incidentId)}/manual-close`, { method: 'POST', body: JSON.stringify({ reason }) });
      } catch (error) {
        const status = Number((error as Error & { status?: number }).status || 0);
        if (attempt === 2 || ![429, 500, 502, 503, 504].includes(status)) throw error;
        await new Promise(resolve => window.setTimeout(resolve, 2000 * (attempt + 1)));
      }
    }
    throw new Error('Manual closure failed');
  },
  manualAlertStatus: async (incidentId: string, status: 'FIRING' | 'RESOLVED', reason: string) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await request(`/api/operations/incidents/${encodeURIComponent(incidentId)}/manual-alert-status`, { method: 'POST', body: JSON.stringify({ status, reason }) });
      } catch (error) {
        const typed = error as Error & { status?: number; name?: string };
        const retryable = [429, 500, 502, 503, 504].includes(Number(typed.status || 0)) || typed.name === 'AbortError';
        if (typed.name === 'AbortError') {
          // The server may have committed the SharePoint write before the
          // browser lost the response. Confirm the desired state before
          // retrying, so the user does not see a false failure.
          await new Promise(resolve => window.setTimeout(resolve, 1500));
          try {
            const current = await request<{ incident: Incident; timeline: AuditEvent[] }>(`/api/operations/incidents/${encodeURIComponent(incidentId)}`);
            if (String(current.incident.status || '').toUpperCase() === status) return { confirmedAfterAbort: true };
          } catch (_) { /* continue with the bounded retry */ }
        }
        if (attempt === 2 || !retryable) throw error;
        await new Promise(resolve => window.setTimeout(resolve, 2000 * (attempt + 1)));
      }
    }
    throw new Error('Alert status update failed');
  }
  ,restartAppService: (incidentId: string, resource: string) => request(`/api/operations/incidents/${encodeURIComponent(incidentId)}/tier1/restart-app-service`, { method: 'POST', body: JSON.stringify({ resource }) })
};
