import {
  appointmentLabel,
  requiresOperationalAttention
} from './calendly-policy';

import {
  CalendlyReconciliation
} from './models';

const report: CalendlyReconciliation = {
  coverage:'complete',
  counts:{
    upcoming:0,
    inProgress:0,
    outcomesRequired:1,
    recoveryCandidates:0,
    staffReviewRequired:0,
    unresolvedHistorical:0
  },
  attentionEngagementIds:['prospect-1'],
  appointments:[],
  historicalExceptions:[],
  issues:[{
    bookingId:'booking-1',
    engagementId:'prospect-1',
    propertyId:'virginia',
    classification:'elapsed-awaiting-outcome',
    action:'staff-outcome-required',
    label:'Tour outcome required'
  }]
};

describe('Calendly operational policy',()=>{

  it('preserves existing attention policy',()=>{
    expect(requiresOperationalAttention(
      'CONTACT_CAPTURED','prospect-2',null
    )).toBe(true);
  });

  it('includes elapsed tours in attention filter',()=>{
    expect(requiresOperationalAttention(
      'TOUR_SCHEDULED','prospect-1',report
    )).toBe(true);
  });

  it('does not flag unrelated scheduled prospects',()=>{
    expect(requiresOperationalAttention(
      'TOUR_SCHEDULED','prospect-2',report
    )).toBe(false);
  });

  it('does not infer attention from unavailable report',()=>{
    expect(requiresOperationalAttention(
      'TOUR_SCHEDULED','prospect-1',{
        ...report,
        coverage:'unavailable'
      }
    )).toBe(false);
  });

  it('shows operational status without changing stage',()=>{
    expect(appointmentLabel(
      'prospect-1',report
    )).toBe('Tour outcome required');
  });

  it('returns no override for unrelated prospects',()=>{
    expect(appointmentLabel(
      'prospect-2',report
    )).toBe('');
  });

  it('returns no appointment override when unavailable',()=>{
    expect(appointmentLabel(
      'prospect-1',{
        ...report,
        coverage:'unavailable'
      }
    )).toBe('');
  });

});
