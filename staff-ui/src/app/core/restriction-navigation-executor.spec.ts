import { describe, expect, it, vi } from 'vitest';

import {
  executeRestrictionNavigation,
  RestrictionNavigationExecution
} from './restriction-navigation-executor';

import type {
  RestrictionNavigationRequest
} from './restriction-navigation';

const id = 'e_' + 'a'.repeat(40);

function setup() {
  const execution = {
    busy: vi.fn(() => false),
    dirty: vi.fn(() => false),
    confirmDiscard: vi.fn(() => true),
    closeDrawer: vi.fn(),
    openDrawer: vi.fn(),
    openWorkspace: vi.fn(),
    refresh: vi.fn(),
    review: vi.fn()
  } satisfies RestrictionNavigationExecution;

  return execution;
}

function request(
  kind: RestrictionNavigationRequest['kind'],
  destination: string
): RestrictionNavigationRequest {
  return {
    engagementId: id,
    kind,
    destination,
    label: 'Review'
  };
}

describe('Restriction navigation execution', () => {
  it('opens the requested editor for the exact engagement', () => {
    const execution = setup();

    expect(executeRestrictionNavigation(
      request('drawer', 'tour'), execution
    )).toBe(true);

    expect(execution.openDrawer)
      .toHaveBeenCalledWith('tour', id);
  });

  it('closes the previous drawer before opening another', () => {
    const execution = setup();

    executeRestrictionNavigation(
      request('drawer', 'milestone'), execution
    );

    expect(execution.closeDrawer.mock.invocationCallOrder[0])
      .toBeLessThan(
        execution.openDrawer.mock.invocationCallOrder[0]
      );
  });

  it('blocks navigation when an operation is in progress', () => {
    const execution = setup();
    execution.busy.mockReturnValue(true);

    expect(executeRestrictionNavigation(
      request('drawer', 'tour'), execution
    )).toBe(false);

    expect(execution.closeDrawer).not.toHaveBeenCalled();
    expect(execution.openDrawer).not.toHaveBeenCalled();
  });

  it('preserves edits when discard confirmation is declined', () => {
    const execution = setup();
    execution.dirty.mockReturnValue(true);
    execution.confirmDiscard.mockReturnValue(false);

    expect(executeRestrictionNavigation(
      request('workspace', 'Leases'), execution
    )).toBe(false);

    expect(execution.closeDrawer).not.toHaveBeenCalled();
    expect(execution.openWorkspace).not.toHaveBeenCalled();
  });

  it('allows explicitly confirmed editor transitions', () => {
    const execution = setup();
    execution.dirty.mockReturnValue(true);

    expect(executeRestrictionNavigation(
      request('drawer', 'contact-identities'), execution
    )).toBe(true);

    expect(execution.confirmDiscard).toHaveBeenCalledOnce();

    expect(execution.openDrawer)
      .toHaveBeenCalledWith('contact-identities', id);
  });

  it('does not prompt when there are no unsaved edits', () => {
    const execution = setup();

    executeRestrictionNavigation(
      request('drawer', 'tour'), execution
    );

    expect(execution.confirmDiscard).not.toHaveBeenCalled();
  });

  it('forwards workspace navigation with engagement context', () => {
    const execution = setup();

    executeRestrictionNavigation(
      request('workspace', 'Leases'), execution
    );

    expect(execution.openWorkspace)
      .toHaveBeenCalledWith('Leases', id, undefined);
  });

  it('preserves provider reconciliation focus', () => {
    const execution = setup();

    executeRestrictionNavigation({
      ...request('workspace', 'Pipeline'),
      focus: 'provider'
    }, execution);

    expect(execution.openWorkspace)
      .toHaveBeenCalledWith('Pipeline', id, 'provider');
  });

  it('does not navigate to an invented workspace', () => {
    const execution = setup();

    expect(executeRestrictionNavigation(
      request('workspace', 'Tasks'), execution
    )).toBe(false);

    expect(execution.closeDrawer).not.toHaveBeenCalled();
  });

  it('does not execute unknown drawer actions', () => {
    const execution = setup();

    expect(executeRestrictionNavigation(
      request('drawer', 'delete'), execution
    )).toBe(false);

    expect(execution.openDrawer).not.toHaveBeenCalled();
  });

  it('rejects invalid engagement references', () => {
    const execution = setup();

    expect(executeRestrictionNavigation({
      ...request('drawer', 'tour'),
      engagementId: 'invalid'
    }, execution)).toBe(false);
  });

  it('preserves the current editor for contextual review', () => {
    const execution = setup();
    execution.dirty.mockReturnValue(true);

    expect(executeRestrictionNavigation(
      request('review', 'related-records'), execution
    )).toBe(true);

    expect(execution.review).toHaveBeenCalledWith(id);
    expect(execution.closeDrawer).not.toHaveBeenCalled();
    expect(execution.confirmDiscard).not.toHaveBeenCalled();
  });

  it('blocks refresh while an operation is in progress', () => {
    const execution = setup();
    execution.busy.mockReturnValue(true);

    expect(executeRestrictionNavigation(
      request('refresh', 'current'), execution
    )).toBe(false);

    expect(execution.refresh).not.toHaveBeenCalled();
  });

  it('requires confirmation before refreshing unsaved work', () => {
    const execution = setup();
    execution.dirty.mockReturnValue(true);
    execution.confirmDiscard.mockReturnValue(false);

    expect(executeRestrictionNavigation(
      request('refresh', 'current'), execution
    )).toBe(false);

    expect(execution.refresh).not.toHaveBeenCalled();
  });

  it('executes an approved refresh', () => {
    const execution = setup();

    expect(executeRestrictionNavigation(
      request('refresh', 'current'), execution
    )).toBe(true);

    expect(execution.refresh).toHaveBeenCalledOnce();
  });

  it('rejects malformed refresh destinations', () => {
    const execution = setup();

    expect(executeRestrictionNavigation(
      request('refresh', 'all'), execution
    )).toBe(false);
  });
});
