const {recordedDeliveryStatus,summarizeDashboard}=require('./staff');

describe('Staff restriction delivery evidence',()=>{
  test.each([['accepted','accepted'],['sent','sent'],['delivered','delivered'],['not-sent','not-sent'],['reserved','reserved'],['unexpected',null],[undefined,null]])('projects %s without inventing evidence',(status,expected)=>{
    expect(recordedDeliveryStatus({delivery:{status}})).toBe(expected);
  });
  test('conflicting statuses are unknown',()=>{
    expect(recordedDeliveryStatus({delivery:{status:'sent'},deliveryStatus:'not-sent'})).toBeNull();
  });
  test('explicit legacy status is supported',()=>{
    expect(recordedDeliveryStatus({deliveryStatus:'cancelled'})).toBe('cancelled');
  });
  test('keeps archived evidence separate from operational tasks and omits payloads',()=>{
    const e={id:'e_archived',domain:'rental',archivedAt:'2026-01-01',scope:'rental-staging'};
    const result=summarizeDashboard([], [e], [
      {id:'t1',engagementId:e.id,status:'completed',delivery:{status:'sent',token:'secret'},draft:'private'},
      {id:'t2',engagementId:'foreign',delivery:{status:'sent'}},
      {id:'t3',engagementId:e.id,scope:'rental-live'}
    ]);
    expect(result.tasks.some(t=>t.id==='t1')).toBe(false);
    expect(result.restrictionReviewTasks).toEqual([{id:'t1',engagementId:e.id,status:'completed',summary:'Outstanding work',dueAt:null,recordedDeliveryStatus:'sent'}]);
  });
});
