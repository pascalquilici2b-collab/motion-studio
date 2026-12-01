(() => {
 const ns='http://www.w3.org/2000/svg';
 function icon(name){const svg=document.createElementNS(ns,'svg'),use=document.createElementNS(ns,'use');svg.classList.add('icon');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');use.setAttribute('href','icons.svg#'+name);svg.append(use);return svg}
 function setIcon(el,name){el.querySelector(':scope > svg')?.remove();el.prepend(icon(name))}
 function info(name,text){const b=document.createElement('button');b.className='info-button quiet';b.setAttribute('aria-label','À propos de '+name);b.dataset.tip=text;b.append(icon('info'));return b}
 for(const el of document.querySelectorAll('[data-icon]'))setIcon(el,el.dataset.icon);
 const tip=document.getElementById('tooltip');let target=null,pinned=false,hideTimer;
 function hideTooltip(){clearTimeout(hideTimer);target?.removeAttribute('aria-describedby');target=null;pinned=false;if(tip.matches(':popover-open'))tip.hidePopover()}
 function show(el,pin=false){clearTimeout(hideTimer);if(pinned&&el!==target&&!pin)return;target?.removeAttribute('aria-describedby');target=el;pinned=pin;tip.textContent=el.dataset.tip;el.setAttribute('aria-describedby','tooltip');if(!tip.matches(':popover-open'))tip.showPopover();const r=el.getBoundingClientRect(),tr=tip.getBoundingClientRect();tip.style.left=Math.max(12,Math.min(innerWidth-tr.width-12,r.left+r.width/2-tr.width/2))+'px';tip.style.top=(r.top>tr.height+16?r.top-tr.height-8:Math.min(innerHeight-tr.height-12,r.bottom+8))+'px'}
 const delayedHide=()=>{if(!pinned)hideTimer=setTimeout(hideTooltip,120)};
 document.addEventListener('pointerover',e=>{const el=e.target.closest('[data-tip]');if(el&&el!==target)show(el)});
 document.addEventListener('pointerout',e=>{if(e.target.closest('[data-tip]')&&!e.relatedTarget?.closest('[data-tip],#tooltip'))delayedHide()});
 tip.addEventListener('pointerenter',()=>clearTimeout(hideTimer));tip.addEventListener('pointerleave',delayedHide);
 document.addEventListener('focusin',e=>{if(e.target.matches('[data-tip]'))show(e.target)});
 document.addEventListener('focusout',e=>{if(e.target===target)delayedHide()});
 document.addEventListener('click',e=>{const el=e.target.closest('[data-tip]');if(el?.classList.contains('info-button')){if(target===el&&pinned)hideTooltip();else show(el,true)}else if(!e.target.closest('#tooltip'))hideTooltip()});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&tip.matches(':popover-open')){e.preventDefault();e.stopImmediatePropagation();hideTooltip()}},true);
 document.addEventListener('scroll',hideTooltip,true);document.getElementById('modal').addEventListener('close',hideTooltip);
 window.UI={icon,setIcon,info,hideTooltip};
})();