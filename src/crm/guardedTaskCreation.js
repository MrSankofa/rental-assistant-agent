"use strict";
const {
  isContactDeferred,
  isRoutineContactTask
}=require("./prospectWorkloadPolicy");

const crypto=require("crypto");
const {StoreConflict}=require("./storage");

async function createGuardedTask(
  store,task,engagementRow,{now=new Date()}={}
){
  if(!engagementRow ||
     engagementRow.value.archivedAt ||
     (isRoutineContactTask(task) &&
      isContactDeferred(engagementRow.value,now)) ||
     engagementRow.value.id!==task.engagementId){
    return false;
  }

  try{
    await store.commit([
      {
        operation:"replace",
        collection:"engagements",
        id:task.engagementId,
        expectedVersion:engagementRow.version,
        value:{
          ...engagementRow.value,
          dependencyRevision:
            crypto.randomBytes(16).toString("hex")
        }
      },
      {
        operation:"create",
        collection:"tasks",
        id:task.id,
        value:task
      }
    ]);

    return true;

  }catch(error){
    if(error instanceof StoreConflict){
      return false;
    }

    throw error;
  }
}

module.exports={createGuardedTask};
