(() => {
 'use strict';
 const names={editorial:'Éditorial',paper:'Papier découpé',blueprint:'Schéma technique',kinetic:'Typographie cinétique',cartoon:'Personnage',pixel:'Pixel',product:'Studio produit',data:'Données'};
 const ids=Object.keys(names),known=id=>ids.includes(id)?id:'auto';
 const effect='Guide la prochaine création. Ce choix n’applique pas de filtre aux médias existants et ne change ni les plans ni les compétences sélectionnées.';
 const color=value=>typeof value==='string'&&/^#[\da-f]{6}$/i.test(value);
 const fold=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 let metadata=new Map(),session=null,opening=false;
 const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 const action=(text,fn,cls='secondary compact',icon)=>{const b=node('button',cls,text),glyph=icon||UI.actionIcon?.(text);b.type='button';if(glyph)b.prepend(UI.icon(glyph));b.onclick=()=>Promise.resolve().then(fn).catch(fail);return b;};
 const stamp=()=>({project:p,revision:p.revision,generation,editEpoch});
 const unchanged=s=>s.project===p&&s.revision===p.revision&&s.generation===generation&&s.editEpoch===editEpoch;
 const live=s=>session===s&&s.root.isConnected&&$('modal').open;

 // Original, static geometric swatches. No remote images, fonts or repository assets.
 function preview(id,palette={}){
  const canvas=node('canvas','creative-preview');canvas.width=320;canvas.height=180;canvas.setAttribute('aria-hidden','true');
  const c=canvas.getContext('2d');
  const bg=color(palette.background)?palette.background:'#20232d',accent=color(palette.accent)?palette.accent:'#f49bb0',ink=color(palette.ink)?palette.ink:'#edeef3';
  const rect=(x,y,w,h,fill,r=0)=>{c.fillStyle=fill;c.beginPath();c.roundRect(x,y,w,h,r);c.fill();};
  const circle=(x,y,r,fill)=>{c.fillStyle=fill;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();};
  const line=(points,stroke,width=2)=>{c.strokeStyle=stroke;c.lineWidth=width;c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();};
  const text=(value,x,y,size,fill,weight=600)=>{c.fillStyle=fill;c.font=`${weight} ${size}px "Source Sans 3", sans-serif`;c.fillText(value,x,y);};
  rect(0,0,320,180,bg);
  if(id==='editorial'){
   rect(22,24,5,132,accent);text('Aa',44,111,86,ink);text('01',258,39,16,accent);
   line([[203,68],[292,68]],ink);line([[203,82],[279,82]],ink);line([[203,96],[287,96]],ink);
   rect(45,136,246,2,ink);rect(45,146,91,5,accent);
  }else if(id==='paper'){
   c.save();c.translate(157,91);c.rotate(-.16);rect(-79,-51,146,105,ink,2);c.restore();
   c.save();c.translate(174,96);c.rotate(.12);rect(-72,-48,141,100,accent,2);c.restore();
   c.fillStyle=bg;c.beginPath();c.moveTo(123,115);c.lineTo(160,63);c.lineTo(203,120);c.closePath();c.fill();
   circle(216,55,18,ink);line([[95,143],[139,152]],ink,2);
  }else if(id==='blueprint'){
   c.save();c.globalAlpha=.16;for(let x=0;x<320;x+=20)line([[x,0],[x,180]],ink,1);for(let y=0;y<180;y+=20)line([[0,y],[320,y]],ink,1);c.restore();
   line([[81,132],[81,49],[222,49],[222,132],[81,132]],ink,2);
   c.strokeStyle=accent;c.lineWidth=3;c.beginPath();c.arc(152,91,31,0,Math.PI*2);c.stroke();
   line([[68,35],[234,35]],accent,1);line([[81,29],[81,41]],accent,1);line([[222,29],[222,41]],accent,1);
   line([[152,51],[152,131]],accent,1);line([[113,91],[191,91]],accent,1);text('120',245,96,17,ink);
  }else if(id==='kinetic'){
   c.save();c.translate(26,104);c.rotate(-.13);text('Aa',0,0,105,ink);text('Aa',142,27,73,accent);c.restore();
   line([[22,139],[95,139]],accent,5);line([[244,33],[294,33]],ink,3);line([[263,44],[294,44]],ink,3);
  }else if(id==='cartoon'){
   circle(158,90,55,ink);circle(141,80,5,bg);circle(177,80,5,bg);
   c.strokeStyle=bg;c.lineWidth=4;c.beginPath();c.arc(159,92,24,.15,Math.PI-.15);c.stroke();
   circle(125,99,10,accent);circle(191,99,10,accent);
   line([[74,50],[67,37]],accent,4);line([[60,77],[46,75]],accent,4);line([[243,49],[253,37]],accent,4);line([[250,112],[268,117]],accent,4);
  }else if(id==='pixel'){
   const pattern=['00111100','01111110','11011011','11111111','01011010','00100100'];
   pattern.forEach((row,y)=>[...row].forEach((v,x)=>{if(v==='1')rect(80+x*20,27+y*20,18,18,y<2?accent:ink);}));
   rect(38,39,12,12,accent);rect(273,130,12,12,accent);rect(261,142,12,12,accent);
  }else if(id==='product'){
   c.save();c.globalAlpha=.25;c.fillStyle=ink;c.beginPath();c.ellipse(160,147,78,13,0,0,Math.PI*2);c.fill();c.restore();
   rect(125,40,70,102,ink,18);rect(138,25,44,22,accent,5);rect(136,77,48,35,accent,3);
   line([[146,87],[174,87]],bg,3);line([[146,98],[166,98]],bg,3);line([[237,64],[270,64]],accent,2);circle(253,105,6,accent);
  }else{
   line([[39,29],[39,145],[290,145]],ink,1);
   [38,62,47,94,116].forEach((h,i)=>rect(60+i*44,144-h,25,h,i===4?accent:ink,3));
   const points=[[73,91],[117,68],[161,81],[205,40],[261,28]];
   line(points,accent,3);points.forEach(([x,y])=>circle(x,y,4,accent));
  }
  return canvas;
 }

 function refresh(){
  const b=$('creativeBtn');if(!b||!p)return;
  const id=known(p.creativeDirection?.styleId),name=id==='auto'?'Automatique':metadata.get(id)?.name||names[id];
  b.querySelector('.creative-current').textContent=name;
  b.setAttribute('aria-label','Style visuel : '+name);
 }
 function conflict(s){
  s.error.textContent='Le projet a changé. Fermez puis rouvrez Styles avant de choisir.';
  s.error.hidden=false;s.conflict=true;s.choose.disabled=true;
 }
 async function choose(s){
  if(!live(s)||s.saving||s.conflict)return;
  const controls=[...s.root.querySelectorAll('input,textarea,button')].map(input=>({input,disabled:input.disabled}));
  controls.forEach(({input})=>{input.disabled=true;});
  s.saving=true;s.choose.disabled=true;s.root.setAttribute('aria-busy','true');
  try{
   if(!unchanged(s.anchor)){conflict(s);return;}
   await flush();
   if(!live(s))return;
   if(!unchanged(s.anchor)){conflict(s);return;}
   // Check the backend too: its change notification may still be in flight.
   const current=(await api.call('get')).project;
   if(!live(s))return;
   if(!unchanged(s.anchor)||current.revision!==s.anchor.revision){conflict(s);return;}
   const direction={styleId:s.styleId,notes:s.notes.value.slice(0,3000)};
   const selected=s.styles.get(s.styleId==='auto'?s.recommended:s.styleId);
   const palette=s.palette.checked&&selected?.palette;
   p.creativeDirection=direction;
   if(palette){p.background=palette.background;p.accent=palette.accent;}
   changed(false);fields();
   if(palette){renderScenes();draw();}
   const applied=stamp();
   await flush();
   if(!live(s))return;
   // flush can recover a conflict by loading the remote project without throwing.
   if(p!==applied.project||generation!==applied.generation||editEpoch!==applied.editEpoch||dirty||p.revision<=applied.revision){conflict(s);return;}
   $('modal').close();
  }catch(e){if(live(s)){s.error.textContent=e.message||String(e);s.error.hidden=false;}else fail(e);}
  finally{s.saving=false;s.root.removeAttribute('aria-busy');controls.forEach(({input,disabled})=>{input.disabled=disabled;});if(live(s))s.choose.disabled=s.conflict;}
 }

 async function open(){
  if(opening)return;
  opening=true;
  const navigation=modalEpoch;
  try{
   await flush();
   if(navigation!==modalEpoch)return;
   const anchor=stamp(),data=await api.call('creative-catalog');
   if(navigation!==modalEpoch)return;
   if(!unchanged(anchor))throw Error('Le projet a changé. Rouvrez Styles.');
   if(!Array.isArray(data?.styles)||!Array.isArray(data.references))throw Error('Catalogue visuel indisponible.');
   const styles=new Map(ids.map(id=>{
    const raw=data.styles.find(s=>s.id===id)||{},palette=raw.palette;
    return [id,{id,name:typeof raw.name==='string'?raw.name:names[id],description:typeof raw.description==='string'?raw.description:'',tags:Array.isArray(raw.tags)?raw.tags:[],palette:palette&&color(palette.background)&&color(palette.accent)?palette:null}];
   }));
   metadata=styles;refresh();
   const body=modal('Styles',effect),root=node('div','creative-panel');body.append(root);
   const s={root,anchor,styles,recommended:known(data.recommended),styleId:known(p.creativeDirection?.styleId),saving:false,conflict:false};session=s;
   const styleView=node('section','creative-styles'),referenceView=node('section','creative-references');referenceView.hidden=true;
   styleView.setAttribute('aria-label','Styles');referenceView.setAttribute('aria-label','Références');
   const switchView=action('Références',()=>{
    const show=referenceView.hidden;styleView.hidden=show;referenceView.hidden=!show;
    switchView.textContent=show?'Styles':'Références';const glyph=UI.actionIcon?.(switchView.textContent);if(glyph)UI.setIcon(switchView,glyph);switchView.setAttribute('aria-pressed',String(show));UI.hideTooltip();
   },'quiet compact');switchView.setAttribute('aria-pressed','false');$('modalActions').prepend(switchView);
   const search=node('input');search.type='search';search.placeholder='Filtrer les styles';search.setAttribute('aria-label','Filtrer les styles');
   const searchRow=node('div','creative-search');searchRow.append(UI.icon('search'),search);
   const group=node('div','creative-choices');group.setAttribute('role','radiogroup');group.setAttribute('aria-label','Style visuel');
   const autoRow=node('div','creative-auto'),autoLabel=node('label','creative-choice'),auto=node('input');auto.type='radio';auto.name='creative-style';auto.value='auto';auto.checked=s.styleId==='auto';
   autoLabel.append(auto,UI.icon('wand-sparkles'),node('span','','Automatique'));autoRow.append(autoLabel,UI.info('Automatique',s.recommended==='auto'?'Le style sera déterminé par la demande.':`Style proposé pour cette demande : ${styles.get(s.recommended).name}. Le choix automatique suit les prochaines demandes.`));
   const grid=node('div','creative-grid'),cards=[];
   const select=id=>{s.styleId=id;sync();};auto.onchange=()=>select('auto');
   for(const style of styles.values()){
    const card=node('article','creative-card'),label=node('label','creative-card-label'),caption=node('span','creative-card-caption'),radio=node('input');
    radio.type='radio';radio.name='creative-style';radio.value=style.id;radio.checked=s.styleId===style.id;
    caption.append(radio);const glyph=UI.styleIcon?.(style.id);if(glyph)caption.append(UI.icon(glyph));caption.append(node('span','',style.name));label.append(preview(style.id,style.palette||{}),caption);card.append(label,UI.info(style.name,style.description));
    radio.onchange=()=>select(style.id);grid.append(card);cards.push({card,radio,style});
   }
   const empty=node('p','creative-empty','Aucun style trouvé.');empty.hidden=true;empty.setAttribute('role','status');
   group.append(autoRow,grid,empty);styleView.append(searchRow,group);
   const notesLabel=node('label','field creative-notes'),notesTitle=node('span','feature-label','Consignes visuelles'),notes=node('textarea');notesTitle.prepend(UI.icon('pencil'));notesLabel.append(notesTitle);notes.id='creativeNotes';notes.rows=3;notes.maxLength=3000;notes.value=typeof p.creativeDirection?.notes==='string'?p.creativeDirection.notes.slice(0,3000):'';notesLabel.append(notes);s.notes=notes;
   const paletteRow=node('div','creative-palette'),paletteLabel=node('label','check-label'),palette=node('input');palette.type='checkbox';palette.checked=false;paletteLabel.append(palette,UI.icon('palette'),document.createTextNode('Appliquer la palette'));s.palette=palette;
   paletteRow.append(paletteLabel,UI.info('Appliquer la palette','Applique uniquement les couleurs Fond et Accent du style au projet. En mode automatique, utilise le style proposé pour la demande actuelle.'));
   styleView.append(notesLabel,paletteRow);
   const sync=()=>{
    auto.checked=s.styleId==='auto';autoRow.classList.toggle('selected',auto.checked);
    cards.forEach(({card,radio,style})=>{radio.checked=style.id===s.styleId;card.classList.toggle('selected',radio.checked);});
    palette.disabled=!styles.get(s.styleId==='auto'?s.recommended:s.styleId)?.palette;
    if(palette.disabled)palette.checked=false;
   };
   search.oninput=()=>{
    const q=fold(search.value.trim());let count=0;
    for(const {card,style} of cards){card.hidden=!fold([style.name,style.id,...style.tags].join(' ')).includes(q);if(!card.hidden)count++;}
    empty.hidden=count!==0;UI.hideTooltip();
   };
   for(const ref of data.references){
    if(typeof ref.id!=='string'||typeof ref.name!=='string')continue;
    const row=node('div','tool-row creative-reference'),title=node('div','tool-title',ref.name);
    title.prepend(UI.icon('book-open'));title.append(UI.info(ref.name,typeof ref.description==='string'?ref.description:''));
    const openRef=action('Ouvrir',async()=>{
     openRef.disabled=true;
     try{await flush();if(live(s))await api.call('reference-open',{id:ref.id});}
     finally{openRef.disabled=false;}
    },'secondary compact','external-link');openRef.setAttribute('aria-label','Ouvrir '+ref.name);row.append(title,openRef);referenceView.append(row);
   }
   if(!referenceView.childElementCount)referenceView.append(node('p','creative-empty','Aucune référence disponible.'));
   const error=node('p','creative-error');error.hidden=true;error.setAttribute('role','alert');s.error=error;
   const footer=node('div','modal-footer creative-footer'),cancel=action('Annuler',()=>$('modal').close());s.choose=action('Choisir',()=>choose(s),'primary');
   footer.append(cancel,s.choose);root.append(styleView,referenceView,error,footer);sync();search.focus();
  }finally{opening=false;}
 }
 function init(){
  $('creativeBtn').onclick=()=>open().catch(fail);
  $('modal').addEventListener('close',()=>{modalEpoch++;if(session){session=null;UI.hideTooltip();}});
  refresh();
 }
 window.CreativeUI={init,refresh};
})();
