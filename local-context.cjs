'use strict';
// Budget the actual UTF-8 JSON, including escapes. Leave headroom for the reply
// on typical local models; only essential project data can raise this target.
const TARGET=56*1024;
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
function terms(text){
 return new Set(String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\d]{3,}/gu)||[]);
}
function ranked(items,request){
 const words=terms(request);
 const score=item=>[...terms(item.name)].reduce((n,word)=>n+Number(words.has(word)),0);
 return items.map(item=>({item,score:score(item)})).sort((a,b)=>b.score-a.score).map(x=>x.item);
}
function prefix(text,limit){
 // The empty string's quotes are already counted in the enclosing record.
 if(bytes(text)-2<=limit)return text;
 let lo=0,hi=Math.min(text.length,limit);
 while(lo<hi){
  const mid=Math.ceil((lo+hi)/2);
  if(bytes(text.slice(0,mid))-2<=limit)lo=mid;else hi=mid-1;
 }
 if(lo&&/[\uD800-\uDBFF]/.test(text[lo-1]))lo--;
 return text.slice(0,lo);
}
function append(list,values,budget){
 for(const item of values){
  const size=bytes(item)+(list.length?1:0);
  if(size>budget)continue;
  list.push(item);budget-=size;
 }
 return budget;
}
function excerpts(records,field,budget){
 // Short records return unused space to the longer records. Never let the
 // first large document or skill consume every later one's share.
 const pending=records.map(record=>({record,text:record[field]||'',size:bytes(record[field]||'')})).sort((a,b)=>a.size-b.size);
 for(const [index,{record,text}] of pending.entries()){
  const part=prefix(text,Math.floor(budget/(pending.length-index)));
  record[field]=part;
  if(part.length<text.length)record.truncated=true;
  budget-=bytes(part)-2;
 }
 return budget;
}
function prepare(input,limit){
 const {media,contextMedia,documents,compositionDocuments,skills,project,hardware}=input;
 // The parent restores the complete lists after validation. The film contract
 // already contains the previous HTML when it is needed for a free-form edit.
 const copy={...project};
 for(const field of ['documents','contextMedia','compositionDocuments','media','productionDocument','productionSource'])delete copy[field];
 const totals={documents:project.documents?.length||documents.length,media:media.length,contextMedia:contextMedia.length,compositionDocuments:compositionDocuments.length};
 const context={...input,project:copy,totals};
 if(bytes(context)<=Math.min(limit,TARGET))return context;
 if(hardware?.recommendations){
  const {recommendations,...profile}=hardware;
  context.hardware=profile; // execution, tools, warnings and rules stay available
 }
 const used=new Set();
 for(const list of [project.scenes,project.audio,project.layers])for(const entry of list||[])if(entry.sourceId)used.add(entry.sourceId);
 for(const plan of [input.approvedStoryboard,input.planContext?.previous]){
  for(const scene of plan?.scenes||[])for(const id of scene.sourceIds||[])used.add(id);
 }
 const query=[input.request,input.planContext?.feedback,input.approvedStoryboard?.reformulation].join(' ');
 // Metadata and pinned sources are accounted for before allocating any text.
 context.media=media.filter(asset=>used.has(asset.id));
 context.contextMedia=[];context.compositionDocuments=[];
 context.skills=skills.map(s=>({...s,instructions:''}));
 context.documents=documents.map(d=>({...d,text:'',truncated:!!d.truncated}));
 const base=bytes(context);
 if(base>limit){
  const message=input.contract?'La source du film et son contrat sont trop longs pour le modèle local.':
   input.approvedStoryboard?'Le scénario validé et le montage sont trop longs pour le modèle local.':
   input.planContext?.previous?'Le scénario précédent et le montage sont trop longs pour le modèle local.':
   'Le montage et ses consignes dépassent la capacité du modèle local.';
  throw Object.assign(Error(message+' Le projet est conservé. Vous pouvez choisir un autre assistant.'),{code:'LOCAL_CONTEXT'});
 }
 const target=Math.min(limit,Math.max(TARGET,base+16*1024));
 const room=target-base;
 const others=media.filter(asset=>!used.has(asset.id));
 if(bytes(media)-bytes(context.media)<=room*.4)context.media=media;
 else append(context.media,ranked(others,query),Math.floor(room*.4));
 let remaining=target-bytes(context);
 const referenceBudget=Math.floor(remaining*.15);
 const available=remaining-referenceBudget;
 const documentSize=documents.reduce((n,d)=>n+bytes(d.text||'')-2,0);
 const skillSize=skills.reduce((n,s)=>n+bytes(s.instructions||'')-2,0);
 const documentBudget=Math.min(documentSize,Math.max(available-skillSize,Math.floor(available*.6)));
 const skillBudget=available-documentBudget;
 context.documents.forEach((d,i)=>{d.text=documents[i].text});
 context.skills.forEach((s,i)=>{s.instructions=skills[i].instructions});
 excerpts(context.documents,'text',documentBudget);
 excerpts(context.skills,'instructions',skillBudget);
 remaining=target-bytes(context);
 // Spend any unused excerpt space on additional source choices, then on
 // reference names. Neither reference collection grants source eligibility.
 if(context.media.length<media.length){
  const included=new Set(context.media.map(m=>m.id));
  const extra=Math.max(0,remaining-referenceBudget);
  remaining+=append(context.media,ranked(others.filter(m=>!included.has(m.id)),query),extra)-extra;
 }
 const reserved=Math.min(bytes(compositionDocuments)-2,Math.floor(remaining/3));
 remaining=append(context.contextMedia,ranked(contextMedia,query),remaining-reserved)+reserved;
 append(context.compositionDocuments,ranked(compositionDocuments,query),remaining);
 return context;
}
module.exports={prepare,ranked};
