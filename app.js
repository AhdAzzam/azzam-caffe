let lang=localStorage.getItem('lc-lang')||'en';
const btn=document.getElementById('lang');
function apply(){document.documentElement.lang=lang;document.querySelectorAll('[data-en]').forEach(e=>e.textContent=e.dataset[lang]);btn.textContent=lang==='en'?'SK':'EN';localStorage.setItem('lc-lang',lang)}
btn.onclick=()=>{lang=lang==='en'?'sk':'en';apply()};apply();
const io=new IntersectionObserver(es=>es.forEach(e=>e.isIntersecting&&e.target.classList.add('in')));document.querySelectorAll('.reveal').forEach(e=>io.observe(e));
document.getElementById('share').onclick=async()=>{const d={title:document.title,url:location.href};if(navigator.share)await navigator.share(d);else{await navigator.clipboard.writeText(location.href);alert('Link copied')}};
