import type { LifecycleResolution } from './lifecycle-resolution-policy';

export interface Contact {
  name: string;
  email?: string;
  phone?: string;
}

export interface Prospect {
  deferredUntil?: string | null;
  nextActionAt?: string | null;
  id: string;
  property: string;
  stage: string;
  interest?: string;
  nextAction?: string;
  source?: string;
  staffNotes?: string;
  parallelMoveIn?: {
    tracks?: Record<string, { status?: string }>;
  };
  possessionReadiness?: {
    eligibleForOwnerReview?: boolean;
    keysReleased?: boolean;
    missing?: string[];
  };
  handoff?: {
    decision?: {
      status?: string;
    };
  };

  requestedOfferingId?: string;
  preferredMoveInDate?: string | null;
  staffMilestoneDueAt?: string | null;

  createdAt?: string;
  updatedAt?: string;
  contact?: Contact;
  application?: {
    status?: string;
    invitedAt?: string;
    receivedAt?: string;
  };
}

export interface CalendlyOperationalItem {
  bookingId: string | null;
  engagementId: string | null;
  propertyId: string | null;
  classification: string;
  action: string;
  label: string;
  startsAt?: string | null;
  endsAt?: string | null;
  lastDetectedAt?: string;
  exceptionId?: string;
  occurrences?: number;
  persistedExceptionCount?: number;
  persistedExceptions?: {
    exceptionId: string;
    classification: string;
    label: string;
    action: string;
    occurrences: number;
    lastDetectedAt: string;
  }[];
  requiresResolutionReview?: boolean;
}

export interface CalendlyReconciliation {
  coverage: 'complete' | 'unavailable';
  assessedAt?: string;
  counts: {
    upcoming: number;
    inProgress: number;
    outcomesRequired: number;
    recoveryCandidates: number;
    staffReviewRequired: number;
    unresolvedHistorical: number;
  } | null;
  attentionEngagementIds: string[];
  appointments: CalendlyOperationalItem[];
  issues: CalendlyOperationalItem[];
  historicalExceptions: CalendlyOperationalItem[];
}

export interface RentalAppointment {
  bookingId: string;
  propertyId: string;
  displayName: string;
  startsAt: string;
  endsAt: string;
  status:
    | 'upcoming'
    | 'in-progress'
    | 'elapsed'
    | 'cancelled'
    | 'confirmation-required';
  purpose:
    | 'property-tour'
    | 'other-appointment'
    | 'confirmation-required';
  purposeSource?:
    | 'landlord-confirmed'
    | 'calendly-provider';
  reviewedAt?: string | null;
  source:
    | 'calendly-provider'
    | 'manual'
    | 'crm-record';
  engagementId: string | null;
  prospectName: string | null;
  association: 'linked' | 'unmatched';
  associationCommandStatus?:
    | 'pending'
    | 'associated'
    | 'requires-review'
    | 'expired'
    | null;
  associationRequestedAt?: string | null;
  reviewReasons: string[];
  providerFresh: boolean | null;
}

export interface AppointmentWorkspace {
  coverage: 'complete' | 'stale' | 'unavailable';
  observedAt: string | null;
  from?: string | null;
  through?: string | null;
  counts: {
    upcoming: number | null;
    inProgress: number | null;
    manualUpcoming: number;
    outcomesRequired: number;
    needsReview: number;
  } | null;
  appointments: RentalAppointment[];
  deliveryEnabled: false;
}

export interface AppointmentReviewInspection {
  bookingId: string;
  propertyId: string;
  displayName: string;
  startsAt: string;
  endsAt: string;
  status: string;
  providerPurpose: string;
  review: {
    purpose: 'property-tour' | 'other-appointment';
    reviewedAt: string;
    source: 'landlord-confirmed';
  } | null;
  expectedVersion: string | null;
  snapshotVersion: string;
  observedAt: string;
}

export interface ExceptionInspection {
  exceptionId: string;
  version: string;
  status: string;
  classification: string;
  propertyId: string | null;
  bookingId: string | null;
  engagementId: string | null;
  firstDetectedAt: string;
  lastDetectedAt: string;
  occurrences: number;
}

export interface AssociationInspection {
  bookingId: string;
  status: 'eligible' | 'pending' | 'associated';
  engagementId: string;
  prospectName?: string;
  propertyId?: string;
  startsAt?: string;
  endsAt?: string;
  candidateVersion?: string;
  reviewVersion?: string;
  commandVersion?: string | null;
  expiresAt?: string;
  requestedAt?: string;
}

export interface OperationalAction {
  id: string;
  kind: string;
  engagementId: string | null;
  propertyId: string | null;
  prospectName: string | null;
  title: string;
  priority: 'overdue' | 'today' | 'normal';
  dueAt: string | null;
  bookingId: string | null;
  source: 'crm-task' | 'crm-stage' | 'appointment-workspace';
}

export interface OperationalProcessing {
  id: string;
  kind: string;
  engagementId: string | null;
  propertyId: string | null;
  prospectName: string | null;
  bookingId: string;
  title: string;
  requestedAt: string | null;
  waitingMinutes: number | null;
}

export interface OperationalAlert {
  id: string;
  severity: 'warning' | 'urgent';
  title: string;
  description: string;
  bookingId: string | null;
  propertyId: string | null;
}

export interface OperationalBriefing {
  asOf: string;
  localDate: string;
  timeZone: string;
  appointmentCoverage: 'complete' | 'stale' | 'unavailable';
  appointmentObservedAt: string | null;
  counts: {
    activeProspects: number;
    appointmentsToday: number | null;
    manualAppointmentsToday: number;
    actionItems: number;
    overdue: number;
    today: number;
    processing: number;
    alerts: number;
  };
  actions: OperationalAction[];
  processing: OperationalProcessing[];
  alerts: OperationalAlert[];
  automatedDelivery: false;
}

export interface Dashboard {
  workspace: string;
  pipeline: Prospect[];
  deferredProspects?: Prospect[];
  workloadActionsEnabled?: boolean;
  contactIdentitiesEnabled?: boolean;
  tasks: StaffTask[];
  restrictionReviewTasks?: StaffTask[];
  reminders: TourReminder[];
  ownerProspectsEnabled?: boolean;
  angularStaffEnabled?: boolean;
  planningEnabled?: boolean;
  flexibleProgressEnabled?: boolean;
  calendlyReconciliation?: CalendlyReconciliation | null;
  appointmentWorkspace?: AppointmentWorkspace | null;
  appointmentActionsEnabled?: boolean;
  associationActionsEnabled?: boolean;
  operationalBriefing?: OperationalBriefing | null;

  fullContactEditEnabled?: boolean;
  manualToursEnabled?: boolean;
  prospectArchiveEnabled?: boolean;
  combinedFGHEnabled?: boolean;
  personalizedLinksEnabled?: boolean;
  rentalInventoryEnabled?: boolean;
  leaseOwnerWorkflowEnabled?: boolean;
  propertyApplicationLinksEnabled?: boolean;
  propertyApplicationLinks?: {
    propertyId: string;
    propertyName: string;
    url: string | null;
    active: boolean;
  }[];
  phase24Enabled?: boolean;
  outcomeActionsEnabled?: boolean;
  outcomeBookings?: {
    id: string;
    engagementId: string;
    startsAt: string;
  }[];


  actionsEnabled?: boolean;
  overview?: {
    total: number;
    scheduled: number;
    needsAttention: number;
    byProperty: Record<string, number>;
  };
}

export interface StaffTask {
  recordedDeliveryStatus?: string | null;
  id: string;
  engagementId?: string;
  summary: string;
  status: string;
  dueAt?: string;
}

export interface TourReminder {
  summary: string;
  startsAt?: string;
  dueAt?: string;
  status: string;
}

export interface EditableContact extends Contact {
  contactId: string;
  version: unknown;
}

export interface EditableInquiry {
  engagementId: string;
  targetId: string;
  interest: string;
  source: string;
  staffNotes: string;
  propertyCorrectionAvailable: boolean;
  version: unknown;
}

export interface RentalFinancialConfiguration {
  schemaVersion: 1;
  depositCents: number;
  monthlyPetRentCents: number;
  applicationFeeCents: number;
  leaseTermMonths: number;
  maximumPets: number;
  maximumPetWeightPounds: number;
  maximumOccupancy: number;
  earliestShowing: string;
}

export interface Offering {
  offeringId: string;
  propertyId?: string;
  label: string;
  rentCents: number | null;
  moveInStatus: string;
  availableFrom?: string;
  acceptingInquiries: boolean;
  acceptingTourRequests: boolean;
  acceptingApplications: boolean;
  listingUrl?: string;
  financialConfiguration?: RentalFinancialConfiguration;
  financialConfigurationPublished?: boolean;
  version: unknown;
}

export interface ArchiveInspection extends LifecycleResolution {
  engagementId: string;
  stage: string;
  canArchive: boolean;
  canArchiveWithResolution?: boolean;
  resolutionBlockers?: string[];
  blockers: string[];
  version: unknown;
}

export interface ArchivedProspect {
  engagementId: string;
  name: string;
  propertyId: string;
  stage: string;
  archiveReason: string;
  archivedAt?: string;
  version: unknown;
  superseded?: boolean;
}

export function propertyLabel(id: string): string {
  return ({
    virginia: 'Detroit',
    ziegler: 'Dearborn Heights'
  } as Record<string, string>)[id] ?? id;
}

export function stageLabel(stage: string): string {
  return stage.replaceAll('_', ' ');
}
