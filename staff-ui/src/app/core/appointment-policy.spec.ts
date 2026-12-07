import {
  describe,
  expect,
  it
} from 'vitest';

import type {
  RentalAppointment
} from './models';

import {
  appointmentStatusLabel,
  appointmentSourceLabel,
  filterAppointments,
  formatDetroitTime,
  reviewLabel
} from './appointment-policy';

const appointment: RentalAppointment = {
  bookingId:'b_'+'a'.repeat(40),
  propertyId:'virginia',
  displayName:'Fictional Prospect',
  startsAt:'2026-12-07T23:00:00.000Z',
  endsAt:'2026-12-07T23:30:00.000Z',
  status:'upcoming',
  purpose:'confirmation-required',
  source:'calendly-provider',
  engagementId:null,
  prospectName:null,
  association:'unmatched',
  reviewReasons:[
    'confirm-appointment-purpose',
    'associate-prospect'
  ],
  providerFresh:true
};

describe('Rental appointment presentation',()=>{

  it('shows unmatched appointments in upcoming',()=>{
    expect(
      filterAppointments([appointment],'upcoming')
    ).toHaveLength(1);
  });

  it('shows the same appointment once in review',()=>{
    expect(
      filterAppointments([appointment],'review')
    ).toHaveLength(1);
  });

  it('filters appointments by property',()=>{
    expect(
      filterAppointments(
        [appointment],'upcoming','ziegler'
      )
    ).toHaveLength(0);
  });

  it('keeps cancelled appointments out of upcoming',()=>{
    const cancelled: RentalAppointment = {
      ...appointment,status:'cancelled'
    };

    expect(
      filterAppointments([cancelled],'upcoming')
    ).toHaveLength(0);

    expect(
      filterAppointments([cancelled],'past')
    ).toHaveLength(1);
  });

  it('does not hide unmatched appointments',()=>{
    expect(
      filterAppointments([appointment],'upcoming')[0]
        .engagementId
    ).toBeNull();
  });

  it('identifies stale provider status',()=>{
    expect(appointmentStatusLabel({
      ...appointment,providerFresh:false
    })).toBe('Last known status: Upcoming');
  });

  it('distinguishes manually recorded appointments',()=>{
    expect(appointmentSourceLabel({
      ...appointment,source:'manual'
    })).toBe('Staff-recorded tour');
  });

  it('distinguishes unverified CRM records',()=>{
    expect(appointmentSourceLabel({
      ...appointment,source:'crm-record'
    })).toContain('not provider-confirmed');
  });

  it('formats appointment times in Detroit winter time',()=>{
    expect(
      formatDetroitTime(appointment.startsAt)
    ).toContain('6:00 PM EST');
  });

  it('formats appointment times in Detroit daylight time',()=>{
    expect(
      formatDetroitTime('2027-07-01T22:00:00Z')
    ).toContain('6:00 PM EDT');
  });

  it('rejects invalid display timestamps',()=>{
    expect(
      formatDetroitTime('invalid')
    ).toBe('Time requires confirmation');
  });

  it('uses human readable review instructions',()=>{
    expect(
      reviewLabel('associate-prospect')
    ).toBe('Associate with an existing prospect');
  });

  it('uses safe fallback for unknown review codes',()=>{
    expect(
      reviewLabel('unknown-internal-code')
    ).toBe('Appointment requires staff review');
  });

  it('rejects inherited object properties as review labels',()=>{
    expect(
      reviewLabel('constructor')
    ).toBe('Appointment requires staff review');
  });
});
