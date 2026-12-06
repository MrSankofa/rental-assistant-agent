"use strict";

const {
  makeCalendlyProviderInventory
}=require("./calendlyProviderInventory");

const {
  getPropertyEvent
}=require("./calendlyEventRegistry");

const now=new Date("2026-12-06T18:00:00Z");

function event(propertyId="virginia"){
  const approved=getPropertyEvent(propertyId);

  return {
    uri:"https://api.calendly.com/scheduled_events/"+propertyId,
    event_type:approved.eventTypeUri,
    event_memberships:[
      {user:approved.hostUri}
    ],
    status:"active",
    start_time:"2026-12-07T18:00:00Z",
    end_time:"2026-12-07T18:30:00Z"
  };
}

function response(collection,next=null){
  return {
    ok:true,
    json:async()=>({
      collection,
      pagination:{
        next_page_token:next,
        next_page:next?"https://untrusted.test":null
      }
    })
  };
}

test("discovers approved events for both properties",async()=>{
  const events=[
    event("virginia"),
    event("ziegler")
  ];

  const fetchFn=jest.fn(async uri=>{
    const url=new URL(uri);

    expect(url.origin).toBe(
      "https://api.calendly.com"
    );

    if(url.pathname==="/scheduled_events"){
      return response(events);
    }

    const e=events.find(e=>
      url.pathname===new URL(e.uri).pathname+
        "/invitees"
    );

    return response([{
      uri:e.uri+"/invitees/fictional-invitee",
      event:e.uri,
      email:"fictional@example.test",
      status:"active"
    }]);
  });

  const api=makeCalendlyProviderInventory({
    token:"fictional-test-token",
    fetchFn
  });

  const result=await api.discover({now});

  expect(result.complete).toBe(true);
  expect(result.appointments).toHaveLength(2);
});

test("reconstructs pagination URLs instead of following external URLs",async()=>{
  const fetchFn=jest.fn(async uri=>{
    const url=new URL(uri);

    expect(url.origin).toBe(
      "https://api.calendly.com"
    );

    if(!url.searchParams.has("page_token")){
      return response([],"next-token");
    }

    return response([]);
  });

  const api=makeCalendlyProviderInventory({
    token:"fictional-test-token",
    fetchFn
  });

  expect((await api.discover({now})).complete)
    .toBe(true);

  expect(fetchFn).toHaveBeenCalledTimes(2);
});

test("rejects repeated pagination token",async()=>{
  const api=makeCalendlyProviderInventory({
    token:"fictional-test-token",
    fetchFn:async()=>response([],"same-token")
  });

  await expect(api.discover({now}))
    .rejects.toThrow("Invalid provider pagination");
});

test("rejects incomplete provider response",async()=>{
  const api=makeCalendlyProviderInventory({
    token:"fictional-test-token",
    fetchFn:async()=>({
      ok:true,
      json:async()=>({collection:[]})
    })
  });

  await expect(api.discover({now}))
    .rejects.toThrow("Invalid provider inventory");
});

test("rejects provider failure",async()=>{
  const api=makeCalendlyProviderInventory({
    token:"fictional-test-token",
    fetchFn:async()=>({ok:false})
  });

  await expect(api.discover({now}))
    .rejects.toThrow("Provider inventory unavailable");
});

test("ignores unrelated calendar events",async()=>{
  const e=event();

  e.event_type=
    "https://api.calendly.com/event_types/unrelated";

  const api=makeCalendlyProviderInventory({
    token:"fictional-test-token",
    fetchFn:async()=>response([e])
  });

  expect((await api.discover({now})).appointments)
    .toEqual([]);
});

test("approved event with invalid host cannot report complete coverage",async()=>{
  const e=event();

  e.event_memberships=[{
    user:"https://api.calendly.com/users/unapproved-host"
  }];

  const api=makeCalendlyProviderInventory({
    token:"fictional-test-token",
    fetchFn:async()=>response([e])
  });

  await expect(api.discover({now}))
    .rejects.toThrow(
      "Approved event ownership could not be verified"
    );
});
