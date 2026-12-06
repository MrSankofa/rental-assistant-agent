import { describe, expect, it } from 'vitest';

import {
  BOARD_GROUPS,
  requiresAttention,
  boardGroup
} from './pipeline-policy';

describe('Pipeline operational policy',()=>{
  it.each([
    'CONTACT_CAPTURED',
    'TOUR_COMPLETED',
    'APPLICATION_RECEIVED',
    'MORE_INFO_REQUESTED'
  ])('matches backend attention stage %s',stage=>{
    expect(requiresAttention(stage)).toBe(true);
  });

  it.each([
    'TOUR_SCHEDULED',
    'TOUR_OFFERED',
    'APPROVED',
    'WITHDRAWN'
  ])('excludes non-attention stage %s',stage=>{
    expect(requiresAttention(stage)).toBe(false);
  });

  it('preserves six primary lifecycle groups',()=>{
    expect(BOARD_GROUPS).toHaveLength(6);
  });

  it('groups applications independently of tours',()=>{
    expect(boardGroup('APPLICATION_INVITED'))
      .toBe('Applications');

    expect(boardGroup('TOUR_SCHEDULED'))
      .toBe('Tours');
  });

  it('preserves exceptions rather than dropping them',()=>{
    expect(boardGroup('TOUR_CANCELLED'))
      .toBe('Exceptions / other');

    expect(boardGroup('WITHDRAWN'))
      .toBe('Exceptions / other');
  });
});
