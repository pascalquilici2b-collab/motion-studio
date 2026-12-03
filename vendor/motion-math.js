(function(g){
const clamp=x=>Math.max(0,Math.min(1,x));
function spring(t,zeta=.5,omega=24){if(!Number.isFinite(t)||!Number.isFinite(zeta)||!Number.isFinite(omega)||zeta<=0||omega<=0)throw Error('Ressort invalide');if(t<=0)return 0;if(Math.abs(zeta-1)<1e-6)return 1-Math.exp(-omega*t)*(1+omega*t);if(zeta<1){const wd=omega*Math.sqrt(1-zeta*zeta);return 1-Math.exp(-zeta*omega*t)*(Math.cos(wd*t)+zeta*omega/wd*Math.sin(wd*t))}const q=Math.sqrt(zeta*zeta-1),a=-omega*(zeta-q),b=-omega*(zeta+q);return 1-(b*Math.exp(a*t)-a*Math.exp(b*t))/(b-a)}
function beatFrame(beat,fps,bpm){return Math.round(beat*60*fps/bpm)}
function phase(t,duration){return ((t%duration)+duration)%duration/duration}
function squash(y){return {x:1/Math.sqrt(y),y,z:1/Math.sqrt(y)}}
function seeded(seed){let n=seed>>>0;return ()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296}}
function beatPulse(t,bpm=120,offset=0,decay=8){
  if(![t,bpm,offset,decay].every(Number.isFinite)||bpm<=0||decay<0)throw Error('Impulsion invalide');
  if(t<offset)return 0;
  let beats=(t-offset)*bpm/60;
  // Avoid overflowing intermediate products or differences of finite inputs.
  if(!Number.isFinite(beats))beats=(t/60-offset/60)*bpm;
  if(!Number.isFinite(beats)){
    const period=60/bpm;
    beats=(t%period)/period-(offset%period)/period;
  }
  // Absorb a few ULPs at beat boundaries; cap the window for large beat indices.
  const nearest=Math.round(beats),tolerance=Math.min(1e-12,4*Number.EPSILON*Math.max(1,Math.abs(beats)));
  if(Math.abs(beats-nearest)<=tolerance)return 1;
  let fraction=beats%1;
  if(fraction<0)fraction+=1;
  return Math.exp(-decay*fraction);
}
function cue(t,start,end){
  if(![t,start,end].every(Number.isFinite)||end<=start)throw Error('Repère invalide');
  if(t<start)return {active:false,progress:0};
  if(t>=end)return {active:false,progress:1};
  const span=end-start;
  const progress=Number.isFinite(span)?(t-start)/span:(t/2-start/2)/(end/2-start/2);
  return {active:true,progress:clamp(progress)};
}
function envelope(t,points){
  if(!Number.isFinite(t)||!Array.isArray(points))throw Error('Enveloppe invalide');
  let previous=-Infinity;
  for(const point of points){
    if(!Array.isArray(point)||point.length!==2||!Number.isFinite(point[0])||!Number.isFinite(point[1])||point[0]<=previous)throw Error('Enveloppe invalide');
    previous=point[0];
  }
  if(!points.length)return 0;
  if(t<=points[0][0])return points[0][1];
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    if(t<=b[0]){
      const u=cue(t,a[0],b[0]).progress;
      return (1-u)*a[1]+u*b[1];
    }
  }
  return points[points.length-1][1];
}
const api={spring,beatFrame,phase,squash,seeded,clamp,beatPulse,envelope,cue};if(typeof module!=='undefined')module.exports=api;else g.MotionMath=api;
})(globalThis);
