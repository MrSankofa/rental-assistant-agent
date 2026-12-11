import { viewChild } from '@angular/core';
import { ProgressEditor } from './progress-editor';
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


import {
  eligibleMilestones,
  eligibleParallelSteps,
  TRACK_LABELS
} from './milestone-policy';

import {
  detroitAppointmentTime,
  formatDetroitTime
} from '../../core/appointment-time';

@Component({
  selector: 'crm-milestone-editor',
  standalone: true,
  imports: [FormsModule, ProgressEditor],
  template: `
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    @if (prospect(); as p) {
      <div class="record-summary">
        <small>Current stage</small>
        <strong>{{ p.stage.replaceAll('_',' ') }}</strong>
      </div>

      @if (store.dashboard()?.flexibleProgressEnabled) {
        <crm-progress-editor
          [engagementId]="engagementId()"/>
      }


      @if (store.dashboard()?.manualToursEnabled &&
           [
             'CONTACT_CAPTURED',
             'TOUR_OFFERED',
             'TOUR_SCHEDULED',
             'TOUR_COMPLETED',
             'TOUR_CANCELLED',
             'NO_SHOW'
           ].includes(p.stage)) {

        <button type="button"
                class="primary"
                (click)="openTourManagement()">
          Manage or record tour
        </button>

        <p class="muted">
          Schedule a tour, record attendance, or correct
           an eligible previously recorded outcome.
        </p>
      }


      @if (steps().length) {

        <h3 class="section-title">Record rental milestone</h3>

        <form class="inspector-form"
              #milestoneForm="ngForm"
              (ngSubmit)="saveStage()">

          <label>Eligible next milestone
            <select name="stage"
                    [ngModel]="stage()"
                    (ngModelChange)="changeStage($event)">
              @for (item of steps(); track item) {
                <option [value]="item">
                  {{ item.replaceAll('_',' ') }}
                </option>
              }
            </select>
          </label>

          @if (live()) {

            @if (stage() === 'APPLICATION_INVITED') {
              <label>External application URL
                <input type="url"
                       name="applicationUrl"
                       maxlength="500"
                       required
                       [(ngModel)]="applicationUrl"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <label class="checkbox-label">
                <input type="checkbox"
                       name="externalDelivery"
                       [(ngModel)]="externalDelivery">
                I sent this application invitation outside
                the CRM.
              </label>
            }

            @if (stage() === 'APPLICATION_RECEIVED') {
              <label>Application submission reference
                <input name="submissionReference"
                       minlength="8" maxlength="100"
                       required
                       [(ngModel)]="submissionReference">
              </label>
            }

            @if (needsReference()) {
              <label>External provider reference
                <input name="externalReference"
                       minlength="8" maxlength="100"
                       required
                       [(ngModel)]="externalReference">
                <small>Do not enter sensitive applicant information.</small>
              </label>
            }

            @if (p.stage === 'UNDER_LANDLORD_REVIEW') {
              <label class="checkbox-label">
                <input type="checkbox"
                       name="humanDecision"
                       [(ngModel)]="humanDecision">
                I recorded the landlord's independent decision.
              </label>
            }

            @if (needsExternalConfirmation()) {
              <label class="checkbox-label">
                <input type="checkbox"
                       name="externalAction"
                       [(ngModel)]="externalAction">
                I verified this event with the external provider.
              </label>
            }

            @if (needsProviderUrl()) {
              <label>External provider URL
                <input type="url"
                       name="providerUrl"
                       maxlength="500"
                       required
                       [(ngModel)]="providerUrl">
              </label>
            }

            @if (p.stage === 'RENTREDI_ONBOARDING') {
              <div class="detail-grid">
                <label>Signing appointment date
                  <input type="date"
                         name="signingDate"
                         required
                         [(ngModel)]="signingDate">
                </label>

                <label>Detroit local time
                  <input type="time"
                         name="signingTime"
                         required
                         [(ngModel)]="signingTime">
                </label>
              </div>
            }

            <label>Verified evidence
              <textarea name="evidence"
                        required minlength="10"
                        maxlength="300"
                        rows="3"
                        [(ngModel)]="evidence">
              </textarea>
            </label>

          } @else {
            <p class="warning">
              Fictional staging milestone only.
              No real appointment is created.
            </p>
          }

          <label class="checkbox-label">
            <input type="checkbox"
                   name="confirmed"
                   [ngModel]="confirmed()"
                   (ngModelChange)="confirmed.set($event)">
            I independently verified this milestone.
          </label>

          <button class="primary"
                  [disabled]="milestoneForm.invalid ||
                    !confirmed() || store.loading()">
            Record milestone
          </button>
        </form>
      }

      @if (parallelEnabled()) {
        <h3 class="section-title">
          Parallel leasing and move-in
        </h3>

        <div class="parallel-tracks">
          @for (track of trackNames; track track) {
            <article>
              <span>{{ trackLabel(track) }}</span>
              <strong>{{ trackStatus(track) }}</strong>
            </article>
          }
        </div>

        @if (p.possessionReadiness; as readiness) {
          <div class="warning">
            @if (readiness.keysReleased) {
              Physical key release has been recorded.
            } @else if (readiness.eligibleForOwnerReview) {
              Ready for separate owner possession review.
              Keys are not automatically released.
            } @else {
              <strong>Possession restrictions</strong>

              @for (item of readiness.missing ?? []; track item) {
                <p>{{ item }}</p>
              }
            }
          </div>
        }

        @if (parallelSteps().length) {
          <form class="inspector-form"
                #parallelForm="ngForm"
                (ngSubmit)="saveParallel()">

            <label>Parallel milestone
              <select name="parallel"
                      [ngModel]="parallelChoice()"
                      (ngModelChange)="parallelChoice.set($event);
                        parallelConfirmed.set(false)">
                @for (step of parallelSteps(); track step.label) {
                  <option [value]="step.track + ':' + step.status">
                    {{ step.label }}
                  </option>
                }
              </select>
            </label>

            <label>Verified external evidence
              <textarea name="parallelEvidence"
                        required minlength="10" maxlength="300"
                        [(ngModel)]="parallelEvidence">
              </textarea>
            </label>

            <label class="checkbox-label">
              <input type="checkbox"
                     name="parallelConfirmed"
                     [ngModel]="parallelConfirmed()"
                     (ngModelChange)="parallelConfirmed.set($event)">
              I independently verified this external milestone.
            </label>

            <button class="primary"
                    [disabled]="parallelForm.invalid ||
                      !parallelConfirmed() || store.loading()">
              Record parallel milestone
            </button>
          </form>
        }
      }

      @if (outcomeBookings().length) {
        <h3 class="section-title">
          Record tour outcome
        </h3>

        <form class="inspector-form"
              #outcomeForm="ngForm"
              (ngSubmit)="saveOutcome()">

          <label>Verified appointment
            <select name="booking"
                    required
                    [ngModel]="bookingId()"
                    (ngModelChange)="bookingId.set($event);
                      outcomeConfirmed.set(false)">
              @for (booking of outcomeBookings(); track booking.id) {
                <option [value]="booking.id">
                  {{ formatTime(booking.startsAt) }}
                </option>
              }
            </select>
          </label>

          <label>Tour outcome
            <select name="outcome"
                    [(ngModel)]="outcome"
                    (ngModelChange)="outcomeConfirmed.set(false)">
              <option value="attended-interested">
                Attended - wants to apply
              </option>
              <option value="attended-not-interested">
                Attended - not interested
              </option>
              <option value="no-show">No-show</option>
              <option value="needs-follow-up">Needs follow-up</option>
            </select>
          </label>

          @if (outcome === 'attended-interested') {
            <label>Official Zillow application URL
              <input type="url"
                     name="outcomeUrl"
                     maxlength="500"
                     [required]="!store.dashboard()?.propertyApplicationLinksEnabled"
                     [(ngModel)]="outcomeUrl">
            </label>
          }

          <label>Staff-observed outcome
            <textarea name="outcomeEvidence"
                      required minlength="10" maxlength="300"
                      [(ngModel)]="outcomeEvidence">
            </textarea>
          </label>

          <label class="checkbox-label">
            <input type="checkbox"
                   name="outcomeConfirmed"
                   [ngModel]="outcomeConfirmed()"
                   (ngModelChange)="outcomeConfirmed.set($event)">
            I independently confirmed the outcome.
          </label>

          <button class="primary"
                  [disabled]="outcomeForm.invalid ||
                    !outcomeConfirmed() || store.loading()">
            Record outcome (no email sent)
          </button>
        </form>
      }

      @if (!steps().length &&
           !parallelEnabled() &&
           !outcomeBookings().length) {
        <p class="warning">
          @if (p.stage === 'TOUR_SCHEDULED') {
            Use Schedule / update tour to record an actual
            completed showing, update appointment details,
            or cancel. No-show requires the scheduled
            appointment to have ended.
          } @else {
            No authorized milestone action is currently
            available for this prospect.
          }

          @if (!live()) {
            <p>
              Staging supports limited general lifecycle
              transitions. Production rules remain protected.
            </p>
          }
        </p>
      }
    }
  `
})
export class MilestoneEditor {
  readonly store = inject(CrmStore);
  readonly workspaceActions = inject(WorkspaceActions);

  openTourManagement(): void {
    if (this.store.loading()) return;

    if (this.hasUnsavedChanges() &&
        !window.confirm('Discard unsaved milestone changes?')) {
      return;
    }

    this.workspaceActions.open(
      'tour',this.engagementId()
    );
  }

  readonly engagementId = input.required<string>();

  readonly formatTime = formatDetroitTime;
  readonly trackNames = Object.keys(TRACK_LABELS);

  readonly prospect = computed(() =>
    this.store.prospects().find(
      p => p.id === this.engagementId()
    ) ?? null
  );

  readonly live = computed(() =>
    this.store.dashboard()?.workspace === 'live'
  );

  readonly steps = computed(() =>
    eligibleMilestones(
      this.prospect()?.stage ?? '',
      this.store.dashboard()?.workspace ?? '',
      this.store.dashboard()?.actionsEnabled === true,
      this.store.dashboard()?.phase24Enabled === true
    ).filter(stage=>
      !this.store.dashboard()?.flexibleProgressEnabled ||
      ![
        'APPLICATION_INVITED',
        'APPLICATION_RECEIVED'
      ].includes(stage) &&
      !(
        stage==='UNDER_LANDLORD_REVIEW' &&
        this.prospect()?.stage==='APPLICATION_RECEIVED'
      )
    )
  );

  readonly parallelEnabled = computed(() =>
    this.live() &&
    this.store.dashboard()?.phase24Enabled === true &&
    this.prospect()?.handoff?.decision?.status === 'approved' &&
    !['DENIED','WITHDRAWN'].includes(
      this.prospect()?.stage ?? ''
    )
  );

  readonly parallelSteps = computed(() =>
    this.parallelEnabled()
      ? eligibleParallelSteps(
          this.prospect()?.parallelMoveIn?.tracks ?? {},
          this.prospect()?.possessionReadiness
            ?.eligibleForOwnerReview === true
        )
      : []
  );

  readonly outcomeBookings = computed(() =>
    this.live() &&
    this.store.dashboard()?.outcomeActionsEnabled === true &&
    this.prospect()?.stage === 'TOUR_SCHEDULED'
      ? (this.store.dashboard()?.outcomeBookings ?? [])
        .filter(b => b.engagementId === this.engagementId())
      : []
  );

  readonly stage = signal('');
  readonly confirmed = signal(false);
  readonly error = signal('');

  applicationUrl = '';
  submissionReference = '';
  externalReference = '';
  providerUrl = '';
  signingDate = '';
  signingTime = '';
  evidence = '';

  externalDelivery = false;
  humanDecision = false;
  externalAction = false;

  readonly parallelChoice = signal('');
  readonly parallelConfirmed = signal(false);
  parallelEvidence = '';

  readonly bookingId = signal('');
  readonly outcomeConfirmed = signal(false);
  outcome = 'attended-interested';
  outcomeUrl = '';
  outcomeEvidence = '';

  private pending:
    { fingerprint: string; eventId: string } | null = null;

  readonly progressEditor=viewChild(ProgressEditor);

  hasUnsavedChanges(): boolean {
    if(this.progressEditor()?.hasUnsavedChanges()){
      return true;
    }

    return this.confirmed() ||
      this.parallelConfirmed() ||
      this.outcomeConfirmed() ||
      this.externalDelivery ||
      this.humanDecision ||
      this.externalAction ||
      [
        this.applicationUrl,
        this.submissionReference,
        this.externalReference,
        this.providerUrl,
        this.signingDate,
        this.signingTime,
        this.evidence,
        this.parallelEvidence,
        this.outcomeEvidence,
        this.outcomeUrl
      ].some(value=>!!value.trim()) ||
      (
        !!this.stage() &&
        this.stage() !== (this.steps()[0] ?? '')
      ) ||
      (
        !!this.parallelChoice() &&
        this.parallelChoice() !==
          (this.parallelSteps()[0]
            ? this.parallelSteps()[0].track + ':' +
              this.parallelSteps()[0].status
            : '')
      ) ||
      this.outcome !== 'attended-interested';
  }

  constructor() {
    effect(() => {
      this.stage.set(this.steps()[0] ?? '');

      const next = this.parallelSteps()[0];

      this.parallelChoice.set(next
        ? next.track + ':' + next.status : '');

      this.bookingId.set(
        this.outcomeBookings()[0]?.id ?? ''
      );

      this.confirmed.set(false);
      this.parallelConfirmed.set(false);
      this.outcomeConfirmed.set(false);

      this.externalDelivery = false;
      this.humanDecision = false;
      this.externalAction = false;
    });
  }

  changeStage(value: string): void {
    this.stage.set(value);
    this.confirmed.set(false);
    this.humanDecision = false;
    this.externalAction = false;
    this.externalDelivery = false;
  }

  trackLabel(track: string): string {
    return TRACK_LABELS[track] ?? track;
  }

  trackStatus(track: string): string {
    return this.prospect()?.parallelMoveIn
      ?.tracks?.[track]?.status ?? 'Not started';
  }

  needsReference(): boolean {
    return [
      'APPROVED','DENIED','MORE_INFO_REQUESTED',
      'RENTREDI_ONBOARDING',
      'LEASE_SIGNING_SCHEDULED',
      'DISCLOSURES_READY_AND_DELIVERED',
      'LEASE_SIGNED'
    ].includes(this.stage()) ||
      ['MORE_INFO_REQUESTED','UNDER_LANDLORD_REVIEW']
        .includes(this.prospect()?.stage ?? '');
  }

  needsExternalConfirmation(): boolean {
    return [
      'APPROVED','RENTREDI_ONBOARDING',
      'LEASE_SIGNING_SCHEDULED',
      'DISCLOSURES_READY_AND_DELIVERED'
    ].includes(this.prospect()?.stage ?? '');
  }

  needsProviderUrl(): boolean {
    return ['APPROVED','RENTREDI_ONBOARDING']
      .includes(this.prospect()?.stage ?? '');
  }

  async saveStage(): Promise<void> {
    const p = this.prospect();

    if (!p || !this.confirmed() ||
        this.store.loading() ||
        !this.steps().includes(this.stage())) return;

    this.error.set('');

    try {
      let body: Record<string, unknown>;

      if (!this.live()) {
        body = {
          stage: this.stage(),
          nextAction: 'Staff review next leasing step'
        };
      } else {
        if (this.evidence.trim().length < 10 ||
            this.evidence.trim().length > 300) {
          throw Error('Provide 10-300 characters of verified evidence.');
        }

        body = {
          stage: this.stage(),
          evidence: this.evidence.trim(),
          confirmed: true
        };

        if (this.stage() === 'APPLICATION_INVITED') {
          if (!this.externalDelivery) {
            throw Error('Confirm actual external invitation delivery.');
          }

          body['applicationUrl'] = this.applicationUrl.trim();
          body['externalDeliveryConfirmed'] = true;
        }

        if (this.stage() === 'APPLICATION_RECEIVED') {
          body['submissionReference'] =
            this.submissionReference.trim();
        }

        if (this.needsReference()) {
          body['externalReference'] =
            this.externalReference.trim();
        }

        if (p.stage === 'UNDER_LANDLORD_REVIEW') {
          if (!this.humanDecision) {
            throw Error('Confirm the landlord decision.');
          }

          body['humanDecisionConfirmed'] = true;
        }

        if (this.needsExternalConfirmation()) {
          if (!this.externalAction) {
            throw Error('Confirm the verified external event.');
          }

          body['externalActionConfirmed'] = true;
        }

        if (this.needsProviderUrl()) {
          body['providerUrl'] = this.providerUrl.trim();
        }

        if (p.stage === 'RENTREDI_ONBOARDING') {
          body['scheduledAt'] = detroitAppointmentTime(
            this.signingDate, this.signingTime
          ).toISOString();
        }
      }

      if (!window.confirm(
        'Record this independently verified rental milestone?'
      )) return;

      const saved = await this.store.mutate(
        '/api/staff/engagements/' + p.id + '/stage',
        body,
        'Rental milestone recorded.'
      );

      this.confirmed.set(false);

      if (saved) {
        this.evidence = '';
        this.applicationUrl = '';
        this.externalReference = '';
        this.submissionReference = '';
        this.providerUrl = '';
      }
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    }
  }

  async saveParallel(): Promise<void> {
    const p = this.prospect();

    if (!p || !this.parallelEnabled() ||
        !this.parallelConfirmed() ||
        this.store.loading()) return;

    const selected = this.parallelSteps().find(
      step => step.track + ':' + step.status
        === this.parallelChoice()
    );

    if (!selected) return;

    const evidence = this.parallelEvidence.trim();

    if (evidence.length < 10 || evidence.length > 300) {
      this.error.set('Provide 10-300 characters of verified evidence.');
      return;
    }

    if (!window.confirm(
      'Record this owner-verified milestone? ' +
      'No external message or payment will be sent.'
    )) return;

    const fingerprint = JSON.stringify([
      p.id, selected.track, selected.status, evidence
    ]);

    if (this.pending?.fingerprint !== fingerprint) {
      this.pending = {
        fingerprint,
        eventId: crypto.randomUUID()
      };
    }

    const saved = await this.store.mutate(
      '/api/staff/engagements/' + p.id + '/parallel-milestones',
      {
        track: selected.track,
        status: selected.status,
        eventId: this.pending.eventId,
        evidence,
        confirmed: true
      },
      'Parallel milestone recorded.'
    );

    this.parallelConfirmed.set(false);

    if (saved) {
      this.pending = null;
      this.parallelEvidence = '';
    }
  }

  async saveOutcome(): Promise<void> {
    const booking = this.outcomeBookings().find(
      row => row.id === this.bookingId()
    );

    if (!booking ||
        !this.outcomeConfirmed() ||
        this.store.loading()) return;

    const evidence = this.outcomeEvidence.trim();

    if (evidence.length < 10 ||
        evidence.length > 300) return;

    if (![
      'attended-interested',
      'attended-not-interested',
      'no-show',
      'needs-follow-up'
    ].includes(this.outcome)) return;

    if (!window.confirm(
      'Record the verified tour outcome? No email will be sent.'
    )) return;

    const saved = await this.store.mutate(
      '/api/staff/bookings/' +
      encodeURIComponent(booking.id) + '/outcome',
      {
        outcome: this.outcome,
        evidence,
        confirmed: true,
        ...(this.outcome === 'attended-interested' &&
            this.outcomeUrl.trim()
          ? { applicationUrl: this.outcomeUrl.trim() }
          : {})
      },
      'Tour outcome recorded.'
    );

    this.outcomeConfirmed.set(false);

    if (saved) {
      this.outcomeEvidence = '';
      this.outcomeUrl = '';
    }
  }
}
