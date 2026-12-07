import {
  Component,
  computed,
  inject,
  signal
} from '@angular/core';

import {
  CommonModule,
  DatePipe
} from '@angular/common';

import { FormsModule } from '@angular/forms';

import {
  BOARD_GROUPS,
  boardGroup
} from '../../core/pipeline-policy';

import {
  requiresOperationalAttention,
  appointmentLabel
} from '../../core/calendly-policy';

import {
  AppointmentTab,
  appointmentStatusLabel,
  appointmentSourceLabel,
  filterAppointments,
  formatDetroitTime,
  reviewLabel
} from '../../core/appointment-policy';

import { WorkspaceActions } from '../../core/workspace-actions';
import { CrmStore } from '../../core/crm-store';

import {
  Prospect,
  propertyLabel
} from '../../core/models';

import { StatusChip } from '../../shared/status-chip';
import { ProspectInspector } from './prospect-inspector';

@Component({
  selector: 'crm-pipeline',
  standalone: true,
  imports: [
    CommonModule,
    DatePipe,
    FormsModule,
    StatusChip,
    ProspectInspector
  ],
  templateUrl: './pipeline.html'
})
export class Pipeline {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);
  readonly menuId = signal<string | null>(null);

  readonly pageNumbers = computed(() =>
    Array.from(
      { length: this.pageCount() },
      (_, i) => i + 1
    )
  );

  dueAt(p: Prospect): string | undefined {
    if (p.staffMilestoneDueAt) {
      return p.staffMilestoneDueAt;
    }

    return this.store.dashboard()?.tasks
      .filter(task =>
        task.engagementId === p.id &&
        !!task.dueAt &&
        ['pending-approval','awaiting-application-link']
          .includes(task.status)
      )
      .map(task => task.dueAt!)
      .sort()[0];
  }
  readonly propertyLabel = propertyLabel;

  readonly search = signal('');
  readonly property = signal('');
  readonly stage = signal('');
  readonly attentionOnly = signal(false);
  readonly sort = signal('recent');
  readonly view = signal('list');
  readonly page = signal(1);
  readonly pageSize = 6;

  readonly checked = signal<string[]>([]);

  readonly stages = computed(
    () => Array.from(new Set(
      this.store.prospects().map(p => p.stage)
    )).sort()
  );

  readonly reconciliation = computed(
    () => this.store.dashboard()?.calendlyReconciliation
  );

  readonly appointmentWorkspace = computed(
    () => this.store.dashboard()?.appointmentWorkspace
  );

  readonly appointmentTab =
    signal<AppointmentTab>('upcoming');

  readonly appointmentTabs: {
    value: AppointmentTab;
    label: string;
  }[] = [
    {value:'upcoming',label:'Upcoming'},
    {value:'review',label:'Needs review'},
    {value:'past',label:'Past'}
  ];

  readonly appointmentLimit = signal(5);

  readonly filteredAppointments = computed(() =>
    filterAppointments(
      this.appointmentWorkspace()?.appointments ?? [],
      this.appointmentTab(),
      this.property()
    )
  );

  readonly appointmentStatusLabel =
    appointmentStatusLabel;

  readonly appointmentSourceLabel =
    appointmentSourceLabel;

  readonly formatDetroitTime =
    formatDetroitTime;

  readonly reviewLabel = reviewLabel;

  setAppointmentTab(tab: AppointmentTab): void {
    this.appointmentTab.set(tab);
    this.appointmentLimit.set(5);
  }


  readonly operationalIssues = computed(() => {
    const report=this.reconciliation();

    return [
      ...(report?.issues ?? []),
      ...(report?.historicalExceptions ?? [])
    ];
  });

  readonly visibleIssueCount = signal(5);

  needsAttention(p: Prospect): boolean {
    return requiresOperationalAttention(
      p.stage,p.id,this.reconciliation()
    );
  }

  tourStatus(p: Prospect): string {
    return appointmentLabel(
      p.id,this.reconciliation()
    );
  }

  canOpenIssue(id: string | null): boolean {
    return !!id && this.store.prospects()
      .some(p=>p.id===id);
  }

  openIssue(id: string | null): void {
    if(this.canOpenIssue(id)){
      this.store.selectedId.set(id);
    }
  }

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();

    const rows = this.store.prospects().filter(p =>
      (!this.property() ||
        p.property === this.property()) &&
      (!this.stage() ||
        p.stage === this.stage()) &&
      (!this.attentionOnly() ||
        this.needsAttention(p)) &&
      (!term || [
        p.contact?.name,
        p.contact?.email,
        p.contact?.phone,
        p.interest,
        propertyLabel(p.property)
      ].filter(Boolean).join(' ')
       .toLowerCase().includes(term))
    );

    return [...rows].sort((a, b) => {
      if (this.sort() === 'name') {
        return (a.contact?.name ?? '')
          .localeCompare(b.contact?.name ?? '');
      }

      return (b.updatedAt ?? '')
        .localeCompare(a.updatedAt ?? '');
    });
  });

  readonly pageCount = computed(() =>
    Math.max(1, Math.ceil(
      this.filtered().length / this.pageSize
    ))
  );

  readonly effectivePage = computed(() =>
    Math.min(this.page(), this.pageCount())
  );

  readonly rows = computed(() =>
    this.filtered().slice(
      (this.effectivePage() - 1) * this.pageSize,
      this.effectivePage() * this.pageSize
    )
  );

  readonly groups = computed(() =>
    this.stages().map(stage => ({
      stage,
      rows: this.filtered().filter(p => p.stage === stage)
    })).filter(group => group.rows.length)
  );

  readonly boardGroups = computed(() => {
    const rows=this.filtered();

    const groups=BOARD_GROUPS.map(group=>({
      stage:group.stage,
      rows:rows.filter(
        p=>boardGroup(p.stage)===group.stage
      )
    }));

    const exceptions=rows.filter(
      p=>boardGroup(p.stage)==='Exceptions / other'
    );

    if(exceptions.length){
      groups.push({
        stage:'Exceptions / other',
        rows:exceptions
      });
    }

    return groups;
  });

  readonly metrics = computed(() => {
    const data = this.store.dashboard();
    const overview = data?.overview;

    return [
      {
        label: 'Total prospects',
        value: overview?.total ?? this.store.prospects().length,
        tone: 'neutral',
        icon: 'people'
      },
      {
        label: 'Tours scheduled',
        value: overview?.scheduled ?? 0,
        tone: 'green',
        icon: 'calendar'
      },
      {
        label: 'Awaiting attention',
        value: this.store.prospects()
          .filter(p=>this.needsAttention(p)).length,
        tone: 'amber',
        icon: 'attention'
      },
      {
        label: 'Dearborn Heights',
        value: overview?.byProperty?.['ziegler'] ?? 0,
        tone: 'neutral',
        icon: 'property'
      },
      {
        label: 'Detroit',
        value: overview?.byProperty?.['virginia'] ?? 0,
        tone: 'neutral',
        icon: 'property'
      }
    ];
  });

  initials(name?: string): string {
    return (name || '?').trim().split(/\s+/)
      .slice(0, 2)
      .map(word => word.charAt(0).toUpperCase())
      .join('');
  }

  toggleChecked(id: string): void {
    this.checked.update(old =>
      old.includes(id)
        ? old.filter(value => value !== id)
        : [...old, id]
    );
  }

  allPageChecked(): boolean {
    return this.rows().length > 0 &&
      this.rows().every(
        p => this.checked().includes(p.id)
      );
  }

  togglePage(): void {
    const ids = this.rows().map(p => p.id);
    const all = ids.every(id =>
      this.checked().includes(id)
    );

    this.checked.update(old =>
      all
        ? old.filter(id => !ids.includes(id))
        : Array.from(new Set([...old, ...ids]))
    );
  }

  unitLabel(p: Prospect): string {
    return this.store.offerings().find(
      row => row.offeringId === p.requestedOfferingId
    )?.label ?? '';
  }

  rent(p: Prospect): number | null {
    const offers=this.store.offerings();

    const exact=offers.find(
      item=>item.offeringId===p.requestedOfferingId
    );

    const matching=offers.filter(
      item=>item.propertyId===p.property
    );

    const row=exact ??
      (!p.requestedOfferingId && matching.length===1
        ? matching[0] : undefined);

    return row?.rentCents == null
      ? null : row.rentCents / 100;
  }

  select(p: Prospect): void {
    this.store.selectedId.set(p.id);
  }
}
