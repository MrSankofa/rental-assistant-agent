import { describe, expect, it } from 'vitest';

import {
  TourBooking,
  TourState,
  availableTourActions,
  correctionOptions,
  selectedTourBooking,
  outcomeRequestFields,
  requiresOutcomeReason
} from './tour-outcome-policy';

const clock=Date.parse(
  '2026-12-11T23:00:00Z'
);

const booking: TourBooking={
  id:'mb_'+'a'.repeat(32),
  version:'booking-version',
  provider:'manual',
  status:'scheduled',
  crmSyncStatus:'completed',
  startsAt:'2026-12-11T18:00:00Z',
  endsAt:'2026-12-11T18:30:00Z',
  outcomeCapabilities:{
    recordCompleted:true,
    recordNoShow:true,
    correctionOptions:[]
  }
};

const state: TourState={
  engagementId:'e_'+'b'.repeat(40),
  version:'engagement-version',
  stage:'TOUR_SCHEDULED',
  bookings:[booking]
};

const provider: TourBooking={
  ...booking,
  id:'b_'+'c'.repeat(40),
  provider:'calendly'
};

const terminal: TourBooking={
  ...booking,
  status:'completed',
  outcomeCapabilities:{
    recordCompleted:false,
    recordNoShow:false,
    correctionOptions:['no-show','cancelled']
  }
};

const completed: TourState={
  ...state,
  stage:'TOUR_COMPLETED',
  bookings:[terminal]
};

describe('Landlord tour outcome policy',()=>{

  it('preserves manual scheduling for new inquiries',()=>{

    expect(availableTourActions({
      ...state,
      stage:'CONTACT_CAPTURED',
      bookings:[]
    },clock)).toEqual([
      'schedule','record-completed'
    ]);
  });

  it('preserves manual appointment actions',()=>{

    expect(
      availableTourActions(state,clock)
    ).toEqual([
      'reschedule','complete','cancel','no-show'
    ]);
  });

  it('prevents recording no-show before the appointment ends',()=>{

    expect(
      availableTourActions(
        state,
        Date.parse('2026-12-11T18:15:00Z')
      )
    ).not.toContain('no-show');
  });

  it('supports Calendly attendance without external mutation',()=>{

    expect(
      availableTourActions({
        ...state,
        bookings:[provider]
      },clock)
    ).toEqual(['complete','no-show']);
  });

  it('does not expose external appointment rescheduling',()=>{

    expect(
      availableTourActions({
        ...state,
        bookings:[provider]
      },clock)
    ).not.toContain('reschedule');
  });

  it('requires explicit backend provider eligibility',()=>{

    expect(
      availableTourActions({
        ...state,
        bookings:[{
          ...provider,
          outcomeCapabilities:undefined
        }]
      },clock)
    ).toEqual([]);
  });

  it('blocks unsynchronized appointments',()=>{

    expect(
      availableTourActions({
        ...state,
        bookings:[{
          ...provider,
          crmSyncStatus:'pending-review'
        }]
      },clock)
    ).toEqual([]);
  });

  it('blocks ambiguous active appointments',()=>{

    expect(
      availableTourActions({
        ...state,
        bookings:[
          booking,
          {...provider}
        ]
      },clock)
    ).toEqual([]);
  });

  it('allows correction of the attributed terminal outcome',()=>{

    expect(
      availableTourActions(completed,clock)
    ).toEqual(['correct-outcome']);
  });

  it('does not infer terminal correction eligibility',()=>{

    expect(
      availableTourActions({
        ...completed,
        bookings:[{
          ...terminal,
          outcomeCapabilities:undefined
        }]
      },clock)
    ).toEqual([]);
  });

  it('does not select an older ineligible historical appointment',()=>{

    const current={
      ...completed,
      bookings:[
        {
          ...terminal,
          id:'mb_'+'d'.repeat(32),
          outcomeCapabilities:undefined
        },
        terminal
      ]
    };

    expect(
      selectedTourBooking(
        current,'correct-outcome',clock
      )?.id
    ).toBe(terminal.id);
  });

  it('fails closed if two appointments claim correction eligibility',()=>{

    expect(
      availableTourActions({
        ...completed,
        bookings:[
          terminal,
          {
            ...terminal,
            id:'mb_'+'d'.repeat(32)
          }
        ]
      },clock)
    ).toEqual([]);
  });

  it('allows another tour after a no-show',()=>{

    expect(
      availableTourActions({
        ...completed,
        stage:'NO_SHOW',
        bookings:[{
          ...terminal,
          status:'no-show',
          outcomeCapabilities:{
            recordCompleted:false,
            recordNoShow:false,
            correctionOptions:['completed']
          }
        }]
      },clock)
    ).toEqual([
      'schedule','record-completed','correct-outcome'
    ]);
  });

  it('does not allow correction after application progression',()=>{

    expect(
      availableTourActions({
        ...completed,
        stage:'APPLICATION_INVITED'
      },clock)
    ).toEqual([]);
  });

  it('rejects unchanged or unsupported correction outcomes',()=>{

    expect(correctionOptions({
      ...terminal,
      outcomeCapabilities:{
        recordCompleted:false,
        recordNoShow:false,
        correctionOptions:[
          'completed','scheduled','no-show'
        ]
      }
    })).toEqual(['no-show']);
  });

  it('does not allow local Calendly cancellation',()=>{

    expect(correctionOptions({
      ...terminal,
      provider:'calendly'
    })).toEqual(['no-show']);
  });

  it('requires reasons for provider attendance',()=>{

    expect(
      requiresOutcomeReason('complete',provider)
    ).toBe(true);

    expect(
      requiresOutcomeReason('no-show',provider)
    ).toBe(true);
  });

  it('requires reasons for terminal corrections',()=>{

    expect(
      requiresOutcomeReason(
        'correct-outcome',terminal
      )
    ).toBe(true);
  });

  it('preserves existing manual outcome compatibility',()=>{

    expect(
      requiresOutcomeReason('complete',booking)
    ).toBe(false);
  });

  it('constructs an exact versioned correction request',()=>{

    expect(outcomeRequestFields(
      'correct-outcome',
      terminal,
      'no-show',
      '  Prospect did not attend.  '
    )).toEqual({
      bookingId:terminal.id,
      expectedBookingVersion:terminal.version,
      outcome:'no-show',
      reason:'Prospect did not attend.'
    });
  });

  it('constructs versioned Calendly attendance requests',()=>{

    expect(outcomeRequestFields(
      'complete',
      provider,
      '',
      'Landlord observed attendance.'
    )).toEqual({
      bookingId:provider.id,
      expectedBookingVersion:provider.version,
      reason:'Landlord observed attendance.'
    });
  });

  it('rejects missing booking versions for corrections',()=>{

    expect(()=>outcomeRequestFields(
      'correct-outcome',
      {...terminal,version:undefined},
      'no-show',
      'Correct attendance.'
    )).toThrow();
  });

  it('rejects missing correction reasons',()=>{

    expect(()=>outcomeRequestFields(
      'correct-outcome',
      terminal,
      'no-show',
      ''
    )).toThrow();
  });

  it('rejects correction reasons exceeding the limit',()=>{

    expect(()=>outcomeRequestFields(
      'correct-outcome',
      terminal,
      'no-show',
      'x'.repeat(301)
    )).toThrow();
  });

  it('rejects an unauthorized correction outcome',()=>{

    expect(()=>outcomeRequestFields(
      'correct-outcome',
      terminal,
      'completed',
      'Incorrect outcome.'
    )).toThrow();
  });

  it('rejects provider scheduling mutations',()=>{

    expect(()=>outcomeRequestFields(
      'cancel',
      provider,
      '',
      ''
    )).toThrow();
  });

  it('preserves ordinary manual booking request fields',()=>{

    expect(outcomeRequestFields(
      'reschedule',
      booking,
      '',
      ''
    )).toEqual({
      bookingId:booking.id
    });
  });

});
