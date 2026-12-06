import { describe, expect, it } from 'vitest';

import {
  eligibleMilestones,
  eligibleParallelSteps
} from './milestone-policy';

describe('Rental milestone policy', () => {
  it('rejects unauthorized live actions', () => {
    expect(
      eligibleMilestones(
        'TOUR_COMPLETED','live',false,true
      )
    ).toEqual([]);
  });

  it('preserves application invitation progression', () => {
    expect(
      eligibleMilestones(
        'TOUR_COMPLETED','live',true,true
      )
    ).toEqual(['APPLICATION_INVITED']);
  });

  it('preserves independent landlord decisions', () => {
    expect(
      eligibleMilestones(
        'UNDER_LANDLORD_REVIEW','live',true,true
      )
    ).toEqual([
      'APPROVED','DENIED','MORE_INFO_REQUESTED'
    ]);
  });

  it('does not expose arbitrary stage changes', () => {
    expect(
      eligibleMilestones(
        'WITHDRAWN','live',true,true
      )
    ).toEqual([]);
  });

  it('retains fictional staging progression', () => {
    expect(
      eligibleMilestones(
        'CONTACT_CAPTURED','staging',false,false
      )
    ).toEqual(['TOUR_OFFERED']);
  });

  it('does not permit legacy serial possession progression in phase 24', () => {
    expect(
      eligibleMilestones(
        'MOVE_IN_FUNDS_VERIFIED','live',true,true
      )
    ).toEqual([]);
  });

  it('preserves legacy progression when phase 24 is disabled', () => {
    expect(
      eligibleMilestones(
        'APPROVED','live',true,false
      )
    ).toEqual(['RENTREDI_ONBOARDING']);
  });

  it('rejects unknown workspace modes', () => {
    expect(
      eligibleMilestones(
        'TOUR_COMPLETED','unknown',true,false
      )
    ).toEqual([]);
  });

  it('blocks key release without readiness', () => {
    expect(
      eligibleParallelSteps({},false)
        .some(step => step.track === 'keys')
    ).toBe(false);
  });

  it('allows only an eligible owner review of key release', () => {
    expect(
      eligibleParallelSteps({},true)
        .some(step => step.track === 'keys')
    ).toBe(true);
  });

  it('blocks walkthrough completion before key release', () => {
    expect(
      eligibleParallelSteps({},true)
        .some(step => step.track === 'checklist')
    ).toBe(false);
  });

  it('exposes walkthrough steps after verified key release', () => {
    expect(
      eligibleParallelSteps({
        keys:{status:'released'}
      },true).find(step => step.track === 'checklist')
        ?.status
    ).toBe('signed-recorded');
  });

  it('does not restart completed tracks', () => {
    expect(
      eligibleParallelSteps({
        lease:{status:'signed'}
      },false).some(step => step.track === 'lease')
    ).toBe(false);
  });

  it('does not guess transitions for unrecognized states', () => {
    expect(
      eligibleParallelSteps({
        rent:{status:'unrecognized'}
      },false).some(step => step.track === 'rent')
    ).toBe(false);
  });
});
