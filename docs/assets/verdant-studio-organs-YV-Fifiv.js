import{n as e}from"./rolldown-runtime-XKyaHtl9.js";import{f as t,h as n,m as r,p as i}from"./vendor-prism-B2qAuxjd.js";var a=function(e){return e[e.F32=0]=`F32`,e[e.F16=1]=`F16`,e[e.Q4_0=2]=`Q4_0`,e[e.Q4_1=3]=`Q4_1`,e[e.Q5_0=6]=`Q5_0`,e[e.Q5_1=7]=`Q5_1`,e[e.Q8_0=8]=`Q8_0`,e[e.Q8_1=9]=`Q8_1`,e[e.Q2_K=10]=`Q2_K`,e[e.Q3_K=11]=`Q3_K`,e[e.Q4_K=12]=`Q4_K`,e[e.Q5_K=13]=`Q5_K`,e[e.Q6_K=14]=`Q6_K`,e[e.Q8_K=15]=`Q8_K`,e[e.I8=24]=`I8`,e[e.I16=25]=`I16`,e[e.I32=26]=`I32`,e[e.I64=27]=`I64`,e[e.F64=28]=`F64`,e[e.BF16=30]=`BF16`,e}({});new TextDecoder(`utf-8`),Object.freeze({apiVersion:3,alignment:64,deviceCount:1,deviceType:0,initialByte:0,asynchronous:!1,hostBuffer:!1,hostPointer:!0,events:!1,mmap:!0});var o=2147483647;function s(e,t,n,r,i){let a=t*n*r*i,s=Number.isFinite(a)&&a>0&&a<=o,c=a>0?o/a:1/0;return{formatLabel:e,maxWeightAbs:t,maxActAbs:n,maxScaleAbs:r,superBlockElements:i,worstCaseSuperBlockSum:a,i32MaxHeadroomFactor:Number(c.toFixed(2)),fitsI32Exactly:s}}Object.freeze({q2k_x_q8k:s(`Q2_K × Q8_K`,3,127,15,256),q3k_x_q8k:s(`Q3_K × Q8_K`,7,127,32,256),q4k_x_q8k:s(`Q4_K × Q8_K`,15,127,63,256),q5k_x_q8k:s(`Q5_K × Q8_K`,31,127,63,256),q6k_x_q8k:s(`Q6_K × Q8_K`,63,127,128,256),q40_x_q80:s(`Q4_0 × Q8_0`,15,127,1,32),q80_x_q80:s(`Q8_0 × Q8_0`,128,127,1,32),i8_lane_max_k:s(`uor-matmul i8 full`,128,128,1,131071)});function c(e){return Math.max(0,Math.round(e.dramReadCost))+Math.max(0,Math.round(e.computeOpCost))+Math.max(0,Math.round(e.quantEncodeCost))+Math.max(0,Math.round(e.syncBarrierCost))+Math.max(0,Math.round(e.hostTransferCost))}function l(e,t){let n=Math.min(e.length,t.length);for(let r=0;r<n;r++){let n=e.charCodeAt(r)-t.charCodeAt(r);if(n!==0)return n}return e.length-t.length}function u(e){let t=2166136261;for(let n=0;n<e.length;n++)t^=e.charCodeAt(n),t=Math.imul(t,16777619);return(t>>>0).toString(16).padStart(8,`0`)}var d={appInitTargetMs:25e3,turnTtftTargetMs:2500,streamFetchMaxMs:2600,prismLod0Ms:600,prismLod1Ms:3e3,prismLod2Ms:8e3,prismLod3Ms:16e3,framePeriodMs:16.667},f=`verdant-ui:chronology-throughput:v1`,p=64;function m(e){return Math.max(0,Math.min(1024,Math.round(e)))}var h={wallNow:()=>Date.now(),monoNow:()=>typeof performance<`u`&&typeof performance.now==`function`?performance.now():Date.now()};function g(e,t){if(t<=0)return 0;let n=Math.max(0,e)/t;return m(n<=.5?n*512:n<=1?256+(n-.5)*1024:768+Math.min(1,n-1)*256)}function _(e,t){if(t<=0||e<=0)return 1024;let n=e/t;if(n<=1)return m(1024-n*512);let r=Math.min(1,(n-1)/2);return m(Math.max(64,512-r*448))}function v(e,t){return t<=0?0:m((e%t+t)%t/t*1024)}function y(e){return e>0&&e<=12e3?`rapid`:e<=6e4?`interactive`:`deliberative`}function b(){let e={networkBytesPerSec:26214400,opfsReadBytesPerSec:1258291200,prefillTokensPerSec:38,decodeTokensPerSec:14,userTurnPeriodMs:25e3,networkSamples:0,turnSamples:0};if(typeof window>`u`||window.localStorage===void 0)return e;try{let t=window.localStorage.getItem(f);if(!t)return e;let n=JSON.parse(t);return{networkBytesPerSec:typeof n.networkBytesPerSec==`number`&&n.networkBytesPerSec>=65536?n.networkBytesPerSec:e.networkBytesPerSec,opfsReadBytesPerSec:typeof n.opfsReadBytesPerSec==`number`&&n.opfsReadBytesPerSec>=10485760?n.opfsReadBytesPerSec:e.opfsReadBytesPerSec,prefillTokensPerSec:typeof n.prefillTokensPerSec==`number`&&n.prefillTokensPerSec>=1?n.prefillTokensPerSec:e.prefillTokensPerSec,decodeTokensPerSec:typeof n.decodeTokensPerSec==`number`&&n.decodeTokensPerSec>=.5?n.decodeTokensPerSec:e.decodeTokensPerSec,userTurnPeriodMs:typeof n.userTurnPeriodMs==`number`&&n.userTurnPeriodMs>=500?n.userTurnPeriodMs:e.userTurnPeriodMs,networkSamples:typeof n.networkSamples==`number`?n.networkSamples:0,turnSamples:typeof n.turnSamples==`number`?n.turnSamples:0}}catch{return e}}function x(e){if(typeof window<`u`&&window.localStorage!==void 0)try{window.localStorage.setItem(f,JSON.stringify(e))}catch{}}var S=class{constructor(e){this.objects=new Map,this.lastUserTurnWallMs=0,this.clock=e?.clock??h,this.slas={...d,...e?.slas??{}},this.throughput={...b(),...e?.initialThroughput??{}}}now(){let e=this.clock.wallNow(),t=this.clock.monoNow(),n=new Date(e),r=n.getHours()*60+n.getMinutes();return{wallClockMs:e,monoMs:t,localMinuteOfDay:r,localDayOfWeek:n.getDay(),circadianPhaseQ10:m(r/1440*1024)}}getThroughput(){return this.throughput}getUserCadence(){return y(this.throughput.userTurnPeriodMs)}observeUserTurn(){let e=this.clock.wallNow();if(this.lastUserTurnWallMs>0){let t=e-this.lastUserTurnWallMs;if(t>=500&&t<=18e5){let e=this.throughput.turnSamples===0?t:Math.round(this.throughput.userTurnPeriodMs*.65+t*.35);this.throughput={...this.throughput,userTurnPeriodMs:e,turnSamples:this.throughput.turnSamples+1}}}return this.lastUserTurnWallMs=e,{cadence:this.getUserCadence(),turnPeriodMs:this.throughput.userTurnPeriodMs}}recordNetworkThroughput(e){if(!Number.isFinite(e)||e<32768)return;let t=Math.min(2147483648,e),n=this.throughput.networkSamples===0?.85:.35;this.throughput={...this.throughput,networkBytesPerSec:Math.round(this.throughput.networkBytesPerSec*(1-n)+t*n),networkSamples:this.throughput.networkSamples+1},x(this.throughput)}recordInferenceThroughput(e){let t=!1,n=this.throughput;if(typeof e.prefillTokSec==`number`&&Number.isFinite(e.prefillTokSec)&&e.prefillTokSec>=.5){let r=n.prefillTokensPerSec/Math.max(.5,e.prefillTokSec),i=n.turnSamples===0?.85:r>2||r<.5?.6:.35;n={...n,prefillTokensPerSec:Number((n.prefillTokensPerSec*(1-i)+e.prefillTokSec*i).toFixed(2))},t=!0}if(typeof e.decodeTokSec==`number`&&Number.isFinite(e.decodeTokSec)&&e.decodeTokSec>=.2){let r=n.turnSamples===0?.75:.3;n={...n,decodeTokensPerSec:Number((n.decodeTokensPerSec*(1-r)+e.decodeTokSec*r).toFixed(2))},t=!0}typeof e.opfsReadBytesPerSec==`number`&&Number.isFinite(e.opfsReadBytesPerSec)&&e.opfsReadBytesPerSec>=10485760&&(n={...n,opfsReadBytesPerSec:Math.round(n.opfsReadBytesPerSec*.7+e.opfsReadBytesPerSec*.3)},t=!0),t&&(this.throughput={...n,turnSamples:n.turnSamples+1},x(this.throughput))}projectTransferMs(e){return e<=0?0:Math.round(e/Math.max(65536,this.throughput.networkBytesPerSec)*1e3)}projectTurnTtftMs(e){let t=this.projectTransferMs(e.missingTransferBytes),n=e.opfsReadBytes&&e.opfsReadBytes>0?Math.round(e.opfsReadBytes/Math.max(10485760,this.throughput.opfsReadBytesPerSec)*1e3):0,r=e.uncachedPrefillTokens>0?Math.round(e.uncachedPrefillTokens/Math.max(1,this.throughput.prefillTokensPerSec)*1e3):0,i=e.thinkingTokensEstimate&&e.thinkingTokensEstimate>0?Math.round(e.thinkingTokensEstimate/Math.max(.5,this.throughput.decodeTokensPerSec)*1e3):0;return t+n+r+i}deriveTurnBudgetMs(e,t){if(this.throughput.turnSamples<1||e<=0)return Math.max(1,t);let n=Math.round(e*1.45)+1500;return Math.min(6e4,Math.max(t,n))}deriveAdaptiveStreamTimeoutMs(e){let t=this.getUserCadence(),n=e===`full`?3200:e===`minimal`?1600:this.slas.streamFetchMaxMs;return t===`rapid`?Math.max(1200,Math.round(n*.72)):t===`deliberative`?Math.min(4e3,Math.round(n*1.15)):n}derivePrismStageBudgetMs(e){return e===0?this.slas.prismLod0Ms:e===1?this.slas.prismLod1Ms:e===2?this.slas.prismLod2Ms:this.slas.prismLod3Ms}beginObject(e){let t=this.clock.wallNow(),n=this.clock.monoNow(),r=this.objects.get(e.objectId),i=r&&r.lastPulseMonoMs>0?Math.max(0,n-r.lastPulseMonoMs):0,a=i>0?r&&r.observedPeriodMs>0?Math.round(r.observedPeriodMs*.6+i*.4):Math.round(i):r?.observedPeriodMs??0,o={objectId:e.objectId,modality:e.modality,kind:e.kind,label:e.label,bornAtWallMs:r?.bornAtWallMs??t,startedMonoMs:n,budgetMs:Math.max(1,e.budgetMs),deadlineMonoMs:n+Math.max(1,e.budgetMs),periodMs:Math.max(0,e.periodMs??0),lastPulseWallMs:t,lastPulseMonoMs:n,pulseCount:(r?.pulseCount??0)+1,observedPeriodMs:a,completed:!1};return this.objects.set(e.objectId,o),this.pruneIfNeeded(),o}pulseObject(e){let t=this.clock.wallNow(),n=this.clock.monoNow(),r=this.objects.get(e.objectId),i=r?Math.max(0,n-r.lastPulseMonoMs):0,a=r&&i>0?r.observedPeriodMs>0?Math.round(r.observedPeriodMs*.65+i*.35):Math.round(i):r?.observedPeriodMs??0,o=Math.max(1,e.budgetMs??e.periodMs),s={objectId:e.objectId,modality:e.modality,kind:e.kind,label:e.label,bornAtWallMs:r?.bornAtWallMs??t,startedMonoMs:n,budgetMs:o,deadlineMonoMs:n+o,periodMs:Math.max(1,e.periodMs),lastPulseWallMs:t,lastPulseMonoMs:n,pulseCount:(r?.pulseCount??0)+1,observedPeriodMs:a,completed:!1};return this.objects.set(e.objectId,s),this.pruneIfNeeded(),this.observeObject(e.objectId)}completeObject(e){let t=this.objects.get(e);if(!t)return null;let n=this.clock.monoNow();if(t.completed)return this.toObservation(t,n);let r=this.clock.wallNow(),i=Math.max(0,n-t.startedMonoMs),a={...t,lastPulseWallMs:r,lastPulseMonoMs:n,completed:!0,completedDurationMs:i};return this.objects.set(e,a),this.toObservation(a,n)}getRemainingBudgetMs(e){let t=this.objects.get(e);return!t||t.completed?0:Math.max(0,Math.round(t.deadlineMonoMs-this.clock.monoNow()))}observeObject(e){let t=this.objects.get(e);return t?this.toObservation(t,this.clock.monoNow()):null}getActiveScheduleWindows(e){if(e.length===0)return[];let t=this.now();return e.filter(e=>e.daysOfWeek.includes(t.localDayOfWeek)&&t.localMinuteOfDay>=e.startMinuteOfDay&&t.localMinuteOfDay<e.endMinuteOfDay)}snapshot(){let e=this.now(),t=[],n=new Map,r=0,i=0,a=0;for(let o of this.objects.values()){let s=this.toObservation(o,e.monoMs);o.completed||(t.push(s),s.state===`tight`&&(r+=1),(s.state===`overdue`||s.state===`stale`)&&(i+=1));let c=n.get(o.modality)??{sum:0,count:0};c.sum+=s.timelinessQ10,c.count+=1,n.set(o.modality,c),a+=s.timelinessQ10}let o={};for(let[e,{sum:t,count:r}]of n)o[e]=m(t/Math.max(1,r));return{instant:e,coherenceQ10:this.objects.size===0?1024:m(a/this.objects.size),activeObjectCount:t.length,tightCount:r,overdueCount:i,userCadence:this.getUserCadence(),throughput:this.throughput,modalityCoherenceQ10:o,activeObjects:t}}toObservation(e,t){let n=e.completed?e.completedDurationMs??0:Math.max(0,t-e.startedMonoMs),r=e.completed?0:Math.max(0,e.deadlineMonoMs-t),i=g(n,e.budgetMs),a=m(1024-i),o=e.periodMs>0?v(n,e.periodMs):0,s;if(e.kind===`knowledge-fact`&&e.periodMs>0){let t=_(n,e.periodMs);s=t>=768?`fresh`:t>=512?`on-time`:`stale`}else s=n>e.budgetMs?`overdue`:i>=512?`tight`:`on-time`;return{objectId:e.objectId,modality:e.modality,kind:e.kind,label:e.label,elapsedMs:Math.round(n),remainingMs:Math.round(r),budgetMs:e.budgetMs,periodMs:e.periodMs,observedPeriodMs:e.observedPeriodMs,timelinessQ10:a,pressureQ10:i,phaseQ10:o,state:s}}pruneIfNeeded(){if(this.objects.size<=p)return;let e=[...this.objects.values()].filter(e=>e.completed).sort((e,t)=>e.lastPulseMonoMs-t.lastPulseMonoMs);for(let t of e){if(this.objects.size<=p)return;this.objects.delete(t.objectId)}for(;this.objects.size>p;){let e=this.objects.keys().next().value;if(e===void 0)break;this.objects.delete(e)}}};function C(e,t,n){let r=t instanceof Uint8Array?t:new Uint8Array(t.buffer,t.byteOffset,t.byteLength),i=Math.max(1,Math.floor(r.byteLength/2048)),a=`${e}:${n}:${r.byteLength}:`,o=2166136261,s=2654435761;for(let e=0;e<r.byteLength;e+=i){let t=r[e];o=Math.imul(o^t,16777619)>>>0,s=Math.imul(s^t+e&255,16777619)>>>0}return a+=o.toString(16).padStart(8,`0`)+s.toString(16).padStart(8,`0`),u(a).slice(0,24)}async function w(e,t){let{rgba:n,width:r,height:i}=e,a=Math.max(1,r*i),o=C(`visual`,n,`${r}x${i}`),s=new Uint32Array(256),c=0,l=0,u=0,d=n[0]??0,f=n[1]??0,p=n[2]??0;for(let e=0;e<i;e++)for(let t=0;t<r;t++){let i=(e*r+t)*4,a=n[i]??0,o=n[i+1]??0,m=n[i+2]??0,h=Math.min(255,Math.max(0,Math.round(.2126*a+.7152*o+.0722*m)));if(s[h]=s[h]+1,c+=h/255,Math.abs(a-d)+Math.abs(o-f)+Math.abs(m-p)>24&&(l+=1),t+1<r){let e=i+4;Math.abs(a-(n[e]??0))+Math.abs(o-(n[e+1]??0))+Math.abs(m-(n[e+2]??0))>60&&(u+=1)}}let m=e=>{let t=Math.floor(a*e),n=0;for(let e=0;e<256;e++)if(n+=s[e],n>=t)return e/255;return 1},h=c/a,g=Math.max(0,m(.95)-m(.05)),_=l/a,v=u/a,y=0,b=!1;if(t?.visionEncoder){if(t.coordinator){let{entry:n,cacheHit:a}=await t.coordinator.getOrEncodeVisual(o,async()=>{let n=performance.now(),a=t.visionEncoder.encodeFrame(e);return{width:r,height:i,tokenCount:a.length,embeddingDim:a[0]?.length??0,embeddings:a,encodeMs:performance.now()-n}});y=n.tokenCount,b=a}else y=t.visionEncoder.encodeFrame(e).length}let x=[];return _<.03&&x.push(`Canvas appears mostly blank — increase visual density or composition coverage.`),g<.12&&x.push(`Low contrast — increase separation between foreground accents and background.`),h<.04&&x.push(`Output is overly dark — brighten primary highlights for legibility.`),{kappa:o,width:r,height:i,meanLuminance:h,contrastSpan:g,nonUniformRatio:_,edgeDensity:v,visionTokensEncoded:y,visionCacheHit:b,coherent:x.length===0,suggestions:x}}function T(e,t,n){let r=new Uint32Array(64),i=new Uint32Array(64),a=new Uint32Array(64),o=new Uint32Array(64),s=Math.max(1,t*n),c=Math.max(1,Math.floor(s/4096));for(let t=0;t<s;t+=c){let n=t*4,s=e[n]??0,c=e[n+1]??0,l=e[n+2]??0,u=s>>6<<4|c>>6<<2|l>>6;r[u]=r[u]+1,i[u]=i[u]+s,a[u]=a[u]+c,o[u]=o[u]+l}let l=[];for(let e=0;e<64;e++)r[e]>0&&l.push({bin:e,count:r[e]});l.sort((e,t)=>t.count-e.count);let u=e=>Math.max(0,Math.min(255,Math.round(e))).toString(16).padStart(2,`0`);return l.slice(0,3).map(({bin:e,count:t})=>{let n=i[e]/t,r=a[e]/t,s=o[e]/t;return`#${u(n)}${u(r)}${u(s)}`})}function ee(e,t,n,r){let i=new Float32Array(32);i[0]=Math.fround(t.meanLuminance*2-1),i[1]=Math.fround(t.contrastSpan*2-1),i[2]=Math.fround(t.nonUniformRatio*2-1),i[3]=Math.fround(Math.min(1,t.edgeDensity*5)*2-1),i[4]=Math.fround(e.width>=e.height?.6:-.6),i[5]=Math.fround(Math.min(1,Math.max(e.width,e.height)/512));for(let e=0;e<3;e++){let t=(n[e]??`#808080`).replace(/^#/,``),r=parseInt(t.slice(0,2),16)||128,a=parseInt(t.slice(2,4),16)||128,o=parseInt(t.slice(4,6),16)||128;i[6+e*3]=Math.fround(r/127.5-1),i[7+e*3]=Math.fround(a/127.5-1),i[8+e*3]=Math.fround(o/127.5-1)}if(r&&r.length>0&&r[0].length>0){let e=r[0],t=Math.max(1,Math.floor(e.length/17));for(let n=0;n<17;n++){let a=0;for(let i=0;i<r.length;i++)a+=r[i][n*t%e.length]??0;i[15+n]=Math.fround(Math.tanh(a/r.length))}}else{let{rgba:n,width:r,height:a}=e;for(let e=0;e<4;e++)for(let t=0;t<4;t++){let o=Math.min(r-1,Math.floor((t+.5)/4*r)),s=(Math.min(a-1,Math.floor((e+.5)/4*a))*r+o)*4,c=(.2126*(n[s]??0)+.7152*(n[s+1]??0)+.0722*(n[s+2]??0))/255;i[15+e*4+t]=Math.fround(c*2-1)}i[31]=Math.fround(t.coherent?.8:-.8)}let a=0;for(let e=0;e<32;e++)a+=i[e]*i[e];let o=a>1e-8?1/Math.sqrt(a):1;for(let e=0;e<32;e++)i[e]=Math.fround(i[e]*o);return i}async function te(e,t,n){let r=await w(e,{visionEncoder:n?.visionEncoder,coordinator:n?.coordinator}),i=T(e.rgba,e.width,e.height),a=n?.coordinator?.getCachedVisual(r.kappa),o=ee(e,r,i,a?.embeddings??null),s=[],c=680;r.coherent?c+=110:(c-=260,s.push(`clear figure-ground contrast`)),r.edgeDensity<.035?(c-=140,s.push(`sharp silhouette for ${t.canonicalSubject}`)):r.edgeDensity>=.08&&(c+=90),r.nonUniformRatio<.14?(c-=160,s.push(`richer composition coverage for ${t.canonicalSubject}`)):r.nonUniformRatio>=.35&&(c+=70);let l=(t.lighting??``).toLowerCase();l.includes(`daylight`)||l.includes(`bright`)?r.meanLuminance<.22?(c-=120,s.push(`daylight brightness`)):c+=45:(l.includes(`midnight`)||l.includes(`noir`))&&(r.meanLuminance>.72?(c-=100,s.push(`nocturnal atmosphere`)):c+=45);let u=Math.max(0,Math.min(1,.35*Math.min(1,r.contrastSpan/.45)+.35*Math.min(1,r.nonUniformRatio/.5)+.3*Math.min(1,r.edgeDensity/.14))),d=.72;if(a&&a.embeddings.length>0){let e=0;for(let t=15;t<32;t++)e+=Math.abs(o[t]??0);d=Math.max(.4,Math.min(1,.55+e/17*.9))}let f=Math.max(.02,Math.min(1,1-(.65*u+.35*d))),p;if(n?.runVlmCritique)try{let e=await n.runVlmCritique(r.kappa,t);if(e&&e.trim()){p=e.trim().slice(0,220);let t=p.toLowerCase();/\b(blurry|unclear|missing|blank|dark|low contrast|not visible|mismatch|refine)\b/.test(t)?(c-=160,f=Math.min(1,f+.28),s.push(p)):/\b(clear|coherent|accurate|matches|good|sharp|accepted)\b/.test(t)&&(c+=80,f=Math.max(.02,f*.55))}}catch{}let m=Math.max(0,Math.min(1024,Math.round(c))),h=n?.minAcceptScoreQ10??720,g=r.coherent&&m>=h&&s.length===0,_=g?`Visual QA accepted "${t.canonicalSubject}" (${Math.round(m/1024*100)}% coherence).`:`Refine ${t.canonicalSubject}: strengthen ${s.slice(0,2).join(` and `)||`subject definition and contrast`}.`;return{...r,conceptId:t.conceptId,scoreQ10:m,residualNorm:f,accepted:g,missingAttributes:s,refinementHint:_,dominantColors:i,...p?{vlmCritique:p}:{}}}var ne=e({renderPictureWithCoherenceCheck:()=>ve});function E(e,t=[16,185,129]){let n=(e||``).trim().replace(/^#/,``);return n.length===3?[parseInt(n[0]+n[0],16)||t[0],parseInt(n[1]+n[1],16)||t[1],parseInt(n[2]+n[2],16)||t[2]]:n.length>=6?[parseInt(n.slice(0,2),16)||t[0],parseInt(n.slice(2,4),16)||t[1],parseInt(n.slice(4,6),16)||t[2]]:t}function D(e){return e<0?0:e>1?1:e}function O(e){return e<0?0:e>255?255:Math.round(e)}function k(e,t,n){return e+(t-e)*n}function A(e){let t=D(e);return t*t*(3-2*t)}function j(e,t,n){let r=D(n);return[k(e[0],t[0],r),k(e[1],t[1],r),k(e[2],t[2],r)]}function M(e,t,n){let r=Math.max(0,n);return[Math.min(255,e[0]+t[0]*r),Math.min(255,e[1]+t[1]*r),Math.min(255,e[2]+t[2]*r)]}function N(e,t,n){let r=Math.imul(e|0,374761393)+Math.imul(t|0,668265263)+Math.imul(n|0,1442695041);return r^=r>>>13,r=Math.imul(r,1274126177),r=(r^r>>>16)>>>0,r/4294967296}function re(e,t,n){let r=Math.floor(e),i=Math.floor(t),a=A(e-r),o=A(t-i),s=N(r,i,n),c=N(r+1,i,n),l=N(r,i+1,n),u=N(r+1,i+1,n);return k(k(s,c,a),k(l,u,a),o)}function P(e,t,n,r=4){let i=0,a=.5,o=1,s=0;for(let c=0;c<r;c++)i+=a*re(e*o,t*o,n+c*97),s+=a,a*=.5,o*=2.04;return s>0?i/s:0}function ie(e,t,n=4){return P(e,.37,t,n)}function ae(e){let t=e|0;return()=>{t=t+1831565813|0;let e=Math.imul(t^t>>>15,1|t);return e=e+Math.imul(e^e>>>7,61|e)^e,((e^e>>>14)>>>0)/4294967296}}function F(e,t,n,r,i,a,o){let s=Math.round(r),c=Math.round(i);if(s<0||s>=t||c<0||c>=n||o<=0)return;let l=(c*t+s)*4,u=D(o),d=1-u;e[l]=O(e[l]*d+a[0]*u),e[l+1]=O(e[l+1]*d+a[1]*u),e[l+2]=O(e[l+2]*d+a[2]*u),e[l+3]=255}function I(e,t,n,r,i,a,o,s=1,c=.25){let l=Math.max(.5,a),u=Math.max(0,Math.floor(r-l-1)),d=Math.min(t-1,Math.ceil(r+l+1)),f=Math.max(0,Math.floor(i-l-1)),p=Math.min(n-1,Math.ceil(i+l+1));for(let a=f;a<=p;a++)for(let f=u;f<=d;f++){let u=Math.hypot(f-r,a-i)/l;if(u<=1){let r=c>0?A(D((1-u)/c)):1;F(e,t,n,f,a,o,s*r)}}}function L(e,t,n,r,i,a,o,s,c=1,l=1){let u=Math.max(1,Math.ceil(Math.hypot(a-r,o-i))),d=Math.max(.6,l*.5);for(let l=0;l<=u;l++){let f=l/u,p=k(r,a,f),m=k(i,o,f);d<=1?F(e,t,n,p,m,s,c):I(e,t,n,p,m,d,s,c,.35)}}function oe(e){return e===`botanical-fractal`?`botanical-garden`:e===`wave-field`?`ocean-seascape`:e===`constellation`?`constellation-atlas`:e===`pixel-sprite`?`pixel-scene`:e}function se(e,t=`Artwork`,n){let r=`${t} ${e}`.toLowerCase(),i=`landscape-vista`,a;/\b(logo|brand\s*mark|emblem|monogram|wordmark|app\s+icon|crest)\b/.test(r)?i=`logo-mark`:/\b(book\s+cover|album\s+cover|album\s+art|cover\s+art|box\s+art|game\s+cover|magazine\s+cover)\b/.test(r)?(i=`cover-art`,a=/\b(album|record|vinyl|ep|single|soundtrack)\b/.test(r)?`album`:/\b(game|app|arcade|software)\b/.test(r)?`game`:`book`):/\b(nebula|galaxy|planet|saturn|cosmos|deep\s+space|supernova|black\s+hole)\b/.test(r)?i=`cosmic-nebula`:/\b(constellation|star\s*map|celestial|astrology|night\s+sky\s+chart|zodiac)\b/.test(r)?i=`constellation-atlas`:/\b(city|skyline|architecture|building|greenhouse|cathedral|temple|bridge|arch|monolith|cyberpunk\s+street)\b/.test(r)?i=`architectural-scene`:/\b(ocean|sea|seascape|waves?|coast|beach|lighthouse|surf|aurora\s+water)\b/.test(r)?i=`ocean-seascape`:/\b(mountain|lake|stream|river|creek|waterfall|brook|pond|valley|forest|bioluminescent|alpine|meadow|canyon|desert|sunset|sunrise|landscape|vista|horizon|hills?)\b/.test(r)?i=`landscape-vista`:/\b(flower|garden|botanical|tree|fern|blossom|orchard|leaf|foliage|bonsai|ivy)\b/.test(r)?i=`botanical-garden`:/\b(poster|editorial|bauhaus|swiss|cover|flyer|banner|minimalist\s+graphic)\b/.test(r)?i=`poster-editorial`:/\b(pixel|8-?bit|16-?bit|retro\s+art|sprite)\b/.test(r)?i=`pixel-scene`:/\b(mosaic|mandala|stained\s+glass|geometric|sunburst|kaleidoscope|tessellat)\b/.test(r)?i=`geometric-mosaic`:/\b(abstract|flow|ribbon|fluid|silk|swirl|marble|aura)\b/.test(r)?i=`abstract-flow`:n?.preferredPictureStyle&&(i=n.preferredPictureStyle);let o=`golden-hour`;/\b(night|midnight|starry|nocturne|moon|dark|noir|space|cosmos)\b/.test(r)?o=`midnight`:/\b(twilight|dusk|evening|violet|aurora|mystic)\b/.test(r)?o=`twilight`:/\b(neon|cyber|synthwave|vaporwave|electric|glow)\b/.test(r)?o=`neon`:/\b(day|morning|noon|bright|sunlit|spring|pastel|fresh)\b/.test(r)?o=`daylight`:/\b(sunset|golden|amber|autumn|warm|dawn|sunrise)\b/.test(r)?o=`golden-hour`:n?.preferredPictureLighting&&(o=n.preferredPictureLighting);let s;s=/\b(bioluminescen|glowing\s+(?:stream|river|forest|water)|firefl)/i.test(r)?[`#06131f`,`#0e7490`,`#22d3ee`,`#a7f3d0`]:/\b(sunset|golden|amber|autumn|fire|desert|mars|crimson|warm)\b/.test(r)?[`#1b1126`,`#d95d39`,`#f59e0b`,`#fef3c7`]:/\b(emerald|forest|pine|jade|verdant|moss|botanical|green)\b/.test(r)?[`#071916`,`#0f766e`,`#34d399`,`#ecfdf5`]:/\b(ocean|cobalt|sapphire|ice|arctic|glacier|blue|marine)\b/.test(r)?[`#071324`,`#0284c7`,`#38bdf8`,`#e0f2fe`]:/\b(neon|cyber|violet|magenta|synthwave|nebula|cosmic|purple)\b/.test(r)?[`#0a0618`,`#7c3aed`,`#ec4899`,`#fde68a`]:/\b(monochrome|ink|noir|charcoal|minimal|black\s+and\s+white)\b/.test(r)?[`#0b0d10`,`#334155`,`#94a3b8`,`#f8fafc`]:/\b(pastel|sakura|cherry|blossom|rose|dawn|peach)\b/.test(r)?[`#1f1629`,`#e11d48`,`#fb923c`,`#fff1f2`]:n?.preferredPalette?[...n.preferredPalette]:o===`midnight`?[`#070b18`,`#1d4ed8`,`#38bdf8`,`#f8fafc`]:o===`twilight`?[`#110e24`,`#6366f1`,`#f472b6`,`#fef9c3`]:[`#0b1918`,`#0f766e`,`#f59e0b`,`#fefce8`];let c=800,l=500;i===`logo-mark`||a===`album`||/\b(square|1:1|avatar|icon|album\s+cover)\b/.test(r)?(c=640,l=640):a===`book`||/\b(portrait|vertical|9:16|phone|poster|tall|book\s+cover)\b/.test(r)?(c=512,l=768):/\b(4:3|classic)\b/.test(r)?(c=768,l=576):/\b(16:9|widescreen|cinematic|wallpaper|banner)\b/.test(r)&&(c=896,l=504);let u=4219;for(let t=0;t<e.length;t++)u=Math.imul(u,31)+e.charCodeAt(t)|0;u=Math.abs(u)%99e4+1e3;let d=/\b(mandala|kaleidoscope|sunburst|radial)\b/.test(r)?10:i===`geometric-mosaic`?8:6,f=/\b(detailed|intricate|rich|dense|high\s+detail|lush)\b/.test(r)?82:/\b(minimal|simple|clean|sparse)\b/.test(r)?32:58,p={mediaType:`picture`,generator:i,lighting:o,width:c,height:l,seed:u,symmetry:d,density:f,palette:s,caption:t.slice(0,120),...a?{coverFormat:a}:{}};return i===`logo-mark`?{...p,svgMarkup:le(p)}:p}function ce(e){return String(e||``).replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`)}function le(e){let[t,n,r,i]=e.palette,a=Math.abs(e.seed)%5,o=ce((e.caption||`Verdant`).slice(0,32)),s=ce((e.caption||`V`).trim().charAt(0).toUpperCase()||`V`),c=``;return c=a===0?`
    <polygon points="256,88 392,166 392,322 256,400 120,322 120,166" fill="none" stroke="${r}" stroke-width="14" stroke-linejoin="round"/>
    <polygon points="256,88 392,166 256,244 120,166" fill="${r}" fill-opacity="0.28"/>
    <polygon points="256,244 392,166 392,322 256,400" fill="${n}" fill-opacity="0.55"/>
    <polygon points="256,244 120,166 120,322 256,400" fill="${i}" fill-opacity="0.16"/>
    <circle cx="256" cy="244" r="30" fill="${i}"/>`:a===1?`
    <circle cx="256" cy="244" r="126" fill="none" stroke="${n}" stroke-width="14"/>
    <ellipse cx="256" cy="244" rx="142" ry="62" transform="rotate(-32 256 244)" fill="none" stroke="${r}" stroke-width="12"/>
    <ellipse cx="256" cy="244" rx="142" ry="62" transform="rotate(32 256 244)" fill="none" stroke="${i}" stroke-width="8" stroke-opacity="0.85"/>
    <circle cx="256" cy="244" r="34" fill="${r}"/>`:a===2?`
    <circle cx="256" cy="244" r="144" fill="${n}" fill-opacity="0.22" stroke="${r}" stroke-width="10"/>
    <path d="M256,120 C332,162 344,274 256,364 C168,274 180,162 256,120 Z" fill="${r}" fill-opacity="0.82"/>
    <path d="M256,144 L256,356 M256,214 L302,184 M256,258 L210,228 M256,298 L296,272" stroke="${t}" stroke-width="10" stroke-linecap="round"/>`:a===3?`
    <rect x="148" y="136" width="216" height="216" rx="28" transform="rotate(45 256 244)" fill="${n}" fill-opacity="0.35" stroke="${r}" stroke-width="14"/>
    <rect x="184" y="172" width="144" height="144" rx="18" transform="rotate(45 256 244)" fill="none" stroke="${i}" stroke-width="8" stroke-opacity="0.8"/>
    <text x="256" y="274" text-anchor="middle" fill="${i}" font-family="Inter, system-ui, sans-serif" font-size="96" font-weight="800">${s}</text>`:`
    <circle cx="220" cy="244" r="110" fill="${n}" fill-opacity="0.9"/>
    <circle cx="292" cy="244" r="110" fill="${r}" fill-opacity="0.78"/>
    <path d="M256,154 A110,110 0 0,1 256,334 A110,110 0 0,1 256,154 Z" fill="${i}" fill-opacity="0.92"/>`,`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="${o} logo">
  <rect width="512" height="512" rx="64" fill="${t}"/>
  ${c}
  <text x="256" y="458" text-anchor="middle" fill="${i}" font-family="Inter, system-ui, sans-serif" font-size="28" font-weight="700" letter-spacing="4">${o.toUpperCase()}</text>
</svg>`}function ue(e,t,n){let r=Math.max(64,Math.min(1600,Math.round(t??e.width))),i=Math.max(64,Math.min(1200,Math.round(n??e.height))),a=new Uint8ClampedArray(r*i*4),o=e.seed||4219,s=ae(o),c=oe(e.generator),l=E(e.palette[0],[11,23,20]),u=E(e.palette[1],[16,185,129]),d=E(e.palette[2],[245,158,11]),f=E(e.palette[3],[236,253,245]);if(c===`landscape-vista`){let t=Math.round(i*.62),n=r*(.28+s()*.44),c=i*(.22+s()*.22),p=Math.min(r,i)*.085,m=e.lighting===`midnight`;for(let e=0;e<t;e++){let s=e/Math.max(1,t),h=j(l,j(u,d,A(s*1.15)),s**.85);for(let t=0;t<r;t++){let l=t/r,u=e/i,g=A((P(l*4.5+1.2,u*7.5+.5,o+17,4)-.48)*3.1)*(1-s*.45),_=j(h,j(d,f,.55),g*(m?.22:.48)),v=Math.hypot(t-n,e-c),y=Math.exp(-v/(p*3.2))*(m?.55:.85);if(_=M(_,j(d,f,.65),y),v<p){let e=A((p-v)/(p*.22));_=j(_,f,e)}let b=(e*r+t)*4;a[b]=O(_[0]),a[b+1]=O(_[1]),a[b+2]=O(_[2]),a[b+3]=255}}if(m||e.lighting===`twilight`){let n=Math.max(40,Math.round(e.density*2.5));for(let e=0;e<n;e++)I(a,r,i,s()*r,s()*t*.72,.6+s()*1.4,f,.45+s()*.5,.4)}for(let e=0;e<4;e++){let n=e/3,s=t-(1-n)*i*.22+n*i*.03,c=i*(.21-n*.04),p=j(j(u,d,.22),l,.22+n*.68),m=j(d,f,.4);for(let i=0;i<r;i++){let l=i/r*(2.6+e*1.4)+e*7.3,u=Math.round(s-(ie(l,o+e*211,5)-.35)*c);for(let e=Math.max(0,u);e<t;e++){let o=(e-u)/Math.max(1,t-u),s=e-u<3?.22*(1-n*.5):0,c=j(p,m,(1-n)*.35*o);s>0&&(c=M(c,f,s));let l=(e*r+i)*4;a[l]=O(c[0]),a[l+1]=O(c[1]),a[l+2]=O(c[2]),a[l+3]=255}}}let h=Math.max(24,Math.round(e.density*.9));for(let e=0;e<h;e++){let n=(e%2==0?s()*.34:.66+s()*.34)*r,o=i*(.04+s()*.085),c=t+1;for(let e=0;e<o;e++){let i=e/o,s=i*o*.28*(.7+.3*Math.sin(i*16)),u=Math.round(c-o+e);if(!(u<0||u>=t))for(let e=Math.max(0,Math.round(n-s));e<=Math.min(r-1,Math.round(n+s));e++){let t=(u*r+e)*4;a[t]=O(l[0]*.45),a[t+1]=O(l[1]*.55),a[t+2]=O(l[2]*.55),a[t+3]=255}}}for(let e=t;e<i;e++){let s=(e-t)/Math.max(1,i-t),c=Math.max(0,Math.min(t-1,Math.round(t-(e-t)*.92)));for(let t=0;t<r;t++){let i=Math.sin(e*.55+P(t/36,e/10,o+901,2)*8)*(2+s*12),u=Math.max(0,Math.min(r-1,Math.round(t+i))),p=(c*r+u)*4,m=[a[p],a[p+1],a[p+2]];m=j(m,l,.24+s*.32);let h=Math.exp(-Math.abs(t-n)/(18+s*64))*Math.max(0,Math.sin(e*.9+i));m=M(m,j(d,f,.65),h*.55);let g=(e*r+t)*4;a[g]=O(m[0]),a[g+1]=O(m[1]),a[g+2]=O(m[2]),a[g+3]=255}}let g=`${e.caption??``}`.toLowerCase(),_=/\b(bioluminescen|glow|firefl|luminous|magic)/i.test(g);if(/\b(stream|river|creek|brook|waterfall)/i.test(g)||_){let n=_?[34,224,240]:j(d,f,.55);for(let e=t;e<i;e++){let s=(e-t)/Math.max(1,i-t),c=r*(.5+Math.sin(s*4.2+o*.01)*(.08+s*.14)),l=r*(.025+s*.18),u=Math.max(0,Math.floor(c-l*1.4)),d=Math.min(r-1,Math.ceil(c+l*1.4));for(let t=u;t<=d;t++){let i=Math.abs(t-c)/Math.max(1,l);if(i>1.35)continue;let o=Math.exp(-i*i*2.1),s=.65+.35*Math.sin(e*.45+t*.09),u=(e*r+t)*4,d=M([a[u],a[u+1],a[u+2]],n,o*s*(_?.92:.45));a[u]=O(d[0]),a[u+1]=O(d[1]),a[u+2]=O(d[2])}}if(_){let t=Math.max(48,Math.round(e.density*1.1));for(let e=0;e<t;e++){let t=s()*r,n=i*(.25+s()*.68),o=1.4+s()*2.8,c=e%3==0?[167,243,208]:[56,228,248];I(a,r,i,t,n,o*2.4,c,.22,.85),I(a,r,i,t,n,o,f,.85,.4)}}}}else if(c===`cosmic-nebula`){let t=r*(.56+(s()-.5)*.16),n=i*(.48+(s()-.5)*.12),c=Math.min(r,i)*.21;for(let e=0;e<i;e++){let t=e/i;for(let n=0;n<r;n++){let i=n/r,s=P(i*3.1,t*3.1,o+13,4),c=P(i*3.1+4.2,t*3.1+1.9,o+41,4),p=P(i*3.6+s*1.4,t*3.6+c*1.4,o+77,5),m=P(i*5.2-c,t*5.2+s,o+131,4),h=j(l,u,A((p-.34)*2.4)*.85);h=M(h,d,A((m-.48)*3)*.62),h=M(h,f,A((p*m-.34)*5)*.42);let g=(e*r+n)*4;a[g]=O(h[0]),a[g+1]=O(h[1]),a[g+2]=O(h[2]),a[g+3]=255}}let p=Math.max(90,e.density*4);for(let e=0;e<p;e++){let t=s()*r,n=s()*i,o=s()>.92,c=o?1.8+s()*1.8:.6+s()*1.1,l=e%5==0?d:f;I(a,r,i,t,n,c,l,.55+s()*.45,.45),o&&(L(a,r,i,t-c*6,n,t+c*6,n,l,.55,1),L(a,r,i,t,n-c*6,t,n+c*6,l,.55,1))}let m=-.32,h=Math.cos(m),g=Math.sin(m),_=e=>{let o=c*1.32,s=c*2.18;for(let c=Math.max(0,Math.floor(n-s));c<=Math.min(i-1,Math.ceil(n+s));c++)for(let l=Math.max(0,Math.floor(t-s));l<=Math.min(r-1,Math.ceil(t+s));l++){let u=l-t,p=c-n,m=u*h-p*g,_=(u*g+p*h)*3.1;if(e&&_<0||!e&&_>=0)continue;let v=Math.hypot(m,_);if(v>=o&&v<=s){let e=.5+.5*Math.sin((v-o)*.42),t=(.25+e*.42)*A(Math.min((v-o)/8,(s-v)/10));F(a,r,i,l,c,j(d,f,e*.6),t)}}};_(!1);for(let e=Math.max(0,Math.floor(n-c-2));e<=Math.min(i-1,Math.ceil(n+c+2));e++)for(let s=Math.max(0,Math.floor(t-c-2));s<=Math.min(r-1,Math.ceil(t+c+2));s++){let p=(s-t)/c,m=(e-n)/c,h=p*p+m*m;if(h>1)continue;let g=Math.sqrt(Math.max(0,1-h)),_=D(p*-.55+m*-.35+g*.75),v=j(l,j(u,d,P(p*2.2,m*6.5,o+512,4)),_**.72),y=(1-g)**3*D(_+.2);v=M(v,f,y*.85),F(a,r,i,s,e,v,1)}_(!0)}else if(c===`architectural-scene`){let e=Math.round(i*.7);for(let t=0;t<e;t++){let n=t/Math.max(1,e),i=j(l,j(u,d,.45),n**.9);for(let e=0;e<r;e++){let o=Math.max(0,Math.sin(e/r*5.2-n*2.4+.8))**6,s=M(i,j(d,f,.5),o*.24),c=(t*r+e)*4;a[c]=O(s[0]),a[c+1]=O(s[1]),a[c+2]=O(s[2]),a[c+3]=255}}for(let t=0;t<3;t++){let n=9+t*4,c=j(u,l,.35+t*.28);for(let l=0;l<n;l++){let u=Math.round(r*(.045+s()*.085)),p=Math.round(i*(.16+s()*(.42-t*.07))),m=Math.round(l/n*r+(s()-.5)*28),h=e-p;for(let t=Math.max(0,h);t<e;t++)for(let e=Math.max(0,m);e<Math.min(r,m+u);e++){let n=M(c,f,e-m<u*.22?.14:0),i=(t*r+e)*4;a[i]=O(n[0]),a[i+1]=O(n[1]),a[i+2]=O(n[2]),a[i+3]=255}if(t>=1){for(let n=h+8;n<e-8;n+=10)for(let e=m+5;e<m+u-6;e+=8)if(N(e,n,o+t*31)>.42){let t=N(e,n,o+77)>.3?d:f;for(let o=0;o<5;o++)for(let s=0;s<4;s++)F(a,r,i,e+s,n+o,t,.72)}}}}for(let t=e;t<i;t++){let n=(t-e)/Math.max(1,i-e),o=Math.max(0,Math.min(e-1,Math.round(e-(t-e)*1.15)));for(let e=0;e<r;e++){let i=(o*r+e)*4,s=j([a[i],a[i+1],a[i+2]],l,.35+n*.45),c=(t*r+e)*4;a[c]=O(s[0]),a[c+1]=O(s[1]),a[c+2]=O(s[2]),a[c+3]=255}}}else if(c===`botanical-garden`){for(let e=0;e<i;e++){let t=j(l,u,.25+e/i*.3);for(let n=0;n<r;n++){let i=(e*r+n)*4;a[i]=O(t[0]),a[i+1]=O(t[1]),a[i+2]=O(t[2]),a[i+3]=255}}for(let e=0;e<28;e++)I(a,r,i,s()*r,s()*i*.85,14+s()*44,e%2==0?d:f,.14+s()*.16,.85);let e=(t,n,o,c,p)=>{if(p<=0||o<5)return;let m=t+Math.cos(c)*o,h=n+Math.sin(c)*o,g=j(l,u,.5+(7-p)*.08);if(L(a,r,i,t,n,m,h,g,.92,Math.max(1.2,p*1.35)),p<=3){for(let e=0;e<3;e++){let t=c+(e-1)*.65,n=m+Math.cos(t)*(6+s()*9),o=h+Math.sin(t)*(6+s()*9);I(a,r,i,n,o,4+s()*6,p===1?d:u,.78,.4)}p===1&&s()>.35&&(I(a,r,i,m,h,5+s()*5,f,.9,.55),I(a,r,i,m,h,2.5,d,.95,.3))}let _=.34+s()*.24;e(m,h,o*.74,c-_,p-1),e(m,h,o*.74,c+_,p-1)};e(r*.5,i*.96,i*.25,-Math.PI/2+(s()-.5)*.12,7),e(r*.24,i*.98,i*.17,-Math.PI/2+.18,5),e(r*.76,i*.98,i*.18,-Math.PI/2-.18,5)}else if(c===`ocean-seascape`){let e=Math.round(i*.44),t=r*(.35+s()*.3),n=e-i*.12,c=Math.min(r,i)*.08;for(let i=0;i<e;i++){let o=i/Math.max(1,e),s=j(l,j(u,d,o*.75),o);for(let e=0;e<r;e++){let o=Math.hypot(e-t,i-n),l=M(s,j(d,f,.6),Math.exp(-o/(c*3.5))*.85);o<c&&(l=j(l,f,A((c-o)/(c*.2))));let u=(i*r+e)*4;a[u]=O(l[0]),a[u+1]=O(l[1]),a[u+2]=O(l[2]),a[u+3]=255}}for(let n=e;n<i;n++){let s=(n-e)/Math.max(1,i-e),c=j(u,l,.2+s*.65);for(let e=0;e<r;e++){let i=e/r,l=Math.sin(i*18+s*26+P(i*5,s*6,o+19,3)*5),u=A((l-.62)*3.2),p=Math.exp(-Math.abs(e-t)/(16+s*85))*Math.max(0,l),m=j(c,f,u*(.32+s*.38));m=M(m,j(d,f,.55),p*.7);let h=(n*r+e)*4;a[h]=O(m[0]),a[h+1]=O(m[1]),a[h+2]=O(m[2]),a[h+3]=255}}}else if(c===`abstract-flow`)for(let e=0;e<i;e++){let t=e/i;for(let n=0;n<r;n++){let i=n/r,s=P(i*2.8,t*2.8,o+7,4),c=P(i*3.6+s*2.2,t*3.6-s*1.8,o+67,4),p=(.5+.5*Math.sin((i*6+t*4+c*7.5)*Math.PI))**2.4,m=j(l,u,D(s*1.15));m=j(m,d,p*.68),m=M(m,f,p**4*.45);let h=(e*r+n)*4;a[h]=O(m[0]),a[h+1]=O(m[1]),a[h+2]=O(m[2]),a[h+3]=255}}else if(c===`constellation-atlas`){for(let e=0;e<i;e++){let t=e/i;for(let n=0;n<r;n++){let i=j(l,u,A((P(n/r*3.2,t*3.2,o+44,4)-.42)*2.2)*.42),s=(e*r+n)*4;a[s]=O(i[0]),a[s+1]=O(i[1]),a[s+2]=O(i[2]),a[s+3]=255}}let t=r/2,n=i/2;for(let e=60;e<Math.max(r,i)*.62;e+=70)for(let o=0;o<360;o+=1){let s=o*Math.PI/180;F(a,r,i,t+Math.cos(s)*e,n+Math.sin(s)*e,f,.14)}let c=[],p=Math.max(36,Math.min(90,e.density));for(let e=0;e<p;e++)c.push([r*(.08+s()*.84),i*(.08+s()*.84),1.4+s()*3.2]);let m=(Math.min(r,i)*.24)**2;for(let e=0;e<c.length;e++)for(let t=e+1;t<c.length;t++){let n=c[e][0]-c[t][0],o=c[e][1]-c[t][1];n*n+o*o<m&&L(a,r,i,c[e][0],c[e][1],c[t][0],c[t][1],u,.36,1)}for(let e=0;e<c.length;e++){let[t,n,o]=c[e];I(a,r,i,t,n,o*2.4,e%4==0?d:u,.25,.85),I(a,r,i,t,n,o,e%4==0?d:f,.95,.35)}}else if(c===`logo-mark`){for(let e=0;e<i;e++){let t=j(l,u,e/i*.14);for(let n=0;n<r;n++){let i=(e*r+n)*4;a[i]=O(t[0]),a[i+1]=O(t[1]),a[i+2]=O(t[2]),a[i+3]=255}}let e=r*.5,t=i*.46,n=Math.min(r,i)*.28,s=Math.abs(o)%5;if(s===0){let o=[];for(let r=0;r<6;r++){let i=-Math.PI/2+r*Math.PI/3;o.push([e+Math.cos(i)*n,t+Math.sin(i)*n])}for(let s=0;s<6;s++){let[c,l]=o[s],[p,m]=o[(s+1)%6];L(a,r,i,c,l,p,m,d,.96,Math.max(4,n*.08)),L(a,r,i,e,t,c,l,s%2==0?u:f,.62,Math.max(2,n*.045))}I(a,r,i,e,t,n*.24,f,.96,.06)}else if(s===1){for(let o=0;o<360;o++){let s=o*Math.PI/180;I(a,r,i,e+Math.cos(s)*n,t+Math.sin(s)*n,n*.05,u,.9,.15);let c=Math.cos(s)*n*1.08,l=Math.sin(s)*n*.44,p=c*.85-l*.52,m=c*.52+l*.85;I(a,r,i,e+p,t+m,n*.042,d,.92,.15),I(a,r,i,e+p,t-m,n*.032,f,.78,.15)}I(a,r,i,e,t,n*.28,d,.98,.05)}else if(s===2){I(a,r,i,e,t,n*1.05,u,.28,.04);for(let o=0;o<360;o++){let s=o*Math.PI/180;I(a,r,i,e+Math.cos(s)*n*1.05,t+Math.sin(s)*n*1.05,n*.04,d,.92,.12)}I(a,r,i,e,t,n*.66,d,.88,.08),L(a,r,i,e,t-n*.75,e,t+n*.78,l,.95,Math.max(4,n*.07)),L(a,r,i,e,t-n*.18,e+n*.36,t-n*.42,l,.9,Math.max(3,n*.055)),L(a,r,i,e,t+n*.12,e-n*.36,t-n*.12,l,.9,Math.max(3,n*.055))}else if(s===3){let o=[[e,t-n*1.08],[e+n*1.08,t],[e,t+n*1.08],[e-n*1.08,t]];for(let e=0;e<4;e++)L(a,r,i,o[e][0],o[e][1],o[(e+1)%4][0],o[(e+1)%4][1],d,.96,Math.max(5,n*.09));for(let s=0;s<4;s++){let c=[k(e,o[s][0],.66),k(t,o[s][1],.66)],l=[k(e,o[(s+1)%4][0],.66),k(t,o[(s+1)%4][1],.66)];L(a,r,i,c[0],c[1],l[0],l[1],f,.86,Math.max(3,n*.05))}I(a,r,i,e,t,n*.24,u,.94,.05)}else I(a,r,i,e-n*.3,t,n*.82,u,.92,.03),I(a,r,i,e+n*.3,t,n*.82,d,.84,.03),I(a,r,i,e,t,n*.34,f,.94,.04);let c=Math.round(Math.min(r,i)*.14);L(a,r,i,c,i-c*.85,r-c,i-c*.85,f,.72,2.5)}else if(c===`cover-art`){let t=Math.abs(o)%3==0?`landscape-vista`:Math.abs(o)%3==1?`cosmic-nebula`:`ocean-seascape`,n=ue({...e,generator:t},r,i);a.set(n.rgba);for(let e=0;e<i;e++){let t=e/i,n=t<.28?A(1-t/.28)*.58:0,o=t>.72?A((t-.72)/.28)*.64:0,s=Math.max(n,o);if(!(s<=0))for(let t=0;t<r;t++){let n=(e*r+t)*4;a[n]=O(k(a[n],l[0],s)),a[n+1]=O(k(a[n+1],l[1],s)),a[n+2]=O(k(a[n+2],l[2],s))}}let s=Math.round(Math.min(r,i)*.075);L(a,r,i,s,s,r-s,s,f,.75,2),L(a,r,i,s,i-s,r-s,i-s,d,.92,3.5),L(a,r,i,s,s,s,i-s,f,.32,1.5),L(a,r,i,r-s,s,r-s,i-s,f,.32,1.5),I(a,r,i,r*.5,s+Math.min(r,i)*.08,Math.min(r,i)*.032,d,.94,.12),I(a,r,i,r*.5,s+Math.min(r,i)*.08,Math.min(r,i)*.014,f,.95,.1)}else if(c===`poster-editorial`){for(let e=0;e<i;e++){let t=j(f,l,.08+e/i*.12);for(let n=0;n<r;n++){let i=(e*r+n)*4;a[i]=O(t[0]),a[i+1]=O(t[1]),a[i+2]=O(t[2]),a[i+3]=255}}let e=r*.5,t=i*.46,n=Math.min(r,i)*.32;I(a,r,i,e-n*.22,t,n,l,.96,.02),I(a,r,i,e+n*.28,t-n*.14,n*.72,u,.9,.02),I(a,r,i,e+n*.05,t+n*.22,n*.42,d,.94,.02);let o=Math.round(Math.min(r,i)*.06);L(a,r,i,o,o,r-o,o,l,.85,2.5),L(a,r,i,o,i-o*2.2,r-o,i-o*2.2,l,.85,2),L(a,r,i,o,i-o,r-o,i-o,d,.9,4)}else if(c===`pixel-scene`){let e=Math.max(24,Math.round(i/r*48)),t=r/48,n=i/e,s=Math.round(e*.62);for(let c=0;c<e;c++)for(let e=0;e<48;e++){let p=((e&1)*2+(c&1))/4-.375,m;if(c<s){let t=c/s+p*.14;m=t<.38?l:t<.72?u:d;let n=Math.hypot(e-32.64,c-s*.45);n<4.5?m=f:n<7&&(m=d)}else{let t=Math.round(s+Math.sin(e*.32+o)*3+ie(e*.18,o,2)*5);m=c<t?u:(e+c)%3==0?l:j(l,u,.35)}let h=Math.floor(e*t),g=Math.floor(c*n),_=Math.min(r,Math.ceil((e+1)*t)),v=Math.min(i,Math.ceil((c+1)*n));for(let e=g;e<v;e++)for(let t=h;t<_;t++){let n=(e*r+t)*4;a[n]=O(m[0]),a[n+1]=O(m[1]),a[n+2]=O(m[2]),a[n+3]=255}}}else{let t=r/2,n=i/2,s=Math.hypot(t,n),c=Math.max(4,Math.min(16,e.symmetry||8));for(let e=0;e<i;e++)for(let i=0;i<r;i++){let p=i-t,m=e-n,h=Math.hypot(p,m)/s,g=Math.atan2(m,p),_=Math.abs(g*c/Math.PI%2-1),v=.5+.5*Math.sin(h*22-_*Math.PI*2+o%17),y=.5+.5*Math.cos(h*14+Math.cos(g*c)*1.4),b=A(v*.6+y*.4),x=j(l,u,D((1-h*.65)*b));x=j(x,d,A((y-.58)*3)*(1-h*.4)),(Math.abs(Math.sin(h*28))<.05||Math.abs(Math.sin(g*c))<.04)&&(x=j(x,f,.35));let S=(e*r+i)*4;a[S]=O(x[0]),a[S+1]=O(x[1]),a[S+2]=O(x[2]),a[S+3]=255}}let p=r*.5,m=i*.5,h=1/Math.hypot(p,m);for(let e=0;e<i;e++)for(let t=0;t<r;t++){let n=(e*r+t)*4,i=1-(Math.hypot(t-p,e-m)*h)**2.2*.24,s=(N(t,e,o+4099)-.5)*6;a[n]=O(a[n]*i+s),a[n+1]=O(a[n+1]*i+s),a[n+2]=O(a[n+2]*i+s),a[n+3]=255}return{width:r,height:i,rgba:a}}var de=(()=>{let e=new Uint32Array(256);for(let t=0;t<256;t++){let n=t;for(let e=0;e<8;e++)n=n&1?3988292384^n>>>1:n>>>1;e[t]=n>>>0}return e})();function fe(e){let t=4294967295;for(let n=0;n<e.length;n++)t=de[(t^e[n])&255]^t>>>8;return(t^4294967295)>>>0}function pe(e){let t=1,n=0;for(let r=0;r<e.length;r++)t=(t+e[r])%65521,n=(n+t)%65521;return(n<<16|t)>>>0}function me(e,t){let n=new Uint8Array(12+t.length),r=new DataView(n.buffer);r.setUint32(0,t.length,!1);for(let t=0;t<4;t++)n[4+t]=e.charCodeAt(t);n.set(t,8);let i=fe(n.subarray(4,8+t.length));return r.setUint32(8+t.length,i,!1),n}function he(e){if(typeof Buffer<`u`)return Buffer.from(e.buffer,e.byteOffset,e.byteLength).toString(`base64`);let t=``,n=32768;for(let r=0;r<e.length;r+=n)t+=String.fromCharCode(...e.subarray(r,Math.min(e.length,r+n)));return btoa(t)}function ge(e,t,n){if(typeof document<`u`)try{let r=document.createElement(`canvas`);r.width=t,r.height=n;let i=r.getContext(`2d`);if(i){let a=new ImageData(new Uint8ClampedArray(e),t,n);return i.putImageData(a,0,0),r.toDataURL(`image/png`)}}catch{}let r=t*4,i=new Uint8Array(n*(1+r));for(let t=0;t<n;t++)i[t*(1+r)]=0,i.set(e.subarray(t*r,(t+1)*r),t*(1+r)+1);let a=65535,o=Math.max(1,Math.ceil(i.length/a)),s=new Uint8Array(2+i.length+o*5+4);s[0]=120,s[1]=1;let c=2;for(let e=0;e<i.length;e+=a){let t=Math.min(a,i.length-e),n=+(e+t>=i.length);s[c++]=n,s[c++]=t&255,s[c++]=t>>>8&255;let r=~t&65535;s[c++]=r&255,s[c++]=r>>>8&255,s.set(i.subarray(e,e+t),c),c+=t}let l=pe(i);new DataView(s.buffer).setUint32(c,l,!1);let u=new Uint8Array([137,80,78,71,13,10,26,10]),d=new Uint8Array(13),f=new DataView(d.buffer);f.setUint32(0,t,!1),f.setUint32(4,n,!1),d[8]=8,d[9]=6,d[10]=0,d[11]=0,d[12]=0;let p=me(`IHDR`,d),m=me(`IDAT`,s),h=me(`IEND`,new Uint8Array),g=new Uint8Array(u.length+p.length+m.length+h.length),_=0;return g.set(u,_),_+=u.length,g.set(p,_),_+=p.length,g.set(m,_),_+=m.length,g.set(h,_),`data:image/png;base64,${he(g)}`}function _e(e,t,n,r=256){let i=Math.min(1,r/Math.max(1,t,n)),a=Math.max(48,Math.round(t*i)),o=Math.max(48,Math.round(n*i));if(typeof document<`u`)try{let r=document.createElement(`canvas`);r.width=t,r.height=n;let i=r.getContext(`2d`);if(i){i.putImageData(new ImageData(new Uint8ClampedArray(e),t,n),0,0);let s=document.createElement(`canvas`);s.width=a,s.height=o;let c=s.getContext(`2d`);if(c){c.drawImage(r,0,0,a,o);let e=s.toDataURL(`image/jpeg`,.78);return e.startsWith(`data:image/jpeg;base64,`)?e:s.toDataURL(`image/png`)}}}catch{}let s=new Uint8ClampedArray(a*o*4);for(let r=0;r<o;r++){let i=Math.min(n-1,Math.floor(r/o*n));for(let n=0;n<a;n++){let o=Math.min(t-1,Math.floor(n/a*t)),c=(i*t+o)*4,l=(r*a+n)*4;s[l]=e[c],s[l+1]=e[c+1],s[l+2]=e[c+2],s[l+3]=255}}return ge(s,a,o)}async function ve(e,t){let n=t?.maxPreviewDim??640,r=Math.min(1,n/Math.max(e.width,e.height)),i=Math.max(160,Math.round(e.width*r)),a=Math.max(120,Math.round(e.height*r)),o=!!(t?.neuralLayer&&t.neuralLayer.width>0&&t.neuralLayer.height>0&&t.neuralLayer.rgba.length>=t.neuralLayer.width*t.neuralLayer.height*4),s=(e,t,n)=>{let r=new Uint8ClampedArray(t*n*4),i=e.width,a=e.height,o=i>1&&t>1?(i-1)/(t-1):0,s=a>1&&n>1?(a-1)/(n-1):0;for(let c=0;c<n;c++){let n=c*s,l=Math.floor(n),u=Math.min(a-1,l+1),d=n-l;for(let n=0;n<t;n++){let a=n*o,s=Math.floor(a),f=Math.min(i-1,s+1),p=a-s,m=(l*i+s)*4,h=(l*i+f)*4,g=(u*i+s)*4,_=(u*i+f)*4,v=(c*t+n)*4;for(let t=0;t<3;t++){let n=k(e.rgba[m+t],e.rgba[h+t],p),i=k(e.rgba[g+t],e.rgba[_+t],p);r[v+t]=O(k(n,i,d))}r[v+3]=255}}return r},c=(n,r,i)=>{let a=t?.neuralLayer;if(!a||a.width<=0||a.height<=0||a.rgba.length<a.width*a.height*4)return!1;let o=s(a,r,i);if(e.generator===`logo-mark`){let e=.08;for(let t=0;t<n.length;t+=4)n[t]=O(k(n[t],o[t],e)),n[t+1]=O(k(n[t+1],o[t+1],e)),n[t+2]=O(k(n[t+2],o[t+2],e));return!0}if(e.generator===`cover-art`){let e=Math.floor(i*.72);for(let t=0;t<i;t++)for(let a=0;a<r;a++){let s=(t*r+a)*4;if(t<e)n[s]=o[s],n[s+1]=o[s+1],n[s+2]=o[s+2],n[s+3]=255;else{let r=.25+.45*((t-e)/Math.max(1,i-e));n[s]=O(k(o[s],n[s],r)),n[s+1]=O(k(o[s+1],n[s+1],r)),n[s+2]=O(k(o[s+2],n[s+2],r)),n[s+3]=255}}return!0}return n.set(o),!0},l=e.generator===`logo-mark`&&!e.svgMarkup?{...e,svgMarkup:le(e)}:e,u=o&&e.generator!==`logo-mark`&&e.generator!==`cover-art`?{width:i,height:a,rgba:s(t.neuralLayer,i,a)}:ue(l,i,a),d=o&&e.generator!==`logo-mark`&&e.generator!==`cover-art`?!0:c(u.rgba,u.width,u.height),f=await w({rgba:u.rgba,width:u.width,height:u.height});return!f.coherent&&!d&&(l={...l,seed:(l.seed*1664525+1013904223>>>0)%99e4+1e3,density:Math.min(100,l.density+18),palette:[l.palette[0],l.palette[1],l.palette[2],`#f8fafc`]},u=ue(l,i,a),d=c(u.rgba,u.width,u.height),f=await w({rgba:u.rgba,width:u.width,height:u.height})),d&&e.generator!==`logo-mark`&&(l={...l,reconciledImageDataUrl:_e(u.rgba,u.width,u.height,Math.min(512,n))}),{width:u.width,height:u.height,rgba:u.rgba,pngDataUrl:ge(u.rgba,u.width,u.height),coherence:f,weights:l}}function R(e){return JSON.stringify(e).replace(/<\//g,`<\\/`)}var z=`
let sfxEnabled = true, sfxCtx = null;
function disposeGameAudio() {
  if (sfxCtx && sfxCtx.state !== 'closed') {
    try { void sfxCtx.close(); } catch (_) {}
  }
  sfxCtx = null;
}
window.addEventListener('pagehide', disposeGameAudio);
window.addEventListener('beforeunload', disposeGameAudio);
function playSfx(freq, dur = 0.08, type = 'triangle', gain = 0.08) {
  if (!sfxEnabled) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!sfxCtx || sfxCtx.state === 'closed') sfxCtx = new AC();
    if (sfxCtx.state === 'suspended') void sfxCtx.resume();
    const osc = sfxCtx.createOscillator(), g = sfxCtx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, sfxCtx.currentTime);
    g.gain.setValueAtTime(gain, sfxCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0005, sfxCtx.currentTime + dur);
    osc.connect(g); g.connect(sfxCtx.destination);
    osc.start(); osc.stop(sfxCtx.currentTime + dur + 0.01);
  } catch (_) {}
}
`;function ye(e){return`
const W = ${R(e)};
const root = document.getElementById('organ-root');
${z}
let rows = W.rows, cols = W.cols, mines = W.mines;
let board = [], revealed = [], flagged = [], firstClick = true, over = false, won = false;
let flagMode = false, elapsed = 0, timerId = null, bestTimes = {};

async function loadBest() {
  try { const b = await window.verdant?.storage?.get('bestTimes'); if (b && typeof b === 'object') { bestTimes = b; render(); } } catch (_) {}
}
function saveBest(key, sec) {
  if (bestTimes[key] === undefined || sec < bestTimes[key]) {
    bestTimes[key] = sec;
    try { window.verdant?.storage?.set('bestTimes', bestTimes); } catch (_) {}
  }
}
function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }
function startTimer() {
  if (!W.showTimer || timerId) return;
  timerId = setInterval(() => { elapsed += 1; updateHud(); }, 1000);
}
function syncModel(statusCode) {
  try { if (globalThis.prism?.invoke) void globalThis.prism.invoke(rows + ' ' + cols + ' ' + mines + ' ' + statusCode).catch(() => {}); } catch (_) {}
}
function neighbors(r, c) {
  const out = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (dr === 0 && dc === 0) continue;
    const nr = r + dr, nc = c + dc;
    if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) out.push([nr, nc]);
  }
  return out;
}
function placeMines(safeR, safeC) {
  const forbidden = new Set();
  if (W.firstClickSafe) {
    forbidden.add(safeR + ',' + safeC);
    for (const [nr, nc] of neighbors(safeR, safeC)) forbidden.add(nr + ',' + nc);
  }
  const pool = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!forbidden.has(r + ',' + c)) pool.push([r, c]);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const target = Math.min(mines, pool.length);
  for (let i = 0; i < target; i++) board[pool[i][0]][pool[i][1]] = -1;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (board[r][c] === -1) continue;
    let cnt = 0;
    for (const [nr, nc] of neighbors(r, c)) if (board[nr][nc] === -1) cnt += 1;
    board[r][c] = cnt;
  }
}
function initGame(r = rows, c = cols, m = mines) {
  rows = r; cols = c; mines = Math.min(m, Math.max(1, r * c - 9));
  stopTimer(); elapsed = 0; firstClick = true; over = false; won = false;
  board = Array.from({ length: rows }, () => Array(cols).fill(0));
  revealed = Array.from({ length: rows }, () => Array(cols).fill(false));
  flagged = Array.from({ length: rows }, () => Array(cols).fill(false));
  render();
}
function revealCell(r, c) {
  if (over || flagged[r][c]) return;
  if (firstClick) { firstClick = false; placeMines(r, c); startTimer(); }
  if (revealed[r][c]) {
    if (W.chordReveal && board[r][c] > 0) {
      const adj = neighbors(r, c);
      if (adj.filter(([nr, nc]) => flagged[nr][nc]).length === board[r][c]) {
        for (const [nr, nc] of adj) if (!revealed[nr][nc] && !flagged[nr][nc]) revealCell(nr, nc);
      }
    }
    return;
  }
  if (board[r][c] === -1) {
    over = true; won = false; stopTimer(); playSfx(140, 0.24, 'sawtooth', 0.11);
    for (let rr = 0; rr < rows; rr++) for (let cc = 0; cc < cols; cc++) if (board[rr][cc] === -1) revealed[rr][cc] = true;
    syncModel(2); render(); return;
  }
  const queue = [[r, c]];
  while (queue.length > 0) {
    const [cr, cc] = queue.shift();
    if (revealed[cr][cc] || flagged[cr][cc]) continue;
    revealed[cr][cc] = true;
    if (W.floodReveal && board[cr][cc] === 0) {
      for (const [nr, nc] of neighbors(cr, cc)) if (!revealed[nr][nc] && !flagged[nr][nc]) queue.push([nr, nc]);
    }
  }
  playSfx(480, 0.04, 'sine', 0.05);
  let safeLeft = 0;
  for (let rr = 0; rr < rows; rr++) for (let cc = 0; cc < cols; cc++) if (board[rr][cc] !== -1 && !revealed[rr][cc]) safeLeft += 1;
  if (safeLeft === 0) {
    over = true; won = true; stopTimer(); playSfx(660, 0.18, 'triangle', 0.1);
    saveBest(rows + 'x' + cols + 'x' + mines, elapsed);
    for (let rr = 0; rr < rows; rr++) for (let cc = 0; cc < cols; cc++) if (board[rr][cc] === -1) flagged[rr][cc] = true;
    syncModel(1);
  }
  render();
}
function toggleFlag(r, c) {
  if (over || revealed[r][c]) return;
  flagged[r][c] = !flagged[r][c];
  playSfx(320, 0.04, 'square', 0.04);
  render();
}
function updateHud() { const t = document.getElementById('ms-timer'); if (t) t.textContent = elapsed + 's'; }
function render() {
  const remaining = mines - flagged.flat().filter(Boolean).length;
  const best = bestTimes[rows + 'x' + cols + 'x' + mines];
  const statusText = over ? (won ? 'Cleared! You won!' : 'Hit a mine — try again!') : 'Active';
  const cellPx = cols > 18 ? 24 : cols > 12 ? 28 : 32;
  root.innerHTML = '';

  const hud = document.createElement('div');
  hud.className = 'organ-row'; hud.style.justifyContent = 'space-between'; hud.style.marginBottom = '12px';
  const stats = document.createElement('div'); stats.className = 'organ-row';
  stats.innerHTML =
    '<span class="organ-pill">Mines: ' + remaining + '</span>' +
    (W.showTimer ? '<span class="organ-pill">Time: <span id="ms-timer">' + elapsed + 's</span></span>' : '') +
    (best !== undefined ? '<span class="organ-pill">Best: ' + best + 's</span>' : '') +
    '<span class="organ-pill" style="' + (over ? (won ? 'border-color:#10b981;color:#10b981' : 'border-color:#dc2626;color:#dc2626') : '') + '">' + statusText + '</span>';
  hud.appendChild(stats);

  const controls = document.createElement('div'); controls.className = 'organ-row';
  const sfxBtn = document.createElement('button'); sfxBtn.type = 'button'; sfxBtn.className = 'organ-btn';
  sfxBtn.textContent = sfxEnabled ? 'Sound: ON' : 'Sound: OFF';
  sfxBtn.onclick = () => { sfxEnabled = !sfxEnabled; render(); };
  const flagBtn = document.createElement('button'); flagBtn.type = 'button'; flagBtn.className = 'organ-btn' + (flagMode ? ' primary' : '');
  flagBtn.textContent = flagMode ? 'Flag Mode: ON' : 'Flag Mode';
  flagBtn.onclick = () => { flagMode = !flagMode; render(); };
  const newBtn = document.createElement('button'); newBtn.type = 'button'; newBtn.className = 'organ-btn primary';
  newBtn.textContent = 'New Game'; newBtn.onclick = () => initGame();
  controls.append(sfxBtn, flagBtn, newBtn); hud.appendChild(controls); root.appendChild(hud);

  if (W.presets && W.presets.length > 0) {
    const presetRow = document.createElement('div'); presetRow.className = 'organ-row'; presetRow.style.marginBottom = '12px';
    for (const pr of W.presets) {
      const b = document.createElement('button'); b.type = 'button';
      const active = pr.rows === rows && pr.cols === cols && pr.mines === mines;
      b.className = 'organ-btn' + (active ? ' primary' : '');
      b.textContent = pr.label + ' (' + pr.rows + '×' + pr.cols + ' · ' + pr.mines + ')';
      b.onclick = () => initGame(pr.rows, pr.cols, pr.mines);
      presetRow.appendChild(b);
    }
    root.appendChild(presetRow);
  }

  const wrap = document.createElement('div'); wrap.style.overflowX = 'auto'; wrap.style.paddingBottom = '6px';
  const grid = document.createElement('div'); grid.className = 'ms-grid';
  grid.style.gridTemplateColumns = 'repeat(' + cols + ', ' + cellPx + 'px)';
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const btn = document.createElement('button'); btn.type = 'button';
    btn.style.width = cellPx + 'px'; btn.style.height = cellPx + 'px';
    const isRev = revealed[r][c], isFlag = flagged[r][c], val = board[r][c];
    btn.className = 'ms-cell' + (isRev ? (val === -1 ? ' rev mine' : ' rev ms-n' + val) : isFlag ? ' flag' : '');
    btn.textContent = isRev ? (val === -1 ? '✹' : val > 0 ? String(val) : '') : (isFlag ? '⚑' : '');
    btn.setAttribute('aria-label', 'Row ' + (r + 1) + ' Col ' + (c + 1));
    btn.onclick = () => (flagMode ? toggleFlag(r, c) : revealCell(r, c));
    btn.oncontextmenu = (ev) => { ev.preventDefault(); toggleFlag(r, c); };
    grid.appendChild(btn);
  }
  wrap.appendChild(grid); root.appendChild(wrap);
  const hint = document.createElement('p'); hint.className = 'organ-sub'; hint.style.textAlign = 'center'; hint.style.marginTop = '10px';
  hint.textContent = 'Left-click to reveal · Right-click (or Flag Mode) to mark mines · Click a revealed number to chord';
  root.appendChild(hint);
}
initGame();
loadBest();
`}function be(e){return`
const W = ${R(e)};
const root = document.getElementById('organ-root');
${z}
let grid = [], turn = 1, winner = 0, draws = 0, score = [0, 0, 0], winCells = [], vsCpu = W.vsCpu;

function resetBoard() {
  grid = Array.from({ length: W.rows }, () => Array(W.cols).fill(0));
  turn = 1; winner = 0; winCells = []; render();
}
function findWinLine(p) {
  const dirs = [[0,1],[1,0],[1,1],[1,-1]];
  for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) {
    if (grid[r][c] !== p) continue;
    for (const [dr, dc] of dirs) {
      const line = [[r, c]];
      for (let k = 1; k < W.winLength; k++) {
        const nr = r + dr * k, nc = c + dc * k;
        if (nr < 0 || nr >= W.rows || nc < 0 || nc >= W.cols || grid[nr][nc] !== p) break;
        line.push([nr, nc]);
      }
      if (line.length >= W.winLength) return line;
    }
  }
  return null;
}
function listLegalMoves() {
  const out = [];
  if (W.gravity) {
    for (let c = 0; c < W.cols; c++) {
      for (let r = W.rows - 1; r >= 0; r--) {
        if (grid[r][c] === 0) { out.push([r, c]); break; }
      }
    }
  } else {
    for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) if (grid[r][c] === 0) out.push([r, c]);
  }
  return out;
}
function scoreHeuristic(player) {
  let pts = 0;
  const opp = player === 2 ? 1 : 2;
  const dirs = [[0,1],[1,0],[1,1],[1,-1]];
  const midC = (W.cols - 1) / 2, midR = (W.rows - 1) / 2;
  for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) {
    if (grid[r][c] === player) pts += Math.max(0, 4 - Math.abs(c - midC) - Math.abs(r - midR) * 0.5);
    for (const [dr, dc] of dirs) {
      let own = 0, foe = 0;
      for (let k = 0; k < W.winLength; k++) {
        const nr = r + dr * k, nc = c + dc * k;
        if (nr < 0 || nr >= W.rows || nc < 0 || nc >= W.cols) { own = -1; break; }
        if (grid[nr][nc] === player) own += 1;
        else if (grid[nr][nc] === opp) foe += 1;
      }
      if (own < 0) continue;
      if (own > 0 && foe === 0) pts += Math.pow(6, own);
      else if (foe > 0 && own === 0) pts -= Math.pow(6.5, foe);
    }
  }
  return pts;
}
function chooseTacticalCpuMove() {
  const moves = listLegalMoves();
  if (moves.length === 0) return null;
  // 1. Take immediate winning move
  for (const [r, c] of moves) {
    grid[r][c] = 2;
    const w = findWinLine(2);
    grid[r][c] = 0;
    if (w) return [r, c];
  }
  // 2. Block immediate opponent winning threat
  for (const [r, c] of moves) {
    grid[r][c] = 1;
    const w = findWinLine(1);
    grid[r][c] = 0;
    if (w) return [r, c];
  }
  // 3. Depth-bounded minimax alpha-beta tactical search
  const maxDepth = W.rows * W.cols <= 9 ? 5 : 3;
  function minimax(depth, alpha, beta, maximizing) {
    if (findWinLine(2)) return 100000 + depth;
    if (findWinLine(1)) return -100000 - depth;
    const legal = listLegalMoves();
    if (depth === 0 || legal.length === 0) return scoreHeuristic(2);
    if (maximizing) {
      let best = -Infinity;
      for (const [mr, mc] of legal) {
        grid[mr][mc] = 2;
        const val = minimax(depth - 1, alpha, beta, false);
        grid[mr][mc] = 0;
        if (val > best) best = val;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (const [mr, mc] of legal) {
        grid[mr][mc] = 1;
        const val = minimax(depth - 1, alpha, beta, true);
        grid[mr][mc] = 0;
        if (val < best) best = val;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  }
  let bestMove = moves[0], bestVal = -Infinity;
  for (const [r, c] of moves) {
    grid[r][c] = 2;
    const val = minimax(maxDepth - 1, -Infinity, Infinity, false);
    grid[r][c] = 0;
    if (val > bestVal) { bestVal = val; bestMove = [r, c]; }
  }
  return bestMove;
}
function playAt(r, c) {
  if (winner !== 0) return;
  let tr = r;
  if (W.gravity) {
    tr = -1;
    for (let rr = W.rows - 1; rr >= 0; rr--) if (grid[rr][c] === 0) { tr = rr; break; }
    if (tr < 0) return;
  } else if (grid[tr][c] !== 0) return;
  grid[tr][c] = turn;
  playSfx(turn === 1 ? 440 : 349, 0.05, 'triangle', 0.06);
  const line = findWinLine(turn);
  if (line) { winner = turn; winCells = line; score[turn] += 1; playSfx(660, 0.2, 'triangle', 0.1); render(); return; }
  if (grid.flat().every((v) => v !== 0)) { winner = -1; draws += 1; render(); return; }
  turn = turn === 1 ? 2 : 1;
  render();
  if (vsCpu && turn === 2 && winner === 0) {
    setTimeout(() => {
      const pick = chooseTacticalCpuMove();
      if (pick) playAt(pick[0], pick[1]);
    }, 180);
  }
}
function render() {
  root.innerHTML = '';
  const top = document.createElement('div'); top.className = 'organ-row'; top.style.justifyContent = 'space-between'; top.style.marginBottom = '12px';
  const p2Name = vsCpu ? 'Computer' : 'Player 2';
  const status = winner === -1 ? 'Draw!' : winner === 1 ? W.p1Label + ' wins!' : winner === 2 ? p2Name + ' wins!' : (turn === 1 ? W.p1Label : p2Name) + "'s turn";
  top.innerHTML = '<div class="organ-row"><span class="organ-pill">' + W.p1Label + ': ' + score[1] + '</span><span class="organ-pill">' + p2Name + ': ' + score[2] + '</span><span class="organ-pill">Draws: ' + draws + '</span><span class="organ-pill">' + status + '</span></div>';
  const ctrls = document.createElement('div'); ctrls.className = 'organ-row';
  const modeBtn = document.createElement('button'); modeBtn.className = 'organ-btn'; modeBtn.textContent = vsCpu ? 'vs Computer' : '2 Players';
  modeBtn.onclick = () => { vsCpu = !vsCpu; resetBoard(); };
  const btn = document.createElement('button'); btn.className = 'organ-btn primary'; btn.textContent = 'New Round'; btn.onclick = resetBoard;
  ctrls.append(modeBtn, btn); top.appendChild(ctrls); root.appendChild(top);

  const cellPx = W.cols <= 4 ? 68 : W.cols <= 7 ? 46 : 36;
  const winSet = new Set(winCells.map(([r, c]) => r + ',' + c));
  const g = document.createElement('div'); g.className = 'ms-grid';
  g.style.gridTemplateColumns = 'repeat(' + W.cols + ', ' + cellPx + 'px)';
  for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) {
    const b = document.createElement('button'); b.className = 'ms-cell';
    b.style.width = cellPx + 'px'; b.style.height = cellPx + 'px'; b.style.fontSize = cellPx > 50 ? '26px' : '18px';
    if (winSet.has(r + ',' + c)) { b.style.borderColor = '#10b981'; b.style.background = 'rgba(16,185,129,0.22)'; }
    const v = grid[r][c];
    b.textContent = v === 1 ? (W.gravity ? '●' : 'X') : v === 2 ? (W.gravity ? '●' : 'O') : '';
    b.style.color = v === 1 ? '#10b981' : v === 2 ? '#f59e0b' : 'inherit';
    b.onclick = () => playAt(r, c);
    g.appendChild(b);
  }
  root.appendChild(g);
}
resetBoard();
`}function xe(e){return e.variant===`memory-match`?`
const W = ${R(e)};
const root = document.getElementById('organ-root');
${z}
const SYMBOLS = ['✦','◈','▲','●','✿','☀','☾','⚑','❖','★','⬡','⚡','♫','☂','☘','♛','⚓','⚙'];
let cards = [], flipped = [], matched = new Set(), moves = 0, bestMoves = null, lock = false, elapsed = 0, timerId = null;

async function loadBest() {
  try { const b = await window.verdant?.storage?.get('memoryBest'); if (typeof b === 'number') { bestMoves = b; render(); } } catch (_) {}
}
function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }
function initMemory() {
  stopTimer(); elapsed = 0; moves = 0; flipped = []; matched = new Set(); lock = false;
  const total = Math.max(4, Math.floor((W.rows * W.cols) / 2) * 2);
  const pairCount = total / 2;
  const deck = [];
  for (let i = 0; i < pairCount; i++) { const sym = SYMBOLS[i % SYMBOLS.length]; deck.push(sym, sym); }
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  cards = deck;
  render();
}
function flipCard(idx) {
  if (lock || matched.has(idx) || flipped.includes(idx)) return;
  if (!timerId) timerId = setInterval(() => { elapsed += 1; const el = document.getElementById('mem-timer'); if (el) el.textContent = elapsed + 's'; }, 1000);
  flipped.push(idx);
  playSfx(420, 0.05, 'sine', 0.06);
  render();
  if (flipped.length === 2) {
    moves += 1;
    const [a, b] = flipped;
    if (cards[a] === cards[b]) {
      matched.add(a); matched.add(b); flipped = [];
      playSfx(660, 0.12, 'triangle', 0.08);
      if (matched.size === cards.length) {
        stopTimer();
        if (bestMoves === null || moves < bestMoves) {
          bestMoves = moves;
          try { window.verdant?.storage?.set('memoryBest', bestMoves); } catch (_) {}
        }
      }
      render();
    } else {
      lock = true;
      setTimeout(() => { flipped = []; lock = false; render(); }, 650);
    }
  }
}
function render() {
  const won = matched.size === cards.length && cards.length > 0;
  root.innerHTML = '';
  const top = document.createElement('div'); top.className = 'organ-row'; top.style.justifyContent = 'space-between'; top.style.marginBottom = '12px';
  top.innerHTML =
    '<div class="organ-row">' +
    '<span class="organ-pill">Pairs: ' + (matched.size / 2) + ' / ' + (cards.length / 2) + '</span>' +
    '<span class="organ-pill">Moves: ' + moves + '</span>' +
    '<span class="organ-pill">Time: <span id="mem-timer">' + elapsed + 's</span></span>' +
    (bestMoves !== null ? '<span class="organ-pill">Best: ' + bestMoves + ' moves</span>' : '') +
    (won ? '<span class="organ-pill" style="border-color:#10b981;color:#10b981">All Matched!</span>' : '') +
    '</div>';
  const reset = document.createElement('button'); reset.className = 'organ-btn primary'; reset.textContent = 'New Deck'; reset.onclick = initMemory;
  top.appendChild(reset); root.appendChild(top);

  const g = document.createElement('div'); g.className = 'ms-grid';
  g.style.gridTemplateColumns = 'repeat(' + W.cols + ', 64px)';
  cards.forEach((sym, idx) => {
    const show = matched.has(idx) || flipped.includes(idx);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ms-cell';
    b.style.width = '64px'; b.style.height = '64px'; b.style.fontSize = '24px';
    b.style.background = matched.has(idx) ? 'rgba(16,185,129,0.22)' : show ? 'var(--v-surface)' : 'var(--v-surface-alt)';
    if (matched.has(idx)) b.style.borderColor = '#10b981';
    b.textContent = show ? sym : '?';
    b.setAttribute('aria-label', show ? 'Card ' + sym : 'Hidden card ' + (idx + 1));
    b.onclick = () => flipCard(idx);
    g.appendChild(b);
  });
  root.appendChild(g);
}
initMemory();
loadBest();
`:`
const W = ${R(e)};
const root = document.getElementById('organ-root');
${z}
let board = [], moves = 0, score = 0, bestScore = 0, won = false;

async function loadBest() {
  try { const b = await window.verdant?.storage?.get('puzzleBest'); if (typeof b === 'number') { bestScore = b; render(); } } catch (_) {}
}
function saveBest(s) {
  if (s > bestScore) { bestScore = s; try { window.verdant?.storage?.set('puzzleBest', bestScore); } catch (_) {} }
}
function initLightsOut() {
  board = Array.from({ length: W.rows }, () => Array(W.cols).fill(false));
  for (let i = 0; i < W.rows + W.cols; i++) toggleLight(Math.floor(Math.random() * W.rows), Math.floor(Math.random() * W.cols), true);
  moves = 0; won = false; render();
}
function toggleLight(r, c, silent) {
  for (const [dr, dc] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]) {
    const nr = r + dr, nc = c + dc;
    if (nr >= 0 && nr < W.rows && nc >= 0 && nc < W.cols) board[nr][nc] = !board[nr][nc];
  }
  if (!silent) { moves += 1; playSfx(360, 0.05); won = board.flat().every((v) => !v); render(); }
}
function init2048() {
  board = Array.from({ length: W.rows }, () => Array(W.cols).fill(0));
  score = 0; moves = 0; won = false; spawn2048(); spawn2048(); render();
}
function spawn2048() {
  const empty = [];
  for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) if (board[r][c] === 0) empty.push([r, c]);
  if (empty.length > 0) { const [r, c] = empty[Math.floor(Math.random() * empty.length)]; board[r][c] = Math.random() < 0.9 ? 2 : 4; }
}
function slideRow(arr) {
  const nums = arr.filter((v) => v > 0);
  const out = [];
  for (let i = 0; i < nums.length; i++) {
    if (nums[i] === nums[i + 1]) { const m = nums[i] * 2; score += m; saveBest(score); if (m >= W.targetScore) won = true; out.push(m); i += 1; }
    else out.push(nums[i]);
  }
  while (out.length < arr.length) out.push(0);
  return out;
}
function move2048(dir) {
  const before = JSON.stringify(board);
  if (dir === 'left') for (let r = 0; r < W.rows; r++) board[r] = slideRow(board[r]);
  if (dir === 'right') for (let r = 0; r < W.rows; r++) board[r] = slideRow([...board[r]].reverse()).reverse();
  if (dir === 'up') for (let c = 0; c < W.cols; c++) { const col = slideRow(board.map((r) => r[c])); for (let r = 0; r < W.rows; r++) board[r][c] = col[r]; }
  if (dir === 'down') for (let c = 0; c < W.cols; c++) { const col = slideRow(board.map((r) => r[c]).reverse()).reverse(); for (let r = 0; r < W.rows; r++) board[r][c] = col[r]; }
  if (JSON.stringify(board) !== before) { moves += 1; playSfx(440, 0.04); spawn2048(); render(); }
}
function render() {
  root.innerHTML = '';
  const top = document.createElement('div'); top.className = 'organ-row'; top.style.justifyContent = 'space-between'; top.style.marginBottom = '12px';
  top.innerHTML = '<div class="organ-row"><span class="organ-pill">Moves: ' + moves + '</span>' + (W.variant === 'merge-2048' ? '<span class="organ-pill">Score: ' + score + '</span><span class="organ-pill">Best: ' + bestScore + '</span>' : '') + (won ? '<span class="organ-pill" style="color:#10b981;border-color:#10b981">Solved!</span>' : '') + '</div>';
  const reset = document.createElement('button'); reset.className = 'organ-btn primary'; reset.textContent = 'Reset';
  reset.onclick = () => (W.variant === 'lights-out' ? initLightsOut() : init2048());
  top.appendChild(reset); root.appendChild(top);

  const g = document.createElement('div'); g.className = 'ms-grid';
  g.style.gridTemplateColumns = 'repeat(' + W.cols + ', 58px)';
  for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) {
    const b = document.createElement('button'); b.className = 'ms-cell'; b.style.width = '58px'; b.style.height = '58px';
    if (W.variant === 'lights-out') {
      b.style.background = board[r][c] ? 'var(--v-accent)' : 'var(--v-surface-alt)';
      b.onclick = () => toggleLight(r, c, false);
    } else {
      const v = board[r][c];
      b.textContent = v ? String(v) : '';
      b.style.fontSize = v >= 1024 ? '14px' : '18px';
      if (v > 0) b.style.background = 'rgba(16,185,129,' + Math.min(0.85, 0.14 + Math.log2(v) * 0.08) + ')';
    }
    g.appendChild(b);
  }
  root.appendChild(g);
  if (W.variant !== 'lights-out') {
    const ctrls = document.createElement('div'); ctrls.className = 'organ-row'; ctrls.style.justifyContent = 'center'; ctrls.style.marginTop = '12px';
    for (const d of ['left','up','down','right']) {
      const b = document.createElement('button'); b.className = 'organ-btn'; b.textContent = d.toUpperCase(); b.onclick = () => move2048(d); ctrls.appendChild(b);
    }
    root.appendChild(ctrls);
  }
}
window.addEventListener('keydown', (e) => {
  if (W.variant === 'lights-out') return;
  const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  if (map[e.key]) { e.preventDefault(); move2048(map[e.key]); }
});
if (W.variant === 'lights-out') initLightsOut(); else init2048();
loadBest();
`}function Se(e){return e.variant===`breakout`?`
const W = ${R(e)};
const root = document.getElementById('organ-root');
${z}
let score = 0, best = 0, lives = W.lives || 3, level = 1, paused = false, over = false;
const cw = 560, ch = 380;
const paddle = { x: cw / 2 - 48, y: ch - 26, w: 96, h: 12 };
let ball = { x: cw / 2, y: ch - 44, vx: 3.4, vy: -3.8, r: 7 };
let bricks = [], keys = { left: false, right: false };

const COLORS = ['#ef4444','#f59e0b','#10b981','#38bdf8','#a855f7'];
function buildBricks() {
  bricks = [];
  const rows = Math.min(7, 4 + level), cols = 9, pad = 6, bw = (cw - 32 - pad * (cols - 1)) / cols, bh = 18;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    bricks.push({ x: 16 + c * (bw + pad), y: 42 + r * (bh + pad), w: bw, h: bh, hp: r === 0 && level > 1 ? 2 : 1, color: COLORS[r % COLORS.length] });
  }
}
function resetBall() {
  const spd = 3.2 + W.speed * 0.28 + level * 0.25;
  ball = { x: paddle.x + paddle.w / 2, y: paddle.y - 12, vx: (Math.random() > 0.5 ? 1 : -1) * spd * 0.72, vy: -spd, r: 7 };
}
function resetGame() { score = 0; lives = W.lives || 3; level = 1; paused = false; over = false; paddle.x = cw / 2 - paddle.w / 2; buildBricks(); resetBall(); updateHud(); }

root.innerHTML = '';
const bar = document.createElement('div'); bar.className = 'organ-row'; bar.style.justifyContent = 'space-between'; bar.style.marginBottom = '10px';
const hudLeft = document.createElement('div'); hudLeft.className = 'organ-row';
const scorePill = document.createElement('span'); scorePill.className = 'organ-pill';
const livesPill = document.createElement('span'); livesPill.className = 'organ-pill';
const bestPill = document.createElement('span'); bestPill.className = 'organ-pill';
hudLeft.append(scorePill, livesPill, bestPill);
const hudRight = document.createElement('div'); hudRight.className = 'organ-row';
const pauseBtn = document.createElement('button'); pauseBtn.className = 'organ-btn'; pauseBtn.textContent = 'Pause';
const resetBtn = document.createElement('button'); resetBtn.className = 'organ-btn primary'; resetBtn.textContent = 'Restart';
hudRight.append(pauseBtn, resetBtn); bar.append(hudLeft, hudRight); root.appendChild(bar);

const canvas = document.createElement('canvas'); canvas.className = 'organ-canvas'; canvas.width = cw; canvas.height = ch; root.appendChild(canvas);
const ctx = canvas.getContext('2d');
const hint = document.createElement('p'); hint.className = 'organ-sub'; hint.style.textAlign = 'center'; hint.style.marginTop = '8px';
hint.textContent = 'Move paddle with mouse, touch, or Left/Right arrow keys · Space to pause';
root.appendChild(hint);

function updateHud() {
  scorePill.textContent = 'Score: ' + score + ' · Lv ' + level;
  livesPill.textContent = over ? 'Game Over' : 'Lives: ' + '♥'.repeat(Math.max(0, lives));
  bestPill.textContent = 'Best: ' + best;
}
pauseBtn.onclick = () => { paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; };
resetBtn.onclick = resetGame;
window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a') keys.left = true;
  if (e.key === 'ArrowRight' || e.key === 'd') keys.right = true;
  if (e.key === ' ') { e.preventDefault(); paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; }
});
window.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a') keys.left = false;
  if (e.key === 'ArrowRight' || e.key === 'd') keys.right = false;
});
function movePointer(clientX) {
  const rect = canvas.getBoundingClientRect();
  const x = ((clientX - rect.left) / rect.width) * cw;
  paddle.x = Math.max(4, Math.min(cw - paddle.w - 4, x - paddle.w / 2));
}
canvas.addEventListener('mousemove', (e) => movePointer(e.clientX));
canvas.addEventListener('touchmove', (e) => { if (e.touches[0]) movePointer(e.touches[0].clientX); }, { passive: true });

(async () => {
  try { const b = await window.verdant?.storage?.get('breakoutBest'); if (typeof b === 'number') best = b; } catch (_) {}
  buildBricks(); resetBall(); updateHud();
})();

function tick() {
  if (!paused && !over) {
    if (keys.left) paddle.x = Math.max(4, paddle.x - 6.5);
    if (keys.right) paddle.x = Math.min(cw - paddle.w - 4, paddle.x + 6.5);
    ball.x += ball.vx; ball.y += ball.vy;
    if (ball.x - ball.r <= 0 || ball.x + ball.r >= cw) { ball.vx *= -1; playSfx(320, 0.04); }
    if (ball.y - ball.r <= 0) { ball.vy *= -1; playSfx(360, 0.04); }
    if (ball.y + ball.r >= paddle.y && ball.y - ball.r <= paddle.y + paddle.h && ball.x >= paddle.x && ball.x <= paddle.x + paddle.w && ball.vy > 0) {
      const hitPos = (ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2);
      const speed = Math.hypot(ball.vx, ball.vy);
      ball.vx = hitPos * speed * 0.9;
      ball.vy = -Math.max(2.2, Math.sqrt(Math.max(4, speed * speed - ball.vx * ball.vx)));
      playSfx(480, 0.05);
    }
    for (const br of bricks) {
      if (br.hp <= 0) continue;
      if (ball.x + ball.r >= br.x && ball.x - ball.r <= br.x + br.w && ball.y + ball.r >= br.y && ball.y - ball.r <= br.y + br.h) {
        br.hp -= 1; ball.vy *= -1; score += 20;
        if (score > best) { best = score; try { window.verdant?.storage?.set('breakoutBest', best); } catch (_) {} }
        playSfx(620, 0.06); updateHud(); break;
      }
    }
    if (bricks.every((b) => b.hp <= 0)) { level += 1; buildBricks(); resetBall(); updateHud(); playSfx(780, 0.16); }
    if (ball.y - ball.r > ch) {
      lives -= 1; playSfx(160, 0.2, 'sawtooth', 0.09);
      if (lives <= 0) { over = true; } else { resetBall(); }
      updateHud();
    }
  }
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, cw, ch);
  for (const br of bricks) {
    if (br.hp <= 0) continue;
    ctx.fillStyle = br.color; ctx.globalAlpha = br.hp > 1 ? 1 : 0.85;
    ctx.fillRect(br.x, br.y, br.w, br.h);
    if (br.hp > 1) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.strokeRect(br.x + 1, br.y + 1, br.w - 2, br.h - 2); }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#10b981'; ctx.fillRect(paddle.x, paddle.y, paddle.w, paddle.h);
  ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2); ctx.fill();
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
`:e.variant===`pong`?`
const W = ${R(e)};
const root = document.getElementById('organ-root');
${z}
const cw = 580, ch = 350, winScore = 7;
let p1 = ch / 2 - 36, p2 = ch / 2 - 36, ph = 72, pw = 10;
let s1 = 0, s2 = 0, twoPlayer = false, paused = false, winner = 0;
let ball = { x: cw / 2, y: ch / 2, vx: 4.2, vy: 2.3, r: 7 };
const keys = {};

function serve(dir) {
  const spd = 3.8 + W.speed * 0.28;
  ball = { x: cw / 2, y: ch / 2, vx: dir * spd, vy: (Math.random() - 0.5) * spd, r: 7 };
}
function resetMatch() { s1 = 0; s2 = 0; winner = 0; paused = false; p1 = ch / 2 - ph / 2; p2 = ch / 2 - ph / 2; serve(1); updateHud(); }

root.innerHTML = '';
const bar = document.createElement('div'); bar.className = 'organ-row'; bar.style.justifyContent = 'space-between'; bar.style.marginBottom = '10px';
const scorePill = document.createElement('span'); scorePill.className = 'organ-pill';
const ctrls = document.createElement('div'); ctrls.className = 'organ-row';
const modeBtn = document.createElement('button'); modeBtn.className = 'organ-btn'; modeBtn.textContent = '1P vs AI';
const pauseBtn = document.createElement('button'); pauseBtn.className = 'organ-btn'; pauseBtn.textContent = 'Pause';
const resetBtn = document.createElement('button'); resetBtn.className = 'organ-btn primary'; resetBtn.textContent = 'New Match';
ctrls.append(modeBtn, pauseBtn, resetBtn); bar.append(scorePill, ctrls); root.appendChild(bar);

const canvas = document.createElement('canvas'); canvas.className = 'organ-canvas'; canvas.width = cw; canvas.height = ch; root.appendChild(canvas);
const ctx = canvas.getContext('2d');
const hint = document.createElement('p'); hint.className = 'organ-sub'; hint.style.textAlign = 'center'; hint.style.marginTop = '8px';
hint.textContent = 'Left paddle: W / S (or mouse/touch) · Right paddle (2P): Up / Down arrows · First to 7 wins';
root.appendChild(hint);

function updateHud() {
  const rightLbl = twoPlayer ? 'P2' : 'CPU';
  scorePill.textContent = winner ? (winner === 1 ? 'You Win! ' : rightLbl + ' Wins! ') + s1 + ' – ' + s2 : 'You ' + s1 + ' – ' + s2 + ' ' + rightLbl;
}
modeBtn.onclick = () => { twoPlayer = !twoPlayer; modeBtn.textContent = twoPlayer ? '2 Players' : '1P vs AI'; resetMatch(); };
pauseBtn.onclick = () => { paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; };
resetBtn.onclick = resetMatch;
window.addEventListener('keydown', (e) => { keys[e.key] = true; if (e.key === ' ') { e.preventDefault(); paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; } });
window.addEventListener('keyup', (e) => { keys[e.key] = false; });
canvas.addEventListener('mousemove', (e) => { const r = canvas.getBoundingClientRect(); p1 = Math.max(4, Math.min(ch - ph - 4, ((e.clientY - r.top) / r.height) * ch - ph / 2)); });

updateHud();
function loop() {
  if (!paused && !winner) {
    if (keys['w'] || keys['W']) p1 = Math.max(4, p1 - 6);
    if (keys['s'] || keys['S']) p1 = Math.min(ch - ph - 4, p1 + 6);
    if (twoPlayer) {
      if (keys['ArrowUp']) p2 = Math.max(4, p2 - 6);
      if (keys['ArrowDown']) p2 = Math.min(ch - ph - 4, p2 + 6);
    } else {
      const target = ball.y - ph / 2;
      const aiSpd = 3.2 + W.speed * 0.25;
      if (p2 + 4 < target) p2 = Math.min(ch - ph - 4, p2 + aiSpd);
      else if (p2 - 4 > target) p2 = Math.max(4, p2 - aiSpd);
    }
    ball.x += ball.vx; ball.y += ball.vy;
    if (ball.y - ball.r <= 0 || ball.y + ball.r >= ch) { ball.vy *= -1; playSfx(320, 0.04); }
    if (ball.x - ball.r <= 18 + pw && ball.y >= p1 && ball.y <= p1 + ph && ball.vx < 0) {
      const rel = (ball.y - (p1 + ph / 2)) / (ph / 2);
      ball.vx = Math.min(10, Math.abs(ball.vx) * 1.05);
      ball.vy = rel * 5.2; playSfx(480, 0.05);
    }
    if (ball.x + ball.r >= cw - 18 - pw && ball.y >= p2 && ball.y <= p2 + ph && ball.vx > 0) {
      const rel = (ball.y - (p2 + ph / 2)) / (ph / 2);
      ball.vx = -Math.min(10, Math.abs(ball.vx) * 1.05);
      ball.vy = rel * 5.2; playSfx(420, 0.05);
    }
    if (ball.x < 0) { s2 += 1; playSfx(200, 0.14); if (s2 >= winScore) winner = 2; else serve(-1); updateHud(); }
    if (ball.x > cw) { s1 += 1; playSfx(620, 0.14); if (s1 >= winScore) winner = 1; else serve(1); updateHud(); }
  }
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, cw, ch);
  ctx.setLineDash([8, 8]); ctx.strokeStyle = 'rgba(148,163,184,0.3)'; ctx.beginPath(); ctx.moveTo(cw / 2, 0); ctx.lineTo(cw / 2, ch); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#10b981'; ctx.fillRect(18, p1, pw, ph);
  ctx.fillStyle = '#f59e0b'; ctx.fillRect(cw - 18 - pw, p2, pw, ph);
  ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2); ctx.fill();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
`:`
const W = ${R(e)};
const root = document.getElementById('organ-root');
${z}
let score = 0, best = 0, alive = true, paused = false, dir = [1, 0], snake = [[6, 8], [5, 8], [4, 8]], food = [12, 8];

root.innerHTML = '';
const bar = document.createElement('div'); bar.className = 'organ-row'; bar.style.justifyContent = 'space-between'; bar.style.marginBottom = '10px';
const stats = document.createElement('div'); stats.className = 'organ-row';
const scorePill = document.createElement('span'); scorePill.className = 'organ-pill'; scorePill.textContent = 'Score: 0';
const bestPill = document.createElement('span'); bestPill.className = 'organ-pill'; bestPill.textContent = 'Best: 0';
stats.append(scorePill, bestPill);
const ctrls = document.createElement('div'); ctrls.className = 'organ-row';
const pauseBtn = document.createElement('button'); pauseBtn.className = 'organ-btn'; pauseBtn.textContent = 'Pause';
const resetBtn = document.createElement('button'); resetBtn.className = 'organ-btn primary'; resetBtn.textContent = 'Restart';
ctrls.append(pauseBtn, resetBtn); bar.append(stats, ctrls); root.appendChild(bar);

const canvas = document.createElement('canvas'); canvas.className = 'organ-canvas'; canvas.width = 480; canvas.height = 360;
root.appendChild(canvas);
const ctx = canvas.getContext('2d');
const cw = Math.floor(canvas.width / W.gridCols), ch = Math.floor(canvas.height / W.gridRows);

const dpad = document.createElement('div'); dpad.className = 'organ-row'; dpad.style.justifyContent = 'center'; dpad.style.marginTop = '10px';
for (const [lbl, vec] of [['◀', [-1,0]], ['▲', [0,-1]], ['▼', [0,1]], ['▶', [1,0]]]) {
  const b = document.createElement('button'); b.className = 'organ-btn'; b.textContent = lbl;
  b.onclick = () => { if (dir[0] + vec[0] !== 0 || dir[1] + vec[1] !== 0) dir = vec; };
  dpad.appendChild(b);
}
root.appendChild(dpad);

(async () => {
  try { const b = await window.verdant?.storage?.get('snakeBest'); if (typeof b === 'number') { best = b; bestPill.textContent = 'Best: ' + best; } } catch (_) {}
})();

function reset() {
  score = 0; alive = true; paused = false; dir = [1, 0]; snake = [[6, 8], [5, 8], [4, 8]];
  food = [Math.floor(Math.random() * W.gridCols), Math.floor(Math.random() * W.gridRows)];
  scorePill.textContent = 'Score: 0'; pauseBtn.textContent = 'Pause';
}
pauseBtn.onclick = () => { paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; };
resetBtn.onclick = reset;
window.addEventListener('keydown', (e) => {
  if (e.key === ' ') { e.preventDefault(); paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; return; }
  if (e.key === 'ArrowUp' && dir[1] !== 1) dir = [0, -1];
  else if (e.key === 'ArrowDown' && dir[1] !== -1) dir = [0, 1];
  else if (e.key === 'ArrowLeft' && dir[0] !== 1) dir = [-1, 0];
  else if (e.key === 'ArrowRight' && dir[0] !== -1) dir = [1, 0];
});
setInterval(() => {
  if (alive && !paused) {
    let nx = snake[0][0] + dir[0], ny = snake[0][1] + dir[1];
    if (W.wrapWalls) { nx = (nx + W.gridCols) % W.gridCols; ny = (ny + W.gridRows) % W.gridRows; }
    if (nx < 0 || nx >= W.gridCols || ny < 0 || ny >= W.gridRows || snake.some(([sx, sy]) => sx === nx && sy === ny)) {
      alive = false; scorePill.textContent = 'Game Over · Score: ' + score; playSfx(160, 0.2, 'sawtooth', 0.09);
    } else {
      snake.unshift([nx, ny]);
      if (nx === food[0] && ny === food[1]) {
        score += 10; scorePill.textContent = 'Score: ' + score; playSfx(560, 0.06);
        if (score > best) { best = score; bestPill.textContent = 'Best: ' + best; try { window.verdant?.storage?.set('snakeBest', best); } catch (_) {} }
        food = [Math.floor(Math.random() * W.gridCols), Math.floor(Math.random() * W.gridRows)];
      } else snake.pop();
    }
  }
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f59e0b'; ctx.fillRect(food[0] * cw + 2, food[1] * ch + 2, cw - 4, ch - 4);
  snake.forEach(([sx, sy], i) => {
    ctx.fillStyle = i === 0 ? '#34d399' : '#10b981';
    ctx.fillRect(sx * cw + 1, sy * ch + 1, cw - 2, ch - 2);
  });
}, Math.max(60, 200 - W.speed * 14));
`}function Ce(e){return e.variant===`rule-30`?`
const W = ${R(e)};
const root = document.getElementById('organ-root');
let ruleNum = Math.max(0, Math.min(255, W.ruleNumber ?? 30));
const cols = Math.max(48, W.cols * 2), rows = Math.max(36, W.rows * 2);
let history = [], running = true, gen = 0;

function seedSingle() {
  const row = Array(cols).fill(0); row[Math.floor(cols / 2)] = 1;
  history = [row]; gen = 0;
}
function seedRandom() {
  history = [Array.from({ length: cols }, () => (Math.random() < 0.5 ? 1 : 0))]; gen = 0;
}
function nextElementaryRow(prev) {
  const out = Array(cols).fill(0);
  for (let i = 0; i < cols; i++) {
    const l = prev[(i - 1 + cols) % cols], c = prev[i], r = prev[(i + 1) % cols];
    const bit = (l << 2) | (c << 1) | r;
    out[i] = (ruleNum >> bit) & 1;
  }
  return out;
}

root.innerHTML = '';
const bar = document.createElement('div'); bar.className = 'organ-row'; bar.style.justifyContent = 'space-between'; bar.style.marginBottom = '10px';
const left = document.createElement('div'); left.className = 'organ-row';
const rulePill = document.createElement('span'); rulePill.className = 'organ-pill'; rulePill.textContent = 'Rule ' + ruleNum;
const genPill = document.createElement('span'); genPill.className = 'organ-pill'; genPill.textContent = 'Row: 0';
left.append(rulePill, genPill);
const right = document.createElement('div'); right.className = 'organ-row';
for (const rn of [30, 90, 110, 184]) {
  const b = document.createElement('button'); b.className = 'organ-btn'; b.textContent = 'R' + rn;
  b.onclick = () => { ruleNum = rn; rulePill.textContent = 'Rule ' + ruleNum; seedSingle(); };
  right.appendChild(b);
}
const playBtn = document.createElement('button'); playBtn.className = 'organ-btn primary'; playBtn.textContent = 'Pause';
playBtn.onclick = () => { running = !running; playBtn.textContent = running ? 'Pause' : 'Play'; };
const randBtn = document.createElement('button'); randBtn.className = 'organ-btn'; randBtn.textContent = 'Random Seed';
randBtn.onclick = seedRandom;
const snapBtn = document.createElement('button'); snapBtn.className = 'organ-btn'; snapBtn.textContent = 'Save PNG';
right.append(playBtn, randBtn, snapBtn); bar.append(left, right); root.appendChild(bar);

const cell = 7;
const canvas = document.createElement('canvas'); canvas.className = 'organ-canvas'; canvas.width = cols * cell; canvas.height = rows * cell;
root.appendChild(canvas);
const ctx = canvas.getContext('2d');
snapBtn.onclick = () => { const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = 'rule-' + ruleNum + '.png'; a.click(); };

seedSingle();
setInterval(() => {
  if (running) {
    history.push(nextElementaryRow(history[history.length - 1]));
    if (history.length > rows) history.shift();
    gen += 1; genPill.textContent = 'Row: ' + gen;
  }
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#10b981';
  for (let r = 0; r < history.length; r++) for (let c = 0; c < cols; c++) {
    if (history[r][c]) ctx.fillRect(c * cell, r * cell, cell - 1, cell - 1);
  }
}, Math.max(45, W.tickMs));
`:`
const W = ${R(e)};
const root = document.getElementById('organ-root');
let grid = Array.from({ length: W.rows }, () => Array.from({ length: W.cols }, () => (Math.random() < 0.25 ? 1 : 0)));
let running = true, gen = 0;

root.innerHTML = '';
const bar = document.createElement('div'); bar.className = 'organ-row'; bar.style.justifyContent = 'space-between'; bar.style.marginBottom = '10px';
const genPill = document.createElement('span'); genPill.className = 'organ-pill'; genPill.textContent = 'Gen: 0';
const ctrls = document.createElement('div'); ctrls.className = 'organ-row';
const playBtn = document.createElement('button'); playBtn.className = 'organ-btn primary'; playBtn.textContent = 'Pause';
const stepBtn = document.createElement('button'); stepBtn.className = 'organ-btn'; stepBtn.textContent = 'Step';
const gliderBtn = document.createElement('button'); gliderBtn.className = 'organ-btn'; gliderBtn.textContent = '+ Glider';
const clearBtn = document.createElement('button'); clearBtn.className = 'organ-btn'; clearBtn.textContent = 'Clear';
const randBtn = document.createElement('button'); randBtn.className = 'organ-btn'; randBtn.textContent = 'Randomize';
ctrls.append(playBtn, stepBtn, gliderBtn, clearBtn, randBtn); bar.append(genPill, ctrls); root.appendChild(bar);

const canvas = document.createElement('canvas'); canvas.className = 'organ-canvas'; canvas.width = W.cols * 14; canvas.height = W.rows * 14;
root.appendChild(canvas);
const ctx = canvas.getContext('2d');

function step() {
  const next = Array.from({ length: W.rows }, () => Array(W.cols).fill(0));
  for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) {
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      n += grid[(r + dr + W.rows) % W.rows][(c + dc + W.cols) % W.cols];
    }
    next[r][c] = grid[r][c] ? (n === 2 || n === 3 ? 1 : 0) : (n === 3 ? 1 : 0);
  }
  grid = next; gen += 1; genPill.textContent = 'Gen: ' + gen;
}
playBtn.onclick = () => { running = !running; playBtn.textContent = running ? 'Pause' : 'Play'; };
stepBtn.onclick = () => { running = false; playBtn.textContent = 'Play'; step(); };
clearBtn.onclick = () => { gen = 0; genPill.textContent = 'Gen: 0'; grid = Array.from({ length: W.rows }, () => Array(W.cols).fill(0)); };
gliderBtn.onclick = () => {
  const mr = Math.floor(W.rows / 2), mc = Math.floor(W.cols / 2);
  for (const [dr, dc] of [[0,1],[1,2],[2,0],[2,1],[2,2]]) grid[(mr + dr) % W.rows][(mc + dc) % W.cols] = 1;
};
randBtn.onclick = () => { gen = 0; genPill.textContent = 'Gen: 0'; grid = Array.from({ length: W.rows }, () => Array.from({ length: W.cols }, () => (Math.random() < 0.28 ? 1 : 0))); };
canvas.onclick = (e) => {
  const rect = canvas.getBoundingClientRect();
  const c = Math.floor(((e.clientX - rect.left) / rect.width) * W.cols);
  const r = Math.floor(((e.clientY - rect.top) / rect.height) * W.rows);
  if (r >= 0 && r < W.rows && c >= 0 && c < W.cols) grid[r][c] = grid[r][c] ? 0 : 1;
};
setInterval(() => {
  if (running) step();
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#10b981';
  for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) {
    if (grid[r][c]) ctx.fillRect(c * 14 + 1, r * 14 + 1, 12, 12);
  }
}, W.tickMs);
`}function we(e){return JSON.stringify(e).replace(/<\//g,`<\\/`)}function Te(e){return`
const W = ${we(e)};
const root = document.getElementById('organ-root');
let seed = W.seed || 4219, symmetry = W.symmetry || 6, density = W.density || 58;
let generator = W.generator === 'botanical-fractal' ? 'botanical-garden'
  : W.generator === 'wave-field' ? 'ocean-seascape'
  : W.generator === 'constellation' ? 'constellation-atlas'
  : W.generator === 'pixel-sprite' ? 'pixel-scene'
  : W.generator || 'landscape-vista';
let lighting = W.lighting || 'golden-hour';
let curW = W.width || 800, curH = W.height || 500, hiDpi = 1;
let useReconciledImage = typeof W.reconciledImageDataUrl === 'string' && W.reconciledImageDataUrl.startsWith('data:image/');
let drawGeneration = 0;

function mulberry32(a) {
  return function() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(ix, iy, s) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise2(x, y, s) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, s), b = hash2(ix + 1, iy, s), c = hash2(ix, iy + 1, s), d = hash2(ix + 1, iy + 1, s);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
function fbm(x, y, s, oct = 4) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let o = 0; o < oct; o++) { sum += amp * noise2(x * freq, y * freq, s + o * 97); norm += amp; amp *= 0.5; freq *= 2.04; }
  return sum / norm;
}

function drawArtwork(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const rng = mulberry32(seed);
  const [cBg, cMid, cAcc, cHi] = W.palette;
  const genToken = ++drawGeneration;
  ctx.clearRect(0, 0, w, h);

  if (useReconciledImage && generator !== 'logo-mark' && W.reconciledImageDataUrl) {
    ctx.fillStyle = cBg;
    ctx.fillRect(0, 0, w, h);
    const img = new Image();
    img.onload = () => {
      if (genToken !== drawGeneration || !useReconciledImage) return;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      if (window.verdant?.sense?.inspectCanvas) {
        try { window.verdant.sense.inspectCanvas(canvas); } catch (_) {}
      }
    };
    img.onerror = () => {
      if (genToken !== drawGeneration) return;
      useReconciledImage = false;
      drawArtwork(canvas);
    };
    img.src = W.reconciledImageDataUrl;
    return;
  }

  if (generator === 'landscape-vista') {
    const horizon = h * 0.62, sunX = w * (0.28 + rng() * 0.44), sunY = h * (0.22 + rng() * 0.2), sunR = Math.min(w, h) * 0.085;
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, cBg); sky.addColorStop(0.55, cMid); sky.addColorStop(1, cAcc);
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, horizon);
    if (lighting === 'midnight' || lighting === 'twilight') {
      for (let i = 0; i < density * 2; i++) {
        ctx.fillStyle = cHi; ctx.globalAlpha = 0.35 + rng() * 0.65;
        ctx.beginPath(); ctx.arc(rng() * w, rng() * horizon * 0.72, 0.8 + rng() * 1.6, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    const halo = ctx.createRadialGradient(sunX, sunY, sunR * 0.2, sunX, sunY, sunR * 4.2);
    halo.addColorStop(0, cHi); halo.addColorStop(0.28, cAcc); halo.addColorStop(1, 'transparent');
    ctx.fillStyle = halo; ctx.fillRect(0, 0, w, horizon);
    for (let c = 0; c < 14; c++) {
      ctx.fillStyle = cHi; ctx.globalAlpha = 0.08 + rng() * 0.14;
      ctx.beginPath(); ctx.ellipse(rng() * w, horizon * (0.15 + rng() * 0.45), 60 + rng() * 130, 12 + rng() * 24, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (let L = 0; L < 4; L++) {
      const depth = L / 3;
      const baseH = horizon - (1 - depth) * h * 0.22 + depth * h * 0.02;
      const amp = h * (0.22 - depth * 0.04);
      ctx.beginPath(); ctx.moveTo(0, horizon);
      for (let x = 0; x <= w; x += 4) {
        const y = baseH - (fbm((x / w) * (2.6 + L * 1.4) + L * 7.1, 0.37, seed + L * 211, 5) - 0.36) * amp;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, horizon); ctx.closePath();
      ctx.fillStyle = L < 2 ? cMid : cBg;
      ctx.globalAlpha = 0.55 + depth * 0.42;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = cBg;
    for (let i = 0; i < Math.max(28, density); i++) {
      const side = i % 2 === 0 ? rng() * 0.34 : 0.66 + rng() * 0.34;
      const tx = side * w, th = h * (0.04 + rng() * 0.09);
      ctx.beginPath(); ctx.moveTo(tx, horizon - th); ctx.lineTo(tx - th * 0.26, horizon); ctx.lineTo(tx + th * 0.26, horizon); ctx.closePath(); ctx.fill();
    }
    ctx.save(); ctx.translate(0, horizon * 2); ctx.scale(1, -1); ctx.globalAlpha = 0.68;
    ctx.drawImage(canvas, 0, 0, w, horizon, 0, 0, w, horizon);
    ctx.restore();
    const water = ctx.createLinearGradient(0, horizon, 0, h);
    water.addColorStop(0, 'rgba(0,0,0,0.12)'); water.addColorStop(1, cBg);
    ctx.fillStyle = water; ctx.globalAlpha = 0.62; ctx.fillRect(0, horizon, w, h - horizon);
    ctx.globalAlpha = 0.38; ctx.strokeStyle = cHi;
    for (let y = horizon + 4; y < h; y += 6) {
      const span = 22 + ((y - horizon) / (h - horizon)) * 120;
      ctx.lineWidth = 1.2; ctx.beginPath();
      ctx.moveTo(sunX - span * (0.4 + rng() * 0.6), y);
      ctx.lineTo(sunX + span * (0.4 + rng() * 0.6), y); ctx.stroke();
    }
    const hay = String((W.prompt || '') + ' ' + (W.title || '')).toLowerCase();
    const isBiolum = /biolum|glow|stream|river|creek|brook|forest|firefl|twilight/.test(hay);
    if (isBiolum) {
      // Winding glowing stream from horizon toward foreground with soft outer halo
      ctx.save();
      for (const [lw, col, alpha] of [[w * 0.085, cAcc, 0.22], [w * 0.042, cAcc, 0.45], [w * 0.016, cHi, 0.85]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.globalAlpha = alpha;
        ctx.beginPath();
        for (let step = 0; step <= 24; step++) {
          const t = step / 24;
          const sy = horizon + t * (h - horizon);
          const sx = w * 0.5 + Math.sin(t * Math.PI * 1.9 + 0.4) * w * (0.04 + t * 0.14);
          if (step === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
      // Floating twilight fireflies / luminous spores near canopy & stream banks
      const flies = Math.max(18, Math.round(density * 0.55));
      for (let f = 0; f < flies; f++) {
        const fx = w * (0.08 + rng() * 0.84), fy = h * (0.34 + rng() * 0.58), fr = 2.5 + rng() * 6;
        const fg = ctx.createRadialGradient(fx, fy, 0.3, fx, fy, fr * 2.4);
        fg.addColorStop(0, cHi); fg.addColorStop(0.4, cAcc); fg.addColorStop(1, 'transparent');
        ctx.fillStyle = fg; ctx.globalAlpha = 0.72;
        ctx.beginPath(); ctx.arc(fx, fy, fr * 2.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  } else if (generator === 'cosmic-nebula') {
    ctx.fillStyle = cBg; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 24; i++) {
      const gx = rng() * w, gy = rng() * h, gr = Math.min(w, h) * (0.14 + rng() * 0.36);
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, i % 3 === 0 ? cAcc : cMid); g.addColorStop(1, 'transparent');
      ctx.globalAlpha = 0.24; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < density * 4; i++) {
      const sx = rng() * w, sy = rng() * h, bright = rng() > 0.93, sr = bright ? 2.2 : 0.7 + rng() * 1.2;
      ctx.fillStyle = i % 5 === 0 ? cAcc : cHi; ctx.globalAlpha = 0.5 + rng() * 0.5;
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
      if (bright) {
        ctx.strokeStyle = cHi; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(sx - 12, sy); ctx.lineTo(sx + 12, sy); ctx.moveTo(sx, sy - 12); ctx.lineTo(sx, sy + 12); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    const px = w * 0.56, py = h * 0.48, pr = Math.min(w, h) * 0.2;
    ctx.save(); ctx.translate(px, py); ctx.rotate(-0.3);
    ctx.strokeStyle = cAcc; ctx.lineWidth = pr * 0.22; ctx.globalAlpha = 0.35;
    ctx.beginPath(); ctx.ellipse(0, 0, pr * 1.9, pr * 0.5, 0, Math.PI, Math.PI * 2); ctx.stroke();
    ctx.restore(); ctx.globalAlpha = 1;
    const pg = ctx.createRadialGradient(px - pr * 0.35, py - pr * 0.35, pr * 0.1, px, py, pr);
    pg.addColorStop(0, cHi); pg.addColorStop(0.35, cMid); pg.addColorStop(1, cBg);
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.translate(px, py); ctx.rotate(-0.3);
    ctx.strokeStyle = cHi; ctx.lineWidth = pr * 0.16; ctx.globalAlpha = 0.52;
    ctx.beginPath(); ctx.ellipse(0, 0, pr * 1.9, pr * 0.5, 0, 0, Math.PI); ctx.stroke();
    ctx.restore(); ctx.globalAlpha = 1;
  } else if (generator === 'architectural-scene') {
    const gY = h * 0.72;
    const bg = ctx.createLinearGradient(0, 0, 0, gY); bg.addColorStop(0, cBg); bg.addColorStop(0.6, cMid); bg.addColorStop(1, cAcc);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, gY);
    for (let layer = 0; layer < 3; layer++) {
      const cnt = 10 + layer * 4;
      for (let i = 0; i < cnt; i++) {
        const bw = w * (0.045 + rng() * 0.085), bh = h * (0.16 + rng() * (0.44 - layer * 0.06));
        const bx = (i / cnt) * w + (rng() - 0.5) * 26, by = gY - bh;
        ctx.fillStyle = layer === 0 ? cMid : cBg; ctx.globalAlpha = 0.55 + layer * 0.22;
        ctx.fillRect(bx, by, bw, bh);
        if (layer >= 1) {
          ctx.fillStyle = cAcc; ctx.globalAlpha = 0.72;
          for (let wy = by + 10; wy < gY - 10; wy += 12) for (let wx = bx + 6; wx < bx + bw - 8; wx += 10) {
            if (rng() > 0.45) ctx.fillRect(wx, wy, 4, 6);
          }
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.save(); ctx.translate(0, gY * 2); ctx.scale(1, -1); ctx.globalAlpha = 0.45;
    ctx.drawImage(canvas, 0, 0, w, gY, 0, 0, w, gY); ctx.restore();
    ctx.fillStyle = cBg; ctx.globalAlpha = 0.5; ctx.fillRect(0, gY, w, h - gY); ctx.globalAlpha = 1;
  } else if (generator === 'botanical-garden') {
    const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, cBg); bg.addColorStop(1, cMid);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = i % 2 === 0 ? cAcc : cHi; ctx.globalAlpha = 0.14;
      ctx.beginPath(); ctx.arc(rng() * w, rng() * h * 0.85, 16 + rng() * 48, 0, Math.PI * 2); ctx.fill();
    }
    function branch(x, y, len, ang, d) {
      if (d <= 0 || len < 5) return;
      const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
      ctx.strokeStyle = d <= 2 ? cAcc : cMid; ctx.lineWidth = Math.max(1.2, d * 1.5); ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
      if (d <= 2) {
        ctx.fillStyle = d === 1 ? cHi : cAcc; ctx.globalAlpha = 0.85;
        ctx.beginPath(); ctx.arc(x2, y2, 4 + rng() * 6, 0, Math.PI * 2); ctx.fill();
      }
      const sp = 0.34 + rng() * 0.25;
      branch(x2, y2, len * 0.74, ang - sp, d - 1); branch(x2, y2, len * 0.74, ang + sp, d - 1);
    }
    branch(w * 0.5, h * 0.96, h * 0.24, -Math.PI / 2, 7);
    branch(w * 0.24, h * 0.98, h * 0.16, -Math.PI / 2 + 0.16, 5);
    branch(w * 0.76, h * 0.98, h * 0.17, -Math.PI / 2 - 0.16, 5);
    ctx.globalAlpha = 1;
  } else if (generator === 'ocean-seascape') {
    const hz = h * 0.44, sunX = w * 0.52, sunY = hz - h * 0.12, sr = Math.min(w, h) * 0.08;
    const sky = ctx.createLinearGradient(0, 0, 0, hz); sky.addColorStop(0, cBg); sky.addColorStop(0.6, cMid); sky.addColorStop(1, cAcc);
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, hz);
    const sg = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, sr * 4);
    sg.addColorStop(0, cHi); sg.addColorStop(0.3, cAcc); sg.addColorStop(1, 'transparent');
    ctx.fillStyle = sg; ctx.fillRect(0, 0, w, hz);
    const sea = ctx.createLinearGradient(0, hz, 0, h); sea.addColorStop(0, cMid); sea.addColorStop(1, cBg);
    ctx.fillStyle = sea; ctx.fillRect(0, hz, w, h - hz);
    for (let i = 0; i < density; i++) {
      const yB = hz + ((h - hz) / (density + 1)) * (i + 1), amp = 4 + (i / density) * 16;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 6) {
        const y = yB + Math.sin(x * 0.018 + i * 0.8) * amp;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = i % 3 === 0 ? cHi : cAcc; ctx.globalAlpha = 0.28 + (i / density) * 0.3; ctx.lineWidth = 1.6; ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (generator === 'constellation-atlas') {
    ctx.fillStyle = cBg; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = cHi; ctx.globalAlpha = 0.14;
    for (let r = 60; r < Math.max(w, h) * 0.6; r += 75) { ctx.beginPath(); ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2); ctx.stroke(); }
    const pts = [];
    for (let i = 0; i < density; i++) pts.push([w * (0.08 + rng() * 0.84), h * (0.08 + rng() * 0.84), 1.5 + rng() * 3.2]);
    ctx.strokeStyle = cMid; ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[i][0] - pts[j][0], dy = pts[i][1] - pts[j][1];
      if (dx * dx + dy * dy < Math.pow(Math.min(w, h) * 0.24, 2)) { ctx.beginPath(); ctx.moveTo(pts[i][0], pts[i][1]); ctx.lineTo(pts[j][0], pts[j][1]); ctx.stroke(); }
    }
    for (let i = 0; i < pts.length; i++) {
      ctx.globalAlpha = 0.92; ctx.fillStyle = i % 4 === 0 ? cAcc : cHi;
      ctx.beginPath(); ctx.arc(pts[i][0], pts[i][1], pts[i][2], 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (generator === 'logo-mark') {
    ctx.fillStyle = cBg; ctx.fillRect(0, 0, w, h);
    const cx = w * 0.5, cy = h * 0.45, r = Math.min(w, h) * 0.28, variant = Math.abs(seed) % 5;
    if (variant === 0) {
      ctx.strokeStyle = cAcc; ctx.lineWidth = Math.max(5, r * 0.09); ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3, px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fillStyle = cMid; ctx.globalAlpha = 0.34; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke();
      ctx.fillStyle = cHi; ctx.beginPath(); ctx.arc(cx, cy, r * 0.22, 0, Math.PI * 2); ctx.fill();
    } else if (variant === 1) {
      ctx.strokeStyle = cMid; ctx.lineWidth = Math.max(5, r * 0.09);
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.9, 0, Math.PI * 2); ctx.stroke();
      for (const ang of [-0.55, 0.55]) {
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
        ctx.strokeStyle = ang < 0 ? cAcc : cHi; ctx.lineWidth = Math.max(4, r * 0.07);
        ctx.beginPath(); ctx.ellipse(0, 0, r * 1.05, r * 0.44, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = cAcc; ctx.beginPath(); ctx.arc(cx, cy, r * 0.26, 0, Math.PI * 2); ctx.fill();
    } else if (variant === 2) {
      ctx.fillStyle = cMid; ctx.globalAlpha = 0.22; ctx.beginPath(); ctx.arc(cx, cy, r * 1.02, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1; ctx.strokeStyle = cAcc; ctx.lineWidth = Math.max(4, r * 0.07); ctx.stroke();
      ctx.fillStyle = cAcc; ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.85);
      ctx.bezierCurveTo(cx + r * 0.65, cy - r * 0.4, cx + r * 0.65, cy + r * 0.45, cx, cy + r * 0.85);
      ctx.bezierCurveTo(cx - r * 0.65, cy + r * 0.45, cx - r * 0.65, cy - r * 0.4, cx, cy - r * 0.85);
      ctx.fill();
      ctx.strokeStyle = cBg; ctx.lineWidth = Math.max(4, r * 0.06); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.62); ctx.lineTo(cx, cy + r * 0.72); ctx.stroke();
    } else if (variant === 3) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = cMid; ctx.globalAlpha = 0.32; ctx.fillRect(-r * 0.76, -r * 0.76, r * 1.52, r * 1.52);
      ctx.globalAlpha = 1; ctx.strokeStyle = cAcc; ctx.lineWidth = Math.max(5, r * 0.09);
      ctx.strokeRect(-r * 0.76, -r * 0.76, r * 1.52, r * 1.52);
      ctx.strokeStyle = cHi; ctx.lineWidth = Math.max(3, r * 0.05);
      ctx.strokeRect(-r * 0.5, -r * 0.5, r, r);
      ctx.restore();
      ctx.fillStyle = cHi; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '800 ' + Math.round(r * 0.68) + 'px Inter, sans-serif';
      ctx.fillText((W.caption || 'V').trim().charAt(0).toUpperCase() || 'V', cx, cy + 2);
    } else {
      ctx.fillStyle = cMid; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(cx - r * 0.28, cy, r * 0.78, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = cAcc; ctx.globalAlpha = 0.82; ctx.beginPath(); ctx.arc(cx + r * 0.28, cy, r * 0.78, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.94; ctx.fillStyle = cHi; ctx.beginPath(); ctx.arc(cx, cy, r * 0.3, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = cHi; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.font = '700 ' + Math.round(Math.min(w, h) * 0.052) + 'px Inter, sans-serif';
    ctx.fillText((W.caption || 'VERDANT').toUpperCase().slice(0, 28), cx, h * 0.88);
  } else if (generator === 'cover-art') {
    const prevGen = generator;
    generator = Math.abs(seed) % 3 === 0 ? 'landscape-vista' : Math.abs(seed) % 3 === 1 ? 'cosmic-nebula' : 'ocean-seascape';
    drawArtwork(canvas);
    generator = prevGen;
    const topG = ctx.createLinearGradient(0, 0, 0, h * 0.32);
    topG.addColorStop(0, cBg); topG.addColorStop(1, 'transparent');
    ctx.globalAlpha = 0.78; ctx.fillStyle = topG; ctx.fillRect(0, 0, w, h * 0.32);
    const botG = ctx.createLinearGradient(0, h * 0.68, 0, h);
    botG.addColorStop(0, 'transparent'); botG.addColorStop(1, cBg);
    ctx.fillStyle = botG; ctx.fillRect(0, h * 0.68, w, h * 0.32);
    ctx.globalAlpha = 1;
    const m = Math.round(Math.min(w, h) * 0.07);
    ctx.strokeStyle = cHi; ctx.globalAlpha = 0.45; ctx.lineWidth = 1.5; ctx.strokeRect(m, m, w - m * 2, h - m * 2);
    ctx.globalAlpha = 1; ctx.fillStyle = cAcc; ctx.fillRect(m, h - m - 3, w - m * 2, 4);
    ctx.fillStyle = cHi; ctx.textAlign = 'center';
    ctx.font = '700 ' + Math.round(Math.min(w, h) * 0.068) + 'px Georgia, serif';
    ctx.fillText((W.caption || 'Untitled').slice(0, 28), w * 0.5, m + Math.round(Math.min(w, h) * 0.13));
    if (W.subtitle) {
      ctx.globalAlpha = 0.82; ctx.font = '500 ' + Math.round(Math.min(w, h) * 0.028) + 'px Inter, sans-serif';
      ctx.fillText(W.subtitle.slice(0, 48), w * 0.5, h - m - 22);
      ctx.globalAlpha = 1;
    }
  } else if (generator === 'poster-editorial') {
    ctx.fillStyle = cHi; ctx.fillRect(0, 0, w, h);
    const cx = w * 0.5, cy = h * 0.45, rad = Math.min(w, h) * 0.3;
    ctx.fillStyle = cBg; ctx.beginPath(); ctx.arc(cx - rad * 0.22, cy, rad, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cMid; ctx.globalAlpha = 0.88; ctx.beginPath(); ctx.arc(cx + rad * 0.28, cy - rad * 0.12, rad * 0.72, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cAcc; ctx.globalAlpha = 0.92; ctx.beginPath(); ctx.arc(cx + rad * 0.04, cy + rad * 0.22, rad * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; const m = Math.round(Math.min(w, h) * 0.06);
    ctx.fillStyle = cBg; ctx.fillRect(m, m, w - m * 2, 3); ctx.fillRect(m, h - m * 2.4, w - m * 2, 2);
    ctx.fillStyle = cAcc; ctx.fillRect(m, h - m, w - m * 2, 5);
    ctx.fillStyle = cBg; ctx.font = '700 ' + Math.round(h * 0.05) + 'px Inter, sans-serif';
    ctx.fillText((W.caption || 'VERDANT').toUpperCase().slice(0, 28), m, h - m * 1.45);
  } else if (generator === 'pixel-scene') {
    const gw = 48, gh = Math.max(24, Math.round((h / w) * gw)), cw = w / gw, ch = h / gh, hz = Math.round(gh * 0.62);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      let col = cBg;
      if (gy < hz) {
        const d = Math.hypot(gx - gw * 0.68, gy - hz * 0.42);
        col = d < 4.5 ? cHi : d < 7 ? cAcc : gy / hz < 0.45 ? cBg : cMid;
      } else {
        const ridge = hz + Math.sin(gx * 0.32 + seed) * 3 + fbm(gx * 0.18, 0.4, seed, 2) * 5;
        col = gy < ridge ? cMid : (gx + gy) % 3 === 0 ? cBg : cMid;
      }
      ctx.fillStyle = col; ctx.fillRect(Math.floor(gx * cw), Math.floor(gy * ch), Math.ceil(cw), Math.ceil(ch));
    }
  } else if (generator === 'abstract-flow') {
    ctx.fillStyle = cBg; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < density * 1.5; i++) {
      ctx.beginPath();
      let x = rng() * w, y = rng() * h; ctx.moveTo(x, y);
      for (let s = 0; s < 36; s++) {
        const ang = fbm(x / w * 3.2, y / h * 3.2, seed + 19, 3) * Math.PI * 4;
        x += Math.cos(ang) * 14; y += Math.sin(ang) * 14; ctx.lineTo(x, y);
      }
      ctx.strokeStyle = i % 3 === 0 ? cMid : i % 3 === 1 ? cAcc : cHi;
      ctx.globalAlpha = 0.42; ctx.lineWidth = 2 + (i % 4); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = cBg; ctx.fillRect(0, 0, w, h);
    ctx.save(); ctx.translate(w / 2, h / 2);
    const rad = Math.min(w, h) * 0.45;
    for (let i = 0; i < density; i++) {
      const r0 = rng() * rad * 0.85, sz = 14 + rng() * 48, col = i % 3 === 0 ? cMid : i % 3 === 1 ? cAcc : cHi, a0 = rng() * Math.PI * 2;
      for (let s = 0; s < symmetry; s++) {
        ctx.save(); ctx.rotate(a0 + (s * Math.PI * 2) / symmetry);
        ctx.fillStyle = col; ctx.globalAlpha = 0.34 + rng() * 0.44;
        ctx.beginPath(); ctx.moveTo(r0, 0); ctx.lineTo(r0 + sz, sz * 0.45); ctx.lineTo(r0 + sz * 0.65, -sz * 0.45); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = cHi; ctx.globalAlpha = 0.2; ctx.lineWidth = 1; ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }

  const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w / 2, h / 2));
  vig.addColorStop(0, 'transparent'); vig.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);

  if (window.verdant?.sense?.inspectCanvas) {
    try { window.verdant.sense.inspectCanvas(canvas); } catch (_) {}
  }
}

function render() {
  root.innerHTML = '';
  const canvas = document.createElement('canvas');
  canvas.className = 'organ-canvas';
  canvas.width = curW * hiDpi; canvas.height = curH * hiDpi;
  root.appendChild(canvas);
  drawArtwork(canvas);

  const foot = document.createElement('div');
  foot.className = 'doc-footer';
  foot.style.marginTop = '12px';
  const meta = document.createElement('span');
  meta.textContent = curW + '×' + curH + ' · ' + lighting.replace('-', ' ');
  const actions = document.createElement('div'); actions.className = 'organ-row';
  const genBtn = document.createElement('button'); genBtn.className = 'organ-btn ghost'; genBtn.textContent = 'New Variation';
  genBtn.onclick = () => { useReconciledImage = false; seed = (seed * 1664525 + 1013904223) % 999999; drawArtwork(canvas); };
  const expPng = document.createElement('button'); expPng.className = 'organ-btn primary'; expPng.textContent = 'Download PNG';
  expPng.onclick = () => { const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = (W.caption || 'artwork').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.png'; a.click(); };
  actions.append(genBtn, expPng);
  if (generator === 'logo-mark' && W.svgMarkup) {
    const expSvg = document.createElement('button'); expSvg.className = 'organ-btn'; expSvg.textContent = 'Download SVG';
    expSvg.onclick = () => { (window.verdant?.browser?.downloadFile || window.verdant?.downloadFile)?.((W.caption || 'logo').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.svg', W.svgMarkup, 'image/svg+xml'); };
    actions.appendChild(expSvg);
  }
  foot.append(meta, actions);
  root.appendChild(foot);
}
if (window.verdant?.onInput) {
  window.verdant.onInput((input) => {
    const text = (typeof input === 'string' ? input : String((input && (input.prompt || input.text)) || '')).toLowerCase();
    if (/\\b(variation|remix|regenerate)\\b/.test(text)) { useReconciledImage = false; seed = (seed * 1664525 + 1013904223) % 999999; }
    if (/\\b(golden|sunset|warm)\\b/.test(text)) lighting = 'golden-hour';
    else if (/\\b(twilight|dusk|evening)\\b/.test(text)) lighting = 'twilight';
    else if (/\\b(midnight|night|dark|noir)\\b/.test(text)) lighting = 'midnight';
    else if (/\\b(daylight|bright|morning)\\b/.test(text)) lighting = 'daylight';
    else if (/\\b(neon|cyber)\\b/.test(text)) lighting = 'neon';
    if (/\\b(16:9|widescreen)\\b/.test(text)) { curW = 896; curH = 504; }
    else if (/\\b(square|1:1)\\b/.test(text)) { curW = 640; curH = 640; }
    else if (/\\b(portrait|9:16|vertical)\\b/.test(text)) { curW = 512; curH = 768; }
    if (/\\b(high|rich|more)\\s+detail\\b/.test(text)) density = 84;
    else if (/\\b(minimal|simple|less\\s+detail)\\b/.test(text)) density = 34;
    render();
    return { ok: true, generator, lighting, width: curW, height: curH };
  });
}
render();
`}function Ee(e){return`
const W = ${we(e)};
const root = document.getElementById('organ-root');
const dims = W.aspectRatio === '1:1' ? [540, 540] : W.aspectRatio === '9:16' ? [360, 640] : [640, 360];
let scenes = W.scenes.map((s) => ({ ...s }));
function getTotalDur() { return scenes.reduce((a, s) => a + Math.max(1, s.durationSec), 0) || 6; }
let playing = true, tSec = 0, lastTs = 0, selectedIdx = 0, rafId = null;
let recorder = null, recChunks = [], recording = false, recTimer = null, recAudioCtx = null;
window.__verdantVideoRafCount = 0;

function stopLoop() {
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  lastTs = 0;
}
function startLoop() {
  if (!playing || document.hidden || rafId !== null) return;
  lastTs = 0;
  rafId = requestAnimationFrame(loop);
}

function renderChrome() {
  root.innerHTML = '';
  const canvas = document.createElement('canvas'); canvas.id = 'vid-canvas';
  canvas.className = 'organ-canvas'; canvas.width = dims[0]; canvas.height = dims[1];
  canvas.style.maxHeight = '54vh';
  canvas.style.objectFit = 'contain';
  root.appendChild(canvas);

  const scrub = document.createElement('input'); scrub.id = 'vid-scrub'; scrub.name = 'vid-scrub'; scrub.type = 'range';
  scrub.min = '0'; scrub.max = String(getTotalDur()); scrub.step = '0.05'; scrub.value = String(tSec);
  scrub.style.width = '100%'; scrub.style.margin = '12px 0 6px';
  scrub.oninput = () => { tSec = Number(scrub.value); drawFrame(tSec); };
  root.appendChild(scrub);

  const sceneRow = document.createElement('div'); sceneRow.className = 'doc-chapters'; sceneRow.style.marginBottom = '4px';
  let accStart = 0;
  scenes.forEach((sc, idx) => {
    const startAt = accStart; accStart += sc.durationSec;
    const chip = document.createElement('button'); chip.type = 'button';
    chip.className = 'doc-ch-pill' + (idx === selectedIdx ? ' active' : '');
    chip.textContent = (idx + 1) + '. ' + sc.title;
    chip.onclick = () => { selectedIdx = idx; tSec = startAt + 0.05; renderChrome(); };
    sceneRow.appendChild(chip);
  });
  root.appendChild(sceneRow);

  const foot = document.createElement('div'); foot.className = 'doc-footer'; foot.style.marginTop = '10px';
  const left = document.createElement('div'); left.className = 'organ-row';
  const playBtn = document.createElement('button'); playBtn.className = 'organ-btn primary'; playBtn.textContent = playing ? 'Pause' : 'Play';
  playBtn.onclick = () => {
    playing = !playing;
    playBtn.textContent = playing ? 'Pause' : 'Play';
    if (playing) startLoop(); else stopLoop();
  };
  const timeEl = document.createElement('span'); timeEl.id = 'vid-time'; timeEl.textContent = tSec.toFixed(1) + 's / ' + getTotalDur() + 's';
  left.append(playBtn, timeEl);

  const right = document.createElement('div'); right.className = 'organ-row';
  const snapBtn = document.createElement('button'); snapBtn.className = 'organ-btn ghost'; snapBtn.textContent = 'Save Frame PNG';
  const recBtn = document.createElement('button'); recBtn.id = 'vid-rec'; recBtn.className = 'organ-btn' + (recording ? ' primary' : '');
  recBtn.textContent = recording ? 'Stop Recording…' : 'Record WebM';
  right.append(snapBtn, recBtn);
  foot.append(left, right); root.appendChild(foot);

  snapBtn.onclick = () => { const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = 'verdant-frame.png'; a.click(); };
  recBtn.onclick = () => toggleRecord(canvas, recBtn);
  drawFrame(tSec);
}

function closeRecAudio() {
  if (recAudioCtx) {
    try { void recAudioCtx.close(); } catch (_) {}
    recAudioCtx = null;
  }
}

function stopRecording(recBtn) {
  if (recTimer) { clearTimeout(recTimer); recTimer = null; }
  if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch (_) {} }
  closeRecAudio();
  recording = false;
  if (recBtn) { recBtn.textContent = 'Record WebM'; recBtn.className = 'organ-btn'; }
}

function toggleRecord(canvas, recBtn) {
  if (recording) { stopRecording(recBtn); return; }
  if (typeof canvas.captureStream !== 'function' || typeof window.MediaRecorder !== 'function') { recBtn.textContent = 'WebM Unavailable'; return; }
  try {
    const vStream = canvas.captureStream(Math.max(15, Math.min(60, W.fps || 30)));
    const tracks = [...vStream.getVideoTracks()];
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        closeRecAudio();
        const ac = new AC();
        recAudioCtx = ac;
        const dest = ac.createMediaStreamDestination(), filter = ac.createBiquadFilter();
        filter.type = 'lowpass'; filter.frequency.value = 2600; filter.connect(dest);
        const totalDur = getTotalDur(), notes = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
        const t0 = ac.currentTime;
        for (let step = 0; step < Math.ceil(totalDur * 2); step++) {
          const at = t0 + step * 0.5, hz = notes[(step * 2 + Math.floor(step / 4)) % notes.length];
          const osc = ac.createOscillator(), g = ac.createGain();
          osc.type = 'sine'; osc.frequency.setValueAtTime(hz, at);
          g.gain.setValueAtTime(0.0008, at); g.gain.exponentialRampToValueAtTime(0.045, at + 0.04); g.gain.exponentialRampToValueAtTime(0.0006, at + 0.48);
          osc.connect(g); g.connect(filter); osc.start(at); osc.stop(at + 0.5);
          if (step % 4 === 0) {
            const pad = ac.createOscillator(), pg = ac.createGain();
            pad.type = 'triangle'; pad.frequency.setValueAtTime(hz * 0.5, at);
            pg.gain.setValueAtTime(0.0008, at); pg.gain.exponentialRampToValueAtTime(0.03, at + 0.2); pg.gain.exponentialRampToValueAtTime(0.0006, at + 1.9);
            pad.connect(pg); pg.connect(filter); pad.start(at); pad.stop(at + 2.0);
          }
        }
        tracks.push(...dest.stream.getAudioTracks());
      }
    } catch (_) {}
    const muxStream = new MediaStream(tracks);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus') ? 'video/webm;codecs=vp9,opus' : MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : '';
    recorder = mime ? new MediaRecorder(muxStream, { mimeType: mime }) : new MediaRecorder(muxStream);
    recChunks = [];
    recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) recChunks.push(ev.data); };
    recorder.onstop = () => {
      closeRecAudio();
      if (recChunks.length === 0) return;
      const url = URL.createObjectURL(new Blob(recChunks, { type: mime || 'video/webm' }));
      const a = document.createElement('a'); a.href = url; a.download = 'verdant-video.webm'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    };
    tSec = 0; playing = true; recording = true; startLoop();
    recorder.start(250); recBtn.textContent = 'Stop Recording…'; recBtn.className = 'organ-btn primary';
    recTimer = setTimeout(() => stopRecording(recBtn), Math.round(getTotalDur() * 1000) + 180);
  } catch (_) { recBtn.textContent = 'WebM Unavailable'; }
}

let sensedOnce = false;
function drawFrame(sec) {
  const canvas = document.getElementById('vid-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d'), [w, h] = dims, totalDur = getTotalDur();
  let acc = 0, scene = scenes[0], localT = 0, sIdx = 0;
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    if (sec <= acc + s.durationSec) { scene = s; localT = (sec - acc) / Math.max(0.1, s.durationSec); sIdx = i; break; }
    acc += s.durationSec;
  }
  const fade = Math.min(1, localT * 4) * Math.min(1, (1 - localT) * 5 + 0.15);
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, W.palette[0]); bg.addColorStop(1, scene.accent);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

  ctx.save();
  for (let k = 0; k < 5; k++) {
    ctx.beginPath();
    const yBase = h * (0.2 + k * 0.15);
    for (let x = 0; x <= w; x += 16) {
      const y = yBase + Math.sin(x * 0.01 + localT * Math.PI * 2 + k + sIdx) * (20 + k * 6);
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = k % 2 === 0 ? scene.accent : W.palette[2]; ctx.globalAlpha = 0.18 * fade; ctx.lineWidth = 2; ctx.stroke();
  }
  for (let p = 0; p < 18; p++) {
    const px = ((p * 97 + sec * (24 + (p % 4) * 10)) % (w + 40)) - 20;
    const py = ((p * 53 + Math.sin(sec + p) * 28) % h + h) % h;
    ctx.fillStyle = W.palette[2]; ctx.globalAlpha = 0.25 * fade;
    ctx.beginPath(); ctx.arc(px, py, 2 + (p % 3), 0, Math.PI * 2); ctx.fill();
  }
  const ease = 1 - Math.pow(1 - Math.min(1, localT * 2.2), 3);
  const xOff = scene.motion === 'pan' ? (1 - ease) * 44 : 0;
  const yOff = scene.motion === 'rise' ? (1 - ease) * 32 : 0;
  const sc = scene.motion === 'pulse' ? 0.94 + ease * 0.06 : 1;
  ctx.translate(w / 2 + xOff, h / 2 + yOff); ctx.scale(sc, sc);
  ctx.globalAlpha = fade; ctx.textAlign = 'center';
  ctx.fillStyle = W.palette[2]; ctx.font = '700 30px Inter, sans-serif'; ctx.fillText(scene.title, 0, -6);
  ctx.fillStyle = '#e2e8f0'; ctx.font = '500 15px Inter, sans-serif'; ctx.fillText(scene.subtitle, 0, 24);
  ctx.restore();

  const timeEl = document.getElementById('vid-time'); if (timeEl) timeEl.textContent = sec.toFixed(1) + 's / ' + totalDur + 's';
  const scrub = document.getElementById('vid-scrub'); if (scrub && document.activeElement !== scrub) scrub.value = String(sec);
  if (!sensedOnce && window.verdant?.sense?.inspectCanvas) { sensedOnce = true; try { window.verdant.sense.inspectCanvas(canvas); } catch (_) {} }
}

function loop(ts) {
  rafId = null;
  if (!playing || document.hidden) return;
  window.__verdantVideoRafCount += 1;
  if (!lastTs) lastTs = ts;
  const dt = Math.min(0.1, (ts - lastTs) / 1000); lastTs = ts;
  tSec = (tSec + dt) % getTotalDur();
  drawFrame(tSec);
  rafId = requestAnimationFrame(loop);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopLoop();
  else if (playing) startLoop();
});
window.addEventListener('pagehide', () => { stopLoop(); stopRecording(null); });

renderChrome();
if (window.verdant?.onInput) {
  window.verdant.onInput((input) => {
    const prompt = String(input?.prompt || input?.text || input || '').trim();
    const low = prompt.toLowerCase();
    if (/\\bpause\\b|\\bstop\\b/.test(low)) { playing = false; stopLoop(); renderChrome(); return { playing, scenes: scenes.length }; }
    if (/\\bplay\\b|\\bresume\\b/.test(low)) { playing = true; renderChrome(); startLoop(); return { playing, scenes: scenes.length }; }
    const scMatch = low.match(/\\bscene\\s+(\\d+)\\b/);
    if (scMatch) {
      const idx = Math.max(0, Math.min(scenes.length - 1, Number(scMatch[1]) - 1));
      selectedIdx = idx;
      let startAt = 0;
      for (let i = 0; i < idx; i++) startAt += scenes[i].durationSec;
      tSec = startAt + 0.05;
      renderChrome();
      return { playing, selectedScene: idx + 1 };
    }
    if (/\\badd\\s+scene\\b/.test(low)) {
      const title = prompt.replace(/^.*\\badd\\s+scene\\b[:\\s-]*/i, '').trim() || ('Scene ' + (scenes.length + 1));
      scenes.push({ title: title.slice(0, 42), subtitle: 'Added via natural language', durationSec: 4, accent: W.palette[2] || '#34d399', motion: 'rise' });
      selectedIdx = scenes.length - 1;
      renderChrome();
      return { playing, scenes: scenes.length };
    }
    if (/\\bmidnight\\b|\\bdark\\b|\\bnocturnal\\b/.test(low)) { W.palette = ['#020617', '#0f172a', '#60a5fa']; }
    else if (/\\bgolden\\b|\\bwarm\\b|\\bsunset\\b/.test(low)) { W.palette = ['#1c1917', '#451a03', '#f59e0b']; }
    else if (/\\bemerald\\b|\\bforest\\b|\\bverdant\\b/.test(low)) { W.palette = ['#022c22', '#064e3b', '#34d399']; }
    if (/\\bslower\\b|\\bcalm\\b/.test(low)) { scenes = scenes.map((s) => ({ ...s, durationSec: Math.min(10, s.durationSec + 1.5) })); }
    else if (/\\bfaster\\b|\\benergetic\\b/.test(low)) { scenes = scenes.map((s) => ({ ...s, durationSec: Math.max(2, s.durationSec - 1) })); }
    renderChrome();
    return { playing, scenes: scenes.length, palette: W.palette };
  });
}
startLoop();
`}function De(e){return JSON.stringify(e).replace(/<\//g,`<\\/`)}function Oe(e){return`
const W = ${De(e)};
const root = document.getElementById('organ-root');
const SCALES = {
  pentatonic: [0, 2, 4, 7, 9, 12],
  major: [0, 2, 4, 5, 7, 9, 11, 12],
  minor: [0, 2, 3, 5, 7, 8, 10, 12],
  dorian: [0, 2, 3, 5, 7, 9, 10, 12],
};
const PROG = [0, 3, 4, 2];
let bpm = W.bpm, scaleName = W.scale || 'pentatonic', playing = false, timer = null, step = 0;
let ctx = null, masterFilter = null, analyser = null, rafId = null;
const tracks = { pad: true, bass: true, lead: true, rhythm: W.style === 'rhythm-pulse' };
function midiToHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

function ensureAudio() {
  if (!ctx || ctx.state === 'closed') {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = 'lowpass'; masterFilter.frequency.value = 3800;
    analyser = ctx.createAnalyser(); analyser.fftSize = 256;
    masterFilter.connect(analyser); analyser.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return true;
}

function disposeAudioContext() {
  if (ctx && ctx.state !== 'closed') {
    try { void ctx.close(); } catch (_) {}
  }
  ctx = null;
  masterFilter = null;
  analyser = null;
}

function triggerModalVoice(hz, dur, vel, pan, partials) {
  if (!ctx || !masterFilter) return;
  const now = ctx.currentTime;
  const outNode = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : ctx.createGain();
  if ('pan' in outNode && outNode.pan) outNode.pan.setValueAtTime(pan, now);
  outNode.connect(masterFilter);
  for (const p of partials) {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(hz * p.ratio, now);
    g.gain.setValueAtTime(0.0008, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, vel * p.amp), now + p.atk);
    g.gain.exponentialRampToValueAtTime(0.0005, now + Math.max(p.atk + 0.05, dur * p.decayScale));
    osc.connect(g); g.connect(outNode); osc.start(now); osc.stop(now + dur + 0.08);
  }
}

function triggerPercussion(kind) {
  if (!ctx || !masterFilter) return;
  const now = ctx.currentTime;
  if (kind === 'kick') {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.setValueAtTime(145, now); osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    g.gain.setValueAtTime(0.28, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g); g.connect(masterFilter); osc.start(now); osc.stop(now + 0.2);
  } else {
    const len = Math.floor(ctx.sampleRate * (kind === 'snare' ? 0.12 : 0.045));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; f.type = kind === 'snare' ? 'bandpass' : 'highpass'; f.frequency.value = kind === 'snare' ? 1600 : 6200;
    g.gain.setValueAtTime(kind === 'snare' ? 0.16 : 0.08, now);
    src.connect(f); f.connect(g); g.connect(masterFilter); src.start(now);
  }
}

function playStep() {
  if (!ensureAudio()) return;
  const scale = SCALES[scaleName] || SCALES.pentatonic;
  const chordDeg = PROG[Math.floor(step / 8) % PROG.length];
  const stepDur = Math.max(0.14, (60 / bpm) * 0.5);

  if (tracks.pad && step % 8 === 0) {
    for (const [k, off] of [0, 2, 4].entries()) {
      const deg = (chordDeg + off) % scale.length, oct = Math.floor((chordDeg + off) / scale.length) * 12;
      triggerModalVoice(midiToHz(W.rootMidi - 12 + scale[deg] + oct), stepDur * 7.5, 0.075, (k - 1) * 0.35, [{ ratio: 1, amp: 1, atk: 0.14, decayScale: 1 }, { ratio: 2, amp: 0.3, atk: 0.18, decayScale: 0.85 }]);
    }
  }
  if (tracks.bass && step % 2 === 0) {
    const bassNote = W.rootMidi - 24 + scale[chordDeg % scale.length] + (step % 4 === 2 ? 7 : 0);
    triggerModalVoice(midiToHz(bassNote), stepDur * 1.8, 0.11, -0.12, [{ ratio: 1, amp: 1, atk: 0.01, decayScale: 0.9 }, { ratio: 2, amp: 0.42, atk: 0.01, decayScale: 0.55 }]);
  }
  if (tracks.lead && (W.style !== 'ambient-pad' || step % 2 === 0)) {
    const arpIdx = (chordDeg + (step % 5) * 2) % scale.length;
    triggerModalVoice(midiToHz(W.rootMidi + scale[arpIdx] + (step % 6 === 5 ? 12 : 0)), stepDur * (W.style === 'ambient-pad' ? 2.8 : 1.3), 0.09, Math.sin(step * 0.9) * 0.48, [{ ratio: 1, amp: 1, atk: 0.008, decayScale: 1 }, { ratio: 2, amp: 0.38, atk: 0.008, decayScale: 0.65 }, { ratio: 3.01, amp: 0.18, atk: 0.008, decayScale: 0.4 }]);
  }
  if (tracks.rhythm) {
    if (step % 4 === 0) triggerPercussion('kick');
    if (step % 4 === 2) triggerPercussion('snare');
    triggerPercussion('hat');
  }
  step += 1;
  updateStepDots();
}

function updateStepDots() {
  const active = (step - 1) & 15;
  for (let i = 0; i < 16; i++) {
    const el = document.getElementById('aud-step-' + i);
    if (el) el.style.background = playing && i === active ? 'var(--v-accent)' : 'var(--v-surface-alt)';
  }
}

let canvasEl = null;
function drawLiveAnalyser() {
  if (canvasEl) {
    const c2d = canvasEl.getContext('2d'), w = canvasEl.width, h = canvasEl.height;
    c2d.fillStyle = '#0b0f14'; c2d.fillRect(0, 0, w, h);
    if (analyser && playing) {
      const freq = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(freq);
      const bw = w / freq.length;
      for (let i = 0; i < freq.length; i++) {
        const bh = (freq[i] / 255) * (h * 0.86);
        c2d.fillStyle = i % 2 === 0 ? '#10b981' : '#38bdf8';
        c2d.fillRect(i * bw, h - bh, Math.max(2, bw - 1), bh);
      }
      const wave = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(wave);
      c2d.strokeStyle = '#f8fafc'; c2d.lineWidth = 1.6; c2d.beginPath();
      for (let i = 0; i < wave.length; i++) {
        const x = (i / wave.length) * w, y = (wave[i] / 255) * h;
        if (i === 0) c2d.moveTo(x, y); else c2d.lineTo(x, y);
      }
      c2d.stroke();
    } else {
      c2d.strokeStyle = 'rgba(16,185,129,0.45)'; c2d.lineWidth = 1.5; c2d.beginPath();
      c2d.moveTo(0, h / 2); c2d.lineTo(w, h / 2); c2d.stroke();
    }
  }
  if (playing && !document.hidden) rafId = requestAnimationFrame(drawLiveAnalyser);
  else rafId = null;
}

function stopPlay() {
  playing = false;
  if (timer) { clearInterval(timer); timer = null; }
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  if (ctx && ctx.state === 'running') { try { void ctx.suspend(); } catch (_) {} }
  render();
}
function startPlay() {
  if (!ensureAudio()) return;
  playing = true; playStep();
  timer = setInterval(playStep, Math.max(115, Math.round((60 / bpm) * 500)));
  render(); drawLiveAnalyser();
}

window.addEventListener('pagehide', () => { stopPlay(); disposeAudioContext(); });
window.addEventListener('beforeunload', () => { disposeAudioContext(); });

function exportWav() {
  const sr = 22050, durSec = Math.min(14, Math.max(4, W.durationSec)), total = sr * durSec;
  const left = new Float32Array(total), right = new Float32Array(total);
  const scale = SCALES[scaleName] || SCALES.pentatonic, stepSec = (60 / bpm) * 0.5, numSteps = Math.floor(durSec / stepSec);
  function addNote(t0, dur, hz, vel, pan, modes) {
    const s0 = Math.max(0, Math.floor(t0 * sr)), s1 = Math.min(total, Math.floor((t0 + dur) * sr));
    const ang = (pan + 1) * Math.PI * 0.25, gL = Math.cos(ang) * vel, gR = Math.sin(ang) * vel;
    for (let i = s0; i < s1; i++) {
      const t = (i - s0) / sr, atk = Math.min(1, t / 0.015);
      let v = 0; for (const m of modes) v += m.amp * Math.exp(-m.damp * t) * Math.sin(2 * Math.PI * hz * m.ratio * t);
      left[i] += v * atk * gL; right[i] += v * atk * gR;
    }
  }
  for (let st = 0; st < numSteps; st++) {
    const t0 = st * stepSec, chordDeg = PROG[Math.floor(st / 8) % PROG.length];
    if (tracks.pad && st % 8 === 0) for (const [k, off] of [0, 2, 4].entries()) {
      const deg = (chordDeg + off) % scale.length, oct = Math.floor((chordDeg + off) / scale.length) * 12;
      addNote(t0, stepSec * 7.8, midiToHz(W.rootMidi - 12 + scale[deg] + oct), 0.14, (k - 1) * 0.35, [{ ratio: 1, amp: 1, damp: 0.45 }, { ratio: 2, amp: 0.28, damp: 0.9 }]);
    }
    if (tracks.bass && st % 2 === 0) addNote(t0, stepSec * 1.8, midiToHz(W.rootMidi - 24 + scale[chordDeg % scale.length]), 0.22, -0.12, [{ ratio: 1, amp: 1, damp: 2.8 }, { ratio: 2, amp: 0.4, damp: 4.5 }]);
    if (tracks.lead && (W.style !== 'ambient-pad' || st % 2 === 0)) {
      const arpIdx = (chordDeg + (st % 5) * 2) % scale.length;
      addNote(t0, stepSec * 1.6, midiToHz(W.rootMidi + scale[arpIdx]), 0.18, Math.sin(st * 0.9) * 0.48, [{ ratio: 1, amp: 1, damp: 2.2 }, { ratio: 2, amp: 0.36, damp: 4.2 }]);
    }
    if (tracks.rhythm) {
      if (st % 4 === 0) addNote(t0, 0.2, 62, 0.34, 0, [{ ratio: 1, amp: 1, damp: 12 }]);
      if (st % 4 === 2) {
        const s0 = Math.max(0, Math.floor(t0 * sr)), s1 = Math.min(total, Math.floor((t0 + 0.12) * sr));
        let seedN = (st * 2654435761) >>> 0;
        for (let i = s0; i < s1; i++) {
          seedN = (Math.imul(seedN, 1664525) + 1013904223) >>> 0;
          const n = ((seedN / 4294967296) * 2 - 1) * Math.exp(-(i - s0) / (sr * 0.032)) * 0.16;
          left[i] += n; right[i] += n * 0.94;
        }
      }
      const h0 = Math.max(0, Math.floor(t0 * sr)), h1 = Math.min(total, Math.floor((t0 + 0.04) * sr));
      let seedH = ((st + 17) * 2246822519) >>> 0;
      for (let i = h0; i < h1; i++) {
        seedH = (Math.imul(seedH, 1664525) + 1013904223) >>> 0;
        const n = ((seedH / 4294967296) * 2 - 1) * Math.exp(-(i - h0) / (sr * 0.012)) * 0.065;
        left[i] += n * 0.85; right[i] += n * 1.05;
      }
    }
  }
  // Gentle cross-channel stereo reverb + EBU R128 / peak-safe mastering
  const delayL = Math.floor(sr * 0.071), delayR = Math.floor(sr * 0.097);
  for (let i = Math.max(delayL, delayR); i < total; i++) {
    left[i] += right[i - delayL] * 0.16;
    right[i] += left[i - delayR] * 0.16;
  }
  let sumSq = 0, peak = 0;
  for (let i = 0; i < total; i++) {
    const al = Math.abs(left[i]), ar = Math.abs(right[i]);
    if (al > peak) peak = al; if (ar > peak) peak = ar;
    sumSq += left[i] * left[i] + right[i] * right[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, total * 2));
  const targetGain = rms > 1e-4 ? Math.min(2.2, 0.18 / rms) : 1;
  const gain = peak * targetGain > 0.92 ? 0.92 / Math.max(1e-4, peak) : targetGain;
  const dataBytes = total * 4, buf = new ArrayBuffer(44 + dataBytes), dv = new DataView(buf);
  const ws = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); ws(8, 'WAVE'); ws(12, 'fmt '); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, 2, true); dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true);
  dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); ws(36, 'data'); dv.setUint32(40, dataBytes, true);
  let p = 44;
  for (let i = 0; i < total; i++) {
    dv.setInt16(p, Math.max(-32767, Math.min(32767, Math.round(Math.tanh(left[i] * gain) * 32767))), true); p += 2;
    dv.setInt16(p, Math.max(-32767, Math.min(32767, Math.round(Math.tanh(right[i] * gain) * 32767))), true); p += 2;
  }
  const url = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  const a = document.createElement('a'); a.href = url; a.download = (W.title || 'verdant-audio').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.wav'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function exportMidi() {
  const ppqn = 480, usPerBeat = Math.round(60000000 / Math.max(45, bpm));
  const scale = SCALES[scaleName] || SCALES.pentatonic, durSec = Math.min(14, Math.max(4, W.durationSec));
  const numSteps = Math.floor(durSec / ((60 / bpm) * 0.5)), msgs = [];
  msgs.push([0, [0xff, 0x51, 0x03, (usPerBeat >>> 16) & 255, (usPerBeat >>> 8) & 255, usPerBeat & 255]]);
  for (let st = 0; st < numSteps; st++) {
    const t = st * (ppqn >> 1), chordDeg = PROG[Math.floor(st / 8) % PROG.length];
    if (tracks.pad && st % 8 === 0) for (const off of [0, 2, 4]) {
      const n = Math.max(0, Math.min(127, W.rootMidi - 12 + scale[(chordDeg + off) % scale.length]));
      msgs.push([t, [0x90, n, 64]], [t + ppqn * 3, [0x80, n, 0]]);
    }
    if (tracks.bass && st % 2 === 0) {
      const bn = Math.max(0, Math.min(127, W.rootMidi - 24 + scale[chordDeg % scale.length] + (st % 4 === 2 ? 7 : 0)));
      msgs.push([t, [0x92, bn, 76]], [t + ppqn, [0x82, bn, 0]]);
    }
    if (tracks.lead && (W.style !== 'ambient-pad' || st % 2 === 0)) {
      const n = Math.max(0, Math.min(127, W.rootMidi + scale[(chordDeg + (st % 5) * 2) % scale.length]));
      msgs.push([t, [0x91, n, 82]], [t + (ppqn >> 1), [0x81, n, 0]]);
    }
    if (tracks.rhythm) {
      if (st % 4 === 0) msgs.push([t, [0x99, 36, 96]], [t + 120, [0x89, 36, 0]]);
      if (st % 4 === 2) msgs.push([t, [0x99, 38, 86]], [t + 120, [0x89, 38, 0]]);
      msgs.push([t, [0x99, 42, 62]], [t + 80, [0x89, 42, 0]]);
    }
  }
  msgs.sort((a, b) => a[0] - b[0]);
  const trk = []; let prev = 0;
  const vlq = (v) => { const s = [v & 127]; v >>>= 7; while (v > 0) { s.push((v & 127) | 128); v >>>= 7; } for (let i = s.length - 1; i >= 0; i--) trk.push(s[i]); };
  for (const [tk, bs] of msgs) { vlq(Math.max(0, tk - prev)); for (const b of bs) trk.push(b); prev = tk; }
  trk.push(0, 0xff, 0x2f, 0);
  const out = new Uint8Array(22 + trk.length), dv = new DataView(out.buffer);
  out.set([0x4d, 0x54, 0x68, 0x64], 0); dv.setUint32(4, 6, false); dv.setUint16(8, 1, false); dv.setUint16(10, 1, false); dv.setUint16(12, ppqn, false);
  out.set([0x4d, 0x54, 0x72, 0x6b], 14); dv.setUint32(18, trk.length, false); out.set(trk, 22);
  const url = URL.createObjectURL(new Blob([out], { type: 'audio/midi' }));
  const a = document.createElement('a'); a.href = url; a.download = (W.title || 'verdant-audio').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.mid'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function render() {
  root.innerHTML = '';
  canvasEl = document.createElement('canvas'); canvasEl.className = 'organ-canvas'; canvasEl.width = 640; canvasEl.height = 170;
  root.appendChild(canvasEl);
  drawLiveAnalyser();

  const seq = document.createElement('div'); seq.style.display = 'grid'; seq.style.gridTemplateColumns = 'repeat(16, 1fr)'; seq.style.gap = '4px'; seq.style.marginTop = '10px';
  for (let i = 0; i < 16; i++) {
    const d = document.createElement('div'); d.id = 'aud-step-' + i;
    d.style.height = '6px'; d.style.borderRadius = '999px'; d.style.background = 'var(--v-surface-alt)';
    seq.appendChild(d);
  }
  root.appendChild(seq);

  const stems = document.createElement('div'); stems.className = 'organ-row'; stems.style.marginTop = '10px'; stems.style.gap = '6px';
  for (const [key, label] of [['pad', 'Pad'], ['bass', 'Bass'], ['lead', 'Lead'], ['rhythm', 'Drums']]) {
    const tb = document.createElement('button'); tb.type = 'button';
    tb.className = 'organ-btn ' + (tracks[key] ? 'primary' : 'ghost');
    tb.style.fontSize = '11px'; tb.style.padding = '4px 10px';
    tb.textContent = label;
    tb.onclick = () => { tracks[key] = !tracks[key]; render(); };
    stems.appendChild(tb);
  }
  root.appendChild(stems);

  const foot = document.createElement('div'); foot.className = 'doc-footer'; foot.style.marginTop = '12px';
  const left = document.createElement('div'); left.className = 'organ-row';
  const playBtn = document.createElement('button'); playBtn.className = 'organ-btn primary'; playBtn.textContent = playing ? 'Stop' : 'Play Stereo';
  playBtn.onclick = () => (playing ? stopPlay() : startPlay());
  const meta = document.createElement('span'); meta.textContent = bpm + ' BPM · ' + scaleName[0].toUpperCase() + scaleName.slice(1);
  left.append(playBtn, meta);
  const right = document.createElement('div'); right.className = 'organ-row';
  const wavBtn = document.createElement('button'); wavBtn.className = 'organ-btn'; wavBtn.textContent = 'Download Stereo WAV'; wavBtn.onclick = exportWav;
  const midBtn = document.createElement('button'); midBtn.className = 'organ-btn ghost'; midBtn.textContent = 'MIDI'; midBtn.onclick = exportMidi;
  right.append(wavBtn, midBtn);
  foot.append(left, right); root.appendChild(foot);
}
if (window.verdant?.onInput) {
  window.verdant.onInput((input) => {
    const text = (typeof input === 'string' ? input : String((input && (input.prompt || input.text)) || '')).toLowerCase();
    const bm = text.match(/\\b(\\d{2,3})\\s*bpm\\b/);
    if (bm) bpm = Math.max(45, Math.min(200, Number(bm[1])));
    else if (/\\b(faster|upbeat|energetic)\\b/.test(text)) bpm = Math.min(170, bpm + 16);
    else if (/\\b(slower|calmer|ambient)\\b/.test(text)) bpm = Math.max(60, bpm - 14);
    for (const sc of ['pentatonic','major','minor','dorian']) if (text.includes(sc)) scaleName = sc;
    if (/\\b(drum|beat|rhythm|percussion)\\b/.test(text)) tracks.rhythm = !/\\b(no|remove|without)\\s+(drum|beat|rhythm)/.test(text);
    if (/\\bplay\\b/.test(text) && !playing) startPlay();
    else if (/\\bstop|pause\\b/.test(text) && playing) stopPlay();
    else render();
    return { ok: true, bpm, scale: scaleName };
  });
}
render();
`}function ke(e){return JSON.stringify(e).replace(/<\//g,`<\\/`)}function Ae(e){return`
const W = ${ke(e)};
const root = document.getElementById('organ-root');
let chapters = W.chapters.map((c) => ({ ...c }));
let activeIdx = 0;
let viewMode = 'write';
let exportOpen = false;
let saveStatus = 'Saved locally';

function totalWords() {
  return chapters.reduce((acc, c) => acc + (c.body && c.body.trim() ? c.body.trim().split(/\\s+/).length : 0), 0);
}
function chapterWords(c) {
  return c && c.body && c.body.trim() ? c.body.trim().split(/\\s+/).length : 0;
}
function persist() {
  saveStatus = 'Saved locally';
  try { window.verdant?.storage?.set('chapters', chapters); } catch (_) {}
  updateFooter();
}
async function hydrate() {
  try {
    const saved = await window.verdant?.storage?.get('chapters');
    if (Array.isArray(saved) && saved.length > 0) {
      chapters = saved;
      render();
    }
  } catch (_) {}
}
function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function renderMarkdownProse(md) {
  const lines = String(md || '').split('\\n');
  const out = [];
  let inList = false;
  let para = [];
  const flushPara = () => {
    if (!para.length) return;
    const inline = esc(para.join(' '))
      .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
      .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
      .replace(/\\*(.+?)\\*/g, '<em>$1</em>');
    out.push('<p>' + inline + '</p>');
    para = [];
  };
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { flushPara(); closeList(); continue; }
    if (/^---+$/.test(line.trim())) { flushPara(); closeList(); out.push('<hr>'); continue; }
    const h3 = line.match(/^###\\s+(.+)/); if (h3) { flushPara(); closeList(); out.push('<h3>' + esc(h3[1]) + '</h3>'); continue; }
    const h2 = line.match(/^##\\s+(.+)/); if (h2) { flushPara(); closeList(); out.push('<h2>' + esc(h2[1]) + '</h2>'); continue; }
    const h1 = line.match(/^#\\s+(.+)/); if (h1) { flushPara(); closeList(); out.push('<h1>' + esc(h1[1]) + '</h1>'); continue; }
    const bq = line.match(/^>\\s+(.+)/); if (bq) { flushPara(); closeList(); out.push('<blockquote>' + esc(bq[1]) + '</blockquote>'); continue; }
    const li = line.match(/^[-*]\\s+(.+)/);
    if (li) {
      flushPara();
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push('<li>' + esc(li[1]).replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>').replace(/\\*(.+?)\\*/g, '<em>$1</em>') + '</li>');
      continue;
    }
    closeList();
    para.push(line.trim());
  }
  flushPara(); closeList();
  return out.length ? out.join('') : '<p style="color:var(--v-muted);font-style:italic">Start writing or ask the prompt bar below to draft this section.</p>';
}
function fullMarkdown() {
  return '# ' + W.title + '\\n\\n' + (W.premise ? '_' + W.premise + '_\\n\\n' : '') +
    chapters.map((c) => '## ' + c.title + '\\n\\n' + (c.body || c.summary || '')).join('\\n\\n');
}
function updateFooter() {
  const el = document.getElementById('doc-footer-meta');
  if (!el) return;
  const words = totalWords();
  const readMin = Math.max(1, Math.round(words / 220));
  const pct = Math.min(100, Math.round((words / Math.max(1, W.targetWordCount)) * 100));
  el.innerHTML = '<span>' + words.toLocaleString() + ' words · ' + readMin + ' min read</span><span class="doc-progress"><i style="width:' + pct + '%"></i></span>';
  const st = document.getElementById('doc-save-status');
  if (st) st.textContent = saveStatus;
}
function autoSize(ta) {
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = Math.max(340, ta.scrollHeight) + 'px';
}

function render() {
  if (activeIdx >= chapters.length) activeIdx = Math.max(0, chapters.length - 1);
  const ch = chapters[activeIdx] || chapters[0];
  root.innerHTML = '';

  const bar = document.createElement('div'); bar.className = 'doc-topbar';
  const chRow = document.createElement('div'); chRow.className = 'doc-chapters';
  chapters.forEach((c, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'doc-ch-pill' + (idx === activeIdx ? ' active' : '');
    b.textContent = c.title || ('Section ' + (idx + 1));
    b.onclick = () => { activeIdx = idx; exportOpen = false; render(); };
    chRow.appendChild(b);
  });
  const addCh = document.createElement('button');
  addCh.type = 'button'; addCh.className = 'doc-ch-pill'; addCh.title = 'Add section'; addCh.textContent = '+ Section';
  addCh.onclick = () => {
    chapters.push({ title: 'Section ' + (chapters.length + 1), beat: 'Section', summary: '', body: '' });
    activeIdx = chapters.length - 1; viewMode = 'write'; exportOpen = false; persist(); render();
  };
  chRow.appendChild(addCh);

  const right = document.createElement('div'); right.className = 'organ-row';
  const seg = document.createElement('div'); seg.className = 'organ-seg';
  for (const [m, lbl] of [['write', 'Write'], ['read', 'Read']]) {
    const sb = document.createElement('button'); sb.type = 'button';
    sb.className = viewMode === m ? 'active' : '';
    sb.textContent = lbl;
    sb.onclick = () => { viewMode = m; exportOpen = false; render(); };
    seg.appendChild(sb);
  }
  right.appendChild(seg);

  const menuWrap = document.createElement('div'); menuWrap.className = 'doc-menu';
  const expTrigger = document.createElement('button'); expTrigger.type = 'button'; expTrigger.className = 'organ-btn ghost'; expTrigger.textContent = 'Export ▾';
  expTrigger.onclick = (e) => { e.stopPropagation(); exportOpen = !exportOpen; render(); };
  menuWrap.appendChild(expTrigger);
  if (exportOpen) {
    const pop = document.createElement('div'); pop.className = 'doc-popover';
    const bCopy = document.createElement('button'); bCopy.type = 'button'; bCopy.textContent = 'Copy Markdown';
    bCopy.onclick = () => { (window.verdant?.browser?.copyText || window.verdant?.copyText)?.(fullMarkdown()); exportOpen = false; saveStatus = 'Copied to clipboard'; render(); };
    const bMd = document.createElement('button'); bMd.type = 'button'; bMd.textContent = 'Download .md';
    bMd.onclick = () => { (window.verdant?.browser?.downloadFile || window.verdant?.downloadFile)?.(W.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.md', fullMarkdown(), 'text/markdown'); exportOpen = false; render(); };
    const bHtml = document.createElement('button'); bHtml.type = 'button'; bHtml.textContent = 'Download .html';
    bHtml.onclick = () => {
      const toc = chapters.length > 1
        ? '<nav style="border-bottom:1px solid #e2e8f0;padding-bottom:12px;margin-bottom:24px"><strong>Contents</strong><ul>' + chapters.map((c, idx) => '<li><a href="#ch-' + idx + '">' + esc(c.title || ('Section ' + (idx + 1))) + '</a></li>').join('') + '</ul></nav>'
        : '';
      const bodyHtml = '<h1>' + esc(W.title) + '</h1>' + (W.premise ? '<p><em>' + esc(W.premise) + '</em></p>' : '') + toc +
        chapters.map((c, idx) => '<section id="ch-' + idx + '"><h2>' + esc(c.title || ('Section ' + (idx + 1))) + '</h2>' + renderMarkdownProse(c.body || c.summary || '') + '</section>').join('');
      const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + esc(W.title) + '</title><style>body{max-width:680px;margin:56px auto;font-family:Georgia,serif;font-size:17px;line-height:1.85;padding:0 20px;color:#0f172a}nav a{color:#0f5132;text-decoration:none}</style></head><body>' + bodyHtml + '</body></html>';
      (window.verdant?.browser?.downloadFile || window.verdant?.downloadFile)?.(W.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.html', html, 'text/html');
      exportOpen = false; render();
    };
    const bTxt = document.createElement('button'); bTxt.type = 'button'; bTxt.textContent = 'Download .txt';
    bTxt.onclick = () => {
      (window.verdant?.browser?.downloadFile || window.verdant?.downloadFile)?.(W.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.txt', fullMarkdown().replace(/^#+\s*/gm, ''), 'text/plain');
      exportOpen = false; render();
    };
    pop.append(bCopy, bMd, bHtml, bTxt);
    if (chapters.length > 1) {
      const bDel = document.createElement('button'); bDel.type = 'button'; bDel.style.color = '#dc2626'; bDel.textContent = 'Remove current section';
      bDel.onclick = () => { chapters.splice(activeIdx, 1); activeIdx = Math.max(0, activeIdx - 1); exportOpen = false; persist(); render(); };
      pop.appendChild(bDel);
    }
    menuWrap.appendChild(pop);
  }
  right.appendChild(menuWrap);
  bar.append(chRow, right);
  root.appendChild(bar);

  if (viewMode === 'write') {
    const titleIn = document.createElement('input');
    titleIn.id = 'doc-section-title'; titleIn.name = 'doc-section-title';
    titleIn.type = 'text'; titleIn.className = 'doc-title-input';
    titleIn.value = ch.title || ''; titleIn.placeholder = 'Untitled section';
    titleIn.oninput = () => {
      ch.title = titleIn.value;
      const pills = root.querySelectorAll('.doc-ch-pill');
      if (pills[activeIdx]) pills[activeIdx].textContent = ch.title || ('Section ' + (activeIdx + 1));
      persist();
    };
    const subIn = document.createElement('input');
    subIn.id = 'doc-section-subtitle'; subIn.name = 'doc-section-subtitle';
    subIn.type = 'text'; subIn.className = 'doc-sub-input';
    subIn.value = ch.summary || ''; subIn.placeholder = 'Optional subtitle or focus note…';
    subIn.oninput = () => { ch.summary = subIn.value; persist(); };

    const ta = document.createElement('textarea');
    ta.id = 'doc-section-body'; ta.name = 'doc-section-body';
    ta.className = 'doc-editor';
    ta.placeholder = 'Write freely… Markdown formatting works when you switch to Read.';
    ta.value = ch.body || '';
    ta.oninput = () => { ch.body = ta.value; autoSize(ta); persist(); };
    root.append(titleIn, subIn, ta);
    requestAnimationFrame(() => autoSize(ta));
  } else {
    const h = document.createElement('h1'); h.className = 'doc-title-input'; h.textContent = ch.title || 'Untitled section';
    root.appendChild(h);
    if (ch.summary) {
      const sub = document.createElement('p'); sub.className = 'doc-sub-input'; sub.textContent = ch.summary;
      root.appendChild(sub);
    }
    const prose = document.createElement('article'); prose.className = 'doc-prose';
    prose.innerHTML = renderMarkdownProse(ch.body || ch.summary || '');
    root.appendChild(prose);
  }

  const foot = document.createElement('footer'); foot.className = 'doc-footer';
  const meta = document.createElement('div'); meta.id = 'doc-footer-meta';
  const status = document.createElement('span'); status.id = 'doc-save-status'; status.textContent = saveStatus;
  foot.append(meta, status);
  root.appendChild(foot);
  updateFooter();
}

if (window.verdant?.onInput) {
  window.verdant.onInput(async (input) => {
    const text = typeof input === 'string' ? input : String((input && (input.prompt || input.text)) || '');
    const lower = text.toLowerCase();
    if (/\\b(read|reading|preview)\\s*(mode|view)?\\b/.test(lower)) { viewMode = 'read'; render(); return { ok: true, mode: 'read' }; }
    if (/\\b(write|edit|writing)\\s*(mode|view)?\\b/.test(lower)) { viewMode = 'write'; render(); return { ok: true, mode: 'write' }; }
    if (/\\b(add|new)\\s+(chapter|section)\\b/.test(lower)) {
      const nameMatch = text.match(/(?:about|titled|called|named)\\s+["']?([^"'.!?]{2,60})/i);
      chapters.push({ title: nameMatch ? nameMatch[1].trim() : 'Section ' + (chapters.length + 1), beat: 'Section', summary: '', body: '' });
      activeIdx = chapters.length - 1; viewMode = 'write'; persist(); render();
      return { ok: true, added: chapters[activeIdx].title };
    }
    if (window.verdant?.ask && text.trim()) {
      const ch = chapters[activeIdx] || chapters[0];
      saveStatus = 'Drafting…'; updateFooter();
      try {
        const reply = await window.verdant.ask('Document "' + W.title + '" (' + W.genre + ', voice: ' + W.voice + '). Current section "' + ch.title + '":\\n' + (ch.body || ch.summary || '').slice(-900) + '\\n\\nUser request: ' + text + '\\nWrite only the prose to append or revise.');
        const clean = String(reply || '').trim();
        if (clean) {
          ch.body = (ch.body ? ch.body + '\\n\\n' : '') + clean;
          persist(); render();
          return { ok: true, words: chapterWords(ch) };
        }
      } catch (_) {}
      saveStatus = 'Saved locally'; updateFooter();
    }
    return { ok: true };
  });
}

document.addEventListener('click', () => { if (exportOpen) { exportOpen = false; render(); } });
render();
hydrate();
`}function je(e){return`
const W = ${ke(e)};
const root = document.getElementById('organ-root');
let hypotheses = (W.hypotheses || []).map((h) => ({ ...h }));
let milestones = (W.milestones || []).map((m) => ({ ...m }));
let notes = Array.isArray(W.evidence) ? W.evidence.map((n) => ({ ...n })) : [];

function persist() { try { window.verdant?.storage?.set('research', { hypotheses, milestones, notes }); } catch (_) {} }
async function hydrate() {
  try {
    const saved = await window.verdant?.storage?.get('research');
    if (saved && Array.isArray(saved.hypotheses)) {
      if (saved.hypotheses.length > hypotheses.length) hypotheses = saved.hypotheses;
      if (Array.isArray(saved.milestones) && saved.milestones.length > milestones.length) milestones = saved.milestones;
      if (Array.isArray(saved.notes) && saved.notes.length > notes.length) notes = saved.notes;
      render();
    }
  } catch (_) {}
}
function exportMarkdown() {
  const md = [
    '# ' + W.topic, '', '> ' + W.question, '',
    '## Hypotheses', ...hypotheses.map((h) => '- **' + h.id + '** [' + h.status + ']: ' + h.statement), '',
    '## Evidence & Findings', ...(notes.length ? notes.map((n) => '- [' + n.verdict + '] (' + n.hypothesisId + ') ' + n.text + ' — _' + n.date + '_') : ['- No entries logged yet.']), '',
    '## Milestones', ...milestones.map((m) => '- [' + (m.status === 'done' ? 'x' : ' ') + '] ' + m.title + ' (' + m.dueLabel + ' · ' + m.status + ')')
  ].join('\\n');
  const dl = window.verdant?.browser?.downloadFile || window.verdant?.downloadFile;
  dl?.((W.topic || 'research').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-report.md', md, 'text/markdown');
}

function sectionHeader(label) {
  const d = document.createElement('div');
  d.style.cssText = 'font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:var(--v-muted);margin:20px 0 8px';
  d.textContent = label;
  return d;
}

function render() {
  root.innerHTML = '';
  const doneCount = milestones.filter((m) => m.status === 'done').length;

  const top = document.createElement('div'); top.className = 'doc-topbar';
  const tracks = document.createElement('div'); tracks.className = 'doc-chapters';
  for (const t of (W.tracks || [])) {
    const p = document.createElement('span'); p.className = 'organ-pill'; p.textContent = t; tracks.appendChild(p);
  }
  const prog = document.createElement('span'); prog.className = 'organ-pill';
  prog.textContent = doneCount + ' of ' + milestones.length + ' milestones done';
  tracks.appendChild(prog);
  top.appendChild(tracks);
  root.appendChild(top);

  const q = document.createElement('h2');
  q.style.cssText = 'margin:4px 0 12px;font-size:20px;font-weight:700;line-height:1.4;letter-spacing:-0.015em';
  q.textContent = W.question || W.topic;
  root.appendChild(q);

  root.appendChild(sectionHeader('Hypotheses'));
  hypotheses.forEach((h) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--v-border);border-radius:10px;margin-bottom:8px;background:var(--v-bg)';
    const txt = document.createElement('span'); txt.style.lineHeight = '1.5'; txt.textContent = h.id + ' · ' + h.statement;
    const st = document.createElement('button'); st.type = 'button';
    st.className = 'organ-btn' + (h.status === 'supported' ? ' primary' : '');
    st.textContent = h.status;
    st.onclick = () => { h.status = h.status === 'open' ? 'supported' : h.status === 'supported' ? 'refuted' : 'open'; persist(); render(); };
    row.append(txt, st); root.appendChild(row);
  });

  root.appendChild(sectionHeader('Evidence & Findings'));
  if (notes.length === 0) {
    const empty = document.createElement('p');
    empty.style.cssText = 'margin:0 0 8px;font-size:13px;color:var(--v-muted);font-style:italic';
    empty.textContent = 'No evidence logged yet. Use the prompt bar below (e.g. "Log evidence: ...") to record observations.';
    root.appendChild(empty);
  } else {
    notes.forEach((n) => {
      const row = document.createElement('div');
      row.style.cssText = 'padding:10px 12px;border-left:3px solid var(--v-accent);border-radius:8px;background:var(--v-surface-alt);margin-bottom:8px;font-size:13.5px;line-height:1.55';
      const meta = document.createElement('div'); meta.style.cssText = 'font-size:11px;font-weight:600;color:var(--v-muted);margin-bottom:3px';
      meta.textContent = n.hypothesisId + ' · ' + n.verdict + (n.date ? ' · ' + n.date : '');
      const body = document.createElement('div'); body.textContent = n.text;
      row.append(meta, body); root.appendChild(row);
    });
  }

  root.appendChild(sectionHeader('Milestones'));
  milestones.forEach((m) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--v-border);border-radius:10px;margin-bottom:8px;background:var(--v-bg)';
    const txt = document.createElement('span'); txt.textContent = m.title + ' · ' + m.dueLabel;
    const st = document.createElement('button'); st.type = 'button';
    st.className = 'organ-btn' + (m.status === 'done' ? ' primary' : '');
    st.textContent = m.status;
    st.onclick = () => { m.status = m.status === 'planned' ? 'in-progress' : m.status === 'in-progress' ? 'done' : 'planned'; persist(); render(); };
    row.append(txt, st); root.appendChild(row);
  });

  const foot = document.createElement('footer'); foot.className = 'doc-footer'; foot.style.marginTop = '18px';
  const left = document.createElement('span'); left.textContent = hypotheses.length + ' hypotheses · ' + notes.length + ' findings';
  const actions = document.createElement('div'); actions.className = 'organ-row';
  if (window.verdant?.ask) {
    const synthBtn = document.createElement('button'); synthBtn.type = 'button'; synthBtn.className = 'organ-btn ghost'; synthBtn.textContent = 'Synthesize Findings';
    synthBtn.onclick = async () => {
      synthBtn.disabled = true; synthBtn.textContent = 'Synthesizing…';
      try {
        const prompt = 'Synthesize concise research findings for "' + W.topic + '" (' + W.question + '). Hypotheses: ' + hypotheses.map((h) => h.id + ' [' + h.status + ']: ' + h.statement).join('; ') + '. Evidence: ' + notes.map((n) => n.verdict + ': ' + n.text).join('; ');
        const reply = await window.verdant.ask(prompt);
        notes.unshift({ hypothesisId: 'Synthesis', verdict: 'observation', text: String(reply || '').trim(), date: new Date().toLocaleDateString() });
        persist(); render();
      } catch (_) { synthBtn.disabled = false; synthBtn.textContent = 'Synthesize Findings'; }
    };
    actions.appendChild(synthBtn);
  }
  const mdBtn = document.createElement('button'); mdBtn.type = 'button'; mdBtn.className = 'organ-btn primary'; mdBtn.textContent = 'Export Markdown'; mdBtn.onclick = exportMarkdown;
  actions.appendChild(mdBtn);
  foot.append(left, actions); root.appendChild(foot);
}

if (window.verdant?.onInput) {
  window.verdant.onInput((input) => {
    const text = String(input?.prompt || input?.text || input || '').trim();
    const low = text.toLowerCase();
    const hm = text.match(/\\badd\\s+hypothesis\\b(?:\\s+that)?[:\\s-]*(.+)$/i);
    if (hm) { hypotheses.push({ id: 'H' + (hypotheses.length + 1), statement: hm[1].trim(), status: 'open' }); persist(); render(); return { ok: true, hypotheses: hypotheses.length }; }
    const em = text.match(/\\b(?:log|add)\\s+(?:evidence|finding|observation)\\b[:\\s-]*(.+)$/i);
    if (em) {
      const verdict = /\\brefut|disprov|fail/i.test(low) ? 'refuting' : /\\bsupport|confirm|improv|drop|gain/i.test(low) ? 'supporting' : 'observation';
      notes.unshift({ hypothesisId: hypotheses[0]?.id || 'General', verdict, text: em[1].trim(), date: new Date().toLocaleDateString() });
      persist(); render(); return { ok: true, notes: notes.length };
    }
    const mm = text.match(/\\badd\\s+milestone\\b[:\\s-]*(.+)$/i);
    if (mm) { milestones.push({ title: mm[1].trim(), status: 'planned', dueLabel: 'Week ' + (milestones.length + 1) }); persist(); render(); return { ok: true, milestones: milestones.length }; }
    return { ok: true };
  });
}

render();
hydrate();
`}function Me(e){return`
const W = ${ke(e)};
const root = document.getElementById('organ-root');
let state = {
  windows: (W.scheduleWindows || []).map((w) => ({ ...w })),
  checkins: 0,
  streakDays: Array(14).fill(false),
  metricValues: (W.metrics || []).map(() => 0),
  steps: Array.isArray(W.steps) && W.steps.length > 0
    ? W.steps.map((s) => ({ ...s }))
    : [
        { id: 's1', text: W.rulesSummary || 'Review objectives', done: false },
        { id: 's2', text: 'Complete primary action', done: false },
        { id: 's3', text: 'Verify & log completion', done: false },
      ],
  calcInputs: (W.metrics || []).map((m) => m.target || 10),
  scenarios: [],
  cards: Array.isArray(W.cards) && W.cards.length > 0
    ? W.cards.map((c) => ({ ...c }))
    : [
        { id: 'c1', front: 'Core concept of ' + (W.rulesSummary || 'this study deck').slice(0, 48), back: 'Review the key definition, mechanism, and example.', mastered: false },
        { id: 'c2', front: 'How does active recall improve retention?', back: 'Retrieving answers from memory strengthens recall pathways far more than passive re-reading.', mastered: false },
        { id: 'c3', front: 'How can you add a custom card here?', back: 'Type "Add card: Question | Answer" in the prompt bar below.', mastered: false },
      ],
  cardIdx: 0,
  cardFlipped: false,
  monthlyBudget: Number(W.monthlyBudget) || 2000,
  expenses: Array.isArray(W.expenses) && W.expenses.length > 0
    ? W.expenses.map((e) => ({ ...e }))
    : [
        { id: 'e1', label: 'Groceries', category: 'Essentials', amount: 145, at: 'Today' },
        { id: 'e2', label: 'Utilities', category: 'Home', amount: 95, at: 'Today' },
      ],
};

function persist() { try { window.verdant?.storage?.set('utilityState', state); } catch (_) {} }
async function hydrate() {
  try {
    const s = await window.verdant?.storage?.get('utilityState');
    if (s && typeof s === 'object') {
      state = {
        ...state,
        checkins: typeof s.checkins === 'number' ? s.checkins : state.checkins,
        streakDays: Array.isArray(s.streakDays) ? s.streakDays : state.streakDays,
        scenarios: Array.isArray(s.scenarios) ? s.scenarios : state.scenarios,
        windows: Array.isArray(s.windows) && s.windows.length > state.windows.length ? s.windows : state.windows,
        steps: Array.isArray(s.steps) && s.steps.length > state.steps.length ? s.steps : state.steps,
        cards: Array.isArray(s.cards) && s.cards.length > 0 ? s.cards : state.cards,
        expenses: Array.isArray(s.expenses)
          ? (() => {
              const byId = new Map();
              for (const e of [...(state.expenses || []), ...s.expenses]) {
                if (e && e.id && !byId.has(e.id)) byId.set(e.id, e);
              }
              return Array.from(byId.values());
            })()
          : state.expenses,
        monthlyBudget: typeof s.monthlyBudget === 'number' && s.monthlyBudget > 0 ? s.monthlyBudget : state.monthlyBudget,
      };
      render();
    }
  } catch (_) {}
}
function fmtMin(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
function emitConstraints() {
  if (!W.emitsOpaqueConstraints) return;
  try {
    window.verdant?.emit?.('constraint', {
      compartmentId: W.compartmentId, opaqueOnly: true,
      windows: state.windows.filter((w) => w.protectedWindow).map((w) => ({ startMinuteOfDay: w.startMinuteOfDay, endMinuteOfDay: w.endMinuteOfDay, daysOfWeek: w.daysOfWeek })),
    });
  } catch (_) {}
}

function sectionHeader(label) {
  const d = document.createElement('div');
  d.style.cssText = 'font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:var(--v-muted);margin:18px 0 8px';
  d.textContent = label;
  return d;
}

function render() {
  root.innerHTML = '';
  const summary = document.createElement('p');
  summary.style.cssText = 'margin:0 0 16px;font-size:15px;line-height:1.55;color:var(--v-muted)';
  summary.textContent = W.rulesSummary;
  root.appendChild(summary);

  if (W.role === 'focus-timer') {
    const workMin = Number(W.workMinutes) || 25;
    const shortMin = Number(W.shortBreakMinutes) || 5;
    const longMin = Number(W.longBreakMinutes) || 15;
    const modes = { focus: workMin * 60, short: shortMin * 60, long: longMin * 60 };
    if (!window.__verdantTimer) {
      window.__verdantTimer = { mode: 'focus', remaining: modes.focus, running: false, sessions: state.checkins || 0, interval: null, audioCtx: null };
      const closeTimerAudio = () => {
        const tm = window.__verdantTimer;
        if (tm?.interval) { clearInterval(tm.interval); tm.interval = null; }
        if (tm?.audioCtx && tm.audioCtx.state !== 'closed') { try { void tm.audioCtx.close(); } catch (_) {} }
        if (tm) tm.audioCtx = null;
      };
      window.addEventListener('pagehide', closeTimerAudio);
      window.addEventListener('beforeunload', closeTimerAudio);
    }
    const tm = window.__verdantTimer;
    const chime = () => {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!tm.audioCtx || tm.audioCtx.state === 'closed') tm.audioCtx = new AC();
        if (tm.audioCtx.state === 'suspended') void tm.audioCtx.resume();
        const now = tm.audioCtx.currentTime;
        for (const [off, hz] of [[0, 523.25], [0.16, 659.25], [0.32, 783.99]]) {
          const osc = tm.audioCtx.createOscillator(), g = tm.audioCtx.createGain();
          osc.type = 'sine'; osc.frequency.setValueAtTime(hz, now + off);
          g.gain.setValueAtTime(0.001, now + off); g.gain.exponentialRampToValueAtTime(0.11, now + off + 0.02); g.gain.exponentialRampToValueAtTime(0.0005, now + off + 0.35);
          osc.connect(g); g.connect(tm.audioCtx.destination); osc.start(now + off); osc.stop(now + off + 0.38);
        }
      } catch (_) {}
    };
    const fmtClock = (sec) => String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
    const stopTick = () => { if (tm.interval) { clearInterval(tm.interval); tm.interval = null; } tm.running = false; };
    const startTick = () => {
      if (tm.interval) return;
      tm.running = true;
      tm.interval = setInterval(() => {
        if (tm.remaining > 0) {
          tm.remaining -= 1;
          const clk = document.getElementById('timer-clock');
          const bar = document.getElementById('timer-bar-fill');
          if (clk) clk.textContent = fmtClock(tm.remaining);
          if (bar) bar.style.width = Math.round(((modes[tm.mode] - tm.remaining) / Math.max(1, modes[tm.mode])) * 100) + '%';
        } else {
          stopTick(); chime();
          if (tm.mode === 'focus') { tm.sessions += 1; state.checkins = tm.sessions; persist(); }
          tm.mode = tm.mode === 'focus' ? (tm.sessions % 4 === 0 ? 'long' : 'short') : 'focus';
          tm.remaining = modes[tm.mode];
          render();
        }
      }, 1000);
    };

    const modeRow = document.createElement('div'); modeRow.className = 'organ-seg'; modeRow.style.marginBottom = '18px';
    for (const [mKey, mLbl] of [['focus', 'Focus (' + workMin + 'm)'], ['short', 'Short Break (' + shortMin + 'm)'], ['long', 'Long Break (' + longMin + 'm)']]) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = tm.mode === mKey ? 'active' : '';
      b.textContent = mLbl;
      b.onclick = () => { stopTick(); tm.mode = mKey; tm.remaining = modes[mKey]; render(); };
      modeRow.appendChild(b);
    }
    root.appendChild(modeRow);

    const card = document.createElement('div');
    card.style.cssText = 'text-align:center;padding:28px 20px;border:1px solid var(--v-border);border-radius:16px;background:var(--v-bg);margin-bottom:16px';
    const clk = document.createElement('div'); clk.id = 'timer-clock';
    clk.style.cssText = 'font-size:64px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-0.03em;line-height:1;margin-bottom:16px';
    clk.textContent = fmtClock(tm.remaining);
    const barWrap = document.createElement('div');
    barWrap.style.cssText = 'height:8px;border-radius:999px;background:var(--v-surface-alt);overflow:hidden;max-width:340px;margin:0 auto 20px';
    const barFill = document.createElement('div'); barFill.id = 'timer-bar-fill';
    const pct = Math.round(((modes[tm.mode] - tm.remaining) / Math.max(1, modes[tm.mode])) * 100);
    barFill.style.cssText = 'height:100%;background:var(--v-accent);transition:width 0.3s ease;width:' + pct + '%';
    barWrap.appendChild(barFill);

    const controls = document.createElement('div'); controls.className = 'organ-row'; controls.style.justifyContent = 'center'; controls.style.gap = '10px';
    const mainBtn = document.createElement('button'); mainBtn.type = 'button'; mainBtn.className = 'organ-btn primary';
    mainBtn.style.padding = '10px 26px'; mainBtn.textContent = tm.running ? 'Pause' : 'Start';
    mainBtn.onclick = () => { if (tm.running) stopTick(); else startTick(); render(); };
    const resetBtn = document.createElement('button'); resetBtn.type = 'button'; resetBtn.className = 'organ-btn';
    resetBtn.textContent = 'Reset';
    resetBtn.onclick = () => { stopTick(); tm.remaining = modes[tm.mode]; render(); };
    const skipBtn = document.createElement('button'); skipBtn.type = 'button'; skipBtn.className = 'organ-btn ghost';
    skipBtn.textContent = tm.mode === 'focus' ? 'Take Break' : 'Back to Focus';
    skipBtn.onclick = () => { stopTick(); tm.mode = tm.mode === 'focus' ? 'short' : 'focus'; tm.remaining = modes[tm.mode]; render(); };
    controls.append(mainBtn, resetBtn, skipBtn);
    card.append(clk, barWrap, controls);
    root.appendChild(card);

    const foot = document.createElement('footer'); foot.className = 'doc-footer';
    const sessEl = document.createElement('span'); sessEl.textContent = 'Completed focus sessions: ' + tm.sessions;
    const statusEl = document.createElement('span'); statusEl.textContent = tm.running ? 'Running' : 'Ready';
    foot.append(sessEl, statusEl);
    root.appendChild(foot);
    return;
  }

  if (W.role === 'flashcards') {
    if (!Array.isArray(state.cards) || state.cards.length === 0) {
      state.cards = [{ id: 'c1', front: 'First card', back: 'Tap Flip to reveal answer.', mastered: false }];
    }
    const idx = Math.max(0, Math.min(state.cards.length - 1, state.cardIdx || 0));
    const card = state.cards[idx];
    const mastered = state.cards.filter((c) => c.mastered).length;

    const prog = document.createElement('div');
    prog.style.cssText = 'display:flex;justify-content:space-between;font-size:12px;color:var(--v-muted);margin-bottom:10px';
    prog.innerHTML = '<span>Card ' + (idx + 1) + ' of ' + state.cards.length + '</span><span>' + mastered + ' mastered</span>';
    root.appendChild(prog);

    const box = document.createElement('button'); box.type = 'button';
    box.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;min-height:190px;padding:28px 24px;border:1px solid var(--v-border);border-radius:16px;background:var(--v-bg);cursor:pointer;text-align:center;margin-bottom:14px';
    const badge = document.createElement('span'); badge.className = 'organ-pill'; badge.style.marginBottom = '12px';
    badge.textContent = state.cardFlipped ? 'Answer' : 'Question · Click to Flip';
    const body = document.createElement('div'); body.style.cssText = 'font-size:19px;font-weight:600;line-height:1.45;color:var(--v-text)';
    body.textContent = state.cardFlipped ? card.back : card.front;
    box.append(badge, body);
    box.onclick = () => { state.cardFlipped = !state.cardFlipped; render(); };
    root.appendChild(box);

    const row = document.createElement('div'); row.className = 'organ-row'; row.style.justifyContent = 'space-between';
    const nav = document.createElement('div'); nav.className = 'organ-row';
    const prevBtn = document.createElement('button'); prevBtn.type = 'button'; prevBtn.className = 'organ-btn ghost'; prevBtn.textContent = 'Prev';
    prevBtn.onclick = () => { state.cardIdx = (idx - 1 + state.cards.length) % state.cards.length; state.cardFlipped = false; render(); };
    const flipBtn = document.createElement('button'); flipBtn.type = 'button'; flipBtn.className = 'organ-btn'; flipBtn.textContent = 'Flip';
    flipBtn.onclick = () => { state.cardFlipped = !state.cardFlipped; render(); };
    const nextBtn = document.createElement('button'); nextBtn.type = 'button'; nextBtn.className = 'organ-btn ghost'; nextBtn.textContent = 'Next';
    nextBtn.onclick = () => { state.cardIdx = (idx + 1) % state.cards.length; state.cardFlipped = false; render(); };
    nav.append(prevBtn, flipBtn, nextBtn);

    const markBtn = document.createElement('button'); markBtn.type = 'button';
    markBtn.className = 'organ-btn ' + (card.mastered ? 'ghost' : 'primary');
    markBtn.textContent = card.mastered ? 'Mastered ✓' : 'Mark Mastered';
    markBtn.onclick = () => { card.mastered = !card.mastered; state.cardIdx = (idx + 1) % state.cards.length; state.cardFlipped = false; persist(); render(); };
    row.append(nav, markBtn);
    root.appendChild(row);
    return;
  }

  if (W.role === 'budget-tracker') {
    const limit = Math.max(1, Number(state.monthlyBudget) || 2000);
    const spent = (state.expenses || []).reduce((acc, e) => acc + (Number(e.amount) || 0), 0);
    const remaining = limit - spent;
    const pct = Math.min(100, Math.round((spent / limit) * 100));

    const stats = document.createElement('div');
    stats.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px';
    for (const [lbl, val, warn] of [['Monthly Budget', '$' + limit.toLocaleString(), false], ['Spent', '$' + spent.toLocaleString(), false], ['Remaining', (remaining < 0 ? '-$' + Math.abs(remaining).toLocaleString() : '$' + remaining.toLocaleString()), remaining < 0]]) {
      const c = document.createElement('div');
      c.style.cssText = 'padding:12px;border:1px solid var(--v-border);border-radius:12px;background:var(--v-bg)';
      c.innerHTML = '<div style="font-size:11px;color:var(--v-muted)">' + lbl + '</div><div style="font-size:20px;font-weight:700;margin-top:2px;color:' + (warn ? '#dc2626' : 'var(--v-text)') + '">' + val + '</div>';
      stats.appendChild(c);
    }
    root.appendChild(stats);

    const bar = document.createElement('div');
    bar.style.cssText = 'height:8px;border-radius:999px;background:var(--v-surface-alt);overflow:hidden;margin-bottom:16px';
    const fill = document.createElement('div');
    fill.style.cssText = 'height:100%;width:' + pct + '%;background:' + (remaining < 0 ? '#dc2626' : 'var(--v-accent)');
    bar.appendChild(fill); root.appendChild(bar);

    const form = document.createElement('div');
    form.style.cssText = 'display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap';
    const lblIn = document.createElement('input'); lblIn.id = 'budget-item-label'; lblIn.name = 'budget-item-label';
    lblIn.type = 'text'; lblIn.className = 'organ-input'; lblIn.style.flex = '1'; lblIn.placeholder = 'Expense description…';
    const amtIn = document.createElement('input'); amtIn.id = 'budget-item-amount'; amtIn.name = 'budget-item-amount';
    amtIn.type = 'number'; amtIn.className = 'organ-input'; amtIn.style.width = '110px'; amtIn.placeholder = 'Amount';
    const addBtn = document.createElement('button'); addBtn.type = 'button'; addBtn.className = 'organ-btn primary'; addBtn.textContent = 'Add Expense';
    addBtn.onclick = () => {
      const amt = Number(amtIn.value);
      const label = lblIn.value.trim();
      if (!label || !Number.isFinite(amt) || amt <= 0) return;
      state.expenses.unshift({ id: 'e' + Date.now(), label, category: 'General', amount: Math.round(amt * 100) / 100, at: new Date().toLocaleDateString() });
      persist(); render();
    };
    form.append(lblIn, amtIn, addBtn); root.appendChild(form);

    (state.expenses || []).forEach((ex, i) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border:1px solid var(--v-border);border-radius:10px;margin-bottom:6px;background:var(--v-bg)';
      const left = document.createElement('span'); left.textContent = ex.label + ' · ' + ex.at;
      const right = document.createElement('div'); right.className = 'organ-row';
      const amt = document.createElement('strong'); amt.textContent = '$' + Number(ex.amount).toLocaleString();
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'organ-btn ghost'; rm.textContent = '×';
      rm.onclick = () => { state.expenses.splice(i, 1); persist(); render(); };
      right.append(amt, rm); row.append(left, right); root.appendChild(row);
    });
    return;
  }

  if (W.role === 'calculator') {
    const grid = document.createElement('div'); grid.style.cssText = 'display:grid;gap:10px;margin-bottom:14px';
    (W.metrics || []).forEach((m, i) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--v-border);border-radius:10px;background:var(--v-bg)';
      const lbl = document.createElement('label'); lbl.htmlFor = 'calc-input-' + i; lbl.textContent = m.label + ' (' + m.unit + ')';
      const inp = document.createElement('input'); inp.id = 'calc-input-' + i; inp.name = 'calc-input-' + i; inp.type = 'number'; inp.className = 'organ-input'; inp.style.width = '110px';
      inp.value = String(state.calcInputs[i] ?? m.target);
      inp.oninput = () => { state.calcInputs[i] = Number(inp.value) || 0; persist(); updateCalc(); };
      row.append(lbl, inp); grid.appendChild(row);
    });
    root.appendChild(grid);
    const outPill = document.createElement('div'); outPill.id = 'calc-out'; outPill.className = 'organ-pill'; outPill.style.marginBottom = '12px'; root.appendChild(outPill);
    function updateCalc() {
      const sum = state.calcInputs.reduce((a, b) => a + Number(b || 0), 0);
      const avg = state.calcInputs.length ? (sum / state.calcInputs.length).toFixed(2) : '0';
      outPill.textContent = 'Total: ' + sum.toLocaleString() + ' · Average: ' + avg;
    }
    updateCalc();
    const foot = document.createElement('footer'); foot.className = 'doc-footer';
    const saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.className = 'organ-btn primary'; saveBtn.textContent = 'Save Scenario';
    saveBtn.onclick = () => {
      const sum = state.calcInputs.reduce((a, b) => a + Number(b || 0), 0);
      state.scenarios.unshift({ values: [...state.calcInputs], total: sum, at: new Date().toLocaleTimeString() });
      state.scenarios = state.scenarios.slice(0, 8); persist(); render();
    };
    foot.append(document.createElement('span'), saveBtn); root.appendChild(foot);
    if (state.scenarios.length > 0) {
      root.appendChild(sectionHeader('Saved Scenarios'));
      state.scenarios.forEach((sc) => {
        const r = document.createElement('div'); r.className = 'organ-sub'; r.style.padding = '5px 0';
        r.textContent = sc.at + ' · [' + sc.values.join(', ') + '] → Total ' + sc.total.toLocaleString();
        root.appendChild(r);
      });
    }
    return;
  }

  if (W.role === 'workflow-helper') {
    const done = state.steps.filter((s) => s.done).length;
    state.steps.forEach((st) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--v-border);border-radius:10px;margin-bottom:8px;background:var(--v-bg)';
      const chk = document.createElement('button'); chk.type = 'button'; chk.className = 'organ-btn' + (st.done ? ' primary' : ''); chk.textContent = st.done ? '✓' : '○';
      chk.onclick = () => { st.done = !st.done; persist(); render(); };
      const lbl = document.createElement('span'); lbl.style.flex = '1'; lbl.style.textDecoration = st.done ? 'line-through' : 'none'; lbl.textContent = st.text;
      row.append(chk, lbl); root.appendChild(row);
    });
    const foot = document.createElement('footer'); foot.className = 'doc-footer'; foot.style.marginTop = '16px';
    const meta = document.createElement('span'); meta.textContent = done + ' of ' + state.steps.length + ' completed';
    const exp = document.createElement('button'); exp.type = 'button'; exp.className = 'organ-btn ghost'; exp.textContent = 'Export Markdown';
    exp.onclick = () => (window.verdant?.browser?.downloadFile || window.verdant?.downloadFile)?.('workflow-checklist.md', state.steps.map((s) => '- [' + (s.done ? 'x' : ' ') + '] ' + s.text).join('\\n'), 'text/markdown');
    foot.append(meta, exp); root.appendChild(foot);
    return;
  }

  root.appendChild(sectionHeader('14-Day Streak'));
  const heat = document.createElement('div'); heat.style.cssText = 'display:grid;grid-template-columns:repeat(14,1fr);gap:5px;margin-bottom:16px';
  state.streakDays.forEach((on, i) => {
    const cell = document.createElement('button'); cell.type = 'button';
    cell.style.cssText = 'height:24px;border-radius:6px;border:1px solid var(--v-border);cursor:pointer;background:' + (on ? 'var(--v-accent)' : 'var(--v-surface-alt)');
    cell.onclick = () => { state.streakDays[i] = !state.streakDays[i]; persist(); render(); };
    heat.appendChild(cell);
  });
  root.appendChild(heat);

  root.appendChild(sectionHeader('Protected Schedule Windows'));
  const bar24 = document.createElement('div');
  bar24.style.cssText = 'position:relative;height:14px;border-radius:999px;background:var(--v-surface-alt);border:1px solid var(--v-border);margin-bottom:12px;overflow:hidden';
  state.windows.filter((w) => w.protectedWindow).forEach((w) => {
    const seg = document.createElement('div');
    seg.style.cssText = 'position:absolute;top:0;bottom:0;left:' + (w.startMinuteOfDay / 1440 * 100) + '%;width:' + (Math.max(30, w.endMinuteOfDay - w.startMinuteOfDay) / 1440 * 100) + '%;background:var(--v-accent)';
    bar24.appendChild(seg);
  });
  root.appendChild(bar24);

  state.windows.forEach((w) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--v-border);border-radius:10px;margin-bottom:8px;background:var(--v-bg)';
    const txt = document.createElement('span'); txt.textContent = w.label + ' · ' + fmtMin(w.startMinuteOfDay) + ' – ' + fmtMin(w.endMinuteOfDay);
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'organ-btn' + (w.protectedWindow ? ' primary' : '');
    toggle.textContent = w.protectedWindow ? 'Protected' : 'Paused';
    toggle.onclick = () => { w.protectedWindow = !w.protectedWindow; emitConstraints(); persist(); render(); };
    row.append(txt, toggle); root.appendChild(row);
  });

  const foot = document.createElement('footer'); foot.className = 'doc-footer'; foot.style.marginTop = '16px';
  const checkBtn = document.createElement('button'); checkBtn.type = 'button'; checkBtn.className = 'organ-btn primary'; checkBtn.textContent = 'Log Today (' + state.checkins + ')';
  checkBtn.onclick = () => { state.checkins += 1; state.streakDays[state.streakDays.length - 1] = true; emitConstraints(); persist(); render(); };
  const expBtn = document.createElement('button'); expBtn.type = 'button'; expBtn.className = 'organ-btn ghost'; expBtn.textContent = 'Export JSON';
  expBtn.onclick = () => (window.verdant?.browser?.downloadFile || window.verdant?.downloadFile)?.('habit-schedule-log.json', JSON.stringify(state, null, 2), 'application/json');
  foot.append(checkBtn, expBtn); root.appendChild(foot);
}

if (window.verdant?.onInput) {
  window.verdant.onInput((input) => {
    const text = String(input?.prompt || input?.text || input || '').trim();
    const low = text.toLowerCase();
    if (/\\blog\\s+today\\b|\\bcheck\\s*in\\b/.test(low)) {
      state.checkins += 1; state.streakDays[state.streakDays.length - 1] = true; emitConstraints(); persist(); render();
      return { ok: true, checkins: state.checkins };
    }
    const sm = text.match(/\\badd\\s+step\\b[:\\s-]*(.+)$/i);
    if (sm) {
      state.steps.push({ id: 's' + Date.now(), text: sm[1].trim(), done: false }); persist(); render();
      return { ok: true, steps: state.steps.length };
    }
    const cm = text.match(/\\badd\\s+card\\b[:\\s-]*([^|]+)\\|(.+)$/i);
    if (cm && W.role === 'flashcards') {
      state.cards.push({ id: 'c' + Date.now(), front: cm[1].trim(), back: cm[2].trim(), mastered: false });
      state.cardIdx = state.cards.length - 1; state.cardFlipped = false; persist(); render();
      return { ok: true, cards: state.cards.length };
    }
    const em = text.match(/\\badd\\s+expense\\b[:\\s-]*\\$?(\\d+(?:\\.\\d{1,2})?)\\s+(.+)$/i);
    if (em && W.role === 'budget-tracker') {
      state.expenses.unshift({ id: 'e' + Date.now(), label: em[2].trim(), category: 'General', amount: Number(em[1]), at: new Date().toLocaleDateString() });
      persist(); render();
      return { ok: true, expenses: state.expenses.length };
    }
    return { ok: true };
  });
}

render();
hydrate();
emitConstraints();
`}function Ne(e){return`
const W = ${ke(e)};
const root = document.getElementById('organ-root');
let layout = W.layout || 'grid', filterType = 'all';

function labelForType(mt) {
  return ({ picture: 'Picture', audio: 'Audio', video: 'Video', 'written-work': 'Document', 'interactive-game': 'Game', 'research-program': 'Research', 'tool-organ': 'Utility' })[mt] || 'Item';
}

function render() {
  root.innerHTML = '';
  const top = document.createElement('div'); top.className = 'organ-row'; top.style.justifyContent = 'space-between'; top.style.marginBottom = '14px';
  const filters = document.createElement('div'); filters.className = 'organ-row';
  const typesPresent = ['all', ...new Set(W.items.map((it) => it.mediaType))];
  for (const t of typesPresent) {
    const b = document.createElement('button'); b.className = 'organ-btn' + (filterType === t ? ' primary' : '');
    b.textContent = t === 'all' ? 'All (' + W.items.length + ')' : labelForType(t);
    b.onclick = () => { filterType = t; render(); };
    filters.appendChild(b);
  }
  const layouts = document.createElement('div'); layouts.className = 'organ-row';
  for (const [id, lbl] of [['grid','Grid'],['board','Board'],['showcase','Showcase'],['timeline','List']]) {
    const b = document.createElement('button'); b.className = 'organ-btn' + (layout === id ? ' primary' : '');
    b.textContent = lbl; b.onclick = () => { layout = id; render(); };
    layouts.appendChild(b);
  }
  top.append(filters, layouts); root.appendChild(top);

  const visible = filterType === 'all' ? W.items : W.items.filter((it) => it.mediaType === filterType);
  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.style.padding = '36px 16px'; empty.style.textAlign = 'center'; empty.className = 'organ-sub';
    empty.textContent = 'This Space is ready for content. Ask VerdantUI in chat to create pictures, audio, documents, games, or videos for "' + W.title + '", or add items from any Gallery.';
    root.appendChild(empty);
    return;
  }

  function makeCard(item) {
    const card = document.createElement('div');
    card.style.border = '1px solid var(--v-border)'; card.style.borderRadius = '12px'; card.style.overflow = 'hidden'; card.style.background = 'var(--v-bg)';
    card.style.display = 'flex'; card.style.flexDirection = 'column';
    if (item.previewDataUrl) {
      const img = document.createElement('img'); img.src = item.previewDataUrl; img.alt = item.title;
      img.style.width = '100%'; img.style.height = layout === 'showcase' ? '200px' : '140px'; img.style.objectFit = 'cover';
      card.appendChild(img);
    }
    const body = document.createElement('div'); body.style.padding = '12px'; body.style.display = 'flex'; body.style.flexDirection = 'column'; body.style.gap = '6px'; body.style.flex = '1';
    const meta = document.createElement('div'); meta.className = 'organ-row'; meta.style.justifyContent = 'space-between';
    const badge = document.createElement('span'); badge.className = 'organ-pill'; badge.style.fontSize = '10px'; badge.textContent = labelForType(item.mediaType);
    meta.appendChild(badge);
    const title = document.createElement('div'); title.style.fontWeight = '700'; title.style.fontSize = '14px'; title.textContent = item.title;
    const sum = document.createElement('div'); sum.className = 'organ-sub'; sum.textContent = item.summary || '';
    const openBtn = document.createElement('button'); openBtn.className = 'organ-btn primary'; openBtn.style.marginTop = 'auto'; openBtn.textContent = 'Open';
    openBtn.onclick = () => { try { (window.verdant?.ui?.openPrism || window.verdant?.openPrism)?.(item.id); } catch (_) {} };
    body.append(meta, title, sum, openBtn); card.appendChild(body);
    return card;
  }

  if (layout === 'board') {
    const groups = new Map();
    for (const it of visible) {
      const key = labelForType(it.mediaType);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
    const board = document.createElement('div');
    board.style.display = 'grid'; board.style.gap = '12px'; board.style.gridTemplateColumns = 'repeat(auto-fit, minmax(230px, 1fr))';
    for (const [colName, colItems] of groups.entries()) {
      const col = document.createElement('div');
      col.style.border = '1px solid var(--v-border)'; col.style.borderRadius = '12px'; col.style.padding = '10px'; col.style.background = 'var(--v-surface-alt)';
      col.style.display = 'flex'; col.style.flexDirection = 'column'; col.style.gap = '10px';
      const hdr = document.createElement('div'); hdr.style.fontWeight = '700'; hdr.style.fontSize = '12px'; hdr.textContent = colName + ' (' + colItems.length + ')';
      col.appendChild(hdr);
      for (const it of colItems) col.appendChild(makeCard(it));
      board.appendChild(col);
    }
    root.appendChild(board);
    return;
  }

  const container = document.createElement('div');
  container.style.display = 'grid'; container.style.gap = '12px';
  container.style.gridTemplateColumns = layout === 'timeline' ? '1fr' : layout === 'showcase' ? 'repeat(auto-fill, minmax(280px, 1fr))' : 'repeat(auto-fill, minmax(210px, 1fr))';
  for (const item of visible) container.appendChild(makeCard(item));
  root.appendChild(container);
}

if (window.verdant?.onInput) {
  window.verdant.onInput((input) => {
    const low = String(input?.prompt || input?.text || input || '').trim().toLowerCase();
    if (/\\bboard\\b/.test(low)) layout = 'board';
    else if (/\\bgrid\\b/.test(low)) layout = 'grid';
    else if (/\\bshowcase\\b/.test(low)) layout = 'showcase';
    else if (/\\blist\\b|\\btimeline\\b/.test(low)) layout = 'timeline';
    if (/\\bshow\\s+all\\b/.test(low)) filterType = 'all';
    else if (/\\bpictures?|images?\\b/.test(low)) filterType = 'picture';
    else if (/\\baudio|music|songs?\\b/.test(low)) filterType = 'audio';
    else if (/\\bvideos?\\b/.test(low)) filterType = 'video';
    else if (/\\bdocuments?|stories\\b/.test(low)) filterType = 'written-work';
    render();
    return { ok: true, layout, filterType };
  });
}

render();
`}var Pe={picture:{mediaType:`picture`,label:`Picture`,shortSummary:`Artwork and visual composition with PNG export`,activeOrgans:[`visual-canvas`,`palette-theme`],activeWizardQuestions:[`visual style & mood`,`color palette & composition`]},audio:{mediaType:`audio`,label:`Audio`,shortSummary:`Multi-track music and soundscape studio with WAV export`,activeOrgans:[`audio-synth`,`palette-theme`],activeWizardQuestions:[`musical mood & tempo`,`scale & sonic texture`]},"written-work":{mediaType:`written-work`,label:`Writing`,shortSummary:`Novel, story, or manuscript workspace with chapter outline & drafting`,activeOrgans:[`narrative-outline`,`palette-theme`],activeWizardQuestions:[`genre & voice`,`chapter structure & target length`]},video:{mediaType:`video`,label:`Video`,shortSummary:`Storyboard, motion timeline player, and video export`,activeOrgans:[`visual-canvas`,`timeline-motion`,`palette-theme`],activeWizardQuestions:[`motion style & pacing`,`scenes & visual palette`]},"interactive-game":{mediaType:`interactive-game`,label:`Game`,shortSummary:`Playable game synthesized from your rules, board, and difficulty`,activeOrgans:[`game-simulation`,`rule-invariants`,`palette-theme`],activeWizardQuestions:[`board size & difficulty presets`,`special rules & visual feel`]},"research-program":{mediaType:`research-program`,label:`Research`,shortSummary:`Hypotheses, experiments, milestones, and structured evidence synthesis`,activeOrgans:[`narrative-outline`,`rule-invariants`,`evidence-ledger`,`privacy-compartment`],activeWizardQuestions:[`research question & hypotheses`,`milestones & privacy space`]},"tool-organ":{mediaType:`tool-organ`,label:`Utility`,shortSummary:`Personal utility, habit & schedule guardian, calculator, or workflow helper`,activeOrgans:[`rule-invariants`,`sensory-stream`,`impulse-emitter`,`privacy-compartment`],activeWizardQuestions:[`core routine or rules`,`metrics or schedule preferences`]},space:{mediaType:`space`,label:`Space`,shortSummary:`Curated Verdant Prism space organizing arbitrary content with a live custom view`,activeOrgans:[`palette-theme`,`narrative-outline`,`evidence-ledger`],activeWizardQuestions:[`space focus & theme`,`layout style & curated sections`]}};function Fe(e){return Pe[e].activeOrgans}function B(e,t,n,r){let i=typeof e==`number`?e:Number(e);return Number.isFinite(i)?Math.max(t,Math.min(n,Math.round(i))):r}function V(e,t,n=180){if(typeof e!=`string`)return t;let r=e.trim();return r?r.slice(0,n):t}function H(e,t){return typeof e==`string`&&/^#[0-9a-fA-F]{3,8}$/.test(e.trim())?e.trim():t}function Ie(e){let t=e.toLowerCase();return/\b(minesweeper|mine\s*sweep|sweep|mines|bomb\s*grid|hazard\s*grid)\b/.test(t)?{archetype:`grid-sweep`}:/\b(2048|merge\s*tile|sliding\s*number)\b/.test(t)?{archetype:`grid-puzzle`,variant:`merge-2048`}:/\b(memory\s*(?:match|game|cards?)|matching\s*pairs|concentration)\b/.test(t)?{archetype:`grid-puzzle`,variant:`memory-match`}:/\b(lights?\s*out|toggle\s*puzzle|tile\s*puzzle)\b/.test(t)?{archetype:`grid-puzzle`,variant:`lights-out`}:/\b(connect\s*4|connect\s*four)\b/.test(t)?{archetype:`turn-board`,variant:`connect-4`}:/\b(gomoku|five\s*in\s*a\s*row)\b/.test(t)?{archetype:`turn-board`,variant:`gomoku`}:/\b(tic[\s-]?tac[\s-]?toe|noughts?\s*and\s*crosses)\b/.test(t)?{archetype:`turn-board`,variant:`tic-tac-toe`}:/\b(snake|serpent|nibbles)\b/.test(t)?{archetype:`arcade-canvas`,variant:`snake`}:/\b(breakout|arkanoid|brick\s*breaker)\b/.test(t)?{archetype:`arcade-canvas`,variant:`breakout`}:/\b(pong|paddle)\b/.test(t)?{archetype:`arcade-canvas`,variant:`pong`}:/\b(game\s*of\s*life|conway|cellular|rule\s*30|automaton)\b/.test(t)?{archetype:`cellular-sim`,variant:/\brule\s*30\b/.test(t)?`rule-30`:`game-of-life`}:{archetype:`grid-sweep`}}function Le(e,t,n=``,r=`My Prism`){let i=t??{},a=`${r} ${n}`.toLowerCase();if(e===`space`){let e=[`grid`,`board`,`showcase`,`timeline`].includes(i.layout)?i.layout:/\b(board|kanban|columns?)\b/.test(a)?`board`:/\b(showcase|gallery|hero)\b/.test(a)?`showcase`:/\b(timeline|chronolog|journal)\b/.test(a)?`timeline`:`grid`,t=(Array.isArray(i.items)?i.items:[]).filter(e=>!!(e&&typeof e==`object`)).slice(0,64).map((e,t)=>({id:V(e.id,`item_${t+1}`,80),title:V(e.title,`Artifact ${t+1}`,80),mediaType:typeof e.mediaType==`string`&&e.mediaType!==`space`?e.mediaType:`tool-organ`,summary:V(e.summary,``,200),categories:Array.isArray(e.categories)?e.categories.map(e=>V(e,``,32)).filter(Boolean).slice(0,4):[],previewDataUrl:typeof e.previewDataUrl==`string`?e.previewDataUrl:void 0}));return{mediaType:`space`,title:V(i.title,r,100),description:V(i.description,n||`Curated Verdant Space "${r}".`,240),layout:e,accent:H(i.accent,`#0f5132`),items:t}}if(e===`picture`){let e=se(n||r,r),t=[`landscape-vista`,`cosmic-nebula`,`architectural-scene`,`botanical-garden`,`ocean-seascape`,`abstract-flow`,`geometric-mosaic`,`constellation-atlas`,`poster-editorial`,`pixel-scene`,`logo-mark`,`cover-art`,`botanical-fractal`,`wave-field`,`constellation`,`pixel-sprite`].includes(i.generator)?i.generator:e.generator,a=[`golden-hour`,`twilight`,`midnight`,`daylight`,`neon`,`studio`].includes(i.lighting)?i.lighting:e.lighting,o=Array.isArray(i.palette)?i.palette:[],s=[H(o[0],e.palette[0]),H(o[1],e.palette[1]),H(o[2],e.palette[2]),H(o[3],e.palette[3])],c=i.coverFormat===`book`||i.coverFormat===`album`||i.coverFormat===`game`?i.coverFormat:e.coverFormat,l={mediaType:`picture`,generator:t,lighting:a,width:B(i.width,320,1600,e.width),height:B(i.height,240,1200,e.height),seed:B(i.seed,1,999999,e.seed),symmetry:B(i.symmetry,1,16,e.symmetry),density:B(i.density,8,120,e.density),palette:s,caption:V(i.caption,r,140),...typeof i.subtitle==`string`&&i.subtitle.trim()?{subtitle:V(i.subtitle,``,160)}:{},...c?{coverFormat:c}:{}};return t===`logo-mark`?{...l,svgMarkup:typeof i.svgMarkup==`string`&&i.svgMarkup.includes(`<svg`)?i.svgMarkup:le(l)}:l}if(e===`audio`){let e=[`ambient-pad`,`melodic-arpeggio`,`rhythm-pulse`,`sound-effects`],t=`ambient-pad`;/\b(beat|drum|rhythm|techno|pulse|lo-?fi)\b/.test(a)?t=`rhythm-pulse`:/\b(melody|arpeggio|piano|synth|song|tune|chiptune)\b/.test(a)?t=`melodic-arpeggio`:/\b(sfx|effect|chime|alert|bell|sound\s+effect)\b/.test(a)&&(t=`sound-effects`);let n=e.includes(i.style)?i.style:t,o=[`pentatonic`,`major`,`minor`,`dorian`].includes(i.scale)?i.scale:/\b(dark|minor|moody|noir|nocturnal|melanchol)\b/.test(a)?`minor`:/\b(dorian|mystic|twilight|alpine)\b/.test(a)?`dorian`:/\b(major|bright|sunny|uplifting|happy)\b/.test(a)?`major`:`pentatonic`,s=a.match(/\b(\d{2,3})\s*bpm\b/),c=s?Number(s[1]):n===`ambient-pad`?76:n===`rhythm-pulse`?118:104;return{mediaType:`audio`,style:n,bpm:B(i.bpm,45,200,c),rootMidi:B(i.rootMidi,36,72,60),scale:o,durationSec:B(i.durationSec,4,30,8),title:V(i.title,r,100)}}if(e===`written-work`){let e=Array.isArray(i.chapters)?i.chapters:[],t=e.length>0?e.slice(0,24).map((t,n)=>{let r=t??{};return{title:V(r.title,`Chapter ${n+1}`,80),beat:V(r.beat,n===0?`Opening`:n===e.length-1?`Resolution`:`Development`,40),summary:V(r.summary,`Draft the core moment of this chapter.`,240),body:V(r.body,``,4e3)}}):[{title:`Chapter 1: Opening`,beat:`Opening`,summary:`Introduce the setting, voice, and central tension of ${r}.`,body:`## ${r}\n\n${n?`Seed premise: ${n.trim()}`:`Opening scene for ${r}.`}\n\nThe first light caught the edges of the scene before anyone spoke. Every detail was still—quiet enough to notice what had shifted overnight and what could no longer wait.\n\n- **Focus:** Establish atmosphere, protagonist intent, and the immediate stakes.\n- **Next beat:** Expand this scene directly here or ask the prompt bar below to continue drafting.`},{title:`Chapter 2: Rising Stakes`,beat:`Escalation`,summary:`Deepen the world and confront the first obstacle.`,body:``},{title:`Chapter 3: The Turning Point`,beat:`Climax & Resolution`,summary:`Resolve the core conflict and reveal what changed.`,body:``}];return{mediaType:`written-work`,genre:V(i.genre,/\b(sci-?fi|space)\b/.test(a)?`Science Fiction`:/\b(mystery|detective)\b/.test(a)?`Mystery`:`Fiction`,48),title:V(i.title,r,100),premise:V(i.premise,n||`An original written work titled "${r}".`,280),voice:V(i.voice,`Clear, vivid, and engaging`,80),targetWordCount:B(i.targetWordCount,500,2e5,25e3),allowLocalAssist:i.allowLocalAssist!==!1,chapters:t}}if(e===`video`){let e=Array.isArray(i.scenes)?i.scenes:[],t=[`pan`,`pulse`,`orbit`,`rise`],n=e.length>0?e.slice(0,12).map((e,n)=>{let r=e??{},i=t.includes(r.motion)?r.motion:t[n%t.length];return{title:V(r.title,`Scene ${n+1}`,70),subtitle:V(r.subtitle,`Procedural motion beat`,140),durationSec:B(r.durationSec,1,20,4),motion:i,accent:H(r.accent,n%2==0?`#10b981`:`#f59e0b`)}}):[{title:r,subtitle:`Opening visual sequence`,durationSec:4,motion:`rise`,accent:`#10b981`},{title:`Core Theme`,subtitle:`Procedural motion & rhythm`,durationSec:4,motion:`orbit`,accent:`#38bdf8`},{title:`Finale`,subtitle:`Closing frame & cadence`,durationSec:4,motion:`pulse`,accent:`#f59e0b`}],a=i.aspectRatio===`1:1`||i.aspectRatio===`9:16`?i.aspectRatio:`16:9`,o=i.style===`abstract-motion`||i.style===`storyboard-scenes`?i.style:`kinetic-type`,s=Array.isArray(i.palette)?i.palette:[];return{mediaType:`video`,aspectRatio:a,fps:B(i.fps,15,60,30),style:o,palette:[H(s[0],`#0b0f14`),H(s[1],`#10b981`),H(s[2],`#f8fafc`)],scenes:n}}if(e===`interactive-game`){let e=Ie(a),t=[`grid-sweep`,`grid-puzzle`,`turn-board`,`arcade-canvas`,`cellular-sim`].includes(i.archetype)?i.archetype:e.archetype;if(t===`grid-sweep`){let e=a.match(/\b(\d{1,2})\s*[x×]\s*(\d{1,2})\b/),t=a.match(/\b(\d{1,3})\s*(?:mines?|bombs?|hazards?)\b/),n=B(i.rows??(e?Number(e[1]):9),5,24,9),r=B(i.cols??(e?Number(e[2]):9),5,30,9),o=Math.max(1,n*r-9),s=Math.max(1,Math.min(o,Math.round(n*r*.14))),c=B(i.mines??(t?Number(t[1]):s),1,o,s),l=Array.isArray(i.presets)?i.presets:[],u=l.length>0?l.slice(0,4).map((e,t)=>{let n=e??{},r=B(n.rows,5,24,9),i=B(n.cols,5,30,9);return{label:V(n.label,`Preset ${t+1}`,24),rows:r,cols:i,mines:B(n.mines,1,Math.max(1,r*i-9),Math.round(r*i*.14))}}):[{label:`Beginner`,rows:9,cols:9,mines:10},{label:`Intermediate`,rows:16,cols:16,mines:40},{label:`Expert`,rows:16,cols:24,mines:72}],d=i.visualStyle===`classic`||i.visualStyle===`retro`?i.visualStyle:`modern`;return{mediaType:`interactive-game`,archetype:`grid-sweep`,rows:n,cols:r,mines:c,presets:u,firstClickSafe:i.firstClickSafe!==!1,floodReveal:i.floodReveal!==!1,chordReveal:i.chordReveal!==!1,showTimer:i.showTimer!==!1,visualStyle:d}}if(t===`grid-puzzle`){let t=i.variant===`memory-match`||i.variant===`lights-out`||i.variant===`merge-2048`?i.variant:e.variant||`merge-2048`;return{mediaType:`interactive-game`,archetype:`grid-puzzle`,variant:t,rows:B(i.rows,3,6,t===`lights-out`?5:4),cols:B(i.cols,3,6,t===`lights-out`?5:4),targetScore:B(i.targetScore,16,65536,2048)}}if(t===`turn-board`){let t=e.variant===`connect-4`||i.gravity===!0,n=e.variant===`gomoku`;return{mediaType:`interactive-game`,archetype:`turn-board`,rows:B(i.rows,3,12,t?6:n?9:3),cols:B(i.cols,3,12,t?7:n?9:3),winLength:B(i.winLength,3,5,t?4:n?5:3),gravity:!!(i.gravity??t),vsCpu:i.vsCpu!==!1,p1Label:V(i.p1Label,`You`,20),p2Label:V(i.p2Label,i.vsCpu===!1?`Player 2`:`Computer`,20)}}return t===`arcade-canvas`?{mediaType:`interactive-game`,archetype:`arcade-canvas`,variant:i.variant===`breakout`||i.variant===`pong`||i.variant===`snake`?i.variant:e.variant||`snake`,speed:B(i.speed,1,10,5),lives:B(i.lives,1,9,3),gridCols:B(i.gridCols,12,32,20),gridRows:B(i.gridRows,12,24,16),wrapWalls:!!i.wrapWalls}:{mediaType:`interactive-game`,archetype:`cellular-sim`,variant:i.variant===`rule-30`||e.variant===`rule-30`?`rule-30`:`game-of-life`,rows:B(i.rows,12,48,24),cols:B(i.cols,16,64,36),ruleNumber:B(i.ruleNumber,0,255,30),tickMs:B(i.tickMs,40,600,140)}}if(e===`research-program`){let e=Array.isArray(i.hypotheses)?i.hypotheses:[],t=e.length>0?e.slice(0,12).map((e,t)=>{let n=e??{},r=n.status===`supported`||n.status===`refuted`?n.status:`open`;return{id:V(n.id,`H${t+1}`,16),statement:V(n.statement,`Hypothesis ${t+1}`,220),status:r}}):[{id:`H1`,statement:`Primary hypothesis for ${r}`,status:`open`},{id:`H2`,statement:`Falsifiable baseline comparison`,status:`open`}],a=Array.isArray(i.milestones)?i.milestones:[],o=a.length>0?a.slice(0,12).map((e,t)=>{let n=e??{},r=n.status===`in-progress`||n.status===`done`?n.status:`planned`;return{title:V(n.title,`Milestone ${t+1}`,100),status:r,dueLabel:V(n.dueLabel,`Week ${t+1}`,32)}}):[{title:`Literature & baseline synthesis`,status:`in-progress`,dueLabel:`Week 1`},{title:`Controlled evaluation & evidence log`,status:`planned`,dueLabel:`Week 2`}],s=Array.isArray(i.tracks)?i.tracks.map(e=>V(e,``,48)).filter(Boolean).slice(0,8):[`Core Theory`,`Experiments`,`Synthesis`],c=(Array.isArray(i.evidence)?i.evidence:[]).slice(0,24).map(e=>{let n=e??{},r=n.verdict===`supporting`||n.verdict===`refuting`?n.verdict:`observation`;return{hypothesisId:V(n.hypothesisId,t[0]?.id??`General`,24),verdict:r,text:V(n.text,``,360),...typeof n.date==`string`&&n.date.trim()?{date:n.date.trim().slice(0,32)}:{}}}).filter(e=>e.text.length>0);return{mediaType:`research-program`,topic:V(i.topic,r,120),question:V(i.question,n||`Investigate and validate ${r}.`,260),compartmentId:V(i.compartmentId,`personal`,32),tracks:s,hypotheses:t,milestones:o,...c.length>0?{evidence:c}:{}}}let o=/\b(pomodoro|countdown|timer|stopwatch|focus\s+timer)\b/.test(a),s=/\b(flashcards?|study\s+deck|quiz\s+cards?|spaced\s+repetition|memoriz)\b/.test(a),c=/\b(budget|expense|spending|monthly\s+spend|savings\s+tracker)\b/.test(a),l=/\b(habit|healthy|workout|exercise|meditat|sleep|walk|run|wellness|gym|hydrat)\b/.test(a),u=/\b(calendar|schedule|meeting|quiet|block\s*time|protect)\b/.test(a),d=i.role===`focus-timer`||i.role===`flashcards`||i.role===`budget-tracker`||i.role===`habit-guardian`||i.role===`schedule-guard`||i.role===`calculator`||i.role===`workflow-helper`?i.role:o?`focus-timer`:s?`flashcards`:c?`budget-tracker`:l?`habit-guardian`:u?`schedule-guard`:`workflow-helper`,f=a.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|-|–|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/),p=1020,m=1080;if(f){let e=(e,t,n)=>{let r=Number(e)%24,i=t?Number(t)%60:0;return n===`pm`&&r<12&&(r+=12),n===`am`&&r===12&&(r=0),r*60+i},t=e(f[1],f[2],f[3]||f[6]),n=e(f[4],f[5],f[6]||f[3]);n>t&&(p=t,m=n)}let h=Array.isArray(i.scheduleWindows)?i.scheduleWindows:[],g=h.length>0?h.slice(0,8).map((e,t)=>{let n=e??{},r=B(n.startMinuteOfDay,0,1430,p),i=B(n.endMinuteOfDay,r+5,1440,Math.max(r+30,m)),a=Array.isArray(n.daysOfWeek)?n.daysOfWeek.map(e=>B(e,0,6,1)):[1,2,3,4,5];return{label:V(n.label,`Protected Window ${t+1}`,60),startMinuteOfDay:r,endMinuteOfDay:i,daysOfWeek:a,protectedWindow:n.protectedWindow!==!1}}):l||u?[{label:l?`Daily Healthy Habit`:`Protected Focus Window`,startMinuteOfDay:p,endMinuteOfDay:m,daysOfWeek:[0,1,2,3,4,5,6],protectedWindow:!0}]:[],_=Array.isArray(i.metrics)?i.metrics:[],v=_.length>0?_.slice(0,6).map((e,t)=>{let n=e??{};return{label:V(n.label,`Goal ${t+1}`,48),target:B(n.target,1,1e5,1),unit:V(n.unit,`sessions`,20)}}):[{label:l?`Daily streak`:`Completed items`,target:1,unit:`today`}],y=(Array.isArray(i.steps)?i.steps:[]).slice(0,24).map((e,t)=>{let n=e??{};return{id:V(n.id,`s${t+1}`,24),text:V(n.text,``,180),done:!!n.done}}).filter(e=>e.text.length>0),b=(Array.isArray(i.expenses)?i.expenses:[]).slice(0,64).map((e,t)=>{let n=e??{},r=Number(n.amount);return{id:V(n.id,`e${t+1}`,24),label:V(n.label,``,80),category:V(n.category,`General`,40),amount:Number.isFinite(r)&&r>0?Math.round(r*100)/100:0,at:V(n.at,``,32)}}).filter(e=>e.label.length>0&&e.amount>0),x=(Array.isArray(i.cards)?i.cards:[]).slice(0,64).map((e,t)=>{let n=e??{};return{id:V(n.id,`c${t+1}`,24),front:V(n.front,``,140),back:V(n.back,``,220),mastered:!!n.mastered}}).filter(e=>e.front.length>0&&e.back.length>0),S=typeof i.monthlyBudget==`number`&&Number.isFinite(i.monthlyBudget)&&i.monthlyBudget>0?Math.round(i.monthlyBudget):void 0,C=typeof i.workMinutes==`number`&&Number.isFinite(i.workMinutes)&&i.workMinutes>0?B(i.workMinutes,1,180,25):void 0,w=typeof i.breakMinutes==`number`&&Number.isFinite(i.breakMinutes)&&i.breakMinutes>0?B(i.breakMinutes,1,60,5):void 0;return{mediaType:`tool-organ`,role:d,compartmentId:V(i.compartmentId,`personal`,32),emitsOpaqueConstraints:!!(i.emitsOpaqueConstraints??(l||u)),rulesSummary:V(i.rulesSummary,n||`Local tool organ "${r}" with privacy-preserving defaults.`,220),scheduleWindows:g,metrics:v,...y.length>0?{steps:y}:{},...b.length>0?{expenses:b}:{},...S===void 0?{}:{monthlyBudget:S},...x.length>0?{cards:x}:{},...C===void 0?{}:{workMinutes:C},...w===void 0?{}:{breakMinutes:w}}}function Re(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`)}var ze=`
:root {
  --v-bg: #f8f9fa;
  --v-surface: #ffffff;
  --v-surface-alt: #f1f5f9;
  --v-border: #e2e8f0;
  --v-text: #0f172a;
  --v-muted: #64748b;
  --v-accent: #0f5132;
  --v-accent-text: #ffffff;
  color-scheme: light;
}
:root.dark, :root[data-theme="dark"] {
  --v-bg: #0b0f14;
  --v-surface: #0f141c;
  --v-surface-alt: #141b26;
  --v-border: #1e293b;
  --v-text: #f1f5f9;
  --v-muted: #94a3b8;
  --v-accent: #10b981;
  --v-accent-text: #062116;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html, body {
  margin: 0; padding: 0; min-height: 100%;
  background: var(--v-bg); color: var(--v-text);
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 14px; line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.organ-shell { max-width: 960px; margin: 0 auto; padding: 20px 20px 28px; display: flex; flex-direction: column; gap: 14px; }
.organ-shell.organ-editorial { max-width: 780px; padding: 24px 24px 40px; }
.organ-card { background: var(--v-surface); border: 1px solid var(--v-border); border-radius: 16px; padding: 20px; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03); }
.organ-card.organ-card-editorial { background: var(--v-surface); border: 1px solid var(--v-border); border-radius: 18px; padding: 28px 36px 24px; min-height: 68vh; display: flex; flex-direction: column; }
@media (max-width: 640px) { .organ-card.organ-card-editorial { padding: 18px 18px 20px; } }
.organ-sub { margin: 0; font-size: 12px; color: var(--v-muted); }
.organ-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.organ-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--v-border); background: var(--v-surface); color: var(--v-text); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease; }
.organ-btn:hover { background: var(--v-surface-alt); }
.organ-btn.primary { background: var(--v-accent); color: var(--v-accent-text); border-color: transparent; font-weight: 600; }
.organ-btn.primary:hover { opacity: 0.92; background: var(--v-accent); }
.organ-btn.ghost { border-color: transparent; background: transparent; color: var(--v-muted); padding: 5px 9px; }
.organ-btn.ghost:hover { background: var(--v-surface-alt); color: var(--v-text); }
.organ-pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--v-border); background: var(--v-surface-alt); color: var(--v-muted); font-size: 11px; font-weight: 500; font-variant-numeric: tabular-nums; }
.organ-input { padding: 7px 11px; border-radius: 8px; border: 1px solid var(--v-border); background: var(--v-surface); color: var(--v-text); font: inherit; font-size: 13px; }
.organ-input:focus { outline: none; border-color: var(--v-accent); }
.organ-seg { display: inline-flex; padding: 2px; border-radius: 9px; border: 1px solid var(--v-border); background: var(--v-surface-alt); gap: 2px; }
.organ-seg button { border: 0; background: transparent; color: var(--v-muted); padding: 4px 10px; border-radius: 7px; font: inherit; font-size: 11px; font-weight: 500; cursor: pointer; transition: background 120ms ease, color 120ms ease; }
.organ-seg button.active { background: var(--v-surface); color: var(--v-text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06); }
.doc-topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding-bottom: 16px; margin-bottom: 20px; border-bottom: 1px solid var(--v-border); }
.doc-chapters { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.doc-ch-pill { display: inline-flex; align-items: center; gap: 5px; border: 0; background: transparent; color: var(--v-muted); padding: 5px 10px; border-radius: 8px; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; transition: background 120ms ease, color 120ms ease; }
.doc-ch-pill:hover { background: var(--v-surface-alt); color: var(--v-text); }
.doc-ch-pill.active { background: var(--v-surface-alt); color: var(--v-text); font-weight: 600; }
.doc-title-input { width: 100%; border: 0; background: transparent; color: var(--v-text); font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 28px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.25; padding: 0; margin: 0 0 8px; outline: none; }
.doc-title-input::placeholder { color: var(--v-muted); opacity: 0.55; }
.doc-sub-input { width: 100%; border: 0; background: transparent; color: var(--v-muted); font-family: Georgia, Charter, "Iowan Old Style", ui-serif, serif; font-style: italic; font-size: 14.5px; line-height: 1.5; padding: 0 0 18px; margin: 0 0 18px; border-bottom: 1px solid var(--v-border); outline: none; }
.doc-sub-input::placeholder { color: var(--v-muted); opacity: 0.5; }
.doc-editor { width: 100%; flex: 1; min-height: 340px; border: 0; background: transparent; color: var(--v-text); font-family: Georgia, Charter, "Iowan Old Style", ui-serif, serif; font-size: 16.5px; line-height: 1.85; padding: 0; resize: none; outline: none; }
.doc-editor::placeholder { color: var(--v-muted); opacity: 0.5; }
.doc-prose { flex: 1; min-height: 340px; font-family: Georgia, Charter, "Iowan Old Style", ui-serif, serif; font-size: 16.5px; line-height: 1.85; color: var(--v-text); }
.doc-prose h1 { font-family: Inter, -apple-system, sans-serif; font-size: 24px; font-weight: 700; letter-spacing: -0.02em; margin: 24px 0 10px; }
.doc-prose h2 { font-family: Inter, -apple-system, sans-serif; font-size: 19px; font-weight: 650; letter-spacing: -0.015em; margin: 22px 0 8px; }
.doc-prose h3 { font-family: Inter, -apple-system, sans-serif; font-size: 16px; font-weight: 600; margin: 18px 0 6px; }
.doc-prose p { margin: 0 0 16px; }
.doc-prose blockquote { margin: 16px 0; padding: 2px 0 2px 16px; border-left: 3px solid var(--v-accent); color: var(--v-muted); font-style: italic; }
.doc-prose ul, .doc-prose ol { margin: 0 0 16px; padding-left: 22px; }
.doc-prose li { margin-bottom: 6px; }
.doc-prose code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; padding: 2px 5px; border-radius: 5px; background: var(--v-surface-alt); }
.doc-prose hr { border: 0; border-top: 1px solid var(--v-border); margin: 24px 0; }
.doc-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-top: 24px; padding-top: 14px; border-top: 1px solid var(--v-border); font-size: 11.5px; color: var(--v-muted); }
.doc-progress { width: 88px; height: 4px; border-radius: 999px; background: var(--v-surface-alt); overflow: hidden; display: inline-block; vertical-align: middle; margin-left: 8px; }
.doc-progress > i { display: block; height: 100%; background: var(--v-accent); border-radius: 999px; }
.doc-menu { position: relative; display: inline-flex; }
.doc-popover { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; min-width: 156px; padding: 5px; border-radius: 10px; border: 1px solid var(--v-border); background: var(--v-surface); box-shadow: 0 10px 28px rgba(15, 23, 42, 0.12); display: flex; flex-direction: column; gap: 2px; }
.doc-popover button { width: 100%; justify-content: flex-start; border: 0; background: transparent; padding: 7px 10px; border-radius: 7px; font-size: 12px; font-weight: 500; color: var(--v-text); cursor: pointer; text-align: left; }
.doc-popover button:hover { background: var(--v-surface-alt); }
.ms-grid { display: grid; gap: 3px; justify-content: center; margin: 0 auto; user-select: none; touch-action: manipulation; }
.ms-cell { width: 30px; height: 30px; border-radius: 6px; border: 1px solid var(--v-border); background: var(--v-surface-alt); color: var(--v-text); font-weight: 700; font-size: 13px; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: transform 60ms ease, background 80ms ease; }
.ms-cell:hover:not(.rev) { filter: brightness(1.06); }
.ms-cell.rev { background: var(--v-bg); border-color: transparent; cursor: default; }
.ms-cell.mine { background: #dc2626; color: #fff; }
.ms-cell.flag { background: rgba(245, 158, 11, 0.22); border-color: #f59e0b; }
.ms-n1 { color: #2563eb; } .ms-n2 { color: #16a34a; } .ms-n3 { color: #dc2626; } .ms-n4 { color: #7c3aed; }
.ms-n5 { color: #b45309; } .ms-n6 { color: #0891b2; } .ms-n7 { color: #475569; } .ms-n8 { color: #94a3b8; }
canvas.organ-canvas { display: block; width: 100%; height: auto; border-radius: 12px; border: 1px solid var(--v-border); background: #0b0f14; }
.organ-textarea { width: 100%; min-height: 220px; padding: 14px; border-radius: 10px; border: 1px solid var(--v-border); background: var(--v-bg); color: var(--v-text); font: inherit; font-size: 14px; line-height: 1.7; resize: vertical; }
`;function Be(e,t){let n=e.view?.title||e.metadata.name||`Verdant Prism`,r=e.theme.accent||`#0f5132`,i=t.weights.mediaType===`written-work`,a,o=t.weights;a=o.mediaType===`picture`?Te(o):o.mediaType===`audio`?Oe(o):o.mediaType===`written-work`?Ae(o):o.mediaType===`video`?Ee(o):o.mediaType===`research-program`?je(o):o.mediaType===`tool-organ`?Me(o):o.mediaType===`space`?Ne(o):o.archetype===`grid-sweep`?ye(o):o.archetype===`turn-board`?be(o):o.archetype===`grid-puzzle`?xe(o):o.archetype===`arcade-canvas`?Se(o):Ce(o);let s=e.view?.disclosure?.trim()?`\n    <footer class="organ-sub" style="text-align:center">${Re(e.view.disclosure.trim())}</footer>`:``,c=i?`organ-shell organ-editorial`:`organ-shell`,l=i?`organ-card organ-card-editorial`:`organ-card`;return{indexHtml:`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${Re(n)}</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="styles.css">
  <script type="module" src="prism.js"><\/script>
  <script type="module" src="app.js"><\/script>
</head>
<body>
  <main class="${c}">
    <section class="${l}" id="organ-root"></section>${s}
  </main>
</body>
</html>
`,stylesCss:`${ze}\n:root { --v-accent: ${r}; }\n`,appJs:`// Procedurally synthesized by Verdant Studio (zero LLM JS).\n${a}\n`}}var Ve=`verdant-studio/declaration/2`,He=[{id:`evergreen`,name:`Evergreen`,summary:`Warm paper & deep forest green`,swatches:[`#f7f4ec`,`#1f5e44`,`#e2dccd`]},{id:`paper`,name:`Paper`,summary:`Crisp editorial ink & warm ivory`,swatches:[`#fcfbf8`,`#1c1c1c`,`#a8763e`]},{id:`terracotta`,name:`Terracotta`,summary:`Sun-baked clay & warm cream`,swatches:[`#faf4ee`,`#a2462a`,`#d79a7e`]},{id:`noir`,name:`Noir`,summary:`Studio dark with brass highlight`,swatches:[`#0b0b0a`,`#f1ede4`,`#e3b77a`]},{id:`midnight`,name:`Midnight`,summary:`Deep navy & amber gold`,swatches:[`#0b0f1a`,`#e8b04b`,`#6ea8ff`]},{id:`hologram`,name:`Hologram`,summary:`Canonical UOR neutral system`,swatches:[`#ffffff`,`#18181b`,`#e4e4e7`]}];function Ue(e){return e.trim().toLowerCase().replace(/[^a-z0-9]+/g,`-`).replace(/^-+|-+$/g,``)||`prism-app`}function U(e){return e.trim().replace(/[^a-zA-Z0-9_]/g,`_`).replace(/^[^a-zA-Z]+/,``)||`field`}var We=/^[A-Z][A-Z0-9-]{1,31}$/,Ge=/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;function Ke(e){let t={},n=[];for(let r of e)r.kind===`choice`&&r.choices&&r.choices.length>0?t[r.name]={type:`string`,description:r.description??`${r.label} (${r.choices.join(` | `)})`,enum:[...r.choices]}:r.kind===`bool`?t[r.name]={type:`boolean`,description:r.description??r.label}:t[r.name]={type:`number`,description:r.description??`${r.label} (${r.min}..${r.max}${r.unit?` ${r.unit}`:``})`},n.push(r.name);return{type:`object`,properties:t,required:n}}function qe(e){let t=[];for(let[n,r]of Object.entries(e.properties??{})){let e=U(n),i=e.replace(/([a-z])([A-Z])/g,`$1 $2`).replace(/[_-]+/g,` `).replace(/\b\w/g,e=>e.toUpperCase());r.type===`boolean`?t.push({name:e,label:i,kind:`bool`,min:0,max:1,defaultValue:0,description:r.description}):r.type===`string`&&Array.isArray(r.enum)&&r.enum.length>0?t.push({name:e,label:i,kind:`choice`,min:0,max:r.enum.length-1,choices:[...r.enum],defaultValue:0,description:r.description}):t.push({name:e,label:i,kind:`nat`,min:0,max:1e6,defaultValue:0,description:r.description})}return t}function Je(e,t){return!e||e.fields.length===0?``:e.fields.map(e=>{let n=t[e.name]??e.defaultValue??0;return String(Math.max(0,Math.floor(Number.isFinite(n)?n:0)))}).join(` `)}function Ye(e,t){if(!e||e.fields.length===0)return{ok:!0,values:{}};let n=t.trim();if(!n)return{ok:!1,reason:`Invalid request format.`};let r=n.split(/\s+/);if(r.length!==e.fields.length)return{ok:!1,reason:`Invalid request format.`};let i={};for(let t=0;t<e.fields.length;t++){let n=e.fields[t],a=r[t];if(/^\d+$/.test(a))i[n.name]=Number.parseInt(a,10);else{if(n.kind===`choice`&&n.choices){let e=n.choices.findIndex(e=>e.toLowerCase()===a.toLowerCase());if(e>=0){i[n.name]=e;continue}}if(n.kind===`bool`){if(a.toLowerCase()===`true`||a.toLowerCase()===`yes`){i[n.name]=1;continue}if(a.toLowerCase()===`false`||a.toLowerCase()===`no`){i[n.name]=0;continue}}return{ok:!1,reason:`Invalid request format.`}}}return{ok:!0,values:i}}function Xe(e,t){let n=Math.max(0,Math.floor(t[e.field]??0)),r=e.rhsField?Math.max(0,Math.floor(t[e.rhsField]??0)):Math.max(0,Math.floor(e.value));switch(e.op){case`eq`:return n===r;case`neq`:return n!==r;case`lt`:return n<r;case`lte`:return n<=r;case`gt`:return n>r;case`gte`:return n>=r}}function Ze(e,t){return e.all.every(e=>Xe(e,t))}function W(e,t){switch(e.op){case`const`:return Math.max(0,Math.floor(e.value));case`field`:return Math.max(0,Math.floor(t[e.field]??0));case`add`:return W(e.left,t)+W(e.right,t);case`sub`:return Math.max(0,W(e.left,t)-W(e.right,t));case`mul`:return W(e.left,t)*W(e.right,t);case`div`:{let n=W(e.right,t);return n===0?0:Math.floor(W(e.left,t)/n)}case`mod`:{let n=W(e.right,t);return n===0?0:W(e.left,t)%n}case`pct`:return Math.floor(W(e.left,t)*W(e.right,t)/100)}}function Qe(e,t){if(!e.encoding||e.encoding.fields.length===0){if(t.trim().length===0){let t=e.refusals[0];if(t)return{response:t.failureText,isRefusal:!0,matchedId:t.id,tone:`destructive`}}return{response:t,isRefusal:!1,matchedId:e.features[0]?.id??null,tone:`default`}}let n=Ye(e.encoding,t);if(!n.ok)return{response:n.reason,isRefusal:!0,matchedId:null,tone:`destructive`};let r=n.values;for(let t of e.refusals)if(Ze(t.condition,r))return{response:t.failureText,isRefusal:!0,matchedId:t.id,tone:`destructive`};for(let t of e.encoding.fields){let e=r[t.name]??0;if(t.kind===`choice`&&t.choices&&e>=t.choices.length)return{response:`Unknown ${t.label.toLowerCase()}.`,isRefusal:!0,matchedId:null,tone:`destructive`}}let i=[...e.features].sort((e,t)=>e.priority-t.priority||e.id.localeCompare(t.id));for(let e of i)if(Ze(e.condition,r)){if(e.outcome.kind===`label`)return{response:e.outcome.label,isRefusal:!1,matchedId:e.id,tone:e.outcome.tone};let t=W(e.outcome.expr,r),n=e.outcome.unit?` ${e.outcome.unit}`:``;return{response:`${e.outcome.label}: ${t}${n}`,isRefusal:!1,matchedId:e.id,numericValue:t,tone:`success`}}return{response:`No matching rule.`,isRefusal:!0,matchedId:null,tone:`warning`}}function G(e,t,n){if(n.kind===`req`)return e.requirements.some(e=>e.id===n.requirementId)?{ok:!0}:{ok:!1,detail:`Requirement "${n.requirementId}" is not registered.`};if(n.kind===`std`)return e.authorities.some(e=>e.id===n.authorityId)?{ok:!0}:{ok:!1,detail:`Authority "${n.authorityId}" is not staged.`};let r=n.inputs.find(e=>!t.has(e));return r?{ok:!1,detail:`Derived citation input "${r}" is not admitted yet (well-foundedness violation).`}:e.features.some(e=>e.id===n.checkId)||e.refusals.some(e=>e.id===n.checkId)||e.requirements.some(e=>e.id===n.checkId)?{ok:!0}:{ok:!1,detail:`Derived citation check "${n.checkId}" is not registered.`}}function $e(e){let t=new Set;for(let n of e.requirements)t.add(n.id);for(let n of e.features)t.add(n.id);for(let n of e.refusals)t.add(n.id);for(let n of e.authorities)t.add(n.id);return t}function et(e){let t=[],n=$e(e);for(let r of e.lockedIds)n.has(r)||t.push({code:`admission.monotone`,severity:`error`,id:r,message:`Locked identifier "${r}" was dropped from the declaration registers.`,remediation:`Restore "${r}" through the Studio API; locked registers are monotone (P10).`});let r=new Set;for(let n of e.admissions){let i=G(e,r,n.citation);i.ok?r.add(n.construct):t.push({code:`admission.unresolved`,severity:`error`,id:n.construct,message:`Construct "${n.construct}" failed admission: ${i.detail}`,remediation:`Cite an admitted Requirement, staged Authority, or previously admitted construct (D12).`})}let i=new Set(e.encoding?.fields.map(e=>e.name)??[]);e.encoding&&e.encoding.fields.length!==0||t.push({code:`encoding.missing`,severity:`error`,message:`No input data encoding is declared yet.`,remediation:`Declare at least one typed input field in the Data tab (propose-encoding).`});let a=(e,n)=>{for(let r of e.all)i.has(r.field)||t.push({code:`rule.unknown-field`,severity:`error`,id:n,message:`Rule "${n}" references undeclared field "${r.field}".`,remediation:`Add "${r.field}" via propose-encoding or update rule "${n}".`}),r.rhsField&&!i.has(r.rhsField)&&t.push({code:`rule.unknown-field`,severity:`error`,id:n,message:`Rule "${n}" compares against undeclared field "${r.rhsField}".`,remediation:`Add "${r.rhsField}" via propose-encoding or update rule "${n}".`})};for(let t of e.features)a(t.condition,t.id);for(let n of e.refusals)a(n.condition,n.id),n.failureText.trim()||t.push({code:`contract.negative`,severity:`error`,id:n.id,message:`Refusal "${n.id}" has an empty refusal message.`,remediation:`Provide the exact refusal text the model answers (R5).`});e.vectors.length===0&&t.push({code:`holo.no-vectors`,severity:`error`,message:`No acceptance examples are declared yet.`,remediation:`Add at least one input → expected-output example before building.`});let o=e.vectors.map(t=>{let n=Qe(e,t.request);return{id:t.id,request:t.request,expected:t.expectedResponse,actual:n.response,passed:n.response===t.expectedResponse}});for(let e of o)e.passed||t.push({code:`holo.vectors`,severity:`error`,id:e.id,message:`Example "${e.id}" expected "${e.expected}", but model answered "${e.actual}".`,remediation:`Update the rule or the example expectation so the model agrees with every example.`});for(let n of e.refusals)o.some(e=>e.passed&&e.expected===n.failureText)||t.push({code:`contract.refusal-unreplayed`,severity:`error`,id:n.id,message:`Refusal "${n.id}" ("${n.failureText}") has no passing example vector.`,remediation:`Add a concrete example input that triggers "${n.failureText}" (R5).`});let s=new Set(e.requirements.map(e=>e.id));if(!e.view)t.push({code:`view.missing`,severity:`error`,message:`No interface view is declared yet.`,remediation:`Complete Stage 4 (Design) to bind system fields and outcomes to a prism.design/1 view.`});else for(let n of e.view.elements)s.has(n.requirementId)||t.push({code:`view.uncited-element`,severity:`error`,id:n.id,message:`View element "${n.label}" cites unknown requirement "${n.requirementId}".`,remediation:`Bind every UI element to an admitted Requirement (REQ-D9).`}),n.slot!==`field-input`&&n.slot!==`choice-group`||i.has(n.binding)||t.push({code:`view.unbound-field`,severity:`error`,id:n.id,message:`View control "${n.label}" binds to undeclared field "${n.binding}".`,remediation:`Declare "${n.binding}" in System or rebind the control in Design.`});let c=e.requirements.map(t=>{let n=e.features.filter(e=>e.citation.kind===`req`&&e.citation.requirementId===t.id).map(e=>e.id),r=e.refusals.filter(e=>e.citation.kind===`req`&&e.citation.requirementId===t.id).map(e=>e.id),i=(e.view?.elements??[]).filter(e=>e.requirementId===t.id).map(e=>e.id),a=n.length>0||r.length>0||i.length>0;return{requirementId:t.id,featureIds:n,refusalIds:r,viewElementIds:i,covered:a}}),l=o.filter(e=>e.passed).length;return{ok:t.every(e=>e.severity!==`error`),diagnostics:t,vectorsPassed:l,vectorsTotal:o.length,vectorResults:o,traceability:c}}function tt(e,t,n,r){if(t===`contract.refusal-unreplayed`&&r){let t=e.refusals.find(e=>e.id===r);if(t&&e.encoding){let n={};for(let t of e.encoding.fields)n[t.name]=t.defaultValue;for(let e of t.condition.all)e.op===`eq`||e.op===`lte`||e.op===`gte`?n[e.field]=e.value:e.op===`lt`?n[e.field]=Math.max(0,e.value-1):(e.op===`gt`||e.op===`neq`)&&(n[e.field]=e.value+1);return{op:`admit-vector`,vector:{id:`vec_${t.id.toLowerCase().replace(/[^a-z0-9]+/g,`_`)}`,inputs:n,expectedResponse:t.failureText,forFeatureId:t.id,isRefusal:!0}}}}if(t===`holo.vectors`&&r){let t=e.vectors.find(e=>e.id===r);if(t){let n=Qe(e,t.request);return{op:`admit-vector`,vector:{...t,expectedResponse:n.response,isRefusal:n.isRefusal}}}}if(t===`view.missing`&&e.encoding&&e.encoding.fields.length>0)return{op:`synthesize-view-from-system`};if(t===`view.uncited-element`&&r&&e.view&&e.requirements.length>0){let t=e.requirements[0].id;return{op:`declare-view`,view:{...e.view,elements:e.view.elements.map(e=>e.id===r?{...e,requirementId:t}:e)}}}if(t===`view.unbound-field`&&r&&e.view)return{op:`declare-view`,view:{...e.view,elements:e.view.elements.filter(e=>e.id!==r)}}}function K(e,t,n){let r={id:`aud_${Date.now().toString(36)}_${e.auditLog.length+1}`,at:new Date().toISOString(),op:t,summary:n};return[...e.auditLog.slice(-49),r]}function q(e,t,n){let r=e.findIndex(e=>e.construct===t);if(r>=0){let i=[...e];return i[r]={construct:t,citation:n},i}return[...e,{construct:t,citation:n}]}var nt=[{id:`PRISM-TEMPLATE-CONTRACT-2`,name:`UOR Prism Template Contract 2`,edition:`2.0`,statement:`Authoritative single-source model, typed refusals (R5), and Lean kernel proof boundary.`},{id:`ISO-PAS-19450`,name:`ISO/PAS 19450 Object-Process Methodology (OPM)`,edition:`2015`,statement:`Unified conceptual modeling of system Objects, States, Processes, and Beneficiaries.`},{id:`W3C-PROV-O`,name:`W3C PROV-O Provenance Ontology`,edition:`2013`,statement:`Stakeholders modeled as producers, consumers, and attributed agents (REQ-D10).`},{id:`ISO-IEC-IEEE-29148-2018`,name:`ISO/IEC/IEEE 29148 Requirements Engineering`,edition:`2018`,statement:`Stakeholder requirements with origin, rationale, and bidirectional traceability.`},{id:`ISO-IEC-IEEE-42010-2022`,name:`ISO/IEC/IEEE 42010 Architecture Description`,edition:`2022`,statement:`Stakeholders, concerns, viewpoints, and requirement-traced views (REQ-D9).`},{id:`JSON-SCHEMA-2020-12`,name:`JSON Schema 2020-12`,edition:`2020-12`,statement:`Machine-readable typed data encoding boundary compiled into LexLean.`},{id:`MICROSOFT-TMT-STRIDE`,name:`STRIDE Threat Modeling Taxonomy`,edition:`1.0`,statement:`Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege.`},{id:`OWASP-ASVS-5.0.0`,name:`OWASP Application Security Verification Standard`,edition:`5.0.0`,statement:`Tiered security verification assurance levels (L1, L2, L3).`},{id:`W3C-WCAG22-2024`,name:`W3C WCAG 2.2 Accessibility Guidelines`,edition:`2.2`,statement:`Contrast, labeling, keyboard operation, and non-color status messaging.`},{id:`ISO-9241-210`,name:`ISO 9241-210 Human-Centred Design`,edition:`2019`,statement:`Context of use, stakeholder goals, and usable interactive system views.`},{id:`PRISM-DESIGN-1`,name:`Prism Design System (prism.design/1)`,edition:`1.0`,statement:`Compiled shadcn/ui data-slot components and WCAG-checked token themes.`}];function rt(e){return e.dataClassification===`sensitive-regulated`||e.involvesPayments?`L3`:e.dataClassification===`personal`||e.audience===`public-adults`||e.audience===`includes-minors`||e.usesLocalAi?`L2`:`L1`}function it(e){let t=new Map(e.security.threats.map(e=>[e.id,e])),n=e.refusals[0]?.id,r=[],i=e=>{let n=t.get(e.id);return n?{...e,status:n.status,linkedRefusalId:n.linkedRefusalId,rationale:n.rationale||e.rationale}:e},a=e.encoding?.fields.map(e=>e.label).slice(0,3).join(`, `)||e.concept.opmObjects.filter(e=>e.role===`input`).map(e=>e.name).slice(0,3).join(`, `)||`User Input Payload`;r.push(i({id:`THR-TAMPER-INPUT`,category:`tampering`,title:`Malformed or out-of-domain input tampering`,asset:a,boundary:`User Input -> WASM Guest Boundary`,status:n?`mitigated-by-refusal`:`open`,linkedRefusalId:n,rationale:n?`Bounded by JSON Schema encoding and explicit typed refusal ${n}.`:`Bind at least one typed refusal or domain check to reject malformed/out-of-range inputs.`,citation:{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}})),r.push(i({id:`THR-DOS-BOUNDS`,category:`denial-of-service`,title:`Unbounded input or division-by-zero exhaustion`,asset:`Deterministic WASM Evaluator`,boundary:`WASM Guest Execution Sandbox`,status:`mitigated-by-sandbox`,rationale:`Total Nat arithmetic in LexLean (total functions, saturating subtraction, bounded input ranges) prevents non-termination inside the WASM guest.`,citation:{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}})),r.push(i({id:`THR-EOP-SANDBOX`,category:`elevation-of-privilege`,title:`Unauthorized host or capability escalation`,asset:`Host Runtime & DOM`,boundary:`Zero-Origin Iframe & Deny-by-Default Capabilities`,status:e.capabilities.network?`open`:`mitigated-by-sandbox`,rationale:e.capabilities.network?`Network capability is enabled; verify outbound scope and input validation before sealing.`:`Zero-origin sandbox iframe + deny-by-default capabilities (network denied) + pure WASM guest eliminate ambient privilege escalation.`,citation:{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}}));let o=e.capabilities.network||e.concept.audience===`public-adults`||e.concept.audience===`includes-minors`||e.concept.involvesPayments;r.push(i({id:`THR-SPOOF-ORIGIN`,category:`spoofing`,title:`Impersonated caller or tampered package provenance`,asset:`Prism Package & Caller Identity`,boundary:e.capabilities.network?`External Network Boundary`:`Offline .holo Verification Boundary`,status:o?`open`:`not-applicable`,rationale:o?`Confirm BLAKE3 .holo provenance verification and caller/input validation for public or networked use.`:`Local single-user offline Prism with BLAKE3 content-addressed .holo verification and network denied.`,citation:{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}}));let s=e.capabilities.storage||e.capabilities.network||e.concept.dataClassification===`personal`||e.concept.dataClassification===`sensitive-regulated`;return r.push(i({id:`THR-INFO-LEAK`,category:`information-disclosure`,title:`Unintended data persistence or exfiltration`,asset:e.concept.dataClassification===`personal`||e.concept.dataClassification===`sensitive-regulated`?`Personal / Regulated User Data`:`Local Runtime State`,boundary:e.capabilities.network?`Network Egress Boundary`:e.capabilities.storage?`Scoped Local Storage Boundary`:`Ephemeral In-Memory Sandbox`,status:s?`open`:`mitigated-by-sandbox`,rationale:s?`Confirm data minimization, scoped local-only storage, or explicit user disclosure before sealing.`:`No personal data declared, storage disabled, and network denied; all inputs remain ephemeral in local memory.`,citation:{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}})),r.push(i({id:`THR-REPUD-AUDIT`,category:`repudiation`,title:`Unattributed decision or opaque rule verdict`,asset:`Model Decisions & Refusals`,boundary:`Decision Audit & Proof Ledger`,status:`mitigated-by-sandbox`,rationale:`Every verdict and refusal is deterministic, reproducible, and backed by mathematically proved rules inside the sealed package.`,citation:{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}})),r}function at(e=`Untitled Prism`){let t=e.trim()||`Untitled Prism`;return{schema:Ve,metadata:{name:t,slug:Ue(t),version:`0.1.0`,description:``},concept:{purpose:``,domain:null,audience:null,dataClassification:null,jurisdictions:[],usesLocalAi:!1,involvesPayments:!1,stakeholders:[],opmObjects:[],opmProcesses:[]},decisions:[],authorities:[...nt],requirements:[],encoding:null,features:[],refusals:[],vectors:[],security:{assuranceLevel:`L1`,threats:[]},view:null,theme:{preset:`evergreen`},capabilities:{observer:!0,storage:!1,browser:!1,network:!1},settledObligations:{},admissions:[],lockedIds:[],errors:[],auditLog:[]}}function ot(e=`Untitled Prism`){let t=at(e);return{...t,metadata:{...t.metadata,description:`A declarative Prism application compiled into a verified .holo archive.`},requirements:[{id:`REQ-01`,statement:`Provide a clear, deterministic answer for every valid user input.`,stakeholder:`creator`,origin:`identity`,evidence:`Initial Prism declaration`}]}}function st(e){let t=e;if(t.schema===`verdant-studio/declaration/2`&&t.concept&&t.security&&t.settledObligations)return t;let n=t.metadata?.name??`Untitled Prism`,r=at(n),i=(t.encoding?.fields??[]).map((e,t)=>({id:`OBJ-${String(t+1).padStart(2,`0`)}`,name:e.label,kind:e.kind,states:e.choices?[...e.choices]:e.kind===`bool`?[`No`,`Yes`]:[],role:`input`,unit:e.unit,min:e.min,max:e.max,defaultValue:e.defaultValue,description:e.description})),a=[{id:`STK-01`,name:`Creator`,provRole:`producer`,concern:`Define deterministic, proved rules for this Prism.`},{id:`STK-02`,name:`End User`,provRole:`consumer`,concern:`Receive transparent, reliable answers and clear refusals.`}],o=i.length>0?[{id:`PROC-01`,name:`Evaluate ${n}`,summary:t.metadata?.description||`Evaluate declared inputs through proved rules.`,consumesObjectIds:i.map(e=>e.id),yieldsObjectIds:[],actorStakeholderIds:[`STK-02`]}]:[],s=[...nt];for(let e of t.authorities??[])s.some(t=>t.id===e.id)||s.push(e);let c={...r,metadata:t.metadata??r.metadata,concept:{purpose:t.metadata?.description||`Deterministic Prism for ${n}.`,domain:`general`,audience:`personal`,dataClassification:`none`,jurisdictions:[`none`],usesLocalAi:!1,involvesPayments:!1,stakeholders:a,opmObjects:i,opmProcesses:o},decisions:t.decisions??[],authorities:s,requirements:t.requirements??[],encoding:t.encoding??null,features:t.features??[],refusals:t.refusals??[],vectors:t.vectors??[],security:{assuranceLevel:`L1`,threats:[]},view:t.view??null,theme:t.theme??{preset:`evergreen`},capabilities:t.capabilities??r.capabilities,settledObligations:{},admissions:t.admissions??[],lockedIds:t.lockedIds??[],errors:t.errors??[],auditLog:t.auditLog??[]};return{...c,security:{assuranceLevel:`L1`,threats:it(c),reviewedAt:new Date().toISOString()}}}function J(e,t){if(t.op===`batch`){let n=e;for(let e of t.ops){let t=J(n,e);if(!t.ok)return t;n=t.declaration}return{ok:!0,declaration:n,message:`Applied ${t.ops.length} declarative API operations.`}}switch(t.op){case`set-metadata`:{let n=t.name===void 0?e.metadata.name:t.name.trim();return n?{ok:!0,declaration:{...e,metadata:{name:n,slug:Ue(n),version:t.version?.trim()||e.metadata.version,description:t.description===void 0?e.metadata.description:t.description.trim()},view:e.view?{...e.view,title:e.view.title===e.metadata.name?n:e.view.title}:null,auditLog:K(e,t.op,`Updated metadata (${n})`)},message:`Updated metadata for "${n}".`}:{ok:!1,code:`metadata.empty-name`,message:`Prism name cannot be empty.`,remediation:`Provide a non-empty application name.`}}case`set-concept-profile`:{let n={...e.concept,purpose:t.purpose===void 0?e.concept.purpose:t.purpose.trim(),domain:t.domain===void 0?e.concept.domain:t.domain,audience:t.audience===void 0?e.concept.audience:t.audience,dataClassification:t.dataClassification===void 0?e.concept.dataClassification:t.dataClassification,jurisdictions:t.jurisdictions===void 0?e.concept.jurisdictions:[...t.jurisdictions],usesLocalAi:t.usesLocalAi===void 0?e.concept.usesLocalAi:t.usesLocalAi,involvesPayments:t.involvesPayments===void 0?e.concept.involvesPayments:t.involvesPayments,compartmentId:t.compartmentId===void 0?e.concept.compartmentId:t.compartmentId.trim()||`personal`,...t.seedText===void 0?{}:{seedText:t.seedText},...t.pinnedFields===void 0?{}:{pinnedFields:[...t.pinnedFields]},...t.linkedPrismIds===void 0?{}:{linkedPrismIds:[...t.linkedPrismIds]},...t.semanticConceptId===void 0?{}:{semanticConceptId:t.semanticConceptId},...t.semanticKappa===void 0?{}:{semanticKappa:t.semanticKappa},...t.semanticVersion===void 0?{}:{semanticVersion:t.semanticVersion},...t.lodState===void 0?{}:{lodState:t.lodState}},r=e.security.reviewedAt?e.security.assuranceLevel:rt(n),i=!e.metadata.description&&n.purpose?n.purpose:e.metadata.description;return{ok:!0,declaration:{...e,metadata:{...e.metadata,description:i},concept:n,security:{...e.security,assuranceLevel:r},admissions:q(e.admissions,`Concept.Profile`,{kind:`std`,authorityId:`ISO-PAS-19450`}),auditLog:K(e,t.op,`Updated conceptual context & routing profile`)},message:`Updated Conceptual Model profile.`}}case`reconcile-semantic-weights`:{let n={...e.concept,...t.purpose===void 0?{}:{purpose:t.purpose.trim()},semanticConceptId:t.semanticConceptId,semanticKappa:t.semanticKappa,semanticVersion:t.semanticVersion,...t.lodState===void 0?{}:{lodState:t.lodState}},r=e.view,i=r?.proceduralOrgan,a=r&&i&&t.weights?{...r,...t.summary===void 0?{}:{subtitle:t.summary},proceduralOrgan:{...i,weights:t.weights}}:r;return{ok:!0,declaration:{...e,...t.summary===void 0?{}:{metadata:{...e.metadata,description:t.summary}},concept:n,view:a,auditLog:K(e,t.op,`Reconciled semantic concept ${t.semanticConceptId} v${t.semanticVersion}${t.lodState?` (${t.lodState.label})`:``}`)},message:`Reconciled semantic weights v${t.semanticVersion}.`}}case`admit-stakeholder`:{let n=t.stakeholder.name.trim(),r=t.stakeholder.concern.trim();if(!n||!r)return{ok:!1,code:`concept.invalid-stakeholder`,message:`A stakeholder must specify both a role name and primary concern (ISO 42010 / PROV-O).`,remediation:`Enter the stakeholder name and what they need from this Prism.`};let i=t.stakeholder.id?.trim().toUpperCase()||`STK-${String(e.concept.stakeholders.length+1).padStart(2,`0`)}`,a={id:i,name:n,provRole:t.stakeholder.provRole,concern:r},o=e.concept.stakeholders.findIndex(e=>e.id===i),s=o>=0?e.concept.stakeholders.map((e,t)=>t===o?a:e):[...e.concept.stakeholders,a],c=e.requirements;if(t.autoAdmitRequirement){let a=`REQ-${String(e.requirements.length+1).padStart(2,`0`)}`;e.requirements.some(e=>e.id===a)||(c=[...e.requirements,{id:a,statement:r,stakeholder:n,origin:t.stakeholder.provRole===`regulator`?`constraint`:`identity`,evidence:`PROV-O stakeholder ${i} (${t.stakeholder.provRole})`}])}return{ok:!0,declaration:{...e,concept:{...e.concept,stakeholders:s},requirements:c,admissions:q(e.admissions,`Stakeholder.${i}`,{kind:`std`,authorityId:`W3C-PROV-O`}),auditLog:K(e,t.op,`Admitted stakeholder ${i} (${n})`)},message:`Admitted stakeholder "${n}".`}}case`remove-stakeholder`:return{ok:!0,declaration:{...e,concept:{...e.concept,stakeholders:e.concept.stakeholders.filter(e=>e.id!==t.id),opmProcesses:e.concept.opmProcesses.map(e=>({...e,actorStakeholderIds:e.actorStakeholderIds.filter(e=>e!==t.id)}))},admissions:e.admissions.filter(e=>e.construct!==`Stakeholder.${t.id}`),auditLog:K(e,t.op,`Removed stakeholder ${t.id}`)},message:`Removed stakeholder ${t.id}.`};case`admit-opm-object`:{let n=t.object.name.trim();if(!n)return{ok:!1,code:`concept.invalid-object`,message:`An OPM Object must have a name (ISO/PAS 19450).`,remediation:`Provide a noun name for the Object (e.g. Monthly Budget, Order Tier).`};let r=t.object.id?.trim().toUpperCase()||`OBJ-${String(e.concept.opmObjects.length+1).padStart(2,`0`)}`,i=t.object.states.map(e=>e.trim()).filter(Boolean),a={...t.object,id:r,name:n,states:t.object.kind===`choice`?i.length>0?i:[`Option A`,`Option B`]:t.object.kind===`bool`?i.length>=2?i.slice(0,2):[`No`,`Yes`]:i},o=e.concept.opmObjects.findIndex(e=>e.id===r),s=o>=0?e.concept.opmObjects.map((e,t)=>t===o?a:e):[...e.concept.opmObjects,a];return{ok:!0,declaration:{...e,concept:{...e.concept,opmObjects:s},admissions:q(e.admissions,`OpmObject.${r}`,{kind:`std`,authorityId:`ISO-PAS-19450`}),auditLog:K(e,t.op,`Admitted OPM object ${r} (${n})`)},message:`Admitted OPM object "${n}".`}}case`remove-opm-object`:return{ok:!0,declaration:{...e,concept:{...e.concept,opmObjects:e.concept.opmObjects.filter(e=>e.id!==t.id),opmProcesses:e.concept.opmProcesses.map(e=>({...e,consumesObjectIds:e.consumesObjectIds.filter(e=>e!==t.id),yieldsObjectIds:e.yieldsObjectIds.filter(e=>e!==t.id)}))},admissions:e.admissions.filter(e=>e.construct!==`OpmObject.${t.id}`),auditLog:K(e,t.op,`Removed OPM object ${t.id}`)},message:`Removed OPM object ${t.id}.`};case`admit-opm-process`:{let n=t.process.name.trim();if(!n)return{ok:!1,code:`concept.invalid-process`,message:`An OPM Process must have a verb/action name (ISO/PAS 19450).`,remediation:`Name the transformation (e.g. Evaluating Expense, Calculating Quote).`};let r=t.process.id?.trim().toUpperCase()||`PROC-${String(e.concept.opmProcesses.length+1).padStart(2,`0`)}`,i={...t.process,id:r,name:n,summary:t.process.summary.trim()||n},a=e.concept.opmProcesses.findIndex(e=>e.id===r),o=a>=0?e.concept.opmProcesses.map((e,t)=>t===a?i:e):[...e.concept.opmProcesses,i];return{ok:!0,declaration:{...e,concept:{...e.concept,opmProcesses:o},admissions:q(e.admissions,`OpmProcess.${r}`,{kind:`std`,authorityId:`ISO-PAS-19450`}),auditLog:K(e,t.op,`Admitted OPM process ${r} (${n})`)},message:`Admitted OPM process "${n}".`}}case`remove-opm-process`:return{ok:!0,declaration:{...e,concept:{...e.concept,opmProcesses:e.concept.opmProcesses.filter(e=>e.id!==t.id)},admissions:e.admissions.filter(e=>e.construct!==`OpmProcess.${t.id}`),auditLog:K(e,t.op,`Removed OPM process ${t.id}`)},message:`Removed OPM process ${t.id}.`};case`derive-encoding-from-opm`:{let n=e.concept.opmObjects.filter(e=>e.role===`input`||e.role===`stateful-asset`);if(n.length===0)return{ok:!1,code:`concept.no-input-objects`,message:`Declare at least one input OPM Object in Concept before deriving the System Encoding.`,remediation:`Add an OPM Object with role "Input" in Stage 1 (Concept).`};let r=e;if(r.requirements.length===0){let e=J(r,{op:`admit-requirement`,requirement:{id:`REQ-01`,statement:r.concept.purpose||`Evaluate ${r.metadata.name} inputs deterministically.`,stakeholder:r.concept.stakeholders[0]?.name||`Creator`,origin:`identity`,evidence:`Derived from Conceptual Model (ISO/PAS 19450)`}});if(!e.ok)return e;r=e.declaration}let i=new Set,a=n.map((e,t)=>{let n=U(e.name.replace(/[^a-zA-Z0-9\s]+/g,` `).trim().split(/\s+/).map((e,t)=>t===0?e.toLowerCase():e[0].toUpperCase()+e.slice(1).toLowerCase()).join(``));if(i.has(n)&&(n=`${n}${t+1}`),i.add(n),e.kind===`choice`){let t=e.states.length>0?e.states:[`Option A`,`Option B`];return{name:n,label:e.name,kind:`choice`,min:0,max:t.length-1,choices:t,defaultValue:Math.min(t.length-1,Math.max(0,e.defaultValue??0)),description:e.description}}if(e.kind===`bool`)return{name:n,label:e.name,kind:`bool`,min:0,max:1,defaultValue:+!!e.defaultValue,description:e.description};let r=Math.max(0,Math.floor(e.min??0)),a=Math.max(r+1,Math.floor(e.max??1e4)),o=Math.min(a,Math.max(r,Math.floor(e.defaultValue??r)));return{name:n,label:e.name,kind:`nat`,min:r,max:a,unit:e.unit,defaultValue:o,description:e.description}}),o=t.encodingName?.trim()||U(r.metadata.name.replace(/\s+/g,``))||`Input`;return J(r,{op:`propose-encoding`,name:o,fields:a,citation:{kind:`req`,requirementId:r.requirements[0].id}})}case`set-assurance-level`:return{ok:!0,declaration:{...e,security:{...e.security,assuranceLevel:t.level,reviewedAt:new Date().toISOString()},admissions:q(e.admissions,`Security.Asvs.${t.level}`,{kind:`std`,authorityId:`OWASP-ASVS-5.0.0`}),auditLog:K(e,t.op,`Set OWASP ASVS assurance tier to ${t.level}`)},message:`Set assurance tier to OWASP ASVS ${t.level}.`};case`sync-stride-threats`:{let n=it(e);return{ok:!0,declaration:{...e,security:{...e.security,threats:n,reviewedAt:new Date().toISOString()},admissions:q(e.admissions,`Security.StrideMatrix`,{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}),auditLog:K(e,t.op,`Synced ${n.length} STRIDE threats from System Boundary`)},message:`Derived ${n.length} STRIDE threats from System Model.`}}case`settle-stride-threat`:{let n=t.rationale.trim();if(!n)return{ok:!1,code:`security.empty-rationale`,message:`Settling threat "${t.id}" requires an explicit rationale.`,remediation:`Explain how the threat is mitigated or why it is not applicable.`};if(t.status===`mitigated-by-refusal`&&(!t.linkedRefusalId||!e.refusals.some(e=>e.id===t.linkedRefusalId)))return{ok:!1,code:`security.missing-refusal`,message:`Threat "${t.id}" must cite a registered typed Refusal ID when mitigated by refusal.`,remediation:`Select an admitted Refusal in Stage 2 (System) or create one first.`};let r=e.security.threats.length>0?e.security.threats:it(e);if(!r.some(e=>e.id===t.id))return{ok:!1,code:`security.threat-not-found`,message:`Threat "${t.id}" is not in the active STRIDE register.`,remediation:`Sync STRIDE threats first.`};let i=r.map(e=>e.id===t.id?{...e,status:t.status,linkedRefusalId:t.status===`mitigated-by-refusal`?t.linkedRefusalId:void 0,rationale:n}:e);return{ok:!0,declaration:{...e,security:{...e.security,threats:i,reviewedAt:new Date().toISOString()},admissions:q(e.admissions,`Threat.${t.id}`,{kind:`std`,authorityId:`MICROSOFT-TMT-STRIDE`}),auditLog:K(e,t.op,`Settled ${t.id} as ${t.status}`)},message:`Settled threat ${t.id} (${t.status}).`}}case`synthesize-view-from-system`:{if(!e.encoding||e.encoding.fields.length===0)return{ok:!1,code:`view.no-encoding`,message:`Declare input fields in Stage 2 (System) before synthesizing the Design view.`,remediation:`Add or derive System input fields first.`};let n=e;if(n.requirements.length===0){let e=J(n,{op:`admit-requirement`,requirement:{id:`REQ-01`,statement:n.concept.purpose||`Deliver verified answers for ${n.metadata.name}.`,stakeholder:n.concept.stakeholders[0]?.name||`Creator`,origin:`identity`,evidence:`Synthesized from Conceptual & System Models`}});if(!e.ok)return e;n=e.declaration}let r=n.requirements[0].id,i=n.view?.authoredView??null,a=n.view?.proceduralOrgan??null,o=(a!==null||i!==null)&&(t.viewpoint===void 0||t.viewpoint===`interactive-app`),s=n.features.filter(e=>e.outcome.kind===`formula`).length,c=n.concept.opmObjects.some(e=>e.role===`stateful-asset`),l=o?`interactive-app`:t.viewpoint??(c?`ledger-tracker`:s>0&&s>=n.features.length/2?`calculator`:`decision-form`),u=(n.encoding?.fields??[]).map(e=>({id:`el_${e.name}`,slot:e.kind===`choice`?`choice-group`:`field-input`,label:e.label,binding:e.name,requirementId:r})),d=n.concept.opmObjects.find(e=>e.role===`output`);u.push({id:`el_result`,slot:`result-card`,label:d?.name||`Model Answer`,binding:`outcome`,requirementId:r}),l===`ledger-tracker`&&u.push({id:`el_history`,slot:`history-list`,label:`Recent Evaluations`,binding:`history`,requirementId:r});let f=n.concept.domain?{general:`Verified Prism`,finance:`Financial Policy`,health:`Health & Wellness`,education:`Learning Tool`,"games-media":`Interactive Media`,"enterprise-ops":`Operations`}[n.concept.domain]:`Verified Prism`,p=n.concept.opmProcesses[0]?.name;return J(n,{op:`declare-view`,view:{viewpoint:l,title:n.metadata.name,eyebrow:f,subtitle:n.concept.purpose||n.metadata.description||`Every answer is computed deterministically by the declared, proved model.`,submitLabel:p?p.slice(0,28):`Evaluate`,disclosure:n.view?.disclosure,elements:u,proceduralOrgan:o?a:null,authoredView:o&&!a?i:null,citation:{kind:`req`,requirementId:r}}})}case`settle-standard-obligation`:{let n=t.evidence.trim();if(!n)return{ok:!1,code:`standard.empty-evidence`,message:`Settling obligation "${t.obligationId}" requires evidence or linked construct.`,remediation:`Provide how this Prism satisfies the routed standard obligation.`};let r=e;if(!r.authorities.some(e=>e.id===t.authority.id)){let e=J(r,{op:`stage-authority`,authority:t.authority});if(!e.ok)return e;r=e.declaration}if(t.followUpOps&&t.followUpOps.length>0)for(let e of t.followUpOps){let t=J(r,e);if(!t.ok&&t.code!==`admission.duplicate`)return t;t.ok&&(r=t.declaration)}let i={obligationId:t.obligationId,authorityId:t.authority.id,status:`settled`,evidence:n,linkedId:t.linkedId,at:new Date().toISOString()};return{ok:!0,declaration:{...r,settledObligations:{...r.settledObligations,[t.obligationId]:i},admissions:q(r.admissions,`Obligation.${t.obligationId}`,{kind:`std`,authorityId:t.authority.id}),auditLog:K(r,t.op,`Settled ${t.authority.id} (${t.obligationId})`)},message:`Settled ${t.authority.name} obligation.`}}case`record-decision`:{let n=t.quote.trim();if(!n)return{ok:!1,code:`decision.empty-quote`,message:`Owner decision quote cannot be empty.`,remediation:`Provide the verbatim decision text.`};let r={id:t.id?.trim()||`DEC-${String(e.decisions.length+1).padStart(2,`0`)}`,stakeholder:t.stakeholder.trim()||`creator`,at:new Date().toISOString(),quote:n,requirementIds:[...t.requirementIds]};return{ok:!0,declaration:{...e,decisions:[...e.decisions,r],auditLog:K(e,t.op,`Recorded decision ${r.id}`)},message:`Recorded decision ${r.id}.`}}case`stage-authority`:{let n=t.authority.id.trim().toUpperCase();if(!We.test(n))return{ok:!1,code:`authority.invalid-id`,message:`Authority ID "${t.authority.id}" must be uppercase alphanumeric with hyphens (e.g. ISO-25010).`,remediation:`Use an uppercase ID like "ISO-25010".`};let r=e.authorities.some(e=>e.id===n)?e.authorities.map(e=>e.id===n?{...t.authority,id:n}:e):[...e.authorities,{...t.authority,id:n}];return{ok:!0,declaration:{...e,authorities:r,auditLog:K(e,t.op,`Staged authority ${n}`)},message:`Staged authority ${n}.`}}case`admit-requirement`:{let n=t.requirement.id.trim().toUpperCase();return We.test(n)?!t.requirement.statement.trim()||!t.requirement.evidence.trim()?{ok:!1,code:`requirement.missing-evidence`,message:`Requirement ${n} requires both a statement and origin evidence (REQ-D10).`,remediation:`Provide the requirement statement and cite its origin evidence.`}:e.requirements.some(e=>e.id===n)?{ok:!1,code:`admission.duplicate`,message:`Requirement "${n}" is already registered.`,remediation:`Choose a distinct requirement ID.`}:{ok:!0,declaration:{...e,requirements:[...e.requirements,{...t.requirement,id:n,statement:t.requirement.statement.trim(),evidence:t.requirement.evidence.trim(),stakeholder:t.requirement.stakeholder.trim()||`creator`}],auditLog:K(e,t.op,`Admitted requirement ${n}`)},message:`Admitted requirement ${n}.`}:{ok:!1,code:`requirement.invalid-id`,message:`Requirement ID "${t.requirement.id}" is invalid (expected e.g. REQ-02).`,remediation:`Use an uppercase ID such as REQ-02.`}}case`propose-encoding`:{let n=G(e,new Set(e.admissions.map(e=>e.construct)),t.citation);if(!n.ok)return{ok:!1,code:`admission.unresolved`,message:`Encoding "${t.name}" refused: ${n.detail}`,remediation:`Cite an admitted Requirement or staged Authority (D12).`};let r=t.fields?[...t.fields]:t.schema?qe(t.schema):[];if(r.length===0)return{ok:!1,code:`encoding.empty`,message:`An encoding must declare at least one input field.`,remediation:`Add at least one typed field to the encoding.`};let i=new Set,a=[];for(let e of r){let n=U(e.name);if(i.has(n))return{ok:!1,code:`encoding.duplicate-field`,message:`Field "${n}" is declared twice in encoding "${t.name}".`,remediation:`Give every input field a unique identifier.`};i.add(n);let r=Math.max(0,Math.floor(e.min)),o=Math.max(r,Math.floor(e.max)),s=e.kind===`choice`?e.choices&&e.choices.length>0?e.choices.map(e=>e.trim()).filter(Boolean):[`Option A`,`Option B`]:void 0;a.push({...e,name:n,label:e.label.trim()||n,min:e.kind===`choice`||e.kind===`bool`?0:r,max:e.kind===`choice`?Math.max(0,(s?.length??1)-1):e.kind===`bool`?1:o,choices:s,defaultValue:Math.max(r,Math.min(e.kind===`choice`?Math.max(0,(s?.length??1)-1):o,Math.floor(e.defaultValue??r)))})}let o={name:U(t.name),fields:a,schema:Ke(a),citation:t.citation},s=e.vectors.map(e=>({...e,request:Je(o,e.inputs)}));return{ok:!0,declaration:{...e,encoding:o,vectors:s,admissions:q(e.admissions,`Encoding.${o.name}`,t.citation),auditLog:K(e,t.op,`Proposed encoding ${o.name} (${a.length} fields)`)},message:`Admitted encoding "${o.name}" (${a.length} fields).`}}case`admit-feature`:{let n=t.feature.id.trim().toUpperCase();if(!We.test(n))return{ok:!1,code:`feature.invalid-id`,message:`Feature ID "${t.feature.id}" is invalid (expected e.g. APP-01).`,remediation:`Use an uppercase ID such as APP-01.`};if(e.features.some(e=>e.id===n)||e.refusals.some(e=>e.id===n))return{ok:!1,code:`admission.duplicate`,message:`Capability ID "${n}" is already registered.`,remediation:`Choose a distinct ID or use update-feature.`};let r=G(e,new Set(e.admissions.map(e=>e.construct)),t.feature.citation);if(!r.ok)return{ok:!1,code:`admission.unresolved`,message:`Feature "${n}" refused: ${r.detail}`,remediation:`Cite an admitted Requirement, staged Authority, or admitted construct (D12).`};let i={...t.feature,id:n,statement:t.feature.statement.trim()||`Feature ${n}`};return{ok:!0,declaration:{...e,features:[...e.features,i],admissions:q(e.admissions,`Feature.${n}`,i.citation),auditLog:K(e,t.op,`Admitted feature ${n}`)},message:`Admitted feature ${n}.`}}case`update-feature`:return e.features.find(e=>e.id===t.id)?{ok:!0,declaration:{...e,features:e.features.map(e=>e.id===t.id?{...e,...t.patch}:e),auditLog:K(e,t.op,`Updated feature ${t.id}`)},message:`Updated feature ${t.id}.`}:{ok:!1,code:`feature.not-found`,message:`Feature "${t.id}" does not exist.`,remediation:`Admit the feature first.`};case`reorder-features`:{let n=new Map(t.orderedIds.map((e,t)=>[e,t+1])),r=[...e.features].map(e=>({...e,priority:n.get(e.id)??e.priority+100})).sort((e,t)=>e.priority-t.priority||e.id.localeCompare(t.id));return{ok:!0,declaration:{...e,features:r,auditLog:K(e,t.op,`Reordered ${r.length} feature priorities`)},message:`Reordered feature evaluation priority.`}}case`remove-feature`:return e.lockedIds.includes(t.id)?{ok:!1,code:`admission.monotone`,message:`Cannot remove locked feature "${t.id}" (registers are monotone per P10).`,remediation:`Refine the feature in place via update-feature instead of removing it.`}:{ok:!0,declaration:{...e,features:e.features.filter(e=>e.id!==t.id),admissions:e.admissions.filter(e=>e.construct!==`Feature.${t.id}`),auditLog:K(e,t.op,`Removed draft feature ${t.id}`)},message:`Removed feature ${t.id}.`};case`admit-refusal`:{let n=t.refusal.id.trim().toUpperCase();if(!We.test(n))return{ok:!1,code:`refusal.invalid-id`,message:`Refusal ID "${t.refusal.id}" is invalid (expected e.g. APP-02).`,remediation:`Use an uppercase ID such as APP-02.`};if(!t.refusal.failureText.trim())return{ok:!1,code:`contract.negative`,message:`Refusal "${n}" must specify its exact refusal message (R5).`,remediation:`Provide the exact refusal sentence.`};if(e.features.some(e=>e.id===n)||e.refusals.some(e=>e.id===n))return{ok:!1,code:`admission.duplicate`,message:`ID "${n}" is already registered.`,remediation:`Use a unique ID for each refusal.`};let r=G(e,new Set(e.admissions.map(e=>e.construct)),t.refusal.citation);if(!r.ok)return{ok:!1,code:`admission.unresolved`,message:`Refusal "${n}" refused: ${r.detail}`,remediation:`Cite an admitted Requirement or staged Authority (D12).`};let i={...t.refusal,id:n,statement:t.refusal.statement.trim()||`Refuse invalid input (${n})`,failureText:t.refusal.failureText.trim(),negativeId:t.refusal.negativeId?.trim().toUpperCase()||n};return{ok:!0,declaration:{...e,refusals:[...e.refusals,i],admissions:q(e.admissions,`Refusal.${n}`,i.citation),auditLog:K(e,t.op,`Admitted refusal ${n}`)},message:`Admitted typed refusal ${n}.`}}case`update-refusal`:{let n=e.refusals.find(e=>e.id===t.id);if(!n)return{ok:!1,code:`refusal.not-found`,message:`Refusal "${t.id}" does not exist.`,remediation:`Admit the refusal first.`};let r=t.patch.failureText===void 0?n.failureText:t.patch.failureText.trim();return r?{ok:!0,declaration:{...e,refusals:e.refusals.map(e=>e.id===t.id?{...e,...t.patch,failureText:r}:e),auditLog:K(e,t.op,`Updated refusal ${t.id}`)},message:`Updated refusal ${t.id}.`}:{ok:!1,code:`contract.negative`,message:`Refusal "${t.id}" cannot have an empty refusal message.`,remediation:`Provide the exact refusal sentence (R5).`}}case`remove-refusal`:return e.lockedIds.includes(t.id)?{ok:!1,code:`admission.monotone`,message:`Cannot remove locked refusal "${t.id}" (P10).`,remediation:`Locked refusals are permanent safety guarantees.`}:{ok:!0,declaration:{...e,refusals:e.refusals.filter(e=>e.id!==t.id),admissions:e.admissions.filter(e=>e.construct!==`Refusal.${t.id}`),auditLog:K(e,t.op,`Removed draft refusal ${t.id}`)},message:`Removed refusal ${t.id}.`};case`admit-vector`:{let n=t.vector.request===void 0?Je(e.encoding,t.vector.inputs):t.vector.request,r={...t.vector,id:t.vector.id.trim()||`vec_${e.vectors.length+1}`,request:n},i=e.vectors.findIndex(e=>e.id===r.id),a=i>=0?e.vectors.map((e,t)=>t===i?r:e):[...e.vectors,r];return{ok:!0,declaration:{...e,vectors:a,auditLog:K(e,t.op,`Admitted example ${r.id} ("${r.request}" → "${r.expectedResponse}")`)},message:`Admitted acceptance example "${r.id}".`}}case`remove-vector`:return{ok:!0,declaration:{...e,vectors:e.vectors.filter(e=>e.id!==t.id),auditLog:K(e,t.op,`Removed example ${t.id}`)},message:`Removed example "${t.id}".`};case`declare-view`:{let n=new Set(e.requirements.map(e=>e.id));for(let e of t.view.elements)if(!n.has(e.requirementId))return{ok:!1,code:`view.uncited-element`,message:`View element "${e.label}" cites unknown requirement "${e.requirementId}" (REQ-D9).`,remediation:`Every UI element must trace to an admitted Requirement.`,brokenRequirementId:e.requirementId};let r=t.view.viewpoint===`interactive-app`?t.view:{...t.view,proceduralOrgan:null,authoredView:null};return{ok:!0,declaration:{...e,view:r,admissions:q(e.admissions,`View.${r.viewpoint}`,r.citation),auditLog:K(e,t.op,`Declared ${r.viewpoint} view (${r.elements.length} elements)`)},message:`Declared view "${r.title}" (${r.viewpoint}).`}}case`route-prism-weights`:{let n=G(e,new Set(e.admissions.map(e=>e.construct)),t.citation);if(!n.ok)return{ok:!1,code:`admission.unresolved`,message:`Procedural weight routing refused: ${n.detail}`,remediation:`Cite an admitted Requirement or staged Authority.`};if(t.weights.mediaType!==t.mediaType)return{ok:!1,code:`organ.mediatype-mismatch`,message:`Routed weights mediaType "${t.weights.mediaType}" does not match declared mediaType "${t.mediaType}".`,remediation:`Route weights matching the active Prism MediaType.`};let r=t.citation.kind===`req`?t.citation.requirementId:e.requirements[0]?.id??`REQ-01`,i=t.activeOrgans&&t.activeOrgans.length>0?[...t.activeOrgans]:[...Fe(t.mediaType)],a=(e.encoding?.fields??[]).map(e=>({id:`el_${e.name}`,slot:e.kind===`choice`?`choice-group`:`field-input`,label:e.label,binding:e.name,requirementId:r}));a.push({id:`el_result`,slot:`result-card`,label:e.concept.opmObjects.find(e=>e.role===`output`)?.name||Pe[t.mediaType].label,binding:`outcome`,requirementId:r});let o=t.compartmentId?.trim()||e.concept.compartmentId||`personal`,s={viewpoint:`interactive-app`,title:t.title?.trim()||e.view?.title||e.metadata.name,eyebrow:t.eyebrow?.trim()||Pe[t.mediaType].label,subtitle:t.subtitle?.trim()||e.view?.subtitle||e.concept.purpose||e.metadata.description,submitLabel:e.view?.submitLabel||`Run`,disclosure:t.disclosure===void 0?e.view?.disclosure:t.disclosure,elements:a,proceduralOrgan:{mediaType:t.mediaType,activeOrgans:i,weights:t.weights,summary:t.summary},authoredView:null,citation:t.citation};return{ok:!0,declaration:{...e,concept:{...e.concept,mediaType:t.mediaType,activeOrgans:i,compartmentId:o},view:s,admissions:q(e.admissions,`View.procedural.${t.mediaType}`,t.citation),auditLog:K(e,t.op,`Routed ${t.mediaType} weights onto ${i.length} active Studio organ(s) in "${o}" space`)},message:`Routed ${Pe[t.mediaType].label} weights cleanly (0 LLM JS).`}}case`admit-authored-view`:{let n=t.authoredView.html.trim(),r=t.authoredView.css.trim(),i=t.authoredView.js.trim();if(!n)return{ok:!1,code:`view.empty-html`,message:`Interactive app view requires non-empty HTML markup.`,remediation:`Provide the interactive app HTML content.`};if(!i)return{ok:!1,code:`view.empty-js`,message:`Interactive app view requires non-empty JavaScript logic.`,remediation:`Provide the interactive app JavaScript behavior.`};if(/<script[^>]+src=["']https?:\/\//i.test(n)||/<link[^>]+href=["']https?:\/\//i.test(n))return{ok:!1,code:`view.external-asset-refused`,message:`Authored Prism views must be 100% self-contained with zero remote script or stylesheet URLs.`,remediation:`Remove remote http(s) script/link tags and inline all styles and logic.`};let a=G(e,new Set(e.admissions.map(e=>e.construct)),t.citation);if(!a.ok)return{ok:!1,code:`admission.unresolved`,message:`Authored view refused: ${a.detail}`,remediation:`Cite an admitted Requirement or staged Authority.`};let o=t.citation.kind===`req`?t.citation.requirementId:e.requirements[0]?.id??`REQ-01`,s=(e.encoding?.fields??[]).map(e=>({id:`el_${e.name}`,slot:e.kind===`choice`?`choice-group`:`field-input`,label:e.label,binding:e.name,requirementId:o}));s.push({id:`el_result`,slot:`result-card`,label:e.concept.opmObjects.find(e=>e.role===`output`)?.name||`Interactive State`,binding:`outcome`,requirementId:o});let c={viewpoint:`interactive-app`,title:t.title?.trim()||e.view?.title||e.metadata.name,eyebrow:t.eyebrow?.trim()||e.view?.eyebrow||`Interactive Prism`,subtitle:t.subtitle?.trim()||e.view?.subtitle||e.concept.purpose||e.metadata.description,submitLabel:e.view?.submitLabel||`Run`,disclosure:t.disclosure===void 0?e.view?.disclosure:t.disclosure,elements:s,authoredView:{html:n,css:r,js:i,summary:t.authoredView.summary,authorMode:t.authoredView.authorMode},citation:t.citation};return{ok:!0,declaration:{...e,view:c,admissions:q(e.admissions,`View.interactive-app`,t.citation),auditLog:K(e,t.op,`Admitted interactive app view "${c.title}" (${n.length}B HTML · ${i.length}B JS)`)},message:`Admitted interactive app view "${c.title}".`}}case`set-theme`:return He.some(e=>e.id===t.theme.preset)?t.theme.accent&&!Ge.test(t.theme.accent)?{ok:!1,code:`design.theme`,message:`Invalid accent colour "${t.theme.accent}".`,remediation:`Use a hex colour such as #1f5e44.`}:{ok:!0,declaration:{...e,theme:t.theme,auditLog:K(e,t.op,`Set theme preset to ${t.theme.preset}`)},message:`Theme updated to ${t.theme.preset}.`}:{ok:!1,code:`design.theme`,message:`Unknown theme preset "${t.theme.preset}".`,remediation:`Choose one of: ${He.map(e=>e.id).join(`, `)}.`};case`set-capabilities`:{let n={observer:t.capabilities.observer??e.capabilities.observer,storage:t.capabilities.storage??e.capabilities.storage,browser:t.capabilities.browser??e.capabilities.browser,network:t.capabilities.network??e.capabilities.network};return{ok:!0,declaration:{...e,capabilities:n,auditLog:K(e,t.op,`Updated capability grants`)},message:`Updated prism.toml capability grants.`}}case`lock-registers`:{let n=Array.from(new Set([...e.lockedIds,...$e(e)])).sort();return{ok:!0,declaration:{...e,lockedIds:n,auditLog:K(e,t.op,`Locked ${n.length} register IDs`)},message:`Locked ${n.length} register IDs.`}}case`record-error`:{let n=tt(e,t.error.code,t.error.refusal,t.error.brokenRequirementId),r={...t.error,id:`err_${Date.now().toString(36)}_${e.errors.length+1}`,at:new Date().toISOString(),resolved:!1,suggestedRepair:n};return{ok:!0,declaration:{...e,errors:[...e.errors.slice(-19),r],auditLog:K(e,t.op,`Recorded error ${r.code}`)},message:`Recorded error ${r.code}.`}}case`resolve-error`:return{ok:!0,declaration:{...e,errors:e.errors.map(e=>e.id===t.id?{...e,resolved:!0}:e),auditLog:K(e,t.op,`Resolved error ${t.id}`)},message:`Resolved error ${t.id}.`}}}function ct(e,t){let n=J(e,{op:`batch`,ops:t});if(!n.ok)throw Error(`Starter build failed [${n.code}]: ${n.message}`);return n.declaration}function lt(e){return e===`undefined`?at(`Untitled Prism`):e===`budget-guard`?ct(ot(`Monthly Budget Guard`),[{op:`set-metadata`,name:`Monthly Budget Guard`,description:`Checks every expense against a monthly budget with proved remaining-balance math and zero/over-limit refusals.`},{op:`set-concept-profile`,purpose:`Guard monthly spending against a declared budget cap with proved balance math and zero/over-limit refusals.`,domain:`finance`,audience:`personal`,dataClassification:`none`,jurisdictions:[`none`],usesLocalAi:!1,involvesPayments:!1},{op:`admit-stakeholder`,stakeholder:{id:`STK-01`,name:`Budget Owner`,provRole:`consumer`,concern:`Verify every expense against remaining monthly budget before spending.`}},{op:`admit-opm-object`,object:{id:`OBJ-01`,name:`Monthly Budget`,kind:`nat`,states:[],role:`input`,unit:`USD`,min:1,max:1e5,defaultValue:2e3}},{op:`admit-opm-object`,object:{id:`OBJ-02`,name:`Spent So Far`,kind:`nat`,states:[],role:`stateful-asset`,unit:`USD`,min:0,max:1e5,defaultValue:850}},{op:`admit-opm-object`,object:{id:`OBJ-03`,name:`New Expense`,kind:`nat`,states:[],role:`input`,unit:`USD`,min:0,max:1e5,defaultValue:120}},{op:`admit-opm-object`,object:{id:`OBJ-04`,name:`Category`,kind:`choice`,states:[`Food`,`Home`,`Travel`,`Fun`],role:`input`,defaultValue:0}},{op:`admit-opm-object`,object:{id:`OBJ-05`,name:`Remaining Balance`,kind:`nat`,states:[`Within Budget`,`Over Budget`],role:`output`,unit:`USD`}},{op:`admit-opm-process`,process:{id:`PROC-01`,name:`Check Expense`,summary:`Validate expense and budget inputs, detect over-cap spending, and compute remaining balance.`,consumesObjectIds:[`OBJ-01`,`OBJ-02`,`OBJ-03`,`OBJ-04`],yieldsObjectIds:[`OBJ-05`],actorStakeholderIds:[`STK-01`]}},{op:`admit-requirement`,requirement:{id:`REQ-02`,statement:`Refuse zero or over-cap expenses before computing remaining budget.`,stakeholder:`Budget Owner`,origin:`constraint`,evidence:`Owner safety invariant`}},{op:`propose-encoding`,name:`ExpenseCheck`,fields:[{name:`budget`,label:`Monthly Budget`,kind:`nat`,min:1,max:1e5,unit:`USD`,defaultValue:2e3},{name:`spent`,label:`Spent So Far`,kind:`nat`,min:0,max:1e5,unit:`USD`,defaultValue:850},{name:`expense`,label:`New Expense`,kind:`nat`,min:0,max:1e5,unit:`USD`,defaultValue:120},{name:`category`,label:`Category`,kind:`choice`,min:0,max:3,choices:[`Food`,`Home`,`Travel`,`Fun`],defaultValue:0}],citation:{kind:`req`,requirementId:`REQ-01`}},{op:`admit-refusal`,refusal:{id:`APP-01`,statement:`Refuse an expense of zero.`,condition:{all:[{field:`expense`,op:`eq`,value:0}]},failureText:`Expense must be greater than zero.`,fieldHint:`expense`,negativeId:`APP-01`,citation:{kind:`req`,requirementId:`REQ-02`}}},{op:`admit-refusal`,refusal:{id:`APP-02`,statement:`Refuse a zero monthly budget.`,condition:{all:[{field:`budget`,op:`eq`,value:0}]},failureText:`Monthly budget must be greater than zero.`,fieldHint:`budget`,negativeId:`APP-02`,citation:{kind:`req`,requirementId:`REQ-02`}}},{op:`admit-feature`,feature:{id:`APP-03`,level:`build`,statement:`Flag when the new expense alone exceeds the monthly budget.`,condition:{all:[{field:`expense`,op:`gt`,value:0,rhsField:`budget`}]},outcome:{kind:`label`,code:1,label:`Over Budget`,tone:`destructive`},priority:1,citation:{kind:`req`,requirementId:`REQ-02`}}},{op:`admit-feature`,feature:{id:`APP-04`,level:`build`,statement:`Compute remaining budget after adding the new expense.`,condition:{all:[]},outcome:{kind:`formula`,label:`Remaining Budget`,unit:`USD`,expr:{op:`sub`,left:{op:`field`,field:`budget`},right:{op:`add`,left:{op:`field`,field:`spent`},right:{op:`field`,field:`expense`}}}},priority:10,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-vector`,vector:{id:`vec_within`,inputs:{budget:2e3,spent:850,expense:120,category:0},expectedResponse:`Remaining Budget: 1030 USD`,forFeatureId:`APP-04`,isRefusal:!1}},{op:`admit-vector`,vector:{id:`vec_over`,inputs:{budget:500,spent:100,expense:650,category:2},expectedResponse:`Over Budget`,forFeatureId:`APP-03`,isRefusal:!1}},{op:`admit-vector`,vector:{id:`vec_zero_expense`,inputs:{budget:2e3,spent:850,expense:0,category:0},expectedResponse:`Expense must be greater than zero.`,forFeatureId:`APP-01`,isRefusal:!0}},{op:`admit-vector`,vector:{id:`vec_zero_budget`,inputs:{budget:0,spent:100,expense:50,category:1},expectedResponse:`Monthly budget must be greater than zero.`,forFeatureId:`APP-02`,isRefusal:!0}},{op:`sync-stride-threats`},{op:`declare-view`,view:{viewpoint:`ledger-tracker`,title:`Monthly Budget Guard`,eyebrow:`Personal Finance`,subtitle:`Every remaining balance and refusal is computed by the proved model.`,submitLabel:`Check Expense`,elements:[{id:`el_budget`,slot:`field-input`,label:`Monthly Budget`,binding:`budget`,requirementId:`REQ-01`},{id:`el_spent`,slot:`field-input`,label:`Spent So Far`,binding:`spent`,requirementId:`REQ-01`},{id:`el_expense`,slot:`field-input`,label:`New Expense`,binding:`expense`,requirementId:`REQ-02`},{id:`el_category`,slot:`choice-group`,label:`Category`,binding:`category`,requirementId:`REQ-01`},{id:`el_result`,slot:`result-card`,label:`Remaining Balance`,binding:`outcome`,requirementId:`REQ-01`},{id:`el_history`,slot:`history-list`,label:`Recent Checks`,binding:`history`,requirementId:`REQ-01`}],citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`set-theme`,theme:{preset:`evergreen`}}]):e===`pricing-rules`?ct(ot(`Tiered Discount Engine`),[{op:`set-metadata`,name:`Tiered Discount Engine`,description:`Computes net order totals with proved VIP and bulk discount rules.`},{op:`set-concept-profile`,purpose:`Calculate deterministic order quotes with VIP and bulk discount tiers and zero-quantity refusals.`,domain:`enterprise-ops`,audience:`team`,dataClassification:`operational`,jurisdictions:[`none`],usesLocalAi:!1,involvesPayments:!1},{op:`admit-stakeholder`,stakeholder:{id:`STK-01`,name:`Sales Desk`,provRole:`consumer`,concern:`Produce exact, repeatable order quotes matching approved discount tiers.`}},{op:`admit-opm-object`,object:{id:`OBJ-01`,name:`Unit Price`,kind:`nat`,states:[],role:`input`,unit:`USD`,min:1,max:5e4,defaultValue:50}},{op:`admit-opm-object`,object:{id:`OBJ-02`,name:`Quantity`,kind:`nat`,states:[],role:`input`,min:0,max:1e3,defaultValue:12}},{op:`admit-opm-object`,object:{id:`OBJ-03`,name:`Customer Tier`,kind:`choice`,states:[`Standard`,`VIP`],role:`input`,defaultValue:0}},{op:`admit-opm-object`,object:{id:`OBJ-04`,name:`Quoted Total`,kind:`nat`,states:[`Standard`,`Bulk`,`VIP`],role:`output`,unit:`USD`}},{op:`admit-opm-process`,process:{id:`PROC-01`,name:`Calculate Quote`,summary:`Apply VIP or bulk discounts and compute net order total.`,consumesObjectIds:[`OBJ-01`,`OBJ-02`,`OBJ-03`],yieldsObjectIds:[`OBJ-04`],actorStakeholderIds:[`STK-01`]}},{op:`admit-requirement`,requirement:{id:`REQ-02`,statement:`Apply a 20% discount to VIP orders and 10% to bulk orders of 10 or more units.`,stakeholder:`Sales Desk`,origin:`identity`,evidence:`Pricing policy specification`}},{op:`propose-encoding`,name:`OrderQuote`,fields:[{name:`unitPrice`,label:`Unit Price`,kind:`nat`,min:1,max:5e4,unit:`USD`,defaultValue:50},{name:`quantity`,label:`Quantity`,kind:`nat`,min:0,max:1e3,defaultValue:12},{name:`tier`,label:`Customer Tier`,kind:`choice`,min:0,max:1,choices:[`Standard`,`VIP`],defaultValue:0}],citation:{kind:`req`,requirementId:`REQ-01`}},{op:`admit-refusal`,refusal:{id:`APP-01`,statement:`Refuse zero quantity orders.`,condition:{all:[{field:`quantity`,op:`eq`,value:0}]},failureText:`Quantity must be at least 1.`,fieldHint:`quantity`,negativeId:`APP-01`,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-feature`,feature:{id:`APP-02`,level:`build`,statement:`VIP orders receive a 20% discount off gross subtotal.`,condition:{all:[{field:`tier`,op:`eq`,value:1}]},outcome:{kind:`formula`,label:`VIP Net Total`,unit:`USD`,expr:{op:`pct`,left:{op:`mul`,left:{op:`field`,field:`unitPrice`},right:{op:`field`,field:`quantity`}},right:{op:`const`,value:80}}},priority:1,citation:{kind:`req`,requirementId:`REQ-02`}}},{op:`admit-feature`,feature:{id:`APP-03`,level:`build`,statement:`Standard bulk orders of 10 or more units receive a 10% discount.`,condition:{all:[{field:`quantity`,op:`gte`,value:10}]},outcome:{kind:`formula`,label:`Bulk Net Total`,unit:`USD`,expr:{op:`pct`,left:{op:`mul`,left:{op:`field`,field:`unitPrice`},right:{op:`field`,field:`quantity`}},right:{op:`const`,value:90}}},priority:2,citation:{kind:`req`,requirementId:`REQ-02`}}},{op:`admit-feature`,feature:{id:`APP-04`,level:`build`,statement:`Standard small orders pay the full subtotal.`,condition:{all:[]},outcome:{kind:`formula`,label:`Standard Total`,unit:`USD`,expr:{op:`mul`,left:{op:`field`,field:`unitPrice`},right:{op:`field`,field:`quantity`}}},priority:3,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-vector`,vector:{id:`vec_vip`,inputs:{unitPrice:50,quantity:4,tier:1},expectedResponse:`VIP Net Total: 160 USD`,forFeatureId:`APP-02`,isRefusal:!1}},{op:`admit-vector`,vector:{id:`vec_bulk`,inputs:{unitPrice:50,quantity:10,tier:0},expectedResponse:`Bulk Net Total: 450 USD`,forFeatureId:`APP-03`,isRefusal:!1}},{op:`admit-vector`,vector:{id:`vec_zero_qty`,inputs:{unitPrice:50,quantity:0,tier:0},expectedResponse:`Quantity must be at least 1.`,forFeatureId:`APP-01`,isRefusal:!0}},{op:`sync-stride-threats`},{op:`declare-view`,view:{viewpoint:`calculator`,title:`Tiered Discount Engine`,eyebrow:`Pricing Calculator`,subtitle:`Exact net totals verified by the model.`,submitLabel:`Calculate Quote`,elements:[{id:`el_unit`,slot:`field-input`,label:`Unit Price`,binding:`unitPrice`,requirementId:`REQ-01`},{id:`el_qty`,slot:`field-input`,label:`Quantity`,binding:`quantity`,requirementId:`REQ-02`},{id:`el_tier`,slot:`choice-group`,label:`Customer Tier`,binding:`tier`,requirementId:`REQ-02`},{id:`el_result`,slot:`result-card`,label:`Quoted Total`,binding:`outcome`,requirementId:`REQ-01`}],citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`set-theme`,theme:{preset:`paper`}}]):e===`eligibility-gate`?ct(ot(`Access & Plan Gate`),[{op:`set-metadata`,name:`Access & Plan Gate`,description:`Classifies membership applications into Approved, Manual Review, or Denied.`},{op:`set-concept-profile`,purpose:`Classify membership applications deterministically by age policy and trust score.`,domain:`enterprise-ops`,audience:`team`,dataClassification:`operational`,jurisdictions:[`none`],usesLocalAi:!1,involvesPayments:!1},{op:`admit-stakeholder`,stakeholder:{id:`STK-01`,name:`Policy Reviewer`,provRole:`consumer`,concern:`Enforce age threshold and trust score bands consistently without ad-hoc exceptions.`}},{op:`admit-opm-object`,object:{id:`OBJ-01`,name:`Applicant Age`,kind:`nat`,states:[],role:`input`,unit:`yrs`,min:0,max:120,defaultValue:26}},{op:`admit-opm-object`,object:{id:`OBJ-02`,name:`Trust Score`,kind:`nat`,states:[],role:`input`,min:0,max:100,defaultValue:82}},{op:`admit-opm-object`,object:{id:`OBJ-03`,name:`Requested Plan`,kind:`choice`,states:[`Starter`,`Pro`,`Enterprise`],role:`input`,defaultValue:1}},{op:`admit-opm-object`,object:{id:`OBJ-04`,name:`Verdict`,kind:`choice`,states:[`Approved`,`Manual Review`,`Denied`],role:`output`}},{op:`admit-opm-process`,process:{id:`PROC-01`,name:`Evaluate Application`,summary:`Refuse underage applicants and classify remaining applications by trust score.`,consumesObjectIds:[`OBJ-01`,`OBJ-02`,`OBJ-03`],yieldsObjectIds:[`OBJ-04`],actorStakeholderIds:[`STK-01`]}},{op:`admit-requirement`,requirement:{id:`REQ-02`,statement:`Refuse applicants under 18 years old.`,stakeholder:`Policy Reviewer`,origin:`constraint`,evidence:`Minimum age policy`}},{op:`propose-encoding`,name:`Applicant`,fields:[{name:`age`,label:`Applicant Age`,kind:`nat`,min:0,max:120,unit:`yrs`,defaultValue:26},{name:`score`,label:`Trust Score`,kind:`nat`,min:0,max:100,defaultValue:82},{name:`plan`,label:`Requested Plan`,kind:`choice`,min:0,max:2,choices:[`Starter`,`Pro`,`Enterprise`],defaultValue:1}],citation:{kind:`req`,requirementId:`REQ-01`}},{op:`admit-refusal`,refusal:{id:`APP-01`,statement:`Refuse applicants younger than 18.`,condition:{all:[{field:`age`,op:`lt`,value:18}]},failureText:`Applicant must be at least 18 years old.`,fieldHint:`age`,negativeId:`APP-01`,citation:{kind:`req`,requirementId:`REQ-02`}}},{op:`admit-feature`,feature:{id:`APP-02`,level:`build`,statement:`Approve applicants with trust score 75 or higher.`,condition:{all:[{field:`score`,op:`gte`,value:75}]},outcome:{kind:`label`,code:1,label:`Approved`,tone:`success`},priority:1,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-feature`,feature:{id:`APP-03`,level:`build`,statement:`Route applicants with trust score 50–74 to manual review.`,condition:{all:[{field:`score`,op:`gte`,value:50}]},outcome:{kind:`label`,code:2,label:`Manual Review`,tone:`warning`},priority:2,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-feature`,feature:{id:`APP-04`,level:`build`,statement:`Deny applicants with trust score below 50.`,condition:{all:[]},outcome:{kind:`label`,code:3,label:`Denied`,tone:`destructive`},priority:3,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-vector`,vector:{id:`vec_approved`,inputs:{age:26,score:82,plan:1},expectedResponse:`Approved`,forFeatureId:`APP-02`,isRefusal:!1}},{op:`admit-vector`,vector:{id:`vec_underage`,inputs:{age:16,score:90,plan:0},expectedResponse:`Applicant must be at least 18 years old.`,forFeatureId:`APP-01`,isRefusal:!0}},{op:`sync-stride-threats`},{op:`declare-view`,view:{viewpoint:`decision-form`,title:`Access & Plan Gate`,eyebrow:`Policy Gate`,subtitle:`Deterministic eligibility verdicts backed by proved rules.`,submitLabel:`Evaluate Application`,elements:[{id:`el_age`,slot:`field-input`,label:`Applicant Age`,binding:`age`,requirementId:`REQ-02`},{id:`el_score`,slot:`field-input`,label:`Trust Score`,binding:`score`,requirementId:`REQ-01`},{id:`el_plan`,slot:`choice-group`,label:`Requested Plan`,binding:`plan`,requirementId:`REQ-01`},{id:`el_result`,slot:`result-card`,label:`Verdict`,binding:`outcome`,requirementId:`REQ-01`}],citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`set-theme`,theme:{preset:`midnight`}}]):e===`split-calc`?ct(ot(`Bill & Tip Splitter`),[{op:`set-metadata`,name:`Bill & Tip Splitter`,description:`Splits a bill with tip evenly across diners, refusing zero diners or a zero bill.`},{op:`set-concept-profile`,purpose:`Split a restaurant bill plus tip evenly per diner with zero-diner and zero-bill safety refusals.`,domain:`general`,audience:`personal`,dataClassification:`none`,jurisdictions:[`none`],usesLocalAi:!1,involvesPayments:!1},{op:`admit-stakeholder`,stakeholder:{id:`STK-01`,name:`Diner Group`,provRole:`consumer`,concern:`Compute a fair per-person share with tip and clear validation errors.`}},{op:`admit-opm-object`,object:{id:`OBJ-01`,name:`Bill Amount`,kind:`nat`,states:[],role:`input`,unit:`USD`,min:0,max:1e5,defaultValue:120}},{op:`admit-opm-object`,object:{id:`OBJ-02`,name:`Tip Percent`,kind:`nat`,states:[],role:`input`,unit:`%`,min:0,max:100,defaultValue:20}},{op:`admit-opm-object`,object:{id:`OBJ-03`,name:`Diners`,kind:`nat`,states:[],role:`input`,min:0,max:50,defaultValue:4}},{op:`admit-opm-object`,object:{id:`OBJ-04`,name:`Per Person Share`,kind:`nat`,states:[],role:`output`,unit:`USD`}},{op:`admit-opm-process`,process:{id:`PROC-01`,name:`Split Bill`,summary:`Add tip percentage to bill and divide evenly across diners.`,consumesObjectIds:[`OBJ-01`,`OBJ-02`,`OBJ-03`],yieldsObjectIds:[`OBJ-04`],actorStakeholderIds:[`STK-01`]}},{op:`propose-encoding`,name:`SplitRequest`,fields:[{name:`bill`,label:`Bill Amount`,kind:`nat`,min:0,max:1e5,unit:`USD`,defaultValue:120},{name:`tipPct`,label:`Tip Percent`,kind:`nat`,min:0,max:100,unit:`%`,defaultValue:20},{name:`diners`,label:`Diners`,kind:`nat`,min:0,max:50,defaultValue:4}],citation:{kind:`req`,requirementId:`REQ-01`}},{op:`admit-refusal`,refusal:{id:`APP-01`,statement:`Refuse zero diners.`,condition:{all:[{field:`diners`,op:`eq`,value:0}]},failureText:`Diners must be at least 1.`,fieldHint:`diners`,negativeId:`APP-01`,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-refusal`,refusal:{id:`APP-02`,statement:`Refuse a zero bill.`,condition:{all:[{field:`bill`,op:`eq`,value:0}]},failureText:`Bill amount must be greater than zero.`,fieldHint:`bill`,negativeId:`APP-02`,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-feature`,feature:{id:`APP-03`,level:`build`,statement:`Compute each diner share including tip.`,condition:{all:[]},outcome:{kind:`formula`,label:`Per Person`,unit:`USD`,expr:{op:`div`,left:{op:`add`,left:{op:`field`,field:`bill`},right:{op:`pct`,left:{op:`field`,field:`bill`},right:{op:`field`,field:`tipPct`}}},right:{op:`field`,field:`diners`}}},priority:1,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-vector`,vector:{id:`vec_split_4`,inputs:{bill:120,tipPct:20,diners:4},expectedResponse:`Per Person: 36 USD`,forFeatureId:`APP-03`,isRefusal:!1}},{op:`admit-vector`,vector:{id:`vec_zero_diners`,inputs:{bill:120,tipPct:20,diners:0},expectedResponse:`Diners must be at least 1.`,forFeatureId:`APP-01`,isRefusal:!0}},{op:`admit-vector`,vector:{id:`vec_zero_bill`,inputs:{bill:0,tipPct:15,diners:2},expectedResponse:`Bill amount must be greater than zero.`,forFeatureId:`APP-02`,isRefusal:!0}},{op:`sync-stride-threats`},{op:`declare-view`,view:{viewpoint:`calculator`,title:`Bill & Tip Splitter`,eyebrow:`Table Split`,subtitle:`Clear per-person totals with zero-diner safety proved by the model.`,submitLabel:`Split Bill`,elements:[{id:`el_bill`,slot:`field-input`,label:`Bill Amount`,binding:`bill`,requirementId:`REQ-01`},{id:`el_tip`,slot:`field-input`,label:`Tip Percent`,binding:`tipPct`,requirementId:`REQ-01`},{id:`el_diners`,slot:`field-input`,label:`Diners`,binding:`diners`,requirementId:`REQ-01`},{id:`el_result`,slot:`result-card`,label:`Per Person Share`,binding:`outcome`,requirementId:`REQ-01`}],citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`set-theme`,theme:{preset:`terracotta`}}]):ct(ot(`Minimal Value Guard`),[{op:`set-concept-profile`,purpose:`Validate a positive numeric value and refuse zero inputs.`,domain:`general`,audience:`personal`,dataClassification:`none`,jurisdictions:[`none`],usesLocalAi:!1,involvesPayments:!1},{op:`admit-stakeholder`,stakeholder:{id:`STK-01`,name:`Creator`,provRole:`consumer`,concern:`Validate positive input values.`}},{op:`admit-opm-object`,object:{id:`OBJ-01`,name:`Value`,kind:`nat`,states:[],role:`input`,min:0,max:1e4,defaultValue:10}},{op:`admit-opm-object`,object:{id:`OBJ-02`,name:`Accepted Value`,kind:`nat`,states:[],role:`output`}},{op:`admit-opm-process`,process:{id:`PROC-01`,name:`Validate Value`,summary:`Accept positive values and refuse zero.`,consumesObjectIds:[`OBJ-01`],yieldsObjectIds:[`OBJ-02`],actorStakeholderIds:[`STK-01`]}},{op:`propose-encoding`,name:`Input`,fields:[{name:`amount`,label:`Value`,kind:`nat`,min:0,max:1e4,defaultValue:10}],citation:{kind:`req`,requirementId:`REQ-01`}},{op:`admit-refusal`,refusal:{id:`APP-01`,statement:`Refuse zero value.`,condition:{all:[{field:`amount`,op:`eq`,value:0}]},failureText:`Value must be greater than zero.`,fieldHint:`amount`,negativeId:`APP-01`,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-feature`,feature:{id:`APP-02`,level:`build`,statement:`Return the accepted value.`,condition:{all:[]},outcome:{kind:`formula`,label:`Accepted`,expr:{op:`field`,field:`amount`}},priority:1,citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`admit-vector`,vector:{id:`vec_ok`,inputs:{amount:10},expectedResponse:`Accepted: 10`,forFeatureId:`APP-02`,isRefusal:!1}},{op:`admit-vector`,vector:{id:`vec_zero`,inputs:{amount:0},expectedResponse:`Value must be greater than zero.`,forFeatureId:`APP-01`,isRefusal:!0}},{op:`sync-stride-threats`},{op:`declare-view`,view:{viewpoint:`decision-form`,title:`Minimal Value Guard`,eyebrow:`Verified Prism`,subtitle:`Every answer is computed deterministically by the declared model.`,submitLabel:`Evaluate`,elements:[{id:`el_amount`,slot:`field-input`,label:`Value`,binding:`amount`,requirementId:`REQ-01`},{id:`el_result`,slot:`result-card`,label:`Answer`,binding:`outcome`,requirementId:`REQ-01`}],citation:{kind:`req`,requirementId:`REQ-01`}}},{op:`set-theme`,theme:{preset:`evergreen`}}])}var ut=e({deriveTrustBoundaries:()=>ht,evaluateDesignAccessibility:()=>mt,evaluateVerdantRouting:()=>bt,isPrismSynthesizable:()=>vt,wcagContrastRatio:()=>pt});function dt(e){let t=e.trim().replace(/^#/,``);return/^[0-9a-f]{3}$/i.test(t)?[Number.parseInt(t[0]+t[0],16),Number.parseInt(t[1]+t[1],16),Number.parseInt(t[2]+t[2],16)]:/^[0-9a-f]{6}$/i.test(t)?[Number.parseInt(t.slice(0,2),16),Number.parseInt(t.slice(2,4),16),Number.parseInt(t.slice(4,6),16)]:null}function ft(e){let t=e.map(e=>{let t=e/255;return t<=.03928?t/12.92:((t+.055)/1.055)**2.4});return .2126*t[0]+.7152*t[1]+.0722*t[2]}function pt(e,t){let n=dt(e),r=dt(t);if(!n||!r)return 1;let i=ft(n),a=ft(r),o=Math.max(i,a),s=Math.min(i,a);return(o+.05)/(s+.05)}function mt(e){let t=He.find(t=>t.id===e.theme.preset)??He[0],n=t.swatches[0],r=e.theme.accent??t.swatches[1],i=pt(n,r),a=i>=4.5,o=e.view!==null,s=e.encoding?.fields??[],c=new Set((e.view?.elements??[]).map(e=>e.binding)),l=o&&s.length>0&&s.every(e=>c.has(e.name)),u=new Set(e.requirements.map(e=>e.id)),d=o&&(e.view?.elements.length??0)>0&&(e.view?.elements.every(e=>u.has(e.requirementId))??!1),f=e.refusals.every(e=>e.failureText.trim().length>0);return[{id:`wcag-contrast`,label:`WCAG AA Contrast Ratio (≥ 4.5:1)`,wcagRef:`WCAG 2.2 SC 1.4.3`,passed:a,detail:`${i.toFixed(2)}:1 between ${n} surface and ${r} primary ink/accent.`},{id:`wcag-labels`,label:`All System Inputs Bound & Labeled`,wcagRef:`WCAG 2.2 SC 1.3.1 / 3.3.2`,passed:l,detail:l?`All ${s.length} encoded input field(s) have labeled view controls.`:`Synthesize or bind every System input field to a labeled UI control.`},{id:`req-d9-trace`,label:`Requirement-to-Interface Traceability`,wcagRef:`ISO 42010`,passed:d,detail:d?`All ${e.view?.elements.length??0} UI element(s) trace to admitted requirements.`:`Every UI element must cite an admitted Requirement.`},{id:`wcag-refusals`,label:`Explicit Plain-Text Refusal Messages`,wcagRef:`WCAG 2.2 SC 1.4.1 / 3.3.1`,passed:f,detail:e.refusals.length>0?`${e.refusals.length} typed refusal(s) convey errors in explicit text (never color alone).`:`No refusals declared yet (valid refusals render explicit inline & alert text).`}]}function ht(e){return[{id:`TB-INPUT`,name:`User Input -> Verified Guest`,kind:`input`,active:(e.encoding?.fields.length??0)>0||e.concept.opmObjects.some(e=>e.role===`input`),summary:`All user inputs cross a strict typed validation boundary into total deterministic rules.`},{id:`TB-SANDBOX`,name:`Isolated View Sandbox`,kind:`sandbox`,active:!0,summary:`Interface renders inside an isolated zero-origin sandbox with zero business logic in page scripts.`},{id:`TB-STORAGE`,name:`Scoped Local Storage`,kind:`storage`,active:e.capabilities.storage,summary:e.capabilities.storage?`Local browser storage enabled (scoped strictly to this Prism).`:`Disabled (ephemeral in-memory evaluation only).`},{id:`TB-NETWORK`,name:`Outbound Internet Access`,kind:`network`,active:e.capabilities.network,summary:e.capabilities.network?`Explicitly granted — requires spoofing & data-transfer review.`:`Denied by default (100% offline execution).`},{id:`TB-AI`,name:`On-Device AI Assistance`,kind:`ai-stream`,active:e.concept.usesLocalAi,summary:e.concept.usesLocalAi?`Uses on-device AI assistance; all enforceable rules remain strictly proved.`:`Not used — purely deterministic model.`}]}function Y(e,t){return e.concept.jurisdictions.some(e=>t.includes(e))}function X(e,t){return e.settledObligations[t]?.status===`settled`}function gt(e,t){return e.requirements.some(e=>e.id===t)?`REQ-${String(e.requirements.length+1).padStart(2,`0`)}`:t}var _t=[{authority:{id:`EU-REG-2016-679`,name:`GDPR (EU 2016/679)`,edition:`2016`,statement:`Data minimization, lawful basis, purpose limitation, and data-subject transparency.`},tier:`layered`,facet:`privacy`,evaluateTrigger:e=>{let t=e.concept.dataClassification===`personal`||e.concept.dataClassification===`sensitive-regulated`,n=Y(e,[`eu`,`global`]);return t&&n?{applicable:!0,triggeredBy:[`dataClassification=${e.concept.dataClassification}`,`jurisdiction=EU/Global`],reason:`Processes personal or regulated data for users in EU/Global jurisdictions.`}:{applicable:!1,exclusionRationale:t?`Excluded: EU/Global jurisdiction is not selected in the Conceptual Model.`:`Excluded: data classification is "${e.concept.dataClassification??`unset`}" (no personal data processed).`}},buildObligations:e=>{let t={id:`EU-REG-2016-679`,name:`GDPR (EU 2016/679)`,edition:`2016`,statement:`Data minimization, lawful basis, purpose limitation, and data-subject transparency.`},n=gt(e,`REQ-GDPR-01`),r=X(e,`GDPR-MINIMIZATION`),i=X(e,`GDPR-DISCLOSURE`)||!!(e.view?.disclosure&&e.view.disclosure.toLowerCase().includes(`local`));return[{id:`GDPR-MINIMIZATION`,title:`Admit Data Minimization & Local-Processing Constraint`,detail:`Register a constraint requirement documenting minimal input fields and local-only evaluation.`,settled:r,autoSatisfied:!1,evidence:e.settledObligations[`GDPR-MINIMIZATION`]?.evidence,suggestedOp:{op:`settle-standard-obligation`,obligationId:`GDPR-MINIMIZATION`,authority:t,evidence:`Registered ${n} restricting data processing to declared fields with client-only execution.`,linkedId:n,followUpOps:[{op:`admit-requirement`,requirement:{id:n,statement:`Process only declared input fields strictly on-device with zero external data transfer.`,stakeholder:`Data Subject (EU)`,origin:`constraint`,evidence:`EU-REG-2016-679 Art. 5(1)(c) data minimization`}}]}},{id:`GDPR-DISCLOSURE`,title:`Attach Privacy Notice Disclosure to View`,detail:`Display a clear data-handling disclosure in the compiled Prism view footer.`,settled:i,autoSatisfied:!X(e,`GDPR-DISCLOSURE`)&&i,evidence:e.settledObligations[`GDPR-DISCLOSURE`]?.evidence??(i?`View disclosure text states local processing.`:void 0),suggestedOp:e.view?{op:`settle-standard-obligation`,obligationId:`GDPR-DISCLOSURE`,authority:t,evidence:`Attached GDPR Art. 13 on-device privacy disclosure to compiled View.`,followUpOps:[{op:`declare-view`,view:{...e.view,disclosure:`Privacy Notice (GDPR): Inputs are evaluated locally on your device by a verified WASM model and are not transmitted to external servers.`}}]}:{op:`settle-standard-obligation`,obligationId:`GDPR-DISCLOSURE`,authority:t,evidence:`Recorded GDPR Art. 13 disclosure requirement for View synthesis.`}}]}},{authority:{id:`US-CFR-16-312-2026`,name:`COPPA Rule (16 CFR Part 312)`,edition:`2026`,statement:`Child data collection limits, notice, and verifiable parental consent.`},tier:`layered`,facet:`child-safety`,evaluateTrigger:e=>{let t=e.concept.audience===`includes-minors`,n=Y(e,[`us`,`global`]);return t&&n?{applicable:!0,triggeredBy:[`audience=includes-minors`,`jurisdiction=US/Global`],reason:`Audience includes minors within US/Global jurisdiction.`}:{applicable:!1,exclusionRationale:t?`Excluded: US/Global jurisdiction is not selected.`:`Excluded: audience is "${e.concept.audience??`unset`}" (not directed to minors).`}},buildObligations:e=>{let t={id:`US-CFR-16-312-2026`,name:`COPPA Rule (16 CFR Part 312)`,edition:`2026`,statement:`Child data collection limits, notice, and verifiable parental consent.`},n=gt(e,`REQ-COPPA-01`),r=!e.capabilities.network;return[{id:`COPPA-ZERO-COLLECTION`,title:`Enforce Zero Remote Child Data Collection`,detail:`Keep outbound network denied and admit a COPPA constraint requirement prohibiting remote PII collection.`,settled:X(e,`COPPA-ZERO-COLLECTION`)&&r,autoSatisfied:!1,evidence:e.settledObligations[`COPPA-ZERO-COLLECTION`]?.evidence,suggestedOp:{op:`settle-standard-obligation`,obligationId:`COPPA-ZERO-COLLECTION`,authority:t,evidence:`Network denied and ${n} admitted under 16 CFR 312.`,linkedId:n,followUpOps:[{op:`set-capabilities`,capabilities:{network:!1}},{op:`admit-requirement`,requirement:{id:n,statement:`Prohibit remote collection or transmission of personal information from minors.`,stakeholder:`Parent / Guardian`,origin:`constraint`,evidence:`US-CFR-16-312-2026 COPPA compliance boundary`}}]}}]}},{authority:{id:`ICO-AADC-STANDARDS`,name:`UK Children's Code (ICO AADC)`,edition:`2021`,statement:`High-privacy defaults, data minimization, and age-appropriate transparency for minors.`},tier:`layered`,facet:`child-safety`,evaluateTrigger:e=>{let t=e.concept.audience===`includes-minors`,n=Y(e,[`uk`,`global`]);return t&&n?{applicable:!0,triggeredBy:[`audience=includes-minors`,`jurisdiction=UK/Global`],reason:`Audience includes minors within UK/Global jurisdiction.`}:{applicable:!1,exclusionRationale:t?`Excluded: UK/Global jurisdiction is not selected.`:`Excluded: audience does not include minors.`}},buildObligations:e=>{let t={id:`ICO-AADC-STANDARDS`,name:`UK Children's Code (ICO AADC)`,edition:`2021`,statement:`High-privacy defaults, data minimization, and age-appropriate transparency for minors.`},n=!e.capabilities.network&&!e.capabilities.storage;return[{id:`AADC-HIGH-PRIVACY`,title:`High-Privacy Default Posture`,detail:`Keep network and persistent storage off by default unless explicitly justified.`,settled:X(e,`AADC-HIGH-PRIVACY`)||n,autoSatisfied:!X(e,`AADC-HIGH-PRIVACY`)&&n,evidence:e.settledObligations[`AADC-HIGH-PRIVACY`]?.evidence??(n?`Satisfied structurally: network and storage are denied by default.`:void 0),suggestedOp:{op:`settle-standard-obligation`,obligationId:`AADC-HIGH-PRIVACY`,authority:t,evidence:`Set network=false and storage=false for high-privacy default.`,followUpOps:[{op:`set-capabilities`,capabilities:{network:!1,storage:!1}}]}}]}},{authority:{id:`EU-REG-2024-1689`,name:`EU AI Act (EU 2024/1689)`,edition:`2024`,statement:`AI system transparency, human oversight, and deterministic safety boundaries.`},tier:`layered`,facet:`ai-governance`,evaluateTrigger:e=>{let t=e.concept.usesLocalAi,n=Y(e,[`eu`,`global`]);return t&&n?{applicable:!0,triggeredBy:[`usesLocalAi=true`,`jurisdiction=EU/Global`],reason:`Uses local AI inference for users in EU/Global jurisdictions.`}:{applicable:!1,exclusionRationale:t?`Excluded: EU/Global jurisdiction is not selected.`:`Excluded: Prism does not use AI inference (pure deterministic rules).`}},buildObligations:e=>{let t={id:`EU-REG-2024-1689`,name:`EU AI Act (EU 2024/1689)`,edition:`2024`,statement:`AI system transparency, human oversight, and deterministic safety boundaries.`},n=gt(e,`REQ-AI-01`);return[{id:`EU-AI-TRANSPARENCY`,title:`AI Transparency & Proved Guardrail Boundary`,detail:`Document AI assistance clearly and guarantee mathematically proved rules enforce final safety bounds.`,settled:X(e,`EU-AI-TRANSPARENCY`),autoSatisfied:!1,evidence:e.settledObligations[`EU-AI-TRANSPARENCY`]?.evidence,suggestedOp:{op:`settle-standard-obligation`,obligationId:`EU-AI-TRANSPARENCY`,authority:t,evidence:`Admitted ${n} enforcing EU AI Act Art. 50 transparency & deterministic boundary.`,linkedId:n,followUpOps:[{op:`admit-requirement`,requirement:{id:n,statement:`Disclose local AI assistance clearly while keeping all enforceable decisions inside proved rules.`,stakeholder:`Deployer / End User`,origin:`constraint`,evidence:`EU-REG-2024-1689 transparency & human oversight`}},...e.view?[{op:`declare-view`,view:{...e.view,disclosure:`AI Transparency Notice (EU AI Act): Optional local AI assistance is bounded by proved deterministic rules.`}}]:[]]}}]}},{authority:{id:`NIST-AI-RMF-PLAYBOOK`,name:`NIST AI RMF 1.0`,edition:`1.0`,statement:`Govern, Map, Measure, and Manage AI risk with deterministic verification boundaries.`},tier:`layered`,facet:`ai-governance`,evaluateTrigger:e=>e.concept.usesLocalAi?{applicable:!0,triggeredBy:[`usesLocalAi=true`],reason:`Local AI model stream is enabled in the Conceptual Model.`}:{applicable:!1,exclusionRationale:`Excluded: usesLocalAi is false (deterministic rule evaluation only).`},buildObligations:e=>[{id:`NIST-AI-RMF-BOUNDARY`,title:`Map & Manage Deterministic Fallback`,detail:`Confirm that all critical outputs and refusals are governed by mathematically proved rules rather than probabilistic generation.`,settled:X(e,`NIST-AI-RMF-BOUNDARY`),autoSatisfied:!1,evidence:e.settledObligations[`NIST-AI-RMF-BOUNDARY`]?.evidence,suggestedOp:{op:`settle-standard-obligation`,obligationId:`NIST-AI-RMF-BOUNDARY`,authority:{id:`NIST-AI-RMF-PLAYBOOK`,name:`NIST AI RMF 1.0`,edition:`1.0`,statement:`Govern, Map, Measure, and Manage AI risk with deterministic verification boundaries.`},evidence:`Confirmed all normative verdicts & refusals compile to mathematically proved rules.`}}]},{authority:{id:`EU-REG-2024-2847`,name:`EU Cyber Resilience Act (CRA)`,edition:`2024`,statement:`Security-by-default digital products, vulnerability handling, and reproducible integrity.`},tier:`layered`,facet:`compliance`,evaluateTrigger:e=>{let t=e.concept.audience===`public-adults`||e.concept.audience===`includes-minors`,n=Y(e,[`eu`,`global`]);return t&&n?{applicable:!0,triggeredBy:[`audience=${e.concept.audience}`,`jurisdiction=EU/Global`],reason:`Publicly distributed digital product targeting EU/Global users.`}:{applicable:!1,exclusionRationale:t?`Excluded: EU/Global jurisdiction is not selected.`:`Excluded: audience is "${e.concept.audience??`unset`}" (internal/personal use, not public market).`}},buildObligations:e=>{let t={id:`EU-REG-2024-2847`,name:`EU Cyber Resilience Act (CRA)`,edition:`2024`,statement:`Security-by-default digital products, vulnerability handling, and reproducible integrity.`},n=e.security.threats.length>0&&e.security.threats.every(e=>e.status!==`open`),r=X(e,`CRA-SECURE-DEFAULT`)||n&&!e.capabilities.network;return[{id:`CRA-SECURE-DEFAULT`,title:`Secure-by-Default Posture & Settled Threat Model`,detail:`All STRIDE threats settled and sealed into a BLAKE3-verified .holo archive.`,settled:r,autoSatisfied:!X(e,`CRA-SECURE-DEFAULT`)&&r,evidence:e.settledObligations[`CRA-SECURE-DEFAULT`]?.evidence??(r?`All STRIDE threats settled with deny-by-default network isolation.`:void 0),suggestedOp:{op:`settle-standard-obligation`,obligationId:`CRA-SECURE-DEFAULT`,authority:t,evidence:`Verified secure-by-default capabilities and BLAKE3 .holo provenance.`}}]}},{authority:{id:`EU-DIR-2019-770`,name:`EU Digital Content Directive`,edition:`2019`,statement:`Objective & subjective conformity of supplied digital content and services.`},tier:`layered`,facet:`compliance`,evaluateTrigger:e=>{let t=e.concept.audience===`public-adults`||e.concept.audience===`includes-minors`,n=Y(e,[`eu`,`global`]);return t&&n?{applicable:!0,triggeredBy:[`audience=${e.concept.audience}`,`jurisdiction=EU/Global`],reason:`Public digital content supplied to EU/Global consumers.`}:{applicable:!1,exclusionRationale:`Excluded: not a public consumer digital service in EU/Global jurisdiction.`}},buildObligations:e=>{let t=et(e),n=t.vectorsTotal>=2&&t.vectorsPassed===t.vectorsTotal;return[{id:`DCD-CONFORMITY-VECTORS`,title:`Executable Conformity Examples`,detail:`All declared acceptance vectors pass against the compiled model (auto-verified).`,settled:n,autoSatisfied:n,evidence:n?`${t.vectorsPassed}/${t.vectorsTotal} acceptance vectors verified.`:void 0}]}},{authority:{id:`EU-DIR-2015-2366`,name:`PSD2 Payment Services Directive`,edition:`2015`,statement:`Payment validation, explicit amount/payer guardrails, and refusal of invalid transactions.`},tier:`layered`,facet:`compliance`,evaluateTrigger:e=>e.concept.involvesPayments?{applicable:!0,triggeredBy:[`involvesPayments=true`],reason:`Conceptual Model declares payment or monetary settlement flows.`}:{applicable:!1,exclusionRationale:`Excluded: involvesPayments is false.`},buildObligations:e=>{let t={id:`EU-DIR-2015-2366`,name:`PSD2 Payment Services Directive`,edition:`2015`,statement:`Payment validation, explicit amount/payer guardrails, and refusal of invalid transactions.`},n=e.refusals.length>0,r=X(e,`PSD2-REFUSAL-GUARD`),i=gt(e,`REQ-PAY-01`);return[{id:`PSD2-REFUSAL-GUARD`,title:`Payment Boundary Validation & Explicit Refusal`,detail:`Admit payment validation constraint and ensure at least one typed refusal guards invalid payment amounts.`,settled:r&&n,autoSatisfied:!1,evidence:e.settledObligations[`PSD2-REFUSAL-GUARD`]?.evidence,suggestedOp:{op:`settle-standard-obligation`,obligationId:`PSD2-REFUSAL-GUARD`,authority:t,evidence:`Registered ${i} for deterministic payment input refusal guard.`,linkedId:i,followUpOps:[{op:`admit-requirement`,requirement:{id:i,statement:`Reject zero, malformed, or out-of-policy payment requests with an explicit typed refusal.`,stakeholder:`Payment Service User`,origin:`constraint`,evidence:`EU-DIR-2015-2366 payment integrity guardrail`}}]}}]}},{authority:{id:`ETSI-EN-301-549-3.2.1`,name:`EN 301 549 Accessibility Standard`,edition:`3.2.1`,statement:`Functional accessibility performance aligned with WCAG 2.2 AA for public ICT products.`},tier:`layered`,facet:`design`,evaluateTrigger:e=>{let t=e.concept.audience===`public-adults`||e.concept.audience===`includes-minors`,n=Y(e,[`eu`,`global`]);return t&&n?{applicable:!0,triggeredBy:[`audience=${e.concept.audience}`,`jurisdiction=EU/Global`],reason:`Public-facing UI targeting EU/Global users.`}:{applicable:!1,exclusionRationale:`Excluded: internal/personal Prism or non-EU/Global scope (baseline WCAG 2.2 still checked in Core Design).`}},buildObligations:e=>{let t=mt(e).every(e=>e.passed);return[{id:`EN301549-WCAG-AA`,title:`WCAG 2.2 AA Automated View Baseline`,detail:`Contrast ≥ 4.5:1, labeled controls, requirement traceability, and text refusals (auto-checked).`,settled:t,autoSatisfied:t,evidence:t?`All 4 WCAG 2.2 AA baseline checks passing.`:void 0}]}},{authority:{id:`ECMA-424-CYCLONEDX-1.6`,name:`CycloneDX 1.6 Provenance / BOM`,edition:`1.6`,statement:`Component, authority, and provenance attestation for elevated security assurance tiers.`},tier:`layered`,facet:`security`,evaluateTrigger:e=>e.security.assuranceLevel===`L2`||e.security.assuranceLevel===`L3`?{applicable:!0,triggeredBy:[`assuranceLevel=${e.security.assuranceLevel}`],reason:`Elevated OWASP ASVS ${e.security.assuranceLevel} assurance tier requires explicit authority & archive provenance.`}:{applicable:!1,exclusionRationale:`Excluded: OWASP ASVS L1 baseline does not require CycloneDX BOM attestation.`},buildObligations:e=>{let t=e.authorities.length>0&&e.admissions.length>0;return[{id:`CYCLONEDX-ATTESTATION`,title:`Locked Authority & Archive Manifest`,detail:`Compiled .holo embeds cited authorities, BLAKE3 address, and model/standards-routing.json (auto-generated).`,settled:t,autoSatisfied:t,evidence:t?`${e.authorities.length} authorities & ${e.admissions.length} admitted constructs tracked.`:void 0}]}},{authority:{id:`HUNICKE-MDA-2004`,name:`MDA Framework & ESRB Content Disclosure`,edition:`2004`,statement:`Mechanics–Dynamics–Aesthetics alignment and age/content interactivity disclosure for games & media.`},tier:`domain-pack`,facet:`domain`,evaluateTrigger:e=>e.concept.domain===`games-media`?{applicable:!0,triggeredBy:[`domain=games-media`],reason:`Conceptual Model domain is Games & Interactive Media.`}:{applicable:!1,exclusionRationale:`Excluded: domain is "${e.concept.domain??`unset`}" (Games & Media domain pack not triggered).`},buildObligations:e=>{let t={id:`HUNICKE-MDA-2004`,name:`MDA Framework & ESRB Content Disclosure`,edition:`2004`,statement:`Mechanics–Dynamics–Aesthetics alignment and age/content interactivity disclosure for games & media.`},n=gt(e,`REQ-MDA-01`);return[{id:`GAMES-MDA-AESTHETIC`,title:`Declare Intended Player Aesthetic & Content Rating Scope`,detail:`Link the Prism mechanics to an explicit player experience goal and age-appropriateness statement.`,settled:X(e,`GAMES-MDA-AESTHETIC`),autoSatisfied:!1,evidence:e.settledObligations[`GAMES-MDA-AESTHETIC`]?.evidence,suggestedOp:{op:`settle-standard-obligation`,obligationId:`GAMES-MDA-AESTHETIC`,authority:t,evidence:`Admitted ${n} linking declared mechanics to player aesthetic & content scope.`,linkedId:n,followUpOps:[{op:`admit-requirement`,requirement:{id:n,statement:`Align deterministic game mechanics to clear player feedback and declared age/content scope.`,stakeholder:`Player`,origin:`identity`,evidence:`HUNICKE-MDA-2004 / ESRB-RATINGS-GUIDE domain pack`}}]}}]}}];function vt(e){return e.encoding!==null&&e.encoding.fields.length>0&&e.features.length>0&&e.view!==null&&e.view.elements.length>0}var yt=new WeakMap;function bt(e){let t=yt.get(e);if(t)return t;let n=xt(e);return yt.set(e,n),n}function xt(e){let t=et(e),n=ht(e),r=mt(e),i=!e.concept.purpose.trim()&&e.concept.domain===null&&e.concept.audience===null&&e.concept.stakeholders.length===0&&e.concept.opmObjects.length===0&&e.concept.opmProcesses.length===0&&e.encoding===null&&e.features.length===0&&e.refusals.length===0&&e.view===null,a=[];e.concept.purpose.trim()||a.push(`Define the Prism purpose / problem statement`),e.concept.domain||a.push(`Select a domain`),e.concept.audience||a.push(`Select the target audience`),e.concept.dataClassification||a.push(`Select data classification`),e.concept.stakeholders.length===0&&a.push(`Add at least one PROV-O Stakeholder`),e.concept.opmObjects.length===0&&a.push(`Add at least one OPM Object (ISO 19450)`),e.concept.opmProcesses.length===0&&a.push(`Add at least one OPM Process (ISO 19450)`);let o=7-a.length,s=o===0?`empty`:a.length===0?`complete`:`in-progress`,c=[];e.encoding&&e.encoding.fields.length!==0||c.push(`Declare or derive typed input fields`),e.features.length===0&&c.push(`Add at least one deterministic decision rule or formula`),e.vectors.length===0&&c.push(`Add at least one acceptance example`),e.vectors.length>0&&t.vectorsPassed<t.vectorsTotal&&c.push(`Fix ${t.vectorsTotal-t.vectorsPassed} failing acceptance example(s)`);let l=t.diagnostics.filter(e=>e.code===`contract.refusal-unreplayed`);l.length>0&&c.push(`Add rejecting example(s) for ${l.length} refusal(s) (R5)`);let u=Math.max(0,5-c.length),d=e.encoding===null&&e.features.length===0&&e.refusals.length===0&&e.vectors.length===0?`empty`:c.length===0?`complete`:`in-progress`,f=[];if(e.security.threats.length===0)f.push(`Sync STRIDE threats from the System Boundary`);else{let t=e.security.threats.filter(e=>e.status===`open`);t.length>0&&f.push(`Settle ${t.length} open STRIDE threat(s)`)}let p=Math.max(1,e.security.threats.length),m=e.security.threats.length===0?0:e.security.threats.filter(e=>e.status!==`open`).length,h=e.security.threats.length===0?`empty`:f.length===0?`complete`:`in-progress`,g=[];if(!e.view)g.push(`Synthesize or declare the prism.design/1 View`);else for(let e of r)e.passed||g.push(`${e.label} (${e.wcagRef})`);let _=r.length,v=e.view?r.filter(e=>e.passed).length:0,y=e.view?g.length===0?`complete`:`in-progress`:`empty`,b=[{authority:{id:`ISO-PAS-19450`,name:`ISO 19450 OPM + PROV-O + ISO 29148`,edition:`Core 1`,statement:`Conceptual Objects, Processes, States, Stakeholders, and Context weights.`},tier:`core`,facet:`concept`,applicable:!0,triggeredBy:[`Mandatory Verdant Prism Core Spine`],reason:`Every Verdant Prism requires a complete Conceptual & Stakeholder model.`,obligations:[],settledCount:o,totalCount:7},{authority:{id:`ISO-IEC-IEEE-42010-2022`,name:`ISO 42010 + UML + JSON Schema 2020-12`,edition:`Core 2`,statement:`System boundary, typed encodings, pure deterministic rules, refusals, and vectors.`},tier:`core`,facet:`architecture`,applicable:!0,triggeredBy:[`Mandatory Verdant Prism Core Spine`],reason:`Every Verdant Prism compiles its Architecture & Behavior into mathematically proved rules.`,obligations:[],settledCount:u,totalCount:5},{authority:{id:`MICROSOFT-TMT-STRIDE`,name:`STRIDE + OWASP ASVS ${e.security.assuranceLevel}`,edition:`Core 3`,statement:`Explicit trust boundaries and settled threat dispositions.`},tier:`core`,facet:`security`,applicable:!0,triggeredBy:[`Mandatory Verdant Prism Core Spine`],reason:`Every Verdant Prism documents and mitigates its active threat surface.`,obligations:[],settledCount:m,totalCount:p},{authority:{id:`W3C-WCAG22-2024`,name:`ISO 9241-210 + WCAG 2.2 + prism.design/1`,edition:`Core 4`,statement:`Requirement-traced views, accessible contrast, and zero-rule page compilation.`},tier:`core`,facet:`design`,applicable:!0,triggeredBy:[`Mandatory Verdant Prism Core Spine`],reason:`Every Verdant Prism compiles a verified, accessible, traceable interface.`,obligations:[],settledCount:v,totalCount:_}],x=[],S=[];for(let t of _t){let n=t.evaluateTrigger(e);if(n.applicable){let r=t.buildObligations(e),i=r.filter(e=>e.settled).length;x.push({authority:t.authority,tier:t.tier,facet:t.facet,applicable:!0,triggeredBy:n.triggeredBy,reason:n.reason,obligations:r,settledCount:i,totalCount:r.length})}else S.push({authority:t.authority,tier:t.tier,facet:t.facet,applicable:!1,exclusionRationale:n.exclusionRationale})}let C=x.reduce((e,t)=>e+t.totalCount,0),w=x.reduce((e,t)=>e+t.settledCount,0),T=[];for(let e of x)for(let t of e.obligations)t.settled||T.push(`${e.authority.name}: ${t.title}`);let ee=x.length>0,te=ee?T.length===0?`complete`:w>0?`in-progress`:`empty`:`complete`,ne=[s,d,h,y].filter(e=>e===`complete`).length,E=vt(e),D=ne===4&&T.length===0&&t.ok,O=[];if(s!==`complete`&&O.push(`Complete Stage 1: Concept (OPM & Stakeholders)`),d!==`complete`&&O.push(`Complete Stage 2: System & Behavior`),h!==`complete`&&O.push(`Complete Stage 3: Security & Threat Model`),y!==`complete`&&O.push(`Complete Stage 4: Design & Accessibility`),T.length>0&&O.push(`Settle ${T.length} routed standard obligation(s)`),!t.ok)for(let e of t.diagnostics.slice(0,3))O.includes(e.message)||O.push(e.message);return{isUndefined:i,coreSpine:b,activeLayeredStandards:x,excludedStandards:S,trustBoundaries:n,designChecks:r,stages:[{stage:`concept`,number:1,label:`Concept & OPM`,shortLabel:`Concept`,standardsLabel:`ISO 19450 · PROV-O · ISO 29148`,status:s,completedItems:o,totalItems:7,missing:a,visible:!0},{stage:`architecture`,number:2,label:`System & Rules`,shortLabel:`System`,standardsLabel:`ISO 42010 · UML · JSON Schema`,status:d,completedItems:u,totalItems:5,missing:c,visible:!0},{stage:`security`,number:3,label:`Security & Threats`,shortLabel:`Security`,standardsLabel:`STRIDE · OWASP ASVS ${e.security.assuranceLevel}`,status:h,completedItems:m,totalItems:p,missing:f,visible:!0},{stage:`design`,number:4,label:`Design & UX`,shortLabel:`Design`,standardsLabel:`ISO 9241-210 · WCAG 2.2 · prism.design/1`,status:y,completedItems:v,totalItems:_,missing:g,visible:!0},{stage:`standards`,number:5,label:`Applicable Standards (${x.length})`,shortLabel:`Standards (${x.length})`,standardsLabel:`Triggered by Core Model`,status:te,completedItems:w,totalItems:Math.max(1,C),missing:T,visible:ee},{stage:`seal`,number:ee?6:5,label:`Verify & Seal`,shortLabel:`Seal`,standardsLabel:`Formal Proof · Portable .holo`,status:D?`complete`:E?`in-progress`:`empty`,completedItems:ne+ +(T.length===0),totalItems:5,missing:O,visible:!0}],readyToPreview:E,readyToSeal:D,recommendedStage:s===`complete`?d===`complete`?h===`complete`?y===`complete`?ee&&te!==`complete`?`standards`:`seal`:`design`:`security`:`architecture`:`concept`,summary:{coreComplete:ne,coreTotal:4,activeLayeredCount:x.length,obligationsSettled:w,obligationsTotal:C,excludedCount:S.length}}}var St=new TextEncoder;function Ct(e){return`Prism${e.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(e=>e[0].toUpperCase()+e.slice(1).toLowerCase()).join(``)||`App`}`}function wt(e,n){let r=Ct(n),i=[[`prism-template`,`prism-${n}`],[`PrismTemplate`,r],[`"template"`,JSON.stringify(n)]],a=new Set([`lexlean.toml`,`lakefile.toml`,`lake-manifest.json`,`prismpm.toml`]),o={};for(let[t,n]of Object.entries(e)){let e=n;if(a.has(t))for(let[t,n]of i)e=e.split(t).join(n);o[t]=e}if(o[`lexlean.lock`]){let e=e=>t(St.encode(o[e]??``)),n=o[`lexlean.lock`];n=n.replace(/^project_config_sha256 = "[0-9a-f]{64}"$/m,()=>`project_config_sha256 = "${e(`lexlean.toml`)}"`),n=n.replace(/(\[\[workspace_file\]\]\npath = "([^"\n]+)"\nsha256 = ")[0-9a-f]{64}"/g,(t,n,r)=>o[r]===void 0?t:`${n}${e(r)}"`),o[`lexlean.lock`]=n}return o}var Tt=e({compilePrismDeclaration:()=>Bt,emitConformanceRegisters:()=>It,emitDesignView:()=>Rt,emitLexLeanApp:()=>Pt,emitPrismToml:()=>Ft,emitThemeJson:()=>Lt,instantiateAppFoundation:()=>wt}),Et=new TextEncoder;function Z(e){return e.replace(/\\/g,`\\\\`).replace(/"/g,`\\"`)}function Q(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`)}function Dt(e){return`Prism${e.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(e=>e[0].toUpperCase()+e.slice(1).toLowerCase()).join(``)||`App`}`}function Ot(e){return`theorem_${e.toLowerCase().replace(/[^a-z0-9]+/g,`_`)}`}function kt(e){return`breaks_${e.toLowerCase().replace(/[^a-z0-9]+/g,`_`)}`}function At(e){return`compute_${e.toLowerCase().replace(/[^a-z0-9]+/g,`_`)}`}function jt(e){let t=`(project input ${U(e.field)})`,n=e.rhsField?`(project input ${U(e.rhsField)})`:String(Math.max(0,Math.floor(e.value)));switch(e.op){case`eq`:return`(${t} =? ${n})`;case`neq`:return`(not (${t} =? ${n}))`;case`lt`:return`(${t} <? ${n})`;case`lte`:return`(${t} <=? ${n})`;case`gt`:return`(${n} <? ${t})`;case`gte`:return`(${n} <=? ${t})`}}function Mt(e){if(e.all.length===0)return`true`;let t=jt(e.all[0]);for(let n=1;n<e.all.length;n++)t=`(${t} && ${jt(e.all[n])})`;return t}function Nt(e){let t=e.filter(e=>e!==`true`);if(t.length===0)return`true`;let n=t[0];for(let e=1;e<t.length;e++)n=`(${n} && ${t[e]})`;return n}function $(e){switch(e.op){case`const`:return String(Math.max(0,Math.floor(e.value)));case`field`:return`(project input ${U(e.field)})`;case`add`:return`(${$(e.left)} + ${$(e.right)})`;case`sub`:return`(prim subtract ${$(e.left)} ${$(e.right)} : Nat)`;case`mul`:return`(prim multiply ${$(e.left)} ${$(e.right)} : Nat)`;case`div`:return`(prim quotient ${$(e.left)} ${$(e.right)} 0 : Nat)`;case`mod`:return`(prim remainder ${$(e.left)} ${$(e.right)} 0 : Nat)`;case`pct`:return`(prim quotient (prim multiply ${$(e.left)} ${$(e.right)} : Nat) 100 0 : Nat)`}}function Pt(e){if(!e.encoding||e.encoding.fields.length===0)throw Error(`Cannot emit LexLean model: no System input encoding is declared yet.`);let t=e.encoding.fields,n=[...e.features].sort((e,t)=>e.priority-t.priority||e.id.localeCompare(t.id)),r=e.refusals,i=t.filter(e=>e.kind===`choice`&&e.choices&&e.choices.length>0),a=Dt(e.metadata.slug),o=`prism-${e.metadata.slug}`,s={},c=[],l=t.map(e=>`{name: ${U(e.name)}, type: Nat}`).join(`, `);c.push(`structure{
  name: Input,
  type_parameters: [],
  parameters: [],
  fields: [${l}]
}`);let u=r.length+1,d=`0`;for(let e=n.length-1;e>=0;e--){let t=n[e],r=String(100+e);d=t.condition.all.length===0?r:`(if ${Mt(t.condition)} then ${r} else ${d})`}for(let e=i.length-1;e>=0;e--){let t=i[e],n=String(u+e);d=`(if (${t.choices.length} <=? (project input ${U(t.name)})) then ${n} else ${d})`}for(let e=r.length-1;e>=0;e--){let t=r[e],n=String(e+1);d=`(if ${Mt(t.condition)} then ${n} else ${d})`}c.push(`definition{
  name: decideOutcome,
  parameters: [input : Input],
  result: Nat,
  body: ${d}
}`);for(let e of n)e.outcome.kind===`formula`&&c.push(`definition{
  name: ${At(e.id)},
  parameters: [input : Input],
  result: Nat,
  body: ${$(e.outcome.expr)}
}`);let f=[];for(let e=0;e<r.length;e++){let t=r[e],n=e+1,i=Mt(t.condition),a=Nt([...f,i]),o=kt(t.id),l=Ot(t.id);s[t.id]=`App.${l}`;let u=a===`true`?`(not ((decideOutcome input) =? ${n}))`:`(${a} && (not ((decideOutcome input) =? ${n})))`,d=[o,`decideOutcome`].sort().join(`, `);c.push(`definition{
  name: ${o},
  parameters: [input : Input],
  result: Bool,
  body: ${u}
}`),c.push(`theorem{
  name: ${l},
  parameters: [input : Input],
  statement: ((${o} input) = false),
  proof: linear_arithmetic{
    definitions: [${d}]
  },
  axioms: [Quot.sound, propext]
}`),i!==`true`&&f.push(`(not ${i})`)}for(let e of i){let t=e.choices.length;f.push(`(not (${t} <=? (project input ${U(e.name)})))`)}for(let e=0;e<n.length;e++){let t=n[e],r=100+e,i=Mt(t.condition);if(t.level===`build`){let e=Nt([...f,i]),n=kt(t.id),a=Ot(t.id);s[t.id]=`App.${a}`;let o=e===`true`?`(not ((decideOutcome input) =? ${r}))`:`(${e} && (not ((decideOutcome input) =? ${r})))`,l=[n,`decideOutcome`].sort().join(`, `);c.push(`definition{
  name: ${n},
  parameters: [input : Input],
  result: Bool,
  body: ${o}
}`),c.push(`theorem{
  name: ${a},
  parameters: [input : Input],
  statement: ((${n} input) = false),
  proof: linear_arithmetic{
    definitions: [${l}]
  },
  axioms: [Quot.sound, propext]
}`)}i!==`true`&&f.push(`(not ${i})`)}c.push(`definition{
  name: digitGlyphs,
  parameters: [],
  result: Bytes,
  body: (prim utf8_encode "0123456789" : Bytes)
}`),c.push(`definition{
  name: digitByte,
  parameters: [d : Nat],
  result: Bytes,
  body: (match (prim slice (digitGlyphs) d 1 : (Option Bytes))
    | Option.none => (prim utf8_encode "0" : Bytes)
    | Option.some b => b)
}`),c.push(`definition{
  name: natToBytesLoop,
  parameters: [n : Nat, fuel : Nat],
  result: Bytes,
  body: (match fuel
    | Nat.zero => (prim utf8_encode "" : Bytes)
    | Nat.succ rest => (if (n =? 0) then (prim utf8_encode "" : Bytes) else (prim append (natToBytesLoop (prim quotient n 10 0 : Nat) rest) (digitByte (prim remainder n 10 0 : Nat)) : Bytes))),
  recursive_argument: fuel
}`),c.push(`definition{
  name: natToBytes,
  parameters: [n : Nat],
  result: Bytes,
  body: (if (n =? 0) then (prim utf8_encode "0" : Bytes) else (natToBytesLoop n 20))
}`),c.push(`definition{
  name: skipSpaces,
  parameters: [bs : Bytes, pos : Nat, fuel : Nat],
  result: Nat,
  body: (match fuel
    | Nat.zero => pos
    | Nat.succ rest => (match (prim index bs pos : (Option UInt8))
      | Option.none => pos
      | Option.some b => (let c : Nat := (prim to_nat b : Nat); (if ((c =? 32) || ((c =? 9) || ((c =? 10) || (c =? 13)))) then (skipSpaces bs (pos + 1) rest) else pos)))),
  recursive_argument: fuel
}`),c.push(`definition{
  name: tokenEnd,
  parameters: [bs : Bytes, pos : Nat, fuel : Nat],
  result: Nat,
  body: (match fuel
    | Nat.zero => pos
    | Nat.succ rest => (match (prim index bs pos : (Option UInt8))
      | Option.none => pos
      | Option.some b => (let c : Nat := (prim to_nat b : Nat); (if ((48 <=? c) && (c <=? 57)) then (tokenEnd bs (pos + 1) rest) else pos)))),
  recursive_argument: fuel
}`),c.push(`definition{
  name: parseDigits,
  parameters: [bs : Bytes, pos : Nat, endPos : Nat, acc : Nat, fuel : Nat],
  result: (Option Nat),
  body: (match fuel
    | Nat.zero => (if (pos =? endPos) then (ctor Option.some [Nat] acc) else (ctor Option.none [Nat]))
    | Nat.succ rest => (if (endPos <=? pos) then (ctor Option.some [Nat] acc) else (match (prim index bs pos : (Option UInt8))
      | Option.none => (ctor Option.none [Nat])
      | Option.some b => (let c : Nat := (prim to_nat b : Nat); (if ((48 <=? c) && (c <=? 57)) then (parseDigits bs (pos + 1) endPos ((prim multiply acc 10 : Nat) + (prim subtract c 48 : Nat)) rest) else (ctor Option.none [Nat])))))),
  recursive_argument: fuel
}`),c.push(`definition{
  name: parseTokenAt,
  parameters: [bs : Bytes, startPos : Nat],
  result: (Option Nat),
  body: (let endPos : Nat := (tokenEnd bs startPos 16); (if (endPos <=? startPos) then (ctor Option.none [Nat]) else (parseDigits bs startPos endPos 0 16)))
}`);let p=`(prim utf8_encode "No matching rule." : Bytes)`;for(let e=n.length-1;e>=0;e--){let t=n[e],r=100+e,i;if(t.outcome.kind===`label`)i=`(prim utf8_encode "${Z(t.outcome.label)}" : Bytes)`;else{let e=`${t.outcome.label}: `,n=t.outcome.unit?` ${t.outcome.unit}`:``,r=`(natToBytes (${At(t.id)} input))`;i=n?`(prim append (prim append (prim utf8_encode "${Z(e)}" : Bytes) ${r} : Bytes) (prim utf8_encode "${Z(n)}" : Bytes) : Bytes)`:`(prim append (prim utf8_encode "${Z(e)}" : Bytes) ${r} : Bytes)`}p=`(if (code =? ${r}) then ${i} else ${p})`}for(let e=i.length-1;e>=0;e--){let t=i[e];p=`(if (code =? ${u+e}) then (prim utf8_encode "${Z(`Unknown ${t.label.toLowerCase()}.`)}" : Bytes) else ${p})`}for(let e=r.length-1;e>=0;e--){let t=r[e];p=`(if (code =? ${e+1}) then (prim utf8_encode "${Z(t.failureText)}" : Bytes) else ${p})`}c.push(`definition{
  name: formatAnswer,
  parameters: [input : Input],
  result: Bytes,
  body: (let code : Nat := (decideOutcome input); ${p})
}`);let m=`(prim utf8_encode "Invalid request format." : Bytes)`,h=t.map((e,t)=>`${U(e.name)} := v${t}`).join(`, `),g=`(let pEnd : Nat := (skipSpaces request e${t.length-1} 64); (if (pEnd =? (prim length request : Nat)) then (formatAnswer (record Input {${h}})) else ${m}))`;for(let e=t.length-1;e>=0;e--){let t=e===0?`0`:`e${e-1}`;g=e===0?`(let s${e} : Nat := (skipSpaces request ${t} 64); (let e${e} : Nat := (tokenEnd request s${e} 16); (match (parseTokenAt request s${e}) | Option.none => ${m} | Option.some v${e} => ${g})))`:`(let s${e} : Nat := (skipSpaces request ${t} 64); (if (s${e} <=? ${t}) then ${m} else (let e${e} : Nat := (tokenEnd request s${e} 16); (match (parseTokenAt request s${e}) | Option.none => ${m} | Option.some v${e} => ${g}))))`}c.push(`definition{
  name: dispatch,
  parameters: [request : Bytes],
  result: Bytes,
  body: ${g}
}`);let _=`(nil Foundation.View.Text.V1.Model::AcceptanceVector)`;for(let t=e.vectors.length-1;t>=0;t--){let n=e.vectors[t];_=`(cons (record Foundation.View.Text.V1.Model::AcceptanceVector {request := (prim utf8_encode "${Z(n.request)}" : Bytes), response := (prim utf8_encode "${Z(n.expectedResponse)}" : Bytes)}) ${_})`}let v=e.view?.title??e.metadata.name,y=e.view?.submitLabel??`Evaluate`;return c.push(`definition{
  name: application,
  parameters: [],
  result: Foundation.View.Text.V1.Model::TextApplication,
  body: (record Foundation.View.Text.V1.Model::TextApplication {profile := "prismpm/text-application/1", name := "${Z(e.metadata.slug)}", cargoName := "${Z(o)}", cargoVersion := "${Z(e.metadata.version)}", cargoDescription := "${Z(e.metadata.description)}", cargoRepository := "", cargoHomepage := "", libraryRoots := (cons "${a}.App.dispatch" (nil String)), acceptanceVectors := ${_}, entryRoot := "${a}.App.dispatch", coreContract := "hologram:guest/core-wasm@1", requestMaximum := (128 : UInt32), responseMaximum := (256 : UInt32), guestAllocationMaximum := (512 : UInt32), capabilitiesEmpty := true, fatArchive := true, primaryLayer := (0 : UInt8), viewLayer := (1 : UInt8), view := (record Foundation.View.Text.V1.Model::TextView {title := "${Z(v)}", heading := "${Z(v)}", inputLabel := "Request", submitLabel := "${Z(y)}", outputLabel := "Answer", inputError := "Invalid request", responseError := "Invalid response"})})
}`),{source:`\\begin{lexlean}{App}
\\useglossary{lexlean.std.bool@1.2.0}
\\useglossary{lexlean.std.nat@1.2.0}
\\useglossary{prism.arch@1.0.0}
\\importmodule{Foundation.View.Text.V1.Model}
\\title{Text application model}
\\begin{semanticmodule}
${c.join(`

`)}
\\end{semanticmodule}
\\end{lexlean}
`,theoremMap:s}}function Ft(e){let t=[];return e.capabilities.storage&&t.push(`storage = true`),e.capabilities.network&&t.push(`network = true`),`[application]
name = "${Z(e.metadata.slug)}"
version = "${Z(e.metadata.version)}"
description = "${Z(e.metadata.description)}"

[model]
source = "app/src"
watch = ["app/src/**/*.lex.tex", "app/language/**/*.toml", "app/lexlean.toml", "app/view/**", "model/**/*.toml", "features/**/*.feature"]

# Deny by default: an empty set grants the holo nothing.
[capabilities]
${t.join(`
`)}${t.length?`
`:``}`}function It(e,t){let n=[`spec = "template/2"`],r=[`Feature: app`,``,`  Declarative model for ${e.metadata.name}.`],i=[`# Conformance`,``,`| ID | Level | Suite | Statement | Evidence |`,`| --- | --- | --- | --- | --- |`];for(let a of e.refusals){let e=t[a.id];n.push(`
[[id]]
id = "${a.id}"
level = "build"
suite = "app"
statement = "${Z(a.statement)}"
theorems = ["${e}"]
failure = "${Z(a.failureText)}"
negative = "${a.negativeId}"`),r.push(``,`  @${a.id} @build @rejects`,`  Scenario: ${a.statement}`,`    Given the declared model in app/src/App.lex.tex`,`    When prism-code check proves ${e}`,`    Then invalid input is refused with ${a.failureText}`),i.push(`| ${a.id} | build | app | ${a.statement} | \`${e}\` (refusal: "${a.failureText}") |`)}for(let a of e.features){let e=t[a.id];a.level===`build`&&e?(n.push(`
[[id]]
id = "${a.id}"
level = "build"
suite = "app"
statement = "${Z(a.statement)}"
theorems = ["${e}"]`),i.push(`| ${a.id} | build | app | ${a.statement} | \`${e}\` |`)):(n.push(`
[[id]]
id = "${a.id}"
level = "${a.level}"
suite = "app"
statement = "${Z(a.statement)}"`),i.push(`| ${a.id} | ${a.level} | app | ${a.statement} | measured |`)),r.push(``,`  @${a.id} @${a.level}`,`  Scenario: ${a.statement}`,`    Given the declared model in app/src/App.lex.tex`,`    When the model evaluates a request for ${a.id}`,`    Then the answer matches the declared rule and acceptance vectors`)}let a=bt(e);i.push(``,`## Verdant Prism Core Spine & Standards Applicability`,``,`| Standard | Tier | Status | Trigger / Rationale |`,`| --- | --- | --- | --- |`);for(let e of a.coreSpine)i.push(`| \`${e.authority.id}\` (${e.authority.name}) | Core | ${e.settledCount}/${e.totalCount} | ${e.reason} |`);for(let e of a.activeLayeredStandards)i.push(`| \`${e.authority.id}\` (${e.authority.name}) | Applicable | ${e.settledCount}/${e.totalCount} settled | ${e.reason} |`);for(let e of a.excludedStandards)i.push(`| \`${e.authority.id}\` (${e.authority.name}) | Not Applicable | Excluded | ${e.exclusionRationale} |`);return{idsToml:`${n.join(`
`)}\n`,featureGherkin:`${r.join(`
`)}\n`,conformanceMd:`${i.join(`
`)}\n`}}function Lt(e){let t={schema:`prism/theme/1`,preset:e.theme.preset};return e.theme.accent&&(t.light={primary:e.theme.accent,brand:e.theme.accent,ring:e.theme.accent}),`${JSON.stringify(t,null,2)}\n`}function Rt(e){if(!e.view)throw Error(`Cannot emit prism.design/1 view: no Design View is declared yet.`);let t=e.view;if(t.proceduralOrgan){let n=Be(e,t.proceduralOrgan);return{indexHtml:n.indexHtml,stylesCss:n.stylesCss,appJs:n.appJs,isAuthoredApp:!0}}if(t.authoredView){let n=t.disclosure?.trim()?`\n  <footer class="v-prism-disclosure" role="note">${Q(t.disclosure.trim())}</footer>`:``,r=t.authoredView.html.trim();return{indexHtml:`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${Q(t.title)}</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="styles.css">
  <script type="module" src="prism.js"><\/script>
  <script type="module" src="app.js"><\/script>
</head>
<body>
${r}${n}
</body>
</html>
`,stylesCss:`${`:root {
  --v-bg: #f8f9fa;
  --v-surface: #ffffff;
  --v-surface-alt: #f1f5f9;
  --v-border: #d8dee9;
  --v-text: #0f172a;
  --v-muted: #64748b;
  --v-accent: ${e.theme.accent||`#0f5132`};
  --v-accent-text: #ffffff;
  color-scheme: light;
}
:root.dark, :root[data-theme="dark"] {
  --v-bg: #0b0f14;
  --v-surface: #111822;
  --v-surface-alt: #182230;
  --v-border: #263244;
  --v-text: #f1f5f9;
  --v-muted: #94a3b8;
  --v-accent: ${e.theme.accent||`#10b981`};
  --v-accent-text: #062116;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: var(--v-bg);
  color: var(--v-text);
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.v-prism-disclosure {
  margin: 12px auto 16px;
  max-width: 680px;
  padding: 0 16px;
  text-align: center;
  font-size: 11px;
  color: var(--v-muted);
}
`}\n${t.authoredView.css.trim()}\n`,appJs:`${t.authoredView.js.trim()}\n`,isAuthoredApp:!0}}let n=e.encoding?.fields??[],r=new Map(n.map(e=>[e.name,e])),i=t.elements.some(e=>e.slot===`history-list`),a=[];for(let e of t.elements)if(e.slot===`field-input`){let t=r.get(e.binding);if(!t)continue;let n=`field-${t.name}`,i=t.unit?` (${Q(t.unit)})`:``;t.kind===`bool`?a.push(`          <fieldset data-slot="choice-group" id="${n}-field" class="grid gap-2">
            <legend data-slot="label">${Q(e.label)}</legend>
            <div class="grid grid-cols-2 gap-3">
              <label data-slot="choice">
                <input type="radio" name="${Q(t.name)}" value="1"${t.defaultValue===1?` checked`:``}>
                <span class="font-medium">Yes</span>
              </label>
              <label data-slot="choice">
                <input type="radio" name="${Q(t.name)}" value="0"${t.defaultValue===1?``:` checked`}>
                <span class="font-medium">No</span>
              </label>
            </div>
            <p id="${n}-error" class="text-sm text-destructive" hidden></p>
          </fieldset>`):a.push(`          <div data-slot="field" id="${n}-field">
            <label data-slot="label" for="${n}">${Q(e.label)}${i}</label>
            <input data-slot="input" id="${n}" name="${Q(t.name)}" type="number" inputmode="numeric" min="${t.min}" max="${t.max}" value="${t.defaultValue}" required>
            <p id="${n}-error" class="text-sm text-destructive" hidden></p>
          </div>`)}else if(e.slot===`choice-group`){let t=r.get(e.binding);if(!t||!t.choices?.length)continue;let n=`field-${t.name}`,i=t.choices.length<=2?`grid-cols-2`:`grid-cols-2 md:grid-cols-4`,o=t.choices.map((e,n)=>`              <label data-slot="choice">
                <input type="radio" name="${Q(t.name)}" value="${n}"${t.defaultValue===n?` checked`:``}>
                <span class="font-medium">${Q(e)}</span>
              </label>`).join(`
`);a.push(`          <fieldset data-slot="choice-group" id="${n}-field" class="grid gap-2">
            <legend data-slot="label">${Q(e.label)}</legend>
            <div class="grid ${i} gap-3">
${o}
            </div>
            <p id="${n}-error" class="text-sm text-destructive" hidden></p>
          </fieldset>`)}let o=t.elements.find(e=>e.slot===`result-card`)?.label??`Model Answer`,s=i?`
      <section data-slot="card" aria-labelledby="history-heading">
        <div data-slot="card-header">
          <h2 data-slot="card-title" id="history-heading">Recent Evaluations</h2>
          <p data-slot="card-description" id="history-count">0 evaluated</p>
        </div>
        <div data-slot="card-content">
          <div data-slot="empty" id="history-empty">
            <h3>No evaluations yet</h3>
            <p>Submit values above and the proved model computes each result.</p>
          </div>
          <ul data-slot="list" id="history-list" hidden></ul>
        </div>
      </section>`:``,c=t.viewpoint===`ledger-tracker`?`wallet`:t.viewpoint===`calculator`?`calculator`:t.viewpoint===`request-reply`?`message-square`:`sparkles`,l=t.viewpoint===`calculator`,u=t.viewpoint===`ledger-tracker`,d=t.viewpoint===`request-reply`,f=u?`
      <section class="grid gap-4 sm:grid-cols-3" aria-label="Summary figures">
        <div data-slot="card">
          <div data-slot="card-content" class="pt-4">
            <div data-slot="stat">
              <p data-slot="stat-label">${Q(o)}</p>
              <p data-slot="stat-value" id="summary-latest">—</p>
            </div>
          </div>
        </div>
        <div data-slot="card">
          <div data-slot="card-content" class="pt-4">
            <div data-slot="stat">
              <p data-slot="stat-label">Checks Run</p>
              <p data-slot="stat-value" id="summary-count">0</p>
            </div>
          </div>
        </div>
        <div data-slot="card">
          <div data-slot="card-content" class="pt-4">
            <div data-slot="stat">
              <p data-slot="stat-label">Refusals Caught</p>
              <p data-slot="stat-value" id="summary-refusals">0</p>
            </div>
          </div>
        </div>
      </section>`:``,p=d?`      <section data-slot="card" aria-labelledby="thread-heading">
        <div data-slot="card-header">
          <h2 data-slot="card-title" id="thread-heading">Model Conversation</h2>
          <p data-slot="card-description">Each line is evaluated directly by the proved model.</p>
        </div>
        <div data-slot="card-content" class="grid gap-4">
          <div data-slot="stat" id="result-stat">
            <p data-slot="stat-label">${Q(o)}</p>
            <p data-slot="stat-value" id="result-value">—</p>
          </div>
          <div data-slot="alert" data-variant="destructive" id="refusal-alert" role="alert" hidden>
            <p data-slot="alert-title">Model refused request</p>
            <p data-slot="alert-description" id="refusal-text"></p>
          </div>
          <ol data-slot="thread" id="reply-thread" aria-live="polite" aria-label="Requests and answers"></ol>
          <p class="text-xs text-muted-foreground" id="protocol-trace">Ready.</p>
        </div>
      </section>
      <form data-slot="card" id="model-form" autocomplete="off">
        <div data-slot="card-content" class="grid gap-4 pt-4">
${a.join(`
`)}
        </div>
        <div data-slot="card-footer" class="flex items-center justify-between gap-3">
          <button data-slot="button" id="submit-btn" type="submit">${Q(t.submitLabel)}</button>
          <button data-slot="button" data-variant="ghost" id="reset-btn" type="button">Reset</button>
        </div>
      </form>`:`${f}
      <section class="grid gap-6 md:grid-cols-2 items-start">
        <form data-slot="card" id="model-form" autocomplete="off">
          <div data-slot="card-header">
            <h2 data-slot="card-title">${l?`Parameters`:`Inputs`}</h2>
            <p data-slot="card-description">${l?`Adjust any value to recalculate live through the proved model.`:`Values are sent directly to the proved model.`}</p>
          </div>
          <div data-slot="card-content" class="grid gap-4">
${a.join(`
`)}
          </div>
          <div data-slot="card-footer" class="flex items-center justify-between gap-3">
            <button data-slot="button" id="submit-btn" type="submit">${Q(t.submitLabel)}</button>
            <button data-slot="button" data-variant="ghost" id="reset-btn" type="button">Reset</button>
          </div>
        </form>

        <section data-slot="card" aria-labelledby="result-heading">
          <div data-slot="card-header">
            <h2 data-slot="card-title" id="result-heading">${Q(o)}</h2>
            <p data-slot="card-description">Computed deterministically by the model</p>
          </div>
          <div data-slot="card-content" class="grid gap-4">
            <div data-slot="stat" id="result-stat">
              <p data-slot="stat-label">${Q(o)}</p>
              <p data-slot="stat-value" id="result-value">—</p>
            </div>
            <div data-slot="alert" data-variant="destructive" id="refusal-alert" role="alert" hidden>
              <p data-slot="alert-title">Model refused request</p>
              <p data-slot="alert-description" id="refusal-text"></p>
            </div>
            <p class="text-xs text-muted-foreground" id="protocol-trace">Ready.</p>
          </div>
        </section>
      </section>`,m=t.disclosure?.trim()?`\n      <p class="text-center text-xs text-muted-foreground">${Q(t.disclosure.trim())}</p>`:``;return{indexHtml:`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${Q(t.title)}</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="prism.css">
  <script src="prism-ui.js"><\/script>
  <script type="module" src="prism.js"><\/script>
  <script type="module" src="app.js"><\/script>
</head>
<body>
  <div data-slot="app">
    <header data-slot="toolbar">
      <div data-slot="brand" class="min-w-0">
        <span data-slot="brand-mark" aria-hidden="true"><span data-slot="icon" data-icon="${c}"></span></span>
        <h1 data-slot="brand-name" class="truncate">${Q(t.title)}</h1>
      </div>
      <span data-slot="badge" data-variant="success" data-tooltip="Every answer is computed by the app's proved model">Proved model</span>
    </header>

    <main data-slot="page" class="grid gap-6 py-8">
      <header data-slot="page-header">
        <p data-slot="eyebrow">${Q(t.eyebrow)}</p>
        <h1>${Q(t.title)}</h1>
        <p>${Q(t.subtitle)}</p>
      </header>

${p}
${s}${m}
      <p class="text-center text-xs text-muted-foreground">The model's rules are proved. This page is compiled from the declaration and only displays what the model answers.</p>
    </main>
  </div>
</body>
</html>
`,stylesCss:null,appJs:`// Mechanically compiled by Verdant Studio. The proved model decides every answer;
// this script only serializes inputs, calls globalThis.prism.invoke(), and displays the answer (R1).
const { invoke } = globalThis.prism;
const { h } = globalThis.ui;

const FIELDS = ${JSON.stringify(n.map(e=>({name:e.name,label:e.label,kind:e.kind,defaultValue:e.defaultValue,choices:e.choices??null})))};
const REFUSALS = ${JSON.stringify(Object.fromEntries(e.refusals.map(e=>[e.failureText,e.fieldHint??null])))};
const TONES = ${JSON.stringify(Object.fromEntries(e.features.filter(e=>e.outcome.kind===`label`).map(e=>[e.outcome.label,e.outcome.kind===`label`?e.outcome.tone:`default`])))};
const form = document.getElementById('model-form');
const submitBtn = document.getElementById('submit-btn');
const resetBtn = document.getElementById('reset-btn');
const resultStat = document.getElementById('result-stat');
const resultValue = document.getElementById('result-value');
const refusalAlert = document.getElementById('refusal-alert');
const refusalText = document.getElementById('refusal-text');
const protocolTrace = document.getElementById('protocol-trace');
const historyList = document.getElementById('history-list');
const historyEmpty = document.getElementById('history-empty');
const historyCount = document.getElementById('history-count');
const summaryLatest = document.getElementById('summary-latest');
const summaryCount = document.getElementById('summary-count');
const summaryRefusals = document.getElementById('summary-refusals');
const replyThread = document.getElementById('reply-thread');
const LIVE_CALC = ${l?`true`:`false`};

const historyEntries = [];
let refusalTotal = 0;

function clearErrors() {
  refusalAlert.hidden = true;
  refusalText.textContent = '';
  for (const f of FIELDS) {
    const err = document.getElementById('field-' + f.name + '-error');
    const wrap = document.getElementById('field-' + f.name + '-field');
    if (err) { err.hidden = true; err.textContent = ''; }
    if (wrap) wrap.removeAttribute('data-invalid');
  }
}

function readRequestLine() {
  const parts = [];
  for (const f of FIELDS) {
    if (f.kind === 'choice' || f.kind === 'bool') {
      const checked = form.querySelector('input[name="' + f.name + '"]:checked');
      parts.push(checked ? String(checked.value) : String(f.defaultValue));
    } else {
      const el = document.getElementById('field-' + f.name);
      const raw = el ? Number.parseInt(el.value, 10) : f.defaultValue;
      parts.push(String(Number.isFinite(raw) && raw >= 0 ? raw : 0));
    }
  }
  return parts.join(' ');
}

function renderHistory() {
  if (!historyList || !historyEmpty || !historyCount) return;
  historyCount.textContent = historyEntries.length === 1 ? '1 evaluated' : historyEntries.length + ' evaluated';
  historyEmpty.hidden = historyEntries.length > 0;
  historyList.hidden = historyEntries.length === 0;
  historyList.replaceChildren(
    ...historyEntries.slice(0, 8).map((entry) =>
      h('li', { slot: 'list-item' },
        h('span', { class: 'font-medium truncate' }, entry.answer),
        h('span', { slot: 'badge', variant: entry.refused ? 'destructive' : 'secondary' }, entry.request),
      ),
    ),
  );
}

async function evaluateCurrent() {
  clearErrors();
  const line = readRequestLine();
  submitBtn.disabled = true;
  try {
    const answer = await invoke(line);
    const isRefusal = Object.prototype.hasOwnProperty.call(REFUSALS, answer) || answer === 'Invalid request format.';
    if (isRefusal) {
      resultValue.textContent = 'Refused';
      if (resultStat) resultStat.setAttribute('data-tone', 'destructive');
      refusalAlert.hidden = false;
      refusalText.textContent = answer;
      const hint = REFUSALS[answer];
      if (hint) {
        const err = document.getElementById('field-' + hint + '-error');
        const wrap = document.getElementById('field-' + hint + '-field');
        if (err) { err.textContent = answer; err.hidden = false; }
        if (wrap) wrap.setAttribute('data-invalid', 'true');
      }
    } else {
      resultValue.textContent = answer;
      const tone = TONES[answer] || 'brand';
      if (resultStat) resultStat.setAttribute('data-tone', tone);
    }
    protocolTrace.textContent = 'Request "' + line + '" -> "' + answer + '"';
    if (isRefusal) refusalTotal += 1;
    historyEntries.unshift({ request: line, answer, refused: isRefusal });
    if (summaryLatest) summaryLatest.textContent = isRefusal ? 'Refused' : answer;
    if (summaryCount) summaryCount.textContent = String(historyEntries.length);
    if (summaryRefusals) summaryRefusals.textContent = String(refusalTotal);
    if (replyThread) {
      replyThread.append(h('li', { slot: 'bubble', from: 'me' }, line));
      replyThread.append(h('li', { slot: 'bubble', from: 'them', ...(isRefusal ? { 'data-failed': true } : {}) }, answer));
    }
    renderHistory();
  } catch (error) {
    refusalAlert.hidden = false;
    refusalText.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    submitBtn.disabled = false;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  evaluateCurrent();
});

if (LIVE_CALC) {
  let calcTimer = null;
  form.addEventListener('input', () => {
    if (calcTimer) clearTimeout(calcTimer);
    calcTimer = setTimeout(() => evaluateCurrent(), 80);
  });
  form.addEventListener('change', () => evaluateCurrent());
}

resetBtn.addEventListener('click', () => {
  form.reset();
  clearErrors();
  evaluateCurrent();
});

evaluateCurrent();
`,isAuthoredApp:!1}}var zt=new WeakMap;function Bt(e){if(zt.has(e))return zt.get(e)??null;let t=Vt(e);return zt.set(e,t),t}function Vt(e){if(!vt(e))return null;let{source:t,theoremMap:a}=Pt(e),o=Ft(e),{idsToml:s,featureGherkin:c,conformanceMd:l}=It(e,a),u=Lt(e),{indexHtml:d,stylesCss:f,appJs:p,isAuthoredApp:m}=Rt(e),h=bt(e),g=new Map([[`index.html`,Et.encode(d)],[`app.js`,Et.encode(p)],...f===null?[]:[[`styles.css`,Et.encode(f)]]]),_=Et.encode(u),v=m?null:r(g,_),y=m?[]:i(g,_),b=n(_),x={"src/App.lex.tex":t,"design/theme.json":u,"view/index.html":d,...f===null?{}:{"view/styles.css":f},"view/app.js":p};return{files:{"prism.toml":o,"app/src/App.lex.tex":t,"app/design/theme.json":u,"app/view/index.html":d,...f===null?{}:{"app/view/styles.css":f},"app/view/app.js":p,"model/ids.toml":s,"features/suites/app.feature":c,"CONFORMANCE.md":l,"model/concept-opm.json":`${JSON.stringify(e.concept,null,2)}\n`,"model/security-stride.json":`${JSON.stringify({assuranceLevel:e.security.assuranceLevel,trustBoundaries:h.trustBoundaries,threats:e.security.threats},null,2)}\n`,"model/standards-routing.json":`${JSON.stringify({summary:h.summary,coreSpine:h.coreSpine.map(e=>({id:e.authority.id,name:e.authority.name,settled:e.settledCount,total:e.totalCount})),applicableLayered:h.activeLayeredStandards.map(e=>({id:e.authority.id,name:e.authority.name,triggeredBy:e.triggeredBy,reason:e.reason,settled:e.settledCount,total:e.totalCount})),excluded:h.excludedStandards.map(e=>({id:e.authority.id,name:e.authority.name,rationale:e.exclusionRationale}))},null,2)}\n`,"model/requirements.json":`${JSON.stringify(e.requirements,null,2)}\n`,"model/admissions.json":`${JSON.stringify(e.admissions,null,2)}\n`,"model/owner-decisions.json":`${JSON.stringify(e.decisions,null,2)}\n`},appFiles:x,compiledCss:f??v?.css??``,compiledUiJs:v?.js??``,designSlots:v?.slots??[],designDiagnostics:y,themeModes:b.modes,theoremMap:a}}export{S as C,l as D,c as E,u as O,te as S,g as T,Le as _,et as a,ne as b,J as c,Je as d,U as f,Ie as g,Fe as h,ut as i,a as k,Qe as l,Pe as m,Tt as n,lt as o,st as p,bt as r,tt as s,Bt as t,Ke as u,_e as v,_ as w,ve as x,se as y};