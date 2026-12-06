import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class WorkspaceNavigation {
  readonly request = signal<{
    workspace: string;
    engagementId: string;
  } | null>(null);

  openLeases(engagementId: string): void {
    if (!/^e_[a-f0-9]{40}$/.test(engagementId)) return;

    this.request.set({
      workspace: 'Leases',
      engagementId
    });
  }
}
