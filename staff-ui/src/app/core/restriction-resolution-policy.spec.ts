import { describe, expect, it } from 'vitest';

import {
  RestrictionCapabilities,
  resolveRestriction,
  validResolutionEngagement
} from './restriction-resolution-policy';

const capabilities: RestrictionCapabilities={
  manualToursEnabled:true,
  flexibleProgressEnabled:true,
  workloadActionsEnabled:true,
  contactIdentitiesEnabled:true,
  prospectArchiveEnabled:true
};

const resolve=(
  restriction: string | {
    code?: string;
    message: string;
    resolutionAction?: string;
  },
  overrides: Partial<RestrictionCapabilities>={},
  stage='TOUR_OFFERED'
)=>resolveRestriction(
  restriction,
  {...capabilities,...overrides},
  stage
);

describe('Actionable restriction resolution policy',()=>{

  it('resolves structured active appointment restrictions',()=>{

    expect(resolve({
      code:'ACTIVE_APPOINTMENT',
      message:'Review appointment.',
      resolutionAction:'review-appointment'
    })).toMatchObject({
      kind:'drawer',
      destination:'tour'
    });
  });

  it('uses Tours workspace when local appointment management is disabled',()=>{

    expect(resolve({
      message:'Review appointment.',
      resolutionAction:'review-appointment'
    },{
      manualToursEnabled:false
    })).toMatchObject({
      kind:'workspace',
      destination:'Tours'
    });
  });

  it('routes outstanding contact work to the contact editor',()=>{

    expect(resolve({
      message:'Resolve contact work.',
      resolutionAction:'review-outstanding-work'
    },{},'CONTACT_CAPTURED')).toMatchObject({
      kind:'drawer',
      destination:'contact-resolution'
    });
  });

  it('routes later-stage outstanding work to task review',()=>{

    expect(resolve({
      message:'Resolve outstanding tasks.',
      resolutionAction:'review-outstanding-work'
    })).toMatchObject({
      kind:'workspace',
      destination:'Tasks'
    });
  });

  it('routes protected work to task review',()=>{

    expect(resolve({
      code:'PROTECTED_WORK',
      message:'Protected outstanding work.',
      resolutionAction:'review-outstanding-work'
    },{},'CONTACT_CAPTURED')).toMatchObject({
      kind:'workspace',
      destination:'Tasks'
    });
  });

  it('routes uncertain delivery to task evidence instead of cancelling it',()=>{

    expect(resolve(
      'Delivery status is uncertain',
      {},
      'CONTACT_CAPTURED'
    )).toMatchObject({
      kind:'workspace',
      destination:'Tasks'
    });
  });

  it('routes leasing dependencies to Leases',()=>{

    expect(resolve({
      code:'LEASING_DEPENDENCY',
      message:'Review lease dependency.',
      resolutionAction:'review-leasing'
    })).toMatchObject({
      kind:'workspace',
      destination:'Leases'
    });
  });

  it('routes application restrictions to progression',()=>{

    expect(resolve({
      message:'Review existing application activity.',
      resolutionAction:'review-application'
    })).toMatchObject({
      kind:'drawer',
      destination:'milestone'
    });
  });

  it('routes lifecycle restrictions to milestone management',()=>{

    expect(resolve({
      message:'Lifecycle review required.',
      resolutionAction:'review-progress'
    })).toMatchObject({
      kind:'drawer',
      destination:'milestone'
    });
  });

  it('routes legacy appointment restrictions',()=>{

    expect(resolve(
      'Resolve the active appointment first'
    )).toMatchObject({
      kind:'drawer',
      destination:'tour'
    });
  });

  it('routes external tour reconciliation to Tours',()=>{

    expect(resolve(
      'External tour workflow requires reconciliation before archive or deletion'
    )).toMatchObject({
      kind:'workspace',
      destination:'Tours'
    });
  });

  it('recognizes legacy lease dependency text',()=>{

    expect(resolve(
      'Existing lease documents require review'
    )).toMatchObject({
      kind:'workspace',
      destination:'Leases'
    });
  });

  it('recognizes legacy application dependency text',()=>{

    expect(resolve(
      'Application activity must be reviewed'
    )).toMatchObject({
      kind:'drawer',
      destination:'milestone'
    });
  });

  it('recognizes legacy task restriction text',()=>{

    expect(resolve(
      'Resolve outstanding tasks and delivery first'
    )).toMatchObject({
      kind:'workspace',
      destination:'Tasks'
    });
  });

  it('routes identity ownership conflicts to identity review',()=>{

    expect(resolve(
      'Contact identity ownership conflict'
    )).toMatchObject({
      kind:'drawer',
      destination:'contact-identities'
    });
  });

  it('routes authentication suspensions to identity review',()=>{

    expect(resolve(
      'Authentication suspended for this identity'
    )).toMatchObject({
      kind:'drawer',
      destination:'contact-identities'
    });
  });

  it('does not expose disabled identity operations',()=>{

    expect(resolve(
      'Contact identity ownership conflict',
      {contactIdentitiesEnabled:false}
    )).toMatchObject({
      kind:'workspace',
      destination:'Pipeline'
    });
  });

  it('routes stale version restrictions to refresh',()=>{

    expect(resolve(
      'Task changed; refresh workload records'
    )).toMatchObject({
      kind:'refresh',
      destination:'current'
    });
  });

  it('routes concurrent updates to refresh',()=>{

    expect(resolve(
      'Concurrent update; reload the record'
    )).toMatchObject({
      kind:'refresh',
      destination:'current'
    });
  });

  it('routes archive state restrictions to Archive',()=>{

    expect(resolve(
      'Restore the archived prospect before proceeding'
    )).toMatchObject({
      kind:'workspace',
      destination:'Archive'
    });
  });

  it('uses prospect review if archive is unavailable',()=>{

    expect(resolve(
      'Restore the archived prospect before proceeding',
      {prospectArchiveEnabled:false}
    )).toMatchObject({
      kind:'workspace',
      destination:'Pipeline'
    });
  });

  it('falls back to review instead of guessing unknown mutations',()=>{

    expect(resolve(
      'Unrecognized dependency'
    )).toMatchObject({
      kind:'workspace',
      destination:'Pipeline'
    });
  });

  it('never interprets unknown structured actions as arbitrary routes',()=>{

    expect(resolve({
      message:'Unknown restriction',
      resolutionAction:'https://untrusted.example.test'
    })).toMatchObject({
      kind:'workspace',
      destination:'Pipeline'
    });
  });

  it('supports structured identity review',()=>{

    expect(resolve({
      message:'Verify ownership.',
      resolutionAction:'review-identities'
    })).toMatchObject({
      kind:'drawer',
      destination:'contact-identities'
    });
  });

  it('supports explicit task evidence review',()=>{

    expect(resolve({
      message:'Verify delivery.',
      resolutionAction:'review-delivery'
    })).toMatchObject({
      kind:'workspace',
      destination:'Tasks'
    });
  });

  it('supports explicit refresh requests',()=>{

    expect(resolve({
      message:'Refresh needed.',
      resolutionAction:'refresh'
    })).toMatchObject({
      kind:'refresh',
      destination:'current'
    });
  });

  it('uses safe workspace fallback when flexible progression is unavailable',()=>{

    expect(resolve({
      message:'Review application.',
      resolutionAction:'review-application'
    },{
      flexibleProgressEnabled:false
    })).toMatchObject({
      kind:'workspace',
      destination:'Pipeline'
    });
  });

  it('does not expose disabled contact resolution',()=>{

    expect(resolve({
      message:'Review outstanding work.',
      resolutionAction:'review-outstanding-work'
    },{
      workloadActionsEnabled:false
    },'CONTACT_CAPTURED')).toMatchObject({
      kind:'workspace',
      destination:'Tasks'
    });
  });

  it('always supplies a meaningful action label',()=>{

    for(const message of [
      'Active appointment',
      'Outstanding task',
      'Lease dependency',
      'Identity conflict',
      'Unknown restriction'
    ]){

      const result=resolve(message);

      expect(result.label.trim().length)
        .toBeGreaterThan(3);
    }
  });

  it('accepts canonical engagement identifiers',()=>{

    expect(validResolutionEngagement(
      'e_'+'a'.repeat(40)
    )).toBe(true);
  });

  it.each([
    '',
    'invalid',
    'e_abc',
    'e_'+'g'.repeat(40),
    '../prospects',
    'https://example.test'
  ])('rejects unsafe engagement identifier %s',id=>{

    expect(validResolutionEngagement(id))
      .toBe(false);
  });

});
