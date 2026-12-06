import {
  Component,
  effect,
  inject,
  input,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { CrmStore } from '../../core/crm-store';

interface ProgressRecord {
  engagementId: string;
  stage: string;
  version: string;
  actions: string[];
  blockers: string[];
}

@Component({
  selector: 'crm-progress-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    @if (record(); as row) {
      <h3 class="section-title">Alternative rental progress</h3>

      @if (row.actions.length) {
        <form class="inspector-form"
              #progressForm="ngForm"
              (ngSubmit)="save()">

          <label>What happened?
            <select name="action"
                    [ngModel]="action()"
                    (ngModelChange)="changeAction($event)">
              @for (option of row.actions; track option) {
                <option [value]="option">
                  {{ label(option) }}
                </option>
              }
            </select>
          </label>

          @if (action() === 'application-invited') {
            <p class="muted">
              A tour is not required. Record an actual
              application invitation already sent to this prospect.
            </p>

            <label>Official application URL
              <input name="url"
                     type="url"
                     required
                     maxlength="500"
                     [(ngModel)]="applicationUrl">
            </label>

            <label class="checkbox-label">
              <input name="delivered"
                     type="checkbox"
                     [(ngModel)]="delivered">
              I confirm this invitation was actually sent.
            </label>
          }

          @if (action() === 'application-received') {
            <label>Application submission reference
              <input name="reference"
                     required
                     minlength="8"
                     maxlength="100"
                     [(ngModel)]="submissionReference">
            </label>

            <small>
              Enter the provider reference, not the
              applicant's sensitive information.
            </small>
          }

          <label>{{ action() === 'withdraw'
              ? 'Reason for withdrawal'
              : action() === 'correct-contact-captured'
                ? 'Reason for correction'
                : 'Staff verification / context' }}

            <textarea name="reason"
                      required minlength="3"
                      maxlength="300"
                      rows="3"
                      [(ngModel)]="reason">
            </textarea>
          </label>

          @if (action() === 'withdraw') {
            <p class="warning">
              Withdraw this inquiry and invalidate its
              personalized access links. Existing history
              will be retained.
            </p>
          }

          @if (action() === 'correct-contact-captured') {
            <p class="muted">
              Correct the early stage while retaining
              the original lifecycle history.
            </p>
          }

          <button class="primary"
                  [disabled]="progressForm.invalid ||
                    busy() || store.loading() ||
                    !action() ||
                    (action() === 'application-invited'
                      && !delivered)">
            {{ label(action()) }}
          </button>

          <small>
            Records only. No email or external
            application is sent automatically.
          </small>
        </form>
      }

      @for (blocker of row.blockers; track blocker) {
        <p class="warning">{{ blocker }}</p>
      }

      @if (!row.actions.length && !row.blockers.length) {
        <p class="muted">
          No alternative progress actions are available
          at this stage.
        </p>
      }
    }
  `
})
export class ProgressEditor {
  readonly store = inject(CrmStore);

  readonly engagementId = input.required<string>();

  readonly record = signal<ProgressRecord | null>(null);
  readonly action = signal('');
  readonly busy = signal(false);
  readonly error = signal('');

  applicationUrl = '';
  delivered = false;
  submissionReference = '';
  reason = '';

  private sequence = 0;

  constructor() {
    effect(() => {
      const id=this.engagementId();
      void this.load(id);
    });
  }

  label(action:string):string {
    return ({
      'application-invited':'Record application invitation',
      'application-received':'Record application received',
      'application-review':'Begin landlord review',
      'withdraw':'Withdraw inquiry',
      'correct-contact-captured':'Correct to contact captured'
    } as Record<string,string>)[action] ?? action;
  }

  resetFields():void {
    this.applicationUrl='';
    this.delivered=false;
    this.submissionReference='';
    this.reason='';
  }

  changeAction(value:string):void {
    this.action.set(value);
    this.resetFields();
    this.error.set('');
  }

  hasUnsavedChanges():boolean {
    return !!(
      this.applicationUrl ||
      this.delivered ||
      this.submissionReference ||
      this.reason ||
      this.action() !== (this.record()?.actions[0] ?? '')
    );
  }

  async load(id:string):Promise<void> {
    const sequence=++this.sequence;

    this.record.set(null);
    this.error.set('');
    this.busy.set(true);
    this.resetFields();

    try {
      if(!this.store.dashboard()?.flexibleProgressEnabled){
        return;
      }

      const row=await this.store.api.get<ProgressRecord>(
        this.store.api.prospectUrl(id)+'/progress'
      );

      if(sequence!==this.sequence) return;

      if(row.engagementId!==id){
        throw Error('Prospect selection mismatch.');
      }

      this.record.set(row);
      this.action.set(row.actions[0] ?? '');
    } catch(error) {
      if(sequence===this.sequence){
        this.error.set(this.store.api.errorMessage(error));
      }
    } finally {
      if(sequence===this.sequence){
        this.busy.set(false);
      }
    }
  }

  async save():Promise<void> {
    const row=this.record();
    const action=this.action();

    if(!row ||
       row.engagementId!==this.engagementId() ||
       !row.actions.includes(action) ||
       !this.store.dashboard()?.flexibleProgressEnabled ||
       this.busy() || this.store.loading() ||
       this.reason.trim().length<3 ||
       this.reason.length>300) return;

    const body:Record<string,unknown>={
      action,
      reason:this.reason.trim(),
      expectedVersion:row.version,
      confirmed:true
    };

    if(action==='application-invited'){
      if(!this.delivered) return;

      body['applicationUrl']=this.applicationUrl.trim();
      body['externalDeliveryConfirmed']=true;
    }

    if(action==='application-received'){
      body['submissionReference']=
        this.submissionReference.trim();
    }

    if(action==='withdraw' &&
       !window.confirm(
         'Withdraw this inquiry? Its history will be retained.'
       )) return;

    this.busy.set(true);

    try {
      const saved=await this.store.mutate(
        this.store.api.prospectUrl(row.engagementId)
          +'/progress',
        body,
        'Rental progress recorded.'
      );

      if(saved){
        this.resetFields();
        await this.load(row.engagementId);
      }else{
        this.error.set(this.store.error());
      }
    } finally {
      this.busy.set(false);
    }
  }
}
