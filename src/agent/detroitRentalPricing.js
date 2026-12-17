"use strict";

// Owner-confirmed Detroit pricing, December 17, 2026.
// Currency calculations use integer cents.

const APPLICATION_FEE_CENTS=4000;

const ROOM_IDS=Object.freeze([
  "1A","1B","1C","2A","2B","2C"
]);

const LEASE_TERMS=new Set([
  "12-month","6-month","month-to-month"
]);

const ROOM_PRICING={
  "1A": [
    [
      "12-month",
      12,
      60000,
      25000
    ],
    [
      "6-month",
      6,
      65000,
      25000
    ],
    [
      "month-to-month",
      1,
      70000,
      15000
    ]
  ],
  "2A": [
    [
      "12-month",
      12,
      60000,
      25000
    ],
    [
      "6-month",
      6,
      65000,
      25000
    ],
    [
      "month-to-month",
      1,
      70000,
      15000
    ]
  ],
  "2B": [
    [
      "12-month",
      12,
      70000,
      25000
    ],
    [
      "month-to-month",
      1,
      82500,
      15000
    ]
  ]
};

for(const rows of Object.values(ROOM_PRICING)){
  for(const row of rows) Object.freeze(row);
  Object.freeze(rows);
}

Object.freeze(ROOM_PRICING);

function pricingOptions(room,leaseTerm){

  return ROOM_PRICING[room]
    .filter(row=>
      leaseTerm===null || row[0]===leaseTerm
    )
    .map(([term,months,rent,deposit])=>({
      leaseTerm:term,
      months,
      monthlyRentCents:rent,
      depositCents:deposit,
      standardSigningCostCents:rent+deposit,
      standardInitialExpenditureCents:
        rent+deposit+APPLICATION_FEE_CENTS
    }));
}

function getDetroitRentalPricing(
  propertyId,options={}
){

  if(propertyId!=="virginia"){
    return {
      found:false,
      message:"Detroit pricing is property-specific"
    };
  }

  if(!options ||
     typeof options!=="object" ||
     Array.isArray(options)){
    return {
      found:false,
      message:"Invalid pricing request"
    };
  }

  const {
    room=null,
    leaseTerm=null
  }=options;

  if(room!==null && !ROOM_IDS.includes(room)){
    return {
      found:false,
      message:"Unknown Detroit room"
    };
  }

  if(leaseTerm!==null && !LEASE_TERMS.has(leaseTerm)){
    return {
      found:false,
      message:"Unsupported lease option"
    };
  }

  const common={
    found:true,
    propertyId,
    currency:"USD",
    policyVersion:"2026-12-17",
    pricingType:"owner-approved-room-specific-policy",
    availabilityConfirmed:false,
    applicationFeeCents:APPLICATION_FEE_CENTS,
    applicationFeeRecipient:"Zillow",
    utilitiesIncluded:true,
    wifiIncluded:true,
    proration:{
      applicable:true,
      exactAmountConfirmed:false,
      message:
        "Partial-month rent is prorated. "+
        "Staff confirms the exact amount due."
    },
    actualSigningCostCents:null,
    paymentTiming:
      "Initial rent and deposit are due "+
      "after approval at lease signing.",
    paymentBeforeTourRequired:false
  };

  if(room!==null){

    if(!Object.hasOwn(ROOM_PRICING,room)){
      return {
        found:false,
        propertyId,
        room,
        message:"Room pricing is not confirmed by staff."
      };
    }

    const selected=pricingOptions(room,leaseTerm);

    if(!selected.length){
      return {
        found:false,
        propertyId,
        room,
        leaseTerm,
        message:"This lease option is not offered for this room."
      };
    }

    return {
      ...common,
      room,
      options:selected
    };
  }

  const rooms=[];
  const unconfirmedRooms=[];
  const unsupportedRooms=[];

  for(const id of ROOM_IDS){

    if(!Object.hasOwn(ROOM_PRICING,id)){
      unconfirmedRooms.push(id);
      continue;
    }

    const selected=pricingOptions(id,leaseTerm);

    if(!selected.length){
      unsupportedRooms.push(id);
      continue;
    }

    rooms.push({
      room:id,
      options:selected
    });
  }

  return {
    ...common,
    room:null,
    rooms,
    unconfirmedRooms,
    unsupportedRooms,
    pricingIsRoomSpecific:true,
    message:
      "Compare pricing by room. "+
      "Unconfirmed room prices require staff confirmation."
  };
}

module.exports={
  getDetroitRentalPricing
};
