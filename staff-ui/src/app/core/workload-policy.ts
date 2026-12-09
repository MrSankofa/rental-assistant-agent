import {
  detroitAppointmentTime
} from './appointment-time';

export interface ContactTask {
  id: string;
  version: string;
  summary: string;
  status: string;
  deliveryStatus: string | null;
  resolvable: boolean;
}

export interface ContactResolutionInspection {
  engagementId: string;
  stage: string;
  version: string;
  deferredUntil: string | null;
  tasks: ContactTask[];
}

export function eligibleContactResolution(
  inspection: ContactResolutionInspection | null
): boolean {
  return !!inspection &&
    inspection.stage === 'CONTACT_CAPTURED' &&
    inspection.tasks.every(task => task.resolvable);
}

export function contactDisposition(
  action: 'complete' | 'cancel',
  selection: 'defer' | 'archive'
): 'defer' | 'archive' {
  return action === 'cancel' ? 'archive' : selection;
}

export function presetReturnDate(
  days: number,
  now: Date = new Date()
): string {
  if (!Number.isInteger(days) ||
      days < 1 || days > 365 ||
      !Number.isFinite(now.getTime())) {
    throw Error('Choose a valid return period.');
  }

  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Detroit',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now)
      .map(part => [part.type, part.value])
  );

  const date = new Date(
    parts['year'] + '-' +
    parts['month'] + '-' +
    parts['day'] + 'T12:00:00Z'
  );

  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

export function deferredReturnTime(
  date: string,
  time: string,
  now: Date = new Date()
): string {
  const due = detroitAppointmentTime(date, time);

  if (due.getTime() <= now.getTime()) {
    throw Error('Choose a return time in the future.');
  }

  return due.toISOString();
}

export function hasDueDeferral(
  records: { deferredUntil?: string | null }[],
  now: number = Date.now()
): boolean {
  return records.some(record => {
    const value = Date.parse(record.deferredUntil || '');

    return Number.isFinite(value) && value <= now;
  });
}
