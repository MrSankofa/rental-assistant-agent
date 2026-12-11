import type {
  RestrictionNavigationRequest
} from './restriction-navigation';

import {
  validResolutionEngagement
} from './restriction-resolution-policy';

import type {
  WorkspaceAction
} from './workspace-actions';

export type ResolutionWorkspace =
  'Pipeline' | 'Tours' | 'Leases' | 'Archive';

const drawerActions: readonly WorkspaceAction[] = [
  'tour',
  'milestone',
  'contact-resolution',
  'contact-identities',
  'workload'
];

const workspaces: readonly ResolutionWorkspace[] = [
  'Pipeline',
  'Tours',
  'Leases',
  'Archive'
];

export interface RestrictionNavigationExecution {
  busy: () => boolean;
  dirty: () => boolean;
  confirmDiscard: () => boolean;
  closeDrawer: () => void;
  openDrawer: (
    action: WorkspaceAction,
    engagementId: string
  ) => void;
  openWorkspace: (
    workspace: ResolutionWorkspace,
    engagementId: string,
    focus?: 'provider'
  ) => void;
  refresh: () => void;
  review: (engagementId: string) => void;
}

export function executeRestrictionNavigation(
  request: RestrictionNavigationRequest,
  execution: RestrictionNavigationExecution
): boolean {
  if (
    !validResolutionEngagement(request.engagementId) ||
    execution.busy()
  ) {
    return false;
  }

  const { kind, destination, engagementId } = request;

  if (kind === 'review') {
    if (destination !== 'related-records') return false;

    execution.review(engagementId);
    return true;
  }

  if (
    (kind === 'drawer' &&
      !drawerActions.includes(destination as WorkspaceAction)) ||
    (kind === 'workspace' &&
      !workspaces.includes(destination as ResolutionWorkspace)) ||
    (kind === 'refresh' && destination !== 'current')
  ) {
    return false;
  }

  if (
    kind !== 'drawer' &&
    kind !== 'workspace' &&
    kind !== 'refresh'
  ) {
    return false;
  }

  if (execution.dirty() && !execution.confirmDiscard()) {
    return false;
  }

  if (execution.busy()) return false;

  execution.closeDrawer();

  switch (kind) {
    case 'drawer':
      execution.openDrawer(
        destination as WorkspaceAction,
        engagementId
      );
      return true;

    case 'workspace':
      execution.openWorkspace(
        destination as ResolutionWorkspace,
        engagementId,
        request.focus
      );
      return true;

    case 'refresh':
      execution.refresh();
      return true;
  }
}
