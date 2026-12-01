'use strict';
const path=require('node:path');const {run,FF}=require('./media.cjs');
function tempo(speed){if(speed===1)return 'anull';const filters=[];let s=speed;while(s>2){filters.push('atempo=2');s/=2}while(s<.5){filters.push('atempo=0.5');s/=.5}filters.push('atempo='+s);return filters.join(',')}
function tracks(project,store){const list=[];let start=0;for(const s of project.scenes){if(s.kind==='media'&&!s.muted&&store.get(s.sourceId).audio)list.push({...s,start});start+=s.duration}for(const a of project.audio||[])if(!a.muted&&store.get(a.sourceId).audio)list.push(a);return list.filter(a=>a.volume>0&&a.start<start)}
async function mix(video,output,p,store,{signal,onProgress}={}){
 const sources=tracks(p,store),duration=p.scenes.reduce((n,s)=>n+s.duration,0);if(!sources.length)return run(FF(),['-y','-nostdin','-v','error','-i',video,'-c','copy','-movflags','+faststart',output],{signal});
 const args=['-y','-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',video];const files=[...new Set(sources.map(s=>store.file(s.sourceId,'audio')))];for(const file of files)args.push('-protocol_whitelist','file,pipe','-i',file);const filters=[];
 for(let i=0;i<sources.length;i++){const a=sources[i],input=files.indexOf(store.file(a.sourceId,'audio'))+1;const f=['atrim=start='+a.in+':duration='+(a.duration*a.speed),'asetpts=PTS-STARTPTS',tempo(a.speed),'aresample=48000','atrim=duration='+a.duration,'volume='+a.volume];if(a.fadeIn)f.push('afade=t=in:st=0:d='+a.fadeIn);if(a.fadeOut)f.push('afade=t=out:st='+Math.max(0,a.duration-a.fadeOut)+':d='+a.fadeOut);f.push('adelay='+Math.round(a.start*48000)+'S:all=1');filters.push('['+input+':a:0]'+f.join(',')+'[a'+i+']')}
 filters.push(sources.map((_,i)=>'[a'+i+']').join('')+'amix=inputs='+sources.length+':duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.98:level=false:latency=true,apad,atrim=duration='+duration+'[mix]');
 args.push('-filter_complex_threads','1','-filter_complex',filters.join(';'),'-map','0:v:0','-map','[mix]','-c:v','copy','-c:a','aac','-b:a','192k','-ar','48000','-t',String(duration),'-movflags','+faststart','-progress','pipe:1',output);return run(FF(),args,{signal,onProgress})
}
module.exports={mix,tracks,tempo};
