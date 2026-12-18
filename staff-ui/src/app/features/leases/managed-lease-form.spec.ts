import {
  describe,
  expect,
  it
} from 'vitest';

import {
  leaseFieldsForMode,
  leaseRequestFields
} from './managed-lease-form';

describe('Managed Dearborn lease form policy', () => {

  it('removes manually entered financial totals', () => {

    const keys = leaseFieldsForMode(
      'ziegler', true
    ).map(([key]) => key);

    for (const field of [
      'rentAmount',
      'depositAmount',
      'totalAmount',
      'endDate'
    ]) {
      expect(keys).not.toContain(field);
    }

  });

  it('requires signing date and explicit pet count', () => {

    const keys = leaseFieldsForMode(
      'ziegler', true
    ).map(([key]) => key);

    expect(keys).toContain('startDate');
    expect(keys).toContain('signingDate');
    expect(keys).toContain('approvedPetCount');

  });

  it('excludes stale hidden financial values', () => {

    const fields = leaseRequestFields(
      'ziegler', true, {
        rentAmount: '1',
        depositAmount: '1',
        totalAmount: '2',
        startDate: '2026-12-26',
        signingDate: '2026-12-23',
        approvedPetCount: '2'
      }
    );

    expect(fields).not.toHaveProperty('rentAmount');
    expect(fields).not.toHaveProperty('depositAmount');
    expect(fields).not.toHaveProperty('totalAmount');

    expect(fields['managedFinancials']).toBe(true);
    expect(fields['approvedPetCount']).toBe('2');

  });

  it('preserves the legacy Dearborn lease form', () => {

    const keys = leaseFieldsForMode(
      'ziegler', false
    ).map(([key]) => key);

    expect(keys).toContain('rentAmount');
    expect(keys).toContain('depositAmount');
    expect(keys).toContain('totalAmount');
    expect(keys).toContain('endDate');

    expect(keys).not.toContain('approvedPetCount');

  });

  it('preserves Detroit lease fields', () => {

    const keys = leaseFieldsForMode(
      'virginia', true
    ).map(([key]) => key);

    expect(keys).toContain('roomNumber');
    expect(keys).toContain('guarantorName');
    expect(keys).toContain('rentAmount');
    expect(keys).not.toContain('approvedPetCount');

  });

  it('never sends managed Dearborn mode for Detroit', () => {

    expect(
      leaseRequestFields(
        'virginia', true, {}
      )
    ).not.toHaveProperty('managedFinancials');

  });

});
