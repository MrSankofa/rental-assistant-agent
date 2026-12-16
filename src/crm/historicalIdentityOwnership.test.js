"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  resolveIdentity,
  identityId
}=require("./contactIdentityRegistry");

const {
  inspectOwnership
}=require("./alternateContactIdentities");

const {
  identityFingerprint
}=require("./alternateIdentityPolicy");

const {
  legacyContactId,
  buildLegacyReleaseMarker
}=require("./canonicalIdentityRelease");

const scope="rental-staging";
const actor="staff:accounts.google.com:123456789";
const at="2026-12-11T20:00:00.000Z";

const owner="c_"+"a".repeat(40);
const other="c_"+"b".repeat(40);

function fixture(){
  return new CRM(new MemoryStore(),scope);
}

async function contact(crm,id,fields={}){
  await crm.store.create("contacts",id,{
    id,
    scope,
    name:"Fictional Historical Prospect",
    email:"",
    phone:"",
    ...fields
  });
}

function alternate(identity,fields={}){
  return {
    ...identity,
    id:identityFingerprint(scope,identity),
    purpose:"historical",
    primary:false,
    retiredAt:null,
    ...fields
  };
}

describe("Historical ownership evidence",()=>{

  test.each([
    {type:"email",value:"historical@example.test"},
    {type:"phone",value:"+12025550100"}
  ])("discovers unindexed primary $type",
    async identity=>{

      const crm=fixture();

      await contact(crm,owner,{
        [identity.type]:identity.value
      });

      expect(await resolveIdentity(crm,identity))
        .toMatchObject({contactId:owner});
    }
  );

  test("discovers equivalent unindexed phone representation",
    async()=>{

      const crm=fixture();

      await contact(crm,owner,{
        phone:"2025550100"
      });

      expect(await resolveIdentity(crm,{
        type:"phone",
        value:"+12025550100"
      })).toMatchObject({contactId:owner});
    }
  );

  test("unindexed alternate retains ownership",
    async()=>{

      const crm=fixture();

      const identity={
        type:"email",
        value:"relay@example.test"
      };

      await contact(crm,owner,{
        email:"primary@example.test",
        alternateIdentities:[
          alternate(identity)
        ]
      });

      expect(await inspectOwnership(crm,identity))
        .toMatchObject({owner});

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test("retired alternate cannot be allocated",
    async()=>{

      const crm=fixture();

      const identity={
        type:"email",
        value:"retired@example.test"
      };

      await contact(crm,owner,{
        alternateIdentities:[
          alternate(identity,{retiredAt:at})
        ]
      });

      expect(await inspectOwnership(crm,identity))
        .toMatchObject({owner});

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test("unindexed archived primary blocks resolution",
    async()=>{

      const crm=fixture();

      const identity={
        type:"email",
        value:"archived@example.test"
      };

      await contact(crm,owner,{
        email:identity.value,
        archivedAt:at
      });

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test("indexed owner cannot conceal unindexed owner",
    async()=>{

      const crm=fixture();

      const identity={
        type:"email",
        value:"conflict@example.test"
      };

      await contact(crm,owner,{
        email:identity.value
      });

      await contact(crm,other,{
        email:identity.value
      });

      const id=identityId(scope,identity);

      await crm.store.create(
        "contactidentities",id,{
          id,
          scope,
          contactId:owner,
          type:"email",
          source:"",
          revokedAt:null
        }
      );

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test("malformed alternate inventory blocks admission",
    async()=>{

      const crm=fixture();

      await contact(crm,owner,{
        alternateIdentities:{invalid:true}
      });

      await expect(resolveIdentity(crm,{
        type:"email",
        value:"new@example.test"
      })).rejects.toHaveProperty("status",409);
    }
  );

  test("truncated contact inventory blocks admission",
    async()=>{

      const crm=fixture();

      jest.spyOn(crm.store,"list")
        .mockImplementation(async collection=>{

          if(collection==="contacts"){
            return Array.from(
              {length:1001},
              (_,index)=>({
                id:"c_"+index.toString(16)
                  .padStart(40,"0"),
                scope,
                email:"",
                phone:""
              })
            );
          }

          return [];
        });

      await expect(resolveIdentity(crm,{
        type:"email",
        value:"new@example.test"
      })).rejects.toHaveProperty("status",409);
    }
  );

  test("valid legacy release is not historical ownership",
    async()=>{

      const crm=fixture();

      const identity={
        type:"email",
        value:"released@example.test"
      };

      const id=legacyContactId(scope,identity);

      await contact(crm,id,{
        email:"corrected@example.test",
        releasedLegacyIdentities:[
          buildLegacyReleaseMarker({
            scope,
            contactId:id,
            identity,
            actor,
            at
          })
        ]
      });

      expect(await inspectOwnership(crm,identity))
        .toMatchObject({owner:null});
    }
  );

});
