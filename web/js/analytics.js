(function(){
"use strict";
var api=(window.TOMO_DESK&&window.TOMO_DESK.api)||"https://tomo-desk-api.gooddevweb3.workers.dev";
function send(payload){
  try{
    fetch(api+"/v1/metrics",{
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify(payload),
      keepalive:true,
      mode:"cors",
      credentials:"omit"
    }).catch(function(){});
  }catch(e){}
}
send({event:"pageview",path:location.pathname||"/"});
document.addEventListener("click",function(ev){
  var el=ev.target;
  if(!el||!el.closest)return;
  var a=el.closest("[data-dl]");
  if(!a)return;
  var plat=a.getAttribute("data-dl");
  if(plat==="windows"||plat==="mac")send({event:"download",platform:plat});
},true);
})();
