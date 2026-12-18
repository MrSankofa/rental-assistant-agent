import {
  Component,
  effect,
  computed,
  inject,
  signal,
  untracked
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { WorkspaceNavigation } from '../../core/workspace-navigation';
import { CrmStore } from '../../core/crm-store';
import { Prospect, propertyLabel } from '../../core/models';
import {
  leaseFieldsForMode,
  leaseRequestFields
} from './managed-lease-form';

interface LeaseDraft {
  propertyId: string;
  engagementId: string;
  sha256: string;
  approved: boolean;
}

@Component({
  selector: 'crm-leases',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (requestedApplicant(); as id) {
      @if (selected()?.id !== id) {
        <p class="muted" role="status">
          The requested prospect is not selected for lease
          preparation. Eligibility and existing lease
          dependencies must be verified separately.
        </p>
      }
    }

    <div class="split-workspace">

      <section class="surface">
        <h2>Approved applicants</h2>

        @for (p of applicants(); track p.id) {
          <button class="record-list-item"
                  [class.selected]="selected()?.id === p.id"
                  [disabled]="busy()"
                  (click)="select(p)">
            <span>
              <strong>{{ p.contact?.name }}</strong>
              <small>{{ propertyLabel(p.property) }}</small>
            </span>
            <span class="status-chip">Approved</span>
          </button>
        } @empty {
          <p class="empty">No eligible approved applicants.</p>
        }
      </section>

      <section class="surface inspector-form">

        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }

        @if (notice()) {
          <p class="notice">{{ notice() }}</p>
        }

        @if (selected(); as p) {
          <h2>Lease preparation</h2>

          <p class="muted">
            {{ p.contact?.name }} · {{ propertyLabel(p.property) }}
          </p>

          <p class="warning">
            Prepare and inspect the exact lease document
            before approving it for manual DocuSign upload.
            No document is sent or signed automatically.
          </p>

          @if (p.property === 'ziegler') {
            <label class="checkbox-label">
              <input type="checkbox"
                     [disabled]="busy()"
                     [ngModel]="managedFinancials()"
                     (ngModelChange)="changeFinancialMode($event)">
              Use published property pricing
            </label>

            @if (managedFinancials()) {
              <p class="notice">
                Rent, deposit, pet charges, first-month
                proration and lease expiration are calculated
                from published property inventory.
                An approved managed lease template is required.
              </p>

              <p class="muted">
                Enter zero approved standard pets when none
                are included. Assistance animals are handled
                separately.
              </p>
            }
          }

          <form class="inspector-form"
                #leaseForm="ngForm"
                (ngSubmit)="prepare()">

            <div class="detail-grid">
              @for (field of fieldsForProperty(); track field[0]) {
                <label>
                  {{ field[1] }}
                  @if (field[0].startsWith('guarantor')) {
                    <small>Optional</small>
                  }

                  <input [name]="field[0]"
                         [type]="fieldType(field[0])"
                         [required]="!field[0].startsWith('guarantor')"
                         maxlength="300"
                         [disabled]="busy()"
                         [ngModel]="values[field[0]]"
                         (ngModelChange)="changeField(field[0],$event)">
                </label>
              }
            </div>

            <button class="primary"
                    [disabled]="leaseForm.invalid || busy()">
              Prepare lease draft
            </button>
          </form>
        } @else {
          <p class="empty">
            Select an approved applicant to prepare a lease.
          </p>
        }

        @if (draft(); as record) {
          <section class="lease-review inspector-form">
            <h3>Exact document review</h3>
            <small>SHA-256 fingerprint</small>
            <code class="document-hash">{{ record.sha256 }}</code>

            <button (click)="download('preview')"
                    [disabled]="busy()">
              Download unapproved review copy
            </button>

            @if (!record.approved) {
              <label class="checkbox-label">
                <input type="checkbox"
                       [disabled]="!reviewDownloaded() || busy()"
                       [ngModel]="confirmed()"
                       (ngModelChange)="confirmed.set($event)">
                I inspected this exact DOCX and approve
                it for manual signing.
              </label>

              <button class="primary"
                      [disabled]="!confirmed() ||
                        !reviewDownloaded() || busy()"
                      (click)="approve()">
                Approve exact lease draft
              </button>
            } @else {
              <button class="primary"
                      [disabled]="busy()"
                      (click)="download('download')">
                Download approved DOCX
              </button>
            }
          </section>
        }

      </section>
    </div>
  `
})
export class Leases {
  readonly store = inject(CrmStore);
  readonly navigation = inject(WorkspaceNavigation);

  readonly requestedApplicant = computed(() => {
    const request = this.navigation.request();

    return request?.workspace === 'Leases'
      ? request.engagementId
      : null;
  });

  private handledLeaseRequest: object | null = null;

  readonly propertyLabel = propertyLabel;

  readonly selected = signal<Prospect | null>(null);
  readonly draft = signal<LeaseDraft | null>(null);

  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  readonly confirmed = signal(false);
  readonly managedFinancials = signal(false);
  readonly reviewDownloaded = signal(false);

  values: Record<string, string> = {};

  readonly applicants = computed(() =>
    this.store.prospects().filter(p =>
      p.stage === 'APPROVED' &&
      p.handoff?.decision?.status === 'approved' &&
      ['virginia', 'ziegler'].includes(p.property)
    )
  );

  readonly fieldsForProperty = computed(() =>
    leaseFieldsForMode(
      this.selected()?.property,
      this.managedFinancials()
    )
  );

  changeFinancialMode(value: boolean): void {

    if (
      this.busy() ||
      this.selected()?.property !== 'ziegler'
    ) {
      return;
    }

    this.managedFinancials.set(value);

    this.values['signingDate'] =
      this.values['signingDate'] ?? '';

    this.values['approvedPetCount'] =
      this.values['approvedPetCount'] ?? '';

    this.resetReview();
    this.notice.set('');
    this.error.set('');
  }

  constructor() {
    effect(() => {
      const request = this.navigation.request();

      if (request?.workspace !== 'Leases') {
        this.handledLeaseRequest = null;
        return;
      }

      if (this.handledLeaseRequest === request ||
          this.busy() || this.store.loading()) {
        return;
      }

      const applicant = this.applicants().find(
        p => p.id === request.engagementId
      );

      if (!applicant) return;

      untracked(() => {
        this.handledLeaseRequest = request;

        if (this.selected()?.id !== applicant.id) {
          this.select(applicant);
        }
      });
    });
  }

  fieldType(key: string): string {
    return key.endsWith('Date')
      ? 'date'
      : key.toLowerCase().includes('email')
        ? 'email' : 'text';
  }

  resetReview(): void {
    this.draft.set(null);
    this.confirmed.set(false);
    this.reviewDownloaded.set(false);
  }

  select(p: Prospect): void {
    if (this.busy()) return;

    if (this.selected() &&
        !window.confirm('Switch applicant and discard the current form?')) {
      return;
    }

    this.selected.set(p);
    this.managedFinancials.set(false);
    this.resetReview();

    this.error.set('');
    this.notice.set('');

    this.values = {};

    for (const [key] of this.fieldsForProperty()) {
      this.values[key] = '';
    }

    this.values['tenantName'] = p.contact?.name ?? '';
    this.values['tenantEmail'] = p.contact?.email ?? '';
    this.values['tenantPhone'] = p.contact?.phone ?? '';
  }

  changeField(key: string, value: string): void {
    this.values[key] = value;
    this.resetReview();
  }

  async prepare(): Promise<void> {
    const p = this.selected();

    if (!p || this.busy() ||
        !this.store.dashboard()?.leaseOwnerWorkflowEnabled ||
        !this.applicants().some(row => row.id === p.id)) {
      return;
    }

    this.resetReview();
    this.busy.set(true);
    this.error.set('');

    try {
      const fields = leaseRequestFields(
        p.property,
        this.managedFinancials(),
        this.values
      );

      const result = await this.store.api.post<{
        sha256: string
      }>('/api/staff/leases/drafts', {
        engagementId: p.id,
        propertyId: p.property,
        fields
      });

      if (!/^[a-f0-9]{64}$/.test(result.sha256)) {
        throw Error('Invalid document fingerprint returned.');
      }

      if (this.selected()?.id !== p.id) return;

      this.draft.set({
        propertyId: p.property,
        engagementId: p.id,
        sha256: result.sha256,
        approved: false
      });

      this.notice.set(
        'Draft prepared. Download and inspect the review copy.'
      );
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  endpoint(record: LeaseDraft, action: string): string {
    return '/api/staff/leases/' +
      encodeURIComponent(record.propertyId) + '/' +
      record.sha256 + '/' + action;
  }

  async download(action: 'preview' | 'download'): Promise<void> {
    const record = this.draft();

    if (!record || this.busy() ||
        !this.store.dashboard()?.leaseOwnerWorkflowEnabled ||
        (action === 'download' && !record.approved)) return;

    this.busy.set(true);
    this.error.set('');

    try {
      const response = await fetch(
        this.endpoint(record, action),
        {
          cache: 'no-store',
          credentials: 'same-origin'
        }
      );

      if (!response.ok) {
        throw Error('Document download denied: ' + response.status);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');

      link.href = url;

      link.download =
        'lease-' + record.sha256.slice(0,12) +
        (action === 'preview'
          ? '-review-unapproved.docx'
          : '-approved-for-manual-signing.docx');

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(url), 30000);

      if (action === 'preview') {
        this.reviewDownloaded.set(true);
      }

      this.notice.set(
        action === 'preview'
          ? 'Review copy downloaded. Inspect it before approving.'
          : 'Approved document downloaded. Nothing was sent.'
      );
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async approve(): Promise<void> {
    const record = this.draft();

    if (!record || record.approved ||
        this.busy() || !this.confirmed() ||
        !this.reviewDownloaded() ||
        record.engagementId !== this.selected()?.id ||
        !this.store.dashboard()?.leaseOwnerWorkflowEnabled) return;

    if (!window.confirm(
      'Approve this exact lease for manual signing?'
    )) return;

    this.busy.set(true);

    try {
      await this.store.api.post(
        this.endpoint(record, 'approve'),
        {
          expectedSha256: record.sha256,
          confirmed: true
        }
      );

      this.draft.set({
        ...record,
        approved: true
      });

      this.notice.set(
        'Approved. Download the signing copy for manual DocuSign upload.'
      );
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
