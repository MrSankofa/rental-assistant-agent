import { describe, expect, it, vi } from 'vitest';

import {
  RestrictionNavigation,
  planRestrictionNavigation
} from './restriction-navigation';

import type {
  ResolutionDestination
} from './restriction-resolution-policy';

const id = 'e_' + 'a'.repeat(40);

function drawer(
  destination: 'tour' | 'milestone' |
    'contact-resolution' | 'contact-identities' |
    'workload'
): ResolutionDestination {
  return {
    kind: 'drawer',
    destination,
    label: 'Review records'
  };
}

function workspace(
  destination: 'Pipeline' | 'Tours' |
    'Tasks' | 'Leases' | 'Archive'
): ResolutionDestination {
  return {
    kind: 'workspace',
    destination,
    label: 'Review records'
  };
}

describe('Restriction navigation planning', () => {
  it('rejects an invalid engagement ID', () => {
    expect(planRestrictionNavigation(
      'invalid', drawer('tour')
    )).toBeNull();
  });

  it('preserves the exact engagement ID', () => {
    expect(planRestrictionNavigation(
      id, drawer('tour')
    )?.engagementId).toBe(id);
  });

  it('preserves an eligible drawer destination', () => {
    expect(planRestrictionNavigation(
      id, drawer('milestone')
    )?.destination).toBe('milestone');
  });

  it('routes task review to contextual records', () => {
    expect(planRestrictionNavigation(
      id, workspace('Tasks')
    )?.kind).toBe('review');
  });

  it('routes provider review to Pipeline', () => {
    const result = planRestrictionNavigation(
      id, workspace('Tours'),
      { providerReview: true }
    );

    expect(result?.destination).toBe('Pipeline');
    expect(result?.focus).toBe('provider');
  });

  it('preserves ordinary tour review', () => {
    expect(planRestrictionNavigation(
      id, workspace('Tours')
    )?.destination).toBe('Tours');
  });

  it('avoids reopening the current milestone editor', () => {
    expect(planRestrictionNavigation(
      id, drawer('milestone'),
      { currentAction: 'milestone' }
    )?.kind).toBe('review');
  });

  it('avoids reopening contact identity editor', () => {
    expect(planRestrictionNavigation(
      id, drawer('contact-identities'),
      { currentAction: 'contact-identities' }
    )?.kind).toBe('review');
  });

  it('avoids reopening workload editor', () => {
    expect(planRestrictionNavigation(
      id, drawer('workload'),
      { currentAction: 'workload' }
    )?.kind).toBe('review');
  });

  it('retains archive workspace requests', () => {
    expect(planRestrictionNavigation(
      id, workspace('Archive')
    )?.destination).toBe('Archive');
  });

  it('retains lease workspace requests', () => {
    expect(planRestrictionNavigation(
      id, workspace('Leases')
    )?.destination).toBe('Leases');
  });

  it('does not open an active editor for archived records', () => {
    expect(planRestrictionNavigation(
      id, drawer('tour'),
      { lifecycle: 'archived' }
    )?.kind).toBe('review');
  });

  it('retains deferred workload management', () => {
    expect(planRestrictionNavigation(
      id, drawer('workload'),
      { lifecycle: 'deferred' }
    )?.kind).toBe('drawer');
  });

  it('does not open milestone editing for deferred records', () => {
    expect(planRestrictionNavigation(
      id, drawer('milestone'),
      { lifecycle: 'deferred' }
    )?.kind).toBe('review');
  });

  it('preserves refresh requests', () => {
    expect(planRestrictionNavigation(id, {
      kind: 'refresh',
      destination: 'current',
      label: 'Refresh'
    })?.kind).toBe('refresh');
  });

  it('provides read-only review without a known lifecycle', () => {
    expect(planRestrictionNavigation(
      id, drawer('tour'),
      { lifecycle: 'unknown' }
    )?.kind).toBe('review');
  });
});

describe('RestrictionNavigation', () => {
  const request = planRestrictionNavigation(
    id, workspace('Leases')
  )!;

  it('starts without a pending request', () => {
    expect(new RestrictionNavigation().pending())
      .toBeNull();
  });

  it('does not navigate during an in-flight operation', () => {
    const navigation = new RestrictionNavigation();

    expect(navigation.request(request, {
      busy: true
    })).toBe(false);

    expect(navigation.pending()).toBeNull();
  });

  it('blocks abandoning unsaved changes without confirmation', () => {
    const navigation = new RestrictionNavigation();

    expect(navigation.request(request, {
      dirty: true
    })).toBe(false);
  });

  it('preserves unsaved changes when confirmation is declined', () => {
    const navigation = new RestrictionNavigation();
    const confirmDiscard = vi.fn(() => false);

    expect(navigation.request(request, {
      dirty: true,
      confirmDiscard
    })).toBe(false);

    expect(confirmDiscard).toHaveBeenCalledOnce();
    expect(navigation.pending()).toBeNull();
  });

  it('accepts explicit confirmation to leave unsaved changes', () => {
    const navigation = new RestrictionNavigation();

    expect(navigation.request(request, {
      dirty: true,
      confirmDiscard: () => true
    })).toBe(true);
  });

  it('does not ask for confirmation when busy', () => {
    const navigation = new RestrictionNavigation();
    const confirmDiscard = vi.fn(() => true);

    navigation.request(request, {
      busy: true,
      dirty: true,
      confirmDiscard
    });

    expect(confirmDiscard).not.toHaveBeenCalled();
  });

  it('does not overwrite an unconsumed request', () => {
    const navigation = new RestrictionNavigation();

    expect(navigation.request(request)).toBe(true);

    expect(navigation.request({
      ...request,
      destination: 'Archive'
    })).toBe(false);

    expect(navigation.pending()?.destination)
      .toBe('Leases');
  });

  it('consumes a request exactly once', () => {
    const navigation = new RestrictionNavigation();

    navigation.request(request);

    expect(navigation.consume()).toEqual(request);
    expect(navigation.consume()).toBeNull();
  });

  it('can cancel pending navigation', () => {
    const navigation = new RestrictionNavigation();

    navigation.request(request);
    navigation.cancel();

    expect(navigation.pending()).toBeNull();
  });

  it('rejects invalid references at the navigation boundary', () => {
    const navigation = new RestrictionNavigation();

    expect(navigation.request({
      ...request,
      engagementId: 'invalid'
    })).toBe(false);
  });
});
