export const NEXT_MILESTONE: Record<string, string> = {
  TOUR_SCHEDULED: 'TOUR_COMPLETED',
  TOUR_COMPLETED: 'APPLICATION_INVITED',
  APPLICATION_INVITED: 'APPLICATION_RECEIVED',
  APPLICATION_RECEIVED: 'UNDER_LANDLORD_REVIEW',
  UNDER_LANDLORD_REVIEW: 'APPROVED',
  MORE_INFO_REQUESTED: 'UNDER_LANDLORD_REVIEW',
  APPROVED: 'RENTREDI_ONBOARDING',
  RENTREDI_ONBOARDING: 'LEASE_SIGNING_SCHEDULED',
  LEASE_SIGNING_SCHEDULED: 'DISCLOSURES_READY_AND_DELIVERED',
  DISCLOSURES_READY_AND_DELIVERED: 'LEASE_SIGNED',
  LEASE_SIGNED: 'MOVE_IN_FUNDS_VERIFIED',
  MOVE_IN_FUNDS_VERIFIED: 'KEYS_RELEASED',
  KEYS_RELEASED: 'MOVE_IN_CHECKLIST_PENDING',
  MOVE_IN_CHECKLIST_PENDING: 'MOVE_IN_COMPLETED'
};

export const PARALLEL_REPLACED_STAGES = [
  'RENTREDI_ONBOARDING',
  'LEASE_SIGNING_SCHEDULED',
  'DISCLOSURES_READY_AND_DELIVERED',
  'LEASE_SIGNED',
  'MOVE_IN_FUNDS_VERIFIED',
  'KEYS_RELEASED',
  'MOVE_IN_CHECKLIST_PENDING',
  'MOVE_IN_COMPLETED'
];

export function eligibleMilestones(
  stage: string,
  workspace: string,
  actionsEnabled: boolean,
  phase24Enabled: boolean
): string[] {
  if (workspace === 'staging') {
    return ({
      CONTACT_CAPTURED: ['TOUR_OFFERED'],
      TOUR_OFFERED: ['TOUR_SCHEDULED']
    } as Record<string, string[]>)[stage] ?? [];
  }

  if (workspace !== 'live' || !actionsEnabled) {
    return [];
  }

  if (stage === 'UNDER_LANDLORD_REVIEW') {
    return ['APPROVED','DENIED','MORE_INFO_REQUESTED'];
  }

  const next = NEXT_MILESTONE[stage];

  if (!next) return [];

  if (phase24Enabled &&
      PARALLEL_REPLACED_STAGES.includes(next)) {
    return [];
  }

  return [next];
}

export const TRACK_STEPS: Record<string, string[]> = {
  lease: ['prepared','sent','signed'],
  rentredi: ['invited'],
  rent: ['due','received','verified'],
  deposit: ['due','received','verified'],
  disclosures: ['delivered'],
  possession: ['lawful-ready'],
  keys: ['released'],
  checklist: ['signed-recorded','copy-delivered']
};

export const TRACK_LABELS: Record<string, string> = {
  lease: 'Lease signing',
  rentredi: 'RentRedi invitation',
  rent: 'First rent payment',
  deposit: 'Security deposit',
  disclosures: 'Required disclosures',
  possession: 'Owner lawful and physical readiness',
  keys: 'Physical key handover',
  checklist: 'Signed walkthrough checklist'
};

export interface ParallelStep {
  track: string;
  status: string;
  label: string;
}

export function eligibleParallelSteps(
  tracks: Record<string, { status?: string }>,
  ownerReviewReady: boolean
): ParallelStep[] {
  const result: ParallelStep[] = [];

  for (const [track, steps] of Object.entries(TRACK_STEPS)) {

    const current = tracks[track]?.status;
    const index = current ? steps.indexOf(current) : -1;

    // Unknown persisted states require investigation.
    if (current && index === -1) continue;

    const next = steps[index + 1];

    if (!next) continue;

    if (track === 'keys' && !ownerReviewReady) {
      continue;
    }

    if (track === 'checklist' &&
        tracks['keys']?.status !== 'released') {
      continue;
    }

    result.push({
      track,
      status: next,
      label: TRACK_LABELS[track] + ' - ' + next
    });
  }

  return result;
}
