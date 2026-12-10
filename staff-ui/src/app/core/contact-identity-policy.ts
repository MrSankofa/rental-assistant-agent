export type IdentityType = 'email' | 'phone';

export type IdentityPurpose =
  'personal' |
  'listing-relay' |
  'historical' |
  'alternate';

export type IdentityAction =
  'add' |
  'make-primary' |
  'retire' |
  'correct' |
  'delete-incorrect' |
  'suspend' |
  'restore';

export interface ContactIdentity {
  id: string;
  type: IdentityType;
  value: string;
  purpose: IdentityPurpose;
  primary: boolean;
  suspended?: boolean;
  retiredAt: string | null;
  permissions: {
    matching: boolean;
    authentication: boolean;
    communication: boolean;
  };
}

export interface ContactIdentityInspection {
  contactId: string;
  version: string;
  identities: ContactIdentity[];
  correctionControls?: {
    inspectionEnabled: boolean;
    isolatedExecutionEnabled: boolean;
    firestoreExecutionEnabled: boolean;
    suspensionExecutionEnabled?: boolean;
  };
}

export function canMakePrimary(
  identity: ContactIdentity,
  workspace: string
): boolean {
  return !identity.primary &&
    !identity.retiredAt &&
    ['personal', 'alternate'].includes(identity.purpose) &&
    (
      workspace === 'live' ||
      (
        workspace === 'staging' &&
        identity.type === 'email' &&
        /@example\.test$/i.test(identity.value)
      )
    );
}

export function canRetireIdentity(
  identity: ContactIdentity
): boolean {
  return !identity.primary && !identity.retiredAt;
}

export function identityPurposeLabel(
  purpose: IdentityPurpose
): string {
  return ({
    personal: 'Personal contact',
    'listing-relay': 'Listing-platform relay',
    historical: 'Historical contact',
    alternate: 'Alternate contact'
  })[purpose] || 'Contact identity';
}

export function normalizeIdentityDraft(
  type: IdentityType,
  value: string,
  workspace: string
): string {
  let normalized = value.trim();

  if (type === 'email') {
    normalized = normalized.toLowerCase();

    if (normalized.length > 254 ||
        !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
          .test(normalized)) {
      throw Error('Enter a valid email address.');
    }

    if (workspace === 'staging' &&
        !/@example\.test$/i.test(normalized)) {
      throw Error('Use a fictional example.test email.');
    }

    return normalized;
  }

  if (workspace !== 'live') {
    throw Error('Phone additions are restricted in staging.');
  }

  normalized = normalized.replace(/[\s().-]/g, '');

  if (/^[0-9]{10}$/.test(normalized)) {
    normalized = '+1' + normalized;
  } else if (/^1[0-9]{10}$/.test(normalized)) {
    normalized = '+' + normalized;
  }

  if (!/^\+[1-9][0-9]{9,14}$/.test(normalized)) {
    throw Error(
      'Enter a US phone number or explicit country code.'
    );
  }

  return normalized;
}

export function identityStatus(
  identity: ContactIdentity
): string {
  if (identity.retiredAt) return 'Retired';
  if (identity.primary && identity.suspended) {
    return 'Primary - suspended';
  }

  if (identity.primary) return 'Primary';
  return 'Matching only';
}
