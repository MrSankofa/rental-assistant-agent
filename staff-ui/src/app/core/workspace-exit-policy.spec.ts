import { describe, expect, it, vi } from 'vitest';

import {
  allowWorkspaceExit
} from './workspace-exit-policy';

describe('Standalone workspace exit protection', () => {
  it('allows clean idle workspaces to close', () => {
    const confirm = vi.fn(() => false);

    expect(allowWorkspaceExit({
      busy: false, dirty: false
    }, confirm)).toBe(true);

    expect(confirm).not.toHaveBeenCalled();
  });

  it('blocks an in-flight operation', () => {
    expect(allowWorkspaceExit({
      busy: true, dirty: false
    }, () => true)).toBe(false);
  });

  it('does not prompt during an in-flight operation', () => {
    const confirm = vi.fn(() => true);

    expect(allowWorkspaceExit({
      busy: true, dirty: true
    }, confirm)).toBe(false);

    expect(confirm).not.toHaveBeenCalled();
  });

  it('preserves unsaved edits when confirmation is declined', () => {
    expect(allowWorkspaceExit({
      busy: false, dirty: true
    }, () => false)).toBe(false);
  });

  it('allows explicitly confirmed discard', () => {
    const confirm = vi.fn(() => true);

    expect(allowWorkspaceExit({
      busy: false, dirty: true
    }, confirm)).toBe(true);

    expect(confirm).toHaveBeenCalledOnce();
  });
});
