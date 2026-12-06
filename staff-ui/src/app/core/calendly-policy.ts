import {
  CalendlyReconciliation
} from './models';

import {
  requiresAttention
} from './pipeline-policy';

export function requiresOperationalAttention(
  stage: string,
  engagementId: string,
  reconciliation?: CalendlyReconciliation | null
): boolean {
  return requiresAttention(stage) ||
    (
      reconciliation?.coverage === 'complete' &&
      reconciliation.attentionEngagementIds
        .includes(engagementId)
    );
}

export function appointmentLabel(
  engagementId: string,
  reconciliation?: CalendlyReconciliation | null
): string {
  if (reconciliation?.coverage !== 'complete') {
    return '';
  }

  const issue=reconciliation.issues.find(
    item=>item.engagementId===engagementId
  );

  if(issue) return issue.label;

  const appointment=reconciliation.appointments.find(
    item=>item.engagementId===engagementId
  );

  return appointment?.label ?? '';
}
