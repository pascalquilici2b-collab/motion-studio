(() => {
 'use strict';
 const ids=['claude','codex','local'],names={claude:'Claude',codex:'ChatGPT',local:'IA locale'},icons={claude:'sun',codex:'message-square',local:'cpu'};
 const labels={connected:'Connexion réussie',disconnected:'Non connecté',connecting:'Connexion en cours…',installing:'Installation en cours…',missing:'À installer',error:'Erreur de connexion',unknown:'Non vérifié'};
 let status={selected:'claude',providers:{},local:{engine:'ollama',url:'http://127.0.0.1:11434',model:''},busy:false};
 let started=false,supported=false,initial=null,sequence=0,command=0,pending=null,error='',view=null,formDirty=false,assistantBusy=null;
 const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const textError=e=>e?.message||String(e),provider=()=>status.providers[status.selected]||{state:'unknown'};
 const isOpen=()=>!!view?.root.matches(':popover-open');
 function normalize(value){
  if(!value||!ids.includes(value.selected)||!value.providers)return null;
  const providers={};for(const id of ids){const data=value.providers[id]||{};providers[id]={state:Object.hasOwn(labels,data.state)?data.state:'unknown',error:typeof data.error==='string'?data.error:'',loginUrl:typeof data.loginUrl==='string'?data.loginUrl:'',needsCode:data.needsCode===true,progress:Number.isFinite(data.progress)?Math.max(0,Math.min(100,data.progress)):null,models:Array.isArray(data.models)?data.models.filter(m=>m&&typeof m.id==='string'&&m.id).slice(0,1000).map(m=>({id:m.id,label:typeof m.label==='string'?m.label:m.id})):[]};}
  return {selected:value.selected,providers,busy:!!value.busy,local:{engine:value.local?.engine==='lmstudio'?'lmstudio':'ollama',url:typeof value.local?.url==='string'?value.local.url:'',model:typeof value.local?.model==='string'?value.local.model:''}};
 }
 function accept(value){const next=normalize(value);if(!next)return false;status=next;supported=true;sequence++;$('provider').value=status.selected;try{localStorage.setItem('studio-provider',status.selected);}catch{}render();return true;}
 function button(text,icon,fn){const n=make('button','secondary compact',text);n.type='button';n.prepend(UI.icon(icon));n.onclick=fn;return n;}
 function models(){
  const v=view,current=formDirty?v.model.value:status.local.model,items=status.providers.local?.models||[];
  const signature=JSON.stringify([items,current]);if(signature===v.modelsKey)return;v.modelsKey=signature;
  v.model.replaceChildren();const blank=make('option','',items.length?'Choisir un modèle':status.providers.local?.state==='unknown'?'Actualiser les modèles':'Aucun modèle détecté');blank.value='';v.model.append(blank);
  for(const item of items){const option=make('option','',item.label);option.value=item.id;v.model.append(option);}
  if(current&&!items.some(m=>m.id===current)){const option=make('option','',current+' · non détecté');option.value=current;v.model.append(option);}
  v.model.value=current;
 }
 function render(){
  if(!view)return;const v=view,data=provider(),state=labels[data.state]||labels.unknown,busy=!!pending||status.busy,active=document.activeElement;
  UI.setIcon(v.trigger,icons[status.selected]);v.triggerName.textContent=names[status.selected];v.triggerState.textContent=state;
  v.trigger.dataset.accountState=data.state;v.trigger.setAttribute('aria-label','Comptes IA : '+names[status.selected]+' · '+state);v.trigger.dataset.tip=names[status.selected]+' · '+state;
  for(const id of ids){v.radios[id].checked=status.selected===id;v.radios[id].disabled=busy;v.states[id].textContent=labels[status.providers[id]?.state]||labels.unknown;}
  v.state.textContent=state;v.cloud.hidden=status.selected==='local';v.local.hidden=status.selected!=='local';
  v.modelName.textContent=status.selected==='claude'?'Opus 5.5':'Codex · modèle par défaut';
  v.login.textContent=data.state==='missing'?'Installer et se connecter':data.state==='connected'?'Reconnecter':'Se connecter';v.login.prepend(UI.icon(data.state==='missing'?'download':'log-in'));
  v.login.hidden=['connecting','installing'].includes(data.state);v.login.disabled=busy||!supported;
  v.openLogin.hidden=!data.loginUrl;v.openLogin.disabled=!!pending&&pending.name!=='account-login';
  v.cancel.hidden=!['connecting','installing'].includes(data.state)&&!['account-login','account-install'].includes(pending?.name);v.cancel.disabled=pending?.name==='account-cancel';
  v.progress.hidden=data.state!=='installing';if(!Number.isFinite(data.progress))v.progress.removeAttribute('value');else v.progress.value=data.progress;
  v.codeBox.hidden=!data.needsCode;if(!data.needsCode)v.code.value='';v.code.disabled=!!pending;v.submitCode.disabled=!!pending;
  v.refresh.disabled=!!pending||!supported;v.engine.disabled=busy||!supported;v.url.disabled=busy||!supported;v.model.disabled=busy||!supported;v.apply.disabled=busy||!supported;
  if(!formDirty){v.engine.value=status.local.engine;v.url.value=status.local.url;}models();
  const message=error||data.error;v.error.hidden=!message;v.error.textContent=message;
  if(isOpen()&&[v.login,v.cancel,v.openLogin,v.submitCode,v.code].includes(active)&&(active.hidden||active.disabled||(active===v.code||active===v.submitCode)&&v.codeBox.hidden)){
   const next=data.needsCode&&!v.code.disabled?v.code:[v.cancel,v.login,v.refresh].find(n=>!n.hidden&&!n.disabled);(next||v.state).focus();
  }
 }
 async function run(name,args){
  const bypass=name==='account-cancel'||name==='account-open-login';if(pending&&!bypass)return;
  const id=++command,stamp=++sequence,token={name};pending=token;error='';render();
  token.promise=(async()=>{
   try{const result=await api.call(name,args);if(id!==command)return;
    if(name==='account-open-login'){if(result!==true)throw Error('La page de connexion n’a pas pu être ouverte.');}
    else if(stamp===sequence&&!accept(result))throw Error('État des comptes indisponible.');
    if(name==='account-local'){formDirty=false;view.modelsKey=null;}
   }catch(e){if(id===command)error=textError(e);}
   finally{if(pending===token){pending=null;render();}}
  })();return token.promise;
 }
 async function select(id){
  if(!ids.includes(id))return;
  if(!supported){sequence++;status.selected=id;$('provider').value=id;try{localStorage.setItem('studio-provider',id);}catch{}error='';render();return;}
  $('provider').value=status.selected;return run('account-select',{provider:id});
 }
 function localValue(){return {engine:view.engine.value,url:view.url.value.trim(),model:view.model.value};}
 function localApply(){return run('account-local',localValue());}
 function close(restore=false){if(!isOpen())return;view.code.value='';view.root.hidePopover();if(restore)view.trigger.focus();}
 function open(){
  if(!view)return;if(isOpen()){close(true);return;}view.root.showPopover();view.trigger.setAttribute('aria-expanded','true');UI.hideTooltip();const target=[view.radios[status.selected],view.cancel,view.refresh].find(n=>!n.hidden&&!n.disabled);(target||view.state).focus();
 }
 async function refresh(){return run(formDirty&&status.selected==='local'?'account-local':status.selected==='local'?'account-models':'account-status',formDirty&&status.selected==='local'?localValue():{refresh:true});}
 function setup(){
  if(started)return initial;started=true;const trigger=$('accountsBtn');if(!trigger)return Promise.resolve();
  const selected=$('provider').value;if(ids.includes(selected))status.selected=selected;
  const root=make('section','accounts-menu');root.id='accountsMenu';root.setAttribute('popover','auto');root.setAttribute('role','dialog');root.setAttribute('aria-label','Comptes IA');document.body.append(root);
  const v=view={root,trigger,radios:{},states:{},modelsKey:null};
  v.triggerName=$('accountsName');v.triggerState=$('accountsState');trigger.setAttribute('aria-controls',root.id);trigger.onclick=open;
  root.addEventListener('toggle',event=>{trigger.setAttribute('aria-expanded',event.newState==='open'?'true':'false');if(event.newState!=='open')v.code.value='';});
  root.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);}});
  const heading=make('div','accounts-heading');heading.append(make('strong','','Comptes IA'),UI.info('Comptes IA','La connexion s’ouvre dans le navigateur système. Claude utilise Opus 5.5 ; ChatGPT utilise Codex avec son modèle par défaut. Le choix de l’assistant conserve le projet.'));
  const dismiss=button('','x',()=>close(true));dismiss.className='quiet icon-button';dismiss.setAttribute('aria-label','Fermer les comptes IA');heading.append(dismiss);root.append(heading);
  const choices=make('fieldset','accounts-providers'),legend=make('legend','accounts-sr-only','Assistant');choices.append(legend);
  for(const id of ids){const label=make('label','accounts-provider'),radio=make('input'),copy=make('span','accounts-provider-copy');radio.type='radio';radio.name='account-provider';radio.value=id;radio.setAttribute('aria-label',names[id]);radio.onchange=()=>{if(radio.checked)void select(id);};v.radios[id]=radio;v.states[id]=make('span','accounts-provider-state');copy.append(make('span','',names[id]),v.states[id]);label.append(radio,UI.icon(icons[id]),copy);choices.append(label);}root.append(choices);
  v.state=make('p','accounts-status');v.state.tabIndex=-1;v.state.setAttribute('role','status');root.append(v.state);
  v.cloud=make('div','accounts-cloud');v.modelName=make('span');v.cloud.append(v.modelName);const actions=make('div','accounts-actions');
  v.login=button('Se connecter','log-in',()=>run(provider().state==='missing'?'account-install':'account-login',{provider:status.selected}));v.openLogin=button('Ouvrir la connexion','external-link',()=>run('account-open-login',{provider:status.selected}));v.cancel=button('Annuler','x',()=>run('account-cancel',{provider:status.selected}));actions.append(v.login,v.openLogin,v.cancel);v.cloud.append(actions);
  v.progress=make('progress');v.progress.max=100;v.progress.setAttribute('aria-label','Installation de l’assistant');v.cloud.append(v.progress);
  v.codeBox=make('form','accounts-code');v.code=make('input');v.code.type='password';v.code.autocomplete='off';v.code.spellcheck=false;v.code.maxLength=8192;v.code.setAttribute('aria-label','Code de connexion');v.submitCode=button('Valider le code','check',()=>{if(!v.code.value.trim())return;const code=v.code.value.trim();v.code.value='';return run('account-code',{provider:status.selected,code});});
  const codeLabel=make('label','field');codeLabel.append(make('span','','Code de connexion'),v.code);v.codeBox.append(codeLabel,v.submitCode);v.codeBox.onsubmit=event=>{event.preventDefault();void v.submitCode.onclick();};v.cloud.append(v.codeBox);root.append(v.cloud);
  v.local=make('div','accounts-local');const field=(label,node)=>{const wrap=make('label','field');wrap.append(make('span','',label),node);node.setAttribute('aria-label',label);v.local.append(wrap);};
  v.engine=make('select');for(const [id,label] of [['ollama','Ollama'],['lmstudio','LM Studio']]){const option=make('option','',label);option.value=id;v.engine.append(option);}field('Moteur local',v.engine);
  v.url=make('input');v.url.type='url';v.url.maxLength=2048;v.url.spellcheck=false;field('Adresse du moteur',v.url);
  v.model=make('select');field('Modèle local',v.model);v.apply=button('Appliquer','check',localApply);v.local.append(v.apply);root.append(v.local);
  v.engine.onchange=()=>{formDirty=true;v.url.value=v.engine.value==='lmstudio'?'http://127.0.0.1:1234':'http://127.0.0.1:11434';v.model.value='';};v.url.oninput=()=>{formDirty=true;};v.model.onchange=()=>{formDirty=true;};
  v.error=make('p','accounts-error');v.error.setAttribute('role','alert');root.append(v.error);
  const footer=make('div','accounts-footer');v.refresh=button('Actualiser','refresh-cw',refresh);v.configure=button('Configurer un dossier','folder-cog',async()=>{close();try{await connect();}catch(e){error=textError(e);render();open();}});footer.append(v.refresh,v.configure);root.append(footer);
  $('provider').addEventListener('change',()=>void select($('provider').value));
  api.on(event=>{
   if(event.type==='accounts'){error='';accept(event.status);}
   if(event.type==='assistant'){
    const busy=event.job?.state==='running'||!!event.job?.stopping;if(busy===assistantBusy)return;assistantBusy=busy;
    const stamp=sequence;void api.call('account-status').then(value=>{if(stamp===sequence&&!pending)accept(value);}).catch(()=>{});
   }
  });render();
  const stamp=sequence;initial=(async()=>{try{const value=await api.call('account-status');if(stamp===sequence)accept(value);}catch{/* Older hosts keep the editor and legacy selection usable. */}})();return initial;
 }
 async function ready(){await initial;if(pending)await pending.promise;}
 window.setupAccountsUI=setup;window.AccountsUI={open,close,ready};
})();
