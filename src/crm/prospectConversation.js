"use strict";
const crypto = require("crypto");
const { StoreConflict } = require("./storage");
const {
  prepareMemoryWrite
}=require("./prospectMemory");

const {
  ownershipBinding,
  matchesOwnership
}=require("./prospectMemoryOwnership");


const MAX_TURNS = 20;
const RETENTION_DAYS = 30;
const fail = (status, message) => Object.assign(new Error(message), {status});
const docId = engagementId => {
  if (!/^e_[0-9a-f]{40}$/.test(engagementId || ""))
    throw fail(400, "Invalid engagement");
  return "pc_" + crypto.createHash("sha256").update(engagementId).digest("hex");
};
const validTurn = turn => turn && ["user","assistant"].includes(turn.role) &&
  typeof turn.content === "string" && turn.content.length > 0 &&
  turn.content.length <= 4000;
async function loadConversation(
  store,engagementId,{
    now=Date.now(),
    authorizationRows=null
  }={}
){
  const id = docId(engagementId);
  const binding=authorizationRows
    ?ownershipBinding(
      authorizationRows.engagementRow.value,
      authorizationRows.contactRow.value
    )
    :null;

  if(binding && binding.engagementId!==engagementId){
    throw fail(403,"Conversation ownership mismatch");
  }

  const row = await store.get("prospectconversations", id);
  if (!row) return {turns:[], version:null};
  if (row.value.engagementId !== engagementId) throw fail(403,"Conversation mismatch");
  if(binding &&
     !matchesOwnership(row.value,binding)){
    return {turns:[],version:row.version};
  }

  const expires=Date.parse(row.value.expiresAt);

  if(!Number.isFinite(expires) || expires<=now)
    return {turns:[],version:row.version};
  if (!Array.isArray(row.value.turns) ||
      !row.value.turns.every(validTurn)) throw fail(503,"Conversation unavailable");
  return {turns:row.value.turns.slice(-MAX_TURNS),version:row.version};
}
async function appendConversation(store, engagementId, expectedVersion, pair,
  {
    now = Date.now(),
    engagementRow = null,
    loadedMemory = null,
    authorizationRows = null,
    bookingRow = null,
    absentBookingId = null
  } = {}) {
  const id = docId(engagementId);

  if((loadedMemory || authorizationRows ||
      bookingRow || absentBookingId) &&
     !engagementRow){
    throw fail(403,"Verified engagement required");
  }

  if (!Array.isArray(pair) || pair.length !== 2 ||
      pair[0]?.role !== "user" || pair[1]?.role !== "assistant" ||
      !pair.every(validTurn)) throw fail(400,"Invalid conversation turn");
  const row = await store.get("prospectconversations",id);
  if ((row?.version || null) !== expectedVersion)
    throw fail(409,"Conversation updated in another tab");
  const binding=authorizationRows
    ?ownershipBinding(
      engagementRow.value,
      authorizationRows.contactRow.value
    )
    :null;

  if(binding && binding.engagementId!==engagementId){
    throw fail(403,"Conversation ownership mismatch");
  }

  const existing = row &&
    row.value.engagementId===engagementId &&
    Date.parse(row.value.expiresAt)>now &&
    (!binding ||
      matchesOwnership(row.value,binding))
      ?row.value.turns
      :[];
  if (!Array.isArray(existing)) throw fail(503,"Conversation unavailable");
  const next = {id,engagementId,
    ...(binding || {}),
    turns:[...existing,...pair].slice(-MAX_TURNS),
    updatedAt:new Date(now).toISOString(),
    expiresAt:new Date(now + RETENTION_DAYS * 86400000).toISOString()};
  try {
    if(engagementRow){

      if(engagementRow.value.id!==engagementId ||
         engagementRow.value.archivedAt ||
         engagementRow.value.supersededBy){
        throw fail(403,"Prospect session unavailable");
      }

      const memoryWrite=loadedMemory
        ?prepareMemoryWrite(
          engagementRow.value,
          loadedMemory,
          pair[0].content,
          {
            now,
            contact:authorizationRows?.contactRow?.value || null
          }
        )
        :null;

      const guards=[];

      if(authorizationRows){
        const {sessionRow,contactRow}=authorizationRows;

        if(!sessionRow || !contactRow ||
           sessionRow.value.engagementId!==engagementId ||
           sessionRow.value.contactId!==contactRow.value.id ||
           engagementRow.value.contactId!==contactRow.value.id ||
           sessionRow.value.revokedAt ||
           contactRow.value.archivedAt ||
           !Number.isFinite(Date.parse(sessionRow.value.expiresAt)) ||
           Date.parse(sessionRow.value.expiresAt)<=now ||
           (sessionRow.value.identityEpoch || null)!==
             (contactRow.value.identityEpoch || null) ||
           (sessionRow.value.sessionEpoch || null)!==
             (engagementRow.value.sessionEpoch || null)){
          throw fail(403,"Prospect session unavailable");
        }

        guards.push({
          operation:"replace",
          collection:"prospectsessions",
          id:sessionRow.value.id,
          expectedVersion:sessionRow.version,
          value:sessionRow.value
        },{
          operation:"replace",
          collection:"contacts",
          id:contactRow.value.id,
          expectedVersion:contactRow.version,
          value:contactRow.value
        });
      }

      if(absentBookingId){

        if(bookingRow ||
           absentBookingId!==
             engagementRow.value.activeTourBookingId){

          throw fail(403,"Booking context unavailable");

        }

        guards.push({
          operation:"assertAbsent",
          collection:"bookings",
          id:absentBookingId
        });

      }

      if(bookingRow){
        const booking=bookingRow.value;

        if(booking.id!==engagementRow.value.activeTourBookingId){
          throw fail(403,"Booking context unavailable");
        }

        guards.push({
          operation:"replace",
          collection:"bookings",
          id:booking.id,
          expectedVersion:bookingRow.version,
          value:booking
        });
      }

      await store.commit([
        ...guards,
        ...(memoryWrite?[memoryWrite]:[]),
        {
          operation:"replace",
          collection:"engagements",
          id:engagementId,
          expectedVersion:engagementRow.version,
          value:{
            ...engagementRow.value,
            dependencyRevision:
              crypto.randomBytes(16).toString("hex")
          }
        },
        {
          operation:row?"replace":"create",
          collection:"prospectconversations",
          id,
          value:next,
          ...(row?{
            expectedVersion:row.version
          }:{})
        }
      ]);

    }else{

      if (row) await store.replace("prospectconversations",id,next,row.version);
      else if (!await store.create("prospectconversations",id,next))
        throw new StoreConflict();
    }
  } catch (error) {
    if (error instanceof StoreConflict) throw fail(409,"Conversation updated in another tab");
    throw error;
  }
  return next.turns;
}
module.exports={loadConversation,appendConversation,MAX_TURNS,RETENTION_DAYS};
