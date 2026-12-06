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

interface UnitInquiry {
  engagementId: string;
  propertyId: string;
  requestedOfferingId?: string;
  version: unknown;
}

interface CatalogOffering {
  offeringId: string;
  propertyId: string;
  label: string;
}

@Component({
  selector: 'crm-unit-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }

    @if (record()) {
      <form class="inspector-form" (ngSubmit)="save()">
        <label>Preferred rental offering
          <select name="offering"
                  [ngModel]="selected()"
                  (ngModelChange)="selected.set($event);
                    confirmed.set(false)">
            <option value="">Not assigned</option>
            @for (row of eligible(); track row.offeringId) {
              <option [value]="row.offeringId">
                {{ row.label }}
              </option>
            }
          </select>
        </label>

        <p class="muted">
          A room preference is not a reservation,
          approval or promise of availability.
        </p>

        <label class="checkbox-label">
          <input type="checkbox"
                 name="confirmed"
                 [ngModel]="confirmed()"
                 (ngModelChange)="confirmed.set($event)">
          Confirm the prospect's room preference.
        </label>

        <button class="primary"
                [disabled]="!confirmed() || store.loading()">
          Save room preference
        </button>
      </form>
    } @else {
      <p class="muted">No room preference record loaded.</p>
    }
  `
})
export class UnitEditor {
  readonly store = inject(CrmStore);
  readonly engagementId = input.required<string>();

  readonly record = signal<UnitInquiry | null>(null);
  readonly offerings = signal<CatalogOffering[]>([]);
  readonly selected = signal('');
  readonly confirmed = signal(false);
  readonly error = signal('');

  private sequence = 0;

  readonly eligible = computed(() =>
    this.offerings().filter(
      row => row.propertyId === this.record()?.propertyId
    )
  );

  constructor() {
    effect(() => {
      const id = this.engagementId();
      void this.load(id);
    });
  }

  async load(id: string): Promise<void> {
    const sequence = ++this.sequence;

    this.record.set(null);
    this.confirmed.set(false);
    this.selected.set('');
    this.error.set('');

    try {
      if (!this.store.dashboard()?.combinedFGHEnabled) {
        throw Error('Room preference editing is unavailable.');
      }

      const [record, catalog] = await Promise.all([
        this.store.api.get<UnitInquiry>(
          this.store.api.prospectUrl(id) + '/unit'
        ),
        this.store.api.get<{
          existingOfferings: CatalogOffering[]
        }>('/api/staff/prospects/property-catalog')
      ]);

      if (sequence !== this.sequence) return;

      if (record.engagementId !== id) {
        throw Error('Inquiry selection mismatch.');
      }

      this.record.set(record);
      this.offerings.set(catalog.existingOfferings);
      this.selected.set(record.requestedOfferingId ?? '');
    } catch (error) {
      if (sequence === this.sequence) {
        this.error.set(this.store.api.errorMessage(error));
      }
    }
  }

  async save(): Promise<void> {
    const record = this.record();

    if (!record || !this.confirmed() ||
        record.engagementId !== this.engagementId() ||
        !this.store.dashboard()?.combinedFGHEnabled) return;

    if (this.selected() && !this.eligible().some(
      row => row.offeringId === this.selected()
    )) {
      this.error.set('Choose an eligible rental offering.');
      return;
    }

    const saved = await this.store.mutate(
      this.store.api.prospectUrl(record.engagementId) + '/unit',
      {
        offeringId: this.selected() || null,
        expectedVersion: record.version,
        confirmed: true
      },
      'Room preference saved. No reservation was made.'
    );

    if (saved) {
      await this.load(record.engagementId);
    }
  }
}
