import { Component, input } from '@angular/core';
import { stageLabel } from '../core/models';

@Component({
  selector: 'crm-status',
  standalone: true,
  template: `
    <span class="status-chip"
          [attr.data-stage]="stage()">
      {{ label(stage()) }}
    </span>
  `
})
export class StatusChip {
  readonly stage = input.required<string>();
  readonly label = stageLabel;
}
