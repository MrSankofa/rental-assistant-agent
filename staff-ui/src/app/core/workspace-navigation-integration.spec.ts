import {
  TestBed
} from '@angular/core/testing';

import {
  computed,
  signal
} from '@angular/core';

import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { App } from '../app';
import { CrmStore } from './crm-store';
import { WorkspaceActions } from './workspace-actions';
import { WorkspaceNavigation } from './workspace-navigation';

import type { Prospect } from './models';

const activeId = 'e_' + 'a'.repeat(40);
const deferredId = 'e_' + 'b'.repeat(40);
const unknownId = 'e_' + 'c'.repeat(40);

const active: Prospect = {
  id: activeId,
  stage: 'CONTACT_CAPTURED',
  property: 'virginia',
  contact: { name: 'Fictional Active Prospect' }
};

const deferred: Prospect = {
  id: deferredId,
  stage: 'TOUR_OFFERED',
  property: 'ziegler',
  contact: { name: 'Fictional Deferred Prospect' }
};

async function setup() {
  TestBed.resetTestingModule();

  const selectedId = signal<string | null>(null);
  const prospects = signal([active]);
  const deferredProspects = signal([deferred]);
  const loading = signal(false);

  const dashboard = signal<any>({
    workspace: 'staging',
    workloadActionsEnabled: true
  });

  const store = {
    selectedId,
    prospects,
    deferredProspects,
    loading,
    dashboard,
    reload: vi.fn().mockResolvedValue(true),
    loadInventory: vi.fn().mockResolvedValue(undefined),
    selected: computed(() =>
      [...prospects(), ...deferredProspects()].find(
        p => p.id === selectedId()
      ) ?? null
    )
  };

  TestBed.configureTestingModule({
    imports: [App],
    providers: [{
      provide: CrmStore,
      useValue: store
    }]
  });

  TestBed.overrideComponent(App, {
    set: {
      imports: [],
      template: `
        <h1>{{ workspace() }}</h1>

        @if (resolutionContext(); as context) {
          <p>{{ context.engagementId }}</p>
          <p>{{ context.lifecycle }}</p>
        }
      `
    }
  });

  const fixture = TestBed.createComponent(App);

  fixture.detectChanges();
  await fixture.whenStable();

  return {
    fixture,
    app: fixture.componentInstance,
    store,
    navigation: TestBed.inject(WorkspaceNavigation),
    actions: TestBed.inject(WorkspaceActions)
  };
}

describe('Actual App navigation consumption', () => {
  it('opens Leases and preserves the exact active prospect', async () => {
    const { fixture, navigation, store, app } = await setup();

    navigation.open('Leases', activeId);

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(app.workspace()).toBe('Leases');
    expect(store.selectedId()).toBe(activeId);
    expect(fixture.nativeElement.textContent).toContain(activeId);
    expect(app.resolutionContext()?.lifecycle).toBe('active');
  });

  it('opens Pipeline with provider reconciliation context', async () => {
    const { fixture, navigation, app } = await setup();

    navigation.open('Pipeline', activeId, 'provider');

    fixture.detectChanges();
    await fixture.whenStable();

    expect(app.workspace()).toBe('Pipeline');
    expect(app.resolutionContext()?.focus).toBe('provider');
  });

  it('preserves deferred engagement context in Archive', async () => {
    const { fixture, navigation, store, app } = await setup();

    navigation.open('Archive', deferredId);

    fixture.detectChanges();
    await fixture.whenStable();

    expect(app.workspace()).toBe('Archive');
    expect(store.selectedId()).toBe(deferredId);
    expect(app.resolutionContext()?.lifecycle).toBe('deferred');
  });

  it('retains an unknown reference without selecting another prospect', async () => {
    const { fixture, navigation, store, app } = await setup();

    store.selectedId.set(activeId);

    navigation.open('Archive', unknownId);

    fixture.detectChanges();
    await fixture.whenStable();

    expect(store.selectedId()).toBeNull();
    expect(app.resolutionContext()?.engagementId).toBe(unknownId);
    expect(app.resolutionContext()?.lifecycle).toBe('unknown');
  });

  it('opens the Tours workspace for the exact requested prospect', async () => {
    const { fixture, navigation, store, app } = await setup();

    navigation.open('Tours', activeId);

    fixture.detectChanges();
    await fixture.whenStable();

    expect(app.workspace()).toBe('Tours');
    expect(store.selectedId()).toBe(activeId);
  });

  it('rejects invalid navigation references', async () => {
    const { fixture, navigation, app } = await setup();

    navigation.open('Leases', 'invalid');

    fixture.detectChanges();
    await fixture.whenStable();

    expect(app.workspace()).toBe('Pipeline');
    expect(app.resolutionContext()).toBeNull();
  });

  it('blocks ordinary workspace switching while a drawer is open', async () => {
    const { actions, app } = await setup();

    actions.open('workload', activeId);

    app.navigate('Archive');

    expect(app.workspace()).toBe('Pipeline');
  });

  it('blocks ordinary navigation during an in-flight mutation', async () => {
    const { store, app } = await setup();

    store.loading.set(true);

    app.navigate('Archive');

    expect(app.workspace()).toBe('Pipeline');
  });

  it('blocks navigation while the new-prospect drawer is open', async () => {
    const { app } = await setup();

    app.drawerOpen.set(true);
    app.navigate('Archive');

    expect(app.workspace()).toBe('Pipeline');
  });

  it('clears stale review context during ordinary navigation', async () => {
    const { fixture, navigation, app } = await setup();

    navigation.open('Leases', activeId);

    fixture.detectChanges();
    await fixture.whenStable();

    app.navigate('Properties');

    expect(app.workspace()).toBe('Properties');
    expect(navigation.request()).toBeNull();
  });

  it('does not execute a database mutation during navigation', async () => {
    const { fixture, navigation, store } = await setup();

    store.reload.mockClear();

    navigation.open('Archive', deferredId);

    fixture.detectChanges();
    await fixture.whenStable();

    expect(store.reload).not.toHaveBeenCalled();
  });
});
