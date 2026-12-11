import { describe, expect, it } from 'vitest';

import {
  ContactIdentity,
  ContactIdentityInspection
} from './contact-identity-policy';

import {
  IdentityCorrectionInspection,
  canInspectCorrection,
  canExecuteCorrection,
  canExecuteSuspension,
  correctionInspectionCurrent,
  correctionResolutionLabel,
  persistentIdentityExecutionAvailable
} from './identity-correction-policy';

const identity: ContactIdentity = {
  id: 'ci_' + 'a'.repeat(40),
  type: 'email',
  value: 'fictional@example.test',
  purpose: 'personal',
  primary: true,
  suspended: false,
  retiredAt: null,
  permissions: {
    matching: true,
    authentication: false,
    communication: false
  }
};

const inventory: ContactIdentityInspection = {
  contactId: 'c_' + 'b'.repeat(40),
  version: 'version-1',
  identities: [identity],
  correctionControls: {
    inspectionEnabled: true,
    isolatedExecutionEnabled: false,
    firestoreExecutionEnabled: false
  }
};

const released: ContactIdentityInspection = {
  ...inventory,
  correctionControls: {
    inspectionEnabled: true,
    isolatedExecutionEnabled: false,
    firestoreExecutionEnabled: true
  }
};

const inspection: IdentityCorrectionInspection = {
  contactId: inventory.contactId,
  version: inventory.version,
  action: 'correct',
  identity: {
    ...identity,
    suspended: false
  },
  dependencies: {
    coverageComplete: true,
    ownershipConflict: false,
    activeAuthentication: false,
    unresolvedDelivery: false,
    activeAppointmentDependency: false,
    historicalUsage: false
  },
  blockers: [],
  observations: [],
  execution: {
    isolatedTestEnabled: false,
    firestoreEnabled: true,
    productionEnabled: false
  }
};

describe('identity correction policy', () => {
  it('allows inspection independently of execution', () => {
    expect(canInspectCorrection(
      inventory, identity, 'correct'
    )).toBe(true);

    expect(persistentIdentityExecutionAvailable(
      inventory
    )).toBe(false);
  });

  it('requires explicit inspection capability', () => {
    expect(canInspectCorrection({
      ...inventory,
      correctionControls: undefined
    }, identity, 'correct')).toBe(false);
  });

  it('never offers primary identity deletion', () => {
    expect(canInspectCorrection(
      inventory, identity, 'delete-incorrect'
    )).toBe(false);
  });

  it('allows alternate deletion inspection', () => {
    expect(canInspectCorrection(
      inventory,
      {...identity, primary: false},
      'delete-incorrect'
    )).toBe(true);
  });

  it('protects retired identities', () => {
    expect(canInspectCorrection(
      inventory,
      {...identity, retiredAt: '2026-12-10'},
      'correct'
    )).toBe(false);
  });

  it('blocks real database correction by default', () => {
    expect(canExecuteCorrection(
      inventory, inspection, identity,
      'correct', 'staging'
    )).toBe(false);
  });

  it('requires explicit server execution release', () => {
    expect(canExecuteCorrection(
      released,
      {
        ...inspection,
        execution: {
          ...inspection.execution,
          firestoreEnabled: false
        }
      },
      identity, 'correct', 'staging'
    )).toBe(false);
  });

  it('requires complete dependency coverage', () => {
    expect(canExecuteCorrection(
      released,
      {
        ...inspection,
        dependencies: {
          ...inspection.dependencies,
          coverageComplete: false
        }
      },
      identity, 'correct', 'staging'
    )).toBe(false);
  });

  it('blocks unresolved dependencies', () => {
    expect(canExecuteCorrection(
      released,
      {
        ...inspection,
        blockers: [{
          code: 'APPOINTMENT_DEPENDENCY',
          message: 'Review appointment',
          resolutionAction: 'review-appointment'
        }]
      },
      identity, 'correct', 'staging'
    )).toBe(false);
  });

  it('rejects stale inspection versions', () => {
    expect(correctionInspectionCurrent(
      released,
      {...inspection, version: 'stale'},
      identity, 'correct'
    )).toBe(false);
  });

  it('rejects inspection for a different contact', () => {
    expect(correctionInspectionCurrent(
      released,
      {
        ...inspection,
        contactId: 'c_' + 'f'.repeat(40)
      },
      identity, 'correct'
    )).toBe(false);
  });

  it('rejects inspection for a different operation', () => {
    expect(correctionInspectionCurrent(
      released,
      inspection,
      identity,
      'delete-incorrect'
    )).toBe(false);
  });

  it('rejects inspection for another identity', () => {
    expect(correctionInspectionCurrent(
      released,
      inspection,
      {...identity, id: 'ci_' + 'f'.repeat(40)},
      'correct'
    )).toBe(false);
  });

  it('allows only explicitly released eligible correction', () => {
    expect(canExecuteCorrection(
      released, inspection, identity,
      'correct', 'staging'
    )).toBe(true);
  });

  it('requires separate production execution authorization', () => {
    expect(canExecuteCorrection(
      released, inspection, identity,
      'correct', 'live'
    )).toBe(false);
  });

  it('blocks suspension before persistent release', () => {
    expect(canExecuteSuspension(
      inventory, identity, 'suspend'
    )).toBe(false);
  });

  it('protects alternate identities from primary suspension', () => {
    expect(canExecuteSuspension(
      {
        ...released,
        correctionControls: {
          ...released.correctionControls!,
          suspensionExecutionEnabled: true
        }
      },
      {...identity, primary: false},
      'suspend'
    )).toBe(false);
  });

  it('requires explicit suspended state for restoration', () => {
    expect(canExecuteSuspension(
      released, identity, 'restore'
    )).toBe(false);

    expect(canExecuteSuspension(
      {
        ...released,
        correctionControls: {
          ...released.correctionControls!,
          suspensionExecutionEnabled: true
        }
      },
      {...identity, suspended: true},
      'restore'
    )).toBe(true);
  });

  it('labels protected appointment resolution', () => {
    expect(correctionResolutionLabel(
      'review-appointment'
    )).toBe('Open appointment controls');
  });

  it('does not describe an unknown resolution as available', () => {
    expect(correctionResolutionLabel(
      'force-bypass'
    )).toBe('Review protected dependency');
  });
});

describe('independent persistent suspension capability', () => {

  const suspensionReleased: ContactIdentityInspection = {
    ...inventory,
    correctionControls: {
      inspectionEnabled: true,
      isolatedExecutionEnabled: false,
      firestoreExecutionEnabled: false,
      suspensionExecutionEnabled: true
    }
  };

  it('allows suspension without releasing destructive correction', () => {

    expect(canExecuteSuspension(
      suspensionReleased, identity, 'suspend'
    )).toBe(true);

    expect(canExecuteCorrection(
      suspensionReleased,
      inspection,
      identity,
      'correct',
      'staging'
    )).toBe(false);
  });

  it('allows restoration only for a suspended identity', () => {

    expect(canExecuteSuspension(
      suspensionReleased,
      {...identity, suspended: true},
      'restore'
    )).toBe(true);

    expect(canExecuteSuspension(
      suspensionReleased,
      identity,
      'restore'
    )).toBe(false);
  });

  it('does not infer suspension release from destructive capability', () => {

    expect(canExecuteSuspension(
      released, identity, 'suspend'
    )).toBe(false);
  });

  it('does not enable persistent suspension for a non-fictional staging identity', () => {

    expect(canExecuteSuspension(
      suspensionReleased,
      {...identity, value: 'person@example.com'},
      'suspend'
    )).toBe(false);
  });

  it('does not enable persistent suspension for a staging phone', () => {

    expect(canExecuteSuspension(
      suspensionReleased,
      {
        ...identity,
        type: 'phone',
        value: '+13135550100'
      },
      'suspend'
    )).toBe(false);
  });
});

describe('independent fictional phone suspension', () => {

  const phoneIdentity: ContactIdentity = {
    ...identity,
    type: 'phone',
    value: '+12025550100',
    primary: true,
    suspended: false
  };

  const independent: ContactIdentityInspection = {
    ...inventory,
    identities: [identity, phoneIdentity],
    correctionControls: {
      inspectionEnabled: false,
      isolatedExecutionEnabled: false,
      firestoreExecutionEnabled: false,
      suspensionExecutionEnabled: true
    }
  };

  it('allows email suspension without correction inspection', () => {
    expect(canExecuteSuspension(
      independent, identity, 'suspend'
    )).toBe(true);
  });

  it('allows approved fictional phone suspension', () => {
    expect(canExecuteSuspension(
      independent, phoneIdentity, 'suspend'
    )).toBe(true);
  });

  it('allows approved fictional phone restoration', () => {
    expect(canExecuteSuspension(
      independent,
      {...phoneIdentity, suspended: true},
      'restore'
    )).toBe(true);
  });

  it('rejects phone numbers outside staging test range', () => {
    expect(canExecuteSuspension(
      independent,
      {...phoneIdentity, value: '+13135550100'},
      'suspend'
    )).toBe(false);
  });

  it('cannot suspend a non-primary phone', () => {
    expect(canExecuteSuspension(
      independent,
      {...phoneIdentity, primary: false},
      'suspend'
    )).toBe(false);
  });

  it('cannot suspend an already suspended phone', () => {
    expect(canExecuteSuspension(
      independent,
      {...phoneIdentity, suspended: true},
      'suspend'
    )).toBe(false);
  });

  it('cannot restore an unsuspended phone', () => {
    expect(canExecuteSuspension(
      independent, phoneIdentity, 'restore'
    )).toBe(false);
  });

  it('does not treat suspension as correction authorization', () => {
    expect(canExecuteCorrection(
      independent,
      inspection,
      identity,
      'correct',
      'staging'
    )).toBe(false);
  });

});
