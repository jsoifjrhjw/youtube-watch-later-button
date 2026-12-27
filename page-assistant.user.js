// ==UserScript==
// @name         페이지 어시스턴트
// @namespace    https://github.com/jsoifjrhjw
// @version      1.2.5
// @description  모든 페이지 오른쪽 아래 빨간 버튼, 부채꼴 메뉴
// @match        *://*/*
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==
(function(){
'use strict';
let side=GM_getValue('side','right');
const root=document.createElement('div');
root.style.cssText='position:fixed;bottom:20px;z-index:2147483647;transition:opacity .3s';
const main=document.createElement('button');
main.textContent='✦';
main.style.cssText='width:36px;height:36px;border-radius:50%;border:none;background:#e53935;color:#fff;font-size:16px;font-weight:900;box-shadow:0 4px 12px rgba(0,0,0,.3);cursor:pointer;touch-action:none';
root.appendChild(main);
const svg=p=>`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const items=[
 [svg('<path d="M12 5v14M19 12l-7 7-7-7"/>'),'맨 아래로',()=>window.scrollTo({top:document.body.scrollHeight,behavior:'smooth'})],
 [svg('<path d="M12 19V5M5 12l7-7 7 7"/>'),'맨 위로',()=>window.scrollTo({top:0,behavior:'smooth'})],
 [svg('<path d="M19 12H5M12 19l-7-7 7-7"/>'),'뒤로',()=>history.back()],
 [svg('<path d="M5 12h14M12 5l7 7-7 7"/>'),'앞으로',()=>history.forward()],
 [svg('<path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/>'),'새로고침',()=>location.reload()],
 [svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98"/>'),'공유하기',()=>{if(navigator.share)navigator.share({title:document.title,url:location.href});else navigator.clipboard.writeText(location.href).then(()=>alert('링크가 복사됐습니다'));}]
];
const menu=document.createElement('div');
menu.style.cssText='position:absolute;bottom:0;width:0;height:0;display:none';
items.forEach(([icon,label,fn],i)=>{
 const b=document.createElement('button');
 b.innerHTML=icon;b.querySelector('svg').style.cssText='display:block;margin:auto';b.title=label;
 
 b.style.cssText=`position:absolute;left:4px;top:4px;width:31px;height:31px;border-radius:50%;border:none;background:#e53935;color:#fff;font-size:13px;font-weight:900;box-shadow:0 4px 12px rgba(0,0,0,.3);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;transform:translate(0,${-(80+(i*40))}px)`;
 b.onclick=()=>{fn();menu.style.display='none';resetTimer();};
 menu.appendChild(b);
});
root.appendChild(menu);
function place(){root.style.left=side==='left'?'20px':'auto';root.style.right=side==='right'?'20px':'auto';}
place();
document.body.appendChild(root);
let timer;
function resetTimer(){root.style.opacity='1';clearTimeout(timer);timer=setTimeout(()=>root.style.opacity='0.4',5000);}
resetTimer();
let startX,startY,dragged=false;
main.addEventListener('pointerdown',e=>{startX=e.clientX;startY=e.clientY;dragged=false;resetTimer();});
main.setPointerCapture&&main.addEventListener('pointerdown',e=>main.setPointerCapture(e.pointerId));main.addEventListener('pointermove',e=>{
 if(startX===undefined)return;
 if(Math.abs(e.clientX-startX)>30){dragged=true;side=e.clientX<innerWidth/2?'left':'right';GM_setValue('side',side);place();}
});
main.addEventListener('pointerup',()=>{
 if(!dragged){menu.style.display=menu.style.display==='none'?'block':'none';if(menu.style.display==='block')setTimeout(()=>menu.style.display='none',5000);}
 startX=undefined;resetTimer();
});
})();
