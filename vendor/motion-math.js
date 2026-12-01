(function(g){
const clamp=x=>Math.max(0,Math.min(1,x));
function spring(t,zeta=.5,omega=24){if(!Number.isFinite(t)||!Number.isFinite(zeta)||!Number.isFinite(omega)||zeta<=0||omega<=0)throw Error('Ressort invalide');if(t<=0)return 0;if(Math.abs(zeta-1)<1e-6)return 1-Math.exp(-omega*t)*(1+omega*t);if(zeta<1){const wd=omega*Math.sqrt(1-zeta*zeta);return 1-Math.exp(-zeta*omega*t)*(Math.cos(wd*t)+zeta*omega/wd*Math.sin(wd*t))}const q=Math.sqrt(zeta*zeta-1),a=-omega*(zeta-q),b=-omega*(zeta+q);return 1-(b*Math.exp(a*t)-a*Math.exp(b*t))/(b-a)}
function beatFrame(beat,fps,bpm){return Math.round(beat*60*fps/bpm)}
function phase(t,duration){return ((t%duration)+duration)%duration/duration}
function squash(y){return {x:1/Math.sqrt(y),y,z:1/Math.sqrt(y)}}
function seeded(seed){let n=seed>>>0;return ()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296}}
const api={spring,beatFrame,phase,squash,seeded,clamp};if(typeof module!=='undefined')module.exports=api;else g.MotionMath=api;
})(globalThis);
