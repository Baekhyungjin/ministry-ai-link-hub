import { firebaseConfig, adminEmail } from './firebase-config.js';
const SDK='https://www.gstatic.com/firebasejs/13.1.0/';
let clientPromise,seedPromise;
const categories=['성경·설교','교회·심방','교육·자료','콘텐츠·디자인','업무·문서','음악·예배','연구소·커뮤니티','개발·오픈소스','출간','비영리 혜택'];
const text=(v,n=500)=>String(v??'').trim().slice(0,n);
function urlValue(v,optional=false){
 if(optional&&!String(v||'').trim())return '';
 let u;try{u=new URL(String(v).trim());}catch{throw Error('http:// 또는 https://로 시작하는 올바른 주소를 입력해 주세요.');}
 if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.href.length>1500)throw Error('공개 웹 주소만 등록할 수 있습니다. 인증 정보가 담긴 주소는 등록하지 마세요.');
 for(const k of [...u.searchParams.keys()])if(k==='fbclid'||k==='ref'||k.startsWith('utm_'))u.searchParams.delete(k);
 return u.href;
}
function canonical(v){let u=new URL(urlValue(v));u.hash='';return u.href.replace(/\/$/,'');}
async function hash(v){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
function isAdmin(u){return !!(u&&u.email===adminEmail&&u.emailVerified&&u.providerData.some(p=>p.providerId==='google.com'));}
async function client(){
 if(!clientPromise)clientPromise=(async()=>{const [a,b,d]=await Promise.all([import(SDK+'firebase-app.js'),import(SDK+'firebase-auth.js'),import(SDK+'firebase-firestore.js')]);const app=a.initializeApp(firebaseConfig);return {a:b,d,auth:b.getAuth(app),db:d.getFirestore(app)};})();
 return clientPromise;
}
function seed(){return seedPromise??=(fetch('./data.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('기본 목록을 불러오지 못했습니다.');return r.json();}));}
function plain(doc){const x=doc.data();for(const k of ['createdAt','updatedAt','reviewedAt','resolvedAt'])if(x[k]?.toDate)x[k]=x[k].toDate().toISOString();return {...x,id:doc.id};}
function merge(base,overrides,includeArchived=false){const map=new Map(base.map(x=>[x.id,x]));for(const r of overrides)map.set(r.id,{...map.get(r.id),...r});return [...map.values()].filter(r=>includeArchived||!r.archived);}
function nice(e){const c=e?.code||'';if(c.includes('permission-denied'))return Error('등록이 차단되었습니다. 이미 제출한 주소이거나 60초 제한일 수 있습니다. 잠시 뒤 확인해 주세요.');if(c.includes('unauthorized-domain'))return Error('이 도메인의 관리자 로그인이 아직 허용되지 않았습니다.');if(c.includes('popup-blocked'))return Error('팝업을 허용한 뒤 다시 로그인해 주세요.');if(c.includes('popup-closed'))return Error('로그인 창이 닫혔습니다.');if(c.includes('network'))return Error('네트워크 연결을 확인하고 다시 시도해 주세요.');return e instanceof Error?e:Error('요청을 처리하지 못했습니다.');}
export function subscribeLinks(onData,onError=()=>{}){
 let stopped=false,unsub=()=>{};seed().then(x=>{if(!stopped)onData(x,{source:'seed'});}).catch(onError);
 Promise.all([seed(),client()]).then(([s,c])=>{if(stopped)return;unsub=c.d.onSnapshot(c.d.collection(c.db,'links'),{includeMetadataChanges:true},snap=>{if(!stopped)onData(merge(s,snap.docs.map(plain)),{source:snap.metadata.fromCache?'seed':'live'});},e=>{if(!stopped)onError(nice(e));});}).catch(e=>{if(!stopped)onError(nice(e));});return()=>{stopped=true;unsub();};
}
export function onAuth(cb){let stop=false,un=()=>{};client().then(c=>{if(!stop)un=c.a.onAuthStateChanged(c.auth,u=>cb(u,isAdmin(u)));}).catch(()=>{if(!stop)cb(null,false);});return()=>{stop=true;un();};}
export async function adminLogin(){try{const c=await client();const p=new c.a.GoogleAuthProvider();p.setCustomParameters({prompt:'select_account'});return await c.a.signInWithPopup(c.auth,p);}catch(e){throw nice(e);}}
export async function adminLogout(){const c=await client();await c.a.signOut(c.auth);}
async function member(){const c=await client();await c.auth.authStateReady();if(!c.auth.currentUser)await c.a.signInAnonymously(c.auth);return c;}
async function requireAdmin(){const c=await client();await c.auth.authStateReady();if(!isAdmin(c.auth.currentUser))throw Error('지정된 관리자 계정으로 로그인해 주세요.');return c;}
async function allLinks(includeArchived=false){const [s,c]=await Promise.all([seed(),client()]);const q=await c.d.getDocsFromServer(c.d.collection(c.db,'links'));return merge(s,q.docs.map(plain),includeArchived);}
function trap(v){if(v.website)throw Error('자동 등록 요청을 처리할 수 없습니다.');}
export async function submitLink(v){
 trap(v);if(v.consent!==true)throw Error('공개 등록 안내에 동의해 주세요.');const title=text(v.title,100),description=text(v.description,500),url=urlValue(v.url);
 if(!title||!description||!categories.includes(v.category))throw Error('이름, 설명, 분류를 확인해 주세요.');
 try{const c=await member();const existing=await allLinks(true);if(existing.some(x=>canonical(x.url)===canonical(url)))throw Error('이미 목록에 등록된 주소입니다. 수정·오류 제보를 이용해 주세요.');
 const id='u_'+await hash(canonical(url));const b=c.d.writeBatch(c.db);b.set(c.d.doc(c.db,'submissions',id),{title,url,description,category:v.category,claimedOwner:text(v.claimedOwner,100),attributionUrl:urlValue(v.attributionUrl,true),consent:true,status:'pending',submitterUid:c.auth.currentUser.uid,createdAt:c.d.serverTimestamp()});b.set(c.d.doc(c.db,'rates',c.auth.currentUser.uid),{lastAt:c.d.serverTimestamp(),targetCollection:'submissions',targetId:id});await b.commit();return{id};}catch(e){throw nice(e);}
}
export async function submitReport(v){trap(v);if(!['오류','제작자 정정','부적절한 링크','기타'].includes(v.kind)||!text(v.message,1000))throw Error('제보 종류와 내용을 확인해 주세요.');try{const c=await member();const ref=c.d.doc(c.d.collection(c.db,'reports'));const b=c.d.writeBatch(c.db);b.set(ref,{linkId:text(v.linkId,100),kind:v.kind,message:text(v.message,1000),status:'open',submitterUid:c.auth.currentUser.uid,createdAt:c.d.serverTimestamp()});b.set(c.d.doc(c.db,'rates',c.auth.currentUser.uid),{lastAt:c.d.serverTimestamp(),targetCollection:'reports',targetId:ref.id});await b.commit();return{id:ref.id};}catch(e){throw nice(e);}}
export async function loadPending(){const c=await requireAdmin();const s=await c.d.getDocsFromServer(c.d.query(c.d.collection(c.db,'submissions'),c.d.where('status','==','pending')));return s.docs.map(plain).sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));}
export async function loadReports(){const c=await requireAdmin();const s=await c.d.getDocsFromServer(c.d.query(c.d.collection(c.db,'reports'),c.d.where('status','==','open')));return s.docs.map(plain);}
export async function loadAllLinks(){await requireAdmin();return allLinks(true);}
function linkFields(v,id){const category=categories.includes(v.category)?v.category:'교육·자료';const title=text(v.title,100);if(!title)throw Error('링크 이름이 필요합니다.');return{id,title,url:urlValue(v.url),description:text(v.description,500),category,group:text(v.group||'커뮤니티 제안',100),owner:text(v.owner||'확인 필요',150),attributionStatus:['제작 명시','운영·제공 표시','저장소 계정','사용자 제공','확인 필요'].includes(v.attributionStatus)?v.attributionStatus:'확인 필요',evidence:text(Array.isArray(v.evidence)?v.evidence.join(' / '):v.evidence,2500),availability:text(v.availability||'확인 필요',100),checkedAt:text(v.checkedAt,30),reviewNote:text(v.reviewNote,1000),featured:!!v.featured,archived:!!v.archived,invitation:!!v.invitation};}
function audit(c,b,action,id){b.set(c.d.doc(c.d.collection(c.db,'audit')),{action,targetId:id,actor:c.auth.currentUser.uid,at:c.d.serverTimestamp()});}
export async function approveSubmission(id,v){try{const c=await requireAdmin();const publicRef=c.d.doc(c.d.collection(c.db,'links'));const link=linkFields(v,publicRef.id);const all=await allLinks(true);if(all.some(x=>canonical(x.url)===canonical(link.url)))throw Error('이미 등록된 주소입니다. 기존 항목을 수정해 주세요.');await c.d.runTransaction(c.db,async tx=>{const sourceRef=c.d.doc(c.db,'submissions',id);const source=await tx.get(sourceRef);if(!source.exists()||source.data().status!=='pending')throw Error('이미 처리된 제안입니다. 목록을 새로고침해 주세요.');tx.set(publicRef,{...link,updatedAt:c.d.serverTimestamp()});tx.update(sourceRef,{status:'approved',publicId:publicRef.id,reviewedAt:c.d.serverTimestamp()});tx.set(c.d.doc(c.d.collection(c.db,'audit')),{action:'approve',targetId:publicRef.id,submissionId:id,actor:c.auth.currentUser.uid,at:c.d.serverTimestamp()});});return{id:publicRef.id};}catch(e){throw nice(e);}}
export async function rejectSubmission(id){const c=await requireAdmin();const b=c.d.writeBatch(c.db);b.update(c.d.doc(c.db,'submissions',id),{status:'rejected',reviewedAt:c.d.serverTimestamp()});audit(c,b,'reject',id);await b.commit();}
export async function saveLink(v){try{const c=await requireAdmin();if(!/^[a-zA-Z0-9_-]{1,100}$/.test(v.id))throw Error('항목 ID가 올바르지 않습니다.');const link=linkFields(v,v.id);const all=await allLinks(true);if(all.some(x=>x.id!==v.id&&canonical(x.url)===canonical(link.url)))throw Error('동일한 주소의 다른 항목이 있습니다.');const b=c.d.writeBatch(c.db);b.set(c.d.doc(c.db,'links',v.id),{...link,updatedAt:c.d.serverTimestamp()});audit(c,b,v.archived?'archive':'edit',v.id);await b.commit();}catch(e){throw nice(e);}}
export async function resolveReport(id){const c=await requireAdmin();const b=c.d.writeBatch(c.db);b.update(c.d.doc(c.db,'reports',id),{status:'resolved',resolvedAt:c.d.serverTimestamp()});audit(c,b,'resolve-report',id);await b.commit();}
