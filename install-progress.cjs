'use strict';
const {StringDecoder}=require('node:string_decoder');
// Package-manager output is not a measurement; only bounded, validated records are.
function progress(line){
 const prefix='MOTION_INSTALL_PROGRESS ';if(!line.startsWith(prefix))return null;
 try{
  const p=JSON.parse(line.slice(prefix.length));
  if(p.schemaVersion!==1||typeof p.label!=='string'||p.label.length>500||typeof p.stage!=='string'||p.stage.length>40||!['running','done','error','cancelled'].includes(p.state))return null;
  if(!Number.isSafeInteger(p.completed)||p.completed<0||!(p.total===null||Number.isSafeInteger(p.total)&&p.total>=p.completed)||!Number.isInteger(p.totalComponents)||p.totalComponents<1||p.totalComponents>100||!Number.isInteger(p.completedComponents)||p.completedComponents<0||p.completedComponents>p.totalComponents)return null;
  return {stage:p.stage,stageLabel:p.label,progress:p.total>0?Math.min(100,p.completed/p.total*100):null,completedComponents:p.completedComponents,totalComponents:p.totalComponents,transferred:p.unit==='bytes'?p.completed:null,total:p.unit==='bytes'?p.total:null};
 }catch{return null}
}
function reader(onProgress,onLog){
 const decoder=new StringDecoder('utf8');let buffer='';
 const flush=()=>{let index;while((index=buffer.indexOf('\n'))!==-1){const line=buffer.slice(0,index).replace(/\r$/,'');buffer=buffer.slice(index+1);const value=progress(line);if(value)onProgress(value);else onLog(line+'\n');}if(buffer.length>16000){onLog(buffer.slice(0,16000));buffer=buffer.slice(16000)}};
 return {write(chunk){buffer+=decoder.write(chunk);flush()},end(){buffer+=decoder.end();if(buffer)buffer+='\n';flush()}};
}
module.exports={progress,reader};
