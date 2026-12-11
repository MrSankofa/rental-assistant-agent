import {
  Component,
  computed,
  effect,
  untracked,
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
import { WorkspaceNavigation } from '../../core/workspace-navigation';
import { CrmStore } from '../../core/crm-store';

import {
  Prospect,
  AppointmentReviewInspection,
  ExceptionInspection,
  AssociationInspection,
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
  canResolveContactWork(id: string | null | undefined): boolean {
    return !!id &&
      this.store.dashboard()?.workloadActionsEnabled === true &&
      this.store.prospects().some(
        prospect => prospect.id === id &&
          prospect.stage === 'CONTACT_CAPTURED'
      );
  }

  resolveContactWork(id: string | null | undefined): void {
    if (id && this.canResolveContactWork(id)) {
      this.actions.open('contact-resolution',id);
    }
  }

  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);
  readonly navigation = inject(WorkspaceNavigation);

  readonly providerReviewContext = computed(() => {
    const request = this.navigation.request();

    return request?.workspace === 'Pipeline' &&
      request.focus === 'provider'
        ? request.engagementId
        : null;
  });

  constructor() {
    effect(() => {
      const id = this.providerReviewContext();

      if (!id) return;

      untracked(() => {
        this.property.set('');
        this.setAppointmentTab('review');

        this.appointmentLimit.set(
          Math.max(5, this.filteredAppointments().length)
        );

        this.visibleIssueCount.set(
          Math.max(5, this.operationalIssues().length)
        );
      });
    });
  }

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

  readonly operationalBriefing = computed(
    () => this.store.dashboard()?.operationalBriefing
  );

  readonly briefingLimit=signal(5);

  readonly briefingAlerts=computed(()=>
    (this.operationalBriefing()?.alerts ?? [])
      .filter(a=>
        !a.propertyId ||
        !this.property() ||
        a.propertyId===this.property()
      )
  );


  readonly briefingActions=computed(()=>
    (this.operationalBriefing()?.actions ?? [])
      .filter(a=>
        !this.property() ||
        a.propertyId===this.property()
      )
  );

  readonly briefingProcessing=computed(()=>
    (this.operationalBriefing()?.processing ?? [])
      .filter(a=>
        !this.property() ||
        a.propertyId===this.property()
      )
  );

  openBriefingAppointment(
    bookingId: string,
    propertyId: string | null
  ): void {
    if(propertyId){
      this.property.set(propertyId);
    }

    this.setAppointmentTab('review');

    const index=this.filteredAppointments()
      .findIndex(a=>a.bookingId===bookingId);

    if(index>=0){
      this.appointmentLimit.set(
        Math.max(5,index+1)
      );
    }
  }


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

  readonly reviewBusy=signal(false);

  readonly activeAssociation=
    signal<AssociationInspection | null>(null);


  readonly reviewError=signal('');

  readonly activeReview=
    signal<AppointmentReviewInspection | null>(null);

  readonly activeException=
    signal<ExceptionInspection | null>(null);

  readonly confirmedPurpose=
    signal<'property-tour' | 'other-appointment'>(
      'property-tour'
    );

  readonly reviewConfirmed=signal(false);

  readonly resolutionEvidence=signal('');

  closeAppointmentReview(): void {
    if(this.reviewBusy()) return;

    this.activeReview.set(null);
    this.activeException.set(null);
    this.activeAssociation.set(null);
    this.reviewConfirmed.set(false);
    this.resolutionEvidence.set('');
    this.reviewError.set('');
  }

  async openAssociation(id: string): Promise<void> {

    if(this.reviewBusy() ||
       this.store.loading() ||
       !this.store.dashboard()?.associationActionsEnabled ||
       !/^b_[a-f0-9]{40}$/.test(id)){
      return;
    }

    this.closeAppointmentReview();
    this.reviewBusy.set(true);

    try {
      const result=await this.store.api
        .get<AssociationInspection>(
          '/api/staff/appointments/'+id+'/association'
        );

      this.activeAssociation.set(result);

    }catch(error){
      this.reviewError.set(
        this.store.api.errorMessage(error)
      );

    }finally{
      this.reviewBusy.set(false);
    }
  }

  async approveAssociation(): Promise<void> {

    const candidate=this.activeAssociation();

    if(!candidate ||
       candidate.status!=='eligible' ||
       !candidate.candidateVersion ||
       !candidate.reviewVersion ||
       !this.reviewConfirmed() ||
       this.reviewBusy() ||
       this.store.loading() ||
       !this.store.dashboard()?.associationActionsEnabled){
      return;
    }

    this.reviewBusy.set(true);

    try{
      const saved=await this.store.mutate(
        '/api/staff/appointments/'+
          candidate.bookingId+'/association',
        {
          confirmed:true,
          engagementId:candidate.engagementId,
          candidateVersion:candidate.candidateVersion,
          reviewVersion:candidate.reviewVersion,
          commandVersion:
            candidate.commandVersion ?? null
        },
        'Association approved. Awaiting provider verification.'
      );

      this.reviewConfirmed.set(false);

      if(saved){
        this.activeAssociation.set(null);
      }else{
        this.reviewError.set(
          this.store.error() ||
          'Association could not be requested.'
        );
      }

    }finally{
      this.reviewBusy.set(false);
    }
  }

  async openAppointmentReview(id: string): Promise<void> {
    if(this.reviewBusy() ||
       this.store.loading() ||
       !this.store.dashboard()?.appointmentActionsEnabled ||
       !/^b_[a-f0-9]{40}$/.test(id)){
      return;
    }

    this.closeAppointmentReview();

    this.reviewBusy.set(true);

    try {
      const data=await this.store.api
        .get<AppointmentReviewInspection>(
          '/api/staff/appointments/'+id+'/review'
        );

      this.activeReview.set(data);

      this.confirmedPurpose.set(
        data.review?.purpose ?? 'property-tour'
      );

    }catch(error){
      this.reviewError.set(
        this.store.api.errorMessage(error)
      );

    }finally{
      this.reviewBusy.set(false);
    }
  }

  async saveAppointmentReview(): Promise<void> {
    const review=this.activeReview();

    if(!review ||
       !this.reviewConfirmed() ||
       this.reviewBusy() ||
       this.store.loading() ||
       !this.store.dashboard()?.appointmentActionsEnabled){
      return;
    }

    this.reviewBusy.set(true);

    try {
      const saved=await this.store.mutate(
        '/api/staff/appointments/'+review.bookingId+'/review',
        {
          purpose:this.confirmedPurpose(),
          confirmed:true,
          expectedVersion:review.expectedVersion,
          snapshotVersion:review.snapshotVersion
        },
        'Appointment purpose confirmed.'
      );

      if(saved){
        this.activeReview.set(null);
        this.reviewConfirmed.set(false);
      }else{
        this.reviewConfirmed.set(false);

        this.reviewError.set(
          this.store.error() ||
          'Review could not be saved.'
        );
      }

    }finally{
      this.reviewBusy.set(false);
    }
  }

  async openExceptionReview(id: string): Promise<void> {
    if(this.reviewBusy() ||
       this.store.loading() ||
       !this.store.dashboard()?.appointmentActionsEnabled ||
       !/^ce_[a-f0-9]{40}$/.test(id)){
      return;
    }

    this.closeAppointmentReview();
    this.reviewBusy.set(true);

    try {
      const data=await this.store.api
        .get<ExceptionInspection>(
          '/api/staff/calendly-exceptions/'+id
        );

      this.activeException.set(data);

    }catch(error){
      this.reviewError.set(
        this.store.api.errorMessage(error)
      );

    }finally{
      this.reviewBusy.set(false);
    }
  }

  async saveExceptionResolution(): Promise<void> {
    const exception=this.activeException();

    const evidence=this.resolutionEvidence().trim();

    if(!exception ||
       exception.status!=='open' ||
       !this.reviewConfirmed() ||
       evidence.length<10 ||
       evidence.length>300 ||
       this.reviewBusy() ||
       this.store.loading() ||
       !this.store.dashboard()?.appointmentActionsEnabled){
      return;
    }

    this.reviewBusy.set(true);

    try {
      const saved=await this.store.mutate(
        '/api/staff/calendly-exceptions/'+exception.exceptionId,
        {
          expectedVersion:exception.version,
          evidence,
          confirmed:true
        },
        'Exception resolution recorded.'
      );

      if(saved){
        this.activeException.set(null);
        this.reviewConfirmed.set(false);
        this.resolutionEvidence.set('');
      }else{
        this.reviewConfirmed.set(false);

        this.reviewError.set(
          this.store.error() ||
          'Exception could not be resolved.'
        );
      }

    }finally{
      this.reviewBusy.set(false);
    }
  }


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
