'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {notes,timing}=workerData,rate=48000,count=Math.round(timing.duration*rate),samples=new Float32Array(count);
for(const n of notes){const start=Math.round((n.frame+timing.soundOffsetFrames)/timing.fps*rate),length=Math.round(n.durationFrames/timing.fps*rate),frequency=440*Math.pow(2,(n.midi-69)/12);for(let i=Math.max(0,-start);i<length&&start+i<count;i++){const t=i/rate,envelope=Math.min(1,t/.008)*Math.min(1,(length-i)/rate/.06)*Math.exp(-2*t);samples[start+i]+=(Math.sin(2*Math.PI*frequency*t)+.25*Math.sin(4*Math.PI*frequency*t))*.35*n.gain*envelope}}
const b=Buffer.alloc(44+count*2);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(count*2,40);for(let i=0;i<count;i++)b.writeInt16LE(Math.round(Math.tanh(samples[i])*32767),44+i*2);
parentPort.postMessage(b.buffer,[b.buffer]);
