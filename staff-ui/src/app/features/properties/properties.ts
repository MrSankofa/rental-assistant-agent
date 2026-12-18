import {
  Component,
  inject,
  signal
} from '@angular/core';

import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { Catalog } from './catalog';
import { ApplicationLinks } from './application-links';
import { UnitEditor } from './unit-editor';
import { CrmStore } from '../../core/crm-store';
import { Offering } from '../../core/models';

@Component({
  selector: 'crm-properties',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    Catalog,
    ApplicationLinks,
    UnitEditor
  ],
  template: `
    <nav class="tabs">
      @for (item of tabs; track item) {
        <button [class.active]="tab() === item"
                (click)="tab.set(item)">
          {{ item }}
        </button>
      }
    </nav>

    @if (tab() === 'Inventory') {
      <div class="view-toolbar">
        <h2>Rental inventory</h2>
        <button (click)="store.loadInventory()">
          Refresh inventory
        </button>
      </div>

      <div class="inventory-metrics">
        <article class="metric-card">
          <div>
            <strong>{{ store.offerings().length }}</strong>
            <span>Rental offerings</span>
          </div>
        </article>

        <article class="metric-card" data-tone="green">
          <div>
            <strong>{{ availableCount() }}</strong>
            <span>Available now</span>
          </div>
        </article>

        <article class="metric-card">
          <div>
            <strong>{{ futureCount() }}</strong>
            <span>Future availability</span>
          </div>
        </article>
      </div>

      <div class="split-workspace">
        <section class="surface">
          <input type="search"
                 class="full-search"
                 placeholder="Search rental offerings"
                 [ngModel]="inventorySearch()"
                 (ngModelChange)="inventorySearch.set($event)">

          @for (row of visibleInventory(); track row.offeringId) {
            <button class="record-list-item"
                    [class.selected]="selected()?.offeringId === row.offeringId"
                    (click)="select(row)">
              <span class="property-avatar">⌂</span>
              <span>
                <strong>{{ row.label }}</strong>
                <small>{{ row.moveInStatus }}</small>
              </span>
              <strong>
                {{ row.rentCents === null ? 'Not set'
                   : (row.rentCents / 100 | currency:'USD':'symbol':'1.0-0') }}
              </strong>
            </button>
          } @empty {
            <p class="empty">No inventory loaded.</p>
          }
        </section>

        @if (selected(); as row) {
          <section class="surface inspector-form">
            <h2>{{ row.label }}</h2>

            <label>
              Monthly rent ($)
              <input type="number"
                     min="0.01"
                     step="0.01"
                     [ngModel]="rent()"
                     (ngModelChange)="rent.set($event); confirmed.set(false)">
            </label>

            @if (
              row.offeringId === 'ziegler-home' &&
              row.financialConfiguration;
              as financial
            ) {
              <h3>Rental financial terms</h3>

              <p class="muted">
                Published changes apply to new estimates.
                Existing signed leases are not changed.
              </p>

              @if (!row.financialConfigurationPublished) {
                <p class="warning">
                  Review the initial financial configuration
                  before publishing.
                </p>
              }

              @for (
                field of financialMoneyFields;
                track field.key
              ) {
                <label>
                  {{ field.label }}
                  <input type="number"
                         min="0"
                         step="0.01"
                         [ngModel]="financial[field.key] / 100"
                         (ngModelChange)="setFinancialMoney(field.key, $event)">
                </label>
              }

              <label>
                Lease duration in months
                <input type="number"
                       min="1"
                       max="120"
                       step="1"
                       [(ngModel)]="financial.leaseTermMonths"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <label>
                Maximum standard pets
                <input type="number"
                       min="0"
                       max="20"
                       step="1"
                       [(ngModel)]="financial.maximumPets"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <label>
                Maximum pet weight (pounds)
                <input type="number"
                       min="1"
                       step="1"
                       [(ngModel)]="financial.maximumPetWeightPounds"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <label>
                Configured maximum occupancy
                <input type="number"
                       min="1"
                       step="1"
                       [(ngModel)]="financial.maximumOccupancy"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <p class="muted">
                Assistance animals and lawful accommodations
                require separate handling.
              </p>

              <label>
                Earliest showing date
                <input type="date"
                       [(ngModel)]="financial.earliestShowing"
                       (ngModelChange)="confirmed.set(false)">
              </label>

              <p class="muted">
                This date is communicated by the agent.
                Calendly appointment availability must also
                be configured and verified separately.
              </p>

              @if (financialError()) {
                <p class="error" role="alert">
                  {{ financialError() }}
                </p>
              }
            }

            <label>
              Availability
              <select [(ngModel)]="row.moveInStatus"
                     (ngModelChange)="confirmed.set(false)">
                @for (state of availability; track state) {
                  <option [value]="state">{{ state }}</option>
                }
              </select>
            </label>

            <label>Earliest move-in
              <input type="date"
                     [(ngModel)]="row.availableFrom"
                     (ngModelChange)="confirmed.set(false)">
            </label>

            <label class="checkbox-label">
              <input type="checkbox"
                     [(ngModel)]="row.acceptingInquiries"
                     (ngModelChange)="confirmed.set(false)">
              Accept rental inquiries
            </label>

            <label class="checkbox-label">
              <input type="checkbox"
                     [(ngModel)]="row.acceptingTourRequests"
                     (ngModelChange)="confirmed.set(false)">
              Accept tour requests
            </label>

            <label class="checkbox-label">
              <input type="checkbox"
                     [(ngModel)]="row.acceptingApplications"
                     (ngModelChange)="confirmed.set(false)">
              Accept applications
            </label>

            <label>Zillow listing URL
              <input type="url"
                     [(ngModel)]="row.listingUrl"
                     (ngModelChange)="confirmed.set(false)">
            </label>

            <label class="checkbox-label">
              <input type="checkbox"
                     [ngModel]="confirmed()"
                     (ngModelChange)="confirmed.set($event)">
              I verified these public rental details.
            </label>

            <button class="primary"
                    [disabled]="!confirmed() ||
                      store.loading() || !!financialError()"
                    (click)="save()">
              Publish rental information
            </button>
          </section>
        }
      </div>
    } @else if (tab() === 'Catalog' || tab() === 'Units') {
      @if (store.dashboard()?.combinedFGHEnabled) {
        <crm-catalog [unitsOnly]="tab() === 'Units'"/>
      } @else {
        <p class="warning">Catalog management is unavailable.</p>
      }
    } @else if (tab() === 'Assignments') {
      @if (store.dashboard()?.combinedFGHEnabled) {
        <div class="split-workspace">
          <section class="surface inspector-form">
            <h2>Prospect room preferences</h2>

            <label>Select prospect
              <select [ngModel]="assignmentId()"
                      (ngModelChange)="assignmentId.set($event)">
                <option value="">Choose a prospect</option>
                @for (p of store.prospects(); track p.id) {
                  <option [value]="p.id">
                    {{ p.contact?.name }}
                  </option>
                }
              </select>
            </label>
          </section>

          @if (assignmentId()) {
            <section class="surface">
              <crm-unit-editor [engagementId]="assignmentId()"/>
            </section>
          }
        </div>
      }
    } @else {
      <crm-application-links/>
    }
  `
})
export class Properties {
  readonly store = inject(CrmStore);

  readonly tabs = [
    'Inventory', 'Catalog', 'Units',
    'Assignments', 'Application links'
  ];

  readonly availability = [
    'unknown', 'available', 'future',
    'reserved', 'occupied', 'unavailable'
  ];

  readonly tab = signal('Inventory');
  readonly assignmentId = signal('');
  readonly inventorySearch = signal('');

  visibleInventory(): Offering[] {
    return this.store.offerings().filter(row =>
      row.label.toLowerCase().includes(
        this.inventorySearch().toLowerCase()
      )
    );
  }

  availableCount(): number {
    return this.store.offerings().filter(
      row => row.moveInStatus === 'available'
    ).length;
  }

  futureCount(): number {
    return this.store.offerings().filter(
      row => row.moveInStatus === 'future'
    ).length;
  }
  readonly selected = signal<Offering | null>(null);
  readonly rent = signal<number | null>(null);
  readonly confirmed = signal(false);

  readonly financialMoneyFields: {
    key: 'depositCents' |
         'monthlyPetRentCents' |
         'applicationFeeCents';
    label: string;
  }[] = [
    {
      key: 'depositCents',
      label: 'Security deposit ($)'
    },
    {
      key: 'monthlyPetRentCents',
      label: 'Monthly rent per approved pet ($)'
    },
    {
      key: 'applicationFeeCents',
      label: 'Application fee ($)'
    }
  ];

  setFinancialMoney(
    key: 'depositCents' |
         'monthlyPetRentCents' |
         'applicationFeeCents',
    value: number | null
  ): void {
    const row=this.selected();

    if (!row?.financialConfiguration) return;

    const cents=value === null ||
      !Number.isFinite(value)
        ? -1
        : Math.round(value * 100);

    this.selected.set({
      ...row,
      financialConfiguration: {
        ...row.financialConfiguration,
        [key]: cents
      }
    });

    this.confirmed.set(false);
  }

  financialError(): string {
    const row=this.selected();

    if (row?.offeringId !== 'ziegler-home') {
      return '';
    }

    const financial=row.financialConfiguration;
    const rent=this.rent();

    if (!financial) {
      return 'Financial configuration is unavailable. Refresh inventory.';
    }

    if (
      rent === null ||
      !Number.isFinite(rent) ||
      rent <= 0 ||
      rent > 1000000
    ) {
      return 'Enter a valid positive monthly rent.';
    }

    const rentCents=Math.round(rent * 100);

    const checks: [number, number, number, string][] = [
      [financial.depositCents, 0, 100000000, 'Security deposit'],
      [financial.monthlyPetRentCents, 0, 100000000, 'Pet rent'],
      [financial.applicationFeeCents, 0, 100000000, 'Application fee'],
      [financial.leaseTermMonths, 1, 120, 'Lease duration'],
      [financial.maximumPets, 0, 20, 'Maximum pets'],
      [financial.maximumPetWeightPounds, 1, 1000, 'Pet weight'],
      [financial.maximumOccupancy, 1, 100, 'Occupancy']
    ];

    for (const [value,min,max,label] of checks) {
      if (
        !Number.isSafeInteger(value) ||
        value < min ||
        value > max
      ) {
        return label + ' has an invalid value.';
      }
    }

    if (financial.depositCents * 2 > rentCents * 3) {
      return 'Security deposit exceeds the configured limit.';
    }

    if (!financial.earliestShowing) {
      return 'Enter the earliest showing date.';
    }

    return '';
  }

  select(row: Offering): void {
    this.selected.set({
      ...row,
      ...(row.financialConfiguration ? {
        financialConfiguration: {
          ...row.financialConfiguration
        }
      } : {})
    });
    this.rent.set(
      row.rentCents === null ? null : row.rentCents / 100
    );
    this.confirmed.set(false);
  }

  async save(): Promise<void> {
    const row = this.selected();

    if (!row || !this.confirmed() ||
        this.financialError() ||
        !this.store.dashboard()?.rentalInventoryEnabled) {
      return;
    }

    const saved = await this.store.mutate(
      '/api/staff/rental-inventory/'
        + encodeURIComponent(row.offeringId),
      {
        rentCents: this.rent() === null
          ? null : Math.round(Number(this.rent()) * 100),
        moveInStatus: row.moveInStatus,
        availableFrom: row.availableFrom || null,
        acceptingInquiries: row.acceptingInquiries,
        acceptingTourRequests: row.acceptingTourRequests,
        acceptingApplications: row.acceptingApplications,
        listingUrl: row.listingUrl || null,

        ...(row.offeringId === 'ziegler-home' &&
            row.financialConfiguration ? {
          financialConfiguration: {
            ...row.financialConfiguration
          }
        } : {}),

        confirmed: true,
        expectedVersion: row.version
      },
      'Rental information published.'
    );

    if (saved) {
      this.selected.set(null);
      this.confirmed.set(false);
      await this.store.loadInventory();
    }
  }
}
