(function(){
"use strict";
var nav=document.getElementById("nav"),burger=document.querySelector(".burger");
burger.addEventListener("click",function(){var o=nav.classList.toggle("open");burger.setAttribute("aria-expanded",o)});
document.querySelectorAll(".mnav a").forEach(function(a){a.addEventListener("click",function(){nav.classList.remove("open");burger.setAttribute("aria-expanded","false")})});

var toc=document.getElementById("toc"),cur=document.getElementById("tocCur");
var links=[].slice.call(document.querySelectorAll("#tocNav a"));
var mq=window.matchMedia("(max-width:900px)");
function sync(){if(mq.matches)toc.removeAttribute("open");else toc.setAttribute("open","")}
sync();(mq.addEventListener||mq.addListener).call(mq,"change",sync);
/* desktop: the list is always open */
toc.querySelector("summary").addEventListener("click",function(e){if(!mq.matches)e.preventDefault()});

var secs=links.map(function(a){return document.getElementById(a.getAttribute("href").slice(1))});
function mark(){
  var y=window.scrollY+(parseInt(getComputedStyle(document.documentElement).getPropertyValue("--hh"))||56)+90,idx=0;
  for(var i=0;i<secs.length;i++)if(secs[i]&&secs[i].offsetTop<=y)idx=i;
  if(window.innerHeight+window.scrollY>=document.body.scrollHeight-4)idx=secs.length-1;
  links.forEach(function(a,i){a.classList.toggle("cur",i===idx)});
  cur.textContent=links[idx].textContent;
}
window.addEventListener("scroll",mark,{passive:true});window.addEventListener("resize",mark);mark();
links.forEach(function(a){a.addEventListener("click",function(){if(mq.matches)toc.removeAttribute("open")})});
})();
