import {
  Component,
  effect,
  inject,
  input,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';

import { CrmStore } from '../../core/crm-store';

import {
  detroitAppointmentTime
} from '../../core/appointment-time';

interface PlanningRecord {
  engagementId: string;
  preferredMoveInDate: string | null;
  staffMilestoneDueAt: string | null;
  version: string;
}

@Component({
  selector: 'crm-planning-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }

    @if (record()) {
      <form class="inspector-form"
            (ngSubmit)="save()">

        <label>Preferred move-in date
          <input type="date"
                 name="moveIn"
                 [(ngModel)]="moveIn"
                 (ngModelChange)="confirmed.set(false)">
        </label>

        <div class="detail-grid">
          <label>Milestone deadline
            <input type="date"
                   name="deadlineDate"
                   [(ngModel)]="deadlineDate"
                   (ngModelChange)="confirmed.set(false)">
          </label>

          <label>Detroit local time
            <input type="time"
                   name="deadlineTime"
                   [(ngModel)]="deadlineTime"
                   (ngModelChange)="confirmed.set(false)">
          </label>
        </div>

        <p class="muted">
          Internal planning only. These dates do not
          reserve a rental, change its availability
          or schedule automated messages.
        </p>


        <button class="primary"
                [disabled]="store.loading()">
          Save planning details
        </button>
      </form>
    } @else {
      <p class="muted">Loading planning details...</p>
    }
  `
})
export class PlanningEditor {
  readonly store = inject(CrmStore);
  readonly engagementId = input.required<string>();

  readonly record = signal<PlanningRecord | null>(null);
  readonly error = signal('');
  readonly confirmed = signal(false);

  moveIn = '';
  deadlineDate = '';
  deadlineTime = '';

  private cleanSnapshot = '';

  snapshot(): string {
    return JSON.stringify([
      this.moveIn,
      this.deadlineDate,
      this.deadlineTime
    ]);
  }

  hasUnsavedChanges(): boolean {
    return !!this.record() &&
      this.snapshot() !== this.cleanSnapshot;
  }

  private sequence = 0;

  constructor() {
    effect(() => {
      const id = this.engagementId();
      void this.load(id);
    });
  }

  async load(id: string): Promise<void> {
    const sequence = ++this.sequence;

    this.record.set(null);
    this.error.set('');
    this.confirmed.set(false);

    try {
      if (!this.store.dashboard()?.planningEnabled) {
        throw Error('Planning tools are unavailable.');
      }

      const row = await this.store.api.get<PlanningRecord>(
        this.store.api.prospectUrl(id) + '/planning'
      );

      if (sequence !== this.sequence) return;

      if (row.engagementId !== id) {
        throw Error('Planning selection mismatch.');
      }

      this.moveIn = row.preferredMoveInDate ?? '';
      this.deadlineDate = '';
      this.deadlineTime = '';

      if (row.staffMilestoneDueAt) {
        const parts = Object.fromEntries(
          new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Detroit',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
          }).formatToParts(
            new Date(row.staffMilestoneDueAt)
          ).map(p => [p.type,p.value])
        );

        this.deadlineDate =
          parts['year'] + '-' +
          parts['month'] + '-' + parts['day'];

        this.deadlineTime =
          parts['hour'] + ':' + parts['minute'];
      }

      this.record.set(row);
      this.cleanSnapshot = this.snapshot();
    } catch (error) {
      if (sequence === this.sequence) {
        this.error.set(
          this.store.api.errorMessage(error)
        );
      }
    }
  }

  async save(): Promise<void> {
    const record = this.record();

    if (!record ||
        record.engagementId !== this.engagementId() ||
        !this.store.dashboard()?.planningEnabled ||
        this.store.loading()) return;

    try {
      if (Boolean(this.deadlineDate) !==
          Boolean(this.deadlineTime)) {
        throw Error('Provide both deadline date and time.');
      }

      const deadline = this.deadlineDate
        ? detroitAppointmentTime(
            this.deadlineDate,
            this.deadlineTime
          ).toISOString()
        : null;

      const saved = await this.store.mutate(
        this.store.api.prospectUrl(record.engagementId)
          + '/planning',
        {
          preferredMoveInDate: this.moveIn || null,
          staffMilestoneDueAt: deadline,
          expectedVersion: record.version,
          confirmed: true
        },
        'Internal planning details saved.'
      );

      this.confirmed.set(false);

      if (saved) await this.load(record.engagementId);
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    }
  }
}
