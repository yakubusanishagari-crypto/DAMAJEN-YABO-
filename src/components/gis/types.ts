export type MapIndicatorStatus =
  | 'ACTIVE_AGENT'
  | 'PENDING_AGENT'
  | 'SUBMITTED_REPORT'
  | 'MISSING_AGENT'
  | 'REPORT_PENDING'
  | 'CRITICAL_INCIDENT';

export interface GpsHistoryEntry {
  id: string;
  action: string;
  status: string;
  timestamp: string;
  actorRole: string;
  summary: string;
}

export interface PollingUnitMapItem {
  id: string;
  lgaId: string;
  wardId: string;
  lgaName: string;
  wardName: string;
  name: string;
  code: string;
  registeredVoters: number;
  hasCoordinates: boolean;
  latitude: number | null;
  longitude: number | null;
  coordinateVerified: boolean;
  coordinateVerifiedAt: string | null;
  coordinateSource: string | null;
  coordinateWorkflowStatus?: 'NO_COORDINATES' | 'COORDINATES_SUBMITTED' | 'VERIFIED';
  agentStatus: string | null;
  assignmentStatus: 'ASSIGNED' | 'PENDING_ASSIGNMENT' | 'UNASSIGNED' | 'REASSIGNED' | 'SUSPENDED' | 'REVOKED';
  reportSubmissionStatus: 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'PENDING';
  incidentStatus: 'CRITICAL' | 'OPEN' | 'RESOLVED' | 'NONE';
  incidentCount: number;
  openIncidentCount: number;
  reportsSubmittedCount: number;
  assignedAgent: {
    id: string;
    fullName: string;
    phone: string;
    status: string;
    idVerificationStatus: string;
    cardNumber: string | null;
  } | null;
  latestReport: {
    id: string;
    totalValidVotes: number;
    totalAccreditedVoters: number;
    danmajeVotes: number;
    submittedAt: string;
    verificationStatus: string;
    evidenceVerifiedStatus: string;
  } | null;
  incidents: Array<{
    id: string;
    category: string;
    severity: string;
    status: string;
    description: string;
    submittedAt: string;
  }>;
  gpsHistory?: GpsHistoryEntry[];
  lastActivityTimestamp: string | null;
  indicatorStatus: MapIndicatorStatus;
}

export interface MapStats {
  totalPollingUnits: number;
  assignedPollingUnits: number;
  unassignedPollingUnits: number;
  activeAgentsCount?: number;
  pendingAgentsCount?: number;
  reportsSubmitted: number;
  reportsPending: number;
  pollingUnitsWithIncidents: number;
  criticalIncidentsCount: number;
  unitsWithCoordinates: number;
  unitsWithVerifiedCoordinates: number;
  pendingVerificationCount?: number;
  missingCoordinatesCount: number;
  coordinateCoveragePercent?: number;
  verificationCompletionPercent?: number;
}

export interface MapDataResponse {
  pollingUnits: PollingUnitMapItem[];
  stats: MapStats;
  lgas: Array<{ id: string; name: string; code: string }>;
  wards: Array<{ id: string; lgaId: string; lgaName: string; name: string; code: string }>;
  coordinateSchemaNote?: string;
}

export interface GisOverlayState {
  densityHeatmap: boolean;
  gpsCoverageRings: boolean;
  wardSpatialHulls: boolean;
  lgaSpatialHulls: boolean;
  showCompass: boolean;
}
