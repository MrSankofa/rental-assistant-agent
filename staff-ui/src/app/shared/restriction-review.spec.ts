import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';

import { CrmStore } from '../core/crm-store';
import { WorkspaceActions } from '../core/workspace-actions';
import { RestrictionNavigation } from '../core/restriction-navigation';
import { RestrictionReview } from './restriction-review';

const id = 'e_' + 'a'.repeat(40);

// Dedicated projection is intentionally independent of the operational task queue.
describe('Restriction review evidence and standalone actions', () => {
  it('renders recorded evidence from the dedicated projection', () => {
    const { fixture, component, dashboard } = setup();
    dashboard.update(d => ({...d, restrictionReviewTasks: [
      {id:'t1',engagementId:id,summary:'Own',recordedDeliveryStatus:'accepted'},
      {id:'t2',engagementId:other,summary:'Foreign',recordedDeliveryStatus:'sent'}
    ]}));
    component.toggle(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Recorded delivery status: accepted');
    expect(fixture.nativeElement.textContent).not.toContain('Foreign');
  });
  it('does not interpret the legacy default as recorded evidence', () => {
    const { fixture, component } = setup([{id:'t1',engagementId:id,deliveryStatus:'not-sent'}]);
    component.toggle(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Delivery evidence unavailable');
  });
  it('emits a standalone request to its owning workspace', () => {
    const { fixture, component } = setup([],id,{message:'Lease dependency',resolutionAction:'review-leasing'});
    fixture.componentRef.setInput('standalone',true); fixture.detectChanges();
    const listener=vi.fn(); component.resolutionRequested.subscribe(listener);
    component.navigate();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({engagementId:id,destination:'Leases'}));
    expect(TestBed.inject(RestrictionNavigation).pending()).toBeNull();
  });
  it('requests a local inspection refresh rather than closing the drawer', () => {
    const { fixture, component, reload } = setup([],id,'Concurrent update; refresh');
    fixture.componentRef.setInput('localRefresh',true); fixture.detectChanges();
    TestBed.inject(WorkspaceActions).open('workload',id);
    const listener=vi.fn(); component.refreshRequested.subscribe(listener);
    component.navigate();
    expect(listener).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    expect(TestBed.inject(RestrictionNavigation).pending()).toBeNull();
  });
});
const other = 'e_' + 'b'.repeat(40);

function setup(
  tasks: unknown[] = [],
  engagementId = id,
  restriction: any = 'Outstanding protected work'
) {
  TestBed.resetTestingModule();

  const reload = vi.fn().mockResolvedValue(true);
  const loading = signal(false);
  const dashboard = signal<any>({
    tasks,
    pipeline: [],
    deferredProspects: []
  });

  TestBed.configureTestingModule({
    imports: [RestrictionReview],
    providers: [{
      provide: CrmStore,
      useValue: {
        dashboard,
        loading,
        reload
      }
    }]
  });

  const fixture = TestBed.createComponent(RestrictionReview);

  fixture.componentRef.setInput('engagementId', engagementId);
  fixture.componentRef.setInput('restriction', restriction);
  fixture.detectChanges();

  return {
    fixture,
    component: fixture.componentInstance,
    reload,
    loading,
    dashboard
  };
}

describe('RestrictionReview', () => {
  it('starts collapsed', () => {
    const { component } = setup();
    expect(component.expanded()).toBe(false);
  });

  it('opens an actual contextual review', () => {
    const { fixture, component } = setup();

    const button = fixture.nativeElement.querySelector('button');
    button.click();
    fixture.detectChanges();

    expect(component.expanded()).toBe(true);
    expect(fixture.nativeElement.textContent)
      .toContain('Related task records');
  });

  it('isolates tasks by engagement', () => {
    const { component } = setup([
      { id: 't1', engagementId: id, summary: 'Own task' },
      { id: 't2', engagementId: other, summary: 'Other task' },
      { id: 't3', summary: 'Unassociated task' }
    ]);

    expect(component.tasks().map(t => t.id)).toEqual(['t1']);
  });

  it('does not disclose another prospect through task IDs', () => {
    const { component } = setup([
      { id: 't1', engagementId: id, summary: 'Own task' },
      { id: 't2', engagementId: other, summary: 'Other task' }
    ], id, {
      message: 'Protected task',
      taskIds: ['t2']
    });

    expect(component.tasks()).toEqual([]);
  });

  it('limits explicitly referenced tasks', () => {
    const { component } = setup([
      { id: 't1', engagementId: id },
      { id: 't2', engagementId: id }
    ], id, {
      message: 'Protected task',
      taskIds: ['t2']
    });

    expect(component.tasks().map(t => t.id)).toEqual(['t2']);
  });

  it('rejects invalid engagement references', () => {
    const { component } = setup([
      { id: 't1', engagementId: 'invalid' }
    ], 'invalid');

    expect(component.tasks()).toEqual([]);
  });

  it('preserves structured restriction messages', () => {
    const { component } = setup([], id, {
      code: 'protected-task',
      message: 'Delivery requires verification'
    });

    expect(component.message())
      .toBe('Delivery requires verification');
  });

  it('does not mutate records when opening review', () => {
    const { component, reload } = setup();
    component.toggle();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not claim missing delivery evidence is success', () => {
    const { component, fixture } = setup([
      {
        id: 't1',
        engagementId: id,
        summary: 'Follow-up',
        status: 'pending-approval'
      }
    ]);

    component.toggle();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent)
      .toContain('Delivery evidence unavailable');
  });

  it('distinguishes unavailable dashboard coverage', () => {
    const { component, dashboard } = setup();
    dashboard.set(null);
    expect(component.coverageAvailable()).toBe(false);
  });

  it('updates review when the selected engagement changes', () => {
    const { fixture, component } = setup([
      { id: 't1', engagementId: id },
      { id: 't2', engagementId: other }
    ]);

    fixture.componentRef.setInput('engagementId', other);
    fixture.detectChanges();

    expect(component.tasks().map(t => t.id)).toEqual(['t2']);
  });
});


describe('RestrictionReview rendered navigation', () => {
  it('queues a lease request for the exact prospect', () => {
    const { fixture, component, dashboard } = setup(
      [], id, {
        message: 'Existing lease dependency',
        resolutionAction: 'review-leasing'
      }
    );

    dashboard.update(data => ({
      ...data,
      pipeline: [{
        id,
        property: 'virginia',
        stage: 'APPLICATION_RECEIVED'
      }]
    }));

    TestBed.inject(WorkspaceActions).open('workload', id);

    component.toggle();
    fixture.detectChanges();

    const button = Array.from(
      fixture.nativeElement.querySelectorAll('button')
    ).find(node =>
      (node as HTMLButtonElement).textContent
        ?.includes('Review lease records')
    ) as HTMLButtonElement | undefined;

    expect(button).toBeDefined();
    button!.click();

    expect(TestBed.inject(RestrictionNavigation).pending())
      .toMatchObject({
        engagementId: id,
        kind: 'workspace',
        destination: 'Leases'
      });
  });

  it('maps provider restrictions to Pipeline', () => {
    const { fixture, component } = setup(
      [], id, {
        message: 'Provider reconciliation required',
        resolutionAction: 'review-provider'
      }
    );

    TestBed.inject(WorkspaceActions).open('workload', id);

    component.toggle();
    fixture.detectChanges();

    component.navigate();

    expect(TestBed.inject(RestrictionNavigation).pending())
      .toMatchObject({
        engagementId: id,
        kind: 'workspace',
        destination: 'Pipeline',
        focus: 'provider'
      });
  });

  it('does not queue navigation outside the matching drawer', () => {
    const { component } = setup(
      [], id, {
        message: 'Review lease',
        resolutionAction: 'review-leasing'
      }
    );

    TestBed.inject(WorkspaceActions).open('workload', other);

    component.navigate();

    expect(TestBed.inject(RestrictionNavigation).pending())
      .toBeNull();
  });

  it('does not queue navigation during store loading', () => {
    const { component, loading } = setup(
      [], id, {
        message: 'Review lease',
        resolutionAction: 'review-leasing'
      }
    );

    TestBed.inject(WorkspaceActions).open('workload', id);
    loading.set(true);

    component.navigate();

    expect(TestBed.inject(RestrictionNavigation).pending())
      .toBeNull();
  });
});
