import {
  Component,
  ElementRef,
  effect,
  inject,
  viewChild,
  untracked
} from '@angular/core';

import { CrmStore } from '../core/crm-store';
import { WorkspaceActions } from '../core/workspace-actions';
import { WorkspaceNavigation } from '../core/workspace-navigation';
import { RestrictionNavigation } from '../core/restriction-navigation';

import {
  executeRestrictionNavigation
} from '../core/restriction-navigation-executor';

import { ContactIdentityEditor }
  from '../features/identities/contact-identity-editor';

import { ContactResolutionEditor }
  from '../features/workload/contact-resolution-editor';

import { PlanningEditor } from '../features/planning/planning-editor';
import { MilestoneEditor } from '../features/milestones/milestone-editor';
import { TourEditor } from '../features/tours/tour-editor';
import { UnitEditor } from '../features/properties/unit-editor';
import { MessageEditor } from '../features/messages/message-editor';

@Component({
  selector: 'crm-action-drawer',
  standalone: true,
  imports: [ContactIdentityEditor, ContactResolutionEditor, TourEditor, UnitEditor, MessageEditor, MilestoneEditor, PlanningEditor],
  template: `
    <dialog #drawer
            class="action-drawer"
            aria-label="Prospect action"
            (cancel)="cancel($event)"
            (pointerdown)="backdropStart($event)"
            (click)="backdropClick($event)">

      @if (actions.current(); as request) {
        <header class="drawer-header">
          <div>
            <small>{{ prospectName(request.engagementId) }}</small>
            <h2>{{ title(request.action) }}</h2>
          </div>

          <button type="button"
                  aria-label="Close action drawer"
                  [disabled]="store.loading()"
                  (click)="close()">×</button>
        </header>

        @if (store.error()) {
          <p class="error">{{ store.error() }}</p>
        }

        @if (store.notice()) {
          <p class="notice">{{ store.notice() }}</p>
        }

        @switch (request.action) {
          @case ('contact-identities') {
            <crm-contact-identity-editor
              [engagementId]="request.engagementId"/>
          }
          @case ('workload') {
            <crm-contact-resolution-editor
              [engagementId]="request.engagementId"
              [flexible]="true"/>
          }
          @case ('contact-resolution') {
            <crm-contact-resolution-editor
              [engagementId]="request.engagementId"/>
          }
          @case ('planning') {
            <crm-planning-editor
              [engagementId]="request.engagementId"/>
          }
          @case ('milestone') {
            <crm-milestone-editor
              [engagementId]="request.engagementId"/>
          }
          @case ('tour') {
            <crm-tour-editor
              [engagementId]="request.engagementId"/>
          }
          @case ('message') {
            <crm-message-editor
              [engagementId]="request.engagementId"/>
          }
          @case ('unit') {
            <crm-unit-editor
              [engagementId]="request.engagementId"/>
          }
          @case ('archive') {
            <p>Use the Archive workspace to inspect restrictions.</p>
          }
        }
      }
    </dialog>
  `
})
export class ActionDrawer {
  readonly store = inject(CrmStore);
  readonly actions = inject(WorkspaceActions);
  readonly navigation = inject(RestrictionNavigation);
  readonly workspaceNavigation = inject(WorkspaceNavigation);

  readonly drawer =
    viewChild<ElementRef<HTMLDialogElement>>('drawer');

  readonly contactIdentityEditor =
    viewChild(ContactIdentityEditor);

  readonly contactResolutionEditor =
    viewChild(ContactResolutionEditor);

  readonly tourEditor = viewChild(TourEditor);
  readonly planningEditor = viewChild(PlanningEditor);
  readonly unitEditor = viewChild(UnitEditor);
  readonly messageEditor = viewChild(MessageEditor);
  readonly milestoneEditor = viewChild(MilestoneEditor);

  private pointerStartedOutside = false;

  hasUnsavedChanges(): boolean {
    return !!(
      this.contactIdentityEditor()?.hasUnsavedChanges() ||
      this.contactResolutionEditor()?.hasUnsavedChanges() ||
      this.tourEditor()?.hasUnsavedChanges() ||
      this.planningEditor()?.hasUnsavedChanges() ||
      this.unitEditor()?.hasUnsavedChanges() ||
      this.messageEditor()?.hasUnsavedChanges() ||
      this.milestoneEditor()?.hasUnsavedChanges()
    );
  }

  isBackdrop(event: MouseEvent): boolean {
    const element=this.drawer()?.nativeElement;

    if(!element || event.target!==element) return false;

    const rect=element.getBoundingClientRect();

    return event.clientX<rect.left ||
      event.clientX>rect.right ||
      event.clientY<rect.top ||
      event.clientY>rect.bottom;
  }

  backdropStart(event: PointerEvent): void {
    this.pointerStartedOutside=this.isBackdrop(event);
  }

  backdropClick(event: MouseEvent): void {
    const outside=this.pointerStartedOutside &&
      this.isBackdrop(event);

    this.pointerStartedOutside=false;

    if(outside) this.close();
  }


  constructor() {
    effect(() => {
      const pending = this.navigation.pending();

      if (!pending) return;

      untracked(() => {
        const request = this.navigation.consume();

        if (!request) return;

        // The current integration accepts requests only
        // from a matching, open action drawer.
        if (
          this.actions.current()?.engagementId !==
            request.engagementId
        ) {
          return;
        }

        executeRestrictionNavigation(request, {
          busy: () => this.navigationBusy(),
          dirty: () => this.hasUnsavedChanges(),
          confirmDiscard: () => window.confirm(
            'Discard unsaved changes or uncopied private links?'
          ),
          closeDrawer: () => this.actions.close(),
          openDrawer: (action, id) => this.actions.open(action, id),
          openWorkspace: (workspace, id, focus) =>
            this.workspaceNavigation.open(workspace, id, focus),
          refresh: () => { void this.store.reload(); },
          review: () => {}
        });
      });
    });

    effect(() => {
      const request = this.actions.current();
      const element = this.drawer()?.nativeElement;

      if (!element) return;

      if (request && !element.open) {
        this.store.notice.set('');
        this.store.error.set('');
        element.showModal();
      }

      if (!request && element.open) {
        element.close();
      }
    });
  }

  title(action: string): string {
    return ({
      'contact-identities': 'Manage contact identities',
      'contact-resolution': 'Resolve contact work',
      workload: 'Manage prospect workload',
      planning: 'Edit move-in and milestone planning',
      milestone: 'Record rental milestone',
      tour: 'Schedule or update tour',
      message: 'Prepare prospect response',
      unit: 'Room preference',
      archive: 'Archive inquiry'
    } as Record<string, string>)[action] ?? 'Prospect action';
  }

  prospectName(id: string): string {
    return [
      ...this.store.prospects(),
      ...this.store.deferredProspects()
    ].find(
      row => row.id === id
    )?.contact?.name ?? 'Selected prospect';
  }

  navigationBusy(): boolean {
    return !!(
      this.store.loading() ||
      this.contactIdentityEditor()?.loading() ||
      this.contactResolutionEditor()?.loading() ||
      this.messageEditor()?.busy() ||
      this.tourEditor()?.loading() ||
      this.milestoneEditor()?.progressEditor()?.busy()
    );
  }

  close(): void {
    if (this.navigationBusy()) return;

    if (this.hasUnsavedChanges() &&
        !window.confirm(
          'Discard unsaved changes or uncopied private links?'
        )) return;

    this.actions.close();
  }

  cancel(event: Event): void {
    event.preventDefault();
    this.close();
  }
}
