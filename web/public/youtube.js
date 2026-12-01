'use strict';
(()=>{
 const ui={address:'',linked:null,draft:'',code:'',busy:false,message:'',speech:null,listening:false};
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 const speechAvailable=Boolean(Recognition&&window.isSecureContext);
 const active=()=>sheet.open&&sheetKind==='youtube';
 const status=()=>snapshot?.youtube;
 function message(text){ui.message=text;const node=$('#youtube-feedback');if(node)node.textContent=text;}
 function stopSpeech(){
  const recognition=ui.speech;ui.speech=null;ui.listening=false;
  if(recognition){recognition.onresult=null;recognition.onerror=null;recognition.onend=null;try{recognition.abort();}catch{}}
 }
 function html(){
  if(!helperOnline&&!status())return '<p class="sheet-intro">Keep your PC awake with Start Remote running, then reconnect to use YouTube search.</p>';
  if(!status())return '<p class="sheet-intro">YouTube search needs the updated PC helper. Restart Start Remote after watching, then reopen this screen.</p>';
  if(!snapshot?.profile)return '<p class="sheet-intro">Connect your Samsung TV first, then link YouTube here.</p>';
  if(!status().linked)return '<p class="sheet-intro">Link YouTube once. Everyone using this PC helper can then search from their phone.</p>'+
   '<p class="help youtube-instructions">On '+esc(snapshot.profile.name)+', open YouTube’s Settings and choose <strong>Add a device</strong> or <strong>Link with TV code</strong>.</p>'+
   '<form id="youtube-link-form"><label for="youtube-code">YouTube TV code</label><input id="youtube-code" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="123 456 789 012" aria-describedby="youtube-code-help" value="'+esc(ui.code)+'">'+
   '<p id="youtube-code-help" class="help">Use the 12-digit TV code, not a Google sign-in code.</p><button id="youtube-link" class="primary wide" type="submit">Link YouTube</button></form>'+
   '<button id="youtube-open" class="wide youtube-open" type="button"><img src="/icons/tv.svg" alt="">Open YouTube on TV</button><p id="youtube-feedback" class="youtube-feedback" role="status"></p>';
  return '<p class="sheet-intro">Keep YouTube open on the TV. Type or dictate, review your words, then search.</p>'+
   '<form id="youtube-query-form"><label for="youtube-query">Search YouTube</label><input id="youtube-query" type="search" enterkeyhint="search" autocomplete="off" maxlength="2000" placeholder="What would you like to watch?" value="'+esc(ui.draft)+'">'+
   '<div class="youtube-draft-actions"><button id="youtube-dictate" type="button"><img src="/icons/mic.svg" alt=""><span>'+(speechAvailable?'Dictate':'Use keyboard dictation')+'</span></button><button id="youtube-clear" type="button">Clear</button></div>'+
   '<p id="youtube-voice-help" class="help">'+(speechAvailable?'Dictation uses your browser’s speech service. Review the text before searching.':'Tap the search field, then use the microphone on your phone’s keyboard to dictate.')+'</p>'+
   '<button id="youtube-submit" class="primary wide" type="submit"><img src="/icons/search.svg" alt="">Search on YouTube</button></form>'+
   '<p id="youtube-feedback" class="youtube-feedback" role="status"></p><button id="youtube-forget" class="youtube-forget" type="button">Forget YouTube link</button>';
 }
 function mount(){
  if(!active())return;
  stopSpeech();$('#sheet-body').innerHTML=html();
  const code=$('#youtube-code'),query=$('#youtube-query');
  if(code)code.oninput=()=>{ui.code=code.value;message('');controls();};
  if(query)query.oninput=()=>{ui.draft=query.value;message('');controls();};
  if($('#youtube-link-form'))$('#youtube-link-form').onsubmit=event=>{event.preventDefault();if(/^\d{12}$/.test(ui.code.replace(/[\s-]/g,'')))void run('link',{code:ui.code});};
  if($('#youtube-query-form'))$('#youtube-query-form').onsubmit=event=>{event.preventDefault();if(ui.draft.trim()&&!ui.listening)void run('search',{text:ui.draft});};
  if($('#youtube-clear'))$('#youtube-clear').onclick=()=>{stopSpeech();ui.draft='';query.value='';message('');controls();query.focus();};
  if($('#youtube-dictate'))$('#youtube-dictate').onclick=dictate;
  if($('#youtube-forget'))$('#youtube-forget').onclick=()=>void run('unlink',{confirm:true});
  if($('#youtube-open'))$('#youtube-open').onclick=()=>void action('launch',{name:'YouTube',appID:'111299001912',deepLink:true},$('#youtube-open'));
  message(ui.message);controls();
 }
 function controls(){
  if(!active())return;
  const blocked=ui.busy||Boolean(status()?.busy),offline=!helperOnline;
  for(const input of $$('#sheet-body input'))input.disabled=blocked||ui.listening;
  const button=(id,disabled,label)=>{const el=$(id);if(!el)return;el.disabled=disabled;if(label)el.textContent=label;};
  button('#youtube-link',blocked||offline||!/^\d{12}$/.test(ui.code.replace(/[\s-]/g,'')),ui.busy?'Linking YouTube…':'Link YouTube');
  button('#youtube-submit',blocked||offline||ui.listening||!ui.draft.trim());
  if($('#youtube-submit'))$('#youtube-submit').lastChild.textContent=ui.busy?'Searching YouTube…':'Search on YouTube';
  button('#youtube-clear',blocked||!ui.draft);
  button('#youtube-dictate',blocked);button('#youtube-forget',blocked||offline);
  button('#youtube-open',blocked||!tvEnabled());
  const dictate=$('#youtube-dictate span');if(dictate)dictate.textContent=ui.listening?'Stop dictating':speechAvailable?'Dictate':'Use keyboard dictation';
  if($('#youtube-dictate'))$('#youtube-dictate').setAttribute('aria-pressed',String(ui.listening));
  $('#youtube-query-form')?.setAttribute('aria-busy',String(ui.busy));
 }
 async function run(command,data){
  if(ui.busy||status()?.busy||!helperOnline)return;
  stopSpeech();document.activeElement?.blur();ui.busy=true;inFlight++;message('');controls();
  const address=snapshot?.profile?.address;
  try{
   const result=await request('youtube/'+command,data);
   if(command==='link')ui.code='';
   ui.message=result.youtubeResult?.message||'';saveSnapshot(result);
  }catch(error){message(error.message);}
  finally{
   ui.busy=false;inFlight--;
   if(snapshot?.profile?.address===address&&active()){message(ui.message);controls();}
  }
 }
 function dictate(){
  if(ui.listening){try{ui.speech?.stop();}catch{stopSpeech();controls();}return;}
  if(!speechAvailable){$('#youtube-query')?.focus();message('Use the microphone on your phone’s keyboard, then tap Search on YouTube.');return;}
  let recognition;
  try{
   recognition=new Recognition();recognition.lang=navigator.language||'en-US';recognition.continuous=false;recognition.interimResults=true;recognition.maxAlternatives=1;
   ui.speech=recognition;ui.listening=true;
   recognition.onresult=event=>{
    if(ui.speech!==recognition||!active())return;
    let final='',interim='';
    for(let index=0;index<event.results.length;index++){
     const words=event.results[index][0]?.transcript||'';
     if(event.results[index].isFinal)final+=words+' ';else interim+=words+' ';
    }
    if(final.trim()){ui.draft=final.trim().slice(0,2000);$('#youtube-query').value=ui.draft;message('Review your words, then tap Search on YouTube.');}
    else message(interim.trim()?'Listening… '+interim.trim():'Listening…');
   };
   recognition.onerror=event=>{
    if(ui.speech!==recognition)return;
    const messages={'not-allowed':'Microphone access wasn’t allowed. You can use your keyboard’s microphone or type instead.','service-not-allowed':'Browser dictation isn’t available here. Use your phone keyboard’s microphone.','audio-capture':'No microphone was available. You can type your search instead.','no-speech':'No speech was detected. Try again or type your search.','network':'The speech service couldn’t connect. Try your keyboard’s microphone or type instead.'};
    message(messages[event.error]||'Dictation ended. Your search is still here.');
   };
   recognition.onend=()=>{if(ui.speech===recognition){ui.speech=null;ui.listening=false;if(ui.message.startsWith('Listening'))message('Dictation ended. Type or try again.');controls();}};
   recognition.start();message('Listening…');controls();
  }catch{
   stopSpeech();message('Browser dictation couldn’t start. Use the microphone on your phone’s keyboard or type instead.');controls();
  }
 }
 window.renderYoutube=()=>{
  if(!active())return;
  const address=snapshot?.profile?.address||'',linked=status()?.linked??null;
  if(address!==ui.address){stopSpeech();ui.address=address;ui.code='';ui.message='';ui.linked=linked;mount();}
  else if(linked!==ui.linked){ui.linked=linked;mount();}
  else controls();
 };
 $('#youtube-search').onclick=()=>{
  if(sheet.open)return;
  if(ui.address!==(snapshot?.profile?.address||'')){ui.code='';ui.message='';}
  ui.address=snapshot?.profile?.address||'';ui.linked=status()?.linked??null;
  openSheet('youtube','YouTube search',html());mount();
 };
 sheet.addEventListener('close',stopSpeech);
 document.addEventListener('visibilitychange',()=>{if(document.hidden){stopSpeech();controls();}});
})();
