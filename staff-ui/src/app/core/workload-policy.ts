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

export interface WorkloadRestriction {
  code: string;
  message: string;
  resolutionAction: string;
  taskIds?: string[];
}

export interface FlexibleWorkloadInspection
  extends ContactResolutionInspection {

  state: 'active' | 'deferred' | 'archived';
  canDefer: boolean;
  canReturn: boolean;
  restrictions: WorkloadRestriction[];
}

export type FlexibleWorkloadOperation =
  'defer' | 'return';

export function supportsFlexibleWorkload(
  stage: string
): boolean {

  return [
    'CONTACT_CAPTURED',
    'TOUR_OFFERED',
    'TOUR_COMPLETED',
    'TOUR_CANCELLED',
    'NO_SHOW'
  ].includes(stage);
}

export function flexibleWorkloadOperations(
  record: FlexibleWorkloadInspection | null
): FlexibleWorkloadOperation[] {

  if(!record ||
     !['active','deferred'].includes(record.state)){

    return [];
  }

  const result: FlexibleWorkloadOperation[]=[];

  if(record.canDefer===true &&
     supportsFlexibleWorkload(record.stage)){

    result.push('defer');
  }

  if(record.canReturn===true &&
     record.state==='deferred'){

    result.push('return');
  }

  return result;
}

export function flexibleWorkloadRequest(
  record: FlexibleWorkloadInspection,
  operation: FlexibleWorkloadOperation,
  reason: string,
  confirmed: boolean,
  date: string,
  time: string,
  now: Date = new Date()
): Record<string,unknown> {

  if(!confirmed ||
     typeof record.version !== 'string' ||
     !record.version ||
     reason.trim().length < 3 ||
     reason.length > 300 ||
     !Array.isArray(record.tasks) ||
     !flexibleWorkloadOperations(record)
       .includes(operation)){

    throw Error(
      'Confirmed and eligible workload operation required.'
    );
  }

  const common={
    expectedVersion:record.version,
    confirmed:true,
    reason:reason.trim()
  };

  if(operation==='return'){

    return common;
  }

  if(record.tasks.length>90 ||
     record.tasks.some(task=>
       !task.resolvable ||
       typeof task.id!=='string' ||
       !task.id ||
       typeof task.version!=='string' ||
       !task.version
     ) ||
     new Set(record.tasks.map(task=>task.id))
       .size!==record.tasks.length){

    throw Error(
      'Review outstanding task restrictions.'
    );
  }

  return {
    ...common,
    deferredUntil:deferredReturnTime(
      date,time,now
    ),
    tasks:record.tasks.map(task=>({
      id:task.id,
      expectedVersion:task.version
    }))
  };
}
