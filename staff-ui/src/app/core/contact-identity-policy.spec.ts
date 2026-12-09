import { describe, expect, it } from 'vitest';

import {
  ContactIdentity,
  canMakePrimary,
  canRetireIdentity,
  normalizeIdentityDraft,
  identityStatus,
  identityPurposeLabel
} from './contact-identity-policy';

const identity: ContactIdentity = {
  id: 'ci_' + 'a'.repeat(40),
  type: 'email',
  value: 'personal@example.test',
  purpose: 'personal',
  primary: false,
  retiredAt: null,
  permissions: {
    matching: true,
    authentication: false,
    communication: false
  }
};

describe('contact identity management policy', () => {
  it('normalizes email addresses', () => {
    expect(normalizeIdentityDraft(
      'email', ' Person@Example.test ', 'live'
    )).toBe('person@example.test');
  });

  it('normalizes US phone numbers', () => {
    expect(normalizeIdentityDraft(
      'phone', '(313) 555-0100', 'live'
    )).toBe('+13135550100');
  });

  it('preserves international phone country codes', () => {
    expect(normalizeIdentityDraft(
      'phone', '+44 20 7123 4567', 'live'
    )).toBe('+442071234567');
  });

  it('rejects invalid email addresses', () => {
    expect(() => normalizeIdentityDraft(
      'email', 'invalid', 'live'
    )).toThrow();
  });

  it('rejects invalid phone numbers', () => {
    expect(() => normalizeIdentityDraft(
      'phone', '123', 'live'
    )).toThrow();
  });

  it('rejects real email addresses in staging', () => {
    expect(() => normalizeIdentityDraft(
      'email', 'person@example.com', 'staging'
    )).toThrow();
  });

  it('rejects phone additions in staging', () => {
    expect(() => normalizeIdentityDraft(
      'phone', '3135550100', 'staging'
    )).toThrow();
  });

  it('allows eligible primary selection', () => {
    expect(canMakePrimary(identity, 'live')).toBe(true);
  });

  it('rejects relay primary selection', () => {
    expect(canMakePrimary({
      ...identity,
      purpose: 'listing-relay'
    }, 'live')).toBe(false);
  });

  it('rejects historical primary selection', () => {
    expect(canMakePrimary({
      ...identity,
      purpose: 'historical'
    }, 'live')).toBe(false);
  });

  it('rejects retired primary selection', () => {
    expect(canMakePrimary({
      ...identity,
      retiredAt: '2026-12-09T19:00:00Z'
    }, 'live')).toBe(false);
  });

  it('rejects staging phone primary selection', () => {
    expect(canMakePrimary({
      ...identity,
      type: 'phone',
      value: '+13135550100'
    }, 'staging')).toBe(false);
  });

  it('allows alternate identity retirement', () => {
    expect(canRetireIdentity(identity)).toBe(true);
  });

  it('prevents direct primary retirement', () => {
    expect(canRetireIdentity({
      ...identity,
      primary: true
    })).toBe(false);
  });

  it('prevents repeated retirement', () => {
    expect(canRetireIdentity({
      ...identity,
      retiredAt: '2026-12-09T19:00:00Z'
    })).toBe(false);
  });

  it('labels matching-only identities', () => {
    expect(identityStatus(identity)).toBe('Matching only');
  });

  it('labels primary identities', () => {
    expect(identityStatus({
      ...identity,
      primary: true
    })).toBe('Primary');
  });

  it('labels retired identities', () => {
    expect(identityStatus({
      ...identity,
      retiredAt: '2026-12-09T19:00:00Z'
    })).toBe('Retired');
  });

  it('labels listing-platform relay identities', () => {
    expect(identityPurposeLabel('listing-relay'))
      .toBe('Listing-platform relay');
  });
});
