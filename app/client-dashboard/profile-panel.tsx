'use client';

import {useEffect,useState} from 'react';
import {createSupabaseBrowserClient} from '../../lib/supabase-browser';
import ProfileAvatarUploader from '../components/profile-avatar-uploader';
import TimezoneSelect from '../components/timezone-select';

type Props={userId:string};
export default function ClientProfilePanel({userId}:Props){
 const supabase=createSupabaseBrowserClient();const [profile,setProfile]=useState<any>(null);const [registeredEmail,setRegisteredEmail]=useState('');const [emailFollowUpConsent,setEmailFollowUpConsent]=useState(false);const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');const [error,setError]=useState('');
 async function load(){
  setError('');
  const {data:{user}}=await supabase.auth.getUser();
  if(!user){setError('Your session has expired. Please sign in again.');return}
  const authEmail=user.email||'';setRegisteredEmail(authEmail);setEmailFollowUpConsent(user.user_metadata?.email_follow_up_consent===true);
  const {data:p,error:pe}=await supabase.from('profiles').select('id,full_name,email,phone,country,timezone,bio,linkedin_url,avatar_url').eq('id',userId).maybeSingle();
  if(pe){setError(pe.message);return}
  if(!p){
   const defaultName=user.user_metadata?.full_name||user.user_metadata?.name||authEmail.split('@')[0]||'CareerDev Client';
   const {data:created,error:ce}=await supabase.from('profiles').insert({id:userId,full_name:defaultName,email:authEmail}).select('id,full_name,email,phone,country,timezone,bio,linkedin_url,avatar_url').single();
   if(ce){setError(`Could not initialize your profile: ${ce.message}`);return}
   setProfile(created);return;
  }
  setProfile({...p,email:p.email||authEmail});
 }
 useEffect(()=>{load()},[userId]);
 function field(k:string,v:string){setProfile((p:any)=>({...p,[k]:v}))}
 async function save(){
  setBusy(true);setMessage('');setError('');
  const email=registeredEmail||profile?.email||'';
  const {data:saved,error:e}=await supabase.from('profiles').upsert({id:userId,email,full_name:profile?.full_name,phone:profile?.phone,country:profile?.country,timezone:profile?.timezone,bio:profile?.bio,linkedin_url:profile?.linkedin_url},{onConflict:'id'}).select('id,full_name,email,phone,country,timezone,bio,linkedin_url,avatar_url').single();
  if(e||!saved){setError(`Could not save your profile: ${e?.message||'No profile row was returned.'}`);setBusy(false);return}
  setProfile(saved);setRegisteredEmail(email);const {error:consentError}=await supabase.functions.invoke('careerdev-brevo-account-sync',{body:{mode:'update_consent',consent:emailFollowUpConsent}});if(consentError){setError(`Profile saved, but the email preference could not be updated: ${consentError.message}`);setBusy(false);return}setMessage('Profile and email preferences updated successfully.');setBusy(false)
 }
 return <section id="profile" tabIndex={-1} className="dash-card profile-account-card"><div className="account-heading"><div><p className="section-kicker">YOUR ACCOUNT</p><h2>Profile & profile picture</h2><p className="note">Keep your profile current so coaches have useful context before a session.</p></div><ProfileAvatarUploader userId={userId} avatarUrl={profile?.avatar_url} name={profile?.full_name} size="lg"/></div><div className="form-grid profile-form"><label>Full name<input value={profile?.full_name??''} onChange={e=>field('full_name',e.target.value)}/></label><label>Email<input value={registeredEmail||profile?.email||''} disabled readOnly/></label><label>Phone<input value={profile?.phone??''} onChange={e=>field('phone',e.target.value)}/></label><label>Country<input value={profile?.country??''} onChange={e=>field('country',e.target.value)}/></label><TimezoneSelect value={profile?.timezone??''} onChange={v=>field('timezone',v)} /><label>LinkedIn<input value={profile?.linkedin_url??''} onChange={e=>field('linkedin_url',e.target.value)}/></label><label className="wide">About you<textarea value={profile?.bio??''} onChange={e=>field('bio',e.target.value)} placeholder="Tell your coach a little about your goals or background."/></label></div><div className="cdg-auth-consent-wrap" style={{marginTop:16}}><label className="cdg-auth-checkbox"><input type="checkbox" checked={emailFollowUpConsent} onChange={e=>setEmailFollowUpConsent(e.target.checked)}/><span>Send me occasional CareerDev Global follow-up emails about career development resources, platform updates, services and opportunities. I can change this preference at any time.</span></label></div>{(message||error)&&<div className={error?'dash-message profile-error':'dash-message'}>{error||message}</div>}<button onClick={save} disabled={busy||!profile}>{busy?'Saving…':'Save profile changes'}</button></section>
}
