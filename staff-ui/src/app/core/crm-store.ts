import {
  Injectable,
  computed,
  inject,
  signal
} from '@angular/core';

import { CrmApi } from './crm-api';
import { Dashboard, Offering } from './models';

@Injectable({ providedIn: 'root' })
export class CrmStore {
  readonly api = inject(CrmApi);

  readonly dashboard = signal<Dashboard | null>(null);
  readonly offerings = signal<Offering[]>([]);
  readonly selectedId = signal<string | null>(null);

  readonly loading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  readonly prospects = computed(
    () => this.dashboard()?.pipeline ?? []
  );

  readonly deferredProspects = computed(
    () => this.dashboard()?.deferredProspects ?? []
  );

  readonly selected = computed(
    () => [
      ...this.prospects(),
      ...this.deferredProspects()
    ].find(
      p => p.id === this.selectedId()
    ) ?? null
  );

  readonly selectedActive = computed(() =>
    this.prospects().find(
      prospect => prospect.id === this.selectedId()
    ) ?? null
  );

  readonly selectedDeferred = computed(() =>
    this.deferredProspects().find(
      prospect => prospect.id === this.selectedId()
    ) ?? null
  );

  private sequence = 0;

  async reload(): Promise<boolean> {
    const sequence = ++this.sequence;

    this.loading.set(true);
    this.error.set('');

    try {
      const data = await this.api.dashboard();

      if (sequence !== this.sequence) return false;

      this.dashboard.set(data);

      if (!this.selected()) {
        this.selectedId.set(null);
      }

      return true;
    } catch (error) {
      if (sequence === this.sequence) {
        this.error.set(this.api.errorMessage(error));
      }

      return false;
    } finally {
      if (sequence === this.sequence) {
        this.loading.set(false);
      }
    }
  }

  async loadInventory(): Promise<void> {
    this.offerings.set([]);

    if (!this.dashboard()?.rentalInventoryEnabled) {
      return;
    }

    try {
      const data = await this.api.inventory();
      this.offerings.set(data.offerings);
    } catch (error) {
      this.error.set(this.api.errorMessage(error));
    }
  }

  async mutate(
    url: string,
    body: unknown,
    message: string
  ): Promise<boolean> {
    if (this.loading()) return false;

    this.loading.set(true);
    this.error.set('');
    this.notice.set('');

    try {
      await this.api.post(url, body);
    } catch (error) {
      this.error.set(this.api.errorMessage(error));
      this.loading.set(false);
      return false;
    }

    const refreshed = await this.reload();

    this.notice.set(refreshed
      ? message
      : 'Saved, but refresh failed. Refresh before another edit.'
    );

    return true;
  }
}
