export interface StructuredRestriction {
  code?: string;
  message: string;
  resolutionAction?: string;
  taskIds?: string[];
}

export interface RestrictionCapabilities {
  manualToursEnabled?: boolean;
  flexibleProgressEnabled?: boolean;
  workloadActionsEnabled?: boolean;
  contactIdentitiesEnabled?: boolean;
  prospectArchiveEnabled?: boolean;
}

export type ResolutionDestination =
  | {
      kind:'drawer';
      destination:
        'tour' |
        'milestone' |
        'contact-resolution' |
        'contact-identities' |
        'workload';
      label:string;
    }
  | {
      kind:'workspace';
      destination:
        'Pipeline' |
        'Tours' |
        'Tasks' |
        'Leases' |
        'Archive';
      label:string;
    }
  | {
      kind:'refresh';
      destination:'current';
      label:string;
    };

export function validResolutionEngagement(
  id: unknown
): id is string {

  return typeof id==='string' &&
    /^e_[a-f0-9]{40}$/.test(id);
}

const workspace=(
  destination:
    'Pipeline' |
    'Tours' |
    'Tasks' |
    'Leases' |
    'Archive',
  label:string
):ResolutionDestination=>({
  kind:'workspace',
  destination,
  label
});

const drawer=(
  destination:
    'tour' |
    'milestone' |
    'contact-resolution' |
    'contact-identities' |
    'workload',
  label:string
):ResolutionDestination=>({
  kind:'drawer',
  destination,
  label
});

const refresh=():ResolutionDestination=>({
  kind:'refresh',
  destination:'current',
  label:'Refresh current records'
});

export function resolveRestriction(
  restriction:string | StructuredRestriction,
  capabilities:RestrictionCapabilities={},
  stage=''
):ResolutionDestination {

  const record=typeof restriction==='string'
    ?{message:restriction}
    :restriction;

  const message=String(record?.message || '');

  const code=String(record?.code || '');

  const action=String(
    record?.resolutionAction || ''
  );

  const evidence=code+' '+message;

  const prospectReview=()=>workspace(
    'Pipeline','Review prospect records'
  );

  const progress=()=>
    capabilities.flexibleProgressEnabled
      ?drawer(
        'milestone','Review rental progression'
      )
      :prospectReview();

  const appointment=()=>
    capabilities.manualToursEnabled
      ?drawer('tour','Manage appointment')
      :workspace('Tours','Review appointments');

  const identities=()=>
    capabilities.contactIdentitiesEnabled
      ?drawer(
        'contact-identities',
        'Review contact identities'
      )
      :prospectReview();

  const tasks=()=>workspace(
    'Tasks','Review outstanding tasks and delivery'
  );

  const archive=()=>
    capabilities.prospectArchiveEnabled
      ?workspace('Archive','Review archive records')
      :prospectReview();

  const contactWork=()=>
    stage==='CONTACT_CAPTURED' &&
    capabilities.workloadActionsEnabled
      ?drawer(
        'contact-resolution',
        'Resolve contact work'
      )
      :tasks();

  switch(action){

    case 'review-appointment':
      return appointment();

    case 'review-outstanding-work':
      return code==='PROTECTED_WORK'
        ?tasks()
        :contactWork();

    case 'review-delivery':
      return tasks();

    case 'review-leasing':
      return workspace(
        'Leases','Review lease records'
      );

    case 'review-application':
    case 'review-progress':
      return progress();

    case 'review-identities':
      return identities();

    case 'review-archive':
      return archive();

    case 'review-provider':
      return workspace(
        'Tours','Review provider appointments'
      );

    case 'refresh':
      return refresh();
  }

  // Legacy messages are presentation hints only.
  // They must never authorize a database mutation.

  if(/\b(stale|concurrent|refresh|reload)\b/i.test(evidence)){

    return refresh();
  }

  if(/external tour|provider.*reconcil|calendly.*reconcil/i.test(evidence)){

    return workspace(
      'Tours','Review provider appointments'
    );
  }

  if(/uncertain|delivery|protected work|reserved/i.test(evidence)){

    return tasks();
  }

  if(/identity|identities|authentication|ownership/i.test(evidence)){

    return identities();
  }

  if(/appointment|tour|booking/i.test(evidence)){

    return appointment();
  }

  if(/lease|leasing|possession|move.in/i.test(evidence)){

    return workspace(
      'Leases','Review lease records'
    );
  }

  if(/application|lifecycle|milestone|progress/i.test(evidence)){

    return progress();
  }

  if(/task|outstanding work/i.test(evidence)){

    return contactWork();
  }

  if(/archive|archived|restor/i.test(evidence)){

    return archive();
  }

  return prospectReview();
}
