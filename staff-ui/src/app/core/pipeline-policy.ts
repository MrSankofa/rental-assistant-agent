export const ATTENTION_STAGES = [
  'CONTACT_CAPTURED',
  'TOUR_COMPLETED',
  'APPLICATION_RECEIVED',
  'MORE_INFO_REQUESTED'
];

export function requiresAttention(stage: string): boolean {
  return ATTENTION_STAGES.includes(stage);
}

export const BOARD_GROUPS = [
  {
    stage: 'New inquiries',
    stages: ['CONTACT_CAPTURED']
  },
  {
    stage: 'Tours',
    stages: [
      'TOUR_OFFERED',
      'TOUR_SCHEDULED',
      'TOUR_COMPLETED'
    ]
  },
  {
    stage: 'Applications',
    stages: [
      'APPLICATION_INVITED',
      'APPLICATION_RECEIVED'
    ]
  },
  {
    stage: 'Review',
    stages: [
      'UNDER_LANDLORD_REVIEW',
      'MORE_INFO_REQUESTED'
    ]
  },
  {
    stage: 'Leasing',
    stages: [
      'APPROVED',
      'RENTREDI_ONBOARDING',
      'LEASE_SIGNING_SCHEDULED',
      'DISCLOSURES_READY_AND_DELIVERED',
      'LEASE_SIGNED',
      'MOVE_IN_FUNDS_VERIFIED'
    ]
  },
  {
    stage: 'Move-in',
    stages: [
      'KEYS_RELEASED',
      'MOVE_IN_CHECKLIST_PENDING',
      'MOVE_IN_COMPLETED'
    ]
  }
];

export function boardGroup(stage: string): string {
  return BOARD_GROUPS.find(
    group=>group.stages.includes(stage)
  )?.stage ?? 'Exceptions / other';
}
