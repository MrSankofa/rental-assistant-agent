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
  imports: [FormsModule],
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
              {{ action() === 'make-primary'
                ? 'Change primary contact method'
                : 'Retire contact identity' }}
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
            } @else {
              <p class="warning">
                This identity will no longer be eligible
                for reconciliation. Its ownership history
                remains protected.
              </p>
            }

            <button type="button"
                    [disabled]="store.loading()"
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
    return canMakePrimary(identity, this.workspace());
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
    this.action.set('add');
    this.identityType.set('email');
    this.purpose.set('personal');
    this.selectedIdentity.set(null);
    this.value.set('');
    this.reason.set('');
    this.confirmed.set(false);
  }

  selectIdentity(
    action: 'make-primary' | 'retire',
    identity: ContactIdentity
  ): void {
    if (action === 'make-primary' &&
        !this.primaryAvailable(identity)) return;

    if (action === 'retire' &&
        !this.retireAvailable(identity)) return;

    this.action.set(action);
    this.selectedIdentity.set(identity);
    this.reason.set('');
    this.confirmed.set(false);
    this.error.set('');
  }

  submitLabel(): string {
    return ({
      add: 'Add contact identity',
      'make-primary': 'Confirm primary identity',
      retire: 'Confirm identity retirement'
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

    return this.action() === 'make-primary'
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
            identityId: this.selectedIdentity()?.id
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
