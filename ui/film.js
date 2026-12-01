(function(scope){
const clamp=x=>Math.max(0,Math.min(1,x));const ease=x=>1-Math.pow(1-clamp(x),3);
function draw(canvas,p,t){
 const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);let offset=0,s=p.scenes.at(-1),idx=p.scenes.length-1;
 for(let i=0;i<p.scenes.length;i++){if(t<offset+p.scenes[i].duration){s=p.scenes[i];idx=i;break}offset+=p.scenes[i].duration}
 const local=Math.max(0,t-offset),intro=ease(local/.9),out=ease((s.duration-local)/.35);const unit=Math.min(w,h),pad=unit*.10;
 ctx.fillStyle=p.background;ctx.fillRect(0,0,w,h);
 ctx.save();ctx.globalAlpha=.14;ctx.strokeStyle=p.accent;ctx.lineWidth=unit*.002;
 if(s.style==='orbit'){
  for(let i=0;i<6;i++){const a=local*.28+i*.45;ctx.beginPath();ctx.ellipse(w*.77,h*.45,unit*(.18+i*.025),unit*(.1+i*.035),a,0,Math.PI*2);ctx.stroke()}
 }else if(s.style==='paper'){
  ctx.globalAlpha=.9;for(let i=4;i>=0;i--){ctx.save();ctx.translate(w*.82,h*.54);ctx.rotate(-.25+i*.13+Math.sin(local*.8)*.08);ctx.fillStyle=i%2?p.accent:'#f2eee2';ctx.fillRect(-unit*.14,-unit*.24,unit*.28,unit*.48*intro);ctx.restore()}
 }else{
  ctx.globalAlpha=.9;ctx.fillStyle=p.accent;const r=unit*.135*intro;ctx.beginPath();ctx.arc(w*.78,h*.43,r,0,Math.PI*2);ctx.fill();ctx.globalAlpha=.16;ctx.beginPath();ctx.arc(w*.78,h*.43,r*1.45,0,Math.PI*2);ctx.stroke();
 }
 ctx.restore();ctx.save();ctx.globalAlpha=intro*out;ctx.translate(0,(1-intro)*unit*.05);
 ctx.fillStyle=p.accent;ctx.font=`500 ${unit*.021}px 'Source Sans 3',sans-serif`;ctx.fillText(String(idx+1).padStart(2,'0')+' / '+String(p.scenes.length).padStart(2,'0'),pad,pad);
 let size=unit*.115;const lines=s.title.split('\n').slice(0,6);size=Math.min(size,h*.39/(Math.max(1,lines.length)*1.07));while(size>unit*.025&&lines.some(l=>{ctx.font=`600 ${size}px 'Source Sans 3',sans-serif`;return ctx.measureText(l).width>w*.73}))size*=.94;
 const rgb=p.background.slice(1).match(/../g).map(x=>parseInt(x,16)),light=(rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722)>155;
 ctx.fillStyle=light?'#18251d':'#f5f5ef';ctx.font=`600 ${size}px 'Source Sans 3',sans-serif`;lines.forEach((l,i)=>ctx.fillText(l,pad,h*.41+i*size*1.07,w*.78));
 ctx.font=`400 ${unit*.027}px 'Source Sans 3',sans-serif`;ctx.fillStyle=light?'#344a3b':'#e0e5df';ctx.fillText(s.subtitle,pad,h-pad, w-pad*2);
 ctx.restore();return idx;
}
scope.MotionFilm={draw};
})(globalThis);
