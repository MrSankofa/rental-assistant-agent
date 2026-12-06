import {
  Component,
  OnInit,
  computed,
  inject,
  input,
  signal
} from '@angular/core';

import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CrmStore } from '../../core/crm-store';

interface CatalogRecord {
  id: string;
  kind: string;
  parentId: string | null;
  label: string;
  address: string;
  description: string;
  rentCents: number | null;
  moveInStatus: string;
  availableFrom: string | null;
  listingUrl: string | null;
  version: unknown;
}

@Component({
  selector: 'crm-catalog',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="view-toolbar">
      <div>
        <h2>{{ unitsOnly() ? 'Rooms and units' : 'Property catalog' }}</h2>
        <small>Internal catalog records and draft configurations</small>
      </div>

      <div class="action-row">
        <button (click)="refresh()" [disabled]="busy()">
          Refresh catalog
        </button>

        @if (!unitsOnly()) {
          <button class="primary"
                  (click)="create('property')">
            + Add property
          </button>
        }

        <button class="primary" (click)="create('unit')">
          + Add unit
        </button>
      </div>
    </div>

    @if (error()) {
      <p class="error">{{ error() }}</p>
    }

    <div class="split-workspace">
      <section class="surface">
        <input type="search"
               placeholder="Search catalog"
               class="full-search"
               [ngModel]="search()"
               (ngModelChange)="search.set($event)">

        @for (row of filtered(); track row.id) {
          <button class="record-list-item"
                  [class.selected]="editing()?.id === row.id"
                  (click)="select(row)">

            <span class="property-avatar">⌂</span>

            <span class="catalog-identity">
              <strong>{{ row.label }}</strong>
              <small>{{ row.kind === 'unit' ? 'Room / unit' : 'Property' }}</small>
              <small>{{ row.address || 'Address not recorded' }}</small>
            </span>

            <span class="status-chip">Internal draft</span>
          </button>
        } @empty {
          <p class="empty">No matching catalog records.</p>
        }
      </section>

      @if (editing(); as row) {
        <section class="surface inspector-form">
          <header class="inspector-heading">
            <h2>{{ row.id ? 'Edit catalog record' : 'New catalog record' }}</h2>
            <button (click)="cancel()" aria-label="Close catalog editor">
              ×
            </button>
          </header>

          <form class="inspector-form"
                #catalogForm="ngForm"
                (ngSubmit)="save()">

            <div class="detail-grid">
              <label>
                Record type
                <select name="kind"
                        [(ngModel)]="row.kind"
                        [disabled]="!!row.id">
                  <option value="property">Property</option>
                  <option value="unit">Room or unit</option>
                </select>
              </label>

              @if (row.kind === 'unit') {
                <label>
                  Parent property
                  <select name="parent" required
                          [(ngModel)]="row.parentId">
                    <option value="">Select property</option>
                    @for (item of parents(); track item.id) {
                      <option [value]="item.id">
                        {{ item.label }}
                      </option>
                    }
                  </select>
                </label>
              }

              <label class="wide">
                Display name
                <input name="label"
                       required maxlength="100"
                       [(ngModel)]="row.label">
              </label>

              <label class="wide">
                Address
                <input name="address" maxlength="250"
                       [(ngModel)]="row.address">
              </label>

              <label>
                Monthly rent ($)
                <input type="number"
                       min="0.01"
                       step="0.01"
                       name="rent"
                       [(ngModel)]="rent">
              </label>

              <label>
                Availability
                <select name="availability"
                        [(ngModel)]="row.moveInStatus">
                  @for (state of statuses; track state) {
                    <option [value]="state">{{ state }}</option>
                  }
                </select>
              </label>

              <label>
                Earliest move-in
                <input type="date"
                       name="availableFrom"
                       [(ngModel)]="row.availableFrom">
              </label>

              <label class="wide">
                Listing URL
                <input type="url"
                       name="listingUrl"
                       [(ngModel)]="row.listingUrl">
              </label>

              <label class="wide">
                Description
                <textarea name="description"
                          maxlength="3000"
                          [(ngModel)]="row.description">
                </textarea>
              </label>
            </div>

            <p class="warning">
              Catalog records remain internal drafts.
              Creating a record does not publish a rental
              listing or enable public booking.
            </p>

            <div class="action-row">
              <button class="primary"
                      [disabled]="catalogForm.invalid ||
                        busy() || store.loading()">
                Save catalog record
              </button>

              <button type="button" (click)="cancel()">
                Cancel
              </button>
            </div>
          </form>
        </section>
      }
    </div>
  `
})
export class Catalog implements OnInit {
  readonly store = inject(CrmStore);
  readonly unitsOnly = input(false);

  readonly records = signal<CatalogRecord[]>([]);
  readonly editing = signal<CatalogRecord | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly search = signal('');

  rent: number | null = null;

  readonly statuses = [
    'unknown', 'available', 'future',
    'reserved', 'occupied', 'unavailable'
  ];

  readonly parents = computed(() => [
    { id: 'virginia', label: 'Detroit' },
    { id: 'ziegler', label: 'Dearborn Heights' },
    ...this.records().filter(row => row.kind === 'property')
      .map(row => ({
        id: row.id,
        label: row.label
      }))
  ]);

  readonly filtered = computed(() =>
    this.records().filter(row =>
      (!this.unitsOnly() || row.kind === 'unit') &&
      [row.label, row.address, row.description]
        .join(' ')
        .toLowerCase()
        .includes(this.search().toLowerCase())
    )
  );

  ngOnInit(): void {
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.busy()) return;

    this.busy.set(true);
    this.error.set('');

    try {
      if (!this.store.dashboard()?.combinedFGHEnabled) {
        throw Error('Catalog management is unavailable.');
      }

      const result = await this.store.api.get<{
        records: CatalogRecord[]
      }>('/api/staff/prospects/property-catalog');

      this.records.set(result.records);
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  canLeaveEditor(): boolean {
    return !this.editing() ||
      window.confirm('Discard unsaved catalog changes?');
  }

  select(row: CatalogRecord): void {
    if (!this.canLeaveEditor()) return;

    this.editing.set({ ...row });

    this.rent = row.rentCents === null
      ? null : row.rentCents / 100;
  }

  create(kind: string): void {
    if (!this.canLeaveEditor()) return;

    this.rent = null;

    this.editing.set({
      id: '',
      kind,
      parentId: null,
      label: '',
      address: '',
      description: '',
      rentCents: null,
      moveInStatus: 'unknown',
      availableFrom: null,
      listingUrl: null,
      version: null
    });
  }

  cancel(): void {
    if (this.canLeaveEditor()) {
      this.editing.set(null);
    }
  }

  async save(): Promise<void> {
    const row = this.editing();

    if (!row || this.busy() ||
        !this.store.dashboard()?.combinedFGHEnabled) return;

    if (!window.confirm(
      'Save this internal rental catalog record?'
    )) return;

    const saved = await this.store.mutate(
      '/api/staff/prospects/property-catalog',
      {
        action: row.id ? 'update' : 'create',
        ...(row.id ? {
          id: row.id,
          expectedVersion: row.version
        } : {}),
        kind: row.kind,
        parentId: row.kind === 'unit'
          ? row.parentId || null : null,
        label: row.label,
        address: row.address,
        description: row.description,
        rentCents: this.rent === null
          ? null : Math.round(Number(this.rent) * 100),
        availableFrom: row.availableFrom || null,
        moveInStatus: row.moveInStatus,
        listingUrl: row.listingUrl || null,
        confirmed: true
      },
      'Internal catalog record saved.'
    );

    if (saved) {
      this.editing.set(null);
      await this.refresh();
    }
  }
}
