(function(){
"use strict";
var C=window.TOMO_DESK||{};
var reduce=window.matchMedia&&matchMedia("(prefers-reduced-motion:reduce)").matches;
function $(id){return document.getElementById(id)}
function clamp(v,a,b){return Math.max(a,Math.min(b,v))}

/* download buttons: disabled until a build URL is set in config.js */
document.querySelectorAll("[data-dl]").forEach(function(a){
  var plat=a.getAttribute("data-dl"),url=C.downloads&&C.downloads[plat];
  if(!url)return;
  a.href=url;a.removeAttribute("aria-disabled");a.removeAttribute("role");a.removeAttribute("tabindex");a.classList.remove("soon");
  a.querySelector("span").textContent="Download for "+(plat==="windows"?"Windows":"Mac");
});

var free=document.getElementById("dlFree");
if(free&&C.downloads&&(C.downloads.windows||C.downloads.mac)){free.href="#get";free.removeAttribute("aria-disabled");free.removeAttribute("role");free.removeAttribute("tabindex");free.querySelector("span").textContent="Download"}

/* nav */
var nav=$("nav"),burger=document.querySelector(".burger");
function onScroll(){nav.classList.toggle("solid",window.scrollY>40)}
onScroll();window.addEventListener("scroll",onScroll,{passive:true});
burger.addEventListener("click",function(){var o=nav.classList.toggle("open");burger.setAttribute("aria-expanded",o)});
document.querySelectorAll(".mnav a").forEach(function(a){a.addEventListener("click",function(){nav.classList.remove("open");burger.setAttribute("aria-expanded","false")})});

/* ---------- sprites ---------- */
var CW=192,CH=208,FIG=171;
function rep(n,v){var a=[];for(var i=0;i<n;i++)a.push(v);return a}
var SHEET={url:"sprites/tomo-sprites.webp",w:1536,h:2288};
var ANIM={
  idle:{row:0,n:6,d:[2000,880,820,880,820,2600]},
  "run-right":{row:1,n:8,d:rep(7,120).concat([220])},
  "run-left":{row:2,n:8,d:rep(7,120).concat([220])},
  wave:{row:3,n:4,d:[140,140,140,280]},
  jump:{row:4,n:5,d:[140,140,140,140,280]},
  waiting:{row:6,n:6,d:rep(5,150).concat([280])},
  working:{row:7,n:6,d:rep(5,150).concat([280])},
  review:{row:8,n:6,d:rep(5,150).concat([280])},
  point:{strip:"point",n:6,d:rep(6,130)},
  surprised:{strip:"surprised",n:6,d:[90,90,120,160,160,300]},
  cheer:{strip:"cheer",n:8,d:rep(8,110)},
  sad:{strip:"sad",n:8,d:rep(7,160).concat([400])},
  think:{strip:"think",n:8,d:rep(8,170)}
};
var sprites=[];
function Sprite(el,S){this.el=el;this.S=S;this.name=null;this.i=0;this.t=0;this.once=false;this.cb=null;sprites.push(this);this.size()}
Sprite.prototype.size=function(){this.el.style.width=CW*this.S+"px";this.el.style.height=CH*this.S+"px";this.draw()};
Sprite.prototype.setScale=function(S){this.S=S;this.size()};
Sprite.prototype.set=function(name,o){
  o=o||{};this.name=name;this.i=0;this.t=performance.now();this.once=!!o.once;this.cb=o.onend||null;
  var a=ANIM[name];this.a=a;
  this.el.style.backgroundImage='url("'+(a.strip?"sprites/"+a.strip+".webp":SHEET.url)+'")';
  this.draw();
};
Sprite.prototype.draw=function(){
  var a=this.a;if(!a)return;var S=this.S,el=this.el.style;
  if(a.strip){el.backgroundSize=a.n*CW*S+"px "+CH*S+"px";el.backgroundPosition=-this.i*CW*S+"px 0"}
  else{el.backgroundSize=SHEET.w*S+"px "+SHEET.h*S+"px";el.backgroundPosition=-this.i*CW*S+"px "+(-a.row*CH*S)+"px"}
};
Sprite.prototype.tick=function(now){
  var a=this.a;if(!a||reduce)return;
  if(now-this.t>=a.d[this.i]){
    this.t=now;
    if(this.i<a.n-1)this.i++;
    else if(this.once){var cb=this.cb;this.cb=null;this.once=false;if(cb)cb();return}
    else this.i=0;
    this.draw();
  }
};
function loop(now){for(var i=0;i<sprites.length;i++)sprites[i].tick(now);requestAnimationFrame(loop)}
requestAnimationFrame(loop);
var io="IntersectionObserver" in window;

/* decorative sprites in lower sections */
document.querySelectorAll(".sp[data-anim]").forEach(function(el){
  var inPorthole=el.parentNode.classList.contains("porthole");
  var s=new Sprite(el,inPorthole?0.82:(el.parentNode.classList.contains("pet")?1:1.12));
  s.set(el.getAttribute("data-anim"));
});
function fitPortholes(){
  document.querySelectorAll(".porthole").forEach(function(p){
    var sp=p.querySelector(".sp"),w=p.clientWidth-20;
    for(var i=0;i<sprites.length;i++)if(sprites[i].el===sp)sprites[i].setScale(clamp(w/CW*.98,.5,1));
  });
}

var bwSprite=null;
function fitMock(){
  var pg=document.getElementById("bwPage"),pet=document.getElementById("bwPet"),wall=document.getElementById("bwWall");
  if(!pg||!pet)return;
  var w=pg.clientWidth,h=pg.clientHeight;if(!w||!h)return;
  if(!bwSprite){bwSprite=new Sprite(document.getElementById("bwSp"),1);bwSprite.set("point")}
  var fig=clamp(Math.min(h*.5,w*.3),90,190),S=fig/FIG,line=h-20;
  bwSprite.setScale(S);
  pet.style.width=CW*S+"px";pet.style.height=CH*S+"px";
  pet.style.bottom=(5-(CH-199)*S)+"px";
  var UL=24,UW=1826,s=Math.max(w/UW,line/972);
  wall.style.width=1920*s+"px";wall.style.height=1728*s+"px";
  wall.style.left=((w-UW*s)/2-UL*s)+"px";wall.style.top=(line-972*s)+"px";
}
/* ---------- hero layout ---------- */
var hero=$("top"),heroCopy=$("heroCopy"),bgImg=$("bgImg"),tomo=$("tomo"),tomoSp=$("tomoSp"),stage=$("stage");
var bal=$("bal"),balIn=$("balIn"),balTail=$("balTail");
var L={dock:false,tzl:0,tzr:0,bzl:0,bzr:0,W:0,H:0,mobile:false,S:1,figH:200,ym:600,zl:0,zr:0,home:0,cw:0,ch:0,feet:0,copyTop:0,copyBot:0,copyR:0};
var main=new Sprite(tomoSp,1);main.set("idle");
var X=0;
function layout(){
  var hr=hero.getBoundingClientRect(),cr=heroCopy.getBoundingClientRect();
  var W=hr.width,H=hr.height;
  L.W=W;L.H=H;L.mobile=W<900;
  // copy rect in hero coords (undo any transform change: copy is centered and static)
  L.copyTop=cr.top-hr.top;L.copyBot=cr.bottom-hr.top;L.copyR=cr.right-hr.left;
  var figH=L.mobile?clamp(H*.26,150,185):clamp(H*.28,220,320);
  var S=figH/FIG;L.S=S;L.figH=figH;L.cw=CW*S;L.ch=CH*S;L.feet=199*S;
  var ym;
  if(L.mobile)ym=L.copyBot+figH+14;
  else ym=Math.max(L.copyBot+24,.64*H);
  ym=Math.min(ym,H-2-15-(CH*S-L.feet));
  L.ym=ym;
  // background: machine-top line (asset y 972 of 1728) lands on ym
  var UL=24,UW=1826;
  var s=Math.max(W/UW,ym/972,(H-ym)/756);
  bgImg.parentNode.classList.add("js");
  bgImg.style.width=1920*s+"px";bgImg.style.height=1728*s+"px";
  bgImg.style.left=((W-UW*s)/2-UL*s)+"px";bgImg.style.top=(ym-972*s)+"px";bgImg.style.transform="none";
  // walking zone
  var half=60*S,fl=half+14,fr=W-half-14;
  if(L.mobile){L.zl=fl;L.zr=fr}
  else{L.zl=L.copyR+30+half;L.zr=W-30-half;if(L.zr<L.zl)L.zr=L.zl}
  // narrow desktops: no room beside the headline, so the tour docks its balloon and uses the full width
  L.dock=L.mobile||(L.zr-L.zl<100);
  L.tzl=L.dock?fl:L.zl;L.tzr=L.dock?fr:L.zr;
  L.bzl=Math.min(L.zl,L.tzl);L.bzr=Math.max(L.zr,L.tzr);
  L.home=L.zl+(L.zr-L.zl)*.62;
  main.setScale(S);
  tomo.style.width=L.cw+"px";tomo.style.height=L.ch+"px";
  X=clamp(X||L.home,L.bzl,L.bzr);
  place();placeBal();
}
function place(){tomo.style.transform="translate("+(X-L.cw/2)+"px,"+(L.ym+15-L.feet)+"px)"}
var rsz;window.addEventListener("resize",function(){clearTimeout(rsz);rsz=setTimeout(function(){layout();fitPortholes();fitMock()},60)});

/* ---------- walking ---------- */
var moveTok=0;
function moveTo(x){
  var my=++moveTok;
  return new Promise(function(res){
    x=clamp(x,L.bzl,L.bzr);
    var dist=Math.abs(x-X);
    if(dist<4||reduce){X=x;place();return res(true)}
    var dir=x>X?"run-right":"run-left";
    main.set(dir);
    var speed=L.figH*1.9,from=X,t0=performance.now(),dur=dist/speed*1000;
    tomo.classList.remove("hint");
    (function step(now){
      if(my!==moveTok)return res(false);
      var k=clamp((now-t0)/dur,0,1);
      X=from+(x-from)*k;place();placeBal();
      if(k<1)requestAnimationFrame(step);else res(true);
    })(t0);
  });
}

/* ---------- balloons ---------- */
var SVG={
  x:'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  next:'<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  send:'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  wallet:'<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7.5A2.5 2.5 0 016.5 5H18v3M4 7.5V17a2 2 0 002 2h13a1 1 0 001-1v-8a1 1 0 00-1-1H6.5A2.5 2.5 0 014 7.5zM16 13.5h2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  flag:'<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 11V1.5M2 2h7l-1.5 2.2L9 6.4H2" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>'
};
var SPARK_UP='<svg class="spark" viewBox="0 0 200 46" preserveAspectRatio="none" aria-hidden="true"><path d="M3 38L20 35 37 37 54 30 71 32 88 24 105 27 122 17 139 20 156 11 173 14 197 5" fill="none" stroke="#8FD694" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
var SPARK_CALM='<svg class="spark" viewBox="0 0 200 46" preserveAspectRatio="none" aria-hidden="true"><path d="M3 30L20 28 37 31 54 27 71 30 88 26 105 24 122 27 139 22 156 25 173 18 197 8" fill="none" stroke="#8FD694" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
var HDR='<div class="mv-hd"><span class="tok"></span><b>Bonk</b></div>';
var AMB={
  hi:{t:"Hi, I'm Tomo. I live on your desktop now."},
  hi2:{t:"Hey, welcome. I'm keeping an eye on the market for you."},
  teaser:{t:"Psst, a small token just started to move. I'm taking a look.",mv:'<div class="mv">'+SPARK_UP+'</div>'},
  nudge:{t:"Click me and I'll show you around."}
};
var TOUR=[
  {pose:["surprised","point"],t:"When a small Solana token starts to move on live Coingecko data, I point it out and pop a balloon.",
   mv:HDR+SPARK_UP+'<div class="chips"><span class="chip">Volume up</span><span class="chip">Pool deep</span></div>'},
  {pose:["working"],t:"Press Buy and I get a quote from Jupiter. You sign it in your own wallet.",
   mv:'<div class="swap"><div class="row"><i class="coin"></i><i class="sk" style="width:46%"></i><i class="sk" style="width:18%"></i></div><div class="row"><i class="coin"></i><i class="sk" style="width:38%"></i><i class="sk" style="width:22%"></i></div><div class="row"><span class="sign">Buy</span><span class="sign ghost">Sign in wallet</span></div></div>'},
  {pose:["think"],t:"Ask me about any token. I'll tell you how it's moving and show a small chart.",
   mv:'<div class="chat"><span>How is Bonk doing</span><em>'+SVG.send+'</em></div><div style="margin-top:10px">'+SPARK_CALM+'</div>'},
  {pose:["cheer","sad"],alt:true,t:"My mood follows the market. I cheer on green days and sulk on red ones.",
   mv:'<div class="mood"><div class="up"><span class="sp" data-m="cheer"></span></div><div class="dn"><span class="sp" data-m="sad"></span></div></div>'},
  {pose:["review"],t:"If the pool is thin, brand new, or one big trade drove the move, I flag it before you buy.",
   mv:'<div class="flags"><span class="chip warn">'+SVG.flag+'Thin pool</span><span class="chip warn">'+SVG.flag+'New pool</span><span class="chip warn">'+SVG.flag+'One big trade</span></div>'},
  {pose:["waiting"],t:"Your keys stay in your wallet. I never see them, and nothing happens until you approve.",
   mv:'<div class="key"><span class="ic">'+SVG.wallet+'</span><i class="sk" style="width:52%"></i><span class="sign">Approve</span></div>'}
];
var balMode="amb",balAnchor=0;
var altTimer=null;
function fillBal(html,tour,idx){
  var dots="";if(tour){for(var i=0;i<TOUR.length;i++)dots+='<i'+(i===idx?' class="on"':'')+'></i>'}
  var cg=(html.indexOf('<svg')>-1?'<a class="cg" href="https://www.coingecko.com/en/api?utm_source=tomo-desk&utm_medium=referral" target="_blank" rel="noopener">Data by Coingecko API</a>':'');
  balIn.innerHTML=(tour?'<button class="bal-x" type="button" aria-label="Close" id="balX">'+SVG.x+'</button>':'')+html+cg+
    (tour?'<div class="bal-foot"><span class="dots" aria-hidden="true">'+dots+'</span><button class="next" type="button" aria-label="Next" id="balNext">'+SVG.next+'</button></div>':'');
  bal.classList.toggle("tour",tour);bal.classList.toggle("amb",!tour);
  if(tour){$("balX").addEventListener("click",function(e){e.stopPropagation();endTour()});
           $("balNext").addEventListener("click",function(e){e.stopPropagation();nextStep()})}
}
function showAmb(m){
  fillBal('<p>'+m.t+'</p>'+(m.mv||''),false);
  balMode="amb";bal.classList.remove("tour");
  placeBal();bal.classList.add("on");
}
function hideBal(){bal.classList.remove("on");clearInterval(altTimer)}
function placeBal(){
  var W=L.W;if(!W)return;
  var tour=balMode==="tour",docked=L.dock;
  var bw=docked?Math.min(W-28,tour?400:320):(tour?Math.min(380,Math.max(300,W*.26)):300);
  bal.style.width=bw+"px";
  bal.classList.toggle("dock",docked);
  var bh=bal.offsetHeight||140;
  var left,top;
  if(docked){left=(W-bw)/2;top=tour?68:Math.max(66,L.copyTop-bh-16);
    if(!tour&&top+bh>L.copyTop-6)top=66}
  else{
    var headY=L.ym-L.figH*1.0;
    top=headY-bh-16;
    left=X-bw/2;
    left=clamp(left,12,W-bw-12);
    var bottom=top+bh;
    if(bottom>L.copyTop-8&&left<L.copyR+12){left=Math.min(L.copyR+12,W-bw-12)}
    if(top<66){top=66}
    var tx=clamp(X-left,26,bw-26);
    balTail.style.left=tx+"px";
  }
  bal.style.transform="";
  bal.style.left=left+"px";bal.style.top=top+"px";
}

/* ---------- state machine ---------- */
var mode="ambient",token=0,stepTok=0,idx=0;
function sleep(ms,t){return new Promise(function(r){setTimeout(function(){r(t===token)},ms)})}
async function ambient(first){
  var t=++token;mode="ambient";balMode="amb";
  document.body.classList.remove("touring");
  tomo.classList.add("hint");
  if(first){
    main.set("wave");showAmb(AMB.hi);
    if(!await sleep(3600,t))return;
    hideBal();main.set("idle");
    if(!await sleep(3000,t))return;
  }
  var seq=["teaser","nudge","hi2"],k=0;
  while(true){
    var key=seq[k++%seq.length];
    if(key==="teaser"){main.set("surprised",{once:true,onend:function(){main.set("point")}})}
    else if(key==="nudge"){main.set("jump",{once:true,onend:function(){main.set("idle")}})}
    else main.set("wave");
    showAmb(AMB[key]);
    if(!await sleep(3700,t))return;
    hideBal();main.set("idle");
    if(!await sleep(3300,t))return;
  }
}
async function goStep(i){
  var my=++stepTok;idx=i;
  var s=TOUR[i];
  hideBal();
  main.set("idle");
  var fr=[.78,.12,.9,.2,.82,.08];
  await moveTo(L.tzl+(L.tzr-L.tzl)*fr[i%fr.length]);
  if(my!==stepTok)return;
  main.set(s.pose[0],s.pose.length>1&&!s.alt?{once:true,onend:function(){main.set(s.pose[1])}}:{});
  balMode="tour";
  fillBal('<p>'+s.t+'</p><div class="mv">'+s.mv+'</div>',true,i);
  bal.querySelectorAll(".sp[data-m]").forEach(function(el){var sp=new Sprite(el,.6);sp.set(el.getAttribute("data-m"))});
  placeBal();bal.classList.add("on");
  if(s.alt){var n=0;altTimer=setInterval(function(){n++;main.set(s.pose[n%2])},2400)}
}
function startTour(){
  ++token;mode="tour";tomo.classList.remove("hint");hideBal();
  document.body.classList.add("touring");
  if(L.dock)heroCopy.style.cssText+=";opacity:0;visibility:hidden";
  goStep(0);
}
function nextStep(){if(mode==="tour")goStep((idx+1)%TOUR.length)}
async function endTour(){
  if(mode!=="tour")return;
  ++stepTok;hideBal();mode="ambient";
  heroCopy.style.opacity="";heroCopy.style.visibility="";
  document.body.classList.remove("touring");
  main.set("idle");
  await moveTo(L.home);
  ambient(false);
}
tomo.addEventListener("click",function(){if(mode==="ambient")startTour();else nextStep()});
document.addEventListener("keydown",function(e){if(e.key==="Escape"&&mode==="tour")endTour()});

layout();fitPortholes();fitMock();
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){layout();fitPortholes();fitMock()});
bgImg.addEventListener("load",layout);
window.addEventListener("load",function(){layout();fitPortholes();fitMock()});
window.__tomo={state:function(){return{mode:mode,idx:idx,X:X,L:L,anim:main.name}},end:endTour,start:startTour,next:nextStep};
ambient(true);
})();
