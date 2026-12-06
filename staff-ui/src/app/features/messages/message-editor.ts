import {
  Component,
  effect,
  inject,
  input,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { CrmStore } from '../../core/crm-store';

interface MessageTemplate {
  id: string;
  platform: string;
  title: string;
  message: string;
  version: unknown;
}

@Component({
  selector: 'crm-message-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    @if (notice()) {
      <p class="notice" role="status">{{ notice() }}</p>
    }

    <div class="inspector-form">
      <label>Communication platform
        <select [ngModel]="platform()"
                (ngModelChange)="changePlatform($event)"
                [disabled]="busy()">
          @for (item of platforms; track item) {
            <option [value]="item">{{ item }}</option>
          }
        </select>
      </label>

      <label>Reusable template
        <select [ngModel]="templateId()"
                (ngModelChange)="selectTemplate($event)"
                [disabled]="busy()">
          <option value="">New template</option>
          @for (item of templates(); track item.id) {
            <option [value]="item.id">
              {{ item.platform }} | {{ item.title }}
            </option>
          }
        </select>
      </label>

      <label>Template name
        <input maxlength="100" [(ngModel)]="title">
      </label>

      <label>Template content
        <textarea maxlength="6000"
                  rows="5"
                  [(ngModel)]="message"></textarea>
      </label>

      <div class="action-row">
        <button (click)="saveTemplate()"
                [disabled]="busy()">
          Save template
        </button>

        @if (templateId()) {
          <button (click)="deleteTemplate()"
                  [disabled]="busy()">
            Delete template
          </button>
        }

        <button (click)="prepare()"
                [disabled]="busy()">
          Use template
        </button>
      </div>

      <h3 class="section-title">Personalized prospect link</h3>

      @if (engagementId() &&
           store.dashboard()?.personalizedLinksEnabled &&
           platform() !== 'Airbnb') {

        <p class="muted">
          Private, single-use link. Share only with
          the selected prospect.
        </p>

        <button (click)="generate()"
                [disabled]="busy()">
          Generate personalized link
        </button>

        @if (link()) {
          <input readonly
                 autocomplete="off"
                 aria-label="Private prospect link"
                 [value]="link()">

          <button (click)="prepare()">
            Insert link into response
          </button>
        }
      }

      @if (platform() === 'Airbnb') {
        <p class="warning">
          Keep Airbnb booking communications on Airbnb.
          External handoff links are disabled.
        </p>
      }

      <label>Prepared response
        <textarea rows="7"
                  maxlength="10000"
                  [ngModel]="draft()"
                  (ngModelChange)="draft.set($event);
                    confirmed.set(false)">
        </textarea>
      </label>

      <label class="checkbox-label">
        <input type="checkbox"
               [ngModel]="confirmed()"
               (ngModelChange)="confirmed.set($event)">
        I reviewed the message and intended recipient.
      </label>

      <button class="primary"
              [disabled]="busy() || !confirmed() || !draft().trim()"
              (click)="copy()">
        Copy response
      </button>

      <small>No message is sent automatically.</small>
    </div>
  `
})
export class MessageEditor {
  readonly store = inject(CrmStore);
  readonly engagementId = input('');

  readonly templates = signal<MessageTemplate[]>([]);
  readonly templateId = signal('');
  readonly platform = signal('Zillow');
  readonly link = signal('');
  readonly draft = signal('');
  readonly confirmed = signal(false);

  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  readonly platforms = [
    'Zillow', 'Facebook Marketplace', 'Furnished Finder',
    'Craigslist', 'Airbnb', 'Email', 'SMS', 'Other'
  ];

  title = '';
  message = '';

  private copiedDraft = '';

  hasUnsavedChanges(): boolean {
    const template=this.templates().find(
      row=>row.id===this.templateId()
    );

    const templateChanged =
      this.title !== (template?.title ?? '') ||
      this.message !== (template?.message ?? '');

    const draftChanged =
      !!this.draft() &&
      this.draft() !== this.copiedDraft;

    const uncopiedLink =
      !!this.link() &&
      !this.copiedDraft.includes(this.link());

    return templateChanged ||
      draftChanged ||
      uncopiedLink;
  }

  private sequence = 0;

  constructor() {
    effect(() => {
      this.engagementId();
      this.clearPrivate();
      void this.refreshTemplates();
    });
  }

  clearPrivate(): void {
    this.copiedDraft = '';
    this.sequence++;
    this.link.set('');
    this.draft.set('');
    this.confirmed.set(false);
    this.notice.set('');
  }

  changePlatform(value: string): void {
    this.platform.set(value);
    this.clearPrivate();
  }

  selectTemplate(id: string): void {
    const row = this.templates().find(t => t.id === id);

    this.templateId.set(id);
    this.title = row?.title ?? '';
    this.message = row?.message ?? '';

    if (row) this.platform.set(row.platform);

    this.clearPrivate();
  }

  async refreshTemplates(): Promise<void> {
    try {
      if (!this.store.dashboard()?.combinedFGHEnabled) {
        throw Error('Communication tools are unavailable.');
      }

      const result = await this.store.api.get<{
        templates: MessageTemplate[]
      }>('/api/staff/prospects/templates');

      this.templates.set(result.templates);
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    }
  }

  async saveTemplate(): Promise<void> {
    if (this.busy() ||
        !this.store.dashboard()?.combinedFGHEnabled) return;

    this.error.set('');

    if (!this.title.trim() || !this.message.trim()) {
      this.error.set('Provide a template name and message.');
      return;
    }

    if (/#resume=/i.test(this.message)) {
      this.error.set(
        'Private prospect links cannot be stored in reusable templates.'
      );
      return;
    }

    if (!window.confirm('Save this reusable template?')) return;

    const row = this.templates().find(
      t => t.id === this.templateId()
    );

    this.busy.set(true);

    try {
      await this.store.api.post(
        '/api/staff/prospects/templates',
        {
          action: row ? 'update' : 'create',
          ...(row ? {
            id: row.id,
            expectedVersion: row.version
          } : {}),
          platform: this.platform(),
          title: this.title,
          message: this.message,
          confirmed: true
        }
      );

      await this.refreshTemplates();

      this.notice.set('Template saved.');
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async deleteTemplate(): Promise<void> {
    const row = this.templates().find(
      t => t.id === this.templateId()
    );

    if (!row || this.busy() ||
        !this.store.dashboard()?.combinedFGHEnabled) return;

    if (!window.confirm('Delete template: ' + row.title + '?')) {
      return;
    }

    this.busy.set(true);

    try {
      await this.store.api.post(
        '/api/staff/prospects/templates',
        {
          action: 'delete',
          id: row.id,
          expectedVersion: row.version,
          confirmed: true
        }
      );

      this.selectTemplate('');
      await this.refreshTemplates();
      this.notice.set('Template deleted.');
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async generate(): Promise<void> {
    const id = this.engagementId();

    if (!id || this.busy() ||
        this.platform() === 'Airbnb' ||
        !this.store.dashboard()?.combinedFGHEnabled ||
        !this.store.dashboard()?.personalizedLinksEnabled) {
      return;
    }

    if (!window.confirm(
      'Generate a private link for this selected prospect?'
    )) return;

    this.clearPrivate();

    const sequence = this.sequence;

    this.busy.set(true);

    try {
      const result = await this.store.api.post<{
        url: string;
        expiresAt: string;
      }>(
        this.store.api.prospectUrl(id) + '/personalized-link',
        { confirmed: true }
      );

      if (sequence !== this.sequence ||
          id !== this.engagementId() ||
          this.platform() === 'Airbnb') return;

      this.link.set(result.url);
      this.notice.set('Private link generated.');
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async prepare(): Promise<void> {
    const id = this.engagementId();
    const sequence = this.sequence;

    if (this.busy()) return;

    this.error.set('');
    this.confirmed.set(false);
    this.busy.set(true);

    try {
      let result = this.message;

      if (/#resume=/i.test(result)) {
        throw Error(
          'Remove private links from the reusable template first.'
        );
      }

      if (id) {
        const [contact, unit, catalog] = await Promise.all([
          this.store.api.contact(id),
          this.store.api.get<{
            propertyId: string;
            requestedOfferingId?: string
          }>(this.store.api.prospectUrl(id) + '/unit'),
          this.store.api.get<{
            existingOfferings: {
              offeringId: string;
              label: string;
            }[]
          }>('/api/staff/prospects/property-catalog')
        ]);

        if (sequence !== this.sequence ||
            id !== this.engagementId()) return;

        const values: Record<string, string> = {
          firstName: contact.name.trim().split(/\s+/)[0],
          fullName: contact.name,
          propertyName: unit.propertyId === 'virginia'
            ? 'Detroit'
            : unit.propertyId === 'ziegler'
              ? 'Dearborn Heights' : '',
          unitName: catalog.existingOfferings.find(
            row => row.offeringId === unit.requestedOfferingId
          )?.label ?? '',
          agentLink: this.platform() === 'Airbnb'
            ? ''
            : this.link() ||
              'https://rentals.altruisticdevelopment.com/',
          prospectLink: this.platform() === 'Airbnb'
            ? '' : this.link()
        };

        result = result.replace(
          /\{\{([^}]+)\}\}/g,
          (match, key: string) => values[key] || match
        );

        if (this.link() &&
            this.platform() !== 'Airbnb' &&
            !result.includes(this.link())) {

          result = result.trim() + '\n\n' + this.link();
        }
      }

      this.draft.set(result);
    } catch (error) {
      this.error.set(this.store.api.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async copy(): Promise<void> {
    const value = this.draft();

    if (!this.confirmed() || !value.trim() ||
        this.busy()) return;

    if (/\{\{[^}]+\}\}/.test(value)) {
      this.error.set('Complete the remaining template variables.');
      return;
    }

    if (this.platform() === 'Airbnb' &&
        /https?:\/\/|www\.|@[a-z0-9.-]+\.[a-z]{2,}/i.test(value)) {
      this.error.set('Remove external handoff information.');
      return;
    }

    const privateLinks = value.match(
      /https:\/\/[^\s<>"']+\/#resume=[A-Za-z0-9_-]+/g
    ) || [];

    if (privateLinks.some(link => link !== this.link())) {
      this.error.set('A different private prospect link was found.');
      return;
    }

    try {
      await navigator.clipboard.writeText(value);
      this.copiedDraft = value;
      this.notice.set('Response copied. No message was sent.');
    } catch {
      this.error.set(
        'Clipboard unavailable. Select and copy the reviewed response.'
      );
    }
  }
}
