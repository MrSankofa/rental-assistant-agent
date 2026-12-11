import { Injectable, signal } from '@angular/core';

import type {
  ResolutionDestination
} from './restriction-resolution-policy';

import {
  validResolutionEngagement
} from './restriction-resolution-policy';

import type { WorkspaceAction } from './workspace-actions';

export interface RestrictionNavigationContext {
  currentAction?: WorkspaceAction | null;
  providerReview?: boolean;
  lifecycle?: 'active' | 'deferred' | 'archived' | 'unknown';
}

export interface RestrictionNavigationRequest {
  engagementId: string;
  kind: 'drawer' | 'workspace' | 'refresh' | 'review';
  destination: string;
  label: string;
  focus?: 'provider';
}

export interface RestrictionNavigationGuard {
  busy?: boolean;
  dirty?: boolean;
  confirmDiscard?: () => boolean;
}

export function planRestrictionNavigation(
  engagementId: string,
  resolution: ResolutionDestination,
  context: RestrictionNavigationContext = {}
): RestrictionNavigationRequest | null {

  if (!validResolutionEngagement(engagementId)) {
    return null;
  }

  const review = (): RestrictionNavigationRequest => ({
    engagementId,
    kind: 'review',
    destination: 'related-records',
    label: 'Review related records'
  });

  if (resolution.kind === 'drawer') {
    if (
      resolution.destination === context.currentAction ||
      context.lifecycle === 'archived' ||
      context.lifecycle === 'unknown' ||
      (
        context.lifecycle === 'deferred' &&
        resolution.destination !== 'workload'
      )
    ) {
      return review();
    }
  }

  if (resolution.kind === 'workspace') {
    if (resolution.destination === 'Tasks') {
      return review();
    }

    if (
      resolution.destination === 'Tours' &&
      context.providerReview
    ) {
      return {
        engagementId,
        kind: 'workspace',
        destination: 'Pipeline',
        label: 'Review provider appointments',
        focus: 'provider'
      };
    }
  }

  return {
    engagementId,
    kind: resolution.kind,
    destination: resolution.destination,
    label: resolution.label
  };
}

@Injectable({ providedIn: 'root' })
export class RestrictionNavigation {
  private readonly queued =
    signal<RestrictionNavigationRequest | null>(null);

  readonly pending = this.queued.asReadonly();

  request(
    request: RestrictionNavigationRequest,
    guard: RestrictionNavigationGuard = {}
  ): boolean {

    if (
      !validResolutionEngagement(request.engagementId) ||
      guard.busy ||
      this.pending()
    ) {
      return false;
    }

    if (
      guard.dirty &&
      !guard.confirmDiscard?.()
    ) {
      return false;
    }

    this.queued.set({ ...request });
    return true;
  }

  consume(): RestrictionNavigationRequest | null {
    const request = this.pending();
    this.queued.set(null);
    return request;
  }

  cancel(): void {
    this.queued.set(null);
  }
}
