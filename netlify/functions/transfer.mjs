import {getStore} from "@netlify/blobs";
import {createHash} from "node:crypto";
import {snapshot,commit} from "../drive.mjs";
import {isDeepStrictEqual} from "node:util";
export default async function transfer(req){
 const legacy=getStore({name:"workspace",consistency:"strong"});
 const key="workspace.json";
 const old=await legacy.getWithMetadata(key,{type:"json"});
 const stage=old?.data?.migrated;
 const source=stage?(await snapshot()).records[key]:old.data;
 const admin=source.users.admin;
 const token=req.headers.get("cookie")?.match(/(?:^|; *)__Host-av=([a-f0-9]+)/)?.[1];
 if(req.method!=="POST"||req.headers.get("content-type")!=="application/json"||!token||admin.auth!==createHash("sha256").update(token).digest("hex")||admin.expiry<Date.now())return new Response(null,{status:403});
 const action=(await req.json()).action;

 if(stage){
 if(action!=="retire")return Response.json({stage:true});
 const copy=await snapshot();
 const {blobs}=await legacy.list();
 for(const item of blobs){
 if(item.key===key||item.key.startsWith("permits/"))continue;
 if(!isDeepStrictEqual(copy.records[item.key],await legacy.get(item.key,{type:"json"})))return Response.json({error:"unverified"}, {status:409});
 }
 await Promise.all(blobs.filter(x=>x.key!==key).map(x=>legacy.delete(x.key)));
 return Response.json({remaining:(await legacy.list()).blobs.length});
 }
 let phase="read";
 try{
 const current=await snapshot();
 if(action==="probe")return Response.json({connected:true,existing:!!current.etag});
 if(action!=="transfer")throw Error();
 phase="collect";
 const records={[key]:source};
 const {blobs}=await legacy.list();
 for(const item of blobs){
 if(item.key===key||item.key.startsWith("permits/"))continue;
 if(!item.key.endsWith(".json"))throw Error("Unclassified file");
 records[item.key]=await legacy.get(item.key,{type:"json"});
 }
 if(Object.keys(source.users).length!==6||Object.keys(source.files).length!==5)throw Error();
 phase="commit";
 const saved=await commit(records,current.etag,new Set(Object.keys(records)));
 if(!saved.modified)throw Error();
 phase="verify";
 const copy=await snapshot();
 if(!isDeepStrictEqual(copy.records,records))throw Error();
 phase="switch";
 const switched=await legacy.setJSON(key,{migrated:true,users:{}},{onlyIfMatch:old.etag});
 if(!switched.modified)throw Error();
 return Response.json({verified:true,count:blobs.length,users:Object.keys(source.users).length,files:Object.keys(source.files).length});
 }catch(e){return Response.json({phase,error:e.message.slice(0,80)},{status:409})}
}
