import {
  Component,
  effect,
  inject,
  input,
  signal
} from '@angular/core';

import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { ProspectHistory } from '../history/prospect-history';
import { formatDetroitTime } from '../../core/appointment-time';
import { eligibleMilestones } from '../milestones/milestone-policy';
import { WorkspaceNavigation } from '../../core/workspace-navigation';
import { WorkspaceActions } from '../../core/workspace-actions';
import { CrmStore } from '../../core/crm-store';

import {
  Prospect,
  EditableContact,
  EditableInquiry,
  propertyLabel
} from '../../core/models';

import { StatusChip } from '../../shared/status-chip';

@Component({
  selector: 'crm-prospect-inspector',
  standalone: true,
  imports: [CommonModule, FormsModule, StatusChip, ProspectHistory],
  templateUrl: './prospect-inspector.html'
})
export class ProspectInspector {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);
  readonly navigation = inject(WorkspaceNavigation);

  openLeaseTools(): void {
    this.navigation.openLeases(this.prospect().id);
  }


  readonly copied = signal(false);

  readonly notesEditing = signal(false);
  readonly notesBusy = signal(false);
  readonly notesError = signal('');

  notesDraft = '';

  private notesRecord: {
    engagementId: string;
    version: string;
    preferredMoveInDate: string | null;
    staffMilestoneDueAt: string | null;
    staffNotes: string;
  } | null = null;

  async editNotes(): Promise<void> {
    if (!this.store.dashboard()?.planningEnabled ||
        this.notesBusy() || this.store.loading()) return;

    const id=this.prospect().id;

    this.notesBusy.set(true);
    this.notesError.set('');

    try {
      const row=await this.store.api.get<{
        engagementId: string;
        version: string;
        preferredMoveInDate: string | null;
        staffMilestoneDueAt: string | null;
        staffNotes: string;
      }>(
        this.store.api.prospectUrl(id)+'/planning'
      );

      if (this.prospect().id!==id ||
          row.engagementId!==id) return;

      this.notesRecord=row;
      this.notesDraft=row.staffNotes || '';
      this.notesEditing.set(true);
    } catch(error) {
      this.notesError.set(
        this.store.api.errorMessage(error)
      );
    } finally {
      this.notesBusy.set(false);
    }
  }

  cancelNotes(): void {
    this.notesEditing.set(false);
    this.notesRecord=null;
    this.notesDraft='';
    this.notesError.set('');
  }

  async saveNotes(): Promise<void> {
    const row=this.notesRecord;

    if (!row || this.notesBusy() ||
        this.store.loading() ||
        !this.store.dashboard()?.planningEnabled ||
        row.engagementId!==this.prospect().id) return;

    if (this.notesDraft.trim().length>2000) {
      this.notesError.set(
        'Staff notes cannot exceed 2,000 characters.'
      );
      return;
    }

    this.notesBusy.set(true);

    try {
      const saved=await this.store.mutate(
        this.store.api.prospectUrl(row.engagementId)
          +'/planning',
        {
          preferredMoveInDate:row.preferredMoveInDate,
          staffMilestoneDueAt:row.staffMilestoneDueAt,
          staffNotes:this.notesDraft.trim(),
          expectedVersion:row.version,
          confirmed:true
        },
        'Private staff notes saved.'
      );

      if(saved) this.cancelNotes();
      else this.notesError.set(this.store.error());
    } finally {
      this.notesBusy.set(false);
    }
  }

  unitName(): string {
    const id=this.prospect().requestedOfferingId;

    if(!id) return 'Not assigned';

    return this.store.offerings().find(
      row=>row.offeringId===id
    )?.label || 'Assigned offering unavailable';
  }


  async copyEmail(): Promise<void> {
    const email = this.contact()?.email
      || this.prospect().contact?.email;

    if (!email) return;

    try {
      await navigator.clipboard.writeText(email);
      this.copied.set(true);
    } catch {
      this.error.set('Unable to copy email.');
    }
  }
  readonly prospect = input.required<Prospect>();
  readonly propertyLabel = propertyLabel;
  readonly formatTime = formatDetroitTime;

  readonly tab = signal('Details');

  readonly contact = signal<EditableContact | null>(null);
  readonly inquiry = signal<EditableInquiry | null>(null);

  readonly error = signal('');
  readonly busy = signal(false);

  readonly contactEditing = signal(false);
  readonly inquiryEditing = signal(false);

  readonly confirmed = signal(false);

  private sequence = 0;

  constructor() {
    effect(() => {
      const p = this.prospect();

      this.cancelNotes();
      this.copied.set(false);

      this.contact.set(null);
      this.inquiry.set(null);
      this.contactEditing.set(false);
      this.inquiryEditing.set(false);
      this.confirmed.set(false);
      this.error.set('');

      void this.load(p.id);
    });
  }

  async load(id: string): Promise<void> {
    const sequence = ++this.sequence;

    if (!this.store.dashboard()?.ownerProspectsEnabled) {
      return;
    }

    try {
      const contact = await this.store.api.contact(id);

      if (sequence !== this.sequence) return;

      this.contact.set(contact);

      if (this.store.dashboard()?.fullContactEditEnabled) {
        const inquiry = await this.store.api.inquiry(id);

        if (sequence !== this.sequence) return;

        this.inquiry.set(inquiry);
      }
    } catch (error) {
      if (sequence === this.sequence) {
        this.error.set(
          this.store.api.errorMessage(error)
        );
      }
    }
  }

  async saveContact(): Promise<void> {
    const record = this.contact();

    if (!record || !this.confirmed() || this.busy()) {
      return;
    }

    if (!/^c_[a-f0-9]{40}$/.test(record.contactId)) {
      this.error.set('Invalid contact reference');
      return;
    }

    this.busy.set(true);

    const live = this.store.dashboard()?.workspace === 'live';

    const full =
      this.store.dashboard()?.fullContactEditEnabled;

    const managed =
      this.store.dashboard()?.contactIdentitiesEnabled === true;

    try {
      const saved = await this.store.mutate(
        '/api/staff/prospects/' + record.contactId,
        {
          name: record.name,
          ...(!managed && (!live || full)
            ? { email: record.email ?? '' } : {}),
          ...(!managed && live && full
            ? { phone: record.phone ?? '' } : {}),
          expectedVersion: record.version,
          confirmed: true
        },
        'Contact updated. Rental history preserved.'
      );

      if (saved) {
        this.contactEditing.set(false);
        this.confirmed.set(false);
      }
    } finally {
      this.busy.set(false);
    }
  }

  async saveInquiry(): Promise<void> {
    const record = this.inquiry();

    if (!record || !this.confirmed() || this.busy()) {
      return;
    }

    if (record.engagementId !== this.prospect().id) {
      this.error.set('Inquiry selection changed.');
      return;
    }

    this.busy.set(true);

    try {
      const saved = await this.store.mutate(
        this.store.api.prospectUrl(record.engagementId)
          + '/edit',
        {
          targetId: record.targetId,
          interest: record.interest,
          source: record.source,
          staffNotes: record.staffNotes,
          expectedVersion: record.version,
          confirmed: true
        },
        'Rental inquiry updated.'
      );

      if (saved) {
        this.inquiryEditing.set(false);
        this.confirmed.set(false);
      }
    } finally {
      this.busy.set(false);
    }
  }

  cancelEdit(): void {
    this.contactEditing.set(false);
    this.inquiryEditing.set(false);
    this.confirmed.set(false);
    void this.load(this.prospect().id);
  }

  milestoneAvailable(): boolean {
    const data = this.store.dashboard();
    const p = this.prospect();

    return eligibleMilestones(
      p.stage,
      data?.workspace ?? '',
      data?.actionsEnabled === true,
      data?.phase24Enabled === true
    ).length > 0 ||
    (
      data?.workspace === 'live' &&
      data.phase24Enabled === true &&
      p.handoff?.decision?.status === 'approved' &&
      !['DENIED','WITHDRAWN'].includes(p.stage)
    ) ||
    (
      data?.workspace === 'live' &&
      data.outcomeActionsEnabled === true &&
      p.stage === 'TOUR_SCHEDULED' &&
      (data.outcomeBookings ?? []).some(
        b => b.engagementId === p.id
      )
    );
  }

}
