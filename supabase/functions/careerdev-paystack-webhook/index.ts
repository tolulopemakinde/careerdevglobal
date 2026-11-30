import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
const url=Deno.env.get("SUPABASE_URL")!;
const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? (()=>{try{return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")??"{}").default}catch{return undefined}})();
const secret=Deno.env.get("PAYSTACK_SECRET_KEY");const webhookSigningSecret=Deno.env.get("PAYSTACK_WEBHOOK_SIGNING_SECRET");const previousWebhookSigningSecret=Deno.env.get("PAYSTACK_WEBHOOK_SIGNING_SECRET_PREVIOUS");
const headers={"Content-Type":"application/json"};
const reply=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers});
function hex(a:ArrayBuffer){return Array.from(new Uint8Array(a)).map(b=>b.toString(16).padStart(2,"0")).join("")}
async function hmac(s:string,b:Uint8Array){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(s),{name:"HMAC",hash:"SHA-512"},false,["sign"]);return hex(await crypto.subtle.sign("HMAC",k,b))}
async function sha(b:Uint8Array){return hex(await crypto.subtle.digest("SHA-256",b))}
function eq(a:string,b:string){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
async function verifyPaystackSignature(req:Request,raw:Uint8Array):Promise<boolean>{
 const modern=(req.headers.get("paystack-signature")??"").trim();
 const signingSecrets=[webhookSigningSecret,previousWebhookSigningSecret].filter((x):x is string=>Boolean(x));
 if(modern&&signingSecrets.length){
  const fields=modern.split(",").map(x=>x.trim());
  const timestamp=Number(fields.find(x=>x.startsWith("t="))?.slice(2));
  const signatures=fields.filter(x=>x.startsWith("v1=")).map(x=>{const v=x.slice(3);const i=v.indexOf(":");return i>=0?v.slice(i+1).toLowerCase():"";}).filter(x=>/^[0-9a-f]{128}$/.test(x));
  if(Number.isFinite(timestamp)&&Math.abs(Date.now()/1000-timestamp)<=300&&signatures.length){
   const prefix=new TextEncoder().encode(`${timestamp}.`);
   const signed=new Uint8Array(prefix.length+raw.length);signed.set(prefix);signed.set(raw,prefix.length);
   for(const key of signingSecrets){const expected=await hmac(key,signed);if(signatures.some(sig=>eq(expected,sig)))return true;}
  }
  // Fall through to the legacy signature only; it must still match the server-side
  // key for this mode. This supports Test mode before its modern webhook secret is installed.
 }
 const legacy=(req.headers.get("x-paystack-signature")??"").trim().toLowerCase();
 return Boolean(secret&&/^[0-9a-f]{128}$/.test(legacy)&&eq(await hmac(secret,raw),legacy));
}
async function ai(sb:any,event:any,type:string,eref:string,ref:string,hash:string){
 const d=event?.data??{}; const sc=String(d?.subscription_code??d?.subscription?.subscription_code??"").trim()||null;
 const cc=String(d?.customer?.customer_code??d?.customer_code??d?.subscription?.customer?.customer_code??"").trim()||null;
 const pc=String(d?.plan?.plan_code??d?.plan?.code??d?.subscription?.plan?.plan_code??"").trim()||null;
 let sub:any=null;
 if(ref){const r=await sb.from("ai_agent_subscriptions").select("*").eq("paystack_transaction_reference",ref).maybeSingle();sub=r.data}
 if(!sub&&sc){const r=await sb.from("ai_agent_subscriptions").select("*").eq("paystack_subscription_code",sc).maybeSingle();sub=r.data}
 if(!sub&&cc){const r=await sb.from("ai_agent_subscriptions").select("*").eq("paystack_customer_code",cc).order("created_at",{ascending:false}).limit(1).maybeSingle();sub=r.data}
 if(!sub&&pc){const r=await sb.from("ai_agent_subscription_plans").select("plan_key").or(`paystack_monthly_plan_code.eq.${pc},paystack_annual_plan_code.eq.${pc},paystack_monthly_plan_code_ngn.eq.${pc},paystack_annual_plan_code_ngn.eq.${pc}`).maybeSingle();if(r.data){const x=await sb.from("ai_agent_subscriptions").select("*").eq("plan_key",r.data.plan_key).order("created_at",{ascending:false}).limit(1).maybeSingle();sub=x.data}}
 const ins=await sb.from("ai_agent_subscription_webhook_events").insert({provider_key:"paystack",provider_event_reference:eref,event_type:type,signature_verified:true,processing_status:"verified",subscription_id:sub?.id??null,transaction_reference:ref||null,payload_hash:hash,payload:event}).select("id").single();
 if(ins.error){const r=await sb.from("ai_agent_subscription_webhook_events").select("id").eq("provider_key","paystack").eq("provider_event_reference",eref).maybeSingle();if(r.data)return {received:true,duplicate:true,ai_subscription:true,webhook_event_id:r.data.id};throw new Error("AI subscription webhook event could not be recorded")}
 if(!sub){await sb.from("ai_agent_subscription_webhook_events").update({processing_status:"unmatched",error_message:"No matching AI subscription found",processed_at:new Date().toISOString()}).eq("id",ins.data.id);return {processed:false,unmatched:true,ai_subscription:true,webhook_event_id:ins.data.id}}
 const pilotMode=sub.metadata?.careerdev_ai_pilot===true;
 if(pilotMode&&type==="charge.success"){
  const expectedMinorUnits=Math.round(Number(sub.amount)*100);
  const paidAt=d?.paid_at?new Date(d.paid_at):new Date();
  const meta=d?.metadata??{};
  if(!secret?.startsWith("sk_test_")||d?.domain!=="test"||d?.status!=="success"||Number(d?.amount)!==expectedMinorUnits||String(d?.currency??"").toUpperCase()!==String(sub.currency).toUpperCase()||sub.plan_key!=="elite"||sub.billing_interval!=="monthly"||meta.careerdev_ai_pilot!==true||String(meta.careerdev_ai_subscription_id??"")!==sub.id||paidAt<new Date("2026-12-01T00:00:00+01:00")||paidAt>=new Date("2027-01-01T00:00:00+01:00")){
   await sb.from("ai_agent_subscription_webhook_events").update({processing_status:"failed",error_message:"Payment did not satisfy December Test-mode pilot validation",processed_at:new Date().toISOString()}).eq("id",ins.data.id);
   return {processed:false,ai_subscription:true,webhook_event_id:ins.data.id,error:"Pilot payment validation failed"};
  }
 }
 const u:any={updated_at:new Date().toISOString(),metadata:{...(sub.metadata??{}),last_webhook_event:type,last_webhook_event_reference:eref}};
 if(sc)u.paystack_subscription_code=sc;if(cc)u.paystack_customer_code=cc;
 const np=d?.next_payment_date??d?.subscription?.next_payment_date??null, paid=d?.paid_at??null;
 if(type==="subscription.create"){u.status="active";if(np)u.current_period_end=new Date(np).toISOString()}
 else if(type==="charge.success"){
  u.status="active";
  if(pilotMode){u.current_period_start=(paid?new Date(paid):new Date()).toISOString();u.current_period_end=new Date("2027-01-01T00:00:00+01:00").toISOString();u.metadata={...u.metadata,pilot_access_expires_at:new Date("2027-01-01T00:00:00+01:00").toISOString(),recurring_billing:false,paystack_domain:"test"}}
  else{if(paid)u.current_period_start=new Date(paid).toISOString();if(np)u.current_period_end=new Date(np).toISOString()}
 }
 else if(type==="invoice.payment_failed"){u.status="attention"}
 else if(type==="subscription.not_renew"){u.status="non_renewing"}
 else if(type==="subscription.disable"){u.status="canceled"}
 else if(type==="invoice.update"){const st=String(d?.status??"").toLowerCase();if(st==="paid"||st==="success")u.status="active";if(st==="failed")u.status="attention"}
 const up=await sb.from("ai_agent_subscriptions").update(u).eq("id",sub.id);if(up.error){await sb.from("ai_agent_subscription_webhook_events").update({processing_status:"failed",error_message:up.error.message}).eq("id",ins.data.id);throw new Error("AI subscription state could not be updated")}
 await sb.from("ai_agent_subscription_webhook_events").update({processing_status:"processed",processed_at:new Date().toISOString()}).eq("id",ins.data.id);
 return {processed:true,ai_subscription:true,webhook_event_id:ins.data.id,subscription_id:sub.id,event_type:type}
}
Deno.serve(async req=>{if(req.method!=="POST")return reply({error:"Method not allowed"},405);if(!service||(!secret&&!webhookSigningSecret&&!previousWebhookSigningSecret))return reply({error:"Webhook credentials are not configured"},503);try{
 const raw=new Uint8Array(await req.arrayBuffer());if(!await verifyPaystackSignature(req,raw))return reply({error:"Invalid Paystack signature"},401);
 const hash=await sha(raw);let event:any;try{event=JSON.parse(new TextDecoder().decode(raw))}catch{return reply({error:"Invalid JSON payload"},400)}
 const type=String(event?.event??"").trim().toLowerCase(),d=event?.data??{},eref=String(d?.id??d?.reference??d?.subscription_code??d?.subscription?.subscription_code??"").trim(),ref=String(d?.reference??"").trim();if(!type||!eref)return reply({error:"Invalid Paystack event"},400);
 const sb=createClient(url,service);
 if(["subscription.create","subscription.disable","subscription.not_renew","invoice.create","invoice.payment_failed","invoice.update"].includes(type)||(type==="charge.success"&&ref.startsWith("CDG-AI-PILOT-")))return reply(await ai(sb,event,type,eref,ref,hash));
 const {data:ex}=await sb.from("marketplace_payment_webhook_events").select("id").eq("provider_key","paystack").eq("provider_event_reference",eref).maybeSingle();if(ex)return reply({received:true,duplicate:true,webhook_event_id:ex.id});
 let tid:string|null=null;if(ref){const {data:tx}=await sb.from("marketplace_transactions").select("id").eq("provider_key","paystack").eq("provider_transaction_reference",ref).maybeSingle();tid=tx?.id??null;if(!tid){const {data:i}=await sb.from("marketplace_payment_intents").select("transaction_id").eq("provider_key","paystack").eq("provider_intent_reference",ref).maybeSingle();tid=i?.transaction_id??null}}
 const {data:ins,error:ie}=await sb.from("marketplace_payment_webhook_events").insert({provider_key:"paystack",provider_event_reference:eref,event_type:type,signature_verified:true,processing_status:"verified",transaction_id:tid,payload_hash:hash,payload:event}).select("id").single();if(ie){return reply({error:"Webhook event could not be recorded"},500)}
 const {data:applied,error:ae}=await sb.rpc("apply_paystack_webhook_state",{p_webhook_event_id:ins.id});if(ae){await sb.from("marketplace_payment_webhook_events").update({processing_status:"failed",error_message:ae.message}).eq("id",ins.id);return reply({received:true,processed:false,webhook_event_id:ins.id,error:"Payment state could not be applied"},500)}
 return reply({received:true,processed:true,webhook_event_id:ins.id,result:applied})
}catch(e){return reply({error:"Webhook processing failed",detail:String(e)},500)}});