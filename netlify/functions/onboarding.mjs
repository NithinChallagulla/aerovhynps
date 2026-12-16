import {snapshot,commit} from "../drive.mjs";
import initial from "../users.json" with {type:"json"};
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";

import {sendNotification} from "web-push";
export default async req=>{
 if(req.method!=="POST"||Date.now()>1797432759490||createHash("sha256").update(req.headers.get("authorization")||"").digest("hex")!=="097d27afa4bbee4c9dd0b9aeadb334cc090999c6421659c5cab0c45419eeb448")return new Response(null,{status:403});
 const {records,etag}=await snapshot(),before=structuredClone(records);
 const d=records["workspace.json"],ids=["taran","mithilesh","pranav","rithesh","vijay"];
 if(d.onboardDec16||ids.some(id=>!d.users[id])||Object.keys(d.users).length!==6)return new Response(null,{status:409});
 for(const id of ids){
 const u=d.users[id];
 if(u.verifier!==initial[id].hash)u.history=[{verifier:u.verifier,salt:u.salt,strong:!!u.strong},...(u.history||[])];
 Object.assign(u,{salt:initial[id].salt,verifier:initial[id].hash,strong:false,pending:true});
 delete u.auth;delete u.session;delete u.expiry;delete u.failures;
 }
 d.onboardDec16=true;
 const saved=await commit(records,etag,new Set());
 if(!saved.modified)return new Response(null,{status:409});
 const copy=(await snapshot()).records;
 const ws=copy["workspace.json"];
 const reset=ids.filter(id=>ws.users[id].pending&&ws.users[id].verifier===initial[id].hash&&!ws.users[id].auth);
 const adminSame=isDeepStrictEqual(before["workspace.json"].users.admin,ws.users.admin);
 const comparable=structuredClone(copy);comparable["workspace.json"].users=before["workspace.json"].users;delete comparable["workspace.json"].onboardDec16;
 const workSame=isDeepStrictEqual(comparable,before);
 const recipients=ids.filter(id=>d.vapid&&d.users[id].push&&!d.users[id].disabled);
 const results=await Promise.allSettled(recipients.map(id=>sendNotification(d.users[id].push,JSON.stringify({topic:"Please sign in and reset your password"}),{vapidDetails:{subject:"https://erp.aerovhyn.in",...d.vapid},TTL:86400,timeout:4000})));
 return Response.json({reset,adminSame,workSame,subscribed:recipients.length,sent:results.filter(x=>x.status==="fulfilled").length},{headers:{"Cache-Control":"no-store"}});
}