"use strict";

// Preserve existing registry identifiers.
// Enumerate equivalent legacy US representations
// without changing the established hash algorithm.

function phoneIdentityRepresentations(value){

  const {
    normalizeIdentity
  }=require("./contactIdentityRegistry");

  const {
    normalizeAlternateIdentity
  }=require("./alternateIdentityPolicy");

  const original=normalizeIdentity({
    type:"phone",
    value
  }).value;

  let canonical;

  try{

    canonical=normalizeAlternateIdentity({
      type:"phone",
      value:original
    }).value;

  }catch(error){

    // Preserve the historical lookup behavior for
    // previously accepted noncanonical numbers.
    if(error.status!==400){
      throw error;
    }

    return [original];
  }

  const values=new Set([
    canonical,
    original
  ]);

  if(/^\+1[0-9]{10}$/.test(canonical)){

    values.add(canonical.slice(1));
    values.add(canonical.slice(2));
  }

  return [...values];
}

module.exports={
  phoneIdentityRepresentations
};
