'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const invalid=[NaN,Infinity,-Infinity,null,'1',true,{},[],1n,Symbol('number')];
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-12,`${actual} != ${expected}`);

test('motion math mirrors are byte-identical and retain existing exports',()=>{
  assert.deepEqual(fs.readFileSync(path.join(root,'ui/motion-math.js')),fs.readFileSync(path.join(root,'vendor/motion-math.js')));
  const M=require('../ui/motion-math.js');
  for(const key of ['spring','beatFrame','phase','squash','seeded','clamp','beatPulse','envelope','cue'])assert.equal(typeof M[key],'function',key);
});

for(const file of ['ui/motion-math.js','vendor/motion-math.js']){
  const M=require(path.join(root,file));
  test(`${file}: pulse defaults, beat boundaries and exponential decay`,()=>{
    assert.equal(M.beatPulse(-Number.EPSILON),0);
    for(const t of [0,.5,1,10])assert.equal(M.beatPulse(t),1);
    close(M.beatPulse(.125),Math.exp(-2));
    close(M.beatPulse(.25),Math.exp(-4));
    assert.ok(M.beatPulse(.5-1e-9)<.001);
    assert.ok(M.beatPulse(.5+1e-9)>.999);
    assert.equal(M.beatPulse(1.2,100),1);
    close(M.beatPulse(1.35,100),Math.exp(-2));
  });

  test(`${file}: exact beat times remain peaks across tempos and signed offsets`,()=>{
    assert.equal(M.beatPulse(60/22,22),1);
    for(let bpm=20;bpm<=400;bpm++)for(let beat=1;beat<=16;beat++){
      for(const offset of [0,.1,-.1,.25,-.25,1.25,-1.25]){
        // Both common ways to construct a beat time can round differently.
        for(const elapsed of [beat*60/bpm,beat*(60/bpm)]){
          assert.equal(M.beatPulse(offset+elapsed,bpm,offset),1,`bpm=${bpm}, beat=${beat}, offset=${offset}`);
        }
      }
    }
  });

  test(`${file}: samples beyond roundoff and preceding frames never snap to a beat`,()=>{
    for(let bpm=20;bpm<=400;bpm++)for(let beat=1;beat<=16;beat++){
      // Well outside a few ULPs, but much closer than an output frame.
      const gap=64*Number.EPSILON*beat;
      for(const offset of [0,.1,-.1,.25,-.25,1.25,-1.25]){
        const before=M.beatPulse(offset+(beat-gap)*60/bpm,bpm,offset);
        assert.ok(before<.001,`early snap: bpm=${bpm}, beat=${beat}, offset=${offset}`);
        const after=M.beatPulse(offset+(beat+gap)*60/bpm,bpm,offset);
        assert.ok(after<1&&after>.999,`late snap: bpm=${bpm}, beat=${beat}, offset=${offset}`);
        for(const fps of [24,30,60]){
          const value=M.beatPulse(offset+beat*60/bpm-1/fps,bpm,offset);
          close(value,Math.exp(-8*(1-bpm/(60*fps))));
        }
      }
    }
  });

  test(`${file}: large beat indices do not widen snapping to fractional phases`,()=>{
    for(const beat of [2**40,2**48,2**50])for(const fraction of [.25,.5,.75]){
      close(M.beatPulse(beat+fraction,60),Math.exp(-8*fraction));
    }
    assert.equal(M.beatPulse(.25-Number.EPSILON,120,.25),0);
  });

  test(`${file}: pulse offsets, zero decay and finite extremes`,()=>{
    assert.equal(M.beatPulse(.249,60,.25),0);
    assert.equal(M.beatPulse(.25,60,.25),1);
    assert.equal(M.beatPulse(1.25,60,.25),1);
    close(M.beatPulse(.75,60,.25,4),Math.exp(-2));
    close(M.beatPulse(-.25,120,-.5),Math.exp(-4));
    assert.equal(M.beatPulse(-1,120,0,0),0);
    assert.equal(M.beatPulse(.123,120,0,0),1);
    assert.equal(M.beatPulse(.25,120,0,Number.MAX_VALUE),0);
    for(const args of [[Number.MAX_VALUE,120,-Number.MAX_VALUE],[Number.MAX_VALUE,Number.MAX_VALUE,0],[Number.MAX_VALUE,Number.MIN_VALUE,0]]){
      const value=M.beatPulse(...args);
      assert.ok(Number.isFinite(value)&&value>=0&&value<=1);
    }
  });

  test(`${file}: pulse rejects invalid arguments before early return`,()=>{
    assert.throws(()=>M.beatPulse(),/Impulsion/);
    for(const value of invalid)for(let i=0;i<4;i++){
      const args=[-1,120,0,8];args[i]=value;
      assert.throws(()=>M.beatPulse(...args),/Impulsion/);
    }
    for(const bpm of [0,-1])assert.throws(()=>M.beatPulse(-1,bpm),/Impulsion/);
    assert.throws(()=>M.beatPulse(-1,120,0,-1),/Impulsion/);
    assert.equal(M.beatPulse(0,undefined,undefined,undefined),1);
  });

  test(`${file}: envelope handles empty, single, knots, interpolation and clamps`,()=>{
    assert.equal(M.envelope(0,[]),0);
    for(const t of [-100,2,100])assert.equal(M.envelope(t,[[2,-3]]),-3);
    const points=Object.freeze([[-2,-4],[0,2],[4,10],[6,0]].map(Object.freeze));
    for(const [t,value] of [[-10,-4],[-2,-4],[-1,-1],[0,2],[1,4],[4,10],[5,5],[6,0],[20,0]])assert.equal(M.envelope(t,points),value);
    const large=Number.MAX_VALUE;
    assert.equal(M.envelope(0,[[-large,-large],[large,large]]),0);
    close(M.envelope(large/2,[[-large,0],[large,1]]),.75);
  });

  test(`${file}: envelope validates every point, including clamped and singleton calls`,()=>{
    for(const t of [...invalid,undefined])for(const points of [[],[[0,1]]])assert.throws(()=>M.envelope(t,points),/Enveloppe/);
    for(const points of [undefined,null,{},'points',new Float64Array([0,1]),Array(2),[null],[[0]],[[0,1,2]],[[0,'1']],[[0,1],[0,2]],[[1,1],[0,2]],[[0,1],[2,3],[1,4]]]){
      for(const t of [-100,0,100])assert.throws(()=>M.envelope(t,points),/Enveloppe/);
    }
    for(const value of [...invalid,undefined])for(const point of [[value,1],[1,value]]){
      assert.throws(()=>M.envelope(-100,[point]),/Enveloppe/);
      assert.throws(()=>M.envelope(-100,[[0,0],point]),/Enveloppe/);
    }
  });

  test(`${file}: cues use a half-open interval with clamped progress`,()=>{
    for(const [t,active,progress] of [[-2,false,0],[2-1e-9,false,0],[2,true,0],[3,true,.5],[4,false,1],[20,false,1]]){
      assert.deepEqual(M.cue(t,2,4),{active,progress});
    }
    const beforeEnd=M.cue(4-1e-9,2,4);
    assert.equal(beforeEnd.active,true);assert.ok(beforeEnd.progress<1);
    assert.deepEqual(M.cue(-1,-2,0),{active:true,progress:.5});
    assert.deepEqual(M.cue(0,-Number.MAX_VALUE,Number.MAX_VALUE),{active:true,progress:.5});
    assert.deepEqual(M.cue(0,0,Number.MIN_VALUE),{active:true,progress:0});
  });

  test(`${file}: cues reject nonfinite, nonnumeric or unordered bounds`,()=>{
    for(const value of [...invalid,undefined])for(let i=0;i<3;i++){
      const args=[-1,0,1];args[i]=value;
      assert.throws(()=>M.cue(...args),/Repère/);
    }
    assert.throws(()=>M.cue(-10,1,1),/Repère/);
    assert.throws(()=>M.cue(10,2,1),/Repère/);
  });

  test(`${file}: shuffled seeks repeat exactly without mutating or caching input`,()=>{
    const points=[[0,0],[.5,1],[1,0],[2,.75]];
    const original=structuredClone(points);
    const sample=t=>({pulse:M.beatPulse(t,96,.125,6),level:M.envelope(t,points),cue:M.cue(t,.5,1.5)});
    const times=[-1,0,.125,.5,.75,1,1.5,2,3];
    const expected=new Map(times.map(t=>[t,sample(t)]));
    for(const t of [3,.75,-1,2,.125,1.5,0,.75,.5,1,3,.75])assert.deepEqual(sample(t),expected.get(t));
    assert.deepEqual(points,original);
    points[1][1]=.5;
    assert.equal(M.envelope(.5,points),.5);
    const result=M.cue(1,0,2);result.progress=99;
    assert.equal(M.cue(1,0,2).progress,.5);
  });

  test(`${file}: browser global works without a clock, fps or host services`,()=>{
    const context=vm.createContext({});
    vm.runInContext('Date=undefined; performance=undefined; Math.random=()=>{throw Error("Unexpected randomness")}',context);
    vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
    const browser=context.MotionMath;
    for(const t of [2,.25,0,.75,.25]){
      assert.equal(browser.beatPulse(t),M.beatPulse(t));
      assert.equal(browser.envelope(t,[[0,0],[1,1]]),M.envelope(t,[[0,0],[1,1]]));
      assert.equal(JSON.stringify(browser.cue(t,0,1)),JSON.stringify(M.cue(t,0,1)));
    }
  });
}
