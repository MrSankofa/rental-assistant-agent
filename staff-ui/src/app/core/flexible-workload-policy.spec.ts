import { describe, expect, it } from 'vitest';

import {
  FlexibleWorkloadInspection,
  flexibleWorkloadRequest,
  supportsFlexibleWorkload,
  flexibleWorkloadOperations
} from './workload-policy';

const now=new Date(
  '2026-12-11T18:00:00Z'
);

const record: FlexibleWorkloadInspection={
  engagementId:'e_'+'a'.repeat(40),
  stage:'TOUR_COMPLETED',
  version:'engagement-version',
  deferredUntil:null,
  state:'active',
  canDefer:true,
  canReturn:false,
  restrictions:[],
  tasks:[{
    id:'fictional-task',
    version:'task-version',
    summary:'Review inquiry',
    status:'pending-approval',
    deliveryStatus:null,
    resolvable:true
  }]
};

describe('Flexible workload policy',()=>{

  it.each([
    'CONTACT_CAPTURED',
    'TOUR_OFFERED',
    'TOUR_COMPLETED',
    'TOUR_CANCELLED',
    'NO_SHOW'
  ])('supports workload management at %s',stage=>{

    expect(supportsFlexibleWorkload(stage))
      .toBe(true);
  });

  it.each([
    'TOUR_SCHEDULED',
    'APPLICATION_INVITED',
    'APPLICATION_RECEIVED',
    'LEASE_SIGNED',
    'WITHDRAWN'
  ])('does not infer deferral eligibility at %s',stage=>{

    expect(supportsFlexibleWorkload(stage))
      .toBe(false);
  });

  it('allows initial standalone deferral',()=>{

    expect(flexibleWorkloadOperations(record))
      .toEqual(['defer']);
  });

  it('allows changing the restoration date or returning early',()=>{

    expect(flexibleWorkloadOperations({
      ...record,
      state:'deferred',
      canReturn:true
    })).toEqual(['defer','return']);
  });

  it('allows early return with protected outstanding work',()=>{

    expect(flexibleWorkloadOperations({
      ...record,
      state:'deferred',
      canReturn:true,
      canDefer:false
    })).toEqual(['return']);
  });

  it('does not expose unavailable operations',()=>{

    expect(flexibleWorkloadOperations({
      ...record,
      canDefer:false,
      canReturn:false
    })).toEqual([]);
  });

  it('constructs standalone deferral without claiming task completion',()=>{

    expect(flexibleWorkloadRequest(
      record,
      'defer',
      '  Prospect requested time.  ',
      true,
      '2026-12-16',
      '09:00',
      now
    )).toEqual({
      expectedVersion:'engagement-version',
      reason:'Prospect requested time.',
      confirmed:true,
      deferredUntil:'2026-12-16T14:00:00.000Z',
      tasks:[{
        id:'fictional-task',
        expectedVersion:'task-version'
      }]
    });
  });

  it('preserves Detroit daylight saving time',()=>{

    const body=flexibleWorkloadRequest(
      record,
      'defer',
      'Review in summer',
      true,
      '2027-07-01',
      '09:00',
      now
    );

    expect(body['deferredUntil'])
      .toBe('2027-07-01T13:00:00.000Z');
  });

  it('returns deferred prospect without resolving protected tasks',()=>{

    expect(flexibleWorkloadRequest(
      {
        ...record,
        state:'deferred',
        canDefer:false,
        canReturn:true,
        tasks:[{
          ...record.tasks[0],
          resolvable:false
        }]
      },
      'return',
      'Prospect responded.',
      true,
      '',
      '',
      now
    )).toEqual({
      expectedVersion:'engagement-version',
      confirmed:true,
      reason:'Prospect responded.'
    });
  });

  it('rejects unconfirmed operations',()=>{

    expect(()=>flexibleWorkloadRequest(
      record,'defer','Review later',
      false,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('rejects short reasons',()=>{

    expect(()=>flexibleWorkloadRequest(
      record,'defer','a',
      true,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('rejects excessive reasons',()=>{

    expect(()=>flexibleWorkloadRequest(
      record,'defer','x'.repeat(301),
      true,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('rejects protected outstanding work',()=>{

    expect(()=>flexibleWorkloadRequest(
      {
        ...record,
        tasks:[{
          ...record.tasks[0],
          resolvable:false
        }]
      },
      'defer','Review later',
      true,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('rejects missing task version',()=>{

    expect(()=>flexibleWorkloadRequest(
      {
        ...record,
        tasks:[{
          ...record.tasks[0],
          version:''
        }]
      },
      'defer','Review later',
      true,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('rejects missing engagement version',()=>{

    expect(()=>flexibleWorkloadRequest(
      {...record,version:''},
      'defer','Review later',
      true,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('rejects duplicate task selection',()=>{

    expect(()=>flexibleWorkloadRequest(
      {
        ...record,
        tasks:[
          record.tasks[0],
          record.tasks[0]
        ]
      },
      'defer','Review later',
      true,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('rejects expired restoration dates',()=>{

    expect(()=>flexibleWorkloadRequest(
      record,'defer','Review later',
      true,'2026-12-10','09:00',now
    )).toThrow();
  });

  it('requires server-confirmed return eligibility',()=>{

    expect(()=>flexibleWorkloadRequest(
      record,'return','Review now',
      true,'','',now
    )).toThrow();
  });

  it('requires server-confirmed deferral eligibility',()=>{

    expect(()=>flexibleWorkloadRequest(
      {...record,canDefer:false},
      'defer','Review later',
      true,'2026-12-16','09:00',now
    )).toThrow();
  });

  it('permits changing an existing restoration date',()=>{

    const body=flexibleWorkloadRequest(
      {
        ...record,
        state:'deferred',
        canReturn:true,
        deferredUntil:'2026-12-16T14:00:00Z'
      },
      'defer',
      'Additional time requested.',
      true,
      '2026-12-18',
      '09:00',
      now
    );

    expect(body['deferredUntil'])
      .toBe('2026-12-18T14:00:00.000Z');
  });

  it('permits deferral without any generated task',()=>{

    const body=flexibleWorkloadRequest(
      {...record,tasks:[]},
      'defer',
      'Review next week.',
      true,
      '2026-12-18',
      '09:00',
      now
    );

    expect(body['tasks']).toEqual([]);
  });

  it('archived prospects cannot be deferred even with inconsistent flags',()=>{

    expect(flexibleWorkloadOperations({
      ...record,
      state:'archived',
      canReturn:true
    })).toEqual([]);
  });

});
