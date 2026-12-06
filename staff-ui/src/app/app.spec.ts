import { describe, expect, it } from 'vitest';
import {
  propertyLabel,
  stageLabel
} from './core/models';

describe('Staff CRM presentation', () => {
  it('uses approved property labels', () => {
    expect(propertyLabel('virginia')).toBe('Detroit');
    expect(propertyLabel('ziegler')).toBe('Dearborn Heights');
  });

  it('formats lifecycle labels without changing stage values', () => {
    expect(stageLabel('TOUR_SCHEDULED')).toBe('TOUR SCHEDULED');
  });
});
