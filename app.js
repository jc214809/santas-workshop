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
function giftHTML(g,personal=false,personId=null){return `<article class="gift">${g.imageUrl?`<img class="gift-photo" src="${esc(validImage(g.imageUrl))}" alt="${esc(g.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true">`:`<div class="gift-art" aria-hidden="true">${esc(g.icon)}</div>`}<div class="gift-content"><p class="gift-title">${esc(g.name)}</p><p class="gift-meta">${storeLogo(g.url)}${esc(g.store||'Retailer not set')}</p>${sharedLine(g,personId)}${g.notes?`<p class="gift-notes">${esc(g.notes)}</p>`:''}${g.url?`<a class="product-link" href="${esc(validURL(g.url))}" target="_blank" rel="noopener noreferrer">Product website</a>`:''}<div class="gift-bottom"><span class="badge ${g.status==='Searching'?'searching':''}">${esc(g.status)}</span><button class="gift-edit" data-edit="${esc(g.id)}" data-personal="${personal}" aria-label="Edit ${esc(g.name)}">Edit</button><span class="price ${bought(g)&&g.paid===null?'unknown':''}">${bought(g)?g.paid===null?'Paid price unknown':`${money(g.paid)} paid`:g.target===null?'Target not set':`${money(g.target)} target`}</span></div></div></article>`}
function render(){
 const connected=isConnected();
 for(const id of ['item-actions','stats','workspace'])$(id).hidden=!connected;
 $('sign-in-message').hidden=connected;
 $('connect').hidden=connected;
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
 if(view==='personal'){$('cards').innerHTML=`<section class="recipient wide"><div class="recipient-head"><span class="avatar">☆</span><div><h3>Personal watchlist</h3><small>Separate from Christmas budgets · historical quotes only</small></div></div><div class="gift-list">${state.watchlist.filter(g=>matches(g)).map(g=>giftHTML(g,true)).join('')||'<p class="empty">No matching items. Add something you’re watching.</p>'}</div></section>`}
 else{const groups=[...state.recipients,{id:null,name:'Up for grabs',budget:null}];$('cards').innerHTML=groups.map(r=>{const gifts=state.gifts.filter(g=>r.id===null?!g.recipientIds.length:g.recipientIds.includes(r.id)),shown=gifts.filter(g=>matches(g,r.name)),t=totals(gifts,r.id);if((query||filter!=='all')&&!shown.length)return '';return `<section class="recipient ${r.id===null?'wide':''}"><div class="recipient-head"><span class="avatar" aria-hidden="true">${r.id===null?'✧':esc(r.name.charAt(0).toUpperCase())}</span><div><h3>${esc(r.name)}</h3><small>${gifts.length} gift${gifts.length===1?'':'s'} · ${gifts.filter(bought).length} purchased</small></div>${r.id!==null?`<button data-person="${esc(r.id)}" aria-label="Edit ${esc(r.name)} recipient">Edit person</button>`:''}</div><div class="gift-list">${shown.map(g=>giftHTML(g,false,r.id)).join('')||'<p class="empty">A little magic starts with an idea. Add their first gift.</p>'}</div><div class="recipient-foot"><span>${money(t.spent)} known spend${t.unknown?` · ${t.unknown} price${t.unknown===1?'':'s'} unknown`:''}${r.id!==null?`<br>${r.budget===null?'Budget not set':`${money(r.budget)} budget · ${money(Math.max(0,r.budget-t.spent))} remaining${t.spent>r.budget?' · over budget':''}`}`:''}</span><button data-add-for="${esc(r.id??'')}">＋ Add gift</button></div></section>`}).join('')||'<p class="empty wide">No matches. Try another search or status.</p>'}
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
 $('fields').innerHTML=(linkMode?urlField+`<button type="button" id="screenshot-entry" class="manual-entry">Add from a screenshot</button><p class="help">For TikTok Shop and stores that block the lookup. You can also paste a screenshot here (⌘V). The image is read on this device and isn’t saved.</p><button type="button" id="manual-entry" class="manual-entry">Enter details manually</button><div id="more-fields" hidden>`:'')+input('Gift name','name',g.name,'text','required maxlength="200"')+(!personal?`<fieldset class="recipient-picks"><legend>For</legend>${state.recipients.map(r=>`<label class="pick"><input type="checkbox" name="recipientIds" value="${esc(r.id)}" ${g.recipientIds.includes(r.id)?'checked':''}>${esc(r.name)}</label>`).join('')}<p class="help">Pick more than one to share a gift; its price is split evenly. Leave all unchecked for Up for grabs.</p></fieldset>`:'')+`<div class="field-row"><label>Status<select name="status">${statuses.map(s=>`<option ${s===g.status?'selected':''}>${s}</option>`).join('')}</select></label>${input('Store','store',g.store,'text','maxlength="200"')}</div><div class="field-row">${input('Paid price ($, blank = unknown)','paid',g.paid,'number','min="0" max="1000000000" step="0.01"')}${input('Target price ($)','target',g.target,'number','min="0" max="1000000000" step="0.01"')}</div>`+(linkMode?'':urlField)+input('Product image link (optional)','imageUrl',g.imageUrl,'url','maxlength="2000"')+input('Icon / emoji','icon',g.icon,'text','maxlength="20"')+`<label>Notes<textarea name="notes" rows="3" maxlength="4000">${esc(g.notes)}</textarea></label>`+(linkMode?'</div>':'');}
 $('edit-form').classList.toggle('link-only',kind!=='recipient'&&linkMode);
 $('editor').showModal();
 const fetchButton=$('fetch-product');
 if(fetchButton)fetchButton.onclick=fetchProductDetails;
 const manual=$('manual-entry');
 if(manual)manual.onclick=()=>showAllFields();
 const shot=$('screenshot-entry');
 if(shot)shot.onclick=()=>$('screenshot-file').click();
}

const lookupFields=[
 ['name','Product name'],['store','Store'],['price','Listed price'],
 ['currency','Currency'],['imageUrl','Product image'],['url','Product link']
];
function showLookupFields(products={},pending=false){
 $('lookup-fields').innerHTML=lookupFields.map(([key,label])=>{
  const found=key==='currency'?products.price!=null&&Boolean(products.currency):
   key==='price'?typeof products.price==='number':Boolean(products[key]);
  const status=pending?'Checking':found?'Found':'Unavailable';
  return `<li><span>${label}</span><span class="lookup-badge" data-status="${status}">${status}</span></li>`;
 }).join('');
}
function resetLookup(){
 if(lookup)lookup.abort();
 lookup=null;
 $('lookup-tracker').hidden=true;
 $('lookup-finish').hidden=true;
 $('lookup-manual').hidden=true;
 $('lookup-screenshot').hidden=true;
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
 applyToForm(overrides);
 if(!$('edit-form').elements.name.value.trim()){showAllFields('Add a name, then save.');return}
 resetLookup();
 if(!await saveEditor(overrides))showAllFields();
};
$('review-details').onclick=()=>{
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
// Price: the first $x.xx. Name: the longest line that isn't a price, rating, "sold" count, button label or OCR noise.
const OCR_LABELS=/\b(add to cart|buy now|buy with|shop now|visit shop|follow|chat|message|share|reviews?|ratings?|description|specifications|details|overview|shipping|delivery|returns?|coupons?|vouchers?|you may also like|recommended|select|options?|quantity|cart|home|search)\b/i;
function parseScreenshotText(text){
 const raw=String(text||''),AMOUNT=/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/;
 // OCR often drops the point in small text ("$15.12" → "$1512"): when other amounts have cents, a 3+ digit amount without them is read as cents.
 const withCents=/\$\s?\d[\d,]*\.\d{2}(?!\d)/.test(raw);
 const amount=m=>!m?null:m[2]?Number(m[1].replace(/,/g,'')+'.'+m[2]):withCents&&!m[1].includes(',')&&m[1].length>=3?Number(m[1])/100:Number(m[1].replace(/,/g,''));
 const price=amount(raw.match(AMOUNT));
 const lines=raw.split(/\r?\n/).map(line=>line.replace(/\s+/g,' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})\]”"']+$/gu,'').trim());
 const ok=line=>{
  if(line.length<4||/[$€£]\s?\d/.test(line)||/\d[\d.,]*\s*[kKmM]?\+?\s*sold\b/i.test(line)||/[★☆]|^\d(\.\d)?\s*(\/\s*5|stars?\b|\()/i.test(line))return false;
  if(line.length<30&&OCR_LABELS.test(line))return false;
  return (line.match(/\p{L}/gu)||[]).length>=line.length*0.6&&/\p{L}{2,}\s+\p{L}{2,}/u.test(line);
 };
 // A wrapped title continues on the lines right below the longest one.
 let at=-1;lines.forEach((line,i)=>{if(ok(line)&&(at<0||line.length>lines[at].length))at=i});
 let name=at<0?'':lines[at];
 for(let i=at+1;at>=0&&i<lines.length&&ok(lines[i]);i++)name+=' '+lines[i];
 name=name.slice(0,200);
 // An order page also lists "Total $x" (with tax and shipping); "Subtotal" doesn't count.
 const total=amount(raw.match(new RegExp('(?<!sub)\\btotal\\b[^$\\n]{0,40}'+AMOUNT.source,'i')));
 const ok$=v=>Number.isFinite(v)&&v<=1e9?v:null;
 return {name,price:ok$(price),total:ok$(total)};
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
// Product photo: colourful, high-contrast tiles seed a region that grows through any textured tile; the largest squarish region wins.
function findPhotoBox({data,width,height}){
 const T=Math.max(6,Math.round(Math.max(width,height)/160)),cols=Math.ceil(width/T),rows=Math.ceil(height/T),kind=new Uint8Array(cols*rows);
 for(let ty=0;ty<rows;ty++)for(let tx=0;tx<cols;tx++){
  let n=0,sum=0,sq=0,chroma=0;
  for(let y=ty*T;y<Math.min(height,ty*T+T);y+=2)for(let x=tx*T;x<Math.min(width,tx*T+T);x+=2){const i=(y*width+x)*4,r=data[i],g=data[i+1],b=data[i+2],l=(r*299+g*587+b*114)/1000;n++;sum+=l;sq+=l*l;chroma+=Math.max(r,g,b)-Math.min(r,g,b)}
  const sd=Math.sqrt(Math.max(0,sq/n-(sum/n)**2));
  kind[ty*cols+tx]=sd>12&&chroma/n>24?2:sd>3?1:0;
 }
 const seen=new Uint8Array(kind.length),min=Math.max(48,Math.min(width,height)*0.04);let best=null;
 for(let start=0;start<kind.length;start++){
  if(kind[start]!==2||seen[start])continue;
  let x0=cols,y0=rows,x1=0,y1=0,seeds=0;const stack=[start];seen[start]=1;
  while(stack.length){const k=stack.pop(),x=k%cols,y=(k-x)/cols;if(kind[k]===2)seeds++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
   for(const [nx,ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]){const j=ny*cols+nx;if(nx>=0&&ny>=0&&nx<cols&&ny<rows&&kind[j]&&!seen[j]){seen[j]=1;stack.push(j)}}}
  const bx=x0*T,by=y0*T,w=Math.min(width,(x1+1)*T)-bx,h=Math.min(height,(y1+1)*T)-by;
  if(w<min||h<min||w/h>2||h/w>2||seeds<(x1-x0+1)*(y1-y0+1)*0.2)continue;
  if(!best||w*h>best.w*best.h)best={x:bx,y:by,w,h};
 }
 if(!best)return null;
 // Pull each edge in past plain rows/columns (the page around the photo).
 let {x,y,w,h}=best;
 const plain=(ax,ay,bx,by)=>{let n=0,s=0,q=0;for(let py=ay;py<=by;py++)for(let px=ax;px<=bx;px++){const i=(py*width+px)*4,l=(data[i]*299+data[i+1]*587+data[i+2]*114)/1000;n++;s+=l;q+=l*l}return q/n-(s/n)**2<9};
 while(h>1&&plain(x,y,x+w-1,y)){y++;h--}
 while(h>1&&plain(x,y+h-1,x+w-1,y+h-1))h--;
 while(w>1&&plain(x,y,x,y+h-1)){x++;w--}
 while(w>1&&plain(x+w-1,y,x+w-1,y+h-1))w--;
 return {x,y,w,h};
}
// Crops the photo to a ≤200px JPEG data URL that fits a Sheets cell, or ''.
function cropPhoto(canvas){
 const box=findPhotoBox(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height));
 if(!box)return '';
 const scale=Math.min(1,200/Math.max(box.w,box.h)),out=document.createElement('canvas');
 out.width=Math.max(1,Math.round(box.w*scale));out.height=Math.max(1,Math.round(box.h*scale));
 const ctx=out.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);ctx.drawImage(canvas,box.x,box.y,box.w,box.h,0,0,out.width,out.height);
 for(const quality of [0.8,0.6]){const url=out.toDataURL('image/jpeg',quality);if(validImage(url))return url}
 return '';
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
  const found=parseScreenshotText(result?.data?.text);
  let photo='';try{photo=canvas?cropPhoto(canvas):''}catch(error){console.warn('Screenshot photo crop failed',error)}
  // Outcome only: the screenshot's text can hold personal details, so it isn't logged.
  console.info('Screenshot read',{ms:Date.now()-started,bytes:file.size,scaled,confidence:result?.data?.confidence,chars:String(result?.data?.text||'').length,foundName:Boolean(found.name),foundPrice:found.price!=null,foundTotal:found.total!=null,photoChars:photo.length,current:isCurrent()});
  if(!isCurrent())return;
  if(!found.name&&found.price==null&&found.total==null)throw Error('Couldn’t find product text in that image. Try a clearer screenshot of the product page.');
  if(found.name)form.elements.name.value=found.name;
  if(found.price!=null)form.elements.target.value=found.price;
  if(photo&&!form.elements.imageUrl.value.trim())form.elements.imageUrl.value=photo;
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
$('add-person').onclick=()=>openEditor('recipient');$('add-gift').onclick=()=>openEditor(view==='personal'?'watchlist':'gifts');$('add-link').onclick=()=>openEditor(view==='personal'?'watchlist':'gifts',null,null,true);
$('cards').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-edit'))openEditor(b.dataset.personal==='true'?'watchlist':'gifts',b.dataset.edit);if(b.hasAttribute('data-person'))openEditor('recipient',b.dataset.person);if(b.hasAttribute('data-add-for'))openEditor('gifts',null,b.dataset.addFor||null)};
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
for(const id of ['close-settings','cancel-settings'])$(id).onclick=()=>{if(!signingIn)$('settings').close()};
$('settings').addEventListener('cancel',event=>{if(signingIn)event.preventDefault()});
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
   scope:'openid https://www.googleapis.com/auth/spreadsheets',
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
     if(!current.sheetId){
      const created=await sheets(current,'',{
       method:'POST',
       body:JSON.stringify({properties:{title:'Santa’s Workshop'},sheets:[{properties:{title:'SantaWorkshop'}}]})
      });
      current.sheetId=created.spreadsheetId;
     }
     const remote=await readRemote(current);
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

// Add editor: Google Drive's narrowest scope (files this app created), asked for only when needed.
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
 if(!response.ok)throw Error(body.error?.message||'Google could not access this workbook.');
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
window.addEventListener('pagehide',()=>{signingIn=false;lock();$('settings').close();notice('')});
render();
