import { Injectable, signal } from '@angular/core';

export type WorkspaceAction =
  'tour' | 'message' | 'unit' | 'archive' | 'milestone' | 'planning' | 'contact-resolution' | 'contact-identities' | 'workload';

export interface ActionRequest {
  action: WorkspaceAction;
  engagementId: string;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceActions {
  readonly current = signal<ActionRequest | null>(null);

  open(action: WorkspaceAction, engagementId: string): void {
    if (!/^e_[a-f0-9]{40}$/.test(engagementId)) {
      return;
    }

    this.current.set({ action, engagementId });
  }

  close(): void {
    this.current.set(null);
  }
}
