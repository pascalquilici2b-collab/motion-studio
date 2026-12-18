'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {parentPort,workerData,isMainThread}=require('node:worker_threads');
// Electron's Node workers may inherit NODE_PATH without initializing its search
// paths. Match the source host; packaged dependencies still resolve locally first.
if(!isMainThread&&process.env.NODE_PATH)require('node:module').Module._initPaths();
const {openZip,zipName,zipIssue,readEntry,problem,MAX_FILE,MAX_TEXT}=require('./documents.cjs');
function collector(){
 let text='',truncated=false;
 return {add(value){const s=String(value).replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'');const remaining=MAX_TEXT-text.length;if(s.length>remaining)truncated=true;text+=s.slice(0,remaining)},mark(){truncated=true},get full(){return text.length>=MAX_TEXT},result(status){if(/[\uD800-\uDBFF]$/.test(text))text=text.slice(0,-1);text=text.trim();return {text,truncated,status:text?'ready':status||'no-extracted-text'}}};
}
function decode(bytes){
 if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le',{fatal:true}).decode(bytes.subarray(2));
 if(bytes[0]===0xfe&&bytes[1]===0xff)return new TextDecoder('utf-16be',{fatal:true}).decode(bytes.subarray(2));
 const sample=bytes.subarray(0,8192);if(sample.includes(0)||[...sample].filter(b=>b<9||b>13&&b<32).length>sample.length*.02)throw problem('DOCUMENT_UNSUPPORTED','Ce fichier ne contient pas de texte lisible');
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return new TextDecoder('windows-1252').decode(bytes)}
}
let Parser;
async function parserClass(){if(!Parser)({Parser}=await import(pathToFileURL(require.resolve('htmlparser2')).href));return Parser}
async function xml(text,handlers){
 if(/<!\s*(DOCTYPE|ENTITY)\b/i.test(text))throw problem('DOCUMENT_UNSUPPORTED','Déclarations XML externes non autorisées');
 const P=await parserClass();let depth=0,tokens=0;
 const parser=new P({onopentag(name,attrs){if(++depth>256||++tokens>1000000)throw problem('DOCUMENT_LIMIT','Document XML trop complexe');handlers.open?.(name,attrs)},ontext:text=>handlers.text?.(text),onclosetag(name){handlers.close?.(name);depth--},onerror:e=>{throw e}},{xmlMode:true,decodeEntities:true});
 parser.end(text);
}
async function markup(text,out,kind){
 const P=await parserClass(),blocked=new Set(['head','script','style','template','noscript','iframe','object','svg']),stack=[];
 const blocks=new Set(['p','div','br','li','h1','h2','h3','h4','h5','h6','tr','section','article','blockquote']);let tokens=0;
 const parser=new P({onopentag(name,attrs){if(stack.length>256||++tokens>1000000)throw problem('DOCUMENT_LIMIT','Document HTML trop complexe');stack.push({name,skip:!!stack.at(-1)?.skip||blocked.has(name)||Object.hasOwn(attrs,'hidden')||attrs['aria-hidden']==='true'});if(!stack.at(-1).skip&&blocks.has(name))out.add('\n')},ontext(text){if(!stack.at(-1)?.skip)out.add(text)},onclosetag(name){const current=stack.pop();if(!current?.skip&&blocks.has(name))out.add('\n')}},{decodeEntities:true});
 parser.end(text);
}
function rtf(text,out){
 if(!text.startsWith('{\\rtf'))throw problem('DOCUMENT_UNSUPPORTED','Fichier RTF non reconnu');
 const ignored=new Set(['fonttbl','colortbl','stylesheet','info','pict','object','objdata','filetbl','listtable','listoverridetable','generator','datastore','xmlopen','xmlattrname','xmlattrvalue']);
 const stack=[];let state={skip:false,uc:1},fallback=0;
 for(let i=0;i<text.length;){
  const c=text[i++];if(c==='{'){if(stack.length>256)throw problem('DOCUMENT_LIMIT','RTF trop complexe');stack.push({...state});continue}if(c==='}'){state=stack.pop()||{skip:false,uc:1};continue}
  if(c!=='\\'){if(fallback){fallback--;continue}if(!state.skip&&c!=='\r'&&c!=='\n')out.add(c);continue}
  const next=text[i++];if(['\\','{','}'].includes(next)){if(fallback)fallback--;else if(!state.skip)out.add(next);continue}
  if(next==='*'){state.skip=true;continue}
  if(next==="'"){const hex=text.slice(i,i+2);i+=2;if(!/^[a-f0-9]{2}$/i.test(hex))throw problem('DOCUMENT_UNSUPPORTED','RTF invalide');if(fallback)fallback--;else if(!state.skip)out.add(new TextDecoder('windows-1252').decode(Uint8Array.of(parseInt(hex,16))));continue}
  if(!/[a-z]/i.test(next||'')){if(!state.skip&&next==='~')out.add(' ');continue}
  let word=next;while(i<text.length&&/[a-z]/i.test(text[i])&&word.length<64)word+=text[i++];
  let number='';if(text[i]==='-')number+=text[i++];while(i<text.length&&/[0-9]/.test(text[i])&&number.length<12)number+=text[i++];if(text[i]===' ')i++;
  const n=number?Number(number):0;
  if(word==='bin'){if(!Number.isSafeInteger(n)||n<0||n>text.length-i)throw problem('DOCUMENT_UNSUPPORTED','RTF binaire invalide');i+=n;continue}
  if(ignored.has(word))state.skip=true;
  if(word==='uc')state.uc=Math.max(0,Math.min(16,n));
  if(word==='v')state.skip=number!=='0';
  if(!state.skip){if(word==='u'){out.add(String.fromCharCode((n+65536)%65536));fallback=state.uc}else if(['par','line'].includes(word))out.add('\n');else if(word==='tab')out.add('\t');else if(word==='emdash')out.add('—');else if(word==='endash')out.add('–')}
 }
}
async function xmlText(text,out,kind){
 const stack=[];let capture=0;
 await xml(text,{open(name,attrs){stack.push(name);if(kind==='odt'){if(name==='text:s')out.add(' '.repeat(Math.min(100,Number(attrs['text:c'])||1)));if(name==='text:tab')out.add('\t');if(name==='text:line-break')out.add('\n');if(['text:p','text:h'].includes(name))capture++}else{if(['w:t','a:t'].includes(name))capture++;if(['w:tab','a:tab'].includes(name))out.add('\t');if(['w:br','a:br'].includes(name))out.add('\n')}},text(value){if(capture)out.add(value)},close(name){if(kind==='odt'&&['text:p','text:h'].includes(name)){capture--;out.add('\n')}else if(kind!=='odt'){if(['w:t','a:t'].includes(name))capture--;if(['w:p','a:p'].includes(name))out.add('\n');if(name==='w:tc')out.add('\t')}stack.pop()}});
}
async function office(file,format,out){
 const {zip,entries}=await openZip(file);const map=new Map();let total=0;
 try{
  for(const entry of entries){const name=zipName(entry);if(zipIssue(entry,MAX_FILE)||map.has(name?.toLowerCase()))throw problem('DOCUMENT_UNSUPPORTED','Archive documentaire non sûre');total+=entry.uncompressedSize;if(total>128*1024**2)throw problem('DOCUMENT_LIMIT','Archive documentaire trop volumineuse');map.set(name.toLowerCase(),entry)}
  const get=async name=>{const entry=map.get(name.toLowerCase());return entry?decode(await readEntry(zip,entry,null,{maxBytes:MAX_FILE})):null};
  if(format==='docx'){
   if(!map.has('word/document.xml'))throw problem('DOCUMENT_UNSUPPORTED','Document Word non reconnu');
   const names=['word/document.xml',...[...map.keys()].filter(n=>/^word\/(header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))];
   for(const name of names){if(out.full){out.mark();break}await xmlText(await get(name),out,format)}
  }else if(format==='odt'){
   const content=await get('content.xml');if(content===null)throw problem('DOCUMENT_UNSUPPORTED','Document ODT non reconnu');await xmlText(content,out,'odt');
  }else if(format==='pptx'){
   let names=[...map.keys()].filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
   const rels=await get('ppt/_rels/presentation.xml.rels'),presentation=await get('ppt/presentation.xml');
   if(rels&&presentation){const links=new Map(),ordered=[];await xml(rels,{open(n,a){if(n==='Relationship'&&a.TargetMode!=='External')links.set(a.Id,path.posix.normalize('ppt/'+a.Target))}});await xml(presentation,{open(n,a){if(n==='p:sldId'&&names.includes(links.get(a['r:id'])))ordered.push(links.get(a['r:id']))}});if(ordered.length)names=ordered}
   if(!names.length)throw problem('DOCUMENT_UNSUPPORTED','Présentation non reconnue');
   for(let i=0;i<names.length;i++){if(out.full){out.mark();break}const slide=collector();await xmlText(await get(names[i]),slide,format);const content=slide.result();if(content.text){out.add(`\nDiapositive ${i+1}\n`);out.add(content.text);out.add('\n')}if(content.truncated)out.mark()}
  }else if(format==='xlsx'){
   const strings=[],shared=await get('xl/sharedstrings.xml');let current='',inside=false,inText=false,stored=0;
   if(shared)await xml(shared,{open(n){if(n==='si'){inside=true;current=''}if(n==='t')inText=true},text(s){if(inside&&inText&&stored+current.length<MAX_TEXT*4)current+=s.slice(0,MAX_TEXT*4-stored-current.length)},close(n){if(n==='t')inText=false;if(n==='si'){inside=false;if(strings.length<50000){strings.push(current);stored+=current.length}else out.mark();if(stored>=MAX_TEXT*4)out.mark()}}});
   let sheets=[...map.keys()].filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).map(file=>({file,name:path.posix.basename(file)}));
   const workbook=await get('xl/workbook.xml'),rels=await get('xl/_rels/workbook.xml.rels');
   if(workbook&&rels){const links=new Map(),ordered=[];await xml(rels,{open(n,a){if(n==='Relationship'&&a.TargetMode!=='External')links.set(a.Id,path.posix.normalize('xl/'+a.Target))}});await xml(workbook,{open(n,a){const file=links.get(a['r:id']);if(n==='sheet'&&sheets.some(s=>s.file===file))ordered.push({file,name:a.name||'Feuille'})}});if(ordered.length)sheets=ordered}
   if(!sheets.length)throw problem('DOCUMENT_UNSUPPORTED','Classeur non reconnu');
   for(const sheet of sheets){
    if(out.full){out.mark();break}const body=collector();let cell=null,tag='';
    await xml(await get(sheet.file),{open(n,a){tag=n;if(n==='c')cell={type:a.t,value:''}},text(s){if(cell&&(tag==='v'||tag==='t')){if(s.length>MAX_TEXT-cell.value.length)body.mark();cell.value+=s.slice(0,MAX_TEXT-cell.value.length)}},close(n){if(n==='c'&&cell){if(cell.type==='s'){const index=Number(cell.value);if(/^\d+$/.test(cell.value.trim())&&Number.isInteger(index)&&index>=0&&index<strings.length)body.add(strings[index]);else body.mark()}else body.add(cell.value);body.add('\t');cell=null}if(n==='row')body.add('\n');tag=''}});
    const content=body.result();if(content.text){out.add('\n'+sheet.name+'\n');out.add(content.text);out.add('\n')}if(content.truncated)out.mark();
   }
  }
 }finally{zip.close()}
}
async function pdf(file,out){
 const pdfjs=await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
 const task=pdfjs.getDocument({data:new Uint8Array(await fs.readFile(file)),verbosity:0,isEvalSupported:false,useSystemFonts:false,disableFontFace:true,useWorkerFetch:false,isOffscreenCanvasSupported:false,isImageDecoderSupported:false,disableRange:true,disableStream:true,disableAutoFetch:true,stopAtErrors:false});
 let doc;
 try{
  doc=await task.promise;
  for(let n=1;n<=Math.min(doc.numPages,2000);n++){
   if(out.full){out.mark();break}const page=await doc.getPage(n);const reader=page.streamTextContent({includeMarkedContent:false}).getReader();
   try{while(true){const {done,value}=await reader.read();if(done)break;for(const item of value.items){if(typeof item.str==='string'){out.add(item.str);out.add(item.hasEOL?'\n':' ')}}if(out.full){out.mark();await reader.cancel();break}}}finally{reader.releaseLock();page.cleanup()}
   out.add('\n');
  }
  if(doc.numPages>2000)out.mark();return out.result();
 }catch(e){if(e.name==='PasswordException')return {text:'',truncated:false,status:'encrypted'};throw e}finally{await task.destroy()}
}
async function extract(file,format){
 const stat=await fs.stat(file);if(!stat.isFile()||stat.size>MAX_FILE)throw problem('DOCUMENT_LIMIT','Document trop volumineux');const out=collector();
 if(format==='pdf')return pdf(file,out);
 if(['docx','pptx','xlsx','odt'].includes(format))await office(file,format,out);
 else{const text=decode(await fs.readFile(file));if(format==='html')await markup(text,out);else if(format==='rtf')rtf(text,out);else out.add(text)}
 return out.result();
}
if(!isMainThread){
 // Input is always local bytes. Never resolve document-controlled network URLs.
 globalThis.fetch=()=>Promise.reject(problem('DOCUMENT_UNSUPPORTED','Ressource externe interdite'));
 const run=async({file,format})=>{
  try{return await extract(file,format)}
  catch(error){return {error:String(error.message||error).slice(0,500),code:error.code||'DOCUMENT_EXTRACT'}}
 };
 if(workerData.batch)parentPort.on('message',async request=>parentPort.postMessage({id:request.id,result:await run(request)}));
 else run(workerData).then(result=>parentPort.postMessage(result)).finally(()=>parentPort.close());
}
module.exports={extract};
