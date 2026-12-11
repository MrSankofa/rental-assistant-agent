import { describe, expect, it } from 'vitest';

import {
  LifecycleResolution,
  ProgressResolution,
  progressOptions,
  progressRequiresResolution,
  progressCanSave,
  archiveAvailable,
  archiveCanSave,
  resolutionRequestFields,
  validResolutionTasks
} from './lifecycle-resolution-policy';

const task={
  id:'fictional-routine-task',
  version:'task-version',
  summary:'Review fictional rental inquiry',
  status:'pending-approval',
  deliveryStatus:null
};

const work: LifecycleResolution={
  resolvableTasks:[task],
  protectedTasks:[]
};

const progress: ProgressResolution={
  ...work,
  actions:['application-invited'],
  actionsWithResolution:[
    'application-invited',
    'withdraw',
    'correct-contact-captured'
  ]
};

describe('Atomic lifecycle resolution policy',()=>{

  it('preserves ordinary legacy progression actions',()=>{

    expect(progressOptions({
      actions:['application-invited']
    })).toEqual(['application-invited']);
  });

  it('exposes actions available after task resolution',()=>{

    expect(progressOptions(progress)).toEqual([
      'application-invited',
      'withdraw',
      'correct-contact-captured'
    ]);
  });

  it('deduplicates ordinary and resolution actions',()=>{

    expect(progressOptions(progress)
      .filter(a=>a==='application-invited'))
      .toHaveLength(1);
  });

  it('does not expose additional actions with protected work',()=>{

    expect(progressOptions({
      ...progress,
      protectedTasks:[task]
    })).toEqual(['application-invited']);
  });

  it('does not infer resolution eligibility from tasks alone',()=>{

    expect(progressOptions({
      ...work,
      actions:[],
      actionsWithResolution:undefined
    })).toEqual([]);
  });

  it('requires resolution for newly available withdrawal',()=>{

    expect(progressRequiresResolution(
      progress,'withdraw'
    )).toBe(true);
  });

  it('requires resolution for newly available correction',()=>{

    expect(progressRequiresResolution(
      progress,'correct-contact-captured'
    )).toBe(true);
  });

  it('requires routine resolution when explicitly supported for application invitation',()=>{

    expect(progressRequiresResolution(
      progress,'application-invited'
    )).toBe(true);
  });

  it('does not require task resolution for legacy ordinary action',()=>{

    expect(progressRequiresResolution({
      actions:['application-invited']
    },'application-invited')).toBe(false);
  });

  it('blocks unconfirmed task resolution',()=>{

    expect(progressCanSave(
      progress,'withdraw',false
    )).toBe(false);
  });

  it('allows explicitly authorized withdrawal',()=>{

    expect(progressCanSave(
      progress,'withdraw',true
    )).toBe(true);
  });

  it('allows explicitly authorized correction',()=>{

    expect(progressCanSave(
      progress,'correct-contact-captured',true
    )).toBe(true);
  });

  it('allows ordinary progression without generated tasks',()=>{

    expect(progressCanSave({
      actions:['application-invited'],
      resolvableTasks:[],
      protectedTasks:[]
    },'application-invited',false)).toBe(true);
  });

  it('rejects an unsupported action',()=>{

    expect(progressCanSave(
      progress,'APPROVED',true
    )).toBe(false);
  });

  it('does not allow protected work to be silently resolved',()=>{

    expect(progressCanSave({
      ...progress,
      protectedTasks:[task]
    },'withdraw',true)).toBe(false);
  });

  it('supports existing archive eligibility',()=>{

    expect(archiveAvailable({
      canArchive:true
    })).toBe(true);
  });

  it('supports archival after safe task resolution',()=>{

    expect(archiveAvailable({
      ...work,
      canArchive:false,
      canArchiveWithResolution:true
    })).toBe(true);
  });

  it('does not expose archive when protected tasks remain',()=>{

    expect(archiveAvailable({
      ...work,
      protectedTasks:[task],
      canArchive:false,
      canArchiveWithResolution:true
    })).toBe(false);
  });

  it('requires explicit resolution confirmation for archival',()=>{

    const record={
      ...work,
      canArchive:false,
      canArchiveWithResolution:true
    };

    expect(archiveCanSave(record,false))
      .toBe(false);

    expect(archiveCanSave(record,true))
      .toBe(true);
  });

  it('does not infer archive permission from routine work alone',()=>{

    expect(archiveAvailable({
      ...work,
      canArchive:false
    })).toBe(false);
  });

  it('constructs exact versioned task selections',()=>{

    expect(resolutionRequestFields(
      work,true
    )).toEqual({
      resolveTasks:[{
        id:task.id,
        expectedVersion:task.version
      }]
    });
  });

  it('never claims task completion',()=>{

    const body=resolutionRequestFields(
      work,true
    );

    expect(JSON.stringify(body))
      .not.toContain('completed');
  });

  it('rejects missing explicit authorization',()=>{

    expect(()=>resolutionRequestFields(
      work,false
    )).toThrow();
  });

  it('rejects protected task selection',()=>{

    expect(()=>resolutionRequestFields({
      ...work,
      protectedTasks:[task]
    },true)).toThrow();
  });

  it('rejects duplicate task identities',()=>{

    expect(validResolutionTasks({
      resolvableTasks:[task,task],
      protectedTasks:[]
    })).toBe(false);
  });

  it('rejects missing task version',()=>{

    expect(validResolutionTasks({
      resolvableTasks:[{
        ...task,version:''
      }],
      protectedTasks:[]
    })).toBe(false);
  });

  it('rejects malformed task identity',()=>{

    expect(validResolutionTasks({
      resolvableTasks:[{
        ...task,id:'invalid/task'
      }],
      protectedTasks:[]
    })).toBe(false);
  });

  it('rejects excessive task selection',()=>{

    expect(validResolutionTasks({
      resolvableTasks:Array.from(
        {length:91},
        (_,i)=>({
          ...task,
          id:'fictional-task-'+i
        })
      ),
      protectedTasks:[]
    })).toBe(false);
  });

  it('does not expose resolution for an empty task list',()=>{

    expect(validResolutionTasks({
      resolvableTasks:[],
      protectedTasks:[]
    })).toBe(false);
  });

  it('requires complete backend task projections',()=>{

    expect(validResolutionTasks({
      resolvableTasks:[task]
    })).toBe(false);
  });

  it('preserves ordinary archive without sending resolution fields',()=>{

    expect(archiveCanSave({
      canArchive:true
    },false)).toBe(true);
  });

  it('returns no progression options without inspection',()=>{

    expect(progressOptions(null))
      .toEqual([]);
  });

  it('does not authorize archive without inspection',()=>{

    expect(archiveCanSave(null,true))
      .toBe(false);
  });

});
