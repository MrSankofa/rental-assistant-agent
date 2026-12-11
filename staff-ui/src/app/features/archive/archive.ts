import {
  Component,
  computed,
  effect,
  untracked,
  inject,
  signal
} from '@angular/core';

import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RestrictionReview } from '../../shared/restriction-review';

import { WorkspaceActions } from '../../core/workspace-actions';
import { WorkspaceNavigation } from '../../core/workspace-navigation';
import { RestrictionNavigationRequest } from '../../core/restriction-navigation';
import { executeRestrictionNavigation } from '../../core/restriction-navigation-executor';
import { CrmStore } from '../../core/crm-store';

import {
  archiveAvailable,
  archiveCanSave,
  resolutionRequestFields
} from '../../core/lifecycle-resolution-policy';

import {
  Prospect,
  ArchiveInspection,
  ArchivedProspect,
  propertyLabel
} from '../../core/models';

import { formatDetroitTime }
  from '../../core/appointment-time';

import { StatusChip } from '../../shared/status-chip';

@Component({
  selector: 'crm-archive',
  standalone: true,
  imports: [CommonModule, FormsModule, StatusChip, RestrictionReview],
  template: `
    <nav class="tabs">
      <button [class.active]="mode() === 'active'"
              (click)="changeMode('active')">
        Active ({{ store.prospects().length }})
      </button>
      @if (store.dashboard()?.workloadActionsEnabled ||
           store.deferredProspects().length) {
        <button [class.active]="mode() === 'deferred'"
                (click)="changeMode('deferred')">
          Deferred ({{ store.deferredProspects().length }})
        </button>
      }

      <button [class.active]="mode() === 'archived'"
              (click)="changeMode('archived')">
        Archived
      </button>
    </nav>

    <div class="split-workspace">
      <section class="surface">
        <input class="full-search"
               type="search"
               placeholder="Search prospects"
               [ngModel]="search()"
               (ngModelChange)="search.set($event)">

        @if (mode() === 'active') {
          @for (p of filtered(); track p.id) {
            <button class="record-list-item"
                    (click)="inspect(p)">
              <span>
                <strong>{{ p.contact?.name }}</strong>
                <small>{{ propertyLabel(p.property) }}</small>
              </span>
              <crm-status [stage]="p.stage"/>
            </button>
          }
        } @else if (mode() === 'deferred') {
          @for (p of filteredDeferred(); track p.id) {
            <button class="record-list-item"
                    (click)="inspect(p)">
              <span>
                <strong>{{ p.contact?.name }}</strong>
                <small>
                  Returns {{ formatTime(p.deferredUntil || undefined) }}
                </small>
              </span>
              <crm-status [stage]="p.stage"/>
            </button>
          } @empty {
            <p class="empty">No deferred inquiries.</p>
          }
        } @else {
          @for (p of filteredArchived(); track p.engagementId) {
            <button class="record-list-item"
                    (click)="selectArchived(p)">
              <span>
                <strong>{{ p.name }}</strong>
                <small>{{ p.archiveReason }}</small>
              </span>
            </button>
          } @empty {
            <p class="empty">No archived records loaded.</p>
          }
        }
      </section>

      <section class="surface inspector-form">

        @if (error()) {
          <p class="error">{{ error() }}</p>
        }

        @if (selected(); as p) {
          <h2>{{ p.contact?.name }}</h2>
          <crm-status [stage]="p.stage"/>

          @if (store.dashboard()?.workloadActionsEnabled &&
               (mode() === 'deferred' ||
                ['CONTACT_CAPTURED', 'TOUR_OFFERED',
                 'TOUR_COMPLETED', 'TOUR_CANCELLED', 'NO_SHOW']
                 .includes(p.stage))) {
            <button type="button"
                    class="primary"
                    (click)="actions.open('workload',p.id)">
              {{ mode() === 'deferred'
                ? 'Return now or change return date'
                : 'Manage workload' }}
            </button>
          }

          @if (store.dashboard()?.workloadActionsEnabled &&
               mode() !== 'deferred' &&
               p.stage === 'CONTACT_CAPTURED') {
            <button type="button"
                    class="primary"
                    (click)="actions.open('contact-resolution',p.id)">
              {{ mode() === 'deferred'
                ? 'Return now'
                : 'Resolve contact work' }}
            </button>
          }

          @if (mode() !== 'deferred' &&
               inspection(); as result) {
            @if (result.canArchive) {
              <h3>Eligible for archive</h3>
              <p>Contact and rental history will be retained.</p>
            } @else if (archiveEligible()) {
              <h3>Archive and resolve routine work</h3>

              <p>
                Preserve this rental milestone and cancel
                the obsolete routine tasks listed below.
              </p>

              @for (task of result.resolvableTasks || []; track task.id) {
                <article class="appointment-record">
                  <div>
                    <strong>{{ task.summary }}</strong>
                    <small>{{ task.status }}</small>
                  </div>
                  <span class="status-chip">Eligible</span>
                </article>
              }

              <label class="checkbox-label">
                <input type="checkbox"
                       [ngModel]="resolveConfirmed()"
                       (ngModelChange)="resolveConfirmed.set($event);
                         confirmed.set(false)">
                I authorize cancellation of all listed routine tasks.
              </label>
            } @else {
              <div class="warning">
                Cannot archive yet:
                {{ result.blockers.length }} restrictions
              </div>

              @for (task of result.protectedTasks || []; track task.id) {
                <article class="archive-blocker">
                  <strong>{{ task.summary }}</strong>
                  <p>Protected work: {{ task.status }}</p>
                  @if (task.deliveryStatus) {
                    <p>Delivery: {{ task.deliveryStatus }}</p>
                  }
                </article>
              }

              @for (reason of result.blockers; track reason) {
                <article class="archive-blocker">
                  <strong>{{ reason }}</strong>
                  <p>{{ guidance(reason) }}</p>
                  <crm-restriction-review
                    [engagementId]="p.id"
                    [stage]="p.stage"
                    [restriction]="reason"
                    [standalone]="true"
                    [localRefresh]="true"
                    (refreshRequested)="refreshRestriction()"
                    (resolutionRequested)="resolveRestriction($event)"/>

                </article>
              }
            }
          }
        }

        @if (archivedSelection(); as p) {
          <h2>{{ p.name }}</h2>
          <p>{{ p.archiveReason }}</p>
          @if (p.superseded) {
            <p>Protected historical inquiry.</p>
          } @else {
            <section class="deletion-review">
              <h3>Permanent deletion</h3>

              <p class="muted">
                Preview related records and restrictions.
                Permanent deletion cannot be undone.
              </p>

              <button class="danger-outline"
                      [disabled]="deletionBusy() || store.loading()"
                      (click)="previewDeletion()">
                Review deletion safeguards
              </button>

              @if (deletionPreview(); as preview) {
                @for (blocker of preview.blockers; track blocker) {
                  <p class="warning">{{ blocker }}</p>
                  <crm-restriction-review
                    [engagementId]="p.engagementId"
                    [stage]="p.stage"
                    [restriction]="blocker"
                    [standalone]="true"
                    [localRefresh]="true"
                    (refreshRequested)="refreshRestriction()"
                    (resolutionRequested)="resolveRestriction($event)"/>
                }

                @if (preview.executionEnabled && preview.email) {
                  <p><strong>{{ preview.email }}</strong></p>

                  @for (row of deletionCounts(); track row.key) {
                    <div class="deletion-count">
                      <span>{{ row.key }}</span>
                      <strong>{{ row.value }}</strong>
                    </div>
                  }

                  @if (preview.retainedBookings?.length) {
                    <p class="warning">
                      Cancelled external bookings retain detached
                      replay-prevention markers.
                    </p>
                  }

                  <p>Audit history is retained.</p>

                  <label>
                    Type DELETE PROSPECT
                    <input [ngModel]="deletionText()"
                           (ngModelChange)="deletionText.set($event)">
                  </label>

                  <label class="checkbox-label">
                    <input type="checkbox"
                           [ngModel]="deletionConfirmed()"
                           (ngModelChange)="deletionConfirmed.set($event)">
                    I confirm permanent deletion of this prospect.
                  </label>

                  <button class="danger-button"
                          [disabled]="deletionText() !== 'DELETE PROSPECT'
                            || !deletionConfirmed() || deletionBusy()
                            || store.loading()"
                          (click)="deleteProspect()">
                    Permanently delete prospect
                  </button>
                }
              }
            </section>
          }
        }

        @if ((mode() === 'active' &&
              archiveEligible()) ||
             (archivedSelection() && !archivedSelection()?.superseded)) {
          <label>Reason
            <textarea maxlength="300"
                      [ngModel]="reason()"
                      (ngModelChange)="reason.set($event)"></textarea>
          </label>

          <label class="checkbox-label">
            <input type="checkbox"
                   [ngModel]="confirmed()"
                   (ngModelChange)="confirmed.set($event)">
            I confirm this operation.
          </label>

          <button class="primary"
                  [disabled]="!confirmed() ||
                   reason().trim().length < 3 ||
                   reason().length > 300 ||
                   (mode() === 'active' && !archiveOperationEligible()) ||
                   store.loading()"
                  (click)="save()">
            {{ mode() === 'active'
              ? inspection()?.canArchive
                ? 'Archive prospect'
                : 'Resolve tasks and archive'
              : 'Restore prospect' }}
          </button>
        }
      </section>
    </div>
  `
})
export class Archive {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);
  readonly navigation = inject(WorkspaceNavigation);

  private navigationSequence = 0;

  hasUnsavedChanges(): boolean {
    return !!(this.reason().trim() || this.confirmed() ||
      this.resolveConfirmed() || this.deletionText() || this.deletionConfirmed());
  }

  navigationBusy(): boolean {
    return this.store.loading() || this.deletionBusy() || this.inspectionBusy()>0;
  }

  private readonly inspectionBusy = signal(0);

  async refreshRestriction(): Promise<void> {
    if (this.navigationBusy() || this.actions.current()) return;
    if (this.hasUnsavedChanges() && !window.confirm('Discard unsaved archive changes?')) return;
    const active = this.selected();
    if (active) { await this.inspect(active); return; }
    if (this.archivedSelection()) await this.previewDeletion();
  }

  resolveRestriction(request: RestrictionNavigationRequest): void {
    const id = this.selected()?.id ?? this.archivedSelection()?.engagementId;
    if (id !== request.engagementId || this.actions.current()) return;
    // Reopening Archive would repeat the same inspection instead of resolving it.
    if (request.kind === 'workspace' && request.destination === 'Archive') {
      void this.refreshRestriction(); return;
    }
    executeRestrictionNavigation(request, {
      busy: () => this.navigationBusy(),
      dirty: () => this.hasUnsavedChanges(),
      confirmDiscard: () => window.confirm('Discard unsaved archive changes?'),
      closeDrawer: () => {
        this.reason.set(''); this.confirmed.set(false);
        this.resolveConfirmed.set(false); this.clearDeletion();
      },
      openDrawer: (action, id) => this.actions.open(action, id),
      openWorkspace: (workspace, id, focus) => this.navigation.open(workspace, id, focus),
      refresh: () => { void this.refreshRestriction(); },
      review: () => {}
    });
  }

  async inspectNavigation(engagementId: string): Promise<void> {
    const sequence = ++this.navigationSequence;

    const active = this.store.prospects().find(
      prospect => prospect.id === engagementId
    );

    const deferred = this.store.deferredProspects().find(
      prospect => prospect.id === engagementId
    );

    this.search.set('');

    if (active || deferred) {
      await this.changeMode(active ? 'active' : 'deferred');

      if (sequence !== this.navigationSequence) return;

      await this.inspect((active || deferred)!);
      return;
    }

    await this.changeMode('archived');

    if (sequence !== this.navigationSequence ||
        this.navigation.request()?.engagementId !== engagementId ||
        this.navigation.request()?.workspace !== 'Archive' ||
        this.mode() !== 'archived') return;

    const archived = this.archived().find(
      prospect => prospect.engagementId === engagementId
    );

    if (archived) {
      this.selectArchived(archived);
    } else if (!this.error()) {
      this.error.set(
        'The requested prospect was not found in loaded archive records.'
      );
    }
  }

  isLifecycleRestriction(reason: string): boolean {
    return /lifecycle|application|lease/i.test(reason);
  }

  isAppointmentRestriction(reason: string): boolean {
    return /appointment|tour|booking/i.test(reason);
  }
  readonly propertyLabel = propertyLabel;
  readonly formatTime = formatDetroitTime;

  isTaskRestriction(reason: string): boolean {
    return /task|delivery/i.test(reason);
  }

  constructor() {
    effect(() => {
      const request = this.navigation.request();

      if (request?.workspace !== 'Archive') return;

      untracked(() => {
        void this.inspectNavigation(request.engagementId);
      });
    });

    effect(() => {
      const dashboard = this.store.dashboard();

      if (!dashboard) return;

      untracked(() => {
        const selected = this.selected();

        if (!selected) return;

        const rows = this.mode() === 'deferred'
          ? this.store.deferredProspects()
          : this.store.prospects();

        const current = rows.find(p => p.id === selected.id);

        if (!current) {
          this.reset();
          return;
        }

        if (!this.actions.current() && !this.hasUnsavedChanges() && !this.navigationBusy()) {
          void this.inspect(current);
        }
      });
    });
  }

  readonly mode = signal('active');
  readonly search = signal('');
  readonly error = signal('');
  readonly reason = signal('');
  readonly confirmed = signal(false);

  readonly selected = signal<Prospect | null>(null);
  readonly inspection = signal<ArchiveInspection | null>(null);

  readonly resolveConfirmed = signal(false);

  readonly archiveEligible = computed(() =>
    archiveAvailable(this.inspection())
  );

  readonly archiveOperationEligible = computed(() =>
    archiveCanSave(
      this.inspection(),
      this.resolveConfirmed()
    )
  );

  readonly archived = signal<ArchivedProspect[]>([]);
  readonly archivedSelection = signal<ArchivedProspect | null>(null);

  readonly filteredArchived = computed(() =>
    this.archived().filter(p =>
      [p.name,p.archiveReason,p.stage]
        .join(' ').toLowerCase()
        .includes(this.search().toLowerCase())
    )
  );

  readonly filteredDeferred = computed(() =>
    this.store.deferredProspects().filter(p =>
      (p.contact?.name ?? '').toLowerCase()
        .includes(this.search().toLowerCase())
    )
  );

  readonly filtered = computed(() =>
    this.store.prospects().filter(p =>
      (p.contact?.name ?? '').toLowerCase()
        .includes(this.search().toLowerCase())
    )
  );

  readonly deletionBusy = signal(false);

  readonly deletionPreview = signal<{
    executionEnabled: boolean;
    blockers: string[];
    counts: Record<string, number>;
    retainedBookings?: unknown[];
    email?: string;
    fingerprint: string;
  } | null>(null);

  readonly deletionText = signal('');
  readonly deletionConfirmed = signal(false);

  readonly deletionCounts = computed(() =>
    Object.entries(this.deletionPreview()?.counts ?? {})
      .map(([key,value]) => ({ key,value }))
  );

  clearDeletion(): void {
    this.deletionPreview.set(null);
    this.deletionText.set('');
    this.deletionConfirmed.set(false);
  }

  async previewDeletion(): Promise<void> {
    const record = this.archivedSelection();

    if (!record || record.superseded ||
        this.deletionBusy() ||
        !this.store.dashboard()?.prospectArchiveEnabled) return;

    const sequence = this.sequence;

    this.clearDeletion();
    this.deletionBusy.set(true);
    this.error.set('');

    try {
      const preview = await this.store.api.get<{
        executionEnabled: boolean;
        blockers: string[];
        counts: Record<string, number>;
        retainedBookings?: unknown[];
        email?: string;
        fingerprint: string;
      }>(
        this.store.api.prospectUrl(record.engagementId) +
        '/delete-test'
      );

      if (sequence !== this.sequence) return;

      this.deletionPreview.set(preview);
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.deletionBusy.set(false);
    }
  }

  async deleteProspect(): Promise<void> {
    const record = this.archivedSelection();
    const preview = this.deletionPreview();

    if (!record || record.superseded ||
        !preview?.executionEnabled || !preview.email ||
        !preview.fingerprint ||
        !this.deletionConfirmed() ||
        this.deletionText() !== 'DELETE PROSPECT' ||
        this.deletionBusy() || this.store.loading() ||
        !this.store.dashboard()?.prospectArchiveEnabled) return;

    if (!window.confirm(
      'Permanently delete ' + record.name +
      ' (' + preview.email + ')? This cannot be undone.'
    )) return;

    this.deletionBusy.set(true);

    try {
      const saved = await this.store.mutate(
        this.store.api.prospectUrl(record.engagementId) +
        '/delete-test',
        {
          confirmed: true,
          permanentDeletionConfirmed: true,
          email: preview.email,
          confirmationText: this.deletionText(),
          fingerprint: preview.fingerprint
        },
        'Prospect permanently deleted. Audit history retained.'
      );

      this.clearDeletion();

      if (saved) await this.changeMode('archived');
    } finally {
      this.deletionBusy.set(false);
    }
  }

  private sequence = 0;

  reset(): void {
    this.clearDeletion();
    this.sequence++;
    this.selected.set(null);
    this.inspection.set(null);
    this.resolveConfirmed.set(false);
    this.archivedSelection.set(null);
    this.confirmed.set(false);
    this.reason.set('');
    this.error.set('');
  }

  async inspect(p: Prospect): Promise<void> {
    this.reset();

    const sequence = this.sequence;

    this.selected.set(p);

    if (this.mode() === 'deferred') return;

    this.inspectionBusy.update(n=>n+1);
    try {
      const result =
        await this.store.api.archiveInspection(p.id);

      if (sequence === this.sequence) {
        this.inspection.set(result);
      }
    } catch (error) {
      if (sequence === this.sequence) {
        this.error.set(this.store.api.errorMessage(error));
      }
    } finally {
      this.inspectionBusy.update(n=>n-1);
    }
  }

  async changeMode(mode: string): Promise<void> {
    this.reset();
    this.mode.set(mode);

    if (mode === 'archived') {
      try {
        const data = await this.store.api.archived();
        this.archived.set(data.records);
      } catch (error) {
        this.error.set(this.store.api.errorMessage(error));
      }
    }
  }

  selectArchived(p: ArchivedProspect): void {
    this.reset();
    this.archivedSelection.set(p);
  }

  guidance(reason: string): string {
    if (/appointment|tour|booking/i.test(reason)) {
      return 'Review the original booking and record its actual outcome or cancellation. Do not create duplicate appointments.';
    }

    if (/lifecycle/i.test(reason)) {
      return 'Review the current rental milestone. Record only verified events or use an eligible closure workflow.';
    }

    if (/application|lease/i.test(reason)) {
      return 'Review the associated application or lease dependency. Do not approve or complete a record just to enable archiving.';
    }

    return 'Review the protected dependency before attempting this operation.';
  }

  async save(): Promise<void> {
    const record = this.mode() === 'active'
      ? this.inspection()
      : this.archivedSelection();

    if (!record || !this.confirmed() ||
        this.reason().trim().length < 3) return;

    if (this.store.loading() ||
        this.reason().length>300 ||
        !this.store.dashboard()?.prospectArchiveEnabled) return;

    if (this.mode() === 'active' &&
        !this.archiveOperationEligible()) return;

    if (this.archivedSelection()?.superseded) return;

    let resolution:Record<string,unknown>={};

    const inspection=this.inspection();

    if(this.mode()==='active' &&
       inspection &&
       !inspection.canArchive){

      try{
        resolution=resolutionRequestFields(
          inspection,this.resolveConfirmed()
        );
      }catch(error){
        this.error.set(this.store.api.errorMessage(error));
        return;
      }

      if(!window.confirm(
        'Archive this prospect and cancel the listed routine tasks?'
      )) return;
    }

    const saved = await this.store.mutate(
      this.store.api.prospectUrl(record.engagementId)
        + '/archive',
      {
        action: this.mode() === 'active'
          ? 'archive' : 'restore',
        reason: this.reason(),
        confirmed: true,
        expectedVersion: record.version,
        ...resolution
      },
      'Archive operation completed.'
    );

    if (saved) {
      await this.changeMode(this.mode());
    }else{
      this.confirmed.set(false);
      this.resolveConfirmed.set(false);
      this.error.set(this.store.error());
    }
  }
}
