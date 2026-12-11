import type { Prospect } from './models';

import {
  validResolutionEngagement
} from './restriction-resolution-policy';

export type WorkspaceLifecycle =
  'active' | 'deferred' | 'unknown';

export interface WorkspaceProspectContext {
  lifecycle: WorkspaceLifecycle;
  prospect: Prospect | null;
}

export function locateWorkspaceProspect(
  engagementId: string,
  active: Prospect[],
  deferred: Prospect[]
): WorkspaceProspectContext {
  if (validResolutionEngagement(engagementId)) {
    const current = active.find(
      prospect => prospect.id === engagementId
    );

    if (current) {
      return {
        lifecycle: 'active',
        prospect: current
      };
    }

    const postponed = deferred.find(
      prospect => prospect.id === engagementId
    );

    if (postponed) {
      return {
        lifecycle: 'deferred',
        prospect: postponed
      };
    }
  }

  return {
    lifecycle: 'unknown',
    prospect: null
  };
}

export function workspaceContextLabel(
  lifecycle: WorkspaceLifecycle
): string {
  switch (lifecycle) {
    case 'active':
      return 'Active prospect';

    case 'deferred':
      return 'Deferred prospect';

    case 'unknown':
      return 'Prospect not in active or deferred records';
  }
}
