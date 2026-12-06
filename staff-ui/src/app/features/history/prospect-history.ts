import {
  Component,
  effect,
  inject,
  input,
  signal
} from '@angular/core';

import { CrmStore } from '../../core/crm-store';

import {
  formatDetroitTime
} from '../../core/appointment-time';

interface ProspectHistoryRecord {
  engagementId: string;
  coverage: string;
  activity: {
    type: string;
    label: string;
    at: string;
  }[];
  appointments: {
    id: string;
    provider: string;
    status: string;
    startsAt: string | null;
  }[];
  communications: {
    id: string;
    type: string;
    summary: string;
    status: string;
    deliveryStatus: string;
    dueAt: string | null;
  }[];
}

@Component({
  selector: 'crm-prospect-history',
  standalone: true,
  template: `
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }

    @if (history(); as record) {
      @if (record.coverage === 'partial') {
        <p class="warning">
          History scan limit reached.
          Additional records may exist.
        </p>
      }

      @if (mode() === 'activity') {
        <div class="timeline">
          @for (item of record.activity; track $index) {
            <article>
              <span class="timeline-dot"></span>
              <div>
                <strong>{{ item.label }}</strong>
                <small>{{ time(item.at) }}</small>
              </div>
            </article>
          } @empty {
            <p class="muted">No recorded events available.</p>
          }
        </div>

        <h3 class="section-title">Appointments</h3>

        @for (booking of record.appointments; track booking.id) {
          <article class="appointment-record">
            <div>
              <strong>{{ time(booking.startsAt) }}</strong>
              <small>{{ booking.provider }}</small>
            </div>
            <span class="status-chip">{{ booking.status }}</span>
          </article>
        } @empty {
          <p class="muted">No appointment records returned.</p>
        }
      }

      @if (mode() === 'messages') {
        <h3 class="section-title">Communication records</h3>

        @for (message of record.communications; track message.id) {
          <article class="communication-record">
            <strong>{{ message.summary || message.type }}</strong>
            <small>Task: {{ message.status }}</small>
            <small>Delivery: {{ message.deliveryStatus }}</small>

            @if (message.dueAt) {
              <small>Due: {{ time(message.dueAt) }}</small>
            }
          </article>
        } @empty {
          <p class="muted">No communication tasks returned.</p>
        }

        <small>
          These are recorded CRM communication tasks,
          not a complete transcript of external conversations.
        </small>
      }
    } @else if (!error()) {
      <p class="muted">Loading prospect history...</p>
    }
  `
})
export class ProspectHistory {
  readonly store = inject(CrmStore);

  readonly engagementId = input.required<string>();
  readonly mode = input('activity');

  readonly history = signal<ProspectHistoryRecord | null>(null);
  readonly error = signal('');

  private sequence = 0;

  constructor() {
    effect(() => {
      const id = this.engagementId();
      void this.load(id);
    });
  }

  time(value: string | null): string {
    return formatDetroitTime(value ?? undefined);
  }

  async load(id: string): Promise<void> {
    const sequence = ++this.sequence;

    this.history.set(null);
    this.error.set('');

    try {
      const result =
        await this.store.api.get<ProspectHistoryRecord>(
          this.store.api.prospectUrl(id) + '/history'
        );

      if (sequence !== this.sequence) return;

      if (result.engagementId !== id) {
        throw Error('History selection mismatch.');
      }

      this.history.set(result);
    } catch (error) {
      if (sequence === this.sequence) {
        this.error.set(this.store.api.errorMessage(error));
      }
    }
  }
}
