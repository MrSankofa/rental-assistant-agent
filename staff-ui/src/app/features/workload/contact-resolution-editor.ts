import {
  Component,
  computed,
  effect,
  inject,
  input,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';

import { CrmStore } from '../../core/crm-store';
import { WorkspaceActions } from '../../core/workspace-actions';
import { formatDetroitTime } from '../../core/appointment-time';

import {
  ContactResolutionInspection,
  eligibleContactResolution,
  contactDisposition,
  presetReturnDate,
  deferredReturnTime
} from '../../core/workload-policy';

@Component({
  selector: 'crm-contact-resolution-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    @if (loading()) {
      <p>Loading outstanding work...</p>
    }

    @if (state(); as record) {
      <div class="record-summary">
        <strong>Contact captured</strong>
        <small>Rental history will be retained.</small>
      </div>

      @if (deferred()) {
        <div class="notice">
          Deferred until
          {{ formatTime(record.deferredUntil || undefined) }}
        </div>
      }

      <h3>Outstanding work</h3>

      @for (task of record.tasks; track task.id) {
        <article class="appointment-record">
          <div>
            <strong>{{ task.summary }}</strong>
            <small>{{ task.status }}</small>

            @if (task.deliveryStatus) {
              <small>Delivery: {{ task.deliveryStatus }}</small>
            }
          </div>

          @if (task.resolvable) {
            <span class="status-chip">Eligible</span>
          } @else {
            <span class="status-chip">Protected</span>
          }
        </article>
      } @empty {
        <p class="muted">
          No generated task is required to record
          your contact attempt.
        </p>
      }

      @if (!eligible() && !deferred()) {
        <p class="warning">
          Protected work must be reconciled before
          completing this disposition.
          No records will be changed.
        </p>
      }

      <div class="inspector-form">

        @if (!deferred()) {
          <label>Contact task outcome
            <select [ngModel]="action()"
                    (ngModelChange)="setAction($event)">
              <option value="complete">Complete task</option>
              <option value="cancel">Cancel task</option>
            </select>
          </label>

          @if (action() === 'complete') {
            <label>Prospect disposition
              <select [ngModel]="disposition()"
                      (ngModelChange)="setDisposition($event)">
                <option value="defer">
                  Temporarily remove from pipeline
                </option>
                <option value="archive">
                  Archive indefinitely
                </option>
              </select>
            </label>
          }

          @if (effectiveDisposition() === 'defer') {
            <label>Return to active workload
              <select [ngModel]="period()"
                      (ngModelChange)="setPeriod($event)">
                <option value="3">In 3 days</option>
                <option value="5">In 5 days</option>
                <option value="7">In 7 days</option>
                <option value="custom">Custom date and time</option>
              </select>
            </label>

            <label>Return date
              <input type="date"
                     [ngModel]="date()"
                     (ngModelChange)="date.set($event);
                       confirmed.set(false)">
            </label>

            <label>Detroit local time
              <input type="time"
                     [ngModel]="time()"
                     (ngModelChange)="time.set($event);
                       confirmed.set(false)">
            </label>

            <p class="muted">
              The prospect will return to your active
              workload when the selected time arrives.
              Their rental milestone remains unchanged.
            </p>
          } @else {
            <p class="muted">
              The prospect will leave the active pipeline.
              You can restore the inquiry manually.
              Existing prospect sessions will be revoked.
            </p>
          }
        }

        <label>Reason or contact notes
          <textarea maxlength="300"
                    [ngModel]="reason()"
                    (ngModelChange)="reason.set($event);
                      confirmed.set(false)">
          </textarea>
        </label>

        <label class="checkbox-label">
          <input type="checkbox"
                 [ngModel]="confirmed()"
                 (ngModelChange)="confirmed.set($event)">
          I confirm this operation.
        </label>

        <button type="button"
                class="primary"
                [disabled]="!canSave()"
                (click)="save()">
          {{ submitLabel() }}
        </button>

        <button type="button"
                [disabled]="loading() || store.loading()"
                (click)="load(engagementId())">
          Refresh outstanding work
        </button>

        <small>No messages are sent by this operation.</small>
      </div>
    }
  `
})
export class ContactResolutionEditor {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);

  readonly engagementId = input.required<string>();

  readonly state =
    signal<ContactResolutionInspection | null>(null);

  readonly error = signal('');
  readonly loading = signal(false);
  readonly confirmed = signal(false);

  readonly action = signal<'complete' | 'cancel'>('complete');

  readonly disposition =
    signal<'defer' | 'archive'>('defer');

  readonly period = signal('5');
  readonly date = signal(presetReturnDate(5));
  readonly time = signal('09:00');
  readonly reason = signal('');

  readonly formatTime = formatDetroitTime;

  private sequence = 0;

  readonly effectiveDisposition = computed(() =>
    contactDisposition(this.action(), this.disposition())
  );

  readonly eligible = computed(() =>
    eligibleContactResolution(this.state())
  );

  readonly deferred = computed(() => {
    const value = Date.parse(
      this.state()?.deferredUntil || ''
    );

    return Number.isFinite(value) && value > Date.now();
  });

  constructor() {
    effect(() => {
      const id = this.engagementId();
      void this.load(id);
    });
  }

  hasUnsavedChanges(): boolean {
    return this.reason().trim().length > 0 ||
      this.confirmed();
  }

  setAction(value: 'complete' | 'cancel'): void {
    this.action.set(value);
    this.confirmed.set(false);
  }

  setDisposition(value: 'defer' | 'archive'): void {
    this.disposition.set(value);
    this.confirmed.set(false);
  }

  setPeriod(value: string): void {
    this.period.set(value);
    this.confirmed.set(false);

    if (value !== 'custom') {
      this.date.set(presetReturnDate(Number(value)));
      this.time.set('09:00');
    }
  }

  canSave(): boolean {
    return !!this.state() &&
      this.confirmed() &&
      this.reason().trim().length >= 3 &&
      this.reason().length <= 300 &&
      !this.loading() &&
      !this.store.loading() &&
      this.store.dashboard()?.workloadActionsEnabled === true &&
      (this.deferred() || this.eligible());
  }

  submitLabel(): string {
    if (this.deferred()) return 'Return now';

    if (this.action() === 'cancel') {
      return 'Cancel task and archive';
    }

    return this.effectiveDisposition() === 'defer'
      ? 'Complete task and defer'
      : 'Complete task and archive';
  }

  async load(id: string): Promise<void> {
    const sequence = ++this.sequence;

    this.loading.set(true);
    this.state.set(null);
    this.confirmed.set(false);
    this.reason.set('');
    this.error.set('');

    try {
      if (!this.store.dashboard()?.workloadActionsEnabled) {
        throw Error('Workload actions are not enabled.');
      }

      const result = await this.store.api
        .get<ContactResolutionInspection>(
          this.store.api.prospectUrl(id) +
          '/contact-resolution'
        );

      if (sequence !== this.sequence) return;

      if (result.engagementId !== id) {
        throw Error('Prospect selection mismatch.');
      }

      this.state.set(result);
    } catch (error) {
      if (sequence === this.sequence) {
        this.error.set(this.store.api.errorMessage(error));
      }
    } finally {
      if (sequence === this.sequence) {
        this.loading.set(false);
      }
    }
  }

  async save(): Promise<void> {
    const record = this.state();

    if (!record || !this.canSave() ||
        record.engagementId !== this.engagementId()) {
      return;
    }

    this.error.set('');

    try {
      const returning = this.deferred();
      const disposition = this.effectiveDisposition();

      const common = {
        confirmed: true,
        reason: this.reason().trim(),
        expectedVersion: record.version
      };

      const body = returning
        ? common
        : {
            ...common,
            action: this.action(),
            disposition,
            tasks: record.tasks
              .filter(task => task.resolvable)
              .map(task => ({
                id: task.id,
                expectedVersion: task.version
              })),
            ...(disposition === 'defer'
              ? {
                  deferredUntil: deferredReturnTime(
                    this.date(), this.time()
                  )
                }
              : {})
          };

      const saved = await this.store.mutate(
        this.store.api.prospectUrl(record.engagementId) +
          (returning
            ? '/return-deferred'
            : '/contact-resolution'),
        body,
        returning
          ? 'Prospect returned to active workload.'
          : disposition === 'defer'
            ? 'Contact work resolved. Prospect deferred.'
            : 'Contact work resolved. Prospect archived.'
      );

      if (saved) {
        this.confirmed.set(false);
        this.reason.set('');
        this.actions.close();
      } else {
        this.confirmed.set(false);
        this.error.set(this.store.error());
      }
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    }
  }
}
