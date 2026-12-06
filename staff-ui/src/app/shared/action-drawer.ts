import {
  Component,
  ElementRef,
  effect,
  inject,
  viewChild
} from '@angular/core';

import { CrmStore } from '../core/crm-store';
import { WorkspaceActions } from '../core/workspace-actions';

import { PlanningEditor } from '../features/planning/planning-editor';
import { MilestoneEditor } from '../features/milestones/milestone-editor';
import { TourEditor } from '../features/tours/tour-editor';
import { UnitEditor } from '../features/properties/unit-editor';
import { MessageEditor } from '../features/messages/message-editor';

@Component({
  selector: 'crm-action-drawer',
  standalone: true,
  imports: [TourEditor, UnitEditor, MessageEditor, MilestoneEditor, PlanningEditor],
  template: `
    <dialog #drawer
            class="action-drawer"
            aria-label="Prospect action"
            (cancel)="cancel($event)">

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

  readonly drawer =
    viewChild<ElementRef<HTMLDialogElement>>('drawer');

  constructor() {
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
      planning: 'Edit move-in and milestone planning',
      milestone: 'Record rental milestone',
      tour: 'Schedule or update tour',
      message: 'Prepare prospect response',
      unit: 'Room preference',
      archive: 'Archive inquiry'
    } as Record<string, string>)[action] ?? 'Prospect action';
  }

  prospectName(id: string): string {
    return this.store.prospects().find(
      row => row.id === id
    )?.contact?.name ?? 'Selected prospect';
  }

  close(): void {
    if (this.store.loading()) return;

    if (!window.confirm(
      'Close this action? Unsaved changes and private links will be discarded.'
    )) return;

    this.actions.close();
  }

  cancel(event: Event): void {
    event.preventDefault();
    this.close();
  }
}
