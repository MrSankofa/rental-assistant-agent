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

import {
  detroitAppointmentTime,
  formatDetroitTime
} from '../../core/appointment-time';

interface Booking {
  id: string;
  provider: string;
  source?: string;
  status: string;
  crmSyncStatus?: string;
  startsAt: string;
  endsAt: string;
}

interface TourState {
  engagementId: string;
  stage: string;
  version: unknown;
  bookings: Booking[];
}

@Component({
  selector: 'crm-tour-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    @if (loading()) {
      <p class="muted">Loading appointment records...</p>
    }

    @if (state(); as record) {
      <div class="record-summary">
        <small>Current rental stage</small>
        <strong>{{ record.stage.replaceAll('_', ' ') }}</strong>
      </div>

      <h3 class="section-title">Appointment history</h3>

      @for (booking of record.bookings; track booking.id) {
        <article class="appointment-record">
          <div>
            <strong>{{ formatTime(booking.startsAt) }}</strong>
            <small>{{ booking.provider === 'manual'
              ? 'Manual appointment' : 'Calendly-managed' }}</small>
            <small>{{ booking.source || '' }}</small>
          </div>
          <span class="status-chip">{{ booking.status }}</span>
        </article>
      } @empty {
        <p class="muted">No appointments recorded.</p>
      }

      @if (actions().length) {
        <h3 class="section-title">Record appointment</h3>

        <form class="inspector-form"
              #tourForm="ngForm"
              (ngSubmit)="save()">

          <label>Appointment action
            <select name="action"
                    [ngModel]="action()"
                    (ngModelChange)="changeAction($event)">
              @for (option of actions(); track option) {
                <option [value]="option">{{ actionLabel(option) }}</option>
              }
            </select>
          </label>

          @if (action() === 'schedule' ||
               action() === 'reschedule' ||
               action() === 'record-completed') {

            <div class="detail-grid">
              <label>Appointment date
                <input type="date"
                       name="date"
                       required
                       [(ngModel)]="date"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <label>Detroit local time
                <input type="time"
                       name="time"
                       required
                       [(ngModel)]="time"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <label>Duration (minutes)
                <input type="number"
                       min="5"
                       max="240"
                       step="1"
                       required
                       name="duration"
                       [(ngModel)]="duration"
                       (ngModelChange)="confirmed.set(false)">
              </label>
            </div>
          }

          @if (action() === 'schedule' ||
               action() === 'record-completed') {
            <label>Appointment source
              <select name="source"
                      [(ngModel)]="source"
                      (ngModelChange)="confirmed.set(false)">
                @for (item of sources; track item) {
                  <option [value]="item">{{ item }}</option>
                }
              </select>
            </label>
          }

          @if (action() === 'schedule' ||
               action() === 'reschedule' ||
               action() === 'record-completed') {
            <small>
              @if (action() === 'record-completed') {
                Enter when the showing actually took place.
                Its end time must not be in the future.
              } @else {
                Choose the current minute or a future
                Detroit appointment time.
              }

              Duration must be between 5 and 240 minutes.
            </small>

            @if (duration < 5 || duration > 240 ||
                 !duration) {
              <p class="warning">
                Enter a valid appointment duration.
              </p>
            }
          }

          <p class="muted">
            This records an appointment or verified outcome.
            It does not reserve Calendly availability or
            send a confirmation message.
          </p>

          @if (requiresOutcomeConfirmation()) {
            <label class="checkbox-label">
              <input type="checkbox"
                     name="confirmed"
                     [ngModel]="confirmed()"
                     (ngModelChange)="confirmed.set($event)">
              I confirm that this outcome actually occurred.
            </label>
          }

          <button class="primary"
                  [disabled]="tourForm.invalid ||
                    (requiresOutcomeConfirmation() && !confirmed()) || loading() || store.loading()">
            {{ (action() === 'complete' ||
                action() === 'record-completed')
              ? 'Record completed tour'
              : action() === 'cancel'
                ? 'Cancel appointment'
                : action() === 'no-show'
                  ? 'Record no-show'
                  : 'Save appointment' }}
          </button>
        </form>
      } @else {
        <p class="warning">
          No eligible manual appointment actions.
          Calendly-managed appointments must be managed
          through Calendly and reconciled normally.
        </p>
      }
    }
  `
})
export class TourEditor {
  readonly store = inject(CrmStore);
  readonly engagementId = input.required<string>();

  readonly state = signal<TourState | null>(null);
  readonly action = signal('');
  readonly error = signal('');
  readonly loading = signal(false);
  readonly confirmed = signal(false);

  readonly formatTime = formatDetroitTime;

  readonly sources = [
    'phone', 'facebook', 'zillow', 'email',
    'sms', 'in-person', 'other'
  ];

  date = '';
  time = '';
  duration = 30;
  source = 'other';

  private sequence = 0;

  private pending:
    { fingerprint: string; requestId: string } | null = null;

  readonly activeBookings = computed(() =>
    (this.state()?.bookings ?? []).filter(
      booking => ['scheduled', 'pending-review']
        .includes(booking.status)
    )
  );

  readonly eligibleManual = computed(() => {
    const active = this.activeBookings();

    if (active.length !== 1) return null;

    const booking = active[0];

    return booking.provider === 'manual' &&
      booking.status === 'scheduled' &&
      booking.crmSyncStatus === 'completed'
      ? booking : null;
  });

  readonly actions = computed(() => {
    const state = this.state();

    if (!state) return [];

    if ([
      'CONTACT_CAPTURED',
      'TOUR_OFFERED',
      'TOUR_CANCELLED',
      'NO_SHOW'
    ].includes(state.stage) &&
      this.activeBookings().length === 0) {
      return ['schedule','record-completed'];
    }

    const manual = this.eligibleManual();

    if (state.stage !== 'TOUR_SCHEDULED' || !manual) {
      return [];
    }

    return Date.parse(manual.endsAt) <= Date.now()
      ? ['reschedule', 'complete', 'cancel', 'no-show']
      : ['reschedule', 'complete', 'cancel'];
  });

  private cleanSnapshot = '';

  requiresOutcomeConfirmation(): boolean {
    return [
      'complete','no-show','record-completed'
    ].includes(this.action());
  }

  snapshot(): string {
    return JSON.stringify([
      this.action(),
      this.date,
      this.time,
      this.duration,
      this.source,
      this.confirmed()
    ]);
  }

  hasUnsavedChanges(): boolean {
    return !!this.state() &&
      this.snapshot() !== this.cleanSnapshot;
  }

  actionLabel(value: string): string {
    return ({
      schedule:'Schedule tour',
      'record-completed':'Record a previous completed tour',
      reschedule:'Update date or time',
      cancel:'Cancel appointment',
      complete:'Record completed tour',
      'no-show':'Record no-show'
    } as Record<string,string>)[value] ?? value;
  }

  constructor() {
    effect(() => {
      const id = this.engagementId();
      void this.load(id);
    });
  }

  async load(id: string): Promise<void> {
    const sequence = ++this.sequence;

    this.state.set(null);
    this.confirmed.set(false);
    this.error.set('');
    this.loading.set(true);

    try {
      if (!this.store.dashboard()?.manualToursEnabled ||
          !this.store.dashboard()?.ownerProspectsEnabled) {
        throw Error('Tour management is not enabled.');
      }

      const result = await this.store.api.get<TourState>(
        this.store.api.prospectUrl(id) + '/tours'
      );

      if (sequence !== this.sequence) return;

      if (result.engagementId !== id) {
        throw Error('Appointment selection mismatch.');
      }

      this.state.set(result);
      this.action.set(this.actions()[0] ?? '');
      this.prefillAppointment();
      this.cleanSnapshot = this.snapshot();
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

  prefillAppointment(): void {
    if(this.action()!=='reschedule') return;

    const booking=this.eligibleManual();

    if(!booking) return;

    const start=new Date(booking.startsAt);
    const end=new Date(booking.endsAt);

    if(!Number.isFinite(start.getTime()) ||
       !Number.isFinite(end.getTime())) return;

    const parts=Object.fromEntries(
      new Intl.DateTimeFormat('en-CA',{
        timeZone:'America/Detroit',
        year:'numeric',
        month:'2-digit',
        day:'2-digit',
        hour:'2-digit',
        minute:'2-digit',
        hourCycle:'h23'
      }).formatToParts(start)
        .map(part=>[part.type,part.value])
    );

    this.date=parts['year']+'-'+
      parts['month']+'-'+parts['day'];

    this.time=parts['hour']+':'+parts['minute'];

    this.duration=Math.round(
      (end.getTime()-start.getTime())/60000
    );
  }

  changeAction(value: string): void {
    this.action.set(value);
    this.confirmed.set(false);
    this.error.set('');
    this.prefillAppointment();
  }

  async save(): Promise<void> {
    const state = this.state();
    const action = this.action();
    const id = this.engagementId();

    if (!state || state.engagementId !== id ||
        (this.requiresOutcomeConfirmation() &&
          !this.confirmed()) ||
        !this.actions().includes(action) ||
        this.loading() || this.store.loading() ||
        !this.store.dashboard()?.manualToursEnabled ||
        !this.store.dashboard()?.ownerProspectsEnabled) {
      return;
    }

    try {
      const body: Record<string, unknown> = {
        action,
        expectedVersion: state.version,
        confirmed: true
      };

      if (!['schedule','record-completed'].includes(action)) {
        const booking = this.eligibleManual();

        if (!booking) throw Error('No eligible appointment.');

        body['bookingId'] = booking.id;
      }

      if ([
        'schedule','reschedule','record-completed'
      ].includes(action)) {
        if (!Number.isInteger(this.duration) ||
            this.duration < 5 || this.duration > 240) {
          throw Error('Appointment duration must be 5-240 minutes.');
        }

        const start = detroitAppointmentTime(
          this.date, this.time
        );

        const historical=action==='record-completed';

        if(historical &&
           start.getTime()+this.duration*60000>Date.now()){
          throw Error(
            'A historical showing must have already ended.'
          );
        }

        if(!historical &&
           start.getTime()<Math.floor(Date.now()/60000)*60000){
          throw Error(
            'Choose the current minute or a future appointment time in Detroit.'
          );
        }

        body['startsAt'] = start.toISOString();

        body['endsAt'] = new Date(
          start.getTime() + this.duration * 60000
        ).toISOString();
      }

      if (['schedule','record-completed'].includes(action)) {
        body['source'] = this.source;
      }

      const fingerprint = JSON.stringify([id, body]);

      if (this.pending?.fingerprint !== fingerprint) {
        this.pending = {
          fingerprint,
          requestId: crypto.randomUUID()
        };
      }

      body['requestId'] = this.pending.requestId;

      this.loading.set(true);

      const saved = await this.store.mutate(
        this.store.api.prospectUrl(id) + '/tours',
        body,
        'Appointment recorded. Pipeline refreshed.'
      );

      if (saved) {
        this.pending = null;
        this.confirmed.set(false);

        if (id === this.engagementId()) {
          await this.load(id);
        }
      } else {
        this.confirmed.set(false);
        this.error.set(
          'Refresh the appointment before retrying. ' +
          this.store.error()
        );
      }
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }
}
