import type {
  RentalAppointment
} from './models';

export type AppointmentTab =
  'upcoming' | 'review' | 'past';

const REVIEW_LABELS: Record<string,string> = {
  'association-pending':
    'Association approved; awaiting provider verification',
  'review-association-command':
    'Association requires another review',

  'confirm-appointment-purpose':
    'Confirm whether this appointment is a rental tour',
  'associate-prospect':
    'Associate with an existing prospect',
  'review-crm-association':
    'Review the existing prospect association',
  'confirm-appointment-status':
    'Confirm appointment status',
  'review-cancellation':
    'Review cancellation synchronization',
  'record-tour-outcome':
    'Record the actual tour outcome',
  'review-past-appointment':
    'Review this past appointment',
  'verify-provider-appointment':
    'Verify appointment with Calendly'
};

export function reviewLabel(reason: string): string {
  return Object.hasOwn(REVIEW_LABELS,reason)
    ? REVIEW_LABELS[reason]
    : 'Appointment requires staff review';
}

export function appointmentStatusLabel(
  appointment: RentalAppointment
): string {
  if (
    appointment.providerFresh === false &&
    appointment.source === 'calendly-provider'
  ) {
    return 'Last known status: ' +
      statusLabel(appointment.status);
  }

  return statusLabel(appointment.status);
}

function statusLabel(
  status: RentalAppointment['status']
): string {
  switch (status) {
    case 'upcoming':
      return 'Upcoming';
    case 'in-progress':
      return 'In progress';
    case 'elapsed':
      return 'Appointment ended';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Confirmation required';
  }
}

export function appointmentSourceLabel(
  appointment: RentalAppointment
): string {
  switch (appointment.source) {
    case 'manual':
      return 'Staff-recorded tour';
    case 'calendly-provider':
      return 'Calendly';
    default:
      return 'CRM record - not provider-confirmed';
  }
}

export function filterAppointments(
  appointments: RentalAppointment[],
  tab: AppointmentTab,
  property = ''
): RentalAppointment[] {
  const matching = appointments.filter(a =>
    !property || a.propertyId === property
  );

  if (tab === 'review') {
    return matching.filter(a =>
      a.reviewReasons.length > 0
    );
  }

  if (tab === 'past') {
    return matching.filter(a =>
      ['elapsed', 'cancelled'].includes(a.status)
    ).sort((a,b) =>
      b.startsAt.localeCompare(a.startsAt)
    );
  }

  return matching.filter(a =>
    ['upcoming','in-progress'].includes(a.status)
  ).sort((a,b) =>
    a.startsAt.localeCompare(b.startsAt)
  );
}

export function formatDetroitTime(
  value: string
): string {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return 'Time requires confirmation';
  }

  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Detroit',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(date);
}
