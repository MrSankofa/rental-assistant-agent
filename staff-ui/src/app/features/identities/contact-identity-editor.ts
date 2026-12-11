import {
  Component,
  computed,
  effect,
  inject,
  input,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { RestrictionReview } from '../../shared/restriction-review';

import { CrmStore } from '../../core/crm-store';

import { WorkspaceActions } from '../../core/workspace-actions';

import {
  IdentityCorrectionInspection,
  isCorrectionAction,
  isSuspensionAction,
  canInspectCorrection,
  canExecuteCorrection,
  canExecuteSuspension,
  persistentIdentityExecutionAvailable,
  persistentSuspensionExecutionAvailable,
  correctionInspectionCurrent,
  correctionResolutionLabel
} from '../../core/identity-correction-policy';


import {
  ContactIdentity,
  ContactIdentityInspection,
  IdentityType,
  IdentityPurpose,
  IdentityAction,
  canMakePrimary,
  canRetireIdentity,
  identityPurposeLabel,
  identityStatus,
  normalizeIdentityDraft
} from '../../core/contact-identity-policy';

@Component({
  selector: 'crm-contact-identity-editor',
  standalone: true,
  imports: [FormsModule, RestrictionReview],
  template: `
    <p class="muted">
      Manage contact methods without creating another prospect.
      Rental and appointment history are retained.
    </p>

    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>

      <p class="muted">
        If another prospect owns this identity,
        do not create or delete a contact to bypass the conflict.
      </p>

      <button type="button"
              [disabled]="loading() || store.loading()"
              (click)="load(engagementId())">
        Refresh identity records
      </button>
    }

    @if (loading()) {
      <p>Loading contact identities...</p>
    }

    @if (state(); as record) {

      <h3>Email addresses</h3>

      @for (identity of emails(); track identity.id) {
        <article class="appointment-record">
          <div>
            <strong>{{ identity.value }}</strong>
            <small>{{ purposeLabel(identity.purpose) }}</small>
            <small>{{ statusLabel(identity) }}</small>
          </div>

          @if (primaryAvailable(identity)) {
            <button type="button"
                    [disabled]="store.loading()"
                    (click)="selectIdentity(
                      'make-primary',identity
                    )">
              Make primary
            </button>
          }

          @if (record.correctionControls?.inspectionEnabled) {

            @if (!identity.retiredAt) {

              <button type="button"
                      [disabled]="loading() || store.loading()"
                      (click)="selectIdentity('correct', identity)">
                Review correction
              </button>

              @if (!identity.primary) {
                <button type="button"
                        [disabled]="loading() || store.loading()"
                        (click)="selectIdentity(
                          'delete-incorrect', identity
                        )">
                  Review incorrect identity deletion
                </button>
              }

              @if (identity.primary &&
                   identity.suspended !== undefined) {
                <button type="button"
                        [disabled]="loading() || store.loading()"
                        (click)="selectIdentity(
                          identity.suspended ? 'restore' : 'suspend',
                          identity
                        )">
                  {{ identity.suspended
                    ? 'Review restoration'
                    : 'Review suspension' }}
                </button>
              }
            }
          }

          @if (retireAvailable(identity)) {
            <button type="button"
                    [disabled]="store.loading()"
                    (click)="selectIdentity(
                      'retire',identity
                    )">
              Retire
            </button>
          }
        </article>
      } @empty {
        <p class="muted">No email addresses recorded.</p>
      }

      <h3>Phone numbers</h3>

      @for (identity of phones(); track identity.id) {
        <article class="appointment-record">
          <div>
            <strong>{{ identity.value }}</strong>
            <small>{{ purposeLabel(identity.purpose) }}</small>
            <small>{{ statusLabel(identity) }}</small>
          </div>

          @if (primaryAvailable(identity)) {
            <button type="button"
                    [disabled]="store.loading()"
                    (click)="selectIdentity(
                      'make-primary',identity
                    )">
              Make primary
            </button>
          }

          @if (record.correctionControls?.inspectionEnabled) {

            @if (!identity.retiredAt) {

              <button type="button"
                      [disabled]="loading() || store.loading()"
                      (click)="selectIdentity('correct', identity)">
                Review correction
              </button>

              @if (!identity.primary) {
                <button type="button"
                        [disabled]="loading() || store.loading()"
                        (click)="selectIdentity(
                          'delete-incorrect', identity
                        )">
                  Review incorrect identity deletion
                </button>
              }

              @if (identity.primary &&
                   identity.suspended !== undefined) {
                <button type="button"
                        [disabled]="loading() || store.loading()"
                        (click)="selectIdentity(
                          identity.suspended ? 'restore' : 'suspend',
                          identity
                        )">
                  {{ identity.suspended
                    ? 'Review restoration'
                    : 'Review suspension' }}
                </button>
              }
            }
          }

          @if (retireAvailable(identity)) {
            <button type="button"
                    [disabled]="store.loading()"
                    (click)="selectIdentity(
                      'retire',identity
                    )">
              Retire
            </button>
          }
        </article>
      } @empty {
        <p class="muted">No phone numbers recorded.</p>
      }

      <div class="inspector-form">

        @if (action() === 'add') {

          <h3>Add contact identity</h3>

          <label>Contact method
            <select [ngModel]="identityType()"
                    (ngModelChange)="setType($event)">
              <option value="email">Email address</option>
              @if (workspace() === 'live') {
                <option value="phone">Phone number</option>
              }
            </select>
          </label>

          <label>
            {{ identityType() === 'email'
              ? 'Email address'
              : 'Phone number' }}

            <input [type]="identityType() === 'email'
                            ? 'email' : 'tel'"
                   maxlength="254"
                   [ngModel]="value()"
                   (ngModelChange)="value.set($event);
                     confirmed.set(false)">
          </label>

          <label>Identity purpose
            <select [ngModel]="purpose()"
                    (ngModelChange)="purpose.set($event);
                      confirmed.set(false)">
              <option value="personal">
                Personal contact information
              </option>
              <option value="listing-relay">
                Listing-platform relay
              </option>
              <option value="alternate">
                Alternate contact method
              </option>
              <option value="historical">
                Historical contact information
              </option>
            </select>
          </label>

          <p class="muted">
            Adding an identity does not grant login
            privileges or communication consent.
          </p>

        } @else {

          @if (selectedIdentity(); as selected) {

            <h3>
              {{ submitLabel() }}
            </h3>

            <p><strong>{{ selected.value }}</strong></p>

            @if (action() === 'make-primary') {
              <div class="warning">
                Existing authentication sessions will be
                invalidated. Consent for this communication
                channel must be established again.
              </div>

              <p class="muted">
                The previous primary identity is retained
                for historical matching.
              </p>
            } @else if (correctionAction(action())) {

              <p class="muted">
                Review protected dependencies before
                changing identity ownership.
              </p>

              @if (action() === 'correct') {
                <label>Replacement contact method
                  <input [type]="selected.type === 'email'
                                  ? 'email' : 'tel'"
                         maxlength="254"
                         [ngModel]="value()"
                         (ngModelChange)="value.set($event);
                           confirmed.set(false)">
                </label>
              }

              <button type="button"
                      [disabled]="loading() || store.loading()"
                      (click)="inspectCorrection()">
                Refresh dependency inspection
              </button>

              @if (correctionInspection(); as review) {
                <section class="appointment-record">
                  <h4>Protected dependencies</h4>

                  @for (blocker of review.blockers;
                        track blocker.code) {
                    <div class="warning">
                      <p>{{ blocker.message }}</p>
                      <crm-restriction-review
                        [engagementId]="engagementId()"
                        [restriction]="blocker"
                        [localRefresh]="true"
                        (refreshRequested)="refreshRestriction()"/>

                      @if (canResolve(blocker.resolutionAction)) {
                        <button type="button"
                                [disabled]="loading() || store.loading()"
                                (click)="resolveBlocker(
                                  blocker.resolutionAction
                                )">
                          {{ resolutionLabel(blocker.resolutionAction) }}
                        </button>
                      } @else {
                        <small>
                          {{ resolutionLabel(blocker.resolutionAction) }}
                          - resolution not available in this drawer.
                        </small>
                      }
                    </div>
                  } @empty {
                    <p>No correction blockers reported.</p>
                  }

                  @for (observation of review.observations;
                        track $index) {
                    <p class="muted">
                      {{ observation.code }}
                      @if (observation.collection) {
                        ({{ observation.collection }})
                      }
                    </p>
                  }
                </section>
              }

              @if (!executionAvailable()) {
                <div class="warning">
                  Persistent identity correction is not yet
                  released. Inspection does not authorize
                  database changes.
                </div>
              }

            } @else if (suspensionAction(action())) {

              <p class="warning">
                This operation changes identity eligibility
                and invalidates previous authentication
                credentials. Existing consent and rental
                history remain protected.
              </p>

              @if (!executionAvailable()) {
                <div class="warning">
                  Persistent suspension and restoration
                  are not yet released.
                </div>
              }

            } @else {
              <p class="warning">
                This identity will no longer be eligible
                for reconciliation. Its ownership history
                remains protected.
              </p>
            }

            <button type="button"
                    [disabled]="loading() || store.loading()"
                    (click)="resetForm()">
              Cancel selection
            </button>
          }
        }

        <label>Reason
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
          I confirm this contact identity operation.
        </label>

        <button type="button"
                class="primary"
                [disabled]="!canSave()"
                (click)="save()">
          {{ submitLabel() }}
        </button>

        <small>
          No messages are sent by this operation.
        </small>
      </div>
    }
  `
})
export class ContactIdentityEditor {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);

  readonly correctionInspection =
    signal<IdentityCorrectionInspection | null>(null);

  readonly correctionAction = isCorrectionAction;
  readonly suspensionAction = isSuspensionAction;
  readonly resolutionLabel = correctionResolutionLabel;

  readonly executionAvailable = computed(() =>
    isSuspensionAction(this.action())
      ? persistentSuspensionExecutionAvailable(this.state())
      : persistentIdentityExecutionAvailable(this.state())
  );

  private inspectionSequence = 0;


  readonly engagementId = input.required<string>();

  readonly state =
    signal<ContactIdentityInspection | null>(null);

  readonly loading = signal(false);
  readonly error = signal('');
  readonly confirmed = signal(false);

  readonly action = signal<IdentityAction>('add');

  readonly identityType = signal<IdentityType>('email');

  readonly purpose =
    signal<IdentityPurpose>('personal');

  readonly value = signal('');
  readonly reason = signal('');

  readonly selectedIdentity =
    signal<ContactIdentity | null>(null);

  readonly workspace = computed(() =>
    this.store.dashboard()?.workspace || ''
  );

  readonly emails = computed(() =>
    (this.state()?.identities ?? [])
      .filter(identity => identity.type === 'email')
  );

  readonly phones = computed(() =>
    (this.state()?.identities ?? [])
      .filter(identity => identity.type === 'phone')
  );

  readonly purposeLabel = identityPurposeLabel;
  readonly statusLabel = identityStatus;
  readonly retireAvailable = canRetireIdentity;

  private sequence = 0;

  constructor() {
    effect(() => {
      const id = this.engagementId();
      void this.load(id);
    });
  }

  primaryAvailable(identity: ContactIdentity): boolean {
    return canMakePrimary(identity, this.workspace()) &&
      !(this.state()?.identities ?? []).some(
        current => current.primary &&
          current.type === identity.type &&
          current.suspended === true
      );
  }

  hasUnsavedChanges(): boolean {
    return !!(
      this.value().trim() ||
      this.reason().trim() ||
      this.selectedIdentity() ||
      this.confirmed()
    );
  }

  setType(type: IdentityType): void {
    this.identityType.set(type);
    this.value.set('');
    this.confirmed.set(false);
  }

  resetForm(): void {
    ++this.inspectionSequence;
    this.correctionInspection.set(null);
    this.action.set('add');
    this.identityType.set('email');
    this.purpose.set('personal');
    this.selectedIdentity.set(null);
    this.value.set('');
    this.reason.set('');
    this.confirmed.set(false);
  }

  selectIdentity(
    action: Exclude<IdentityAction, 'add'>,
    identity: ContactIdentity
  ): void {
    if (action === 'make-primary' &&
        !this.primaryAvailable(identity)) return;

    if (action === 'retire' &&
        !this.retireAvailable(identity)) return;

    if (this.loading() || this.store.loading()) return;

    if (isCorrectionAction(action) &&
        !canInspectCorrection(
          this.state(), identity, action
        )) return;

    if (isSuspensionAction(action) &&
        (
          !this.state()?.correctionControls?.inspectionEnabled ||
          !identity.primary ||
          identity.retiredAt ||
          identity.suspended === undefined ||
          (action === 'suspend' && identity.suspended) ||
          (action === 'restore' && !identity.suspended)
        )) return;

    ++this.inspectionSequence;
    this.correctionInspection.set(null);
    this.value.set('');

    this.action.set(action);
    this.selectedIdentity.set(identity);
    this.reason.set('');
    this.confirmed.set(false);
    this.error.set('');

    if (isCorrectionAction(action)) {
      void this.inspectCorrection();
    }
  }

  async inspectCorrection(): Promise<void> {
    const record = this.state();
    const selected = this.selectedIdentity();
    const action = this.action();
    const engagementId = this.engagementId();

    if (!record || !selected ||
        !isCorrectionAction(action) ||
        this.loading() ||
        this.store.loading()) return;

    const sequence = ++this.inspectionSequence;

    this.loading.set(true);
    this.confirmed.set(false);
    this.error.set('');
    this.correctionInspection.set(null);

    try {
      const result = await this.store.api
        .post<IdentityCorrectionInspection>(
          this.store.api.prospectUrl(engagementId) +
            '/identities',
          {
            action: 'inspect-correction',
            identityId: selected.id,
            correctionAction: action
          }
        );

      if (sequence !== this.inspectionSequence ||
          engagementId !== this.engagementId()) return;

      if (!correctionInspectionCurrent(
            this.state(),
            result,
            this.selectedIdentity(),
            this.action()
          ) ||
          !Array.isArray(result.blockers) ||
          !Array.isArray(result.observations)) {
        throw Error(
          'Identity changed. Refresh identity records.'
        );
      }

      this.correctionInspection.set(result);

    } catch (error) {
      if (sequence === this.inspectionSequence) {
        this.error.set(this.store.api.errorMessage(error));
      }

    } finally {
      if (sequence === this.inspectionSequence) {
        this.loading.set(false);
      }
    }
  }

  canResolve(action: string): boolean {
    if (action === 'review-appointment') {
      return this.store.dashboard()?.manualToursEnabled === true;
    }

    if (action === 'review-authentication') {
      return this.selectedIdentity()?.primary === true &&
        this.selectedIdentity()?.suspended === false;
    }

    return [
      'refresh-identity-records',
      'refresh-dependency-review',
      'correct-primary'
    ].includes(action);
  }

  refreshRestriction(): void {
    if (this.loading() || this.store.loading()) return;
    if (this.hasUnsavedChanges() && !window.confirm('Discard unsaved identity changes and reload records?')) return;
    void this.load(this.engagementId());
  }

  resolveBlocker(action: string): void {
    if (this.loading() || this.store.loading()) return;

    if (!this.canResolve(action)) return;

    const selected = this.selectedIdentity();

    if (action === 'refresh-identity-records') {
      void this.load(this.engagementId());
      return;
    }

    if (action === 'refresh-dependency-review') {
      void this.inspectCorrection();
      return;
    }

    if (action === 'correct-primary' && selected) {
      this.selectIdentity('correct', selected);
      return;
    }

    if (action === 'review-authentication' && selected) {
      this.selectIdentity('suspend', selected);
      return;
    }

    if (action === 'review-appointment') {
      if (this.hasUnsavedChanges() &&
          !window.confirm(
            'Leave this identity review and discard unsaved changes?'
          )) return;

      this.actions.open('tour', this.engagementId());
    }
  }

  submitLabel(): string {
    return ({
      add: 'Add contact identity',
      'make-primary': 'Confirm primary identity',
      retire: 'Confirm identity retirement',
      correct: 'Correct identity',
      'delete-incorrect': 'Delete incorrect identity',
      suspend: 'Suspend primary identity',
      restore: 'Restore primary identity'
    })[this.action()];
  }

  canSave(): boolean {
    if (!this.state() ||
        !this.confirmed() ||
        this.reason().trim().length < 3 ||
        this.reason().length > 300 ||
        this.loading() ||
        this.store.loading() ||
        !this.store.dashboard()?.contactIdentitiesEnabled) {
      return false;
    }

    if (this.action() === 'add') {
      return this.value().trim().length > 0;
    }

    const selected = this.selectedIdentity();

    if (!selected) return false;

    const action = this.action();

    if (isCorrectionAction(action)) {
      if (action === 'correct' && !this.value().trim()) {
        return false;
      }

      return canExecuteCorrection(
        this.state(),
        this.correctionInspection(),
        selected,
        action,
        this.workspace()
      );
    }

    if (isSuspensionAction(action)) {
      return canExecuteSuspension(
        this.state(), selected, action
      );
    }

    return action === 'make-primary'
      ? this.primaryAvailable(selected)
      : this.retireAvailable(selected);
  }

  async load(id: string): Promise<void> {
    const sequence = ++this.sequence;

    this.loading.set(true);
    this.state.set(null);
    this.error.set('');
    this.resetForm();

    try {
      if (!this.store.dashboard()?.contactIdentitiesEnabled) {
        throw Error('Contact identity management is not enabled.');
      }

      const result = await this.store.api
        .get<ContactIdentityInspection>(
          this.store.api.prospectUrl(id) + '/identities'
        );

      if (sequence !== this.sequence) return;

      if (!/^c_[a-f0-9]{40}$/.test(result.contactId) ||
          !Array.isArray(result.identities)) {
        throw Error('Invalid contact identity response.');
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
    const engagementId = this.engagementId();

    if (!record || !this.canSave()) return;

    this.error.set('');

    try {
      const common = {
        action: this.action(),
        expectedVersion: record.version,
        confirmed: true,
        reason: this.reason().trim()
      };

      const body = this.action() === 'add'
        ? {
            ...common,
            type: this.identityType(),
            value: normalizeIdentityDraft(
              this.identityType(),
              this.value(),
              this.workspace()
            ),
            purpose: this.purpose()
          }
        : {
            ...common,
            identityId: this.selectedIdentity()?.id,
            ...(this.action() === 'correct'
              ? {
                  value: normalizeIdentityDraft(
                    this.selectedIdentity()!.type,
                    this.value(),
                    this.workspace()
                  )
                }
              : {})
          };

      const saved = await this.store.mutate(
        this.store.api.prospectUrl(engagementId) +
          '/identities',
        body,
        'Contact identity updated. Rental history retained.'
      );

      if (engagementId !== this.engagementId()) return;

      if (saved) {
        await this.load(engagementId);
      } else {
        this.confirmed.set(false);
        this.error.set(this.store.error());
      }
    } catch (error) {
      this.confirmed.set(false);
      this.error.set(this.store.api.errorMessage(error));
    }
  }
}
