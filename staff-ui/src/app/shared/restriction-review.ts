import {
  Component,
  computed,
  inject,
  input,
  output,
  signal
} from '@angular/core';

import { CrmStore } from '../core/crm-store';
import { WorkspaceActions } from '../core/workspace-actions';

import {
  RestrictionNavigation,
  planRestrictionNavigation
} from '../core/restriction-navigation';

import {
  StructuredRestriction,
  resolveRestriction
} from '../core/restriction-resolution-policy';

@Component({
  selector: 'crm-restriction-review',
  standalone: true,
  template: `
    <div class="restriction-review">
      <button type="button"
              [disabled]="store.loading()"
              [attr.aria-expanded]="expanded()"
              (click)="toggle()">
        {{ expanded() ? 'Close restriction review'
          : 'Review related records' }}
      </button>

      @if (expanded()) {
        <section class="record-summary"
                 aria-label="Restriction review">

          <strong>{{ message() }}</strong>

          <p>Prospect reference: {{ engagementId() }}</p>

          <p>
            Suggested resolution: {{ destination().label }}
          </p>

          @if (navigationPlan(); as plan) {
            @if (plan.kind !== 'review' && (insideDrawer() || standalone()) &&
                (plan.kind !== 'refresh' || localRefresh())) {
              <button type="button"
                      [disabled]="store.loading()"
                      (click)="navigate()">
                {{ plan.label }}
              </button>
            }
          }

          <h4>Related task records</h4>

          @if (!coverageAvailable()) {
            <p class="warning">
              Dashboard records are unavailable.
              Task coverage cannot be verified.
            </p>
          }

          @for (task of tasks(); track task.id) {
            <article class="appointment-record">
              <div>
                <strong>{{ task.summary }}</strong>
                <small>{{ task.status }}</small>

                @if (task.dueAt) {
                  <small>Due: {{ task.dueAt }}</small>
                }

                <small>Reference: {{ task.id }}</small>

                <small>
                  @if (task.recordedDeliveryStatus; as status) {
                    Recorded delivery status: {{ status }}.
                    This is not independent confirmation of receipt.
                  } @else {
                    Delivery evidence unavailable in dashboard.
                    Consult the protected operation inspection
                    before making a delivery decision.
                  }
                </small>
              </div>
            </article>
          } @empty {
            <p>
              No matching tasks are visible in this dashboard.
              This does not establish that protected
              dependencies are absent.
            </p>
          }

          <p class="muted">
            Reviewing these records does not resolve,
            cancel or confirm delivery of any task.
          </p>
        </section>
      }
    </div>
  `
})
export class RestrictionReview {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);
  readonly navigation = inject(RestrictionNavigation);

  readonly engagementId = input.required<string>();
  readonly restriction =
    input.required<string | StructuredRestriction>();

  readonly stage = input('');
  readonly standalone = input(false);
  readonly localRefresh = input(false);
  readonly resolutionRequested = output<import('../core/restriction-navigation').RestrictionNavigationRequest>();
  readonly refreshRequested = output<void>();
  readonly expanded = signal(false);

  readonly message = computed(() => {
    const restriction = this.restriction();

    return typeof restriction === 'string'
      ? restriction
      : restriction.message;
  });

  readonly destination = computed(() =>
    resolveRestriction(
      this.restriction(),
      this.store.dashboard() ?? {},
      this.stage()
    )
  );

  readonly insideDrawer = computed(() =>
    this.actions.current()?.engagementId === this.engagementId()
  );

  readonly navigationPlan = computed(() => {
    const id = this.engagementId();
    const data = this.store.dashboard();
    const current = this.actions.current();

    const lifecycle =
      data?.pipeline?.some(p => p.id === id)
        ? 'active'
        : data?.deferredProspects?.some(p => p.id === id)
          ? 'deferred'
          : 'unknown';

    const restriction = this.restriction();

    const providerReview =
      typeof restriction !== 'string' &&
        restriction.resolutionAction === 'review-provider' ||
      /external tour|external provider|unreconciled booking|provider.*reconcil|calendly.*reconcil/i
        .test(this.message());

    // Both workload actions use the same editor.
    const currentAction =
      current?.action === 'workload' &&
        this.destination().destination === 'contact-resolution'
        ? 'contact-resolution'
        : current?.action;

    return planRestrictionNavigation(
      id,
      providerReview ? { kind: 'workspace', destination: 'Tours',
        label: 'Review provider appointments' } : this.destination(),
      {
        lifecycle,
        currentAction,
        providerReview
      }
    );
  });

  navigate(): void {
    const plan = this.navigationPlan();

    if (
      !plan ||
      plan.kind === 'review' ||
      (!this.insideDrawer() && !this.standalone()) ||
      this.store.loading()
    ) {
      return;
    }

    if (plan.kind === 'refresh') {
      if (this.localRefresh()) this.refreshRequested.emit();
      return;
    }
    if (this.insideDrawer()) {
      this.navigation.request(plan);
    } else if (this.standalone() && !this.actions.current()) {
      this.resolutionRequested.emit(plan);
    }
  }

  readonly coverageAvailable = computed(() =>
    Array.isArray(this.store.dashboard()?.tasks)
  );

  readonly tasks = computed(() => {
    const id = this.engagementId();

    if (!/^e_[a-f0-9]{40}$/.test(id)) return [];

    const restriction = this.restriction();

    const taskIds = typeof restriction === 'string'
      ? undefined
      : restriction.taskIds;

    const data = this.store.dashboard();
    const records = data?.restrictionReviewTasks ?? data?.tasks ?? [];

    return records.filter(task =>
      task.engagementId === id &&
      (!taskIds?.length || taskIds.includes(task.id))
    );
  });

  toggle(): void {
    if (this.store.loading()) return;
    this.expanded.update(value => !value);
  }
}
