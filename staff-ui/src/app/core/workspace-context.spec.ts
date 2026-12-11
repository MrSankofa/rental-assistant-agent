import { describe, expect, it } from 'vitest';

import {
  locateWorkspaceProspect,
  workspaceContextLabel
} from './workspace-context';

import type { Prospect } from './models';

const activeId = 'e_' + 'a'.repeat(40);
const deferredId = 'e_' + 'b'.repeat(40);
const archivedId = 'e_' + 'c'.repeat(40);

const active: Prospect = {
  id: activeId,
  property: 'virginia',
  stage: 'CONTACT_CAPTURED'
};

const deferred: Prospect = {
  id: deferredId,
  property: 'ziegler',
  stage: 'TOUR_OFFERED'
};

describe('Workspace prospect context', () => {
  it('identifies an active prospect', () => {
    expect(locateWorkspaceProspect(
      activeId, [active], [deferred]
    )).toEqual({
      lifecycle: 'active',
      prospect: active
    });
  });

  it('identifies a deferred prospect', () => {
    expect(locateWorkspaceProspect(
      deferredId, [active], [deferred]
    )).toEqual({
      lifecycle: 'deferred',
      prospect: deferred
    });
  });

  it('does not assume missing prospects are archived', () => {
    expect(locateWorkspaceProspect(
      archivedId, [active], [deferred]
    )).toEqual({
      lifecycle: 'unknown',
      prospect: null
    });
  });

  it('rejects invalid engagement references', () => {
    expect(locateWorkspaceProspect(
      'invalid', [], []
    ).lifecycle).toBe('unknown');
  });

  it('does not substitute another prospect', () => {
    expect(locateWorkspaceProspect(
      archivedId, [active], [deferred]
    ).prospect).toBeNull();
  });

  it('supports empty workspace records', () => {
    expect(locateWorkspaceProspect(
      activeId, [], []
    ).prospect).toBeNull();
  });

  it('labels active context', () => {
    expect(workspaceContextLabel('active'))
      .toBe('Active prospect');
  });

  it('labels deferred context', () => {
    expect(workspaceContextLabel('deferred'))
      .toBe('Deferred prospect');
  });

  it('does not claim an unknown record is deleted', () => {
    expect(workspaceContextLabel('unknown'))
      .toBe('Prospect not in active or deferred records');
  });
});
