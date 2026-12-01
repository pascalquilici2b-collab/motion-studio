const {parentPort,workerData}=require('node:worker_threads'),fs=require('node:fs');
(async()=>{const convert=require('heic-convert');const buffer=await fs.promises.readFile(workerData.input);const output=await convert({buffer,format:'PNG'});await fs.promises.writeFile(workerData.output,output);parentPort.postMessage({ok:true})})().catch(e=>parentPort.postMessage({error:e.message}));
