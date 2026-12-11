export type RouteId = 'reports' | 'dashboard' | 'incidents' | 'alert-events' | 'mappings';

export type IncidentStatus = 'FIRING' | 'RESOLVED';
export type TrackingStatus = 'OPEN' | 'CLOSED' | 'PENDING' | 'FAILED' | 'CANCELLED' | 'NOT_CREATED';

export interface CurrentUser {
  name: string;
  email: string;
  userRoles: string[];
  isAdmin: boolean;
}

export interface VerifiedAdoIdentity {
  id: string;
  descriptor: string;
  displayName: string;
  email: string;
  verified: true;
}

export interface AdoConnectionStatus {
  connected: boolean;
  user?: string;
  reason?: string;
  connectedAt?: string;
  expiresAt?: string;
  adoIdentity?: VerifiedAdoIdentity;
  operationsIdentity?: { id: string; email: string };
}

export interface OperationsCapabilities {
  createRelated: boolean;
  linkExisting: boolean;
  synchronize: boolean;
  closeIncident: boolean;
  manualCloseIncident?: boolean;
  manualAlertStatus?: boolean;
  restartAppService: boolean;
  alertEventWrite?: boolean;
  globalAutoRestart?: boolean;
  globalAutoRestartChangedAt?: string;
  globalAutoRestartChangedBy?: string;
}

export type WorkItemRole = 'PRIMARY' | 'RELATED';
export type SupportTeam = 'TIER1' | 'APP_SUPPORT' | 'TIER2';

export interface IncidentWorkItem {
  sharePointId?: number;
  workItemId: number;
  incidentId: string;
  role: WorkItemRole;
  supportTeam?: SupportTeam;
  state: string;
  assignedTo?: string;
  url?: string;
  createdAt?: string;
  closedAt?: string;
  lastSyncedAt?: string;
  source: 'EXISTING_INCIDENT' | 'OPERATIONS_HUB_WORK_ITEMS';
  discussions?: WorkItemDiscussion[];
  discussionSummary?: DiscussionSummary;
}

export interface DiscussionSummary {
  discussionCount: number;
  hasDiscussion: boolean;
  rootCauseStatus: 'IDENTIFIED' | 'PENDING' | 'UNAVAILABLE';
  resolutionStatus: 'IDENTIFIED' | 'PENDING' | 'UNAVAILABLE';
  rootCause: string;
  resolution: string;
  lastDiscussionAt?: string;
}

export interface WorkItemDiscussion {
  id?: number;
  author: string;
  createdAt: string;
  text: string;
  images?: Array<{ url: string }>;
}

export interface Incident {
  sharePointId?: number;
  displayId: string;
  incidentId: string;
  alertName: string;
  resource: string;
  country?: string;
  countryCode?: string;
  environment?: string;
  metric: string;
  severity: string;
  priority: string;
  status: IncidentStatus;
  workflowStatus: string;
  trackingStatus: TrackingStatus;
  lifecycleIssues?: string[];
  hasLifecycleConflict?: boolean;
  approvalOutcome?: string;
  service?: string;
  firstSeen: string;
  createdAt?: string;
  resolvedAt?: string;
  durationMinutes?: number;
  lastAlertAt?: string;
  lastSeen: string;
  receivedAt?: string;
  lastSyncedAt?: string;
  workItemId?: number;
  workItemUrl?: string;
  adoState?: string;
  assignedTo?: string;
  adoCreatedAt?: string;
  adoClosedAt?: string;
  approvalAttempt?: number;
  approvalId?: string;
  approvalBy?: string;
  approvalComment?: string;
  approvalRequestedAt?: string;
  approvalCompletedAt?: string;
  occurrenceCount?: number;
  lastSourceMessageId?: string;
  flowRunId?: string;
  subscription?: string;
  subscriptionId?: string;
  azureResourceId?: string;
  resourceGroup?: string;
  appServicePlan?: string;
  defaultHost?: string;
  currentValue?: string;
  thresholdDetail?: string;
  alertSummary?: string;
  operationalSummary?: {
    overall: string;
    appSupport: string;
    tier2: string;
  };
  errorDetail?: string;
  source?: string;
  workItems: IncidentWorkItem[];
  workItemSummary: {
    total: number;
    closed: number;
    open: number;
  };
  operationsStatus?: string;
  operationsClosedBy?: string;
  operationsClosedAt?: string;
  closeEligibility?: {
    allowed: boolean;
      readinessStatus?: string;
      blockingWorkItems: number[];
      reasons: string[];
      warnings?: string[];
    };
}

export interface ServiceMapping {
  sharePointId?: number;
  mappingId: string;
  service: string;
  alertNamePattern?: string;
  resourcePattern?: string;
  environment?: string;
  supportTeam: SupportTeam;
  adoProject: string;
  workItemType: string;
  areaPath: string;
  iterationPath?: string;
  assignedTeam: string;
  defaultTags?: string;
  enabled: boolean;
  priority: number;
}

export interface RelatedTicketPreview {
  supportTeam: 'APP_SUPPORT' | 'TIER2';
  mapping: ServiceMapping;
  title: string;
  description: string;
  descriptionText: string;
  tags: string;
  primaryWorkItemId: number;
}

export interface DashboardData {
  totalIncidents: number;
  adoWorkItems: number;
  openWorkItems: number;
  closedWorkItems: number;
  awaitingApproval: number;
  cancelledItems: number;
  failedItems: number;
  lifecycleConflicts?: number;
  recentIncidents: Incident[];
  selectedDate: string;
  daily: {
    newIncidents: number;
    resolvedIncidents: number;
    adoCreated: number;
    failedIncidents: number;
    pendingApproval: number;
    openBacklog: number;
    lifecycleConflicts?: number;
    totalIncidents?: number;
    incidents: Incident[];
  };
  dailySeries: Array<{ date: string; opened: number; resolved: number; failed: number }>;
  needsAttention: Incident[];
  generatedAt?: string;
}

export interface AuditEvent {
  eventId: string;
  timestamp: string;
  eventType: string;
  incidentId?: string;
  result: string;
  detail?: string;
  operationsUserEmail?: string;
  adoIdentityEmail?: string;
}

export type AlertEventStatus = 'RECEIVED' | 'MATCHED' | 'PROCESSED' | 'DUPLICATE' | 'UNMATCHED' | 'AMBIGUOUS' | 'FAILED';

export interface AlertEvent {
  sharePointId?: number;
  eventId: string;
  messageId: string;
  eventType: 'FIRING' | 'RESOLVED';
  incidentId?: string;
  alertName: string;
  resource: string;
  firstSeenAt: string;
  resolvedAt?: string;
  receivedAt: string;
  rawSubject?: string;
  processingStatus: AlertEventStatus;
  matchedIncidentId?: string;
  matchMethod?: string;
  errorCode?: string;
  errorDetail?: string;
  attemptCount: number;
  processedAt?: string;
}

export interface IncidentReport {
  handoffs?: {
    total: number; incidentCount: number; appSupport: number; tier2: number; unknownDates: number;
    tickets: Array<IncidentWorkItem & { displayId: string; resource: string; alertName: string; operationalSummary?: Incident['operationalSummary'] }>;
  };
  period: 'today' | 'week' | 'month'; start: string; end: string; generatedAt: string;
  total: number; recovered: number; active: number; unknownDates: number;
  resources: Array<{ key: string; resource: string; resourceGroup: string; subscription: string; total: number; recovered: number; active: number }>;
  daily: Array<{ date: string; count: number }>;
  incidents: Incident[];
}
