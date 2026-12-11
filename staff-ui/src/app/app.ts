import {
  computed, effect, untracked, viewChild
} from '@angular/core';

import {
  allowWorkspaceExit
} from './core/workspace-exit-policy';

import {
  locateWorkspaceProspect,
  workspaceContextLabel
} from './core/workspace-context';
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal
} from '@angular/core';

import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { WorkspaceNavigation } from './core/workspace-navigation';
import { WorkspaceActions } from './core/workspace-actions';
import { ActionDrawer } from './shared/action-drawer';
import { MessageEditor } from './features/messages/message-editor';
import { hasDueDeferral }
  from './core/workload-policy';

import { CrmStore } from './core/crm-store';

import { Pipeline } from './features/pipeline/pipeline';
import { Properties } from './features/properties/properties';
import { Leases } from './features/leases/leases';
import { Archive } from './features/archive/archive';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    Pipeline,
    ActionDrawer,
    MessageEditor,
    Properties,
    Leases,
    Archive
  ],
  templateUrl: './app.html'
})
export class App implements OnInit {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);
  readonly workspaceNavigation = inject(WorkspaceNavigation);
  readonly messageProspect = signal('');

  readonly resolutionContext = computed(() => {
    const request = this.workspaceNavigation.request();

    if (!request ||
        request.workspace !== this.workspace()) {
      return null;
    }

    return {
      ...request,
      ...locateWorkspaceProspect(
        request.engagementId,
        this.store.prospects(),
        this.store.deferredProspects()
      )
    };
  });

  readonly workspaceContextLabel = workspaceContextLabel;

  readonly archiveWorkspace = viewChild(Archive);
  readonly leaseWorkspace = viewChild(Leases);
  readonly pipelineWorkspace = viewChild(Pipeline);
  readonly standaloneMessageEditor = viewChild(MessageEditor);

  canLeaveWorkspace(): boolean {
    const archive = this.archiveWorkspace();
    const leases = this.leaseWorkspace();
    const pipeline = this.pipelineWorkspace();
    const messages = this.standaloneMessageEditor();

    return allowWorkspaceExit({
      busy: !!(
        this.store.loading() ||
        archive?.navigationBusy() ||
        leases?.busy() ||
        pipeline?.reviewBusy() ||
        messages?.busy()
      ),
      dirty: !!(
        archive?.hasUnsavedChanges() ||
        leases?.selected() ||
        pipeline?.activeReview() ||
        pipeline?.activeAssociation() ||
        messages?.hasUnsavedChanges()
      )
    }, () => window.confirm(
      'Leave this workspace and discard the current editing session?'
    ));
  }

  readonly workspace = signal('Pipeline');
  readonly drawerOpen = signal(false);
  readonly recordingConfirmed = signal(false);

  readonly navigation = [
    { name: 'Pipeline', path: 'M3 21V11M9 21V4M15 21V8M21 21V2' },
    { name: 'Tours', path: 'M3 5h18v16H3zM7 2v6M17 2v6M3 11h18' },
    { name: 'Messages', path: 'M3 3h18v14H9l-6 5zM7 8h10M7 12h8' },
    { name: 'Properties', path: 'M3 11 12 3l9 8v10H3zM9 21v-7h6v7' },
    { name: 'Leases', path: 'M5 2h10l4 4v16H5zM9 10h6M9 14h6M9 18h6' },
    { name: 'Archive', path: 'M3 3h18v5H3zM5 8v13h14V8M9 12h6' }
  ];

  readonly descriptions: Record<string, string> = {
    Pipeline: 'Manage prospects from inquiry to lease.',
    Tours: 'Review appointments and upcoming tour actions.',
    Messages: 'Prepare responses and personalized invitations.',
    Properties: 'Manage rental inventory, pricing and availability.',
    Leases: 'Prepare and review authorized lease documents.',
    Archive: 'Manage active, deferred and archived inquiries.'
  };

  prospect = {
    name: '',
    email: '',
    phone: '',
    source: 'Other',
    externalReference: '',
    targetId: 'virginia',
    interest: '',
    notes: ''
  };

  private readonly destroyRef = inject(DestroyRef);

  private workloadRefreshTimer:
    ReturnType<typeof setInterval> | undefined;

  async ngOnInit(): Promise<void> {
    await this.refresh();

    this.workloadRefreshTimer = setInterval(() => {
      if (document.visibilityState !== 'visible' ||
          this.store.loading() ||
          this.actions.current() ||
          this.drawerOpen() ||
          !this.store.dashboard()?.workloadActionsEnabled) {
        return;
      }

      if (hasDueDeferral(this.store.deferredProspects())) {
        void this.store.reload();
      }
    }, 30000);

    this.destroyRef.onDestroy(() => {
      if (this.workloadRefreshTimer !== undefined) {
        clearInterval(this.workloadRefreshTimer);
      }
    });
  }

  async refresh(): Promise<void> {
    await this.store.reload();
    await this.store.loadInventory();
  }

  navigate(name: string): void {
    if (this.store.loading() || this.actions.current() ||
        this.drawerOpen()) return;

    if (name === this.workspace()) return;
    if (!this.canLeaveWorkspace()) return;

    this.workspaceNavigation.clear();
    this.workspace.set(name);

    document.querySelector('.workspace-content')
      ?.scrollTo({ top: 0 });
  }

  async saveProspect(): Promise<void> {
    if (!this.recordingConfirmed() ||
        !this.store.dashboard()?.ownerProspectsEnabled) {
      return;
    }

    const saved = await this.store.mutate(
      '/api/staff/prospects',
      {
        ...this.prospect,
        phone: this.store.dashboard()?.workspace === 'live'
          ? this.prospect.phone : '',
        recordingConfirmed: true
      },
      'Prospect saved. No messages were sent.'
    );

    if (saved) {
      this.drawerOpen.set(false);
      this.recordingConfirmed.set(false);

      this.prospect = {
        name: '',
        email: '',
        phone: '',
        source: 'Other',
        externalReference: '',
        targetId: 'virginia',
        interest: '',
        notes: ''
      };
    }
  }

  async checkFollowups(): Promise<void> {
    if (this.store.dashboard()?.workspace !== 'staging') {
      return;
    }

    if (!window.confirm(
      'Run the configured staff follow-up check?'
    )) return;

    await this.store.mutate(
      '/api/staff/followups/run',
      {},
      'Follow-up check completed.'
    );
  }
  constructor() {

    effect(() => {
      const request=this.workspaceNavigation.request();

      if (!request) return;

      untracked(() => {
        if (!['Pipeline', 'Tours', 'Leases', 'Archive']
          .includes(request.workspace)) return;

        const context = locateWorkspaceProspect(
          request.engagementId,
          this.store.prospects(),
          this.store.deferredProspects()
        );

        this.store.selectedId.set(
          context.prospect?.id ?? null
        );

        this.workspace.set(request.workspace);
      });
    });

  }

}
