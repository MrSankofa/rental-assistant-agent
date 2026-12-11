export interface WorkspaceExitState {
  busy: boolean;
  dirty: boolean;
}

export function allowWorkspaceExit(
  state: WorkspaceExitState,
  confirmDiscard: () => boolean
): boolean {
  if (state.busy) return false;
  if (!state.dirty) return true;
  return confirmDiscard() === true;
}
