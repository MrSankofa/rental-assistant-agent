import {
  ContactIdentity,
  ContactIdentityInspection
} from './contact-identity-policy';

export type CorrectionAction =
  'correct' |
  'delete-incorrect';

export type SuspensionAction =
  'suspend' |
  'restore';

export type AdministrativeIdentityAction =
  CorrectionAction |
  SuspensionAction;

export interface CorrectionControls {
  inspectionEnabled: boolean;
  isolatedExecutionEnabled: boolean;
  firestoreExecutionEnabled: boolean;
  suspensionExecutionEnabled?: boolean;
}

export interface CorrectionBlocker {
  code: string;
  message: string;
  resolutionAction: string;
}

export interface CorrectionObservation {
  code: string;
  collection: string | null;
  recordId: string | null;
  resolutionAction: string;
}

export interface IdentityCorrectionInspection {
  contactId: string;
  version: string;
  action: CorrectionAction;

  identity: {
    id: string;
    type: 'email' | 'phone';
    value: string;
    primary: boolean;
    purpose: string;
    retiredAt: string | null;
    suspended: boolean;
  };

  dependencies: {
    coverageComplete: boolean;
    ownershipConflict: boolean;
    activeAuthentication: boolean;
    unresolvedDelivery: boolean;
    activeAppointmentDependency: boolean;
    historicalUsage: boolean;
  };

  blockers: CorrectionBlocker[];
  observations: CorrectionObservation[];

  execution: {
    isolatedTestEnabled: boolean;
    firestoreEnabled: boolean;
    productionEnabled: boolean;
  };
}

export function isCorrectionAction(
  action: string
): action is CorrectionAction {
  return action === 'correct' ||
    action === 'delete-incorrect';
}

export function isSuspensionAction(
  action: string
): action is SuspensionAction {
  return action === 'suspend' ||
    action === 'restore';
}

export function canInspectCorrection(
  inventory: ContactIdentityInspection | null,
  identity: ContactIdentity,
  action: CorrectionAction
): boolean {
  return inventory?.correctionControls
    ?.inspectionEnabled === true &&
    !identity.retiredAt &&
    (
      action === 'correct' ||
      !identity.primary
    );
}

export function persistentIdentityExecutionAvailable(
  inventory: ContactIdentityInspection | null
): boolean {
  return inventory?.correctionControls
    ?.firestoreExecutionEnabled === true;
}

export function correctionInspectionCurrent(
  inventory: ContactIdentityInspection | null,
  inspection: IdentityCorrectionInspection | null,
  selected: ContactIdentity | null,
  action: string
): boolean {
  return !!(
    inventory &&
    inspection &&
    selected &&
    inspection.contactId === inventory.contactId &&
    inspection.version === inventory.version &&
    inspection.identity.id === selected.id &&
    inspection.action === action
  );
}

export function canExecuteCorrection(
  inventory: ContactIdentityInspection | null,
  inspection: IdentityCorrectionInspection | null,
  selected: ContactIdentity | null,
  action: string,
  workspace: string
): boolean {
  return (
    persistentIdentityExecutionAvailable(inventory) &&
    correctionInspectionCurrent(
      inventory, inspection, selected, action
    ) &&
    inspection?.execution.firestoreEnabled === true &&
    (
      workspace === 'staging' ||
      (
        workspace === 'live' &&
        inspection.execution.productionEnabled === true
      )
    ) &&
    inspection.dependencies.coverageComplete === true &&
    Array.isArray(inspection.blockers) &&
    inspection.blockers.length === 0 &&
    selected?.retiredAt == null &&
    (
      action !== 'delete-incorrect' ||
      selected?.primary === false
    )
  );
}

export function persistentSuspensionExecutionAvailable(
  inventory: ContactIdentityInspection | null
): boolean {
  return inventory?.correctionControls
    ?.suspensionExecutionEnabled === true;
}

export function canExecuteSuspension(
  inventory: ContactIdentityInspection | null,
  selected: ContactIdentity | null,
  action: string
): boolean {
  return (
    persistentSuspensionExecutionAvailable(inventory) &&
    (
      (
        selected?.type === 'email' &&
        /@example\.test$/i.test(selected.value)
      ) ||
      (
        selected?.type === 'phone' &&
        /^\+120255501[0-9]{2}$/.test(selected.value)
      )
    ) &&
    selected?.primary === true &&
    !selected.retiredAt &&
    (
      action === 'suspend'
        ? selected.suspended === false
        : action === 'restore' &&
          selected.suspended === true
    )
  );
}

export function correctionResolutionLabel(
  action: string
): string {
  return ({
    'refresh-identity-records':
      'Refresh identity records',

    'refresh-dependency-review':
      'Refresh dependency inspection',

    'correct-primary':
      'Review primary replacement',

    'review-identity-ownership':
      'Review identity ownership',

    'review-authentication':
      'Review authentication and suspension',

    'review-delivery':
      'Review protected message delivery',

    'review-appointment':
      'Open appointment controls',

    'review-identity-history':
      'Review existing identity history',

    'verify-coordinated-correction':
      'Database execution verification required'
  } as Record<string, string>)[action] ||
    'Review protected dependency';
}
