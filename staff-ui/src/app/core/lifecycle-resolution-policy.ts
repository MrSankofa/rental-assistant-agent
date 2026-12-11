export interface LifecycleTask {
  id: string;
  version: string;
  summary: string;
  status: string;
  deliveryStatus: string | null;
}

export interface LifecycleResolution {
  resolvableTasks?: LifecycleTask[];
  protectedTasks?: LifecycleTask[];
}

export interface ProgressResolution
  extends LifecycleResolution {

  actions: string[];
  actionsWithResolution?: string[];
}

export interface ArchiveResolution
  extends LifecycleResolution {

  canArchive: boolean;
  canArchiveWithResolution?: boolean;
}

export function validResolutionTasks(
  record: LifecycleResolution | null
): boolean {

  if(!record ||
     !Array.isArray(record.resolvableTasks) ||
     !Array.isArray(record.protectedTasks) ||
     record.protectedTasks.length ||
     !record.resolvableTasks.length ||
     record.resolvableTasks.length>90){

    return false;
  }

  const tasks=record.resolvableTasks;

  return tasks.every(task=>
    task &&
    typeof task.id==='string' &&
    /^[a-zA-Z0-9_-]{8,120}$/.test(task.id) &&
    typeof task.version==='string' &&
    !!task.version
  ) && new Set(tasks.map(task=>task.id))
    .size===tasks.length;
}

export function progressOptions(
  record: ProgressResolution | null
): string[] {

  if(!record ||
     !Array.isArray(record.actions)){

    return [];
  }

  return [...new Set([
    ...record.actions,
    ...(
      validResolutionTasks(record) &&
      Array.isArray(record.actionsWithResolution)
        ? record.actionsWithResolution
        : []
    )
  ])];
}

export function progressRequiresResolution(
  record: ProgressResolution | null,
  action: string
): boolean {

  return Boolean(
    record &&
    validResolutionTasks(record) &&
    record.actionsWithResolution?.includes(action)
  );
}

export function progressCanSave(
  record: ProgressResolution | null,
  action: string,
  authorized: boolean
): boolean {

  if(!record ||
     !progressOptions(record).includes(action)){

    return false;
  }

  if(progressRequiresResolution(record,action)){

    return authorized===true;
  }

  return record.actions.includes(action);
}

export function archiveAvailable(
  record: ArchiveResolution | null
): boolean {

  return Boolean(
    record &&
    (
      record.canArchive===true ||
      (
        record.canArchiveWithResolution===true &&
        validResolutionTasks(record)
      )
    )
  );
}

export function archiveCanSave(
  record: ArchiveResolution | null,
  authorized: boolean
): boolean {

  return Boolean(
    record &&
    (
      record.canArchive===true ||
      (
        record.canArchiveWithResolution===true &&
        validResolutionTasks(record) &&
        authorized===true
      )
    )
  );
}

export function resolutionRequestFields(
  record: LifecycleResolution,
  authorized: boolean
): {
  resolveTasks: {
    id: string;
    expectedVersion: string;
  }[];
} {

  if(authorized!==true ||
     !validResolutionTasks(record)){

    throw Error(
      'Explicit authorization of eligible versioned tasks is required.'
    );
  }

  return {
    resolveTasks:record.resolvableTasks!.map(
      task=>({
        id:task.id,
        expectedVersion:task.version
      })
    )
  };
}
