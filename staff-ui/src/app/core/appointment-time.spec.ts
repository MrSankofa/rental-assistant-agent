import { describe, expect, it } from 'vitest';
import { detroitAppointmentTime } from './appointment-time';

describe('Detroit appointment wall-clock time', () => {
  it('resolves winter Eastern Standard Time', () => {
    expect(
      detroitAppointmentTime('2026-12-15', '14:00')
        .toISOString()
    ).toBe('2026-12-15T19:00:00.000Z');
  });

  it('resolves summer Eastern Daylight Time', () => {
    expect(
      detroitAppointmentTime('2027-07-15', '14:00')
        .toISOString()
    ).toBe('2027-07-15T18:00:00.000Z');
  });

  it('rejects nonexistent daylight-saving time', () => {
    expect(() =>
      detroitAppointmentTime('2027-03-14', '02:30')
    ).toThrow();
  });

  it('rejects ambiguous daylight-saving time', () => {
    expect(() =>
      detroitAppointmentTime('2027-11-07', '01:30')
    ).toThrow();
  });

  it('rejects invalid appointment input', () => {
    expect(() =>
      detroitAppointmentTime('invalid', '14:00')
    ).toThrow();
  });
});
