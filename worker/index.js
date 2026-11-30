// Staged snapshot of holoo-apex-api (Holo Accounting • Billion.co). Production deployment is intentionally separate.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
const DEFAULT_ORIGINS=["https://mehranbakhtarani-gif.github.io"];
const allowedOriginsFor=env=>{const set=new Set(DEFAULT_ORIGINS);const extra=String(env?.ALLOWED_ORIGINS||"").split(",").map(s=>s.trim()).filter(s=>/^https?:\/\//i.test(s));for(const o of extra)set.add(o.replace(/\/+$/,""));return set};
const corsHeaders=(origin,allowed)=>{const h={"vary":"Origin"};if(origin&&allowed.has(origin)){h["access-control-allow-origin"]=origin;h["access-control-allow-credentials"]="true"}return h};
const out=(d,s=200,o="",allowed=new Set(DEFAULT_ORIGINS))=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json; charset=utf-8",...corsHeaders(o,allowed),"cache-control":"no-store"}});
const AUTH_RATE_WINDOW_MS=15*60*1000,AUTH_RATE_MAX=10;
const authAttempts=new Map();
const checkAuthRateLimit=key=>{const now=Date.now(),rec=authAttempts.get(key);if(!rec||now>rec.resetAt){authAttempts.set(key,{count:1,resetAt:now+AUTH_RATE_WINDOW_MS});if(authAttempts.size>500){const first=authAttempts.keys().next().value;if(first)authAttempts.delete(first)}return true}if(rec.count>=AUTH_RATE_MAX)return false;rec.count+=1;return true};
const validWid=v=>typeof v==="string"&&/^[a-zA-Z0-9_-]{3,48}$/.test(v);
const sbHeaders=(cfg,extra={})=>{const h={apikey:cfg.key,"content-type":"application/json",...extra};if(!cfg.key.startsWith("sb_secret_"))h.authorization="Bearer "+cfg.key;return h};
const checkPersistentAuthRateLimit=async(cfg,key)=>{if(cfg){try{const r=await fetch(cfg.base+"/rest/v1/rpc/holoo_check_and_increment_rate_limit",{method:"POST",headers:sbHeaders(cfg),body:JSON.stringify({p_rate_key:key,p_max_attempts:AUTH_RATE_MAX,p_window_seconds:Math.floor(AUTH_RATE_WINDOW_MS/1000)}),signal:AbortSignal.timeout(4000)});if(r.ok){const d=await r.json().catch(()=>null);if(d&&typeof d.allowed==="boolean")return d.allowed}}catch{}}return checkAuthRateLimit(key)};
const safeStrEq=(a,b)=>{const ba=Buffer.from(String(a||""),"utf8"),bb=Buffer.from(String(b||""),"utf8");return ba.length>0&&ba.length===bb.length&&timingSafeEqual(ba,bb)};
const sessionSigningKeyFor=env=>{const explicit=String(env?.SESSION_SIGNING_SECRET||"").trim();if(explicit.length>=16)return explicit;const svc=String(env?.SUPABASE_SERVICE_ROLE_KEY||"").trim();return svc?createHash("sha256").update("holoo-session-signing-v2:"+svc).digest("hex"):""};
const signDeviceToken=(payloadObj,env)=>{const secret=sessionSigningKeyFor(env);if(!secret)throw Error("SESSION_SECRET_MISSING");const payload=Buffer.from(JSON.stringify(payloadObj),"utf8").toString("base64url");const sig=createHmac("sha256",secret).update("sbd2."+payload).digest("base64url");return "sbd2."+payload+"."+sig};
const SESSION_UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sbBase=env=>{const u=String(env.SUPABASE_URL||"").trim(),key=String(env.SUPABASE_SERVICE_ROLE_KEY||"").trim();try{const p=new URL(u);if(p.protocol!=="https:"||!p.hostname.endsWith(".supabase.co")||!key)return null;return{base:p.origin,key,table:/^[a-z][a-z0-9_]{2,60}$/.test(String(env.SUPABASE_TABLE_NAME||""))?String(env.SUPABASE_TABLE_NAME):"holoo_apex_workspaces"}}catch{return null}};
const verifyDeviceToken=async(token,env)=>{try{if(typeof token!=="string"||!token.startsWith("sbd2.")||token.length>2048)return null;const parts=token.split(".");if(parts.length!==3)return null;const secret=sessionSigningKeyFor(env);if(!secret)return null;const expectedSig=createHmac("sha256",secret).update("sbd2."+parts[1]).digest("base64url");if(!safeStrEq(parts[2],expectedSig))return null;const d=JSON.parse(Buffer.from(parts[1],"base64url").toString("utf8"));const labels=["مهران","احسان","مغازه"];if(d.v!==2||!validWid(d.wid)||!labels.includes(d.label)||!Number.isFinite(d.exp)||Date.now()>d.exp)return null;if(typeof d.iat!=="number"||d.iat>Date.now()+60000)return null;const sessionId=typeof d.sid==="string"&&SESSION_UUID_RE.test(d.sid)?d.sid:null;const deviceId=typeof d.did==="string"&&/^[A-Za-z0-9_-]{6,64}$/.test(d.did)?d.did:null;if(!sessionId||!deviceId)return null;const cfg=sbBase(env);if(!cfg)return null;const tokenHash=createHash("sha256").update(token).digest("hex");const sessQ=new URLSearchParams({session_id:"eq."+sessionId,workspace_id:"eq."+d.wid,device_id:"eq."+deviceId,select:"session_id,token_hash,revoked_at,expires_at",limit:"1"});const devQ=new URLSearchParams({workspace_id:"eq."+d.wid,device_id:"eq."+deviceId,select:"status",limit:"1"});const [sessResp,devResp]=await Promise.all([fetch(cfg.base+"/rest/v1/holoo_apex_device_sessions?"+sessQ,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(4500)}),fetch(cfg.base+"/rest/v1/holoo_apex_trusted_devices?"+devQ,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(4500)})]);if(!sessResp.ok||!devResp.ok)return null;const sessRows=await sessResp.json().catch(()=>[]);const devRows=await devResp.json().catch(()=>[]);const sess=Array.isArray(sessRows)?sessRows[0]:null;const dev=Array.isArray(devRows)?devRows[0]:null;if(!sess||sess.revoked_at)return null;const dbExp=Date.parse(String(sess.expires_at||""));if(!Number.isFinite(dbExp)||dbExp<=Date.now())return null;if(!safeStrEq(sess.token_hash||"",tokenHash))return null;if(!dev||dev.status!=="active")return null;return{uid:"sbw_"+d.wid,workspaceId:d.wid,sessionId,email:d.label+"@device.holoo.local",authSource:"supabase_device",deviceId,deviceLabel:d.label,role:"admin"}}catch{return null}};
const validateVoucherLinesCheck=payload=>{if(!payload||typeof payload!=="object"||!Array.isArray(payload.lines)||payload.lines.length<2)return{error:"قفل توازن مالی: هر سند حسابداری باید حداقل ۲ آرتیکل معتبر داشته باشد.",code:"UNBALANCED_VOUCHER_REJECTED"};let td=0n,tc=0n;for(const l of payload.lines){const dn=Number(l?.debit??0),cn=Number(l?.credit??0);if(!Number.isFinite(dn)||!Number.isFinite(cn)||dn<0||cn<0)return{error:"قفل توازن مالی: مبلغ منفی یا نامعتبر در آرتیکل سند مجاز نیست.",code:"UNBALANCED_VOUCHER_REJECTED"};if(!Number.isSafeInteger(dn)||!Number.isSafeInteger(cn))return{error:"قفل توازن مالی: مبالغ سند باید عدد صحیح ریالی (بدون اعشار) باشند.",code:"NON_INTEGER_RIAL_REJECTED"};const d=BigInt(dn),c=BigInt(cn);if(d===0n&&c===0n)return{error:"قفل توازن مالی: ردیف با مبلغ صفر مجاز نیست.",code:"UNBALANCED_VOUCHER_REJECTED"};if(d>0n&&c>0n)return{error:"قفل توازن مالی: ردیف دوطرفه (بدهکار و بستانکار همزمان) مجاز نیست.",code:"UNBALANCED_VOUCHER_REJECTED"};td+=d;tc+=c}if(td<=0n||td!==tc)return{error:`قفل توازن مالی: سند نامتراز است (بدهکار: ${td}، بستانکار: ${tc}).`,code:"UNBALANCED_VOUCHER_REJECTED"};return null};
const VALID_INVOICE_TYPES=new Set(["sale","purchase","proforma","sale_return","purchase_return","waste"]);
const validateAccountingRecordPayload=(col,payload)=>{if(col==="vouchers"){return validateVoucherLinesCheck(payload)}if(col==="products"){const nm=typeof payload.name==="string"?payload.name.trim():"";const bp=Number(payload.buyPrice??0),sp=Number(payload.sellPrice??0),st=Number(payload.stock??0),ms=Number(payload.reorderPoint??payload.minStock??0);if(!nm||nm.length>200)return{error:"اعتبارسنجی انبار: نام کالا معتبر نیست.",code:"INVALID_INVENTORY_RECORD"};if(!Number.isFinite(bp)||bp<0||!Number.isFinite(sp)||sp<0)return{error:"اعتبارسنجی انبار: قیمت خرید یا فروش نمی‌تواند منفی یا نامعتبر باشد.",code:"INVALID_INVENTORY_RECORD"};if(!Number.isFinite(st)||!Number.isFinite(ms)||ms<0)return{error:"اعتبارسنجی انبار: مقدار موجودی یا حداقل موجودی نامعتبر است.",code:"INVALID_INVENTORY_RECORD"};if(payload.inventoryValueIrr!==undefined){const iv=Number(payload.inventoryValueIrr);if(!Number.isFinite(iv)||iv<0)return{error:"اعتبارسنجی انبار: ارزش ریالی موجودی نمی‌تواند منفی یا نامعتبر باشد.",code:"INVALID_INVENTORY_RECORD"}}if(payload.costLayers!==undefined){if(!Array.isArray(payload.costLayers))return{error:"اعتبارسنجی انبار: ساختار لایه‌های بهای تمام‌شده نامعتبر است.",code:"INVALID_INVENTORY_RECORD"};let sumQ=0,sumV=0;for(const ly of payload.costLayers){const rq=Number(ly?.remainingQty??0),uc=Number(ly?.unitCostIrr??0);if(!Number.isFinite(rq)||rq<0||!Number.isFinite(uc)||uc<0)return{error:"اعتبارسنجی انبار: مقدار یا بهای لایه قیمت‌گذاری نامعتبر است.",code:"INVALID_INVENTORY_RECORD"};const lt=ly?.totalCostIrr!==undefined?Number(ly.totalCostIrr):Math.round(rq*uc);if(!Number.isFinite(lt)||lt<0)return{error:"اعتبارسنجی انبار: مبلغ کل لایه قیمت‌گذاری نامعتبر است.",code:"INVALID_INVENTORY_RECORD"};sumQ+=rq;sumV+=lt}if(st>=0&&Math.abs(st-sumQ)>0.001)return{error:`اعتبارسنجی انبار: موجودی کالا (${st}) با مجموع لایه‌های بهای تمام‌شده (${sumQ}) تطابق ندارد.`,code:"INVALID_INVENTORY_RECORD"};if(payload.inventoryValueIrr!==undefined&&st>=0){const iv=Number(payload.inventoryValueIrr),tol=Math.max(1,payload.costLayers.length);if(Math.abs(iv-sumV)>tol)return{error:"اعتبارسنجی انبار: ارزش ریالی موجودی با جمع لایه‌های بهای تمام‌شده تطابق ندارد.",code:"INVALID_INVENTORY_RECORD"}}}return null}if(col==="invoices"){const tp=String(payload.invoiceType||""),its=payload.items,hasGrand=payload.grandTotal!==undefined&&payload.grandTotal!==null,tot=hasGrand?Number(payload.grandTotal):Number(payload.totalAmount??0),disc=Number(payload.discount??0),hasSub=payload.subtotal!==undefined&&payload.subtotal!==null,subField=hasSub?Number(payload.subtotal):0,hasVat=payload.vatAmount!==undefined&&payload.vatAmount!==null,vatField=hasVat?Number(payload.vatAmount):0;if(!VALID_INVOICE_TYPES.has(tp))return{error:"اعتبارسنجی فاکتور: نوع فاکتور مجاز نیست.",code:"INVALID_INVOICE_RECORD"};if(!Array.isArray(its)||its.length<1||its.length>500)return{error:"اعتبارسنجی فاکتور: فاکتور باید حداقل یک ردیف کالای معتبر داشته باشد.",code:"INVALID_INVOICE_RECORD"};let calcSub=0,calcVat=0,anyVat=false;for(const it of its){const q=Number(it?.quantity??it?.qty??0),up=Number(it?.unitPrice??0),idisc=Number(it?.discount??0),ivat=Number(it?.vatAmount??0);if(it?.vatAmount!==undefined)anyVat=true;if(!Number.isFinite(q)||q<=0||!Number.isFinite(up)||up<0||!Number.isFinite(idisc)||idisc<0||!Number.isFinite(ivat)||ivat<0)return{error:"اعتبارسنجی فاکتور: تعداد باید بزرگ‌تر از صفر و قیمت، تخفیف و مالیات ردیف غیرمنفی باشد.",code:"INVALID_INVOICE_RECORD"};const gross=Math.round(q*up);if(idisc>gross+1)return{error:"اعتبارسنجی فاکتور: تخفیف ردیف نمی‌تواند از مبلغ ناخالص ردیف بیشتر باشد.",code:"INVALID_INVOICE_RECORD"};const net=gross-idisc;if(it?.lineTotal!==undefined&&it?.lineTotal!==null){const lt=Number(it.lineTotal);if(!Number.isFinite(lt)||lt<0)return{error:"اعتبارسنجی فاکتور: جمع ردیف فاکتور نامعتبر است.",code:"INVALID_INVOICE_RECORD"};const ltol=Math.max(2,Math.round(q*0.01));if(Math.abs(lt-(net+ivat))>ltol&&Math.abs(lt-net)>ltol)return{error:"اعتبارسنجی فاکتور: مبلغ ردیف با حاصل‌ضرب مقدار، فی، تخفیف و مالیات تطابق ندارد.",code:"INVALID_INVOICE_RECORD"}}calcSub+=gross;calcVat+=ivat}if(!Number.isFinite(disc)||disc<0||!Number.isFinite(tot)||tot<0||(hasSub&&(!Number.isFinite(subField)||subField<0))||(hasVat&&(!Number.isFinite(vatField)||vatField<0)))return{error:"اعتبارسنجی فاکتور: جمع کل، تخفیف یا مالیات فاکتور نامعتبر است.",code:"INVALID_INVOICE_RECORD"};if(hasSub&&Math.abs(subField-calcSub)>Math.max(1,its.length))return{error:"اعتبارسنجی فاکتور: جمع جزء فاکتور با مجموع اقلام تطابق ندارد.",code:"INVALID_INVOICE_RECORD"};if(hasVat&&anyVat&&Math.abs(vatField-calcVat)>Math.max(1,its.length))return{error:"اعتبارسنجی فاکتور: جمع مالیات فاکتور با مالیات اقلام تطابق ندارد.",code:"INVALID_INVOICE_RECORD"};if(hasGrand||hasSub){const effSub=hasSub?subField:calcSub,effVat=hasVat?vatField:calcVat,expGrand=Math.max(0,effSub-disc+effVat);if(Math.abs(tot-expGrand)>Math.max(1,its.length))return{error:`اعتبارسنجی فاکتور: جمع کل فاکتور (${tot}) با (جمع جزء - تخفیف + مالیات = ${expGrand}) تطابق ندارد.`,code:"INVALID_INVOICE_RECORD"}}if(payload.paidCash!==undefined||payload.paidBank!==undefined||payload.paidCheque!==undefined||payload.creditAmount!==undefined){const pc=Number(payload.paidCash??0),pb=Number(payload.paidBank??0),pq=Number(payload.paidCheque??0),pr=Number(payload.creditAmount??0);if(!Number.isFinite(pc)||pc<0||!Number.isFinite(pb)||pb<0||!Number.isFinite(pq)||pq<0||!Number.isFinite(pr)||pr<0)return{error:"اعتبارسنجی فاکتور: مقادیر تسویه نقدی/بانکی/چک/نسیه نامعتبر است.",code:"INVALID_INVOICE_RECORD"};if(Math.abs(pc+pb+pq+pr-tot)>Math.max(1,its.length))return{error:"اعتبارسنجی فاکتور: مجموع مبالغ تسویه (نقد، بانک، چک، نسیه) با جمع کل فاکتور برابر نیست.",code:"INVALID_INVOICE_RECORD"}}return null}return null};
const n=v=>{if(typeof v==="number"&&Number.isFinite(v))return v;if(typeof v!=="string")return 0;const p="۰۱۲۳۴۵۶۷۸۹",a="٠١٢٣٤٥٦٧٨٩";let s="";for(const c of v){let x=p.indexOf(c),y=a.indexOf(c);s+=x>=0?x:y>=0?y:c}let z=Number(s.replace(/[^0-9.-]/g,""));return Number.isFinite(z)?z:0};
async function rates(){const specs=[["USD","price_dollar_rl","دلار آمریکا","$"],["EUR","price_eur","یورو اروپا","€"],["AED","price_aed","درهم امارات","د.إ"],["CNY","price_cny","یوان چین","¥"]],items=[];try{const r=await fetch("https://call1.tgju.org/ajax.json",{headers:{"User-Agent":"Mozilla/5.0 (compatible; HolooApexERP/1.0)"},signal:AbortSignal.timeout(6000)});if(r.ok){const cur=(await r.json())?.current||{};for(const [code,key,name,symbol] of specs){const v=cur[key];if(!v)continue;const priceIrr=Math.round(n(v.p));if(priceIrr<=0)continue;const dt=String(v.dt||"").toLowerCase(),direction=dt==="high"?"up":dt==="low"?"down":"flat",d=Math.round(n(v.d)),p=Math.abs(n(v.dp));items.push({code,name,symbol,priceIrr,highIrr:Math.round(n(v.h))||undefined,lowIrr:Math.round(n(v.l))||undefined,changeIrr:direction==="down"?-Math.abs(d):Math.abs(d),changePercent:direction==="down"?-p:p,direction,updatedTime:String(v.t||v.ts||"")})}}}catch{}if(items.length<4){try{const r=await fetch("https://alanchand.com/currencies-price",{headers:{"User-Agent":"Mozilla/5.0 (compatible; HolooApexERP/1.0)"},signal:AbortSignal.timeout(6000)});if(r.ok){const html=await r.text(),existing=new Set(items.map(x=>x.code)),fallback=[["USD","usd","دلار آمریکا","$"],["EUR","eur","یورو اروپا","€"],["AED","aed","درهم امارات","د.إ"],["CNY","cny","یوان چین","¥"]];for(const [code,slug,name,symbol] of fallback){if(existing.has(code))continue;const idx=html.indexOf("currencies-price/"+slug);if(idx<0)continue;const chunk=html.slice(idx,idx+700).replace(/<[^>]+>/g," ").replace(/\s+/g," "),m=chunk.match(/([۰-۹0-9]{2,3}[,،][۰-۹0-9]{3})/);if(m){const toman=n(m[1]);if(toman>1000)items.push({code,name,symbol,priceIrr:Math.round(toman*10),changeIrr:0,changePercent:0,direction:"flat",updatedTime:new Date().toLocaleTimeString("fa-IR",{hour:"2-digit",minute:"2-digit"})})}}}}catch{}}if(!items.length)throw Error("no rates");return{fetchedAt:Date.now(),source:"بازار آزاد تهران (همگام با chand.app)",sourceUrl:"https://chand.app/",items}}
const publicOut=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json; charset=utf-8","access-control-allow-origin":"*","cache-control":"no-store"}});
export default{async fetch(req,env,ctx){const u=new URL(req.url),origin=req.headers.get("Origin")||"",allowedSet=allowedOriginsFor(env),allow=allowedSet.has(origin)?origin:"";const reply=(d,s=200)=>out(d,s,allow,allowedSet);const isPublicRead=(u.pathname==="/api/health"||u.pathname==="/api/live-fx")&&(req.method==="GET"||req.method==="OPTIONS");if(isPublicRead&&req.method==="OPTIONS")return new Response(null,{status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"GET,OPTIONS","access-control-allow-headers":"Content-Type"}});if(u.pathname==="/api/health"&&req.method==="GET")return publicOut({status:"ok",service:"holoo-apex-cloudflare-worker",timestamp:new Date().toISOString()},200);if(u.pathname==="/api/live-fx"&&req.method==="GET"){const cache=caches.default,key=new Request(new URL("/_cache/live-fx",req.url));if(u.searchParams.get("refresh")!=="1"){const hit=await cache.match(key);if(hit)return publicOut({...await hit.json(),cached:true},200)}try{const data=await rates();ctx.waitUntil(cache.put(key,new Response(JSON.stringify(data),{headers:{"content-type":"application/json","cache-control":"public, max-age=60"}})));return publicOut({...data,cached:false},200)}catch{const hit=await cache.match(key);if(hit)return publicOut({...await hit.json(),cached:true,stale:true},200);return publicOut({error:"امکان دریافت لحظه‌ای نرخ ارز از سرور منبع وجود ندارد.",items:[]},502)}}if(origin&&!allow)return out({error:"Origin not allowed",code:"CORS_ORIGIN_DENIED"},403,"",allowedSet);if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{...corsHeaders(origin,allowedSet),"access-control-allow-methods":"GET,POST,DELETE,OPTIONS","access-control-allow-headers":"Content-Type, Authorization, X-Requested-With"}});
if(u.pathname==="/api/supabase/status" && req.method==="GET"){
 const base=String(env.SUPABASE_URL||"").replace(/\/$/,"");
 const key=String(env.SUPABASE_SERVICE_ROLE_KEY||"");
 if(!base||!key)return reply({configured:false,connected:false,tableReady:false,projectRef:null,tableName:"holoo_apex_workspaces",latencyMs:null,errorCode:"NOT_CONFIGURED"},200,allow);
 let projectRef=null; try{projectRef=new URL(base).hostname.split(".")[0]}catch{}
 const t=Date.now();
 try{
  const r=await fetch(base+"/rest/v1/holoo_apex_workspaces?select=owner_id&limit=1",{headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(7000)});
  const latencyMs=Math.max(1,Date.now()-t);
  if(r.ok)return reply({configured:true,connected:true,tableReady:true,keyRole:"service_role_or_secret",projectRef,tableName:"holoo_apex_workspaces",latencyMs,errorCode:null},200,allow);
  if(r.status===404||r.status===400)return reply({configured:true,connected:true,tableReady:false,projectRef,tableName:"holoo_apex_workspaces",latencyMs,errorCode:"TABLE_MISSING"},200,allow);
  return reply({configured:true,connected:false,tableReady:false,projectRef,tableName:"holoo_apex_workspaces",latencyMs,errorCode:r.status===401||r.status===403?"AUTH_FAILED":"HTTP_"+r.status},200,allow);
 }catch{return reply({configured:true,connected:false,tableReady:false,projectRef,tableName:"holoo_apex_workspaces",latencyMs:null,errorCode:"NETWORK_UNREACHABLE"},200,allow)}
}
if(u.pathname==="/api/supabase/test" && req.method==="POST"){
 if(req.headers.get("x-requested-with")!=="HolooApex")return reply({ok:false,error:"درخواست تست اتصال نامعتبر است (محافظ CSRF).",code:"CSRF_DENIED"},403);
 const started=Date.now(),base=String(env.SUPABASE_URL||"").replace(/\/$/,""),key=String(env.SUPABASE_SERVICE_ROLE_KEY||"");
 const checks=[];
 if(!base||!key)return reply({ok:false,testedAt:new Date().toISOString(),totalLatencyMs:1,projectRef:null,serverRevision:0,backupCount:0,authSource:"disconnected",checks:[{id:"supabase_env",title:"تنظیمات اتصال Supabase",ok:false,latencyMs:1,detail:"متغیرهای Worker تنظیم نشده‌اند."}],error:"تنظیمات Supabase در Worker کامل نیست."},503);
 let projectRef=null;try{projectRef=new URL(base).hostname.split(".")[0]}catch{}
 const t=Date.now();
 try{
  const r=await fetch(base+"/rest/v1/holoo_apex_workspaces?select=owner_id&limit=1",{headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(7000)});
  const latency=Math.max(1,Date.now()-t),ok=r.ok;
  checks.push({id:"worker_env",title:"تنظیمات امن Cloudflare Worker",ok:true,latencyMs:1,detail:"هر دو متغیر اتصال در محیط Worker در دسترس هستند."});
  checks.push({id:"supabase_network",title:"ارتباط با Supabase REST API",ok:r.status!==401&&r.status!==403,latencyMs:latency,detail:ok?"پاسخ معتبر از Supabase دریافت شد.":r.status===404||r.status===400?"ارتباط برقرار است، اما جدول موردنیاز پیدا نشد.":"پاسخ HTTP "+r.status+" از Supabase."});
  const tableReady=ok;
  checks.push({id:"supabase_table",title:"جدول holoo_apex_workspaces",ok:tableReady,latencyMs:latency,detail:tableReady?"جدول قابل خواندن است.":"ساختار جدول یا دسترسی آن نیاز به بررسی دارد."});
  return reply({ok:checks.every(x=>x.ok),testedAt:new Date().toISOString(),totalLatencyMs:Math.max(1,Date.now()-started),projectRef,serverRevision:0,backupCount:0,authSource:"disconnected",keyRole:"service_role_or_secret",networkReachable:r.status!==401&&r.status!==403,rlsWriteReady:false,checks,remediations:tableReady?[]:[{id:"table_or_permissions",severity:"critical",title:"جدول یا مجوزهای Supabase آماده نیست",summary:"جدول holoo_apex_workspaces باید در پروژه وجود داشته باشد و کلید Worker اجازه دسترسی داشته باشد.",steps:["وجود جدول holoo_apex_workspaces را در Supabase بررسی کنید.","ساختار ستون owner_id را بررسی کنید."]}]},200);
 }catch(e){checks.push({id:"supabase_network",title:"ارتباط با Supabase REST API",ok:false,latencyMs:Math.max(1,Date.now()-t),detail:"ارتباط شبکه برقرار نشد."});return reply({ok:false,testedAt:new Date().toISOString(),totalLatencyMs:Math.max(1,Date.now()-started),projectRef,serverRevision:0,backupCount:0,authSource:"disconnected",networkReachable:false,rlsWriteReady:false,checks,error:"ارتباط با Supabase برقرار نشد."},502)}
}

const SESSION_TTL=30*24*60*60*1000,SESSION_COOKIE="holoo_sb_session";
const readJson=async req=>{const len=Number(req.headers.get("content-length")||0);if(len>16384)throw Error("BODY_TOO_LARGE");return await req.json()};
const cookieToken=req=>{const raw=req.headers.get("cookie")||"";for(const part of raw.split(";")){const i=part.indexOf("=");if(i>0&&part.slice(0,i).trim()===SESSION_COOKIE){try{return decodeURIComponent(part.slice(i+1).trim())}catch{return part.slice(i+1).trim()}}}return null};
const actorFor=async(req,env)=>{const h=req.headers.get("authorization")||"";const bearer=h.startsWith("Bearer ")?h.slice(7).trim():null;const token=bearer||cookieToken(req)||"";return await verifyDeviceToken(token,env)};
const cookieHeader=token=>SESSION_COOKIE+"="+encodeURIComponent(token)+"; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=None; Partitioned";
const writeSecurityAudit=async(cfg,ownerId,deviceId,deviceLabel,action,outcome,details)=>{if(!cfg)return;try{await fetch(cfg.base+"/rest/v1/"+String(env.SUPABASE_AUDIT_TABLE_NAME||"holoo_apex_audit_log"),{method:"POST",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),body:JSON.stringify({owner_id:ownerId,device_id:String(deviceId||"").slice(0,64),device_label:String(deviceLabel||"").slice(0,80),action,conflict_policy:"last_write_wins",client_revision:0,server_revision:0,outcome,details:String(details||"").slice(0,300)}),signal:AbortSignal.timeout(4000)})}catch{}};
async function authRoutes(req,u,env,allow,reply){
 const path=u.pathname,method=req.method;
 if(path==="/api/supabase/auth/device/login"&&method==="POST"){
  if(req.headers.get("x-requested-with")!=="HolooApex")return reply({error:"درخواست ورود دستگاه نامعتبر است.",code:"CSRF_DENIED"},403);
  let body;try{body=await readJson(req)}catch{return reply({error:"بدنه درخواست نامعتبر است."},400)}
  const wid=String(body?.workspaceId||"atlasris_main").trim(),label=String(body?.deviceLabel||"").trim(),rawDeviceInstanceId=String(body?.deviceInstanceId||"").trim(),deviceSecret=String(body?.deviceSecret||"").trim(),enrollmentCode=String(body?.enrollmentCode||"").trim(),labels=["مهران","احسان","مغازه"];
  if(!validWid(wid)||!labels.includes(label)||!/^[A-Za-z0-9_-]{6,64}$/.test(rawDeviceInstanceId))return reply({error:"نام دستگاه، شناسه یکتای دستگاه یا فضای کاری معتبر نیست.",code:"INVALID_DEVICE_LOGIN"},400);
  if(deviceSecret.length<24||deviceSecret.length>256)return reply({error:"کلید اعتماد دستگاه معتبر نیست؛ لطفاً دستگاه را مجدداً ثبت امن کنید.",code:"DEVICE_SECRET_REQUIRED"},400);
  const cfg=sbBase(env);if(!cfg)return reply({error:"Supabase در تنظیمات Worker پیکربندی نشده است.",code:"NOT_CONFIGURED"},503);
  const ip=req.headers.get("cf-connecting-ip")||req.headers.get("x-forwarded-for")||"unknown";
  const rateAllowed=await checkPersistentAuthRateLimit(cfg,`device-login:${ip}:${wid}:${label}`);
  if(!rateAllowed){await writeSecurityAudit(cfg,"sbw_"+wid,rawDeviceInstanceId,label,"device_login","rate_limited","Rate limit exceeded from "+ip);return reply({error:"تعداد تلاش‌های ورود بیش از حد مجاز است. لطفاً ۱۵ دقیقه دیگر تلاش کنید.",code:"RATE_LIMITED"},429)}
  const secretHash=createHash("sha256").update(wid+":"+rawDeviceInstanceId+":"+deviceSecret).digest("hex");
  const nowIso=new Date().toISOString();
  try{
   const devQ=new URLSearchParams({workspace_id:"eq."+wid,device_id:"eq."+rawDeviceInstanceId,select:"device_id,device_label,device_secret_hash,status",limit:"1"});
   const devResp=await fetch(cfg.base+"/rest/v1/holoo_apex_trusted_devices?"+devQ,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(5000)});
   if(!devResp.ok)return reply({error:"پایگاه داده دستگاه‌های مجاز در دسترس نیست؛ ورود مسدود شد.",code:"TRUSTED_DEVICE_STORE_UNAVAILABLE"},503);
   const rows=await devResp.json().catch(()=>[]);
   const existing=Array.isArray(rows)?rows[0]:null;
   if(existing){
    if(existing.status==="revoked"){await writeSecurityAudit(cfg,"sbw_"+wid,rawDeviceInstanceId,label,"device_login","revoked_device_blocked","Blocked revoked device");return reply({error:"دسترسی این دستگاه لغو شده است.",code:"DEVICE_REVOKED"},403)}
    if(!safeStrEq(existing.device_secret_hash,secretHash)){await writeSecurityAudit(cfg,"sbw_"+wid,rawDeviceInstanceId,label,"device_login","device_spoofing_blocked","Device secret hash mismatch");return reply({error:"هویت رمزنگاری‌شده این دستگاه تطابق ندارد (جعل هویت مسدود شد).",code:"DEVICE_SPOOFING_BLOCKED"},403)}
    await fetch(cfg.base+"/rest/v1/holoo_apex_trusted_devices?workspace_id=eq."+encodeURIComponent(wid)+"&device_id=eq."+encodeURIComponent(rawDeviceInstanceId),{method:"PATCH",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),body:JSON.stringify({device_label:label,last_seen_at:nowIso}),signal:AbortSignal.timeout(4000)}).catch(()=>{});
   }else{
    const requiredEnrollCode=String(env.DEVICE_ENROLLMENT_SECRET||"").trim();
    if(!requiredEnrollCode){await writeSecurityAudit(cfg,"sbw_"+wid,rawDeviceInstanceId,label,"device_enroll","enrollment_secret_missing","Worker missing DEVICE_ENROLLMENT_SECRET");return reply({error:"کد ثبت اولیه دستگاه روی سرور پیکربندی نشده است؛ ثبت دستگاه جدید مسدود شد.",code:"ENROLLMENT_SECRET_NOT_CONFIGURED"},503)}
    if(!safeStrEq(enrollmentCode,requiredEnrollCode)){await writeSecurityAudit(cfg,"sbw_"+wid,rawDeviceInstanceId,label,"device_enroll","enrollment_code_denied","Missing or invalid enrollment code");return reply({error:"برای ثبت اولیه این دستگاه جدید، کد تأیید ثبت دستگاه الزامی است.",code:"ENROLLMENT_CODE_REQUIRED"},403)}
    const enrollResp=await fetch(cfg.base+"/rest/v1/holoo_apex_trusted_devices",{method:"POST",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),body:JSON.stringify({workspace_id:wid,device_id:rawDeviceInstanceId,device_label:label,device_secret_hash:secretHash,role:"admin",status:"active",enrolled_ip:ip.slice(0,64),enrolled_at:nowIso,last_seen_at:nowIso}),signal:AbortSignal.timeout(5000)});
    if(!enrollResp.ok)return reply({error:"ثبت دستگاه جدید در پایگاه داده ناموفق بود.",code:"DEVICE_ENROLL_PERSIST_FAILED"},502);
    await writeSecurityAudit(cfg,"sbw_"+wid,rawDeviceInstanceId,label,"device_enroll","enrolled","First-time trusted device registered");
   }
  }catch{return reply({error:"ارتباط با پایگاه داده دستگاه‌های مجاز برقرار نشد؛ ورود مسدود شد.",code:"TRUSTED_DEVICE_STORE_UNAVAILABLE"},503)}
  const iat=Date.now(),exp=iat+SESSION_TTL,sid=randomUUID();
  let token;try{token=signDeviceToken({v:2,sid,wid,label,did:rawDeviceInstanceId,role:"admin",iat,exp},env)}catch{return reply({error:"کلید امضای نشست در Worker پیکربندی نشده است.",code:"SESSION_SECRET_MISSING"},503)}
  const tokenHash=createHash("sha256").update(token).digest("hex");
  try{
   const sessResp=await fetch(cfg.base+"/rest/v1/holoo_apex_device_sessions",{method:"POST",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),body:JSON.stringify({session_id:sid,workspace_id:wid,device_id:rawDeviceInstanceId,device_label:label,role:"admin",token_hash:tokenHash,issued_at:nowIso,expires_at:new Date(exp).toISOString(),last_used_at:nowIso,issued_ip:ip.slice(0,64)}),signal:AbortSignal.timeout(4000)});
   if(!sessResp.ok)return reply({error:"ثبت نشست دستگاه در پایگاه داده ناموفق بود.",code:"SESSION_PERSIST_FAILED"},502);
  }catch{return reply({error:"پایگاه داده نشست‌ها در دسترس نیست؛ ورود انجام نشد.",code:"SESSION_STORE_UNAVAILABLE"},503)}
  await writeSecurityAudit(cfg,"sbw_"+wid,rawDeviceInstanceId,label,"device_login","success","Signed sbd2 session issued");
  return new Response(JSON.stringify({ok:true,workspaceId:wid,deviceId:rawDeviceInstanceId,deviceLabel:label,role:"admin",sessionId:sid,expiresAt:new Date(exp).toISOString(),authMode:"trusted_device_signed"}),{status:200,headers:{"content-type":"application/json; charset=utf-8",...corsHeaders(allow,allowedSet),"cache-control":"no-store","set-cookie":cookieHeader(token)}});
 }
 if(path==="/api/supabase/auth/me"&&method==="GET"){
  const actor=await actorFor(req,env);if(!actor)return reply({authenticated:false,workspaceId:null,serverRevision:0,updatedAt:null,backupCount:0},200);
  return reply({authenticated:true,authSource:actor.authSource||"supabase_device",workspaceId:actor.workspaceId,deviceId:actor.deviceId,deviceLabel:actor.deviceLabel,role:actor.role,serverRevision:0,updatedAt:null,backupCount:0},200);
 }
 if(path==="/api/supabase/auth/logout"&&method==="POST"){
  if(req.headers.get("x-requested-with")!=="HolooApex")return reply({error:"درخواست خروج معتبر نیست.",code:"CSRF_DENIED"},403);
  const actor=await actorFor(req,env),cfg=sbBase(env);
  if(actor&&cfg){
   if(actor.sessionId){await fetch(cfg.base+"/rest/v1/holoo_apex_device_sessions?session_id=eq."+encodeURIComponent(actor.sessionId),{method:"PATCH",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),body:JSON.stringify({revoked_at:new Date().toISOString()}),signal:AbortSignal.timeout(4000)}).catch(()=>{})}
   await writeSecurityAudit(cfg,actor.uid,actor.deviceId,actor.deviceLabel,"device_logout","success","Session revoked on logout");
  }
  return new Response(JSON.stringify({ok:true}),{status:200,headers:{"content-type":"application/json; charset=utf-8",...corsHeaders(allow,allowedSet),"set-cookie":SESSION_COOKIE+"=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned"}});
 }
 return null;
}

const authResponse=await authRoutes(req,u,env,allow,reply);if(authResponse)return authResponse;

if(u.pathname==="/api/supabase/pull"&&req.method==="GET"){
 const actor=await actorFor(req,env);
 if(!actor||!validWid(actor.workspaceId))return reply({error:"برای خواندن از Supabase ابتدا اتصال مستقل را فعال کنید.",code:"AUTH_REQUIRED"},401,allow);
 const requested=u.searchParams.get("backupId")||"";
 const prefix=actor.uid+"__bak__";
 let target=actor.uid;
 if(requested){if(requested.length>180||!requested.startsWith(prefix)||!/^[a-zA-Z0-9_-]{8,200}$/.test(requested))return reply({error:"دسترسی به این نسخه پشتیبان مجاز نیست."},403,allow);target=requested}
 const cfg=sbBase(env);if(!cfg)return reply({error:"Supabase در تنظیمات Worker پیکربندی نشده است.",code:"NOT_CONFIGURED"},503,allow);
 try{
  const url=cfg.base+"/rest/v1/"+cfg.table+"?owner_id=eq."+encodeURIComponent(target)+"&select=revision,conflict_policy,last_device_id,last_device_label,updated_at,snapshot_json&limit=1";
  const r=await fetch(url,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(8000)});
  if(!r.ok)return reply({error:"خطا در بازیابی اطلاعات از Supabase.",code:"PULL_READ_FAILED"},r.status,allow);
  const rows=await r.json(),row=rows?.[0];
  if(!row||!row.snapshot_json)return reply({found:false,revision:0},200,allow);
  return reply({found:true,backupId:requested||undefined,revision:Number(row.revision)||1,conflictPolicy:row.conflict_policy||"last_write_wins",lastDeviceId:row.last_device_id||"",lastDeviceLabel:row.last_device_label||"",updatedAt:row.updated_at||new Date().toISOString(),snapshotJson:typeof row.snapshot_json==="string"?row.snapshot_json:JSON.stringify(row.snapshot_json)},200,allow);
 }catch{return reply({error:"ارتباط با سرور Supabase برقرار نشد.",code:"PULL_NETWORK_ERROR"},502,allow)}
}

if(u.pathname==="/api/supabase/sync"&&req.method==="POST"){
 if(req.headers.get("x-requested-with")!=="HolooApex")return reply({error:"درخواست همگام‌سازی نامعتبر است (محافظ CSRF).",code:"CSRF_DENIED"},403);
 const actor=await actorFor(req,env);
 if(!actor||!validWid(actor.workspaceId))return reply({error:"احراز هویت مستقل Supabase برای همگام‌سازی الزامی است.",code:"AUTH_REQUIRED"},401);
 const cfg=sbBase(env);if(!cfg)return reply({error:"Supabase در تنظیمات Worker پیکربندی نشده است.",code:"NOT_CONFIGURED"},503,allow);
 if(cfg.key.startsWith("sb_publishable_")||cfg.key.startsWith("eyJ")&&(()=>{try{return JSON.parse(Buffer.from(cfg.key.split(".")[1],"base64url").toString()).role!=="service_role"}catch{return true}})())return reply({error:"کلید Worker مجوز نوشتن امن ندارد.",code:"INVALID_ANON_KEY"},403,allow);
 let raw;try{raw=await req.text()}catch{return reply({error:"بدنه درخواست قابل خواندن نیست."},400,allow)}
 if(raw.length>6_200_000)return reply({error:"حجم داده بیش از حد مجاز است."},413,allow);
 let body;try{body=JSON.parse(raw)}catch{return reply({error:"بدنه JSON نامعتبر است."},400,allow)}
 const op=typeof body.operationId==="string"?body.operationId.trim():"";
 const operationId=/^[a-zA-Z0-9_-]{8,120}$/.test(op)?op:"";
 const conflictPolicy=body.conflictPolicy==="first_write_wins"?"first_write_wins":"last_write_wins";
 const deviceId=String(body.deviceId||"unknown").slice(0,64),deviceLabel=String(body.deviceLabel||"دستگاه کاری").slice(0,80);
 const clientRevision=Math.max(0,Math.floor(Number(body.clientRevision)||0));
 const clientUpdatedAt=typeof body.clientUpdatedAt==="string"&&!Number.isNaN(Date.parse(body.clientUpdatedAt))?body.clientUpdatedAt:new Date().toISOString();
 if(typeof body.snapshotJson!=="string"||!body.snapshotJson.length)return reply({error:"محتوای اسنپ‌شات برای همگام‌سازی خالی است."},400,allow);
 if(body.snapshotJson.length>6_000_000)return reply({error:"حجم اسنپ‌شات بیش از حد مجاز است."},413,allow);
 let snapshot;try{snapshot=JSON.parse(body.snapshotJson,(k,v)=>["__proto__","constructor","prototype"].includes(k)?undefined:v);if(!snapshot||typeof snapshot!=="object"||Array.isArray(snapshot))throw Error()}catch{return reply({error:"فرمت JSON اسنپ‌شات نامعتبر است."},400,allow)}
 if(Array.isArray(snapshot.vouchers)){for(const v of snapshot.vouchers){const balErr=validateVoucherLinesCheck(v);if(balErr)return reply(balErr,422,allow)}}
 const base=cfg.base+"/rest/v1/"+cfg.table,owner=actor.uid,query=base+"?owner_id=eq."+encodeURIComponent(owner)+"&select=owner_id,revision,last_device_id,last_device_label,updated_at,snapshot_json&limit=1";
 const readCurrent=async()=>{const r=await fetch(query,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("READ_"+r.status);const rows=await r.json();return rows?.[0]||null};
 const audit=async(outcome,rev,details)=>{try{await fetch(cfg.base+"/rest/v1/"+String(env.SUPABASE_AUDIT_TABLE_NAME||"holoo_apex_audit_log"),{method:"POST",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),body:JSON.stringify({owner_id:owner,device_id:deviceId,device_label:deviceLabel,action:"workspace_sync",conflict_policy:conflictPolicy,client_revision:clientRevision,server_revision:rev,outcome,details:String(details).slice(0,300)}),signal:AbortSignal.timeout(4000)})}catch{}};
 const backupMeta=async()=>{try{const prefix=owner+"__bak__",url=base+"?owner_id=like."+encodeURIComponent(prefix+"*")+"&select=owner_id,revision,company_name,fiscal_year,last_device_label,voucher_count,invoice_count,product_count,updated_at,created_at&order=created_at.desc&limit=30";const r=await fetch(url,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(7000)});if(!r.ok)return{backups:[],prunedBackupsCount:0};const rows=(await r.json()).filter(x=>typeof x.owner_id==="string"&&x.owner_id.startsWith(prefix)).sort((a,b)=>String(b.created_at||b.updated_at||"").localeCompare(String(a.created_at||a.updated_at||"")));let prunedBackupsCount=0;for(const old of rows.slice(3)){const d=await fetch(base+"?owner_id=eq."+encodeURIComponent(old.owner_id),{method:"DELETE",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),signal:AbortSignal.timeout(5000)});if(d.ok)prunedBackupsCount++}return{backups:rows.slice(0,3).map(x=>({id:x.owner_id,provider:"supabase",revision:Number(x.revision)||1,savedAt:x.created_at||x.updated_at||new Date().toISOString(),deviceLabel:x.last_device_label||"دستگاه کاری",companyName:x.company_name||"",fiscalYear:x.fiscal_year||"1405",voucherCount:Number(x.voucher_count)||0,invoiceCount:Number(x.invoice_count)||0,productCount:Number(x.product_count)||0})),prunedBackupsCount}}catch{return{backups:[],prunedBackupsCount:0}}};
 try{
  let existing=await readCurrent(),serverRev=Number(existing?.revision)||0;
  const oldSnapshot=existing?.snapshot_json;
  const lastOp=oldSnapshot&&typeof oldSnapshot==="object"?oldSnapshot._syncMeta?.lastOperationId:null;
  if(operationId&&lastOp===operationId){const b=await backupMeta();return reply({status:"idempotent_replay",idempotentReplay:true,operationId,serverRevision:serverRev,conflictPolicy,syncedAt:existing.updated_at||new Date().toISOString(),retainedBackups:b.backups,prunedBackupsCount:0},200,allow)}
  const hasConflict=!!existing&&serverRev>clientRevision&&existing.last_device_id!==deviceId;
  if(hasConflict&&conflictPolicy==="first_write_wins"){
   await audit("conflict_kept_remote",serverRev,"First-Write-Wins preserved remote revision "+serverRev);
   const b=await backupMeta();
   return reply({status:"conflict_kept_remote",serverRevision:serverRev,conflictPolicy,remoteDeviceLabel:existing.last_device_label||"دستگاه دیگر",syncedAt:existing.updated_at||new Date().toISOString(),retainedBackups:b.backups,prunedBackupsCount:b.prunedBackupsCount,remoteSnapshotJson:typeof oldSnapshot==="string"?oldSnapshot:JSON.stringify(oldSnapshot)},200,allow)
  }
  const nextRevision=Math.max(serverRev,clientRevision)+1,now=new Date().toISOString();
  const snapshotWithMeta=operationId?{...snapshot,_syncMeta:{lastOperationId:operationId,revision:nextRevision,deviceId,syncedAt:now}}:snapshot;
  const payload={owner_id:owner,owner_email:String(actor.email||"").slice(0,200),company_name:String(body.companyName||"").slice(0,160),fiscal_year:String(body.fiscalYear||"1405").slice(0,16),revision:nextRevision,conflict_policy:conflictPolicy,last_device_id:deviceId,last_device_label:deviceLabel,voucher_count:Math.max(0,Math.floor(Number(body.voucherCount)||0)),invoice_count:Math.max(0,Math.floor(Number(body.invoiceCount)||0)),product_count:Math.max(0,Math.floor(Number(body.productCount)||0)),snapshot_json:snapshotWithMeta,client_updated_at:clientUpdatedAt,updated_at:now};
  if(existing&&conflictPolicy==="first_write_wins"){
   const cas=await fetch(base+"?owner_id=eq."+encodeURIComponent(owner)+"&revision=eq."+serverRev,{method:"PATCH",headers:sbHeaders(cfg,{Prefer:"return=representation"}),body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
   if(!cas.ok)return reply({error:"خطا در ثبت همزمان نسخه روی Supabase.",code:"CAS_WRITE_FAILED"},cas.status,allow);
   const rows=await cas.json();
   if(!Array.isArray(rows)||!rows.length){const winner=await readCurrent()||existing;const rev=Number(winner.revision)||serverRev;await audit("conflict_kept_remote",rev,"Atomic CAS preserved concurrent revision "+rev);const b=await backupMeta();return reply({status:"conflict_kept_remote",serverRevision:rev,conflictPolicy,remoteDeviceLabel:winner.last_device_label||"دستگاه دیگر",syncedAt:winner.updated_at||now,retainedBackups:b.backups,prunedBackupsCount:b.prunedBackupsCount,remoteSnapshotJson:typeof winner.snapshot_json==="string"?winner.snapshot_json:JSON.stringify(winner.snapshot_json)},200,allow)}
  }else{
   const up=await fetch(base+"?on_conflict=owner_id",{method:"POST",headers:sbHeaders(cfg,{Prefer:"resolution=merge-duplicates,return=minimal"}),body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
   if(!up.ok)return reply({error:"خطا در ذخیره نسخه روی Supabase.",code:"UPSERT_FAILED"},up.status,allow)
  }
  const backupKey=owner+"__bak__"+Date.now()+"_"+nextRevision;
  try{await fetch(base,{method:"POST",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),body:JSON.stringify({...payload,owner_id:backupKey,created_at:now}),signal:AbortSignal.timeout(8000)})}catch{}
  const b=await backupMeta(),outcome=hasConflict?"conflict_overwrote_remote":"synced";
  await audit(outcome,nextRevision,"Synced revision "+nextRevision+" from "+deviceLabel);
  return reply({status:outcome,operationId:operationId||undefined,serverRevision:nextRevision,conflictPolicy,syncedAt:now,retainedBackups:b.backups,prunedBackupsCount:b.prunedBackupsCount},200,allow);
 }catch{return reply({error:"ارتباط با سرور Supabase برقرار نشد.",code:"SUPABASE_SYNC_FAILED"},502,allow)}
}

if(u.pathname==="/api/supabase/backups"&&req.method==="GET"){
 const actor=await actorFor(req,env);
 if(!actor||!validWid(actor.workspaceId))return reply({error:"برای مشاهده نسخه‌های پشتیبان ابتدا وارد شوید.",code:"AUTH_REQUIRED"},401,allow);
 const cfg=sbBase(env);if(!cfg)return reply({error:"Supabase در تنظیمات Worker پیکربندی نشده است.",code:"NOT_CONFIGURED"},503,allow);
 const prefix=actor.uid+"__bak__";
 try{
  const url=cfg.base+"/rest/v1/"+cfg.table+"?owner_id=like."+encodeURIComponent(prefix+"*")+"&select=owner_id,revision,company_name,fiscal_year,last_device_label,voucher_count,invoice_count,product_count,created_at,updated_at&order=created_at.desc&limit=100";
  const r=await fetch(url,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(8000)});
  if(!r.ok)return reply({error:"دریافت فهرست نسخه‌های پشتیبان ناموفق بود.",code:"BACKUP_LIST_FAILED"},r.status,allow);
  const rows=(await r.json()).filter(x=>typeof x.owner_id==="string"&&x.owner_id.startsWith(prefix));
  const backups=rows.map(x=>({id:x.owner_id,provider:"supabase",revision:Number(x.revision)||1,savedAt:x.created_at||x.updated_at||null,deviceLabel:x.last_device_label||"دستگاه کاری",companyName:x.company_name||"",fiscalYear:x.fiscal_year||"1405",voucherCount:Number(x.voucher_count)||0,invoiceCount:Number(x.invoice_count)||0,productCount:Number(x.product_count)||0}));
  return reply({backups,backupCount:backups.length},200,allow);
 }catch{return reply({error:"ارتباط با Supabase برای دریافت فهرست پشتیبان برقرار نشد.",code:"BACKUP_LIST_NETWORK_ERROR"},502,allow)}
}
if(u.pathname==="/api/supabase/backups"&&req.method==="DELETE"){
 if(req.headers.get("x-requested-with")!=="HolooApex")return reply({error:"درخواست حذف پشتیبان نامعتبر است (محافظ CSRF).",code:"CSRF_DENIED"},403);
 const actor=await actorFor(req,env);
 if(!actor||!validWid(actor.workspaceId))return reply({error:"برای حذف نسخه پشتیبان ابتدا وارد شوید.",code:"AUTH_REQUIRED"},401);
 const backupId=String(u.searchParams.get("backupId")||"");
 const prefix=actor.uid+"__bak__";
 if(backupId.length>180||!backupId.startsWith(prefix)||!/^[a-zA-Z0-9_-]{8,80}$/.test(backupId.slice(prefix.length)))return reply({error:"شناسه نسخه پشتیبان نامعتبر است یا به این فضای کاری تعلق ندارد.",code:"BACKUP_FORBIDDEN"},403,allow);
 const cfg=sbBase(env);if(!cfg)return reply({error:"Supabase در تنظیمات Worker پیکربندی نشده است.",code:"NOT_CONFIGURED"},503,allow);
 try{
  const url=cfg.base+"/rest/v1/"+cfg.table+"?owner_id=eq."+encodeURIComponent(backupId);
  const r=await fetch(url,{method:"DELETE",headers:sbHeaders(cfg,{Prefer:"return=representation"}),signal:AbortSignal.timeout(8000)});
  if(!r.ok)return reply({error:"حذف نسخه پشتیبان از Supabase ناموفق بود.",code:"BACKUP_DELETE_FAILED"},r.status,allow);
  const deleted=await r.json().catch(()=>[]);
  if(!Array.isArray(deleted)||deleted.length===0)return reply({deleted:false,error:"نسخه پشتیبان پیدا نشد.",code:"BACKUP_NOT_FOUND"},404,allow);
  return reply({deleted:true,backupId},200,allow);
 }catch{return reply({error:"ارتباط با Supabase برای حذف نسخه پشتیبان برقرار نشد.",code:"BACKUP_DELETE_NETWORK_ERROR"},502,allow)}
}



async function snapshotRoutes(req,u,env,reply){
 const listPath="/api/supabase/snapshots";
 const detailPrefix="/api/supabase/snapshots/";
 const detailId=u.pathname.startsWith(detailPrefix)?u.pathname.slice(detailPrefix.length):"";
 const detailMatch=/^[0-9a-f-]{36}$/i.test(detailId)?[null,detailId]:null;
 if(u.pathname!==listPath&&!detailMatch)return null;
 const method=req.method;
 if(method!=="GET"&&req.headers.get("x-requested-with")!=="HolooApex")return reply({error:"درخواست Snapshot نامعتبر است.",code:"CSRF_DENIED"},403);
 const actor=await actorFor(req,env);
 if(!actor||actor.authSource!=="supabase_device"||actor.role!=="admin"||!validWid(actor.workspaceId))return reply({error:"ورود دستگاه مدیریتی لازم است.",code:"DEVICE_SESSION_REQUIRED"},401);
 const cfg=sbBase(env);if(!cfg)return reply({error:"تنظیمات Supabase در Worker کامل نیست.",code:"NOT_CONFIGURED"},503);
 const table=cfg.base+"/rest/v1/holoo_apex_workspace_snapshots";
 const rest=cfg.base+"/rest/v1/";
 if(u.pathname===listPath&&method==="GET"){
  try{
   const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,select:"id,device_label,snapshot_size_bytes,voucher_count,invoice_count,product_count,record_count,created_at,snapshot_hash",order:"created_at.desc,id.desc",limit:"3"});
   const r=await fetch(table+"?"+q,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(10000)});
   if(!r.ok)return reply({error:"خواندن فهرست Snapshotها ناموفق بود.",code:"SNAPSHOT_LIST_FAILED"},502);
   return reply({ok:true,snapshots:await r.json()},200);
  }catch{return reply({error:"ارتباط با آرشیو Snapshotها برقرار نشد.",code:"SNAPSHOT_LIST_NETWORK_ERROR"},502)}
 }
 if(u.pathname===listPath&&method==="POST"){
  let raw;try{raw=await req.text()}catch{return reply({error:"بدنه درخواست قابل خواندن نیست."},400)}
  if(raw.length>1024)return reply({error:"درخواست Snapshot نامعتبر است."},413);
  try{
   const records=[];
   for(let offset=0;offset<20000;offset+=1000){
    const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,select:"collection_name,record_id,payload,record_version,fiscal_year,sequence_no,created_at,updated_at,deleted_at",order:"collection_name.asc,record_id.asc",limit:"1000"});
    const r=await fetch(rest+"holoo_apex_records?"+q,{headers:sbHeaders(cfg,{Range:offset+"-"+(offset+999)}),signal:AbortSignal.timeout(12000)});
    if(!r.ok)return reply({error:"خواندن رکوردهای نرمال‌شده برای Snapshot ناموفق بود.",code:"SNAPSHOT_SOURCE_READ_FAILED"},502);
    const rows=await r.json();
    if(!Array.isArray(rows))return reply({error:"ساختار رکوردهای Supabase معتبر نیست."},502);
    records.push(...rows);
    if(rows.length<1000)break;
    if(offset===19000)return reply({error:"تعداد رکوردها از سقف Snapshot فعلی بیشتر است؛ آرشیو انجام نشد.",code:"SNAPSHOT_RECORD_LIMIT"},413);
   }
   const extensionQuery=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,select:"payload,revision,updated_at",limit:"1"});
   const extensionResponse=await fetch(rest+"holoo_apex_workspace_extensions?"+extensionQuery,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(8000)});
   if(!extensionResponse.ok)return reply({error:"خواندن تنظیمات فضای کاری برای Snapshot ناموفق بود."},502);
   const extensionRows=await extensionResponse.json();
   const snapshot={schemaVersion:1,workspaceId:actor.workspaceId,createdAt:new Date().toISOString(),records,workspaceExtensions:Array.isArray(extensionRows)?(extensionRows[0]||null):null};
   const snapshotJson=JSON.stringify(snapshot);
   const sizeBytes=new TextEncoder().encode(snapshotJson).length;
   if(sizeBytes<1||sizeBytes>8388608)return reply({error:"حجم Snapshot باید حداکثر ۸ مگابایت باشد.",code:"SNAPSHOT_SIZE_LIMIT"},413);
   const count=name=>records.filter(row=>row.collection_name===name&&!row.deleted_at).length;
   const hash=createHash("sha256").update(snapshotJson).digest("hex");
   const r=await fetch(rest+"rpc/holoo_create_workspace_snapshot",{method:"POST",headers:sbHeaders(cfg),body:JSON.stringify({
    p_workspace_id:actor.workspaceId,p_device_id:actor.deviceId,p_device_label:actor.deviceLabel,
    p_snapshot_json:snapshot,p_snapshot_hash:hash,p_snapshot_size_bytes:sizeBytes,
    p_voucher_count:count("vouchers"),p_invoice_count:count("invoices"),p_product_count:count("products"),p_record_count:records.length
   }),signal:AbortSignal.timeout(20000)});
   if(!r.ok)return reply({error:"ثبت Snapshot در Supabase ناموفق بود.",code:"SNAPSHOT_CREATE_FAILED"},502);
   const result=await r.json();
   if(!result?.ok||!result?.id)return reply({error:"پاسخ ایجاد Snapshot معتبر نیست."},502);
   return reply({ok:true,id:result.id,createdAt:result.createdAt,prunedCount:Number(result.prunedCount)||0,recordCount:records.length,snapshotSizeBytes:sizeBytes},200);
  }catch{return reply({error:"ساخت Snapshot از مخزن نرمال‌شده Supabase ناموفق بود.",code:"SNAPSHOT_CREATE_NETWORK_ERROR"},502)}
 }
 if(detailMatch&&method==="GET"){
  const id=detailMatch[1].toLowerCase();
  try{
   const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,id:"eq."+id,select:"id,device_label,snapshot_size_bytes,voucher_count,invoice_count,product_count,record_count,created_at,snapshot_hash,snapshot_payload",limit:"1"});
   const r=await fetch(table+"?"+q,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(12000)});
   if(!r.ok)return reply({error:"خواندن Snapshot ناموفق بود."},502);
   const rows=await r.json(),row=Array.isArray(rows)?rows[0]:null;
   if(!row)return reply({error:"Snapshot موردنظر در این فضای کاری پیدا نشد.",code:"SNAPSHOT_NOT_FOUND"},404);
   const {snapshot_payload,...metadata}=row;
   return reply({ok:true,snapshot:snapshot_payload,metadata},200);
  }catch{return reply({error:"ارتباط با Snapshot انتخاب‌شده برقرار نشد."},502)}
 }
 if(detailMatch&&method==="DELETE"){
  const id=detailMatch[1].toLowerCase();
  try{
   const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,id:"eq."+id});
   const r=await fetch(table+"?"+q,{method:"DELETE",headers:sbHeaders(cfg,{Prefer:"return=representation"}),signal:AbortSignal.timeout(8000)});
   if(!r.ok)return reply({error:"حذف Snapshot ناموفق بود."},502);
   const rows=await r.json();
   if(!Array.isArray(rows)||rows.length===0)return reply({error:"Snapshot موردنظر پیدا نشد.",code:"SNAPSHOT_NOT_FOUND"},404);
   return reply({ok:true},200);
  }catch{return reply({error:"حذف Snapshot از Supabase ناموفق بود."},502)}
 }
 return reply({error:"متد درخواست Snapshot پشتیبانی نمی‌شود."},405);
}

async function devicePresenceRoutes(req,u,env,reply){
 if(u.pathname!=="/api/supabase/presence")return null;
 const method=req.method;
 if(method!=="GET"&&req.headers.get("x-requested-with")!=="HolooApex")return reply({error:"درخواست وضعیت دستگاه نامعتبر است.",code:"CSRF_DENIED"},403);
 const actor=await actorFor(req,env);
 if(!actor||actor.authSource!=="supabase_device"||actor.role!=="admin"||!validWid(actor.workspaceId))return reply({error:"ورود دستگاه مدیریتی لازم است.",code:"DEVICE_SESSION_REQUIRED"},401);
 const cfg=sbBase(env);if(!cfg)return reply({error:"تنظیمات Supabase در Worker کامل نیست.",code:"NOT_CONFIGURED"},503);
 const table=cfg.base+"/rest/v1/holoo_apex_device_presence";
 if(method==="GET"){
  try{
   const cutoff=new Date(Date.now()-90000).toISOString();
   const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,heartbeat_at:"gt."+cutoff,select:"device_id,device_label,operator_name,active_module,editing_record_key,editing_record_label,heartbeat_at",order:"heartbeat_at.desc",limit:"10"});
   const r=await fetch(table+"?"+q,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(7000)});
   if(!r.ok)return reply({error:"خواندن وضعیت دستگاه‌ها ناموفق بود.",code:"PRESENCE_READ_FAILED"},502);
   const rows=await r.json();
   const devices=rows.map(x=>({...x,owner_id:actor.uid,device_id:String(x.device_id||"").slice(0,64)})).filter(x=>x.device_id);
   return reply({ok:true,devices,currentDeviceId:actor.deviceId},200);
  }catch{return reply({error:"ارتباط با وضعیت دستگاه‌ها برقرار نشد.",code:"PRESENCE_READ_NETWORK_ERROR"},502)}
 }
 if(method==="POST"){
  let raw;try{raw=await req.text()}catch{return reply({error:"بدنه درخواست قابل خواندن نیست."},400)}
  if(raw.length>4096)return reply({error:"درخواست وضعیت دستگاه بیش از حد مجاز است."},413);
  let b;try{b=JSON.parse(raw)}catch{return reply({error:"JSON نامعتبر است."},400)}
  const module=String(b?.activeModule||"");
  const recordKey=b?.editingRecordKey==null?"":String(b.editingRecordKey);
  const recordLabel=b?.editingRecordLabel==null?"":String(b.editingRecordLabel);
  if(module.length<1||module.length>80||recordKey.length>180||recordLabel.length>180)return reply({error:"اطلاعات وضعیت دستگاه معتبر نیست."},400);
  const now=new Date().toISOString();
  try{
   const q=table+"?on_conflict=workspace_id,device_id";
   const payload={workspace_id:actor.workspaceId,device_id:actor.deviceId,device_label:actor.deviceLabel,operator_name:actor.deviceLabel,active_module:module,editing_record_key:recordKey||null,editing_record_label:recordLabel||null,heartbeat_at:now,updated_at:now};
   const r=await fetch(q,{method:"POST",headers:sbHeaders(cfg,{Prefer:"resolution=merge-duplicates,return=representation"}),body:JSON.stringify(payload),signal:AbortSignal.timeout(7000)});
   if(!r.ok)return reply({error:"ثبت وضعیت دستگاه ناموفق بود.",code:"PRESENCE_WRITE_FAILED"},502);
   return reply({ok:true,heartbeatAt:now},200);
  }catch{return reply({error:"ارتباط با وضعیت دستگاه برقرار نشد.",code:"PRESENCE_WRITE_NETWORK_ERROR"},502)}
 }
 if(method==="DELETE"){
  try{
   const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,device_id:"eq."+actor.deviceId});
   const r=await fetch(table+"?"+q,{method:"DELETE",headers:sbHeaders(cfg,{Prefer:"return=minimal"}),signal:AbortSignal.timeout(7000)});
   if(!r.ok)return reply({error:"حذف وضعیت دستگاه ناموفق بود.",code:"PRESENCE_DELETE_FAILED"},502);
   return reply({ok:true},200);
  }catch{return reply({error:"ارتباط با وضعیت دستگاه برقرار نشد.",code:"PRESENCE_DELETE_NETWORK_ERROR"},502)}
 }
 return reply({error:"متد درخواست وضعیت دستگاه پشتیبانی نمی‌شود."},405);
}

const stableAccountingJson=value=>{if(value===null||typeof value!=="object")return JSON.stringify(value)??"null";if(Array.isArray(value))return"["+value.map(stableAccountingJson).join(",")+"]";return"{"+Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+":"+stableAccountingJson(v)).join(",")+"}"};
async function accountingRoutes(req,u,env,reply){
 const path=u.pathname,method=req.method;if(!path.startsWith("/api/supabase/accounting/")&&path!=="/api/supabase/workspace-extensions")return null;
 if(method!=="GET"&&req.headers.get("x-requested-with")!=="HolooApex")return reply({error:"درخواست حسابداری نامعتبر است.",code:"CSRF_DENIED"},403);
 const actor=await actorFor(req,env);if(!actor||actor.authSource!=="supabase_device"||actor.role!=="admin"||!validWid(actor.workspaceId))return reply({error:"ورود دستگاه مدیریتی لازم است.",code:"DEVICE_SESSION_REQUIRED"},401);
 const cfg=sbBase(env);if(!cfg)return reply({error:"تنظیمات Supabase در Worker کامل نیست.",code:"NOT_CONFIGURED"},503);
 const names=["accounts","parties","products","vouchers","invoices","cheques","employees","assets","costCenters","currencies","exchangeRates","importDossiers","salesOrders","subcontractJobs","rbacOperators","auditLogs"],rest=cfg.base+"/rest/v1/";
 if(path==="/api/supabase/workspace-extensions"&&method==="GET"){try{const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,select:"payload,revision,updated_at",limit:"1"}),r=await fetch(rest+"holoo_apex_workspace_extensions?"+q,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(8000)});if(!r.ok)return reply({error:"خواندن تنظیمات فضای کاری ناموفق بود."},502);const rows=await r.json(),row=Array.isArray(rows)?rows[0]:null;return reply({ok:true,exists:Boolean(row),payload:row?.payload||null,revision:Number(row?.revision||0),updatedAt:row?.updated_at||null},200)}catch{return reply({error:"ارتباط با تنظیمات فضای کاری برقرار نشد."},502)}}
 if(path==="/api/supabase/workspace-extensions"&&method==="POST"){let raw;try{raw=await req.text()}catch{return reply({error:"بدنه درخواست قابل خواندن نیست."},400)}if(raw.length>1100000)return reply({error:"حجم تنظیمات فضای کاری بیش از حد مجاز است."},413);let b;try{b=JSON.parse(raw)}catch{return reply({error:"JSON نامعتبر است."},400)}const payload=b?.payload,expected=b?.expectedRevision;if(!payload||typeof payload!=="object"||Array.isArray(payload)||JSON.stringify(payload).length>1048576||!Number.isSafeInteger(expected)||expected<0)return reply({error:"ساختار تنظیمات یا نسخه مورد انتظار معتبر نیست."},400);try{const r=await fetch(rest+"rpc/holoo_save_workspace_extensions",{method:"POST",headers:sbHeaders(cfg),body:JSON.stringify({p_workspace_id:actor.workspaceId,p_device_id:actor.deviceId,p_payload:payload,p_expected_revision:expected}),signal:AbortSignal.timeout(10000)});if(!r.ok)return reply({error:"ذخیره تنظیمات فضای کاری ناموفق بود."},502);const result=await r.json();if(result?.code==="REVISION_CONFLICT")return reply({error:"تنظیمات این فضا روی دستگاه دیگری تغییر کرده است؛ برای جلوگیری از بازنویسی، همگام‌سازی متوقف شد.",code:"REVISION_CONFLICT",revision:Number(result.revision||0)},409);if(!result?.ok||!Number.isSafeInteger(Number(result.revision)))return reply({error:"پاسخ ذخیره تنظیمات معتبر نیست."},502);return reply({ok:true,revision:Number(result.revision),updatedAt:result.updatedAt||null},200)}catch{return reply({error:"ارتباط با پایگاه داده برقرار نشد."},502)}}

 if(path==="/api/supabase/accounting/vouchers/reserve-number"&&method==="POST"){let b;try{b=await readJson(req)}catch{return reply({error:"بدنه درخواست نامعتبر است."},400)}const fy=String(b?.fiscalYear||""),max=b?.fallbackMax;const op=String(b?.operationId||"").toLowerCase();if(!/^[0-9]{2,8}$/.test(fy)||!Number.isSafeInteger(max)||max<0||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(op))return reply({error:"سال مالی، شماره مبنا یا شناسه عملیات معتبر نیست."},400);try{const hash=createHash("sha256").update(JSON.stringify({fiscalYear:fy,fallbackMax:max})).digest("hex"),r=await fetch(rest+"rpc/holoo_reserve_voucher_number",{method:"POST",headers:sbHeaders(cfg),body:JSON.stringify({p_workspace_id:actor.workspaceId,p_fiscal_year:fy,p_fallback_max:max,p_device_id:actor.deviceId,p_operation_id:op,p_request_hash:hash}),signal:AbortSignal.timeout(10000)});if(!r.ok)return reply({error:"رزرو شماره سند ناموفق بود.",code:"VOUCHER_COUNTER_FAILED"},502);const result=await r.json(),number=Number(result?.number);if(!Number.isSafeInteger(number)||number<1||result?.operationId!==op)return reply({error:"پاسخ شمارنده معتبر نیست."},502);return reply({ok:true,number,fiscalYear:fy,operationId:op},200)}catch{return reply({error:"ارتباط با شمارنده اسناد برقرار نشد."},502)}}
 if(path==="/api/supabase/accounting/transactions"&&method==="POST"){let raw;try{raw=await req.text()}catch{return reply({error:"بدنه درخواست قابل خواندن نیست."},400)}if(raw.length>6200000)return reply({error:"حجم تراکنش بیش از حد مجاز است."},413);let b;try{b=JSON.parse(raw)}catch{return reply({error:"JSON نامعتبر است."},400)}const op=String(b?.operationId||"").toLowerCase(),ms=b?.mutations;if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(op)||!Array.isArray(ms)||ms.length<1||ms.length>1000)return reply({error:"شناسه عملیات یا تعداد تغییرات معتبر نیست."},400);const seen=new Set();for(const m of ms){if(!m||typeof m!=="object"||!names.includes(m.collectionName)||typeof m.recordId!=="string"||!/^[A-Za-z0-9_:.@-]{1,160}$/.test(m.recordId)||!["upsert","delete",undefined].includes(m.action)||!Number.isSafeInteger(m.expectedVersion)||m.expectedVersion<0)return reply({error:"ساختار تغییر رکورد معتبر نیست."},400);const k=m.collectionName+":"+m.recordId;if(seen.has(k))return reply({error:"رکورد تکراری در تراکنش مجاز نیست."},400);seen.add(k);if((m.action||"upsert")==="upsert"){if(!m.payload||typeof m.payload!=="object"||Array.isArray(m.payload))return reply({error:"محتوای رکورد معتبر نیست."},400);if(m.collectionName==="vouchers"&&(!/^[0-9]{2,8}$/.test(String(m.fiscalYear||""))||!Number.isSafeInteger(m.sequenceNo)||m.sequenceNo<1))return reply({error:"سال مالی یا شماره سند معتبر نیست."},400);const valErr=validateAccountingRecordPayload(m.collectionName,m.payload);if(valErr)return reply(valErr,422)}if(m.collectionName!=="vouchers"&&m.sequenceNo!=null)return reply({error:"شماره سند فقط برای اسناد مجاز است."},400)}try{const hash=createHash("sha256").update(stableAccountingJson({operationType:"accounting_business_batch",mutations:ms})).digest("hex"),r=await fetch(rest+"rpc/holoo_apply_accounting_batch",{method:"POST",headers:sbHeaders(cfg),body:JSON.stringify({p_workspace_id:actor.workspaceId,p_device_id:actor.deviceId,p_operation_id:op,p_request_hash:hash,p_mutations:ms}),signal:AbortSignal.timeout(15000)});if(!r.ok){const e=await r.json().catch(()=>({}));return reply({error:"ثبت تراکنش حسابداری ناموفق بود.",code:/^[A-Z0-9_]{2,20}$/.test(String(e.code||""))?e.code:"ACCOUNTING_BATCH_FAILED"},r.status===409?409:502)}const result=await r.json();if(!result?.ok||result.operationId!==op||!Array.isArray(result.records)||result.records.length!==ms.length)return reply({error:"پاسخ تراکنش حسابداری معتبر نیست."},502);return reply(result,200)}catch{return reply({error:"ارتباط با پایگاه داده برقرار نشد؛ شناسه عملیات را برای تلاش مجدد حفظ کنید."},502)}}
 if(path==="/api/supabase/accounting/migration/inventory"&&method==="GET"){try{const counts=await Promise.all(names.map(async name=>{const q=new URLSearchParams({select:"record_id",workspace_id:"eq."+actor.workspaceId,collection_name:"eq."+name}),r=await fetch(rest+"holoo_apex_records?"+q,{method:"HEAD",headers:sbHeaders(cfg,{Prefer:"count=exact",Range:"0-0"}),signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("count");const m=(r.headers.get("content-range")||"").match(/\/(\d+)$/);if(!m)throw Error("count");return[name,Number(m[1])] }));return reply({ok:true,workspaceId:actor.workspaceId,collectionCounts:Object.fromEntries(counts),totalRecords:counts.reduce((n,x)=>n+x[1],0),checkedAt:new Date().toISOString(),includesSoftDeleted:true,readOnly:true},200)}catch{return reply({error:"گزارش موجودی حسابداری ناموفق بود."},502)}}
 if(path==="/api/supabase/accounting/changes"&&method==="GET"){const after=String(u.searchParams.get("afterEventId")||"0"),limit=Math.min(500,Math.max(1,Number.parseInt(u.searchParams.get("limit")||"200",10)||200));if(!/^\d{1,18}$/.test(after))return reply({error:"نشانگر تغییرات معتبر نیست."},400);try{const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,event_id:"gt."+after,select:"event_id,collection_name,record_id,record_version,action,payload,deleted_at,created_at",order:"event_id.asc",limit:String(limit+1)}),r=await fetch(rest+"holoo_apex_change_events?"+q,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(8000)});if(!r.ok)return reply({error:"خواندن تغییرات ناموفق بود."},502);const rows=await r.json(),events=rows.slice(0,limit),last=events[events.length-1];return reply({ok:true,events,limit,nextCursor:last?String(last.event_id):after,hasMore:rows.length>limit},200)}catch{return reply({error:"ارتباط با change feed برقرار نشد."},502)}}
 const m=path.match(/^\/api\/supabase\/accounting\/records\/([^/]+)$/);if(m&&method==="GET"){const name=decodeURIComponent(m[1]);if(!names.includes(name))return reply({error:"نام مجموعه معتبر نیست."},400);const limit=Math.min(200,Math.max(1,Number.parseInt(u.searchParams.get("limit")||"100",10)||100)),updated=u.searchParams.get("updatedAfter")||"",after=u.searchParams.get("afterRecordId")||"";if(Boolean(updated)!==Boolean(after)||(updated&&(Number.isNaN(Date.parse(updated))||!/^[A-Za-z0-9_:.@-]{1,160}$/.test(after))))return reply({error:"نشانگر صفحه‌بندی معتبر نیست."},400);try{const q=new URLSearchParams({workspace_id:"eq."+actor.workspaceId,collection_name:"eq."+name,select:"record_id,payload,record_version,fiscal_year,sequence_no,created_at,updated_at,deleted_at",order:"updated_at.asc,record_id.asc",limit:String(limit)});if(updated)q.set("or","(updated_at.gt."+updated+",and(updated_at.eq."+updated+",record_id.gt."+after+"))");const r=await fetch(rest+"holoo_apex_records?"+q,{headers:sbHeaders(cfg),signal:AbortSignal.timeout(8000)});if(!r.ok)return reply({error:"خواندن رکوردها ناموفق بود."},502);const records=await r.json(),last=records.length===limit?records[records.length-1]:null;return reply({ok:true,records,limit,nextCursor:last?{updatedAfter:last.updated_at,afterRecordId:last.record_id}:null,hasMore:Boolean(last)},200)}catch{return reply({error:"ارتباط با پایگاه داده برقرار نشد."},502)}}
 return reply({error:"مسیر حسابداری در Worker پشتیبانی نمی‌شود."},501);
}
const snapshotResponse=await snapshotRoutes(req,u,env,reply);if(snapshotResponse)return snapshotResponse;
const presenceResponse=await devicePresenceRoutes(req,u,env,reply);if(presenceResponse)return presenceResponse;
const accountingResponse=await accountingRoutes(req,u,env,reply);if(accountingResponse)return accountingResponse;
if(u.pathname.startsWith("/api/ai/")||u.pathname.startsWith("/api/supabase/"))return reply({error:"این API هنوز به Worker منتقل نشده است.",code:"API_NOT_MIGRATED"},501);return reply({error:"Not found"},404)}};
