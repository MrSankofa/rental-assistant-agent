export interface TourBooking {
  id: string;
  version?: string;
  provider: string;
  source?: string;
  status: string;
  crmSyncStatus?: string;
  startsAt: string;
  endsAt: string;

  providerStatus?: string | null;
  providerOutcomeConflict?: boolean;

  landlordOutcome?: {
    status: string;
    recordedAt: string;
    corrected: boolean;
  } | null;

  outcomeCapabilities?: {
    recordCompleted: boolean;
    recordNoShow: boolean;
    correctionOptions: string[];
  };
}

export interface TourState {
  engagementId: string;
  stage: string;
  version: unknown;
  bookings: TourBooking[];
}

const TERMINAL_STAGES: Record<string,string> = {
  completed:'TOUR_COMPLETED',
  'no-show':'NO_SHOW',
  cancelled:'TOUR_CANCELLED'
};

function activeBookings(
  state: TourState
): TourBooking[] {

  return state.bookings.filter(booking=>
    ['scheduled','pending-review']
      .includes(booking.status)
  );
}

export function correctionOptions(
  booking: TourBooking | null
): string[] {

  if(!booking ||
     !booking.version ||
     booking.crmSyncStatus!=='completed' ||
     !Object.hasOwn(TERMINAL_STAGES,booking.status) ||
     !['manual','calendly'].includes(booking.provider)){

    return [];
  }

  const options=
    booking.outcomeCapabilities?.correctionOptions;

  if(!Array.isArray(options)) return [];

  if(booking.provider==='calendly' &&
     booking.status==='cancelled') return [];

  return [...new Set(options)].filter(outcome=>
    Object.hasOwn(TERMINAL_STAGES,outcome) &&
    outcome!==booking.status &&
    (
      booking.provider!=='calendly' ||
      outcome!=='cancelled'
    )
  );
}

export function selectedTourBooking(
  state: TourState | null,
  action: string,
  now=Date.now()
): TourBooking | null {

  if(!state ||
     !Array.isArray(state.bookings)) return null;

  const active=activeBookings(state);

  if(action==='correct-outcome'){

    if(active.length) return null;

    const eligible=state.bookings.filter(
      booking=>
        TERMINAL_STAGES[booking.status]===state.stage &&
        correctionOptions(booking).length>0
    );

    return eligible.length===1
      ?eligible[0]:null;
  }

  if(state.stage!=='TOUR_SCHEDULED' ||
     active.length!==1) return null;

  const booking=active[0];

  if(booking.status!=='scheduled' ||
     booking.crmSyncStatus!=='completed'){

    return null;
  }

  const ended=
    Number.isFinite(Date.parse(booking.endsAt)) &&
    Date.parse(booking.endsAt)<=now;

  if(booking.provider==='manual'){

    if(action==='no-show' && !ended) return null;

    return [
      'complete','no-show','reschedule','cancel'
    ].includes(action)
      ?booking:null;
  }

  if(booking.provider!=='calendly' ||
     !booking.version) return null;

  if(action==='complete' &&
     booking.outcomeCapabilities?.recordCompleted){

    return booking;
  }

  if(action==='no-show' &&
     ended &&
     booking.outcomeCapabilities?.recordNoShow){

    return booking;
  }

  return null;
}

export function availableTourActions(
  state: TourState | null,
  now=Date.now()
): string[] {

  if(!state ||
     !Array.isArray(state.bookings)) return [];

  const result: string[]=[];

  if([
    'CONTACT_CAPTURED',
    'TOUR_OFFERED',
    'TOUR_CANCELLED',
    'NO_SHOW'
  ].includes(state.stage) &&
    !activeBookings(state).length){

    result.push('schedule','record-completed');
  }

  for(const action of [
    'reschedule','complete','cancel',
    'no-show','correct-outcome'
  ]){

    if(selectedTourBooking(state,action,now)){

      result.push(action);
    }
  }

  return result;
}

export function requiresOutcomeReason(
  action: string,
  booking: TourBooking | null
): boolean {

  return action==='correct-outcome' ||
    (
      booking?.provider==='calendly' &&
      ['complete','no-show'].includes(action)
    );
}

export function outcomeRequestFields(
  action: string,
  booking: TourBooking,
  outcome: string,
  reason: string
): Record<string,unknown> {

  if(booking.provider==='calendly' &&
     ![
       'complete','no-show','correct-outcome'
     ].includes(action)){

    throw Error(
      'Manage provider scheduling in Calendly.'
    );
  }

  const body: Record<string,unknown>={
    bookingId:booking.id
  };

  if(requiresOutcomeReason(action,booking)){

    const trimmed=reason.trim();

    if(!booking.version ||
       trimmed.length<3 ||
       reason.length>300){

      throw Error(
        'Refresh the booking and provide a reason of 3-300 characters.'
      );
    }

    body['expectedBookingVersion']=booking.version;
    body['reason']=trimmed;
  }

  if(action==='correct-outcome'){

    if(!correctionOptions(booking).includes(outcome)){

      throw Error('Select an eligible corrected outcome.');
    }

    body['outcome']=outcome;
  }

  return body;
}
