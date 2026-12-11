import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class WorkspaceNavigation {
  readonly request = signal<{
    workspace: string;
    engagementId: string;
    focus?: 'provider';
  } | null>(null);

  clear(): void {
    this.request.set(null);
  }

  openLeases(engagementId: string): void {
    this.open('Leases', engagementId);
  }

  open(
    workspace: 'Pipeline' | 'Tours' | 'Leases' | 'Archive',
    engagementId: string,
    focus?: 'provider'
  ): void {
    if (!/^e_[a-f0-9]{40}$/.test(engagementId)) return;

    if (!['Pipeline', 'Tours', 'Leases', 'Archive']
      .includes(workspace)) return;

    this.request.set({
      workspace,
      engagementId,
      ...(focus ? { focus } : {})
    });
  }
}
