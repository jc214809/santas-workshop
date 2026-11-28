'use strict';
const WORKBOOK_KEY='santas-workshop-workbook-v2:';
const DEFAULT_CLIENT='1441743723-j1711lu8dbh4uc3a1o4th255shes9geh.apps.googleusercontent.com';
const PRODUCT_API_URL='https://santas-workshop-product-api.disney-ll-watch.workers.dev';
const statuses=['Searching','Purchased','Wrapped','Delivered'];
const emptyList=()=>({version:1,recipients:[],gifts:[],watchlist:[]});
const $=id=>document.getElementById(id),clone=x=>JSON.parse(JSON.stringify(x));
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=x=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(x);
const bought=x=>x.status!=='Searching';
function validURL(s){if(!s)return '';try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)?u.href:''}catch{return ''}}
// A product photo: an http(s) link, or a JPEG thumbnail cropped from a screenshot and stored inline (safe in <img>; capped to fit a Sheets cell).
const PHOTO_MAX=40000;function validImage(s){return validURL(s)||(typeof s==='string'&&s.length<=PHOTO_MAX&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(s)?s:'')}
// Product links: unwrap affiliate redirects and drop tracking, affiliate and cashback parameters,
// keeping whatever a store needs to identify the product or variant.
const TRACKING_PARAMS=/^(utm_.+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|twclid|ttclid|igshid|mc_cid|mc_eid|_ga|_gl|irclickid|irgwc|cjevent|cjdata|sscid|afsrc|sharedid|subid|clickid|ref|ref_|ranmid|raneaid|ransiteid|pubname)$/i;
const REDIRECT_PARAMS={'click.linksynergy.com':'murl','linksynergy.walmart.com':'murl','go.skimresources.com':'url','redirect.viglink.com':'u','www.anrdoezrs.net':'url','www.dpbolvw.net':'url','www.jdoqocy.com':'url','www.kqzyfj.com':'url','www.tkqlhce.com':'url'};
function cleanProductURL(raw){
 let u;
 try{u=new URL(validURL(raw))}catch{return ''}
 for(let hops=0;hops<3;hops++){
  // Impact links (goto.<store>.com, *.sjv.io, *.pxf.io) carry the destination in "u".
  const key=REDIRECT_PARAMS[u.hostname]||(/^goto\.|\.(sjv\.io|pxf\.io|7eer\.net)$/.test(u.hostname)?'u':null);
  const inner=key&&validURL(u.searchParams.get(key)||'');
  if(!inner)break;
  u=new URL(inner);
 }
 const host=u.hostname.replace(/^www\./,'');
 if(/(^|\.)amazon\.[a-z.]+$/.test(host)){
  const asin=u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?]|$)/i)?.[1];
  if(asin){u.pathname=`/dp/${asin.toUpperCase()}`;u.search=''}
 }else if(/(^|\.)(walmart|samsclub)\.com$/.test(host)&&u.pathname.startsWith('/ip/')||/(^|\.)tiktok\.com$/.test(host)&&/\/pdp\/|\/view\/product\//.test(u.pathname)){
  u.search='';
 }else if(/(^|\.)target\.com$/.test(host)&&u.pathname.startsWith('/p/')){
  const variant=u.searchParams.get('preselect');
  u.search='';
  if(variant)u.searchParams.set('preselect',variant);
 }else{
  const rakuten=[...u.searchParams.keys()].some(k=>/^ran(mid|eaid|siteid)$/i.test(k));
  for(const k of [...u.searchParams.keys()])if(TRACKING_PARAMS.test(k)||(rakuten&&/^(pid|siteid)$/i.test(k)))u.searchParams.delete(k);
 }
 return u.href;
}
function validate(data){
 if(!data||data.version!==1||!Array.isArray(data.recipients)||!Array.isArray(data.gifts)||!Array.isArray(data.watchlist))throw Error('Expected a version 1 Santa’s Workshop backup.');
 const text=(v,max=4000)=>{if(typeof v!=='string'||v.length>max)throw Error('Invalid or oversized text field.');return v};
 const price=v=>{if(v===null)return null;if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e9)throw Error('Prices must be positive numbers or null.');return v};
 const ids=new Set();const id=v=>{text(v,100);if(!v||ids.has(v))throw Error('Missing or duplicate record ID.');ids.add(v);return v};
 if(data.recipients.length>500||data.gifts.length+data.watchlist.length>5000)throw Error('Backup contains too many records.');
 const recipients=data.recipients.map(r=>({id:id(r.id),name:text(r.name,200),budget:price(r.budget)}));
 const people=new Set(recipients.map(r=>r.id));
 function item(g,personal){if(!statuses.includes(g.status))throw Error('Invalid gift status.');if(!g.name?.trim())throw Error('A gift needs a name.');const recipientIds=personal?[]:[...new Set(Array.isArray(g.recipientIds)?g.recipientIds:g.recipientId==null?[]:[g.recipientId])];if(recipientIds.some(r=>!people.has(r)))throw Error('Gift points to an unknown recipient.');const url=text(g.url,2000),imageUrl=text(g.imageUrl||'',/^data:/.test(g.imageUrl||'')?PHOTO_MAX:2000);if(url&&!validURL(url))throw Error('Product links must start with http or https.');if(imageUrl&&!validImage(imageUrl))throw Error('Image links must start with http or https.');return {id:id(g.id),name:text(g.name,200),...(!personal?{recipientIds}:{}),status:g.status,store:text(g.store,200),paid:price(g.paid),target:price(g.target),url,imageUrl,notes:text(g.notes),icon:text(g.icon||'🎁',20)}}
 return {version:1,recipients,gifts:data.gifts.map(g=>item(g,false)),watchlist:data.watchlist.map(g=>item(g,true))};
}
let state=null,view='christmas',editing=null,session=null,busy=false,signingIn=false,lookup=null;
function notice(message){$('notice').textContent=message;$('notice').classList.toggle('visible',!!message)}
function isConnected(){return Boolean(state&&session&&Date.now()<session.expiresAt)}
function lock(){
 if(session)clearTimeout(session.timer);
 session=null;
 state=null;
 editing=null;
 resetLookup();
 $('editor').close();
 $('share-dialog').close();
 $('fields').replaceChildren();
 $('edit-status').textContent='';
 $('search').value='';
 $('filter').value='all';
 view='christmas';
 document.querySelectorAll('[data-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===view)));
 render();
}
function totals(gifts,personId=null){const share=g=>personId&&g.recipientIds?.length>1?1/g.recipientIds.length:1;return {spent:gifts.filter(bought).reduce((n,g)=>n+(g.paid??0)*share(g),0),unknown:gifts.filter(g=>bought(g)&&g.paid===null).length}}
function storeLogo(url){const u=validURL(url);return u?`<img class="store-logo" src="${esc(new URL('/favicon.ico',u).href)}" alt="" width="16" height="16" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`:''}
function sharedLine(g,personId){if(!personId||(g.recipientIds?.length??0)<2)return '';const names=g.recipientIds.filter(id=>id!==personId).map(id=>state.recipients.find(r=>r.id===id)?.name).filter(Boolean);return `<p class="gift-shared">Shared with ${esc(names.join(', '))} · split ${g.recipientIds.length} ways</p>`}
// Under a person, a shared gift leads with their share (what counts toward their budget), with the full price below.
function priceText(g,personId){const n=personId&&g.recipientIds?.length>1?g.recipientIds.length:1,value=bought(g)?g.paid:g.target,label=bought(g)?'paid':'target';if(value===null)return bought(g)?'Paid price unknown':'Target not set';return n>1?`${money(value/n)} share<small class="price-full">of ${money(value)} ${label}</small>`:`${money(value)} ${label}`}
// Phones get a separate "Spending" tab instead of the chart above the list.
const isPhone=()=>Boolean(window.matchMedia?.('(max-width: 600px)').matches);
// Spending summary: three totals, then a card per person with a ring for how much of their budget is used
// (their share of shared gifts). Above the Christmas list on wider screens; its own tab on phones.
function spendingSummary(){
 const chart=$('spending-summary'),own=view==='spending';
 chart.hidden=view==='personal'||(!own&&(isPhone()||!state.recipients.length));
 if(chart.hidden){chart.replaceChildren();return}
 if(!state.recipients.length){chart.innerHTML='<h3 id="spending-title" class="spend-title">Spending</h3><p class="empty">Add a recipient to see what you’ve spent on each person.</p>';return}
 const rows=state.recipients.map(r=>{const spent=totals(state.gifts.filter(g=>g.recipientIds.includes(r.id)),r.id).spent,has=r.budget!==null,pct=has?(r.budget>0?spent/r.budget*100:spent>0?Infinity:0):-1;return {r,spent,has,pct,over:has&&spent>r.budget}});
 const budgeted=rows.filter(x=>x.has),spentAll=rows.reduce((n,x)=>n+x.spent,0),left=budgeted.reduce((n,x)=>n+Math.max(0,x.r.budget-x.spent),0),over=budgeted.filter(x=>x.over).length,idle=rows.filter(x=>!x.spent).length;
 const whole=value=>Number.isInteger(value)?money(value).replace(/\.00$/,''):money(value);// budgets are usually round numbers
 const stat=(value,label)=>`<div class="spend-stat"><b>${value}</b><small>${label}</small></div>`;
 const stats=stat(money(spentAll),'spent so far')+(budgeted.length?stat(money(left),`left in ${budgeted.length} budget${budgeted.length===1?'':'s'}`):stat('No budgets','set one with Edit person'))+stat(`${over} over`,`${idle} not started`);
 // Most of their budget used first (over budget on top); people without a budget last, biggest spend first.
 const cards=rows.sort((a,b)=>b.pct-a.pct||b.spent-a.spent).map(({r,spent,has,pct,over})=>{
  const label=!has?'—':Number.isFinite(pct)?`${Math.round(pct)}%`:'Over',fill=over?'var(--red)':'var(--green)',deg=has?Math.min(100,Number.isFinite(pct)?pct:100)*3.6:0;
  const detail=!has?`<p>${money(spent)} spent · no budget</p>`:`<p>${money(spent)} of ${whole(r.budget)}</p>${over?`<p class="spend-over">⚠ ${money(spent-r.budget)} over</p>`:`<p>${money(r.budget-spent)} left</p>`}`;
  return `<li class="spend-card${over?' over':''}" title="${esc(`${r.name}: ${money(spent)} spent${has?` of ${money(r.budget)} budget`:', no budget set'}`)}"><span class="spend-ring" aria-hidden="true" style="background:conic-gradient(${fill} ${deg.toFixed(1)}deg,var(--line) 0)"><span>${label}</span></span><div><h4>${esc(r.name)}</h4>${detail}</div></li>`;
 }).join('');
 chart.innerHTML=`<h3 id="spending-title" class="spend-title">Spending</h3><div class="spend-stats">${stats}</div><ul class="spend-cards">${cards}</ul>`;
}
function giftHTML(g,personal=false,personId=null){return `<article class="gift">${g.imageUrl?`<img class="gift-photo" src="${esc(validImage(g.imageUrl))}" alt="${esc(g.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true">`:`<div class="gift-art" aria-hidden="true">${esc(g.icon)}</div>`}<div class="gift-content"><p class="gift-title">${esc(g.name)}</p><p class="gift-meta">${storeLogo(g.url)}${esc(g.store||'Retailer not set')}</p>${sharedLine(g,personId)}${g.notes?`<p class="gift-notes">${esc(g.notes)}</p>`:''}${g.url?`<a class="product-link" href="${esc(validURL(g.url))}" target="_blank" rel="noopener noreferrer">Product website</a>`:''}<div class="gift-bottom"><span class="badge ${g.status==='Searching'?'searching':''}">${esc(g.status)}</span><button class="gift-edit" data-edit="${esc(g.id)}" data-personal="${personal}" aria-label="Edit ${esc(g.name)}">Edit</button><span class="price ${bought(g)&&g.paid===null?'unknown':''}">${priceText(g,personId)}</span></div></div></article>`}
function render(){
 const connected=isConnected();
 // The Spending tab only exists on phones; a wider screen goes back to the list (with the chart above it).
 if(view==='spending'&&!isPhone()){view='christmas';document.querySelectorAll('[data-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===view)))}
 for(const id of ['item-actions','stats','workspace'])$(id).hidden=!connected;
 $('sign-in-message').hidden=connected;
 $('connect').hidden=connected;
 $('account-actions').hidden=!connected;
 if(!connected){
  $('stats').replaceChildren();
  $('cards').replaceChildren();
  $('open-sheet').removeAttribute('href');
  return;
 }
 const t=totals(state.gifts),budget=state.recipients.reduce((n,r)=>n+(r.budget??0),0),purchased=state.gifts.filter(bought).length;
 $('stats').innerHTML=[['♡',state.recipients.length,'People on your list'],['🎁',purchased,'Gifts purchased'],['✧',state.gifts.length-purchased,'Ideas still to find'],['＄',money(t.spent),`${t.unknown} paid price${t.unknown===1?'':'s'} unknown`]].map(([icon,value,label])=>`<div class="stat"><span class="stat-icon" aria-hidden="true">${icon}</span><div><strong>${value}</strong><small>${label}</small></div></div>`).join('');
 const query=$('search').value.trim().toLowerCase(),filter=$('filter').value;
 const matches=(g,name='')=>(filter==='all'||g.status===filter)&&`${g.name} ${g.store} ${g.notes} ${name}`.toLowerCase().includes(query);
 $('section-eyebrow').textContent=view==='personal'?'A LITTLE SOMETHING FOR YOU':'THE NICE LIST';$('section-title').textContent=view==='personal'?'Your personal wishful thinking.':'A little something for everyone.';
 $('add-person').hidden=view==='personal';
 for(const id of ['section-heading','cards','item-actions'])$(id).hidden=view==='spending';
 // One entry point: the panel offers a store link, a screenshot, or typing it in.
 $('add-link').textContent=view==='personal'?'＋ Add item':'＋ Add gift';
 if(view==='personal'){$('cards').innerHTML=`<section class="recipient wide"><div class="recipient-head"><span class="avatar">☆</span><div><h3>Personal watchlist</h3><small>Separate from Christmas budgets · historical quotes only</small></div></div><div class="gift-list">${state.watchlist.filter(g=>matches(g)).map(g=>giftHTML(g,true)).join('')||'<p class="empty">No matching items. Add something you’re watching.</p>'}</div></section>`}
 else{const groups=[...state.recipients,{id:null,name:'Up for grabs',budget:null}];$('cards').innerHTML=groups.map(r=>{const gifts=state.gifts.filter(g=>r.id===null?!g.recipientIds.length:g.recipientIds.includes(r.id)),shown=gifts.filter(g=>matches(g,r.name)),t=totals(gifts,r.id);if((query||filter!=='all')&&!shown.length)return '';return `<section class="recipient ${r.id===null?'wide':''}"><div class="recipient-head"><span class="avatar" aria-hidden="true">${r.id===null?'✧':esc(r.name.charAt(0).toUpperCase())}</span><div><h3>${esc(r.name)}</h3><small>${gifts.length} gift${gifts.length===1?'':'s'} · ${gifts.filter(bought).length} purchased</small></div>${r.id!==null?`<button data-person="${esc(r.id)}" aria-label="Edit ${esc(r.name)} recipient">Edit person</button>`:''}</div><div class="gift-list">${shown.map(g=>giftHTML(g,false,r.id)).join('')||'<p class="empty">A little magic starts with an idea. Add their first gift.</p>'}</div><div class="recipient-foot"><span>${money(t.spent)} known spend${t.unknown?` · ${t.unknown} price${t.unknown===1?'':'s'} unknown`:''}${r.id!==null?`<br>${r.budget===null?'Budget not set':`${money(r.budget)} budget · ${money(Math.max(0,r.budget-t.spent))} remaining${t.spent>r.budget?' · over budget':''}`}`:''}</span><button data-add-for="${esc(r.id??'')}">＋ Add gift</button></div></section>`}).join('')||'<p class="empty wide">No matches. Try another search or status.</p>'}
 spendingSummary();
 $('storage-state').textContent=busy?'Working with Google Sheets…':`Google Sheets · ${money(budget)} total set budgets`;
 for(const id of ['load-shared','disconnect','open-sheet','invite','add-editor'])$(id).hidden=false;
 $('load-shared').disabled=busy;
 $('disconnect').disabled=busy;
 $('open-sheet').href=`https://docs.google.com/spreadsheets/d/${encodeURIComponent(session.sheetId)}/edit`;
}
function input(label,name,value='',type='text',extra=''){return `<label>${label}<input name="${name}" type="${type}" value="${esc(value??'')}" ${extra}></label>`}
function openEditor(kind,id=null,recipientId=null,linkMode=false){
 if(!isConnected()||busy)return;
 resetLookup();
 $('edit-status').textContent='';
 const personal=kind==='watchlist',list=kind==='recipient'?state.recipients:personal?state.watchlist:state.gifts,obj=list.find(x=>x.id===id);editing={kind,id};
 $('dialog-title').textContent=`${id?'Edit':'Add'} ${kind==='recipient'?'recipient':personal?'watchlist item':'gift'}`;$('delete-item').hidden=!id;
 if(kind==='recipient')$('fields').innerHTML=input('Name','name',obj?.name??'','text','required maxlength="200"')+input('Christmas budget ($, blank = unknown)','budget',obj?.budget,'number','min="0" max="1000000000" step="0.01"');
 else{const g=obj||{name:'',recipientIds:recipientId?[recipientId]:[],status:'Searching',store:'',paid:null,target:null,url:'',imageUrl:'',notes:'',icon:'🎁'};
 const urlField=(linkMode?input('Product link','url',g.url,'url','required maxlength="2000" placeholder="Paste a store link"'):input('Product link (optional)','url',g.url,'url','maxlength="2000"'))+`<button type="button" id="fetch-product" class="fetch-product">Fetch details</button>`;
 $('fields').innerHTML='<figure id="edit-photo" class="edit-photo" hidden></figure>'+(linkMode?`<div class="add-ways" role="group" aria-label="How do you want to add it?"><button type="button" class="add-way" data-way="link" aria-pressed="true"><span aria-hidden="true">🔗</span> Store link</button><button type="button" class="add-way" data-way="shot" aria-pressed="false"><span aria-hidden="true">📷</span> Screenshot</button></div><div id="way-link" class="add-panel">${urlField}<p class="help">Amazon, Target, Walmart and most big stores. TikTok Shop blocks link lookups, so use a screenshot for it.</p></div><div id="way-shot" class="add-panel" hidden><button type="button" id="screenshot-entry" class="drop-zone"><strong>Choose a screenshot</strong><span>or drag one here · paste with ⌘V</span></button><p class="help">A product or order page. The name, price and photo are read on this device; the image isn’t uploaded or kept.</p></div><p class="add-manual">Rather type it? <button type="button" id="manual-entry" class="text-button">Enter details manually</button></p><div id="more-fields" hidden>`:'')+input('Gift name','name',g.name,'text','required maxlength="200"')+(!personal?`<fieldset class="recipient-picks"><legend>For</legend>${state.recipients.map(r=>`<label class="pick"><input type="checkbox" name="recipientIds" value="${esc(r.id)}" ${g.recipientIds.includes(r.id)?'checked':''}>${esc(r.name)}</label>`).join('')}<p class="help">Pick more than one to share a gift; its price is split evenly. Leave all unchecked for Up for grabs.</p></fieldset>`:'')+`<div class="field-row"><label>Status<select name="status">${statuses.map(s=>`<option ${s===g.status?'selected':''}>${s}</option>`).join('')}</select></label>${input('Store','store',g.store,'text','maxlength="200"')}</div><div class="field-row">${input('Paid price ($, blank = unknown)','paid',g.paid,'number','min="0" max="1000000000" step="0.01"')}${input('Target price ($)','target',g.target,'number','min="0" max="1000000000" step="0.01"')}</div>`+(linkMode?'':urlField)+input('Product image link (optional)','imageUrl',g.imageUrl,'url','maxlength="2000"')+input('Icon / emoji','icon',g.icon,'text','maxlength="20"')+`<label>Notes<textarea name="notes" rows="3" maxlength="4000">${esc(g.notes)}</textarea></label>`+(linkMode?'</div>':'');}
 $('edit-form').classList.toggle('link-only',kind!=='recipient'&&linkMode);
 updateEditPhoto();
 $('editor').showModal();
 const fetchButton=$('fetch-product');
 if(fetchButton)fetchButton.onclick=fetchProductDetails;
 const manual=$('manual-entry');
 if(manual)manual.onclick=()=>showAllFields();
 const shot=$('screenshot-entry');
 if(shot){
  shot.onclick=()=>$('screenshot-file').click();
  // Drag a screenshot onto the drop area.
  shot.addEventListener('dragover',event=>{event.preventDefault();shot.classList.add('dragging')});
  shot.addEventListener('dragleave',()=>shot.classList.remove('dragging'));
  shot.addEventListener('drop',event=>{event.preventDefault();shot.classList.remove('dragging');readScreenshot([...(event.dataTransfer?.files||[])].find(f=>/^image\//.test(f.type||'')))});
 }
 $('fields').querySelectorAll('.add-way').forEach(button=>button.onclick=()=>showWay(button.dataset.way));
}
// Link-first add: switch between the store-link and screenshot panels.
function showWay(way){
 $('fields').querySelectorAll('.add-way').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.way===way)));
 $('way-link').hidden=way!=='link';
 $('way-shot').hidden=way!=='shot';
 (way==='link'?$('edit-form').elements.url:$('screenshot-entry'))?.focus?.();
}

// Large product photo at the top of the gift/watchlist form, following the image field.
function updateEditPhoto(){
 const figure=$('edit-photo'),field=$('edit-form').elements?.imageUrl;
 if(!figure)return;
 const src=field?validImage(field.value.trim()):'';
 figure.hidden=!src;
 figure.innerHTML=src?`<img src="${esc(src)}" alt="Product photo" referrerpolicy="no-referrer" onerror="this.parentNode.hidden=true">`:'';
}
$('edit-form').addEventListener('input',event=>{if(event.target?.name==='imageUrl')updateEditPhoto()});
// Picking a different name, price or photo updates "What we found".
$('shot-choices').addEventListener('change',()=>{
 if(!shotChoices)return;
 const pick=id=>Number($(id).querySelector('input:checked')?.value)||0,{names,prices,photos}=shotChoices;
 showLookupFields({...shownLookup,name:names[pick('pick-name-list')]?.text??shownLookup.name,price:prices[pick('pick-price-list')]?.value??shownLookup.price,imageUrl:photos.length?photos[pick('pick-photo-list')]?.url||'':shownLookup.imageUrl});
});
const lookupFields=[
 ['name','Product name'],['store','Store'],['price','Listed price'],
 ['currency','Currency'],['imageUrl','Product image'],['url','Product link']
];
const hostName=url=>{try{return new URL(url).hostname.replace(/^www\./,'')}catch{return ''}};
const lookupValue=text=>`<span class="lookup-value" title="${esc(text)}">${esc(text)}</span>`;
const lookupPhoto=url=>validImage(url)?`<img class="lookup-thumb" src="${esc(validImage(url))}" alt="Product photo" referrerpolicy="no-referrer">`:'';
// The values found (not just Found/Unavailable) stay at the top of the panel while you finish.
let shownLookup={};
function showLookupFields(products={},pending=false){
 shownLookup=pending?{}:products;
 $('lookup-found-title').hidden=pending;
 $('lookup-fields').innerHTML=lookupFields.map(([key,label])=>{
  const found=key==='currency'?products.price!=null&&Boolean(products.currency):
   key==='price'?typeof products.price==='number':Boolean(products[key]);
  const status=pending?'Checking':found?'Found':'Unavailable';
  const value=status!=='Found'?'':key==='imageUrl'?lookupPhoto(products.imageUrl):lookupValue(key==='price'?money(products.price):key==='url'?hostName(products.url):String(products[key]));
  return `<li><span class="lookup-label">${label}</span>${value}<span class="lookup-badge" data-status="${status}">${status}</span></li>`;
 }).join('');
 if(!pending)updateEditPhoto();
}
function resetLookup(){
 if(lookup)lookup.abort();
 lookup=null;
 $('lookup-tracker').hidden=true;
 $('lookup-finish').hidden=true;
 $('lookup-manual').hidden=true;
 $('lookup-screenshot').hidden=true;
 $('shot-choices').hidden=true;
 shotChoices=null;
 $('lookup-dismiss').hidden=false;
 $('edit-form').inert=false;
}
$('lookup-dismiss').onclick=()=>{
 resetLookup();
 $('fetch-product')?.focus();
};
// Show every field (manual entry, a failed fetch, or "Review all details").
function showAllFields(message=''){
 const form=$('edit-form');
 resetLookup();
 form.classList.remove('link-only');
 const more=$('more-fields');
 if(more)more.hidden=false;
 if(more)$('way-link').hidden=false;
 if(form.elements.url)form.elements.url.required=false;
 if(message)$('edit-status').textContent=message;
 form.elements.name.focus();
}
$('lookup-manual').onclick=()=>showAllFields();

// After a fetch: ask what was paid and who it's for, then save straight from the panel.
let lookupNote='',foundPrice=null;
const paidChoices={'paid-found':'found','paid-other-choice':'other','paid-none':'none'};
function askFinish(price){
 const form=$('edit-form'),found=typeof price==='number'&&Number.isFinite(price);
 foundPrice=found?price:null;
 $('paid-question').textContent=found?`Did you pay ${money(price)}?`:'What did you pay?';
 $('paid-found-row').hidden=!found;
 $('paid-found-label').textContent=found?`Yes, I paid ${money(price)}`:'';
 // New items start with nothing chosen; an existing item starts from what it already has.
 const paid=form.elements.paid.value,status=form.elements.status.value;
 const choice=!editing?.id?'':status==='Searching'?'none':found&&paid!==''&&Number(paid)===price?'found':paid!==''?'other':'';
 for(const [id,value] of Object.entries(paidChoices))$(id).checked=value===choice;
 $('paid-other').value=paid;
 $('paid-other').hidden=choice!=='other';
 const gift=editing?.kind==='gifts';
 $('lookup-for').hidden=!gift;
 if(gift){
  const chosen=new Set([...form.querySelectorAll('input[name="recipientIds"]:checked')].map(box=>box.value));
  $('lookup-for-list').innerHTML=state.recipients.map(r=>`<label class="pick"><input type="checkbox" name="lookupFor" value="${esc(r.id)}" ${chosen.has(r.id)?'checked':''}>${esc(r.name)}</label>`).join('')||'<p class="help">No people on your list yet.</p>';
 }
 $('quick-save').textContent=editing?.id?'Save changes':gift?'Save gift':'Save item';
 $('finish-error').textContent='';
 $('lookup-finish').hidden=false;
 $('lookup-dismiss').hidden=true;
 $('paid-question').closest?.('fieldset')?.querySelector('input:not([hidden])')?.focus();
}
for(const id of Object.keys(paidChoices))$(id).onchange=()=>{
 $('paid-other').hidden=!$('paid-other-choice').checked;
 if($('paid-other-choice').checked)$('paid-other').focus();
};
// Read the panel's answers; returns form overrides, or an error message.
function finishChoices(){
 const choice=paidChoices[Object.keys(paidChoices).find(id=>$(id).checked)];
 if(!choice)return {error:'Choose what you paid, or “I haven’t bought it yet.”'};
 const overrides={};
 if(choice!=='none'){
  const raw=choice==='found'?String(foundPrice):$('paid-other').value.trim(),amount=Number(raw);
  if(raw===''||!Number.isFinite(amount)||amount<0||amount>1e9)return {error:'Enter an amount of $0 or more.'};
  overrides.paid=Math.round(amount*100)/100;
  // A paid price only counts once the item is bought.
  if($('edit-form').elements.status.value==='Searching')overrides.status='Purchased';
 }
 if(editing?.kind==='gifts')overrides.recipientIds=[...$('lookup-for-list').querySelectorAll('input[name="lookupFor"]:checked')].map(box=>box.value);
 return {overrides};
}
// Copy the panel's answers into the form so "Review all details" shows them.
function applyToForm(overrides){
 const form=$('edit-form');
 if('paid' in overrides)form.elements.paid.value=overrides.paid;
 if(overrides.status)form.elements.status.value=overrides.status;
 if(overrides.recipientIds)form.querySelectorAll('input[name="recipientIds"]').forEach(box=>{box.checked=overrides.recipientIds.includes(box.value)});
}
$('quick-save').onclick=async()=>{
 const {error,overrides}=finishChoices();
 if(error){$('finish-error').textContent=error;return}
 applyShotChoices();
 applyToForm(overrides);
 if(!$('edit-form').elements.name.value.trim()){showAllFields('Add a name, then save.');return}
 resetLookup();
 if(!await saveEditor(overrides))showAllFields();
};
$('review-details').onclick=()=>{
 applyShotChoices();
 const {overrides}=finishChoices();
 if(overrides)applyToForm(overrides);
 showAllFields(`${lookupNote?lookupNote+' ':''}Review the details, then save.`);
};
$('paid-other').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();$('quick-save').click()}});

async function fetchProductDetails(){
 const form=$('edit-form');
 const url=cleanProductURL(form.elements.url.value.trim());
 const status=$('edit-status');
 if(!url){status.textContent='Paste a valid product link first.';return}
 form.elements.url.value=url;
 if(lookup||!isConnected())return;

 const controller=new AbortController();
 const currentEdit=editing;
 lookup=controller;
 status.textContent='';
 showLookupFields({},true);
 $('lookup-title').textContent='Product lookup';
 $('lookup-progress').textContent='Checking the store’s product page…';
 $('lookup-dismiss').textContent='Cancel lookup';
 $('lookup-tracker').hidden=false;
 form.inert=true;
 $('lookup-title').focus();

 const slow=setTimeout(()=>{
  if(lookup===controller)$('lookup-progress').textContent='Still checking the store. Prices can take longer to load.';
 },4500);
 const timeout=setTimeout(()=>controller.abort(),40000);
 const isCurrent=()=>lookup===controller&&editing===currentEdit&&$('editor').open&&isConnected();
 try{
  const response=await fetch(`${PRODUCT_API_URL}/fetch?url=${encodeURIComponent(url)}`,{signal:controller.signal});
  const product=await response.json();
  if(!isCurrent())return;
  if(!response.ok)throw Error(product.error||'Could not fetch product details.');
  const productUrl=cleanProductURL(product.url);
  if(productUrl)form.elements.url.value=productUrl;
  if(product.name)form.elements.name.value=product.name;
  if(product.store)form.elements.store.value=product.store;
  if(product.imageUrl)form.elements.imageUrl.value=product.imageUrl;
  if(typeof product.price==='number'&&product.currency==='USD')form.elements.target.value=product.price;
  if(typeof product.price==='number'&&product.currency&&product.currency!=='USD'){
   const note=`Listed price: ${product.price} ${product.currency}. Convert to USD before entering a target price.`;
   form.elements.notes.value=`${note}\n${form.elements.notes.value}`.slice(0,4000);
  }
  showLookupFields(product);
  const message=(product.note?product.note+' ':'')+(product.price==null?'The store didn’t return a price. You can enter it manually.':'Review the details before saving.');
  $('lookup-progress').textContent=message;
  status.textContent=message;
  lookupNote=product.note||'';
  askFinish(typeof product.price==='number'&&product.currency==='USD'?product.price:null);
 }catch(error){
  if(!isCurrent())return;
  const message=error.name==='AbortError'?'The store took too long to respond.':error.message;
  showLookupFields();
  $('lookup-progress').textContent=message;
  status.textContent=message;
  $('lookup-dismiss').textContent=form.classList.contains('link-only')?'Try another link':'Back to form';
  $('lookup-manual').hidden=false;
  $('lookup-screenshot').hidden=false;
 }finally{
  clearTimeout(slow);
  clearTimeout(timeout);
 }
}

// Add from a screenshot: Tesseract.js reads the image in the browser (nothing is uploaded), loaded only on first use.
const TESSERACT_URL='https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',TESSERACT_SRI='sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
let ocrWorker=null,ocrProgress=null;
function loadTesseract(){
 if(globalThis.Tesseract)return Promise.resolve(globalThis.Tesseract);
 return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=TESSERACT_URL;s.integrity=TESSERACT_SRI;s.crossOrigin='anonymous';s.onload=()=>globalThis.Tesseract?resolve(globalThis.Tesseract):reject(Error('The text reader didn’t load.'));s.onerror=()=>{s.remove();reject(Error('Couldn’t load the text reader. Check your connection and try again.'))};document.head.appendChild(s)});
}
// One worker is kept for the page's lifetime; a failed load is retried next time.
async function ocrReady(){
 if(!ocrWorker){const started=Date.now();ocrWorker=loadTesseract().then(T=>T.createWorker('eng',1,{logger:m=>ocrProgress?.(m)})).then(worker=>{console.info('Text reader loaded',{ms:Date.now()-started});return worker});}
 try{return await ocrWorker}catch(error){ocrWorker=null;console.warn('Text reader failed to load',error);throw error}
}
// Screenshot options are ranked by a tiny linear model whose weights learn from what the user picks (learnChoice).
// Features — name: [longest line/100, length/200, lines, capitals share, digits share, price within 2 lines];
// price: [first on page, after "Total", after "Subtotal", fee/tax/discount label, not first on its line, largest];
// photo: [area share ×8 (max 1), squareness, colourful-tile share, nearness to the top].
const RANK_DEFAULTS={name:[3,0.5,-0.3,-2,-2,0.5],price:[2,-1.5,-0.5,-3,-1.5,0],photo:[3,1,1,0.3]},RANK_KEY='santas-workshop-ocr-weights-v1';
let rankWeights=null;
function rankWeightsFor(kind){
 if(!rankWeights){rankWeights={};try{const saved=JSON.parse(localStorage.getItem(RANK_KEY)||'{}');for(const k of Object.keys(RANK_DEFAULTS))if(Array.isArray(saved?.[k])&&saved[k].length===RANK_DEFAULTS[k].length&&saved[k].every(v=>Number.isFinite(v)))rankWeights[k]=saved[k]}catch(error){console.warn('Saved screenshot weights ignored',error)}}
 return rankWeights[kind]||RANK_DEFAULTS[kind];
}
function ranked(kind,list){const w=rankWeightsFor(kind);return list.map(c=>({...c,score:w.reduce((sum,x,i)=>sum+x*c.f[i],0)})).sort((a,b)=>b.score-a.score)}
// Perceptron step: picking anything but the top option moves the weights toward the pick. Only weights are stored, never screenshot text.
function learnChoice(kind,list,picked){
 if(!list?.[picked]||picked===0)return;
 const a=list[picked].f,b=list[0].f;
 rankWeights[kind]=rankWeightsFor(kind).map((x,i)=>Math.max(-10,Math.min(10,x+0.5*(a[i]-b[i]))));
 try{localStorage.setItem(RANK_KEY,JSON.stringify(rankWeights))}catch(error){console.warn('Couldn’t save screenshot weights',error)}
 console.info('Screenshot choice learned',{kind,picked});
}
// Names are runs of consecutive lines that aren't a price, rating, "sold" count, button label or OCR noise (a wrapped title stays whole).
const OCR_LABELS=/\b(add to cart|buy now|buy with|shop now|visit shop|follow|chat|message|share|reviews?|ratings?|description|specifications|details|overview|shipping|delivery|returns?|coupons?|vouchers?|you may also like|recommended|select|options?|quantity|cart|home|search)\b/i;
function screenshotOptions(text){
 const raw=String(text||''),AMOUNT=/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/;
 // OCR often drops the point in small text ("$15.12" → "$1512"): when other amounts have cents, a 3+ digit amount without them is read as cents.
 const withCents=/\$\s?\d[\d,]*\.\d{2}(?!\d)/.test(raw);
 const amount=m=>!m?null:m[2]?Number(m[1].replace(/,/g,'')+'.'+m[2]):withCents&&!m[1].includes(',')&&m[1].length>=3?Number(m[1])/100:Number(m[1].replace(/,/g,''));
 const fine=v=>Number.isFinite(v)&&v>=0&&v<=1e9;
 const rawLines=raw.split(/\r?\n/),lines=rawLines.map(line=>line.replace(/\s+/g,' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})\]”"']+$/gu,'').trim());
 const ok=line=>{
  if(line.length<4||/[$€£]\s?\d/.test(line)||/\d[\d.,]*\s*[kKmM]?\+?\s*sold\b/i.test(line)||/[★☆]|^\d(\.\d)?\s*(\/\s*5|stars?\b|\()/i.test(line))return false;
  if(line.length<30&&OCR_LABELS.test(line))return false;
  return (line.match(/\p{L}/gu)||[]).length>=line.length*0.6&&/\p{L}{2,}\s+\p{L}{2,}/u.test(line);
 };
 const hasPrice=i=>[i-2,i-1,i+1,i+2].some(j=>/\$\s?\d/.test(rawLines[j]||''));
 const names=[];
 for(let i=0;i<lines.length;i++){
  if(!ok(lines[i]))continue;
  let j=i;while(j+1<lines.length&&ok(lines[j+1]))j++;
  const block=lines.slice(i,j+1),text=block.join(' ').slice(0,200),letters=(text.match(/\p{L}/gu)||[]).length||1;
  names.push({text,f:[Math.max(...block.map(l=>l.length))/100,text.length/200,block.length,(text.match(/\p{Lu}/gu)||[]).length/letters,(text.match(/\d/g)||[]).length/text.length,hasPrice(i)||hasPrice(j)?1:0]});
  i=j;
 }
 const prices=[],seen=new Set();let first=true;
 rawLines.forEach(line=>{
  let before='',onLine=0;
  for(const m of line.matchAll(new RegExp(AMOUNT.source,'g'))){
   const value=amount(m),label=(line.slice(0,m.index)).toLowerCase();
   if(fine(value)&&!seen.has(value)){seen.add(value);prices.push({value,f:[first?1:0,/(?<!sub)\btotal\b/.test(label)?1:0,/subtotal/.test(label)?1:0,/tax|shipping|fee|discount|save|off\b|coupon|voucher/.test(label)?1:0,onLine?1:0,0]})}
   first=false;onLine++;
  }
 });
 const top=Math.max(0,...prices.map(p=>p.value));prices.forEach(p=>{p.f[5]=p.value===top?1:0});
 // An order page also lists "Total $x" (with tax and shipping); "Subtotal" doesn't count.
 const total=amount(raw.match(new RegExp('(?<!sub)\\btotal\\b[^$\\n]{0,40}'+AMOUNT.source,'i')));
 return {names:ranked('name',names).slice(0,3),prices:ranked('price',prices).slice(0,4),total:fine(total)?total:null};
}
// The top-ranked name and price, plus the order total.
function parseScreenshotText(text){
 const {names,prices,total}=screenshotOptions(text);
 return {name:names[0]?.text||'',price:prices[0]?.value??null,total};
}
// Draws the image onto a canvas, scaled; null where the browser (or the test sandbox) can't.
async function imageCanvas(source,scale=1){
 if(typeof createImageBitmap!=='function'||!document.createElement)return null;
 const bitmap=source instanceof Blob?await createImageBitmap(source):source,canvas=document.createElement('canvas');
 canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
 const ctx=canvas.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
 if(source instanceof Blob)bitmap.close?.();
 return canvas;
}
// Median text-line height in pixels; small text loses decimal points ("$1512"), so it's read again at 2×.
function lineHeight(data){
 const lines=(data?.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>p.lines||[])).map(l=>l.bbox?l.bbox.y1-l.bbox.y0:0).filter(h=>h>0).sort((a,b)=>a-b);
 return lines.length?lines[lines.length>>1]:Infinity;
}
// Product photos: colourful, high-contrast tiles seed a region that grows through any textured tile; squarish regions are ranked as photo options.
function findPhotoBoxes({data,width,height}){
 const T=Math.max(6,Math.round(Math.max(width,height)/160)),cols=Math.ceil(width/T),rows=Math.ceil(height/T),kind=new Uint8Array(cols*rows);
 for(let ty=0;ty<rows;ty++)for(let tx=0;tx<cols;tx++){
  let n=0,sum=0,sq=0,chroma=0;
  for(let y=ty*T;y<Math.min(height,ty*T+T);y+=2)for(let x=tx*T;x<Math.min(width,tx*T+T);x+=2){const i=(y*width+x)*4,r=data[i],g=data[i+1],b=data[i+2],l=(r*299+g*587+b*114)/1000;n++;sum+=l;sq+=l*l;chroma+=Math.max(r,g,b)-Math.min(r,g,b)}
  const sd=Math.sqrt(Math.max(0,sq/n-(sum/n)**2));
  kind[ty*cols+tx]=sd>12&&chroma/n>24?2:sd>3?1:0;
 }
 const min=Math.max(48,Math.min(width,height)*0.04),boxes=[],near4=[[1,0],[-1,0],[0,1],[0,-1]],near8=[...near4,[1,1],[1,-1],[-1,1],[-1,-1]];
 // Pass 1 grows through any textured tile (keeps a photo's plain edges). On order pages a photo touches its title text and
 // card border, merges with them and is rejected, so pass 2 grows through colourful tiles only, then pushes out to the photo's edge.
 for(const [grows,near] of [[k=>kind[k]>0,near4],[k=>kind[k]===2,near8]]){
  const seen=new Uint8Array(kind.length);
  for(let start=0;start<kind.length;start++){
   if(kind[start]!==2||seen[start])continue;
   let x0=cols,y0=rows,x1=0,y1=0,seeds=0;const stack=[start];seen[start]=1;
   while(stack.length){const k=stack.pop(),x=k%cols,y=(k-x)/cols;if(kind[k]===2)seeds++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    for(const [dx,dy] of near){const nx=x+dx,ny=y+dy,j=ny*cols+nx;if(nx>=0&&ny>=0&&nx<cols&&ny<rows&&grows(j)&&!seen[j]){seen[j]=1;stack.push(j)}}}
   const bx=x0*T,by=y0*T,w=Math.min(width,(x1+1)*T)-bx,h=Math.min(height,(y1+1)*T)-by;
   if(w<min||h<min||w/h>2||h/w>2||seeds<(x1-x0+1)*(y1-y0+1)*0.2)continue;
   const box=near===near8?growBox(data,width,height,{x:bx,y:by,w,h}):{x:bx,y:by,w,h};
   // Skip a pass-2 box that's nearly the same as one already found. A tighter box inside a bigger one is kept:
   // the bigger one may be the photo plus its title or price.
   if(boxes.some(b=>{const i=overlap(b,box);return i/(b.w*b.h+box.w*box.h-i)>0.85}))continue;
   boxes.push({...box,seedShare:seeds/((x1-x0+1)*(y1-y0+1))});
  }
 }
 return tightFirst(ranked('photo',boxes.map(box=>{const b=trimBox(data,width,box);return {...b,f:[Math.min(1,b.w*b.h/(width*height)*8),1-Math.min(1,Math.abs(Math.log(b.w/b.h))/Math.LN2),box.seedShare,1-b.y/height]}})));
}
const overlap=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
// A box that sits inside a noticeably bigger one goes ahead of it: the bigger one has picked up something next to the photo.
function tightFirst(list){
 const order=[...list],inside=(b,a)=>overlap(a,b)>=0.9*b.w*b.h&&a.w*a.h>=1.3*b.w*b.h;
 for(let i=0;i<order.length;i++){const j=order.findIndex((b,k)=>k>i&&inside(b,order[i]));if(j>0){order.splice(i,0,...order.splice(j,1));i--}}
 return order;
}
// True when the area's brightness barely varies: page background or a gap, not photo or text.
function plainArea(data,width,ax,ay,bx,by){let n=0,s=0,q=0;for(let py=ay;py<=by;py++)for(let px=ax;px<=bx;px++){const i=(py*width+px)*4,l=(data[i]*299+data[i+1]*587+data[i+2]*114)/1000;n++;s+=l;q+=l*l}return q/n-(s/n)**2<9}
// Push each edge out until a plain line (the gap around the photo), at most half the box again per side.
function growBox(data,width,height,box){
 let {x,y,w,h}=box;const mx=w>>1,my=h>>1;
 const plain=(ax,ay,bx,by)=>plainArea(data,width,ax,ay,bx,by);
 for(let i=0;i<my&&y>0&&!plain(x,y-1,x+w-1,y-1);i++){y--;h++}
 for(let i=0;i<my&&y+h<height&&!plain(x,y+h,x+w-1,y+h);i++)h++;
 for(let i=0;i<mx&&x>0&&!plain(x-1,y,x-1,y+h-1);i++){x--;w++}
 for(let i=0;i<mx&&x+w<width&&!plain(x+w,y,x+w,y+h-1);i++)w++;
 return {x,y,w,h};
}
// Pull each edge in past plain rows/columns (the page around the photo).
function trimBox(data,width,box){
 let {x,y,w,h}=box;
 const plain=(ax,ay,bx,by)=>plainArea(data,width,ax,ay,bx,by);
 while(h>1&&plain(x,y,x+w-1,y)){y++;h--}
 while(h>1&&plain(x,y+h-1,x+w-1,y+h-1))h--;
 while(w>1&&plain(x,y,x,y+h-1)){x++;w--}
 while(w>1&&plain(x+w-1,y,x+w-1,y+h-1))w--;
 return {x,y,w,h};
}
const findPhotoBox=image=>{const b=findPhotoBoxes(image)[0];return b?{x:b.x,y:b.y,w:b.w,h:b.h}:null};
// Crops the top photo options to ≤200px JPEG data URLs that fit a Sheets cell. Up to six: picking the right one beats
// missing it (only the chosen one is saved).
const PHOTO_OPTIONS=6;
function cropPhotos(canvas){
 return findPhotoBoxes(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height)).slice(0,PHOTO_OPTIONS).map(box=>({url:cropBox(canvas,box),f:box.f})).filter(p=>p.url);
}
function cropBox(canvas,box){
 const scale=Math.min(1,200/Math.max(box.w,box.h)),out=document.createElement('canvas');
 out.width=Math.max(1,Math.round(box.w*scale));out.height=Math.max(1,Math.round(box.h*scale));
 const ctx=out.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);ctx.drawImage(canvas,box.x,box.y,box.w,box.h,0,0,out.width,out.height);
 for(const quality of [0.8,0.6]){const url=out.toDataURL('image/jpeg',quality);if(validImage(url))return url}
 return '';
}
// When a screenshot gives more than one plausible name, price or photo, the finish step lists them (top pick checked).
let shotChoices=null;
function showShotChoices(choices){
 shotChoices=choices;
 const radios=(id,name,items,label)=>{$(id).innerHTML=items.map((item,i)=>`<label class="pick"><input type="radio" name="${name}" value="${i}" ${i?'':'checked'}>${label(item)}</label>`).join('');$(id).closest?.('fieldset')?.toggleAttribute?.('hidden',items.length<2)};
 radios('pick-name-list','pickName',choices.names,n=>`<span title="${esc(n.text)}">${esc(n.text)}</span>`);
 radios('pick-price-list','pickPrice',choices.prices,p=>esc(money(p.value)));
 radios('pick-photo-list','pickPhoto',[...choices.photos,{url:''}],p=>p.url?`<img class="pick-photo" src="${esc(validImage(p.url))}" alt="Photo option">`:'No photo');
 $('pick-photo-list').closest?.('fieldset')?.toggleAttribute?.('hidden',!choices.photos.length);
 $('shot-choices').hidden=![choices.names,choices.prices].some(list=>list.length>1)&&!choices.photos.length;
}
// Copies the picked options into the form and teaches the ranker; runs before quick save or "Review all details".
function applyShotChoices(){
 if(!shotChoices)return;
 const form=$('edit-form'),pick=id=>Number($(id).querySelector('input:checked')?.value)||0,{names,prices,photos}=shotChoices;
 const n=pick('pick-name-list'),p=pick('pick-price-list'),ph=pick('pick-photo-list');
 if(names[n])form.elements.name.value=names[n].text;
 if(prices[p])form.elements.target.value=prices[p].value;
 if(photos.length)form.elements.imageUrl.value=photos[ph]?.url||'';
 learnChoice('name',names,n);learnChoice('price',prices,p);if(ph<photos.length)learnChoice('photo',photos,ph);updateEditPhoto();
 shotChoices=null;
}
async function readScreenshot(file){
 const form=$('edit-form'),status=$('edit-status');
 if(!file||!isConnected()||!editing||editing.kind==='recipient')return;
 if(!/^image\//.test(file.type||'')){status.textContent='Choose an image file.';return}
 resetLookup();
 const controller=new AbortController(),currentEdit=editing;
 lookup=controller;
 status.textContent='';
 showLookupFields({},true);
 $('lookup-title').textContent='Reading your screenshot';
 $('lookup-progress').textContent=ocrWorker?'Reading your screenshot…':'Loading the text reader. The first time downloads a few megabytes…';
 $('lookup-dismiss').textContent='Cancel';
 $('lookup-tracker').hidden=false;
 form.inert=true;
 $('lookup-title').focus();
 const isCurrent=()=>lookup===controller&&editing===currentEdit&&$('editor').open&&isConnected();
 ocrProgress=m=>{if(isCurrent()&&m?.status==='recognizing text')$('lookup-progress').textContent=`Reading your screenshot… ${Math.round((m.progress||0)*100)}%`};
 try{
  const worker=await ocrReady();
  if(!isCurrent())return;
  $('lookup-progress').textContent='Reading your screenshot…';
  const started=Date.now(),canvas=await imageCanvas(file).catch(error=>{console.warn('Screenshot couldn’t be drawn',error);return null});
  let result=await worker.recognize(canvas||file),scaled=false;
  if(canvas&&isCurrent()&&lineHeight(result?.data)<24){const big=await imageCanvas(canvas,2).catch(error=>{console.warn('Screenshot couldn’t be enlarged',error);return null});if(big){scaled=true;result=await worker.recognize(big)}}
  const options=screenshotOptions(result?.data?.text),found={name:options.names[0]?.text||'',price:options.prices[0]?.value??null,total:options.total};
  let photos=[];try{photos=canvas?cropPhotos(canvas):[]}catch(error){console.warn('Screenshot photo crop failed',error)}
  const photo=photos[0]?.url||'';
  // Outcome only: the screenshot's text can hold personal details, so it isn't logged.
  console.info('Screenshot read',{ms:Date.now()-started,bytes:file.size,scaled,confidence:result?.data?.confidence,chars:String(result?.data?.text||'').length,foundName:Boolean(found.name),foundPrice:found.price!=null,foundTotal:found.total!=null,photoChars:photo.length,options:{names:options.names.length,prices:options.prices.length,photos:photos.length},current:isCurrent()});
  if(!isCurrent())return;
  if(!found.name&&found.price==null&&found.total==null)throw Error('Couldn’t find product text in that image. Try a clearer screenshot of the product page.');
  if(found.name)form.elements.name.value=found.name;
  if(found.price!=null)form.elements.target.value=found.price;
  const ownPhoto=!form.elements.imageUrl.value.trim();
  if(photo&&ownPhoto)form.elements.imageUrl.value=photo;
  const url=validURL(cleanProductURL(form.elements.url.value.trim()));
  let host='';try{host=new URL(url).hostname}catch{}
  if(!form.elements.store.value.trim()&&(!host||/(^|\.)tiktok\.com$/.test(host)))form.elements.store.value='TikTok Shop';
  showLookupFields({name:found.name,store:form.elements.store.value,price:found.price??found.total,currency:(found.price??found.total)!=null?'USD':'',imageUrl:photo,url});
  lookupNote='Text read from a screenshot can be wrong.';
  const message=`${lookupNote} ${found.total!=null?`Order total ${money(found.total)} includes tax and shipping. `:found.price==null?'No price found. ':''}Check the name before saving.`;
  $('lookup-progress').textContent=message;
  status.textContent=message;
  // On an order page, what was paid is the total; the item price stays the target.
  askFinish(found.total??found.price);
  showShotChoices({names:options.names,prices:options.prices,photos:ownPhoto?photos:[]});
 }catch(error){
  if(!isCurrent())return;
  console.warn('Screenshot reading failed',error);
  showLookupFields();
  $('lookup-progress').textContent=error.message;
  status.textContent=error.message;
  $('lookup-dismiss').textContent='Back to form';
  $('lookup-manual').hidden=false;
 }
}
$('screenshot-file').onchange=event=>{const file=event.target.files?.[0];event.target.value='';readScreenshot(file)};
$('lookup-screenshot').onclick=()=>$('screenshot-file').click();
// Paste a screenshot (⌃⇧⌘4 on a Mac copies one) into an open gift or watchlist editor. Text pastes are left alone.
document.addEventListener('paste',event=>{
 if(!$('editor').open||!editing||editing.kind==='recipient'||(lookup&&$('lookup-screenshot').hidden))return;
 const file=[...(event.clipboardData?.files||[])].find(f=>/^image\//.test(f.type||''));
 if(!file)return;
 event.preventDefault();
 readScreenshot(file);
});

async function saveEditor(overrides={}){
 if(!isConnected()||busy||!editing)return false;
 const data=new FormData($('edit-form')),item=Object.fromEntries(data);
 item.name=(item.name||'').trim();
 if(!item.name)return false;
 const {kind,id}=editing;
 item.id=id||crypto.randomUUID();
 const number=key=>item[key]===''?null:Number(item[key]);
 if(kind==='recipient')item.budget=number('budget');
 else{
  item.paid=number('paid');
  item.target=number('target');
  item.icon=item.icon||'🎁';
  if(item.url)item.url=cleanProductURL(item.url)||item.url;
  if(kind==='gifts')item.recipientIds=data.getAll('recipientIds');
  Object.assign(item,overrides);
 }
 const next=clone(state);
 const list=kind==='recipient'?next.recipients:next[kind];
 const index=list.findIndex(record=>record.id===id);
 if(index<0)list.push(item);
 else list[index]=item;
 const saved=await saveToSheet(next,'Saved to Google Sheets.');
 if(saved)$('editor').close();
 return saved;
}
$('edit-form').addEventListener('submit',event=>{
 event.preventDefault();
 saveEditor();
});
$('delete-item').onclick=async()=>{
 if(!isConnected()||busy||!editing)return;
 const {kind,id}=editing;
 if(!confirm(kind==='recipient'?'Delete this recipient? Gifts only for them move to Up for grabs; shared gifts stay with the others.':'Delete this item?'))return;
 const next=clone(state);
 const list=kind==='recipient'?'recipients':kind;
 next[list]=next[list].filter(item=>item.id!==id);
 if(kind==='recipient')next.gifts.forEach(gift=>{gift.recipientIds=gift.recipientIds.filter(r=>r!==id)});
 if(await saveToSheet(next,'Deleted from Google Sheets.'))$('editor').close();
};
for(const id of ['close-dialog','cancel'])$(id).onclick=()=>{if(!busy)$('editor').close()};
$('editor').addEventListener('cancel',event=>{
 if(busy||lookup)event.preventDefault();
 if(lookup)$('lookup-dismiss').click();
});
$('editor').addEventListener('close',()=>{
 if($('editor').open)return;
 resetLookup();
 editing=null;
 $('fields').replaceChildren();
 $('edit-status').textContent='';
});
$('add-person').onclick=()=>openEditor('recipient');$('add-link').onclick=()=>openEditor(view==='personal'?'watchlist':'gifts',null,null,true);
$('cards').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-edit'))openEditor(b.dataset.personal==='true'?'watchlist':'gifts',b.dataset.edit);if(b.hasAttribute('data-person'))openEditor('recipient',b.dataset.person);if(b.hasAttribute('data-add-for'))openEditor('gifts',null,b.dataset.addFor||null,true)};
window.matchMedia?.('(max-width: 600px)').addEventListener?.('change',()=>{if(isConnected())render()});
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;document.querySelectorAll('[data-view]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('filter').value='all';$('search').value='';render()});$('search').oninput=render;$('filter').onchange=render;
$('export').onclick=()=>{if(!isConnected()||busy)return;const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`santas-workshop-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$('import').onclick=()=>{if(isConnected()&&!busy)$('import-file').click()};
$('import-file').onchange=async event=>{
 const file=event.target.files[0], current=session;
 try{
  if(!file||!isConnected()||busy)return;
  if(file.size>5e6)throw Error('Backup must be smaller than 5 MB.');
  const next=validate(JSON.parse(await file.text()));
  if(current!==session||!isConnected()||busy)return;
  if(confirm('Replace the list in your connected Google Sheet with this backup?'))await saveToSheet(next,'Backup saved to Google Sheets.');
 }catch(error){if(current===session)notice(`Import failed: ${error.message}`)}
 finally{event.target.value=''}
};

// Invite links (?sheet=<workbook id>) pre-fill sign-in with a shared workbook.
let invitedSheet='';
function readInvite(search){
 const id=new URLSearchParams(search).get('sheet')||'';
 invitedSheet=/^[\w-]{15,}$/.test(id)?id:'';
 if(invitedSheet)$('sign-in-message').textContent='You’ve been invited to a shared Christmas list. Sign in with Google to open it.';
}
readInvite(location.search);
function inviteLink(sheetId){return `${location.origin}${location.pathname}?sheet=${encodeURIComponent(sheetId)}`}
$('invite').onclick=async()=>{
 if(!isConnected())return;
 const link=inviteLink(session.sheetId);
 const reminder='They also need edit access: Open workbook → Share in Google Sheets. They’ll see every gift on this list.';
 // Phones get the share sheet; computers get the clipboard.
 if(navigator.share&&window.matchMedia?.('(pointer: coarse)').matches){
  try{await navigator.share({title:'Santa’s Workshop',text:'Join our Christmas list',url:link});notice(`Invite sent. ${reminder}`);return}
  catch(error){if(error.name==='AbortError')return}
 }
 try{await navigator.clipboard.writeText(link);notice(`Invite link copied. ${reminder}`)}
 catch{notice(`Send them this link: ${link} — ${reminder}`)}
};
$('connect').onclick=()=>{
 $('sheet-id').value=invitedSheet;
 signInStatus(invitedSheet?'This is the shared workbook from your invite.':'');
 $('settings').showModal();
};
for(const id of ['close-settings','cancel-settings'])$(id).onclick=()=>{if(choosing)choosing(null);else if(!signingIn)$('settings').close()};
$('settings').addEventListener('cancel',event=>{if(signingIn)event.preventDefault();if(choosing)choosing(null)});
// Chrome closes a modal on a repeated Esc without a cancel event; never leave a choice waiting in a closed dialog.
$('settings').addEventListener('close',()=>{if(choosing)choosing(null)});
function signInStatus(message){
 $('sign-in-status').textContent=message;
 $('settings-form').querySelector('[type=submit]').disabled=signingIn;
}
$('settings-form').onsubmit=event=>{
 event.preventDefault();
 if(signingIn)return;
 if(!window.google?.accounts?.oauth2){
  signInStatus('Google sign-in is unavailable. Check your connection or browser content blocker.');
  return;
 }
 const raw=$('sheet-id').value.trim();
 const requested=raw.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:[/?#]|$)/)?.[1]||raw;
 if(requested&&!/^[\w-]{15,}$/.test(requested)){
  signInStatus('Enter a Google Sheets link, or leave the field blank.');
  return;
 }
 signingIn=true;
 signInStatus('Waiting for Google…');
 const fail=message=>{signingIn=false;signInStatus(message)};
 try{
  const client=google.accounts.oauth2.initTokenClient({
   client_id:DEFAULT_CLIENT,
   scope:'openid https://www.googleapis.com/auth/spreadsheets '+DRIVE_SCOPE,
   include_granted_scopes:false,
   error_callback:()=>fail('Google sign-in was cancelled or blocked.'),
   callback:async result=>{
    if(!signingIn)return;
    if(result.error||!result.access_token){fail('Google sign-in did not finish. Please try again.');return}
    const current={token:result.access_token,expiresAt:Date.now()+Number(result.expires_in||3600)*1000,sheetId:'',signature:null};
    session=current;
    try{
     const profile=await googleRequest(current,'https://openidconnect.googleapis.com/v1/userinfo');
     if(typeof profile.sub!=='string'||!profile.sub)throw Error('Google could not identify the signed-in account.');
     current.sub=profile.sub;
     const key=WORKBOOK_KEY+profile.sub;
     let remembered='';
     try{remembered=localStorage.getItem(key)||''}catch{}
     current.sheetId=requested||(/^[\w-]{15,}$/.test(remembered)?remembered:'');
     // drive.file covers the workbook search below and Add editor, so neither needs a second consent.
     const driveGranted=google.accounts.oauth2.hasGrantedAllScopes(result,DRIVE_SCOPE);
     if(driveGranted)current.drive={token:current.token,expiresAt:current.expiresAt};
     const fromMemory=!requested&&Boolean(current.sheetId);
     let remote=null;
     if(current.sheetId)try{remote=await readRemote(current)}catch(error){
      // A remembered workbook that was deleted or unshared: forget it and look in Drive instead of failing every sign-in.
      if(!fromMemory||![403,404].includes(error.status)||session!==current)throw error;
      console.warn(`Remembered workbook unavailable (${error.status}); searching Drive.`);
      try{localStorage.removeItem(key)}catch{}
      current.sheetId='';
     }
     if(!current.sheetId){
      const pick=await findWorkbook(current,driveGranted);
      if(pick===null){
       if(session===current)lock();
       signingIn=false;
       signInStatus('');
       $('settings').close();
       return;
      }
      current.sheetId=pick;
      signInStatus('Opening your workbook…');
     }
     if(!current.sheetId){
      const created=await sheets(current,'',{
       method:'POST',
       body:JSON.stringify({properties:{title:'Santa’s Workshop'},sheets:[{properties:{title:'SantaWorkshop'}}]})
      });
      current.sheetId=created.spreadsheetId;
     }
     if(!remote)remote=await readRemote(current);
     state=remote.rows.length?decodeRows(remote.rows):emptyList();
     current.signature=remote.signature;
     try{localStorage.setItem(key,current.sheetId)}catch{}
     current.timer=setTimeout(()=>{
      if(session===current){lock();notice('Your Google session expired. Sign in again to open your list.')}
     },Math.max(0,current.expiresAt-Date.now()));
     signingIn=false;
     signInStatus('');
     $('settings').close();
     if(invitedSheet&&current.sheetId===invitedSheet){
      invitedSheet='';
      try{history.replaceState(null,'',location.pathname)}catch{}
     }
     render();
     notice('');
    }catch(error){
     if(session===current)lock();
     fail(error.message);
    }
   }
  });
  client.requestAccessToken({prompt:'select_account'});
 }catch(error){fail(error.message)}
};

// Blank field and nothing remembered (e.g. a new browser or origin): look for the workbook in Drive instead of
// silently creating another. drive.file only sees files this OAuth client created, so a workbook someone else
// created and shared still needs its link or an invite.
const WORKBOOK_TITLE='Santa’s Workshop';
let choosing=null;
async function searchWorkbooks(current){
 const q=`mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and (name='${WORKBOOK_TITLE}' or name='Santa\\'s Workshop')`;
 const params=new URLSearchParams({q,orderBy:'modifiedTime desc',pageSize:'10',fields:'files(id,name,modifiedTime,owners(displayName,emailAddress,me))',supportsAllDrives:'true',includeItemsFromAllDrives:'true'});
 const list=await googleRequest(current,'https://www.googleapis.com/drive/v3/files?'+params);
 const files=(Array.isArray(list.files)?list.files:[]).filter(file=>/^[\w-]{15,}$/.test(file?.id||''));
 const checked=await Promise.all(files.map(async file=>{
  try{
   const data=await googleRequest(current,`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(file.id)}/values/${encodeURIComponent("'SantaWorkshop'!A:A")}`);
   const column=(data.values||[]).map(row=>row?.[0]);
   if(column.length&&column[0]!=='SantaWorkshop-v1')return null;
   const count=type=>column.slice(2).filter(value=>value===type).length;
   return {...file,people:count('recipients'),items:count('gifts')+count('watchlist')};
  }catch(error){
   if(current!==session)throw error;
   console.warn(`Skipping ${file.id}: ${error.message}`);
   // 400 = no SantaWorkshop tab, so not one of ours. Anything else (rate limit, outage) leaves the result unknown.
   return error.status===400?null:{failed:true};
  }
 }));
 return {found:checked.filter(file=>file&&!file.failed),incomplete:checked.some(file=>file?.failed)};
}
async function findWorkbook(current,canSearch){
 let found=[],incomplete=false,problem='No Santa’s Workshop workbook was found in your Google Drive.';
 if(!canSearch)problem='Google Drive access wasn’t granted, so the app couldn’t look for your workbook.';
 else{
  signInStatus('Looking for your workbook…');
  try{({found,incomplete}=await searchWorkbooks(current))}
  catch(error){
   if(current!==session)throw error;
   console.warn(`Workbook search failed: ${error.message}`);
   problem='The app couldn’t search your Google Drive.';
  }
 }
 // Never guess: open without asking only when the search was complete and found exactly one.
 if(found.length===1&&!incomplete)return found[0].id;
 const partly=incomplete?'The app couldn’t check every Santa’s Workshop workbook in your Google Drive. Try again in a minute, or ':'';
 if(found.length)return chooseWorkbook(found,partly?`${partly}choose one below.`:`You have ${found.length} Santa’s Workshop workbooks. Choose the one to open.`);
 return chooseWorkbook(found,partly?`${partly}cancel and paste a link to your workbook.`:`${problem} Create a new one, or cancel and paste a link to your existing workbook.`);
}
// Resolves with a workbook ID, '' to create one, or null when sign-in is cancelled.
function chooseWorkbook(found,message){
 const day=value=>{const date=new Date(value);return isNaN(date)?'':date.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})};
 $('workbook-list').innerHTML=found.map(file=>{
  const owner=file.owners?.[0],who=owner?.me?'You':owner?.displayName||owner?.emailAddress||'';
  const size=file.people||file.items?`${file.people} ${file.people===1?'person':'people'}, ${file.items} ${file.items===1?'item':'items'}`:'Empty';
  const details=[who&&`Owner: ${who}`,day(file.modifiedTime)&&`Changed ${day(file.modifiedTime)}`,size].filter(Boolean).join(' · ');
  return `<li><button type="button" data-workbook="${esc(file.id)}"><strong>${esc(file.name||WORKBOOK_TITLE)}</strong><small>${esc(details)}</small></button></li>`;
 }).join('');
 // The dialog may have closed while searching (a repeated Esc); treat that as cancelling.
 if($('settings').open===false)return Promise.resolve(null);
 $('workbook-list').hidden=!found.length;
 $('workbook-choices').hidden=false;
 signInStatus(message);
 return new Promise(resolve=>{
  choosing=id=>{
   choosing=null;
   $('workbook-choices').hidden=true;
   $('workbook-list').innerHTML='';
   resolve(id);
  };
 });
}
$('workbook-list').onclick=event=>{const button=event.target.closest('button[data-workbook]');if(button)choosing?.(button.dataset.workbook)};
$('create-workbook').onclick=()=>choosing?.('');

// Add editor: Google Drive's narrowest scope (files this app created). Reuses the sign-in token; asks again only if Drive was unticked there or the token was rejected.
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.file';
const ROLE_LABELS={owner:'Owner',organizer:'Owner',fileOrganizer:'Editor',writer:'Editor',commenter:'Commenter',reader:'Viewer'};
function driveToken(current){
 if(current.drive&&Date.now()<current.drive.expiresAt-60000)return Promise.resolve(current.drive.token);
 return new Promise((resolve,reject)=>{
  if(!window.google?.accounts?.oauth2)return reject(Error('Google sign-in is unavailable. Check your connection or browser content blocker.'));
  const client=google.accounts.oauth2.initTokenClient({
   client_id:DEFAULT_CLIENT,
   scope:DRIVE_SCOPE,
   include_granted_scopes:true,
   error_callback:()=>reject(Error('Google sign-in was cancelled or blocked.')),
   callback:result=>{
    if(result.error||!result.access_token||!google.accounts.oauth2.hasGrantedAllScopes(result,DRIVE_SCOPE))return reject(Error('Google Drive access wasn’t granted, so the app can’t add editors. Use Open workbook → Share instead.'));
    resolve(result);
   }
  });
  client.requestAccessToken({prompt:'',login_hint:current.sub});
 }).then(async result=>{
  // Only share as the account that's signed in to this list.
  const response=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{cache:'no-store',headers:{Authorization:`Bearer ${result.access_token}`}});
  const profile=await response.json().catch(()=>({}));
  if(!response.ok||profile.sub!==current.sub)throw Error('Choose the same Google account you signed in with, then try again.');
  current.drive={token:result.access_token,expiresAt:Date.now()+Number(result.expires_in||3600)*1000};
  return current.drive.token;
 });
}
async function driveRequest(current,path,options={}){
 if(current!==session)throw Error('Sign in again to open your list.');
 const token=await driveToken(current);
 const response=await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(current.sheetId)}/permissions${path}`,{
  ...options,
  cache:'no-store',
  headers:{Authorization:`Bearer ${token}`,...(options.body?{'Content-Type':'application/json'}:{})}
 });
 const body=await response.json().catch(()=>({}));
 if(response.ok)return body;
 const message=body.error?.message||'';
 const reasons=JSON.stringify(body.error?.errors||body.error?.details||[]);
 if(response.status===401){current.drive=null;throw Error('Google Drive access expired. Try again.')}
 if(/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(message+reasons))throw Error('The Google Drive API isn’t turned on for this app yet. Use Open workbook → Share for now.');
 if(response.status===404||/appNotAuthorizedToFile|insufficientFilePermissions|insufficientPermissions/i.test(reasons+message))throw Error('The app can only share workbooks it created. Use Open workbook → Share instead.');
 throw Error(message||'Google Drive couldn’t share this workbook.');
}
function showPeople(people){
 const order={owner:0,organizer:0,fileOrganizer:1,writer:1,commenter:2,reader:3};
 const list=(people||[]).filter(p=>p&&typeof p==='object').sort((a,b)=>(order[a.role]??9)-(order[b.role]??9));
 $('share-heading').hidden=!list.length;
 $('share-people').innerHTML=list.map(p=>{
  const who=p.type==='anyone'?'Anyone with the link':p.type==='domain'?`Anyone at ${p.domain||'your organization'}`:p.displayName&&p.emailAddress?`${p.displayName} (${p.emailAddress})`:p.emailAddress||p.displayName||'Someone';
  return `<li><span>${esc(who)}</span><small>${esc(ROLE_LABELS[p.role]||p.role||'')}</small></li>`;
 }).join('');
}
let sharing=false;
$('add-editor').onclick=()=>{
 if(!isConnected()||busy)return;
 $('share-email').value='';
 $('share-status').textContent='';
 showPeople([]);
 $('share-dialog').showModal();
};
for(const id of ['close-share','cancel-share'])$(id).onclick=()=>{if(!sharing)$('share-dialog').close()};
$('share-dialog').addEventListener('cancel',event=>{if(sharing)event.preventDefault()});
async function addEditor(){
 const current=session,email=$('share-email').value.trim(),status=$('share-status');
 if(!isConnected()||sharing)return;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254){status.textContent='Enter their Google email address.';return}
 sharing=true;
 $('share-submit').disabled=true;
 status.textContent='Adding them as an editor…';
 try{
  const message=`I added you to our Christmas list in Santa’s Workshop. Open it here: ${inviteLink(current.sheetId)}`;
  const params=new URLSearchParams({sendNotificationEmail:'true',emailMessage:message,supportsAllDrives:'true',fields:'id,emailAddress,role'});
  await driveRequest(current,`?${params}`,{method:'POST',body:JSON.stringify({type:'user',role:'writer',emailAddress:email})});
  if(current!==session)return;
  status.textContent=`${email} is now an editor. Google emailed them the link.`;
  $('share-email').value='';
  const people=await driveRequest(current,'?'+new URLSearchParams({supportsAllDrives:'true',fields:'permissions(id,type,role,emailAddress,displayName,domain)'}));
  if(current===session)showPeople(people.permissions);
 }catch(error){
  if(current===session)status.textContent=error.message;
 }finally{
  sharing=false;
  $('share-submit').disabled=false;
 }
}
$('share-form').addEventListener('submit',event=>{event.preventDefault();addEditor()});

async function googleRequest(current,url,options={}){
 if(current!==session||Date.now()>=current.expiresAt)throw Error('Sign in again to open your list.');
 const response=await fetch(url,{
  ...options,
  cache:'no-store',
  headers:{Authorization:`Bearer ${current.token}`,...(options.body?{'Content-Type':'application/json'}:{})}
 });
 if(current!==session)throw Error('Your Google session ended.');
 if(response.status===401||Date.now()>=current.expiresAt){
  lock();
  throw Error('Your Google session expired. Sign in again to open your list.');
 }
 const body=await response.json();
 if(current!==session)throw Error('Your Google session ended.');
 if(!response.ok)throw Object.assign(Error(body.error?.message||'Google could not access this workbook.'),{status:response.status});
 return body;
}
function sheets(current,path,options){
 const id=current.sheetId?'/'+encodeURIComponent(current.sheetId):'';
 return googleRequest(current,'https://sheets.googleapis.com/v4/spreadsheets'+id+path,options);
}
async function readRemote(current){
 const meta=await sheets(current,'?fields=sheets.properties(title,sheetId,gridProperties(rowCount))');
 const tab=meta.sheets?.find(sheet=>sheet.properties.title==='SantaWorkshop')?.properties;
 if(!tab)return {tab:null,rows:[],signature:''};
 const data=await sheets(current,'/values/'+encodeURIComponent("'SantaWorkshop'!A:B"));
 const rows=data.values||[];
 return {tab,rows,signature:JSON.stringify(rows)};
}
function decodeRows(rows){
 if(rows[0]?.[0]!=='SantaWorkshop-v1')throw Error('The SantaWorkshop tab contains another format. Choose a different workbook.');
 const result=emptyList();
 for(const row of rows.slice(2)){
  if(!row[0])continue;
  if(!['recipients','gifts','watchlist'].includes(row[0]))throw Error('Unknown spreadsheet record type.');
  result[row[0]].push(JSON.parse(row[1]));
 }
 return validate(result);
}
async function syncTask(task){
 if(!isConnected()||busy)return false;
 const current=session;
 const controls=[...$('edit-form').querySelectorAll('button,input,select,textarea')];
 controls.forEach(control=>{control.disabled=true});
 busy=true;
 render();
 try{
  await task(current);
  return current===session;
 }catch(error){
  if($('editor').open)$('edit-status').textContent=error.message;
  else notice(error.message);
  return false;
 }finally{
  controls.forEach(control=>{control.disabled=false});
  busy=false;
  render();
 }
}
async function saveToSheet(next,message){
 return syncTask(async current=>{
  if($('editor').open)$('edit-status').textContent='Saving to Google Sheets…';
  else notice('Saving to Google Sheets…');
  const snapshot=validate(next);
  const remote=await readRemote(current);
  if(remote.signature!==current.signature)throw Error('The workbook changed elsewhere. Refresh from Sheets, then reapply your changes.');
  const rows=[['SantaWorkshop-v1',crypto.randomUUID()],['recordType','json']];
  for(const key of ['recipients','gifts','watchlist']){
   for(const record of snapshot[key])rows.push([key,JSON.stringify(record)]);
  }
  const count=Math.max(rows.length,remote.rows.length);
  const requests=[];
  const sheetId=remote.tab?.sheetId??0;
  if(!remote.tab){
   // Give the new tab an ID distinct from the default first tab.
   const added=await sheets(current,':batchUpdate',{method:'POST',body:JSON.stringify({requests:[{addSheet:{properties:{title:'SantaWorkshop',gridProperties:{rowCount:Math.max(1000,count),columnCount:2}}}}]})});
   current.signature='[]';
   const createdTab=added.replies[0].addSheet.properties;
   requests.push(writeRows(createdTab.sheetId,rows,count));
  }else{
   if(count>remote.tab.gridProperties.rowCount)requests.push({appendDimension:{sheetId,dimension:'ROWS',length:count-remote.tab.gridProperties.rowCount}});
   requests.push(writeRows(sheetId,rows,count));
  }
  await sheets(current,':batchUpdate',{method:'POST',body:JSON.stringify({requests})});
  if(current!==session)return;
  current.signature=JSON.stringify(rows);
  state=snapshot;
  notice(message);
 });
}
function writeRows(sheetId,rows,count){
 return {updateCells:{
  range:{sheetId,startRowIndex:0,endRowIndex:count,startColumnIndex:0,endColumnIndex:2},
  rows:rows.map(row=>({values:row.map(stringValue=>({userEnteredValue:{stringValue}}))})),
  fields:'userEnteredValue'
 }};
}
$('load-shared').onclick=()=>syncTask(async current=>{
 const remote=await readRemote(current);
 state=remote.rows.length?decodeRows(remote.rows):emptyList();
 current.signature=remote.signature;
 notice('Refreshed from Google Sheets.');
});
$('disconnect').onclick=()=>{if(!busy){lock();notice('')}};
window.addEventListener('pagehide',()=>{choosing?.(null);signingIn=false;lock();$('settings').close();notice('')});
render();
