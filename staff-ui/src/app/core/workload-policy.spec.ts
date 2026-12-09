import { describe, expect, it } from 'vitest';

import {
  contactDisposition,
  deferredReturnTime,
  eligibleContactResolution,
  hasDueDeferral,
  presetReturnDate
} from './workload-policy';

const now = new Date('2026-12-09T15:00:00Z');

describe('landlord workload policy', () => {
  it('completes contact work and defers', () => {
    expect(contactDisposition('complete', 'defer'))
      .toBe('defer');
  });

  it('completes contact work and archives', () => {
    expect(contactDisposition('complete', 'archive'))
      .toBe('archive');
  });

  it('cancellation always archives', () => {
    expect(contactDisposition('cancel', 'defer'))
      .toBe('archive');
  });

  it('calculates a Detroit calendar return date', () => {
    expect(presetReturnDate(5, now))
      .toBe('2026-12-14');
  });

  it('handles Detroit midnight correctly', () => {
    expect(presetReturnDate(
      3,
      new Date('2026-12-10T02:00:00Z')
    )).toBe('2026-12-12');
  });

  it('handles calendar year boundaries', () => {
    expect(presetReturnDate(
      3,
      new Date('2026-12-30T15:00:00Z')
    )).toBe('2027-01-02');
  });

  it('normalizes the selected Detroit return time', () => {
    expect(deferredReturnTime(
      '2026-12-14', '09:00', now
    )).toBe('2026-12-14T14:00:00.000Z');
  });

  it('rejects a past return time', () => {
    expect(() => deferredReturnTime(
      '2026-12-08', '09:00', now
    )).toThrow();
  });

  it('allows contact review with no generated tasks', () => {
    expect(eligibleContactResolution({
      engagementId: 'fixture',
      stage: 'CONTACT_CAPTURED',
      version: '1',
      deferredUntil: null,
      tasks: []
    })).toBe(true);
  });

  it('rejects protected outstanding work', () => {
    expect(eligibleContactResolution({
      engagementId: 'fixture',
      stage: 'CONTACT_CAPTURED',
      version: '1',
      deferredUntil: null,
      tasks: [{
        id: 'fixture-task',
        version: '1',
        summary: 'Protected delivery',
        status: 'delivery-reserved',
        deliveryStatus: 'reserved',
        resolvable: false
      }]
    })).toBe(false);
  });

  it('detects a due deferral', () => {
    expect(hasDueDeferral([
      { deferredUntil: now.toISOString() }
    ], now.getTime())).toBe(true);
  });

  it('does not return a future deferral early', () => {
    expect(hasDueDeferral([
      { deferredUntil: '2026-12-14T14:00:00Z' }
    ], now.getTime())).toBe(false);
  });
});
