/* Payslip Desk – Firebase layer: Google login, roles, shared settings, month lock / Final, records, archive. */
import { firebaseConfig, MAIN_OWNER } from "./firebase-config.js";

const FB_VER = "10.12.2";
const params = new URLSearchParams(location.search);
const MOCK = params.get("mock") && ["localhost","127.0.0.1","app"].includes(location.hostname);
const MAX_MANAGERS = 5;
const KEEP_MONTHS = 12;

let DB = null;                 // data adapter (Firebase or in-memory mock for local testing)
const me = { email:"", name:"", role:"" };   // role: main | owner | manager
const cache = { masters:{}, monthDoc:null, ctxKey:"", mailer:{}, users:[], months:[], logs:[], payMail:{}, pending:[] };
const ui = { emp:{ filter:"active", edit:null, leftAsk:null, delAsk:null, msg:"" }, tpl:null, tab:"payslips", finalAsk:false, recBusy:null, recMsg:"", archive:null, peopleMsg:"", coMsg:"" };

const H = window.PSD_HOOKS;
const $ = s => document.querySelector(s);
const esc = s => String(s==null?"":s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const isOwner = () => me.role==="main" || me.role==="owner";
const ymOf = (y,m) => `${y}-${String(m).padStart(2,"0")}`;
const ymLabel = ym => { const [y,m]=ym.split("-").map(Number); return `${MONTHS[m-1]} ${y}`; };
const curYm = () => ymOf(state.y, state.m);
const when = iso => { if(!iso) return ""; const d=new Date(iso); return d.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"})+" "+d.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}); };
function toast(msg, bad){ const t=$("#toast"); t.textContent=msg; t.className="toast show"+(bad?" bad":""); clearTimeout(toast._t); toast._t=setTimeout(()=>t.className="toast",4200); }
const fail = (what) => (err) => { console.error(err); toast(`${what}: ${err && err.code==="permission-denied" ? "you don't have permission for this." : (err && err.message) || err}`, true); };

/* ---------------- Data adapters ---------------- */
async function firebaseAdapter(){
  const base = `https://www.gstatic.com/firebasejs/${FB_VER}`;
  const [{ initializeApp }, A, F] = await Promise.all([ import(`${base}/firebase-app.js`), import(`${base}/firebase-auth.js`), import(`${base}/firebase-firestore.js`) ]);
  const app = initializeApp(firebaseConfig); const auth = A.getAuth(app); const db = F.getFirestore(app);
  const ref = p => F.doc(db, ...p.split("/"));
  const col = p => F.collection(db, ...p.split("/"));
  return {
    onAuth: cb => A.onAuthStateChanged(auth, u => cb(u ? { email:(u.email||"").toLowerCase(), name:u.displayName||u.email, verified:u.emailVerified } : null)),
    signIn: () => A.signInWithPopup(auth, new A.GoogleAuthProvider()),
    signOut: () => A.signOut(auth),
    get: async p => { const s = await F.getDoc(ref(p)); return s.exists() ? s.data() : null; },
    set: (p, d, merge=true) => F.setDoc(ref(p), d, { merge }),
    del: p => F.deleteDoc(ref(p)),
    list: async (p, o={}) => { let q = col(p); const parts=[]; if(o.where) parts.push(F.where(o.where[0], o.where[1], o.where[2])); if(o.orderBy) parts.push(F.orderBy(o.orderBy, o.dir||"asc")); if(o.limit) parts.push(F.limit(o.limit)); if(parts.length) q = F.query(q, ...parts);
      const s = await F.getDocs(q); return s.docs.map(d => ({ id:d.id, ...d.data() })); },
    add: (p, d) => F.addDoc(col(p), d),
    batch: async ops => { for(let i=0;i<ops.length;i+=450){ const b = F.writeBatch(db); ops.slice(i,i+450).forEach(o => o.op==="del" ? b.delete(ref(o.p)) : b.set(ref(o.p), o.d, { merge:o.merge!==false })); await b.commit(); } }
  };
}
/* In-memory stand-in used only for local testing (?mock=owner|manager|stranger on localhost). Mirrors the security rules. */
function mockAdapter(kind){
  const W = window.__MOCKDB = JSON.parse(sessionStorage.getItem("mockdb")||"{}");
  const save = () => sessionStorage.setItem("mockdb", JSON.stringify(W));
  const email = kind==="owner" ? MAIN_OWNER : kind==="owner2" ? "owner2@gmail.com" : kind==="manager" ? "manager1@gmail.com" : "stranger@gmail.com";
  if(!sessionStorage.getItem("mockseed")){ W["users/manager1@gmail.com"] = { role:"manager" }; W["users/owner2@gmail.com"] = { role:"owner" }; sessionStorage.setItem("mockseed","1"); save(); }
  const role = () => email===MAIN_OWNER ? "owner" : (W["users/"+email]||{}).role;
  const deny = () => { const e = new Error("Missing or insufficient permissions."); e.code="permission-denied"; throw e; };
  const member = () => !!role();
  const owner = () => role()==="owner";
  const canWrite = (p, op, d) => {
    const s = p.split("/");
    if(!member()) return false;
    if(s[0]==="users") return owner() && s[1]!==MAIN_OWNER && (op==="del" || ["owner","manager"].includes(d.role));
    if(s[0]==="config") return owner();
    if(s[0]==="logs") return op!=="del" ? (op==="add" ? d.by===email : owner()) : owner();
    if(s[0]==="companies"){
      if(s.length===2) return owner();
      if(s[2]==="employees"){ if(op==="del") return owner(); if(owner()) return true; const cur = W[p]||{};
        return ["rate","payType"].every(k => !d || !(k in d) || (d[k]==null && cur[k]==null) || d[k]===cur[k]); }
      if(["prefs","colmap"].includes(s[2])) return true;
      if(s[2]==="months"){
        const mp = s.slice(0,4).join("/"); const cur = W[mp];
        if(s.length===4){ if(op==="del") return owner(); if(!cur) return true; if(owner() || cur.status!=="final") return true; return !!d && Object.keys(d).every(k=>["mailReq","mailPending"].includes(k)); }
        if(op==="del") return owner(); return owner() || !cur || cur.status!=="final";
      }
    }
    return false;
  };
  const merge = (a,b) => { const o = Object.assign({}, a); for(const k in b){ o[k] = (b[k] && typeof b[k]==="object" && !Array.isArray(b[k]) && o[k] && typeof o[k]==="object") ? merge(o[k], b[k]) : b[k]; } return o; };
  const clone = x => JSON.parse(JSON.stringify(x));
  return {
    onAuth: cb => { setTimeout(()=> cb(sessionStorage.getItem("mockout") ? null : { email, name: kind, verified:true }), 0); },
    signIn: async () => { sessionStorage.removeItem("mockout"); location.reload(); },
    signOut: async () => { sessionStorage.setItem("mockout","1"); location.reload(); },
    get: async p => { if(!member()) deny(); if(p==="config/mailer" && !owner()) deny(); return W[p] ? clone(W[p]) : null; },
    set: async (p, d, m=true) => { if(!canWrite(p, "set", d)) deny(); W[p] = m ? merge(W[p]||{}, clone(d)) : clone(d); save(); },
    del: async p => { if(!canWrite(p, "del")) deny(); delete W[p]; save(); },
    list: async (p, o={}) => { if(!member()) deny(); const n = p.split("/").length; let r = Object.keys(W).filter(k => k.startsWith(p+"/") && k.split("/").length===n+1).map(k => ({ id:k.split("/").pop(), ...clone(W[k]) }));
      if(o.where) r = r.filter(x => x[o.where[0]]===o.where[2]);
      if(o.orderBy) r.sort((a,b)=> (a[o.orderBy]>b[o.orderBy]?1:a[o.orderBy]<b[o.orderBy]?-1:0) * (o.dir==="desc"?-1:1)); if(o.limit) r = r.slice(0,o.limit); return r; },
    add: async (p, d) => { if(!canWrite(p+"/x", "add", d)) deny(); W[p+"/"+Math.random().toString(36).slice(2,10)] = clone(d); save(); },
    batch: async ops => { for(const o of ops) if(!canWrite(o.p, o.op==="del"?"del":"set", o.d)) deny(); for(const o of ops){ if(o.op==="del") delete W[o.p]; else W[o.p] = o.merge===false ? clone(o.d) : merge(W[o.p]||{}, clone(o.d)); } save(); }
  };
}

/* ---------------- Hooks used by the payslip core ---------------- */
const coFromKey = k => k.split(":")[0];
H.canEditSettings = () => isOwner();
H.onSettings = (s) => { DB.set("config/settings", { ...s, updatedBy:me.email, updatedAt:new Date().toISOString() }).then(()=>toast("Rates saved for everyone.")).catch(fail("Could not save the rates")); };
H.onOver = (k, v) => { const [co, n] = k.split(":"); DB.set(`companies/${co}/prefs/${n}`, v).catch(fail("Could not save the choice")); };
H.onMo = (k, v) => { const [co, ym, n] = k.split(":"); if(cache.monthDoc && cache.monthDoc.status==="final"){ toast("This month is Final, so changes are not saved.", true); return; }
  DB.set(`companies/${co}/months/${ym}`, { status:"open", mo:{ [n]: v } }).catch(fail("Could not save")); };
H.onColmap = (co, map) => { DB.set(`companies/${co}/colmap/map`, { map: map||{} }, false).catch(fail("Could not save the column choice")); };
/* Employee details saved for everyone. Blank cells never wipe a saved name, category, pay type, salary, status or email.
   A manager's salary / pay type change waits for an owner's approval (pendingRate). */
const KEEP_IF_BLANK = ["name","category","payType","rate","status","email"];
const PT_LABEL = { fixed:"Fixed", ot:"OT", daily:"Daily" };
function masterOps(co, map, how){
  const cur = cache.masters[co] || {}; const ops = []; let pend = 0; const at = new Date().toISOString();
  const mm = Object.assign({}, cur);
  Object.entries(map).forEach(([n, o]) => {
    const old = cur[n] || {}; const d = {};
    for(const k in o){ let v = o[k]; if(v===undefined) continue; if(v instanceof Date) v = v.toISOString();
      if(KEEP_IF_BLANK.includes(k) && (v==null || v==="")) continue; d[k] = v; }
    if(!isOwner()){ const ch = {};
      ["rate","payType"].forEach(k => { if(k in d){ if(d[k]!==(old[k]??null)) ch[k] = d[k]; delete d[k]; } });
      if(Object.keys(ch).length){ d.pendingRate = Object.assign({ rate:old.rate??null, payType:old.payType??null }, ch, { by:me.email, name:me.name, at }); pend++; } }
    if(!old.status && !d.status) d.status = "active";
    if(!Object.keys(d).length) return;
    ops.push({ p:`companies/${co}/employees/${n}`, d });
    const nd = Object.assign({}, d); ["doj","leftOn"].forEach(k=>{ if(typeof nd[k]==="string") nd[k] = new Date(nd[k]); });
    mm[n] = Object.assign({}, old, nd);
  });
  return { ops, mm, pend };
}
H.onMaster = (map) => {
  const co = state.company; const { ops, mm, pend } = masterOps(co, map);
  cache.masters[co] = mm; state.parsed.master = mm;
  if(!ops.length) return;
  DB.batch(ops).then(()=>{ toast(`Saved details of ${ops.length} employees for everyone.${pend? ` ${pend} salary/pay type change${pend>1?"s wait":" waits"} for an owner's approval.`:""}`);
      state.files.master = `Saved details · ${Object.keys(mm).length} employees`; renderFiles(); renderTplBox(); if(ui.tab==="employees") renderEmployees(); renderTabs();
      if(pend) DB.add("logs", { co, action:"rateRequest", by:me.email, name:me.name, at:new Date().toISOString(), count:pend }).catch(()=>{}); })
    .catch(fail("Could not save employee details"));
};
/* After a salary sheet is read: fill gaps in the employee list from it (name, category, pay type, order; salary only by owners). */
function syncFromSalary(){
  if(state.example || !state.emps.length) return;
  const co = state.company, m = cache.masters[co] || {}; const map = {};
  state.emps.forEach(e => { const n = norm(e.name), x = m[n]; if(!x) return; const o = {};
    if(!x.name) o.name = e.name; if(!x.category) o.category = e.group; if(!x.payType && e.payType) o.payType = PT_LABEL[e.payType];
    if(x.sheetRow == null || x.sheetRow !== (e.group==="pf"?0:1000)+e.row) o.sheetRow = (e.group==="pf"?0:1000)+e.row;
    if(x.rate==null && e.rate>0 && isOwner()) o.rate = e.rate;
    if(Object.keys(o).length) map[n] = o; });
  if(!Object.keys(map).length) return;
  const { ops, mm } = masterOps(co, map); cache.masters[co] = mm; state.parsed.master = mm;
  if(ops.length) DB.batch(ops).catch(()=>{});
}
H.extraNotices = () => {
  if(state.example || !state.emps.length) return "";
  const co = state.company, m = cache.masters[co] || {}; const out = [];
  const fresh = state.emps.filter(e => !m[norm(e.name)]);
  if(fresh.length) out.push(`<div class="notice warn"><b>${fresh.length} ${fresh.length>1?"people are":"person is"} not in Employee details:</b> ${fresh.slice(0,10).map(e=>esc(e.name)).join(", ")}${fresh.length>10?"…":""}. <button class="btn sm" type="button" data-act="empAddFromSheet">Add ${fresh.length>1?"them":"them"} to Employee details</button><div class="hint">Their category, pay type and salary are taken from this sheet${isOwner()?"":" (salary and pay type wait for an owner's approval)"}. Fill in email and the rest under Employees.</div></div>`);
  const diff = state.emps.filter(e => { const x = m[norm(e.name)]; return x && x.rate>0 && e.rate>0 && Math.abs(x.rate - e.rate) > 0.5; });
  if(diff.length) out.push(`<div class="notice info"><b>Salary in this sheet differs from Employee details</b> for ${diff.slice(0,8).map(e=>`${esc(e.name)} (sheet ₹${Number(e.rate).toLocaleString("en-IN")}, details ₹${Number(m[norm(e.name)].rate).toLocaleString("en-IN")})`).join(", ")}${diff.length>8?"…":""}. If it's a raise, update it under Employees so next month's sheet has it.</div>`);
  const left = state.emps.filter(e => { const x = m[norm(e.name)]; return x && x.status==="left" && x.leftOn && new Date(x.leftOn) < new Date(state.y, state.m-1, 1); });
  if(left.length) out.push(`<div class="notice warn">Marked as left before ${esc(MONTHS[state.m-1])}: ${left.map(e=>esc(e.name)).join(", ")}. Check the sheet, or mark them active again under Employees.</div>`);
  return out.join("");
};
H.onCompany = () => { useMaster(); setTimeout(()=>{ renderTabs(); renderTplBox(); if(ui.tab==="records") loadRecords(); if(ui.tab==="employees"){ ui.emp.edit=null; renderEmployees(); } }, 0); };
H.onContext = () => { if(state.example) return; const key = `${state.company}:${curYm()}`; if(key===cache.ctxKey) return; cache.ctxKey = key; loadMonth(state.company, curYm()); };
H.onSalaryLoaded = () => { if(state.example) return; const ym=curYm(), co=state.company;
  syncFromSalary();
  setTimeout(async ()=>{ await loadMonth(co, ym); const md = cache.monthDoc;
    if(md && md.status==="final") return;
    DB.set(`companies/${co}/months/${ym}`, { status:"open", lock:{ by:me.email, name:me.name, at:new Date().toISOString() } }).catch(()=>{}); }, 0); };
H.monthGate = () => {
  const md = cache.monthDoc; const co = COMPANIES[state.company].name; const ml = `${MONTHS[state.m-1]} ${state.y}`;
  if(md && md.status==="final") return { block:true, html:`<div class="notice info" style="margin-bottom:12px"><b>${esc(ml)} is Final for ${esc(co)}.</b> Marked Final by ${esc(md.finalByName||md.finalBy||"")} on ${esc(when(md.finalAt))}. To email the payslips to employees, or get them again, go to <button class="link" type="button" data-act="goRecords">Records</button>${isOwner()? ", or reopen the month there to make changes":". To change anything, ask an owner to reopen the month"}.</div>` };
  if(md && md.lock && md.lock.by!==me.email && (Date.now()-new Date(md.lock.at).getTime()) < 3*3600e3) return { block:false, html:`<div class="notice warn" style="margin-bottom:12px"><b>${esc(md.lock.name||md.lock.by)}</b> started ${esc(ml)} for ${esc(co)} at ${esc(when(md.lock.at))}. Check with them before making payslips, so the work isn't done twice.</div>` };
  return { block:false, html:"" };
};
H.genExtra = () => {
  const g = state.gen; if(!g || g.busy || g.error) return "";
  const md = cache.monthDoc; if(md && md.status==="final") return "";
  const ml = `${MONTHS[state.m-1]} ${state.y}`;
  if(!ui.finalAsk) return `<div class="finalbox"><div><b>Payslips are correct?</b><div class="hint">The figures are saved, so these payslips can be made again from Records. Mark ${esc(ml)} as Final to lock the month; then email the payslips to employees from Records → Email payslips. Final months are kept for ${KEEP_MONTHS} months.</div></div><button class="btn" type="button" data-act="finalAsk">Mark ${esc(ml)} as Final</button></div>`;
  return `<div class="finalbox ask"><div><b>Lock ${esc(ml)} for ${esc(COMPANIES[state.company].name)}?</b><div class="hint">${state.emps.filter(included).length} payslips will be saved. After this only an owner can reopen the month.</div></div><div class="row"><button class="btn primary" type="button" data-act="finalDo">Yes, mark Final</button><button class="btn" type="button" data-act="finalCancel">Cancel</button></div></div>`;
};
/* Saves every payslip's figures under the month, tagged with this run, so Records → Re-make works for Open and Final months alike.
   Only records whose run matches the month's run are used, so people left out of a later run are never re-made. */
function recordOps(co, ym, inc, at){
  const c = COMPANIES[co]; const coSnap = { name:c.name, legal:c.legal, addr:c.addr, phone:c.phone, email:c.email, gstin:c.gstin, pfCode:c.pfCode, esiCode:c.esiCode };
  const ops = inc.map((e,i)=>({ p:`companies/${co}/months/${ym}/records/${norm(e.name)}_${e.group}`, d:Object.assign(snapshotEmp(e), {order:i, run:at}), merge:false }));
  return { ops, month:{ run:at, settings:Object.assign({},S), company:coSnap } };
}
H.onGenerated = ({count, total}) => {
  const co = state.company, ym = curYm(); const rec = { by:me.email, name:me.name, at:new Date().toISOString(), count, total };
  const { ops, month } = recordOps(co, ym, state.emps.filter(included), rec.at);
  ops.push({ p:`companies/${co}/months/${ym}`, d:Object.assign({ status:"open", lastMade:rec }, month) });
  DB.batch(ops).then(()=>{ cache.monthDoc = Object.assign({}, cache.monthDoc||{}, { status:"open", lastMade:rec }, month); toast(`Saved the figures of ${count} payslips. They can be made again from Records.`); })
    .catch(fail("Could not save the payslip figures (the PDFs are still ready to save)"));
  DB.add("logs", { co, month:ym, action:"made", by:me.email, name:me.name, at:rec.at, count, total }).catch(()=>{});
  ui.finalAsk = false;
};
H.onClick = (t) => {
  const a = t.dataset.act; if(!a) return false;
  const fn = ACTIONS[a]; if(fn){ fn(t); return true; } return false;
};

/* ---------------- Loading shared data ---------------- */
function useMaster(){ const m = cache.masters[state.company] || {}; state.parsed.master = Object.keys(m).length ? m : null; state.files.master = Object.keys(m).length ? `Saved details · ${Object.keys(m).length} employees` : null; }
async function loadMonth(co, ym){
  try{ const d = await DB.get(`companies/${co}/months/${ym}`); if(co!==state.company || ym!==curYm()) return;
    cache.monthDoc = d; ui.finalAsk = false;
    Object.keys(state.mo).filter(k=>k.startsWith(`${co}:${ym}:`)).forEach(k=>delete state.mo[k]);
    if(d && d.mo) Object.entries(d.mo).forEach(([n,v])=> state.mo[`${co}:${ym}:${n}`] = v);
    refresh(); }
  catch(e){ console.error(e); }
}
async function loadShared(){
  const settings = await DB.get("config/settings");
  if(settings){ const s = Object.assign({}, DEF); for(const k in DEF) if(settings[k]!==undefined) s[k]=settings[k]; S = s; }
  else if(isOwner()) await DB.set("config/settings", { ...DEF });
  if(isOwner()){ try{ cache.mailer = (await DB.get("config/mailer")) || {}; }catch(e){ cache.mailer = {}; } }
  for(const co of Object.keys(COMPANIES)){
    const d = await DB.get(`companies/${co}`);
    const fields = ["name","legal","addr","phone","email","gstin","pfCode","esiCode"];
    if(d) fields.forEach(f=>{ if(d[f]!==undefined) COMPANIES[co][f]=d[f]; });
    else if(isOwner()){ const o={}; fields.forEach(f=>o[f]=COMPANIES[co][f]); await DB.set(`companies/${co}`, o); }
    cache.payMail[co] = (d && d.payMail) || {};
    (await DB.list(`companies/${co}/prefs`)).forEach(p => { const {id, ...v} = p; state.over[`${co}:${id}`] = v; });
    const cm = await DB.get(`companies/${co}/colmap/map`); if(cm && cm.map) state.colmap[co] = cm.map;
    const emps = await DB.list(`companies/${co}/employees`); const m = {};
    emps.forEach(x => { const {id, ...v} = x; if(v.doj) v.doj = new Date(v.doj); if(v.leftOn) v.leftOn = new Date(v.leftOn); m[id] = v; }); cache.masters[co] = m;
    if(Object.values(m).some(v => !v.name || !v.category)) await backfillFromRecords(co).catch(()=>{});
  }
}

/* Older saved details have no name/category/pay type/salary: take them from the latest saved payslips once. */
async function backfillFromRecords(co){
  const months = (await DB.list(`companies/${co}/months`)).filter(x=>x.run).sort((a,b)=> a.id<b.id?1:-1); if(!months.length) return;
  const recs = (await DB.list(`companies/${co}/months/${months[0].id}/records`)).filter(r => r.run===months[0].run);
  const m = cache.masters[co]; const map = {};
  recs.forEach(r => { const n = norm(r.name); const x = m[n]; const o = {};
    if(!x){ o.name = r.name; o.category = r.group; if(r.payType) o.payType = PT_LABEL[r.payType]; if(isOwner() && r.rate>0) o.rate = r.rate; o.sheetRow = (r.group==="pf"?0:1000) + (r.order||0); map[n] = o; return; }
    if(!x.name) o.name = r.name; if(!x.category) o.category = r.group; if(!x.payType && r.payType) o.payType = PT_LABEL[r.payType];
    if(x.rate==null && r.rate>0 && isOwner()) o.rate = r.rate; if(x.sheetRow==null) o.sheetRow = (r.group==="pf"?0:1000) + (r.order||0);
    if(Object.keys(o).length) map[n] = o; });
  const { ops, mm } = masterOps(co, map); cache.masters[co] = mm;
  if(ops.length) await DB.batch(ops);
}

/* ---------------- Tabs ---------------- */
function renderTabs(){
  // Managers only see Payslips and Records; People and Company details (incl. the archive email) are for owners.
  const tabs = [["payslips","Payslips"],["records","Records"],["employees","Employees"]].concat(isOwner()? [["people","People"],["company","Company details"]] : []);
  if(!tabs.some(([k])=>k===ui.tab)) ui.tab = "payslips";
  const ratePend = Object.values(cache.masters).reduce((s,m)=> s + Object.values(m||{}).filter(x=>x.pendingRate).length, 0);
  const badge = k => (k==="records" && isOwner() && cache.pending.length) ? ` <span class="pill act" title="Waiting for your approval">${cache.pending.length}</span>`
    : (k==="employees" && isOwner() && ratePend) ? ` <span class="pill act" title="Salary changes waiting for your approval">${ratePend}</span>` : "";
  $("#tabs").innerHTML = tabs.map(([k,t])=>`<button type="button" data-act="tab" data-tab="${k}" aria-pressed="${ui.tab===k}">${t}${badge(k)}</button>`).join("");
  ["payslips","records","employees","people","company"].forEach(k => $("#tab-"+k).hidden = ui.tab!==k);
  $("#who").innerHTML = `<span class="role ${me.role}">${me.role==="main"?"Main owner":me.role==="owner"?"Owner":"Manager"}</span><span class="em">${esc(me.email)}</span><button class="btn sm" type="button" data-act="signOut">Sign out</button>`;
}
function coSeg(){ return `<div class="seg" role="group" aria-label="Company">${Object.entries(COMPANIES).map(([k,c])=>`<button type="button" data-co="${k}" aria-pressed="${state.company===k}">${esc(c.name)}</button>`).join("")}</div>`; }
const monthAgeDue = ym => { const [y,m]=ym.split("-").map(Number); const now=new Date(); return (now.getFullYear()*12+now.getMonth()) - (y*12+m-1) > KEEP_MONTHS; };

/* ---------------- Records ---------------- */
async function loadRecords(){
  const co = state.company; $("#recBody").innerHTML = `<p class="hint">Loading…</p>`;
  try{
    cache.months = (await DB.list(`companies/${co}/months`)).sort((a,b)=> a.id<b.id?1:-1);
    cache.logs = (await DB.list("logs", { where:["co","==",co] })).sort((a,b)=> a.at<b.at?1:-1).slice(0,40);
    if(isOwner()) await loadPending();
  }catch(e){ fail("Could not load records")(e); cache.months=[]; cache.logs=[]; }
  if(ui.mail && ui.mail.co===co && !cache.months.some(m=>m.id===ui.mail.ym)) ui.mail = null;
  renderRecords();
}
function renderRecords(){
  const co = state.company; const months = cache.months;
  const due = months.filter(m=>m.status==="final" && monthAgeDue(m.id));
  const rows = months.map(m => {
    const st = m.status==="final" ? `<span class="pill ok">Final</span>` : `<span class="pill warn">Open</span>`;
    const made = m.lastMade ? `${esc(m.lastMade.count)} slips · ₹${Number(m.lastMade.total||0).toLocaleString("en-IN")}<br><span class="hint">by ${esc(m.lastMade.name||m.lastMade.by)} · ${esc(when(m.lastMade.at))}</span>` : `<span class="hint">Not made yet</span>`;
    const fin = m.status==="final" ? `${esc(m.finalByName||m.finalBy)}<br><span class="hint">${esc(when(m.finalAt))}</span>` : (m.lock ? `<span class="hint">Started by ${esc(m.lock.name||m.lock.by)} · ${esc(when(m.lock.at))}</span>` : "");
    const busy = ui.recBusy && ui.recBusy.ym===m.id;
    const acts = [];
    if(canRemake(m)) acts.push(`<button class="btn sm" type="button" data-act="remake" data-ym="${m.id}" ${ui.recBusy?"disabled":""}>Re-make payslips</button>`);
    if(m.status==="final") acts.push(`<button class="btn sm${m.mailPending&&isOwner()?" primary":""}" type="button" data-act="mailOpen" data-ym="${m.id}" ${ui.recBusy?"disabled":""}>Email payslips${mailSummary(m)}</button>`);
    if(m.status==="final" && isOwner()) acts.push(`<button class="btn sm" type="button" data-act="reopen" data-ym="${m.id}" ${ui.recBusy?"disabled":""}>Reopen</button>`);
    if(m.status==="final" && isOwner()) acts.push(`<button class="btn sm${monthAgeDue(m.id)?" primary":""}" type="button" data-act="archive" data-ym="${m.id}" ${ui.recBusy?"disabled":""}>Archive${monthAgeDue(m.id)?" (due)":""}</button>`);
    return `<tr><td><b>${esc(ymLabel(m.id))}</b>${monthAgeDue(m.id)&&m.status==="final"?`<br><span class="hint">Older than ${KEEP_MONTHS} months</span>`:""}</td><td>${st}</td><td>${made}</td><td>${fin}</td><td><div class="row" style="gap:6px">${acts.join("")}</div>${busy?`<div class="hint" style="margin-top:6px">${esc(ui.recBusy.msg||"")}</div>`:""}</td></tr>`;
  }).join("");
  const arch = (ui.archive && ui.archive.co===co ? archiveBox() : "") + (ui.mail && ui.mail.co===co ? mailBox() : "");
  const pend = isOwner() ? cache.pending.map(p=>`<div class="notice warn" style="margin-bottom:12px"><b>${esc(p.req.name||p.req.by)}</b> asked to email the ${esc(ymLabel(p.ym))} payslips of ${esc(COMPANIES[p.co].name)} to ${esc(p.req.count)} employee${p.req.count==1?"":"s"} (${esc(when(p.req.at))}). <button class="btn sm primary" type="button" data-act="mailOpen" data-co="${p.co}" data-ym="${p.ym}">Review and approve</button></div>`).join("") : "";
  const remade = ui.remade && ui.remade.co===co ? `<div class="finalbox"><div><b>${esc(ymLabel(ui.remade.ym))}: ${ui.remade.count} payslips made again from the saved records.</b></div><div class="row"><button class="btn primary" type="button" data-act="saveRemakeZip">Save payslips (.zip)</button><button class="btn" type="button" data-act="saveRemakeAll">Save print file (one PDF)</button></div></div>` : "";
  const logs = cache.logs.map(l=>`<tr><td>${esc(when(l.at))}</td><td>${esc(l.name||l.by)}</td><td>${esc({empAdd:"Added employees",empEdit:"Changed employee details",empLeft:"Marked as left",empActive:"Marked active again",empDelete:"Deleted employee",rateRequest:"Asked to change salary",rateApproved:"Approved salary change",rateRejected:"Rejected salary change",made:"Made payslips",final:"Marked Final",reopen:"Reopened",archived:"Archived and deleted",remade:"Re-made payslips",emailed:"Emailed payslips",mailRequest:"Asked to email payslips",mailRejected:"Rejected emailing",mailTest:"Sent test emails"}[l.action]||l.action)}</td><td>${esc(l.month?ymLabel(l.month):"")}</td><td class="n">${l.count!=null?esc(l.count):""}</td><td class="n">${l.total!=null?"₹"+Number(l.total).toLocaleString("en-IN"):""}</td></tr>`).join("");
  $("#recBody").innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:12px">${coSeg()}<span class="hint">Final months are kept for ${KEEP_MONTHS} months, then archived by email and deleted.</span></div>
    ${due.length && isOwner()? `<div class="notice warn" style="margin-bottom:12px"><b>${due.length} month${due.length>1?"s are":" is"} older than ${KEEP_MONTHS} months:</b> ${due.map(m=>esc(ymLabel(m.id))).join(", ")}. Archive ${due.length>1?"them":"it"} to ${esc(archiveTo())} and delete from the tool.</div>`:""}
    ${pend}${ui.recMsg? `<div class="notice info" style="margin-bottom:12px">${ui.recMsg}</div>`:""}
    ${remade}${arch}
    <div class="tablewrap"><table class="rev"><thead><tr><th>Month</th><th>Status</th><th>Payslips made</th><th>Final / started</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="hint" style="padding:16px">No months yet for ${esc(COMPANIES[co].name)}. Months appear here once a salary sheet is uploaded.</td></tr>`}</tbody></table></div>
    <div class="row" style="justify-content:space-between;align-items:center;margin:20px 0 8px"><h3 style="margin:0;font-family:var(--f-display);font-stretch:80%">Activity log</h3>${isOwner() && cache.logs.length? `<button class="btn sm" type="button" data-act="clearLog" ${ui.recBusy?"disabled":""}>${ui.clearLogAsk?"Click again to clear the log of both companies":"Clear activity log"}</button>`:""}</div>
    <div class="tablewrap"><table class="rev"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Month</th><th class="n">Slips</th><th class="n">Net pay</th></tr></thead><tbody>${logs || `<tr><td colspan="6" class="hint" style="padding:16px">Nothing yet.</td></tr>`}</tbody></table></div>`;
}
async function withMonthContext(ym, md, fn){
  const saved = { S, y:state.y, m:state.m, ex:state.example, co:Object.assign({}, COMPANIES[state.company]) };
  try{ const [y,m] = ym.split("-").map(Number); S = Object.assign({}, DEF, md.settings||{}); state.y=y; state.m=m; state.example=false;
    if(md.company) Object.assign(COMPANIES[state.company], md.company);
    return await fn(); }
  finally{ S = saved.S; state.y=saved.y; state.m=saved.m; state.example=saved.ex; Object.assign(COMPANIES[state.company], saved.co); }
}
async function getRecordEmps(co, ym, md){ const run = md && md.run;
  const recs = (await DB.list(`companies/${co}/months/${ym}/records`)).filter(r => !run || r.run===run).sort((a,b)=>(a.order||0)-(b.order||0)); return recs.map(r=>empFromSnap(r)); }
const canRemake = m => m.status==="final" || !!(m.run && m.settings);

/* ---------------- Archive ---------------- */
function archiveBox(){
  const a = ui.archive; const co = COMPANIES[a.co];
  const mail = cache.mailer && cache.mailer.url;
  return `<div class="finalbox ask" style="display:grid;gap:10px"><div><b>Archive ${esc(ymLabel(a.ym))} for ${esc(co.name)}</b>
    <div class="hint">${a.ready? `Ready: ${esc(a.files.map(f=>f.name+" ("+Math.round(f.blob.size/1024)+" KB)").join(", "))}.` : "Makes an Excel file of the month's figures, and optionally a zip of the payslips (smaller copies)."}</div></div>
    ${!a.ready? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="arcPdf" ${a.pdf?"checked":""}> Include payslip PDFs</label>
      <div class="row"><button class="btn primary" type="button" data-act="arcBuild" ${a.busy?"disabled":""}>Prepare archive</button><button class="btn" type="button" data-act="arcCancel">Cancel</button></div>` :
    `<div class="row">${mail? `<button class="btn primary" type="button" data-act="arcMail" ${a.busy||a.mailed?"disabled":""}>${a.mailed?"Emailed ✓":"Email to "+esc(archiveTo())}</button>`:`<span class="hint">Email isn't set up yet (Company details → Archive email). Download the files instead.</span>`}
      ${a.files.map((f,i)=>`<button class="btn" type="button" data-act="arcSave" data-i="${i}">Download ${esc(f.name.split(".").pop().toUpperCase())}${a.saved&&a.saved[i]?" ✓":""}</button>`).join("")}</div>
      <div class="row"><button class="btn${a.mailed||(a.saved&&a.saved.some(Boolean))?" primary":""}" type="button" data-act="arcDelete" ${a.mailed||(a.saved&&a.saved.some(Boolean))?"":"disabled"} ${a.busy?"disabled":""}>${a.confirmDel?"Click again to delete permanently":"Delete this month from the tool"}</button><button class="btn" type="button" data-act="arcCancel">Close</button>
      <span class="hint">${a.mailed||(a.saved&&a.saved.some(Boolean))? "Deletes the saved figures and log of this month from the tool." : "Email or download the files first."}</span></div>`}
    ${a.msg? `<div class="hint">${esc(a.msg)}</div>`:""}</div>`;
}
function archiveWorkbook(emps, md, ym, co){
  const rows = [["Name","Category","Days worked","Rate","Rate type","Wages for days worked","OT hours","OT wages","Attendance bonus","Other earnings","ESI","PF","Advance","Other deductions","Net pay (rounded)","Language","PF/ESI note"]];
  emps.forEach(e=>{ const ex = e.extras||[]; const oe = ex.filter(x=>x.kind==="earn").reduce((s,x)=>s+x.amt,0) + (e.addOther>0?e.addOther:0); const od = ex.filter(x=>x.kind==="ded").reduce((s,x)=>s+x.amt,0) + (e.addOther<0?-e.addOther:0);
    rows.push([e.name, e.group==="pf"?"PF & ESI":"Without PF/ESI", e.days, e.rate, e.rateType, r2(e.basic), e.otHrs||0, r2(e.ot), e.bonus||0, r2(oe), e.esi, e.pf, e.advance, r2(od), e.net, (e.lang||"en").toUpperCase(), e.reason? REASONS[e.reason][0] : (e.reasonAuto? REASONS[e.reasonAuto][0] : "")]); });
  const ws = XLSX.utils.aoa_to_sheet(rows); ws["!cols"] = rows[0].map((h,i)=>({wch: i===0?24:14}));
  const info = XLSX.utils.aoa_to_sheet([["Company", COMPANIES[co].name],["Month", ymLabel(ym)],["Payslips", emps.length],["Total net pay", emps.reduce((s,e)=>s+(e.net||0),0)],["Made by", (md.lastMade&&(md.lastMade.name||md.lastMade.by))||""],["Marked Final by", md.finalByName||md.finalBy||""],["Final on", md.finalAt||""],["Archived by", me.email],["Archived on", new Date().toISOString()]]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Payslips"); XLSX.utils.book_append_sheet(wb, info, "Details");
  return new Blob([XLSX.write(wb, {bookType:"xlsx", type:"array"})], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}
const archiveTo = () => (cache.mailer && cache.mailer.to) || MAIN_OWNER;
const blobB64 = blob => new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(String(r.result).split(",")[1]); r.onerror=rej; r.readAsDataURL(blob); });

/* ---------------- People ---------------- */
async function loadPeople(){ try{ cache.users = await DB.list("users"); }catch(e){ fail("Could not load people")(e); cache.users=[]; } renderPeople(); }
function renderPeople(){
  const users = cache.users.filter(u=>u.id!==MAIN_OWNER).sort((a,b)=> (a.role===b.role? (a.id<b.id?-1:1) : a.role==="owner"?-1:1));
  const mgrs = users.filter(u=>u.role==="manager").length;
  const row = (email, role, removable, extra) => `<tr><td><b>${esc(email)}</b>${extra?`<br><span class="hint">${extra}</span>`:""}</td><td><span class="role ${role}">${role==="main"?"Main owner":role==="owner"?"Owner":"Manager"}</span></td><td>${removable && isOwner()? `<button class="btn sm" type="button" data-act="rmUser" data-email="${esc(email)}">${ui.rmAsk===email?"Click again to remove":"Remove"}</button>`:""}</td></tr>`;
  $("#peopleBody").innerHTML = `
    <div class="tablewrap"><table class="rev" style="min-width:0"><thead><tr><th>Gmail</th><th>Role</th><th></th></tr></thead><tbody>
      ${row(MAIN_OWNER, "main", false, "Permanent. Cannot be removed.")}
      ${users.map(u=>row(u.id, u.role, true, u.addedBy? `Added by ${esc(u.addedBy)}` : "")).join("")}
    </tbody></table></div>
    ${isOwner()? `<form id="addUser" class="row" style="margin-top:14px;align-items:flex-end">
      <div class="field" style="flex:1;min-width:220px"><label for="newEmail">Gmail address</label><input type="text" id="newEmail" placeholder="name@gmail.com" autocomplete="off"></div>
      <div class="field"><label for="newRole">Role</label><select id="newRole"><option value="manager">Manager</option><option value="owner">Owner</option></select></div>
      <button class="btn primary" type="submit">Add</button></form>
      <p class="hint">Managers: ${mgrs} of ${MAX_MANAGERS}. They can upload, review, choose reasons, make payslips and mark months Final. Owners can also change rates and company details, reopen and archive months, and manage people.</p>`
    : `<p class="hint">Only owners can add or remove people.</p>`}
    ${ui.peopleMsg? `<div class="notice ${ui.peopleMsg.startsWith("✓")?"ok":"err"}">${esc(ui.peopleMsg)}</div>`:""}`;
}

/* ---------------- Company details ---------------- */
const CO_FIELDS = [["name","Company name (shown in the tool)"],["legal","Name on payslip header (when no logo)"],["addr","Address"],["phone","Phone (leave blank to hide)"],["email","Email for payslip questions and archives"],["gstin","GSTIN"],["pfCode","PF establishment code"],["esiCode","ESI employer code"]];
function renderCompany(){
  const dis = isOwner()? "" : "disabled";
  $("#companyBody").innerHTML = Object.entries(COMPANIES).map(([k,c])=>`<form class="panel coform" data-co-form="${k}" style="margin-bottom:14px"><h3 style="margin:0 0 10px;font-family:var(--f-display);font-stretch:80%">${esc(c.name)}</h3>
    <div class="setgrid">${CO_FIELDS.map(([f,l])=>`<div class="field"${f==="addr"?' style="grid-column:1/-1"':""}><label for="co_${k}_${f}">${esc(l)}</label><input type="text" id="co_${k}_${f}" name="${f}" value="${esc(c[f]||"")}" ${dis}></div>`).join("")}</div>
    ${isOwner()? `<button class="btn primary sm" type="submit" style="margin-top:10px">Save ${esc(c.name)}</button>`:""}</form>`).join("") +
  Object.entries(COMPANIES).map(([k,c])=>{ const p = payCfg(k); return `<form class="panel" data-pm-form="${k}" style="margin-bottom:14px"><h3 style="margin:0 0 6px;font-family:var(--f-display);font-stretch:80%">Payslip email · ${esc(c.name)}</h3>
    <p class="hint" style="margin:0 0 10px">Payslips are emailed from the Gmail where ${esc(c.name)}'s mailer script is installed (README, step 7). To send from a different Gmail later, install the script there and paste its new URL. The other fields can be changed any time.</p>
    <div class="setgrid"><div class="field" style="grid-column:1/-1"><label for="pm_${k}_url">Mailer script web app URL</label><input type="text" id="pm_${k}_url" name="url" value="${esc(p.url||"")}" placeholder="https://script.google.com/macros/s/…/exec"></div>
    <div class="field"><label for="pm_${k}_token">Secret word</label><input type="text" id="pm_${k}_token" name="token" value="${esc(payToken(k))}"></div>
    <div class="field"><label for="pm_${k}_name">Sender name</label><input type="text" id="pm_${k}_name" name="name" value="${esc(p.name)}"></div>
    <div class="field"><label for="pm_${k}_replyTo">Replies go to</label><input type="text" id="pm_${k}_replyTo" name="replyTo" value="${esc(p.replyTo)}"></div>
    <div class="field"><label for="pm_${k}_dispute">Email for questions (in the 2-day clause)</label><input type="text" id="pm_${k}_dispute" name="dispute" value="${esc(p.dispute)}"></div></div>
    <div class="row" style="margin-top:10px"><button class="btn primary sm" type="submit">Save</button><button class="btn sm" type="button" data-act="pmTest" data-co="${k}" ${p.url&&payToken(k)?"":"disabled"}>Send a test email to ${esc(p.replyTo||"the reply address")}</button></div></form>`; }).join("") +
  `<form class="panel" id="mailerForm"><h3 style="margin:0 0 6px;font-family:var(--f-display);font-stretch:80%">Archive email (Google Apps Script)</h3>
    <p class="hint" style="margin:0 0 10px">Archives of both companies are emailed through a small Apps Script. Set it up once using the README, then paste its web app URL and the secret word here. You can change the address any time.</p>
    <div class="setgrid"><div class="field" style="grid-column:1/-1"><label for="mailTo">Send archives to</label><input type="text" id="mailTo" value="${esc(archiveTo())}" ${dis} placeholder="name@gmail.com"></div>
    <div class="field" style="grid-column:1/-1"><label for="mailUrl">Apps Script web app URL</label><input type="text" id="mailUrl" value="${esc(cache.mailer.url||"")}" ${dis} placeholder="https://script.google.com/macros/s/…/exec"></div>
    <div class="field"><label for="mailTok">Secret word</label><input type="text" id="mailTok" value="${isOwner()?esc(cache.mailer.token||""):""}" ${dis}></div></div>
    ${isOwner()? `<div class="row" style="margin-top:10px"><button class="btn primary sm" type="submit">Save</button><button class="btn sm" type="button" data-act="mailTest" ${cache.mailer.url?"":"disabled"}>Send a test email</button></div>`:""}</form>
    ${ui.coMsg? `<div class="notice info" style="margin-top:10px">${esc(ui.coMsg)}</div>`:""}`;
}
async function sendMail(to, subject, body, files){
  const payload = { token:cache.mailer.token||"", to, subject, body, files: await Promise.all(files.map(async f=>({ name:f.name, mime:f.blob.type||"application/octet-stream", b64: await blobB64(f.blob) }))) };
  return callMailer(cache.mailer.url, payload);
}
async function callMailer(url, payload){
  const r = await fetch(url, { method:"POST", body: JSON.stringify(payload) });
  const t = await r.text(); let j; try{ j = JSON.parse(t); }catch(e){ throw new Error("The mail script did not answer properly. Check the URL and that it is deployed for 'Anyone'."); }
  if(!j.ok) throw new Error(j.error || "Mail script refused the request.");
  return j;
}

/* ---------------- Emailing payslips to employees ---------------- */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const payCfg = co => { const c = COMPANIES[co]; const p = cache.payMail[co] || {};
  return { url:p.url||"", name:p.name || `${c.name} – Payroll`, replyTo:p.replyTo || c.email || "", dispute:p.dispute || c.email || "" }; };
const payToken = co => (cache.mailer && cache.mailer.pay && cache.mailer.pay[co] && cache.mailer.pay[co].token) || "";
const recId = e => `${norm(e.name)}_${e.group}`;
const empEmail = (co, e) => String(((cache.masters[co]||{})[norm(e.name)]||{}).email || "").trim().toLowerCase();
const abToB64 = ab => { const u = new Uint8Array(ab); let s=""; for(let i=0;i<u.length;i+=32768) s += String.fromCharCode.apply(null, u.subarray(i, i+32768)); return btoa(s); };
async function loadPending(){
  const out = [];
  for(const co of Object.keys(COMPANIES)){ try{ (await DB.list(`companies/${co}/months`, { where:["mailPending","==",true] })).forEach(m => { if(m.mailReq) out.push({ co, ym:m.id, req:m.mailReq }); }); }catch(e){} }
  cache.pending = out;
}
function mailSummary(m){ const sent = Object.values((m.mail&&m.mail.sent)||{}); const ok = sent.filter(x=>x.ok).length;
  if(m.mailPending) return " · waiting for approval"; return ok ? ` · ${ok} sent` : ""; }
function mailText(co, e, lang, cfg, dl){
  const mi = state.m-1, net = amt0(slipLines(e).net), c = COMPANIES[co];
  const mEn = `${MONTHS[mi]} ${state.y}`, mRg = lang==="ta"? `${MONTHS_TA[mi]} ${state.y}` : lang==="hi"? `${MONTHS_HI[mi]} ${state.y}` : mEn;
  const block = (i, m) => [L.mailHello[i].replace("{n}", e.name), "", L.mailBody[i].replace("{m}", m).replace("{a}", net), "", disputeText(i, lang, cfg.dispute, dl)].join("\n");
  return [block(0, mEn), ...(lang!=="en" && LI[lang] ? ["", "———", "", block(LI[lang], mRg)] : []),
    "", "Regards,", c.name, "", "This email was sent from Payslip Desk. Reply to this email if you have any questions."].join("\n");
}
async function openMail(co, ym){
  if(co!==state.company){ state.company = co; renderTabs(); await loadRecords(); }
  const md = cache.months.find(m=>m.id===ym); if(!md) return;
  ui.archive = null; ui.mail = { co, ym, emps:[], busy:true, msg:"Loading the saved payslips…" }; renderRecords();
  try{ const emps = await getRecordEmps(co, ym, md); ui.mail.emps = emps.map(e => ({ id:recId(e), e })); ui.mail.msg = ""; }
  catch(e){ ui.mail.msg = "Could not load the saved payslips: "+(e.message||e); }
  ui.mail.busy = false; renderRecords();
}
function mailBox(){
  const M = ui.mail, co = M.co, c = COMPANIES[co]; const md = cache.months.find(m=>m.id===M.ym) || {};
  const cfg = payCfg(co), tok = payToken(co); const sent = (md.mail && md.mail.sent) || {};
  const withMail = M.emps.filter(x=>empEmail(co,x.e)); const noMail = M.emps.filter(x=>!empEmail(co,x.e));
  const toSend = withMail.filter(x=>!(sent[x.id] && sent[x.id].ok));
  const req = md.mailReq; const pending = md.mailPending && req;
  const setUp = !!cfg.url && (!isOwner() || !!tok);
  const B = M.busy ? "disabled" : "";
  const st = (x) => { const s = sent[x.id], em = empEmail(co, x.e);
    if(s && s.ok) return `<span class="pill ok">Sent</span><div class="hint">${esc(when(s.at))} to ${esc(s.to)}<br>Reply by ${esc(fmtDateLang(new Date(s.deadline),"en"))}</div>`;
    if(s && !s.ok) return `<span class="pill err">Failed</span><div class="hint">${esc(s.err||"")}</div>`;
    return em ? `<span class="hint">Not sent yet</span>` : `<span class="pill warn">No email · print</span>`; };
  const rows = M.emps.map(x => { const em = empEmail(co, x.e), s = sent[x.id];
    return `<tr><td><b>${esc(x.e.name)}</b><div class="hint">Net pay ₹${amt0(x.e.net)}</div></td>
      <td><div class="row" style="gap:6px;flex-wrap:nowrap"><input type="text" inputmode="email" data-mail-in="${x.id}" value="${esc(em)}" placeholder="name@gmail.com" aria-label="Email of ${esc(x.e.name)}" style="min-width:190px"><button class="btn sm" type="button" data-act="mailSaveEmail" data-id="${x.id}" ${B}>Save</button></div></td>
      <td>${st(x)}</td>
      <td>${isOwner() && setUp && em ? `<div class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn sm" type="button" data-act="mailOne" data-id="${x.id}" ${B}>${s&&s.ok?"Resend":"Send"}</button><button class="btn sm" type="button" data-act="mailTestOne" data-id="${x.id}" ${B}>Test</button></div>` : ""}</td></tr>`; }).join("");
  let top = "";
  if(!cfg.url) top = `<div class="notice warn">Email isn't set up for ${esc(c.name)} yet. ${isOwner()? `Set it up under <button class="link" type="button" data-act="tab" data-tab="company">Company details → Payslip email</button>.` : "Ask an owner to set it up."} You can still print the payslips below.</div>`;
  else if(isOwner() && !tok) top = `<div class="notice warn">Add the secret word under <button class="link" type="button" data-act="tab" data-tab="company">Company details → Payslip email · ${esc(c.name)}</button> to send.</div>`;
  if(pending) top += `<div class="notice ${isOwner()?"warn":"info"}"><b>${esc(req.name||req.by)}</b> asked ${isOwner()?"you ":"an owner "}to approve emailing these payslips (${esc(when(req.at))}).${isOwner()? " Check the list below, then approve or reject." : " An owner will check and send them."}</div>`;
  else if(req && req.status==="rejected") top += `<div class="notice err">Emailing was rejected by ${esc(req.decidedByName||req.decidedBy||"an owner")} (${esc(when(req.decidedAt))})${req.note? `: “${esc(req.note)}”`:""}.</div>`;
  let acts = "";
  if(isOwner() && setUp){
    if(toSend.length) acts += M.confirm ? `<button class="btn primary" type="button" data-act="mailSendAll" ${B}>Click again to email ${toSend.length} payslip${toSend.length>1?"s":""} now</button><button class="btn" type="button" data-act="mailCancelConfirm" ${B}>Cancel</button>`
      : `<button class="btn primary" type="button" data-act="mailSendAll" ${B}>${pending?"Approve and email":"Email"} ${toSend.length} payslip${toSend.length>1?"s":""}</button>`;
    if(pending) acts += M.rejecting ? `<input type="text" id="rejNote" placeholder="Reason (optional)" style="min-width:200px"><button class="btn" type="button" data-act="mailReject" ${B}>Reject request</button>` : `<button class="btn" type="button" data-act="mailRejectAsk" ${B}>Reject…</button>`;
    if(withMail.length) acts += `<button class="btn" type="button" data-act="mailTestAll" ${B}>Send test emails (${withMail.length})</button>`;
  } else if(!isOwner() && cfg.url){
    if(pending) acts += `<span class="hint">Waiting for an owner to approve.</span>`;
    else if(toSend.length) acts += `<button class="btn primary" type="button" data-act="mailRequest" ${B}>Ask an owner to approve emailing ${toSend.length} payslip${toSend.length>1?"s":""}</button>`;
  }
  const prints = `${noMail.length? `<button class="btn" type="button" data-act="mailPrint" data-which="noemail" ${B}>Print file for the ${noMail.length} without email</button>`:""}<button class="btn" type="button" data-act="mailPrint" data-which="all" ${B}>Print file for everyone</button>`;
  return `<div class="finalbox ask" style="display:grid;gap:12px;margin-bottom:14px">
    <div><b>Email payslips · ${esc(ymLabel(M.ym))} · ${esc(c.name)}</b>
      <div class="hint">Each person gets only their own payslip, with the 2-day clause (reply by the second day after sending; Sunday moves to Monday). From: ${esc(cfg.name)} · replies go to ${esc(cfg.replyTo||"—")}. Printed copies keep the tear-off office copy for signing.</div></div>
    ${top}
    <div class="hint"><b>${withMail.length}</b> with email · <b>${Object.values(sent).filter(x=>x.ok).length}</b> sent · <b>${noMail.length}</b> without email (print for them).</div>
    <div class="tablewrap"><table class="rev"><thead><tr><th>Employee</th><th>Email</th><th>Status</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="hint" style="padding:14px">${M.busy?"Loading…":"No saved payslips for this month."}</td></tr>`}</tbody></table></div>
    <div class="row">${acts}</div>
    <div class="row">${prints}<button class="btn" type="button" data-act="mailClose" ${B}>Close</button></div>
    ${M.msg? `<div class="hint" role="status">${esc(M.msg)}</div>`:""}</div>`;
}
async function sendPayslips(ids, kind){
  const M = ui.mail, co = M.co, ym = M.ym; const md = cache.months.find(m=>m.id===ym); const cfg = payCfg(co), token = payToken(co);
  if(!cfg.url || !token){ toast("Payslip email isn't set up for this company.", true); return {ok:0, bad:0}; }
  const list = M.emps.filter(x => ids.includes(x.id) && empEmail(co, x.e)); let ok = 0, bad = 0, stop = "";
  M.busy = true; M.confirm = false; renderRecords();
  const at = new Date(), dl = disputeDeadline(at);
  await withMonthContext(ym, md, async () => {
    for(let i=0; i<list.length && !stop; i++){
      const { id, e } = list[i]; const to = empEmail(co, e); const lang = e.lang || "en";
      M.msg = `${kind==="test"?"Sending test":"Emailing"} ${i+1} of ${list.length}: ${e.name}…`; renderRecords();
      if(kind==="test"){
        try{ await callMailer(cfg.url, { token, to, name:cfg.name, replyTo:cfg.replyTo, subject:`Test email from ${COMPANIES[co].name}`,
            body:`Dear ${e.name},\n\nThis is a test email from ${COMPANIES[co].name}. Your monthly payslips will be emailed to this address.\nIf this is not your email address, please tell the office.\n\nRegards,\n${COMPANIES[co].name}`, files:[] }); ok++; }
        catch(err){ bad++; M.msg = `Test to ${e.name} failed: ${err.message||err}`; }
        continue; }
      let res;
      try{ const { bytes } = await makeOnePdf(e, { slip:{ mode:"email", deadline:dl, disputeEmail:cfg.dispute } });
        const fname = `${COMPANIES[co].code}_${ym}_Payslip_${fileSafe(e.name)}.pdf`;
        const j = await callMailer(cfg.url, { token, to, name:cfg.name, replyTo:cfg.replyTo, subject:`Payslip – ${MONTHS[state.m-1]} ${state.y} – ${COMPANIES[co].name}`,
          body: mailText(co, e, lang, cfg, dl), files:[{ name:fname, mime:"application/pdf", b64:abToB64(bytes) }] });
        res = { to, at:new Date().toISOString(), ok:true, deadline:dl.toISOString(), by:me.email }; ok++;
        if(j && j.quotaLeft!=null && j.quotaLeft < 2) stop = "Gmail's daily sending limit is almost used up. Send the rest tomorrow.";
      }catch(err){ res = { to, at:new Date().toISOString(), ok:false, err:String(err.message||err).slice(0,180), by:me.email }; bad++; }
      md.mail = md.mail || {}; md.mail.sent = Object.assign({}, md.mail.sent, { [id]:res });
      try{ await DB.set(`companies/${co}/months/${ym}`, { mail:{ sent:{ [id]:res } } }); }catch(err){ console.error(err); }
      renderRecords();
    }
  });
  M.busy = false;
  if(kind==="test"){ M.msg = `Test emails: ${ok} sent${bad?`, ${bad} failed`:""}.`; DB.add("logs", { co, month:ym, action:"mailTest", by:me.email, name:me.name, at:new Date().toISOString(), count:ok }).catch(()=>{}); }
  else { M.msg = `${ok} payslip${ok!==1?"s":""} emailed${bad?`, ${bad} failed (press Send on those to try again)`:""}. Replies are due by ${fmtDateLang(dl,"en")}.${stop?" "+stop:""}`;
    DB.add("logs", { co, month:ym, action:"emailed", by:me.email, name:me.name, at:new Date().toISOString(), count:ok }).catch(()=>{}); }
  renderRecords(); return { ok, bad };
}
async function decideRequest(status, note){
  const M = ui.mail; const md = cache.months.find(m=>m.id===M.ym); if(!md || !md.mailReq || !md.mailPending) return;
  const req = Object.assign({}, md.mailReq, { status, decidedBy:me.email, decidedByName:me.name, decidedAt:new Date().toISOString(), note:note||"" });
  await DB.set(`companies/${M.co}/months/${M.ym}`, { mailReq:req, mailPending:false }); md.mailReq = req; md.mailPending = false;
  cache.pending = cache.pending.filter(p => !(p.co===M.co && p.ym===M.ym)); renderTabs();
}

/* ---------------- Templates (Step 2) ---------------- */
const CAT_LABEL = { pf:"PF & ESI", nopf:"Without PF & ESI" };
const empList = co => Object.entries(cache.masters[co]||{}).map(([id,x]) => Object.assign({ id }, x));
const empName = x => x.name || x.id;
const byOrder = (a,b) => ((a.sheetRow ?? 1e6) - (b.sheetRow ?? 1e6)) || empName(a).localeCompare(empName(b));
const inMonth = (x, y, m) => x.status!=="left" || (x.leftOn && new Date(x.leftOn) >= new Date(y, m-1, 1));
function tplDefault(){ const d = new Date(); d.setDate(1); if(new Date().getDate() <= 20) d.setMonth(d.getMonth()-1); return { y:d.getFullYear(), m:d.getMonth()+1 }; }
function renderTplBox(){
  const box = $("#tplBox"); if(!box) return;
  if(!ui.tpl) ui.tpl = tplDefault();
  const co = state.company, c = COMPANIES[co]; const list = empList(co).filter(x => inMonth(x, ui.tpl.y, ui.tpl.m));
  const pf = list.filter(x => (x.category||"pf")==="pf").length, np = list.length - pf;
  box.innerHTML = `<b>Download for ${esc(c.name)}:</b>
    <label class="hint" for="tplMonth">Month</label><select id="tplMonth">${MONTHS.map((n,i)=>`<option value="${i+1}" ${i+1===ui.tpl.m?"selected":""}>${n}</option>`).join("")}</select>
    <input id="tplYear" type="number" min="2025" max="2100" value="${ui.tpl.y}" aria-label="Year" style="width:90px">
    <button class="btn sm primary" type="button" data-act="dlSalary" ${list.length?"":"disabled"}>Salary sheet (.xlsx)</button>
    <button class="btn sm" type="button" data-act="dlDetails">Employee details (.xlsx)</button>
    <span class="hint">${list.length? `Filled with ${pf} PF &amp; ESI and ${np} without PF &amp; ESI employees, month already set.` : "No employees saved yet: upload Employee details or a salary sheet first."} Latest template: ${esc(CUR_TPL.replace("PSD-TPL-",""))}.</span>`;
}
async function downloadSalarySheet(){
  const co = state.company, c = COMPANIES[co]; const y = +$("#tplYear").value, m = +$("#tplMonth").value; ui.tpl = { y, m };
  const list = empList(co).filter(x => inMonth(x, y, m)).sort(byOrder);
  const groups = { "PF & ESI": list.filter(x => (x.category||"pf")==="pf"), "Without PF & ESI": list.filter(x => x.category==="nopf") };
  const edits = { "Settings": { B3:MONTHS[m-1], B4:y } }; const over = [];
  for(const [sheet, rows] of Object.entries(groups)){ edits[sheet] = {};
    rows.slice(0, 60).forEach((x, i) => { const r = 5+i; edits[sheet][`B${r}`] = empName(x); edits[sheet][`C${r}`] = x.payType || ""; edits[sheet][`D${r}`] = x.rate>0 ? +x.rate : ""; });
    if(rows.length > 60) over.push(`${sheet}: ${rows.length - 60}`); }
  try{ const blob = await fillXlsx(`templates/${c.code}_Salary_Template.xlsx`, edits);
    await saveFile(`${c.code}_Salary_${MONTHS[m-1]}_${y}.xlsx`, blob);
    toast(over.length ? `Downloaded. The sheet holds 60 people per sheet; left out – ${over.join(", ")}.` : `Downloaded the ${MONTHS[m-1]} ${y} salary sheet for ${c.name}.`, !!over.length); }
  catch(e){ fail("Could not make the salary sheet")(e); }
}
async function downloadDetails(){
  const co = state.company, c = COMPANIES[co];
  const list = empList(co).sort((a,b)=> ((a.status==="left")-(b.status==="left")) || (((a.category||"pf")==="pf"?0:1) - ((b.category||"pf")==="pf"?0:1)) || byOrder(a,b));
  const ed = { A1:c.legal || c.name }; const ser = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? xlSerial(d) : ""; };
  list.slice(0, 200).forEach((x, i) => { const r = 5+i;
    Object.assign(ed, { [`A${r}`]:empName(x), [`B${r}`]:CAT_LABEL[x.category||"pf"], [`C${r}`]:x.payType||"", [`D${r}`]: x.rate>0? +x.rate : "", [`E${r}`]: x.empId!=null? String(x.empId):"",
      [`F${r}`]:x.desig||"", [`G${r}`]:ser(x.doj), [`H${r}`]: x.uan!=null? String(x.uan):"", [`I${r}`]: x.esiNo!=null? String(x.esiNo):"", [`J${r}`]: (x.lang||"").toUpperCase(),
      [`K${r}`]:x.email||"", [`L${r}`]: x.advBal!=null && x.advBal!=="" ? +x.advBal : "", [`M${r}`]: x.status==="left"?"Left":"Active", [`N${r}`]:ser(x.leftOn) }); });
  try{ const blob = await fillXlsx(`templates/${c.code}_Employee_Details_Template.xlsx`, { "Employee details": ed });
    await saveFile(`${c.code}_Employee_Details.xlsx`, blob); toast(`Downloaded Employee details for ${c.name} (${list.length} people).`); }
  catch(e){ fail("Could not make the Employee details file")(e); }
}

/* ---------------- Employees tab ---------------- */
const fmtD = v => { if(!v) return ""; const d = new Date(v); return isNaN(d)? "" : d.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}); };
const isoDay = v => { if(!v) return ""; const d = new Date(v); if(isNaN(d)) return ""; return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const rupee = v => v>0 ? "₹"+Number(v).toLocaleString("en-IN") : "—";
function empForm(x){
  const isNew = !x; x = x || { category:"pf", payType:"OT", lang:"en" };
  const sel = (id, opts, v) => `<select id="${id}">${opts.map(([k,l])=>`<option value="${esc(k)}" ${String(v||"")===k?"selected":""}>${esc(l)}</option>`).join("")}</select>`;
  const f = (id, label, html, cls) => `<div class="field${cls?" "+cls:""}"><label for="${id}">${label}</label>${html}</div>`;
  const inp = (id, v, type, ph) => `<input type="${type||"text"}" id="${id}" value="${esc(v==null?"":v)}" ${ph?`placeholder="${esc(ph)}"`:""}>`;
  const pendNote = !isOwner() ? `<div class="hint full">Salary and pay type changes are sent to an owner for approval.</div>` : "";
  return `<div class="empform" id="empForm">
    ${isNew? f("ef_name","Name (as on the salary sheet)", inp("ef_name","","text","e.g. K.GOKUL"), "full") : `<div class="full"><b>${esc(empName(x))}</b></div>`}
    ${f("ef_category","Category", sel("ef_category", [["pf","PF & ESI"],["nopf","Without PF & ESI"]], x.category||"pf"))}
    ${f("ef_payType","Pay type", sel("ef_payType", [["Fixed","Fixed (no OT)"],["OT","OT"],["Daily","Daily (12-hour)"]], x.pendingRate&&x.pendingRate.payType || x.payType || "OT"))}
    ${f("ef_rate","Salary (monthly) / daily rate ₹", inp("ef_rate", x.pendingRate&&x.pendingRate.rate || x.rate, "number"))}
    ${f("ef_email","Email (for payslips)", inp("ef_email", x.email, "email", "name@gmail.com"))}
    ${f("ef_lang","Language", sel("ef_lang", [["en","English"],["ta","English + Tamil"],["hi","English + Hindi"]], x.lang||"en"))}
    ${f("ef_empId","Emp ID", inp("ef_empId", x.empId))}
    ${f("ef_desig","Designation", inp("ef_desig", x.desig))}
    ${f("ef_doj","Date of joining", inp("ef_doj", isoDay(x.doj), "date"))}
    ${f("ef_uan","UAN", inp("ef_uan", x.uan))}
    ${f("ef_esiNo","ESI no.", inp("ef_esiNo", x.esiNo))}
    ${f("ef_advBal","Advance balance ₹", inp("ef_advBal", x.advBal, "number"))}
    ${pendNote}
    <div class="row full"><button class="btn primary sm" type="button" data-act="empSave" data-id="${isNew?"":esc(x.id)}">${isNew?"Add employee":"Save"}</button><button class="btn sm" type="button" data-act="empCancel">Cancel</button></div></div>`;
}
function renderEmployees(){
  const body = $("#empBody"); if(!body) return;
  const co = state.company, U = ui.emp; const all = empList(co);
  const act = all.filter(x=>x.status!=="left"), left = all.filter(x=>x.status==="left"), pend = all.filter(x=>x.pendingRate);
  const shown = (U.filter==="left"? left : U.filter==="all"? all : act).sort((a,b)=> (((a.category||"pf")==="pf"?0:1) - ((b.category||"pf")==="pf"?0:1)) || byOrder(a,b));
  const seg = [["active",`Active (${act.length})`],["left",`Left (${left.length})`],["all",`All (${all.length})`]].map(([k,l])=>`<button type="button" data-act="empFilter" data-f="${k}" aria-pressed="${U.filter===k}">${l}</button>`).join("");
  const pendBox = pend.length ? `<div class="notice warn" style="margin:12px 0"><b>${isOwner()? "Salary changes waiting for your approval" : "Waiting for an owner's approval"}</b>
    ${pend.map(x=>{ const p = x.pendingRate; const parts = [];
      if((p.rate??null)!==(x.rate??null)) parts.push(`salary ${rupee(x.rate)} → <b>${rupee(p.rate)}</b>`);
      if((p.payType??null)!==(x.payType??null)) parts.push(`pay type ${esc(x.payType||"—")} → <b>${esc(p.payType||"—")}</b>`);
      return `<div class="row" style="justify-content:space-between;align-items:center;margin-top:8px"><span><b>${esc(empName(x))}</b>: ${parts.join(", ")||"no change"} <span class="hint">· asked by ${esc(p.name||p.by)}, ${esc(when(p.at))}</span></span>${isOwner()? `<span class="row" style="gap:6px"><button class="btn sm primary" type="button" data-act="rateApprove" data-id="${esc(x.id)}">Approve</button><button class="btn sm" type="button" data-act="rateReject" data-id="${esc(x.id)}">Reject</button></span>`:""}</div>`; }).join("")}</div>` : "";
  const rows = shown.map(x => {
    const isLeft = x.status==="left"; const acts = [];
    acts.push(`<button class="btn sm" type="button" data-act="empEdit" data-id="${esc(x.id)}">Edit</button>`);
    if(isLeft) acts.push(`<button class="btn sm" type="button" data-act="empActive" data-id="${esc(x.id)}">Mark active</button>`);
    else acts.push(U.leftAsk===x.id ? `<input type="date" id="leftDate" value="${isoDay(new Date())}" aria-label="Date of leaving"><button class="btn sm primary" type="button" data-act="empLeftDo" data-id="${esc(x.id)}">Confirm left</button>` : `<button class="btn sm" type="button" data-act="empLeft" data-id="${esc(x.id)}">Mark as left</button>`);
    if(isOwner()) acts.push(`<button class="btn sm" type="button" data-act="empDelete" data-id="${esc(x.id)}">${U.delAsk===x.id?"Click again to delete":"Delete"}</button>`);
    const row = `<tr class="${isLeft?"left":""}"><td><b>${esc(empName(x))}</b>${x.empId||x.desig?`<div class="hint">${esc([x.empId,x.desig].filter(Boolean).join(" · "))}</div>`:""}</td>
      <td>${esc(CAT_LABEL[x.category||"pf"])}</td><td>${esc(x.payType||"—")}</td><td class="n">${rupee(x.rate)}${x.pendingRate?`<div class="hint">pending</div>`:""}</td>
      <td>${x.email? esc(x.email) : `<span class="hint">— (print)</span>`}</td><td>${esc((x.lang||"en").toUpperCase())}</td>
      <td>${isLeft? `<span class="pill off">Left</span><div class="hint">${esc(fmtD(x.leftOn))}</div>` : `<span class="pill ok">Active</span>`}</td>
      <td><div class="row" style="gap:6px;flex-wrap:nowrap">${acts.join("")}</div></td></tr>`;
    return U.edit===x.id ? row + `<tr><td colspan="8">${empForm(x)}</td></tr>` : row; }).join("");
  body.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:12px">${coSeg()}<div class="seg" role="group" aria-label="Show">${seg}</div></div>
    <div class="row" style="margin-bottom:8px"><button class="btn primary sm" type="button" data-act="empNew">Add employee</button>
      <button class="btn sm" type="button" data-act="dlDetails">Download Employee details (.xlsx)</button>
      <label class="btn sm" style="cursor:pointer">Upload Employee details<input type="file" id="fMaster2" accept=".xlsx,.xls,.xlsm" hidden></label>
      <span class="hint">People marked as left drop off next month's salary sheet; their past payslips stay in Records.</span></div>
    ${U.msg? `<div class="notice info" style="margin:8px 0">${esc(U.msg)}</div>`:""}
    ${pendBox}
    ${U.edit==="new"? empForm(null) : ""}
    <div class="tablewrap"><table class="rev"><thead><tr><th>Name</th><th>Category</th><th>Pay type</th><th class="n">Salary</th><th>Email</th><th>Lang</th><th>Status</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="8" class="hint" style="padding:16px">${all.length? "No one in this list." : `No employees saved for ${esc(COMPANIES[co].name)} yet. Upload Employee details or a salary sheet, or add people here.`}</td></tr>`}</tbody></table></div>`;
}
async function saveEmp(id, d, logAction, msg){
  const co = state.company; const { ops, mm, pend } = masterOps(co, { [id]: d });
  try{ if(ops.length) await DB.batch(ops); cache.masters[co] = mm; state.parsed.master = mm;
    if(logAction) DB.add("logs", { co, action: pend? "rateRequest" : logAction, by:me.email, name:me.name, at:new Date().toISOString(), count:1 }).catch(()=>{});
    ui.emp.msg = msg + (pend? " The salary / pay type change was sent to an owner for approval." : ""); }
  catch(e){ fail("Could not save")(e); }
  ui.emp.edit = null; ui.emp.leftAsk = null; renderEmployees(); renderTabs(); renderTplBox(); refresh();
}

/* ---------------- Actions ---------------- */
const ACTIONS = {
  tab: t => { if(!isOwner() && (t.dataset.tab==="people" || t.dataset.tab==="company")) return; ui.tab = t.dataset.tab; ui.recMsg = ""; ui.clearLogAsk = false; renderTabs(); if(ui.tab==="records") loadRecords(); if(ui.tab==="employees"){ ui.emp.edit=null; ui.emp.msg=""; renderEmployees(); } if(ui.tab==="people") loadPeople(); if(ui.tab==="company") renderCompany(); window.scrollTo(0,0); },
  goRecords: () => ACTIONS.tab({dataset:{tab:"records"}}),
  signOut: () => DB.signOut(),
  finalAsk: () => { ui.finalAsk = true; renderGen(); },
  finalCancel: () => { ui.finalAsk = false; renderGen(); },
  finalDo: async () => {
    const co = state.company, ym = curYm(); const inc = state.emps.filter(included);
    if(!inc.length || inc.some(blocked) || state.blockers.length){ toast("Fix the items marked Action needed first.", true); return; }
    const at = new Date().toISOString(); const total = inc.reduce((s,e)=>s+slipLines(e).net,0);
    const c = COMPANIES[co]; const { ops, month } = recordOps(co, ym, inc, at);
    ops.push({ p:`companies/${co}/months/${ym}`, d:Object.assign({ status:"final", finalBy:me.email, finalByName:me.name, finalAt:at, count:inc.length, total, lock:null }, month) });
    try{ await DB.batch(ops); await DB.add("logs", { co, month:ym, action:"final", by:me.email, name:me.name, at, count:inc.length, total });
      ui.finalAsk=false; cache.ctxKey=""; await loadMonth(co, ym); toast(`${MONTHS[state.m-1]} ${state.y} is now Final for ${c.name}.`); }
    catch(e){ fail("Could not mark the month Final")(e); }
  },
  remake: async t => {
    const ym = t.dataset.ym, co = state.company; const md = cache.months.find(m=>m.id===ym); if(!md) return;
    ui.recBusy = { ym, msg:"Loading saved figures…" }; ui.remade=null; renderRecords();
    try{ const emps = await getRecordEmps(co, ym, md);
      const out = await withMonthContext(ym, md, () => makePdfs(emps, { onStep:(i,e)=>{ ui.recBusy.msg = `Making payslip ${i+1} of ${emps.length}: ${e.name}`; renderRecords(); } }));
      ui.remade = { co, ym, count:emps.length, ...out };
      DB.add("logs", { co, month:ym, action:"remade", by:me.email, name:me.name, at:new Date().toISOString(), count:emps.length }).catch(()=>{});
    }catch(e){ fail("Could not re-make the payslips")(e); }
    ui.recBusy = null; renderRecords();
  },
  clearLog: async () => {
    if(!isOwner()) return;
    if(!ui.clearLogAsk){ ui.clearLogAsk=true; renderRecords(); return; }
    ui.clearLogAsk=false;
    try{ const all = await DB.list("logs"); await DB.batch(all.map(l=>({op:"del", p:`logs/${l.id}`}))); ui.recMsg = `Activity log cleared (${all.length} entries, both companies).`; }
    catch(e){ fail("Could not clear the activity log")(e); }
    loadRecords();
  },
  saveRemakeZip: async () => { const r=ui.remade; await saveFile(`${r.tag}_Payslips.zip`, r.zip); },
  saveRemakeAll: async () => { const r=ui.remade; await saveFile(`${r.tag}_Payslips_Print.pdf`, r.all); },
  reopen: async t => {
    const ym=t.dataset.ym, co=state.company;
    if(ui.reopenAsk!==ym){ ui.reopenAsk=ym; t.textContent="Click again to reopen"; return; }
    ui.reopenAsk=null; ui.recBusy={ym, msg:"Reopening…"}; renderRecords();
    try{ const recs = await DB.list(`companies/${co}/months/${ym}/records`);
      await DB.batch([...recs.map(r=>({op:"del", p:`companies/${co}/months/${ym}/records/${r.id}`})), { p:`companies/${co}/months/${ym}`, d:{ status:"open", run:null, reopenedBy:me.email, reopenedAt:new Date().toISOString() } }]);
      await DB.add("logs", { co, month:ym, action:"reopen", by:me.email, name:me.name, at:new Date().toISOString() });
      ui.recMsg = `${ymLabel(ym)} is open again. Upload the corrected salary sheet in Payslips, make the payslips, and mark it Final again.`;
      cache.ctxKey=""; if(ym===curYm()) loadMonth(co, ym);
    }catch(e){ fail("Could not reopen")(e); }
    ui.recBusy=null; loadRecords();
  },
  archive: t => { ui.mail = null; ui.archive = { co:state.company, ym:t.dataset.ym, pdf:true }; renderRecords(); },
  arcCancel: () => { ui.archive=null; renderRecords(); },
  arcBuild: async () => {
    const a = ui.archive; a.pdf = !!($("#arcPdf")||{}).checked; a.busy=true; a.msg="Preparing…"; renderRecords();
    try{ const md = cache.months.find(m=>m.id===a.ym); const emps = await getRecordEmps(a.co, a.ym, md);
      const tag = `${COMPANIES[a.co].code}_${a.ym}`;
      a.files = [{ name:`${tag}_Payslip_Records.xlsx`, blob: archiveWorkbook(emps, md, a.ym, a.co) }];
      if(a.pdf){ const out = await withMonthContext(a.ym, md, () => makePdfs(emps, { scale:1.4, quality:0.72, onStep:(i)=>{ a.msg=`Making payslip PDF ${i+1} of ${emps.length}…`; renderRecords(); } }));
        a.files.push({ name:`${tag}_Payslips.zip`, blob: out.zip }); }
      const size = a.files.reduce((s,f)=>s+f.blob.size,0);
      a.ready = true; a.saved = a.files.map(()=>false); a.msg = size > 18*1024*1024 ? "These files are too large for one email (Gmail allows 25 MB). Download them instead, or prepare again without PDFs." : "";
      a.tooBig = size > 18*1024*1024;
    }catch(e){ a.msg = "Could not prepare: "+(e.message||e); }
    a.busy=false; renderRecords();
  },
  arcSave: async t => { const a=ui.archive; const i=+t.dataset.i; const r = await saveFile(a.files[i].name, a.files[i].blob); if(r==="saved"){ a.saved[i]=true; renderRecords(); } },
  arcMail: async () => {
    const a=ui.archive; if(a.tooBig){ toast("Too large to email. Download the files instead.", true); return; }
    a.busy=true; a.msg=`Emailing ${archiveTo()}…`; renderRecords();
    try{ await sendMail(archiveTo(), `Payslip archive – ${COMPANIES[a.co].name} – ${ymLabel(a.ym)}`, `Attached: payslip figures${a.pdf?" and payslips":""} for ${ymLabel(a.ym)}, archived from Payslip Desk by ${me.email}.`, a.files);
      a.mailed=true; a.msg=`Emailed to ${archiveTo()}.`; }
    catch(e){ a.msg = "Email failed: "+(e.message||e)+" Download the files instead."; }
    a.busy=false; renderRecords();
  },
  arcDelete: async () => {
    const a=ui.archive; if(!a.confirmDel){ a.confirmDel=true; renderRecords(); return; }
    a.busy=true; a.msg="Deleting…"; renderRecords();
    try{ const recs = await DB.list(`companies/${a.co}/months/${a.ym}/records`);
      await DB.batch([...recs.map(r=>({op:"del", p:`companies/${a.co}/months/${a.ym}/records/${r.id}`})), {op:"del", p:`companies/${a.co}/months/${a.ym}`}]);
      await DB.add("logs", { co:a.co, month:a.ym, action:"archived", by:me.email, name:me.name, at:new Date().toISOString(), count:recs.length });
      ui.recMsg = `${ymLabel(a.ym)} was archived${a.mailed?` to ${esc(archiveTo())}`:""} and deleted from the tool.`; ui.archive=null;
    }catch(e){ a.busy=false; a.msg="Could not delete: "+(e.message||e); renderRecords(); return; }
    loadRecords();
  },
  mailOpen: t => openMail(t.dataset.co || state.company, t.dataset.ym),
  mailClose: () => { ui.mail = null; renderRecords(); },
  mailCancelConfirm: () => { ui.mail.confirm = false; renderRecords(); },
  mailRejectAsk: () => { ui.mail.rejecting = true; renderRecords(); },
  mailSaveEmail: async t => {
    const M = ui.mail, id = t.dataset.id; const x = M.emps.find(y=>y.id===id); if(!x) return;
    const v = (document.querySelector(`[data-mail-in="${id}"]`)||{}).value || ""; const em = v.trim().toLowerCase();
    if(em && !EMAIL_RE.test(em)){ toast(`“${v}” is not a full email address.`, true); return; }
    const n = norm(x.e.name);
    try{ await DB.set(`companies/${M.co}/employees/${n}`, { email:em }); cache.masters[M.co] = cache.masters[M.co] || {}; cache.masters[M.co][n] = Object.assign({}, cache.masters[M.co][n]||{}, { email:em });
      toast(em ? `Saved ${x.e.name}'s email.` : `Removed ${x.e.name}'s email.`); }
    catch(e){ fail("Could not save the email")(e); } renderRecords();
  },
  mailSendAll: async () => {
    const M = ui.mail; if(!M.confirm){ M.confirm = true; renderRecords(); return; }
    const md = cache.months.find(m=>m.id===M.ym); const sent = (md.mail&&md.mail.sent)||{};
    const ids = M.emps.filter(x=>empEmail(M.co,x.e) && !(sent[x.id]&&sent[x.id].ok)).map(x=>x.id);
    const wasPending = !!md.mailPending; const r = await sendPayslips(ids, "send");
    if(wasPending && r.ok) await decideRequest("approved").catch(fail("Could not update the request"));
    renderRecords();
  },
  mailOne: async t => { await sendPayslips([t.dataset.id], "send"); },
  mailTestOne: async t => { await sendPayslips([t.dataset.id], "test"); },
  mailTestAll: async () => { await sendPayslips(ui.mail.emps.map(x=>x.id), "test"); },
  mailReject: async () => { const note = (($("#rejNote")||{}).value||"").trim(); const M = ui.mail;
    try{ await decideRequest("rejected", note); DB.add("logs", { co:M.co, month:M.ym, action:"mailRejected", by:me.email, name:me.name, at:new Date().toISOString() }).catch(()=>{}); M.rejecting=false; M.msg="Request rejected."; }
    catch(e){ fail("Could not reject")(e); } renderRecords(); },
  mailRequest: async () => {
    const M = ui.mail, co = M.co, c = COMPANIES[co]; const md = cache.months.find(m=>m.id===M.ym); const sent = (md.mail&&md.mail.sent)||{};
    const list = M.emps.filter(x=>empEmail(co,x.e) && !(sent[x.id]&&sent[x.id].ok)); const total = list.reduce((s,x)=>s+(x.e.net||0),0);
    const req = { status:"pending", by:me.email, name:me.name, at:new Date().toISOString(), count:list.length, total };
    M.busy = true; renderRecords();
    try{ await DB.set(`companies/${co}/months/${M.ym}`, { mailReq:req, mailPending:true }); md.mailReq = req; md.mailPending = true;
      DB.add("logs", { co, month:M.ym, action:"mailRequest", by:me.email, name:me.name, at:req.at, count:list.length, total }).catch(()=>{});
      M.msg = "Sent to the owners for approval.";
      const cfg = payCfg(co);
      if(cfg.url) callMailer(cfg.url, { action:"notify", subject:`Approval needed: ${c.name} payslip emails for ${ymLabel(M.ym)}`,
        body:`${me.name} (${me.email}) asked to email the ${ymLabel(M.ym)} payslips of ${c.name} to ${list.length} employees (net pay ₹${Number(total).toLocaleString("en-IN")}).\n\nOpen Payslip Desk → Records to check and approve:\n${location.origin}${location.pathname}` })
        .then(()=>{ M.msg = "Sent to the owners for approval. They have been emailed."; renderRecords(); }).catch(()=>{});
    }catch(e){ fail("Could not send the request")(e); }
    M.busy = false; renderRecords();
  },
  mailPrint: async t => {
    const M = ui.mail, co = M.co; const md = cache.months.find(m=>m.id===M.ym);
    const list = (t.dataset.which==="noemail" ? M.emps.filter(x=>!empEmail(co,x.e)) : M.emps).map(x=>x.e); if(!list.length) return;
    M.busy = true; renderRecords();
    try{ const out = await withMonthContext(M.ym, md, () => makePdfs(list, { onStep:(i,e)=>{ M.msg = `Making printed copy ${i+1} of ${list.length}: ${e.name}`; renderRecords(); } }));
      await saveFile(`${out.tag}_Payslips_Print${t.dataset.which==="noemail"?"_no_email":""}.pdf`, out.all); M.msg = `Print file ready: ${list.length} payslip${list.length>1?"s":""} with the tear-off office copy.`; }
    catch(e){ M.msg = "Could not make the print file: "+(e.message||e); }
    M.busy = false; renderRecords();
  },
  pmTest: async t => { const co = t.dataset.co, cfg = payCfg(co); ui.coMsg = "Sending test email…"; renderCompany();
    try{ await callMailer(cfg.url, { token:payToken(co), to:cfg.replyTo, name:cfg.name, replyTo:cfg.replyTo, subject:`Payslip Desk test – ${COMPANIES[co].name}`, body:`This is a test from Payslip Desk, sent by ${me.email}. Payslip emails for ${COMPANIES[co].name} will come from this Gmail, with the sender name “${cfg.name}”.`, files:[] });
      ui.coMsg = `Test email sent to ${cfg.replyTo}. Check that it arrived from the right Gmail.`; }
    catch(e){ ui.coMsg = "Test failed: "+(e.message||e); } renderCompany(); },
  dlSalary: () => downloadSalarySheet(),
  dlDetails: () => downloadDetails(),
  empFilter: t => { ui.emp.filter = t.dataset.f; renderEmployees(); },
  empNew: () => { ui.emp.edit = "new"; ui.emp.msg = ""; renderEmployees(); const n = $("#ef_name"); if(n) n.focus(); },
  empEdit: t => { ui.emp.edit = t.dataset.id; ui.emp.msg = ""; renderEmployees(); },
  empCancel: () => { ui.emp.edit = null; renderEmployees(); },
  empSave: async t => {
    const co = state.company; const v = id => (($("#"+id)||{}).value||"").trim(); const isNew = !t.dataset.id;
    const name = isNew ? v("ef_name").replace(/\s+/g," ").toUpperCase() : null; const id = isNew ? norm(name) : t.dataset.id;
    if(isNew && !id){ toast("Enter the name.", true); return; }
    if(isNew && (cache.masters[co]||{})[id]){ toast(`${name} is already in the list${(cache.masters[co][id].status==="left")?" (marked as left – use Mark active)":""}.`, true); return; }
    const email = v("ef_email").toLowerCase(); if(email && !EMAIL_RE.test(email)){ toast(`“${email}” is not a full email address.`, true); return; }
    const rate = v("ef_rate")==="" ? null : +v("ef_rate"); if(rate!=null && !(rate>=0)){ toast("Enter the salary as a number.", true); return; }
    const d = { category:v("ef_category"), payType:v("ef_payType"), rate, email, lang:v("ef_lang"), empId:v("ef_empId")||null, desig:v("ef_desig")||null,
      doj: v("ef_doj")? new Date(v("ef_doj")+"T12:00:00") : null, uan:v("ef_uan")||null, esiNo:v("ef_esiNo")||null, advBal: v("ef_advBal")===""? null : +v("ef_advBal") };
    if(!email && !isNew) d.email = "";   // clearing an email is allowed from the form
    if(isNew){ const maxRow = Math.max(0, ...empList(co).filter(x=>(x.category||"pf")===d.category).map(x=>x.sheetRow||0)); Object.assign(d, { name, status:"active", sheetRow:maxRow+1 }); }
    if(!isNew && !email){ await DB.set(`companies/${co}/employees/${id}`, { email:"" }).catch(()=>{}); if(cache.masters[co][id]) cache.masters[co][id].email = ""; }
    await saveEmp(id, d, isNew? "empAdd" : "empEdit", isNew? `Added ${name}.` : `Saved ${empName(cache.masters[co][id]||{id})}.`);
  },
  empLeft: t => { ui.emp.leftAsk = t.dataset.id; renderEmployees(); },
  empLeftDo: async t => { const dv = ($("#leftDate")||{}).value; if(!dv){ toast("Pick the date of leaving.", true); return; }
    const x = cache.masters[state.company][t.dataset.id]; await saveEmp(t.dataset.id, { status:"left", leftOn:new Date(dv+"T12:00:00") }, "empLeft", `${empName(Object.assign({id:t.dataset.id},x))} marked as left from ${fmtD(dv)}.`); },
  empActive: async t => { const co = state.company, id = t.dataset.id;
    try{ await DB.set(`companies/${co}/employees/${id}`, { status:"active", leftOn:null }); Object.assign(cache.masters[co][id], { status:"active", leftOn:null });
      DB.add("logs", { co, action:"empActive", by:me.email, name:me.name, at:new Date().toISOString(), count:1 }).catch(()=>{}); ui.emp.msg = `${empName(Object.assign({id},cache.masters[co][id]))} is active again.`; }
    catch(e){ fail("Could not update")(e); } renderEmployees(); renderTplBox(); },
  empDelete: async t => { if(!isOwner()) return; const co = state.company, id = t.dataset.id;
    if(ui.emp.delAsk!==id){ ui.emp.delAsk = id; renderEmployees(); return; } ui.emp.delAsk = null;
    const nm = empName(Object.assign({id}, cache.masters[co][id]));
    try{ await DB.del(`companies/${co}/employees/${id}`); delete cache.masters[co][id]; state.parsed.master = cache.masters[co];
      DB.add("logs", { co, action:"empDelete", by:me.email, name:me.name, at:new Date().toISOString(), count:1 }).catch(()=>{}); ui.emp.msg = `Deleted ${nm} from the employee list. Past payslips stay in Records.`; }
    catch(e){ fail("Could not delete")(e); } renderEmployees(); renderTabs(); renderTplBox(); refresh(); },
  rateApprove: async t => { const co = state.company, id = t.dataset.id; const x = cache.masters[co][id]; const p = x && x.pendingRate; if(!p) return;
    try{ await DB.set(`companies/${co}/employees/${id}`, { rate:p.rate??null, payType:p.payType??null, pendingRate:null }); Object.assign(x, { rate:p.rate??null, payType:p.payType??null, pendingRate:null });
      DB.add("logs", { co, action:"rateApproved", by:me.email, name:me.name, at:new Date().toISOString(), count:1 }).catch(()=>{}); ui.emp.msg = `Approved the change for ${empName(Object.assign({id},x))}.`; }
    catch(e){ fail("Could not approve")(e); } renderEmployees(); renderTabs(); renderTplBox(); refresh(); },
  rateReject: async t => { const co = state.company, id = t.dataset.id; const x = cache.masters[co][id];
    try{ await DB.set(`companies/${co}/employees/${id}`, { pendingRate:null }); x.pendingRate = null;
      DB.add("logs", { co, action:"rateRejected", by:me.email, name:me.name, at:new Date().toISOString(), count:1 }).catch(()=>{}); ui.emp.msg = `Rejected the change for ${empName(Object.assign({id},x))}.`; }
    catch(e){ fail("Could not reject")(e); } renderEmployees(); renderTabs(); },
  empAddFromSheet: async () => {
    const co = state.company, m = cache.masters[co] || {}; const fresh = state.emps.filter(e => !m[norm(e.name)]); if(!fresh.length) return;
    const map = {}; fresh.forEach(e => { map[norm(e.name)] = { name:e.name, category:e.group, payType:PT_LABEL[e.payType] || (e.rateType==="daily"?"Daily":"OT"), rate:e.rate>0? e.rate : null,
      status:"active", sheetRow:(e.group==="pf"?0:1000)+e.row, doj:e.doj||null, empId:e.empId??null, desig:e.desig??null, uan:e.uan??null, esiNo:e.esiNo??null }; });
    const { ops, mm, pend } = masterOps(co, map);
    try{ await DB.batch(ops); cache.masters[co] = mm; state.parsed.master = mm;
      DB.add("logs", { co, action:"empAdd", by:me.email, name:me.name, at:new Date().toISOString(), count:ops.length }).catch(()=>{});
      toast(`Added ${ops.length} to Employee details.${pend? " Their salary waits for an owner's approval.":""} Add their emails under Employees.`); }
    catch(e){ fail("Could not add them")(e); } renderTabs(); renderTplBox(); refresh();
  },
  rmUser: async t => { const em=t.dataset.email; if(ui.rmAsk!==em){ ui.rmAsk=em; renderPeople(); return; } ui.rmAsk=null;
    try{ await DB.del(`users/${em}`); ui.peopleMsg=`✓ Removed ${em}.`; }catch(e){ ui.peopleMsg = "Could not remove: "+(e.message||e); } loadPeople(); },
  mailTest: async () => { ui.coMsg="Sending test email…"; renderCompany();
    try{ await sendMail(archiveTo(), "Payslip Desk test email", `This is a test from Payslip Desk, sent by ${me.email}. Archive emails will arrive like this.`, []); ui.coMsg=`Test email sent to ${archiveTo()}.`; }
    catch(e){ ui.coMsg="Test failed: "+(e.message||e); } renderCompany(); }
};
document.addEventListener("submit", async ev => {
  const f = ev.target;
  if(f.id==="addUser"){ ev.preventDefault();
    const email = $("#newEmail").value.trim().toLowerCase(), role = $("#newRole").value;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ ui.peopleMsg="Enter a full email address, e.g. name@gmail.com."; renderPeople(); return; }
    if(email===MAIN_OWNER || cache.users.some(u=>u.id===email)){ ui.peopleMsg=`${email} already has access.`; renderPeople(); return; }
    if(role==="manager" && cache.users.filter(u=>u.role==="manager").length >= MAX_MANAGERS){ ui.peopleMsg=`There are already ${MAX_MANAGERS} managers. Remove one first.`; renderPeople(); return; }
    try{ await DB.set(`users/${email}`, { role, addedBy:me.email, addedAt:new Date().toISOString() }, false); ui.peopleMsg=`✓ Added ${email} as ${role}. They can now sign in with that Gmail.`; }
    catch(e){ ui.peopleMsg = "Could not add: "+(e.code==="permission-denied"?"only owners can add people.":(e.message||e)); }
    loadPeople(); return; }
  if(f.dataset.coForm){ ev.preventDefault(); const co=f.dataset.coForm; const d={}; CO_FIELDS.forEach(([k])=> d[k]=f.elements[k].value.trim());
    try{ await DB.set(`companies/${co}`, d); Object.assign(COMPANIES[co], d); ui.coMsg=`Saved ${d.name}. New payslips will use these details.`; renderSetup(); renderGen(); }
    catch(e){ ui.coMsg="Could not save: "+(e.message||e); } renderCompany(); return; }
  if(f.id==="mailerForm"){ ev.preventDefault(); const d={ to:$("#mailTo").value.trim().toLowerCase(), url:$("#mailUrl").value.trim(), token:$("#mailTok").value.trim() };
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.to)){ ui.coMsg="Enter a full email address for archives."; renderCompany(); return; }
    try{ await DB.set("config/mailer", d); Object.assign(cache.mailer, d); ui.coMsg="Archive email settings saved."; }catch(e){ ui.coMsg="Could not save: "+(e.message||e); } renderCompany(); return; }
  if(f.dataset.pmForm){ ev.preventDefault(); const co=f.dataset.pmForm; const g = k => f.elements[k].value.trim();
    const d = { url:g("url"), name:g("name"), replyTo:g("replyTo").toLowerCase(), dispute:g("dispute").toLowerCase() }; const token = g("token");
    if(d.url && !/^https:\/\/script\.google(usercontent)?\.com\//.test(d.url)){ ui.coMsg="The mailer URL should start with https://script.google.com/"; renderCompany(); return; }
    for(const k of ["replyTo","dispute"]) if(d[k] && !EMAIL_RE.test(d[k])){ ui.coMsg=`Enter a full email address for “${k==="replyTo"?"Replies go to":"Email for questions"}”.`; renderCompany(); return; }
    try{ await DB.set(`companies/${co}`, { payMail:d }); await DB.set("config/mailer", { pay:{ [co]:{ token } } });
      cache.payMail[co] = d; cache.mailer.pay = Object.assign({}, cache.mailer.pay, { [co]:{ token } }); ui.coMsg=`Payslip email settings saved for ${COMPANIES[co].name}.`; }
    catch(e){ ui.coMsg="Could not save: "+(e.message||e); } renderCompany(); return; }
});

/* ---------------- Start ---------------- */
function showGate(html){ $("#gate").hidden=false; $("#app").hidden=true; $("#gateBody").innerHTML = html; }
async function start(){
  try{ DB = MOCK ? mockAdapter(params.get("mock")) : await firebaseAdapter(); }
  catch(e){ showGate(`<div class="notice err">Could not load the login service. Check the internet connection and reload.</div>`); return; }
  let started = false;
  DB.onAuth(async u => {
    if(!u){ showGate(`<p>Sign in with the Gmail account your owner added.</p><button class="btn primary" type="button" id="signIn">Sign in with Google</button>`); return; }
    showGate(`<p class="hint">Checking access for ${esc(u.email)}…</p>`);
    me.email = u.email; me.name = u.name || u.email;
    if(u.email === MAIN_OWNER) me.role = "main";
    else { try{ const d = await DB.get(`users/${u.email}`); me.role = d && d.role || ""; }catch(e){ me.role = ""; } }
    if(!me.role){ showGate(`<div class="notice err"><b>${esc(u.email)}</b> doesn't have access to Payslip Desk.</div><p class="hint">Ask an owner to add this Gmail under People, then sign in again.</p><button class="btn" type="button" id="signOutGate">Use a different Gmail</button>`); return; }
    try{ await loadShared(); }catch(e){ showGate(`<div class="notice err">Could not load shared settings: ${esc(e.message||e)}</div>`); return; }
    $("#gate").hidden=true; $("#app").hidden=false;
    if(isOwner()) loadPending().then(()=>renderTabs());
    renderTabs(); useMaster();
    if(!started){ started=true; window.coreStart(); useMaster(); renderFiles(); }
    renderTplBox();
  });
}
document.addEventListener("change", ev => {
  const t = ev.target;
  if(t.id==="fMaster2" && t.files[0]){ loadFile("master", t.files[0]).then(()=>{ ui.emp.msg = `Read ${t.files[0].name}.`; renderEmployees(); }); }
  if(t.id==="tplMonth" || t.id==="tplYear"){ ui.tpl = { y:+$("#tplYear").value || ui.tpl.y, m:+$("#tplMonth").value || ui.tpl.m }; renderTplBox(); }
});
document.addEventListener("click", ev => {
  const t = ev.target.closest("#signIn, #signOutGate"); if(!t) return;
  if(t.id==="signIn") DB.signIn().catch(e=>{ if(e && e.code==="auth/popup-blocked") toast("The sign-in window was blocked. Allow pop-ups for this site and try again.", true); else if(e && e.code!=="auth/popup-closed-by-user") toast("Sign-in failed: "+(e.message||e), true); });
  else DB.signOut();
});
if(MOCK) window.__PSD = { get DB(){ return DB; }, cache, ui, me, renderRecords, renderPeople, renderEmployees };
start();
