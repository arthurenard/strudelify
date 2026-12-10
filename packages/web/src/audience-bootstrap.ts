/** Standalone native-Umami policy/runtime shared by app and script-only static pages.
 * Kept on one line at render time so compact() cannot change the CSP-authorised bytes.
 * No SDK, storage, identifiers, DOM inspection or user-content hooks.
 */
export const PRIVATE_AUDIENCE_BOOTSTRAP = String.raw`(function(){
  'use strict';
  var hosts=['strudelify.arthurenard.me','strudelify.pages.dev'];
  var website='aaf010d4-f2b0-4554-83b2-942e0f12db5d';
  var rich=true;
  var memoryOptOut=false,storageBlocked=false,previouslyEnabled,resetMetrics=function(){};
  function preference(){try{return !!window.localStorage.getItem('umami.disabled');}catch(e){storageBlocked=true;return true;}}
  function signal(){return navigator.globalPrivacyControl===true||navigator.doNotTrack==='1'||navigator.doNotTrack==='yes'||window.doNotTrack==='1'||window.doNotTrack==='yes';}
  function optedOut(){return memoryOptOut||preference()||signal();}
  function updateControl(){
    var control=document.getElementById('audience-optout'),status=document.getElementById('audience-optout-status');
    if(!control||!status)return;
    control.checked=optedOut();
    status.textContent=storageBlocked?'Preference storage is blocked. Audience measurement is disabled on this page; this cannot save a choice for other tabs or future visits. Do Not Track or Global Privacy Control can provide a browser-level signal.':signal()?'Your browser privacy signal disables audience measurement. Clearing this control cannot override that signal.':control.checked?'Audience measurement is disabled in this browser for this site. This choice is stored only as the non-identifying umami.disabled preference.':rich?'No opt-out preference is saved. Clearing an opt-out does not supply consent to other tracking.':'No opt-out preference is saved. This is not consent to expanded analytics; richer measurement remains disabled.';
  }
  function bindControl(){
    var control=document.getElementById('audience-optout');if(!control)return;
    updateControl();
    control.addEventListener('change',function(){
      memoryOptOut=control.checked;
      try{if(memoryOptOut)window.localStorage.setItem('umami.disabled','1');else window.localStorage.removeItem('umami.disabled');storageBlocked=false;}catch(e){storageBlocked=true;memoryOptOut=true;}
      resetMetrics(enabled());
      updateControl();
    });
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bindControl,{once:true});else bindControl();
  window.addEventListener('storage',function(e){if(e.key==='umami.disabled'||e.key===null){memoryOptOut=false;resetMetrics(enabled());updateControl();}});
  function enabled(){var allowed=hosts.indexOf(location.hostname)>=0&&!optedOut();if(!allowed||previouslyEnabled!==allowed)resetMetrics(allowed);previouslyEnabled=allowed;return allowed;}
  if(!enabled()||document.getElementById('private-audience'))return;
  var songIds=new Set(),song='',queue=[],clock=null,lastClock=null,playSeconds=0,activeSeconds=0;
  var lastSample=performance.now(),lastInteraction=-Infinity,wasVisible=document.visibilityState==='visible';

  /* Forget history at privacy boundaries; retain the public song and clock provider only.
     A fresh allowed snapshot counts future playback, never the disabled interval. */
  if(rich)resetMetrics=function(allowed){
    queue=[];playSeconds=0;activeSeconds=0;lastClock=null;
    lastSample=performance.now();lastInteraction=-Infinity;wasVisible=document.visibilityState==='visible';
    if(allowed){var value=null;try{value=clock?clock():null;}catch(e){}if(typeof value==='number'&&Number.isFinite(value))lastClock=value;}
  };

  var rules={search_used:{results:['0','1-5','6-12','13+']},browse_used:{surface:['palette','artists']},song_opened:{song_id:'song'},track_change:{song_id:'song'},play:{song_id:'song'},pause:{song_id:'song'},stop:{song_id:'song'},playback_time:{song_id:'song',seconds:'playSeconds'},engaged_time:{seconds:'activeSeconds'},copy_code:{song_id:'song'},export_code:{song_id:'song'},share_code:{song_id:'song'},load_ready:{stage:['catalogue','song'],duration:['lt1s','1-3s','3-10s','10s+']},load_error:{stage:['catalogue','song']},player_error:{stage:['play','refresh']}};
  function page(){var p=location.pathname;if(p==='/')return ['home','/'];if(/^\/song\/[^/]+\/?$/.test(p))return ['song','/song/'];if(/^\/artist\/[^/]+\/?$/.test(p))return ['artist','/artist/'];if(/^\/artists(?:\/(?:[a-z]|0-9|other)(?:\/|\/index\.html)?|\/index\.html|\/)?$/.test(p))return ['artists','/artists/'];if(/^\/privacy(?:\.html|\/)?$/.test(p))return ['privacy','/privacy.html'];return ['notfound','/404.html'];}
  function dataFor(name,data){
    if(!Object.prototype.hasOwnProperty.call(rules,name)||!data||typeof data!=='object'||Array.isArray(data))return false;
    var rule=rules[name],keys=Object.keys(rule),out={};
    if(Object.keys(data).length!==keys.length)return false;
    for(var i=0;i<keys.length;i++){
      var k=keys[i],v=data[k],r=rule[k];
      if(Array.isArray(r)){if(r.indexOf(v)<0)return false;}
      else if(r==='song'){if(typeof v!=='string'||!/^[a-z0-9][a-z0-9-]{0,159}$/.test(v)||!songIds.has(v))return false;}
      else if(r==='playSeconds'){if(!Number.isInteger(v)||v<1||v>60)return false;}
      else if(r==='activeSeconds'){if(!Number.isInteger(v)||v<5||v>60||v%5!==0)return false;}
      out[k]=v;
    }
    return out;
  }
  window.privateAudienceBeforeSend=function(type,payload){
    if(!enabled()||type!=='event'||!payload||payload.website!==website||payload.id!==undefined)return false;
    var out={website:website,hostname:location.hostname,url:rich?page()[1]:'/',referrer:''};
    if(!rich&&payload.name!==undefined)return false;
    if(payload.name!==undefined){var data=dataFor(payload.name,payload.data);if(!data)return false;out.name=payload.name;out.data=data;}
    return out;
  };
  if(rich){
  function event(name,data){
    if(!enabled()){queue=[];return;}
    var clean=dataFor(name,data);if(!clean)return;
    var item={name:name,data:clean},key=JSON.stringify(item);
    if((name==='search_used'||name==='browse_used')&&queue.some(function(q){return q.key===key;}))return;
    if(queue.length<24)queue.push({name:name,data:clean,key:key});
  }
  function sample(){
    var now=performance.now(),visible=document.visibilityState==='visible';
    if(!enabled())return;
    if(visible&&wasVisible){activeSeconds+=Math.max(0,Math.min(now,lastInteraction+30000)-lastSample)/1000;}
    lastSample=now;wasVisible=visible;
    var value=null;try{value=clock?clock():null;}catch(e){}
    if(typeof value==='number'&&Number.isFinite(value)){
      if(lastClock!==null)playSeconds+=Math.max(0,Math.min(60,value-lastClock));
      lastClock=value;
    }else lastClock=null;
  }
  function durations(){
    var seconds=Math.min(60,Math.floor(playSeconds));
    if(seconds>0&&song){event('playback_time',{song_id:song,seconds:seconds});playSeconds-=seconds;}
    var active=Math.min(60,Math.floor(activeSeconds/5)*5);
    if(active>=5){event('engaged_time',{seconds:active});activeSeconds-=active;}
  }
  function flush(){
    sample();durations();
    if(!enabled()){queue=[];return;}
    if(!window.umami||typeof window.umami.track!=='function')return;
    var batch=queue;queue=[];
    batch.forEach(function(item){try{var result=window.umami.track(item.name,item.data);if(result&&result.catch)result.catch(function(){});}catch(e){}});
  }
  window.strudelifyMetrics={
    event:event,
    transport:function(name){if(song&&(name==='play'||name==='pause'||name==='stop'))event(name,{song_id:song});},
    catalogue:function(ids){songIds=new Set(ids.filter(function(id){return typeof id==='string'&&/^[a-z0-9][a-z0-9-]{0,159}$/.test(id);}));},
    song:function(id){if(!songIds.has(id))return;sample();durations();if(song&&song!==id)event('track_change',{song_id:id});song=id;lastClock=null;playSeconds=0;event('song_opened',{song_id:id});},
    clock:function(fn){sample();clock=fn;lastClock=null;sample();},
    checkpoint:function(){sample();},
    rebase:function(){lastClock=null;sample();},
    flush:flush
  };
  function interaction(e){if(!enabled()||!e.isTrusted||document.visibilityState!=='visible')return;sample();lastInteraction=performance.now();}
  document.addEventListener('pointerdown',interaction,{passive:true});
  document.addEventListener('focusin',function(e){if(navigator.userActivation&&navigator.userActivation.isActive)interaction(e);},{passive:true});
  document.addEventListener('wheel',interaction,{passive:true});
  document.addEventListener('visibilitychange',function(){flush();lastSample=performance.now();wasVisible=document.visibilityState==='visible';});
  window.addEventListener('pagehide',flush);
  setInterval(sample,5000);
  setInterval(flush,30000);
  if(page()[0]==='artists')event('browse_used',{surface:'artists'});
  }
  var s=document.createElement('script');s.id='private-audience';s.defer=true;s.src='https://metrics.arthurenard.me/script.js';s.crossOrigin='anonymous';s.referrerPolicy='no-referrer';
  var attrs={'data-website-id':website,'data-domains':hosts.join(','),'data-before-send':'privateAudienceBeforeSend','data-exclude-search':'true','data-exclude-hash':'true','data-do-not-track':'true','data-performance':'false','data-errors':'false','data-fetch-credentials':'omit'};
  Object.keys(attrs).forEach(function(k){s.setAttribute(k,attrs[k]);});
  document.head.appendChild(s);
})();`.replace(/\n\s*/g, ' ');
