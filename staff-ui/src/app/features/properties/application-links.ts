import {
  Component,
  effect,
  inject,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { CrmStore } from '../../core/crm-store';

export interface ApplicationLink {
  propertyId: string;
  propertyName: string;
  url: string | null;
  active: boolean;
}

@Component({
  selector: 'crm-application-links',
  standalone: true,
  imports: [FormsModule],
  template: `
    <section class="surface">
      <h2>Property application links</h2>

      <p class="muted">
        Manage official Zillow application links.
        Saving does not send invitations or approve applications.
      </p>

      @if (store.dashboard()?.propertyApplicationLinksEnabled) {
        <div class="application-link-grid">
          @for (row of records(); track row.propertyId) {
            <article class="surface inspector-form">
              <header class="inspector-heading">
                <h3>{{ row.propertyName }}</h3>
                <span class="status-chip">
                  {{ row.active ? 'Active' : 'Inactive' }}
                </span>
              </header>

              <form class="inspector-form"
                    #linkForm="ngForm"
                    (ngSubmit)="save(row)">

                <label>Official application URL
                  <input name="url"
                         type="url"
                         maxlength="500"
                         [required]="row.active"
                         [(ngModel)]="row.url">
                </label>

                <label class="checkbox-label">
                  <input name="active"
                         type="checkbox"
                         [(ngModel)]="row.active">
                  Enable application invitation review
                </label>

                <button class="primary"
                        [disabled]="linkForm.invalid ||
                          store.loading()">
                  Save application link
                </button>
              </form>
            </article>
          } @empty {
            <p class="empty">No application link records returned.</p>
          }
        </div>
      } @else {
        <p class="warning">
          Application-link management is not enabled
          in this workspace.
        </p>
      }
    </section>
  `
})
export class ApplicationLinks {
  readonly store = inject(CrmStore);
  readonly records = signal<ApplicationLink[]>([]);

  constructor() {
    effect(() => {
      this.records.set(
        (this.store.dashboard()?.propertyApplicationLinks ?? [])
          .map(row => ({ ...row }))
      );
    });
  }

  async save(row: ApplicationLink): Promise<void> {
    if (!this.store.dashboard()?.propertyApplicationLinksEnabled ||
        this.store.loading()) return;

    if (!window.confirm(
      'I verified this property listing and application URL. ' +
      'Save configuration without sending invitations?'
    )) return;

    await this.store.mutate(
      '/api/staff/properties/' +
      encodeURIComponent(row.propertyId) +
      '/application-link',
      {
        url: row.url?.trim() || null,
        active: row.active,
        confirmed: true
      },
      'Application link configuration saved.'
    );
  }
}
