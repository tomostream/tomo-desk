(function(){
"use strict";
var nav=document.getElementById("nav"),burger=document.querySelector(".burger");
if(!nav||!burger)return;
burger.addEventListener("click",function(){var o=nav.classList.toggle("open");burger.setAttribute("aria-expanded",o)});
document.querySelectorAll(".mnav a").forEach(function(a){a.addEventListener("click",function(){nav.classList.remove("open");burger.setAttribute("aria-expanded","false")})});
})();
