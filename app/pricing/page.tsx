'use client';

import { useEffect, useState } from 'react';
import { createSupabaseBrowserClient } from '../../lib/supabase-browser';

type Plan={plan_key:string;name:string;description:string;monthly_price:number;annual_price:number;monthly_price_ngn:number;annual_price_ngn:number;currency:string;monthly_credits:number;included_agents:string[]};
type ServiceEntitlement={plan_key:string;feature_key:string;feature_name:string;description:string|null;enabled:boolean;monthly_quantity:number|null;availability_status:string};
const planOrder=['fresher','starter','professional','career_pro','elite'];

export default function PricingPage(){
  const supabase=createSupabaseBrowserClient();
  const [plans,setPlans]=useState<Plan[]>([]);
  const [serviceEntitlements,setServiceEntitlements]=useState<ServiceEntitlement[]>([]);
  const [interval,setInterval]=useState<'monthly'|'annual'>('monthly');
  const [currency,setCurrency]=useState<'USD'|'NGN'>('NGN');
  const [usdSubscriptionsEnabled,setUsdSubscriptionsEnabled]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState<string|null>(null);
  const [message,setMessage]=useState('');
  const [currentPlan,setCurrentPlan]=useState<string|null>(null);
  const [controlledPilot,setControlledPilot]=useState(false);
  const visiblePlans = controlledPilot ? plans.filter(p=>p.plan_key==='elite') : plans;

  useEffect(()=>{
    const now = new Date();
    setControlledPilot(now >= new Date('2026-12-01T00:00:00+01:00') && now < new Date('2027-01-01T00:00:00+01:00'));
    void load();
  },[]);
  async function load(){
    const params=new URLSearchParams(window.location.search);
    const reference=params.get('reference');
    if(params.get('payment')==='return'&&reference){
      setMessage('Verifying your Paystack payment…');
      const {data,error}=await supabase.functions.invoke('careerdev-ai-subscription-verify',{body:{reference}});
      if(error||!data?.status){setMessage(data?.error||error?.message||'Payment verification is still pending. Please refresh shortly.');}
      else{setMessage('Payment verified. Your AI Agent subscription is now active.');window.history.replaceState({},'','/pricing');}
    }
    const [{data:plansData},{data:serviceData},{data:subscription},{data:currencySettings}]=await Promise.all([
      supabase.from('ai_agent_subscription_plans').select('plan_key,name,description,monthly_price,annual_price,monthly_price_ngn,annual_price_ngn,currency,monthly_credits,included_agents').eq('active',true).order('sort_order'),
      supabase.from('ai_plan_service_entitlements').select('plan_key,feature_key,feature_name,description,enabled,monthly_quantity,availability_status').eq('enabled',true).eq('availability_status','available'),
      supabase.rpc('get_my_ai_subscription'),
      supabase.from('ai_subscription_currency_settings').select('enabled').eq('currency','USD').maybeSingle()
    ]);
    const usdEnabled=currencySettings?.enabled===true;
    setUsdSubscriptionsEnabled(usdEnabled);
    if(!usdEnabled)setCurrency('NGN');
    setPlans(((plansData||[]) as Plan[]).sort((a,b)=>planOrder.indexOf(a.plan_key)-planOrder.indexOf(b.plan_key)));
    setServiceEntitlements((serviceData||[]) as ServiceEntitlement[]);
    setCurrentPlan(Array.isArray(subscription)&&subscription[0]?.plan_key?subscription[0].plan_key:null);
    setLoading(false);
  }
  async function subscribe(planKey:string){
    setBusy(planKey);setMessage('');
    try{
      const {data:{user}}=await supabase.auth.getUser();
      if(!user){window.location.assign('/account?next=/pricing');return}
      const {data,error}=await supabase.functions.invoke('careerdev-ai-subscription-checkout',{body:{plan_key:planKey,billing_interval:interval,currency}});
      if(error){
        let detail='';
        try{detail=error.context?JSON.stringify(await error.context.json()):''}catch{}
        let parsed='';
        try{const body=detail?JSON.parse(detail):null;parsed=body?.user_message||body?.detail||body?.error||''}catch{}
        throw new Error(parsed||error.message||'Could not start checkout.');
      }
      const url=data?.authorization_url||data?.checkout_url;
      if(typeof url!=='string'||!url) throw new Error(data?.error||'Payment checkout is not currently available.');
      window.location.assign(url);
    }catch(e:any){setMessage(e?.message||'Could not start subscription checkout.')}finally{setBusy(null)}
  }
  const money=(p:Plan)=>currency==='NGN'?(interval==='monthly'?p.monthly_price_ngn:p.annual_price_ngn):(interval==='monthly'?p.monthly_price:p.annual_price);
  const symbol=currency==='NGN'?'₦':'$';
  const agentLabel=(key:string)=>key.replace(/_agent$/,'').replaceAll('_',' ');
  return <main style={{minHeight:'100vh',background:'linear-gradient(180deg,#f7fbff,#eef6fb)',color:'#09233f',padding:'40px 16px 80px'}}>
    <div style={{maxWidth:1240,margin:'0 auto'}}>
      <section style={{position:'relative',minHeight:360,borderRadius:22,overflow:'hidden',marginBottom:30,backgroundImage:"linear-gradient(90deg,rgba(3,24,55,.94) 0%,rgba(5,35,74,.82) 55%,rgba(5,35,74,.72) 100%),url('https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=2400&q=85')",backgroundSize:'cover',backgroundPosition:'center'}}>
        <div style={{position:'relative',zIndex:1,minHeight:360,display:'flex',alignItems:'center',padding:'42px clamp(24px,6vw,70px)',color:'#fff'}}>
          <div style={{maxWidth:780}}>
            <div style={{fontSize:13,fontWeight:900,letterSpacing:1.2,textTransform:'uppercase',opacity:.86}}>CareerDev Global • AI & Automation</div>
            <h1 style={{fontSize:'clamp(2.3rem,5vw,4rem)',lineHeight:1.05,margin:'12px 0 14px'}}>CareerDev AI Agent Pricing</h1>
            <p style={{fontSize:'clamp(1rem,2vw,1.2rem)',lineHeight:1.65,margin:0,maxWidth:700,color:'rgba(255,255,255,.9)'}}>Choose a subscription for the 16 Client & Coach AI Agents, with a shared Career Intelligence Profile and governed human oversight.</p>
            <p style={{fontWeight:900,margin:'18px 0 0'}}>AI processes. Humans decide.</p>
          </div>
        </div>
      </section>
      <header style={{display:'flex',justifyContent:'space-between',gap:18,alignItems:'center',flexWrap:'wrap',marginBottom:30}}>
        <div><a href="/" style={{color:'#176da9',fontWeight:800,textDecoration:'none'}}>← CareerDev Global</a><p style={{margin:'10px 0 0',color:'#527085',maxWidth:760}}>Flexible access to the CareerDev Global client and coach AI workspace.</p></div>
        <a href="/agents" style={{padding:'11px 15px',border:'1px solid #c8d9e8',borderRadius:10,background:'#fff',color:'#173b59',fontWeight:800,textDecoration:'none'}}>AI Agent Workspace →</a>
      </header>
      {controlledPilot&&<div role="status" style={{margin:'0 auto 22px',maxWidth:900,padding:18,borderRadius:14,background:'#eaf4ff',border:'1px solid #b8d5ee',color:'#173b59',lineHeight:1.65}}>
        <strong>December Controlled Pilot · 1–31 December 2026</strong>
        <div>Choose the Elite plan to test all 16 Client & Coach AI agents. Checkout uses a one-time Paystack Test-mode transaction only; no real funds are collected and no recurring subscription is created. Pilot access ends at midnight on 31 December (Nigeria time).</div>
      </div>}
      <div style={{display:'flex',justifyContent:'center',gap:10,flexWrap:'wrap',marginBottom:12}}>
        <div style={{display:'inline-flex',padding:4,borderRadius:999,background:'#fff',border:'1px solid #c8d9e8'}}>
          {!controlledPilot&&usdSubscriptionsEnabled&&<button onClick={()=>setCurrency('USD')} style={{border:0,borderRadius:999,padding:'10px 18px',fontWeight:900,background:currency==='USD'?'#0b5d9b':'transparent',color:currency==='USD'?'#fff':'#173b59'}}>USD ($)</button>}
          <button onClick={()=>setCurrency('NGN')} disabled={controlledPilot} style={{border:0,borderRadius:999,padding:'10px 18px',fontWeight:900,background:currency==='NGN'?'#0b5d9b':'transparent',color:currency==='NGN'?'#fff':'#173b59'}}>NGN (₦)</button>
        </div>
        <div style={{display:'inline-flex',padding:4,borderRadius:999,background:'#fff',border:'1px solid #c8d9e8'}}>
          <button onClick={()=>setInterval('monthly')} style={{border:0,borderRadius:999,padding:'10px 18px',fontWeight:900,background:interval==='monthly'?'#0b5d9b':'transparent',color:interval==='monthly'?'#fff':'#173b59'}}>Monthly</button>
          {!controlledPilot&&<button onClick={()=>setInterval('annual')} style={{border:0,borderRadius:999,padding:'10px 18px',fontWeight:900,background:interval==='annual'?'#0b5d9b':'transparent',color:interval==='annual'?'#fff':'#173b59'}}>Annual</button>}
        </div>
      </div>
      {!usdSubscriptionsEnabled&&<p style={{textAlign:'center',fontSize:12,color:'#718394',margin:'0 0 20px'}}>USD checkout is temporarily unavailable while Paystack completes account currency enablement. NGN checkout remains available.</p>}
      {currency==='NGN'&&<p style={{textAlign:'center',fontSize:12,color:'#718394',margin:'0 0 20px'}}>NGN pricing is a rounded local-price schedule for Nigeria, not a live FX conversion.</p>}
      {message&&<div style={{marginBottom:18,padding:14,borderRadius:12,background:'#fff4e5',border:'1px solid #f0c36a',color:'#684b00'}}>{message}</div>}
      {loading?<p>Loading plans…</p>:<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:16}}>
        {visiblePlans.map((p)=>{const price=money(p);const popular=p.plan_key==='professional';const isCurrent=currentPlan===p.plan_key;return <article key={p.plan_key} style={{position:'relative',background:'#fff',border:popular?'2px solid #0b5d9b':'1px solid #d8e6f1',borderRadius:18,padding:22,boxShadow:'0 10px 30px rgba(0,60,100,.07)',display:'flex',flexDirection:'column',height:'100%',boxSizing:'border-box'}}>
          {popular&&<span style={{position:'absolute',top:-12,left:18,padding:'5px 10px',borderRadius:999,background:'#0b5d9b',color:'#fff',fontSize:11,fontWeight:900}}>MOST POPULAR</span>}
          <h2 style={{margin:'4px 0 4px',fontSize:'clamp(1.15rem,1.7vw,1.35rem)',lineHeight:1.2,whiteSpace:'normal',overflowWrap:'anywhere'}}>{p.name}</h2>
          <p style={{minHeight:62,color:'#527085',fontSize:14,lineHeight:1.5}}>{p.description}</p>
          <div style={{fontSize:34,fontWeight:900,margin:'14px 0 2px'}}>{symbol}{price.toLocaleString(undefined,{minimumFractionDigits:currency==='USD'?2:0,maximumFractionDigits:currency==='USD'?2:0})}<span style={{fontSize:14,fontWeight:600,color:'#718394'}}>/{interval==='monthly'?'month':'year'}</span></div>
          <p style={{fontSize:12,color:'#718394',marginTop:0}}>{p.monthly_credits.toLocaleString()} AI credits/month allowance</p>
          <div style={{fontSize:13,lineHeight:1.75,marginBottom:18,paddingTop:10,borderTop:'1px solid #e2edf5'}}>
            <strong style={{display:'block',marginBottom:6}}>{p.included_agents.length} of 16 AI agents included</strong>
            {p.included_agents.map(k=><div key={k}>✓ {agentLabel(k)}</div>)}
          </div>
          {serviceEntitlements.filter(s=>s.plan_key===p.plan_key).length>0&&<div style={{fontSize:13,lineHeight:1.65,marginBottom:18,paddingTop:10,borderTop:'1px solid #e2edf5'}}>
            <strong style={{display:'block',marginBottom:6}}>Additional services included</strong>
            {serviceEntitlements.filter(s=>s.plan_key===p.plan_key).map(s=><div key={s.feature_key}>✓ {s.feature_name}{s.monthly_quantity?` — ${s.monthly_quantity}/month`:''}</div>)}
          </div>}
          {(p.plan_key==='career_pro'||p.plan_key==='elite')&&<div style={{fontSize:12,lineHeight:1.6,marginBottom:18,paddingTop:10,borderTop:'1px solid #e2edf5',color:'#527085'}}>
            {p.plan_key==='career_pro'&&<><strong>Priority Support</strong><div>✓ Support requests are automatically routed to the priority queue.</div><a href="/support" style={{color:'#0b5d9b',fontWeight:800}}>Open Support Center →</a></>}
            {p.plan_key==='elite'&&<><strong>Premium Support + Cross-Border Intelligence</strong><div>✓ Premium support routing with an SLA target.</div><div>✓ International career-intelligence request workflow.</div><div style={{marginTop:6}}><a href="/support" style={{color:'#0b5d9b',fontWeight:800}}>Support Center →</a> · <a href="/cross-border-intelligence" style={{color:'#0b5d9b',fontWeight:800}}>Cross-Border Intelligence →</a></div></>}
          </div>}
          <button disabled={busy!==null||isCurrent} onClick={()=>subscribe(p.plan_key)} style={{width:'100%',marginTop:'auto',padding:'12px 14px',border:0,borderRadius:10,background:isCurrent?'#e8eef3':'#0b5d9b',color:isCurrent?'#527085':'#fff',fontWeight:900,cursor:isCurrent?'default':'pointer'}}>{isCurrent?'Current Plan':busy===p.plan_key?'Preparing secure checkout…':'Choose '+p.name}</button>
        </article>})}
      </div>}
      <section style={{marginTop:28,background:'#fff',border:'1px solid #d8e6f1',borderRadius:16,padding:20}}>
        <h2 style={{marginTop:0}}>How access works</h2>
        <p style={{color:'#527085',lineHeight:1.6}}>Your active subscription controls which of the 16 Client & Coach AI Agents can be opened in the AI Agent Workspace. Published plans can also include separately governed service entitlements, such as Advanced Career Intelligence and Human Coach Review, where shown on the plan card. The platform keeps the internal/admin agents separate from these customer plans.</p>
        <p style={{color:'#527085',lineHeight:1.6}}>Subscriptions are processed securely through Paystack. Payment status is verified server-side before AI Agent access is activated.</p>
        <p style={{color:'#527085',lineHeight:1.6}}>If your bank or card provider declines a payment for insufficient funds, the subscription is not activated. Use a funded payment method and retry; the platform does not override bank declines.</p>
      </section>
    </div>
  </main>
}
