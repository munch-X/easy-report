/* Easy-report · 前端主逻辑 */
(() => {
'use strict';

const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtNum = v => { const n = Number(v); return isFinite(n) ? n.toLocaleString('zh-CN',{maximumFractionDigits:2}) : String(v==null?'':v); };
const shortNum = v => { const n = Number(v); if(!isFinite(n)) return '';
  if(Math.abs(n)>=1e8) return (n/1e8).toFixed(1)+'亿';
  if(Math.abs(n)>=1e4) return (n/1e4).toFixed(1)+'万';
  return String(Math.round(n*100)/100); };
const pad2 = n => String(n).padStart(2,'0');
const todayStr = () => { const d=new Date(); return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`; };
const yearStart = () => new Date().getFullYear()+'-01-01';
const uid = () => 'k'+Math.random().toString(36).slice(2,9);
const deepCopy = o => JSON.parse(JSON.stringify(o||{}));

let PALETTE = ['#53b125','#7ac943','#22d3ee','#34d399','#fbbf24','#f472b6',
  '#60a5fa','#2dd4bf','#c084fc','#f87171','#a3e635','#fb923c'];
const CHART_ICON = {table:'▦',line:'📈',area:'◣',bar:'▥',pie:'◔',gauge:'◴',gantt:'▤',
  kpi:'◆',scatter:'⁘',funnel:'▽',radar:'✧'};

const TOKEN_KEY = 'er_token';
const getToken = () => sessionStorage.getItem(TOKEN_KEY) || '';
const setToken = t => sessionStorage.setItem(TOKEN_KEY, t || '');
const clearToken = () => sessionStorage.removeItem(TOKEN_KEY);

const S = {
  view:'workbench', ds:[], reports:[], dashboards:[], chartTypes:[],
  settings:{}, menuMeta:[], themePresets:[],
  user:null, roleTemplates:[], version:'', lastUpgrade:null, dataDir:'',
  curDs:null, curReport:null, curDash:null, dirty:false,
  wb:{ dsId:null, sql:'', params:{}, result:null, chartType:'line', cfg:{} },
  screenMode:false, viewMode:false, scale:1, tick:null, lastRun:{}, busy:{},
  reportTab:'preview', settingsTab:'appearance', dashEdit:true,
  reportGroups:[], groupOpen:{}, dashGroupOpen:{},
  screenId:null, previewFrom:null, canvasW:2400, canvasH:1080, sideCollapsed:false,
  lightTheme:false, previewFull:false, clockTimer:null,
  easy:{ nodes:[], curId:null, draft:null, result:null, open:{}, clip:null,
         treeKey:'', sqlOpen:true, colOpen:false, optional:{},
         sort:{name:null,dir:0}, q:'', editorOpen:true },
};

/* ---------------------------------------------------------------- 主题引擎 */
function hex2rgb(hex){
  const h=String(hex||'').replace('#','');
  if(!/^[0-9a-fA-F]{6}$/.test(h)) return [77,141,255];
  return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];
}
function mixWhite(rgb,amt){
  return '#'+rgb.map(v=>Math.round(v+(255-v)*amt).toString(16).padStart(2,'0')).join('');
}
function mixBlack(rgb,amt){
  return '#'+rgb.map(v=>Math.round(v*(1-amt)).toString(16).padStart(2,'0')).join('');
}
function isLightBg(hex){
  const [r,g,b]=hex2rgb(hex);
  return (r*299+g*587+b*114)/1000 > 150;
}
function rgb2hsl(r,g,b){
  r/=255; g/=255; b/=255;
  const mx=Math.max(r,g,b), mn=Math.min(r,g,b), d=mx-mn, l=(mx+mn)/2;
  let h=0, s=0;
  if(d){
    s=d/(1-Math.abs(2*l-1));
    if(mx===r) h=((g-b)/d)%6; else if(mx===g) h=(b-r)/d+2; else h=(r-g)/d+4;
    h*=60; if(h<0) h+=360;
  }
  return [h, s*100||58, l*100];
}
function hsl2hex(h,s,l){
  s/=100; l/=100;
  const c=(1-Math.abs(2*l-1))*s, x=c*(1-Math.abs((h/60)%2-1)), m=l-c/2;
  let rr=0,gg=0,bb=0;
  if(h<60){rr=c;gg=x;} else if(h<120){rr=x;gg=c;} else if(h<180){gg=c;bb=x;}
  else if(h<240){gg=x;bb=c;} else if(h<300){rr=x;bb=c;} else {rr=c;bb=x;}
  return '#'+[rr,gg,bb].map(v=>Math.round((v+m)*255).toString(16).padStart(2,'0')).join('');
}
function makePalette(p,a){
  const [h,s,l]=rgb2hsl(...hex2rgb(p));
  const arr=[p,a];
  for(let i=0;i<10;i++){
    const hh=(h+(i+1)*34+(i%2?14:0))%360;
    arr.push(hsl2hex(hh,Math.max(52,Math.min(84,s)),Math.max(48,Math.min(68,l))));
  }
  return arr;
}
function applyTheme(st){
  st=st||S.settings||{};
  const p=st.color_primary||'#204e78', a=st.color_accent||'#3c74a8', bg=st.color_bg||'#f5f7fa';
  const pr=hex2rgb(p), ar=hex2rgb(a), br=hex2rgb(bg), r=document.documentElement.style;
  const light=isLightBg(bg);
  S.lightTheme=light;
  document.body.classList.toggle('light-theme',light);
  const [h]=rgb2hsl(...pr);
  S.themeHue=h;
  // 品牌色跟随用户选择；中性色采用固定的干净商务色板，不随主色色相漂移，
  // 保证背景纯净、文字/边框稳定可读（正式商务风）。
  r.setProperty('--blue',p); r.setProperty('--blue-rgb',pr.join(','));
  r.setProperty('--accent',a); r.setProperty('--accent-rgb',ar.join(','));
  r.setProperty('--blue-lite',light?mixBlack(pr,.32):mixWhite(pr,.55));
  r.setProperty('--accent-lite',light?mixBlack(ar,.34):mixWhite(ar,.55));
  r.setProperty('--bg',bg);
  if(light){
    r.setProperty('--bg2','#ffffff');
    r.setProperty('--bg-canvas',mixWhite(br,.55));
    r.setProperty('--txt','#1c2b3a');
    r.setProperty('--muted','#5b6b7b');
    r.setProperty('--dim','#93a0ad');
    r.setProperty('--line','#e2e7ed');
    r.setProperty('--line2','#cdd6e0');
    r.setProperty('--panel','#ffffff');
    r.setProperty('--panel2','#eef2f7');
    r.setProperty('--head-ink','#12263a');
    r.setProperty('--chart-axis','#5b6b7b');
    r.setProperty('--topbar-bg','#ffffff');
    r.setProperty('--side-bg','#ffffff');
    r.setProperty('--input-bg','#ffffff');
    r.setProperty('--surface-soft','#f7f9fb');
    r.setProperty('--widget-bg','#ffffff');
    r.setProperty('--link','#1c5a8f');
    r.setProperty('--link-hover','#123f68');
    r.setProperty('--link-bg','rgba(32,78,120,.07)');
    r.setProperty('--danger-ink','#b42318');
    r.setProperty('--shadow','0 1px 2px rgba(20,40,64,.06),0 4px 12px rgba(20,40,64,.04)');
  }else{
    r.setProperty('--bg2',mixWhite(br,.10));
    r.setProperty('--bg-canvas',mixWhite(br,.03));
    r.setProperty('--txt','#e8eef6');
    r.setProperty('--muted','#9aa9bd');
    r.setProperty('--dim','#6b7d95');
    r.setProperty('--line','rgba(160,180,205,.16)');
    r.setProperty('--line2','rgba(160,180,205,.28)');
    r.setProperty('--panel','rgba(255,255,255,.045)');
    r.setProperty('--panel2','rgba(255,255,255,.075)');
    r.setProperty('--head-ink','#ffffff');
    r.setProperty('--chart-axis','#9aa9bd');
    r.setProperty('--topbar-bg','rgba(14,20,32,.92)');
    r.setProperty('--side-bg','rgba(12,18,30,.86)');
    r.setProperty('--input-bg','rgba(8,13,24,.7)');
    r.setProperty('--surface-soft','rgba(8,13,24,.38)');
    r.setProperty('--widget-bg','rgba(20,28,44,.94)');
    r.setProperty('--link','#8ec9ff');
    r.setProperty('--link-hover','#c2e2ff');
    r.setProperty('--link-bg','rgba(142,201,255,.12)');
    r.setProperty('--danger-ink','#ffb4b4');
    r.setProperty('--shadow','0 1px 2px rgba(0,0,0,.3),0 6px 16px rgba(0,0,0,.22)');
  }
  PALETTE=makePalette(p,a);
}
// 首屏防闪烁：服务端已把当前主题注入页面，脚本加载即应用（登录页也跟随主题）
if(window.__ER_THEME__) applyTheme(window.__ER_THEME__);
function applyCanvasSize(size){
  const m=/^(\d+)x(\d+)$/.exec(size||'');
  S.canvasW=m?Number(m[1]):2400;
  S.canvasH=m?Number(m[2]):1080;
  const r=document.documentElement.style;
  r.setProperty('--canvas-w',S.canvasW+'px');
  r.setProperty('--canvas-h',S.canvasH+'px');
  if(typeof fitCanvas==='function') fitCanvas();
}
function chartPalette(){
  if(S.lightTheme){
    const h=S.themeHue==null?100:S.themeHue;
    return {ink:hsl2hex(h,18,28),axis:hsl2hex(h,12,44),
      grid:`hsla(${h},30%,50%,.14)`,line:`hsla(${h},30%,50%,.30)`,
      tipBg:'rgba(255,255,255,.97)',tipInk:hsl2hex(h,24,15),tipBorder:`hsla(${h},30%,50%,.30)`,
      gaugeBg:`hsla(${h},30%,50%,.16)`,border:'#ffffff',
      splitArea:[`hsla(${h},50%,50%,.04)`,`hsla(${h},50%,50%,.08)`]};
  }
  return {ink:'#c9d9f2',axis:'#8ea2c4',grid:'rgba(140,170,225,.09)',line:'rgba(140,170,225,.28)',
    tipBg:'rgba(15,25,45,.96)',tipInk:'#e8f0ff',tipBorder:'rgba(140,170,225,.3)',
    gaugeBg:'rgba(140,170,225,.15)',border:'#0c1426',
    splitArea:['rgba(77,141,255,.03)','rgba(77,141,255,.07)']};
}
function applyBranding(st){
  st=st||S.settings||{};
  const name=st.brand_name||'Easy-report';
  $('#brandName').textContent=name;
  $('#brandSub').textContent=st.brand_sub||'';
  $('#brandMark').textContent=(name.trim().charAt(0)||'E').toUpperCase();
  document.title=st.page_title||name;
}
function renderNav(){
  const st=S.settings||{}, meta=S.menuMeta||[];
  const map={}; meta.forEach(m=>map[m.key]=m);
  const hidden=st.menu_hidden||[];
  const order=(st.menu_order||[]).slice();
  meta.forEach(m=>{ if(!order.includes(m.key)) order.push(m.key); });
  const u=S.user||{};
  const allowed = u.role==='admin' ? meta.map(m=>m.key) : (u.menus||[]);
  let keys=order.filter(k=>map[k]&&!hidden.includes(k)&&allowed.includes(k));
  if(st.simple_mode) keys=keys.filter(k=>k==='easy');   // 极简模式：只留数据报表
  $('#nav').innerHTML=keys.map(k=>
    `<button data-view="${k}" class="${S.view===k?'active':''}"><i>${map[k].icon}</i>${esc(map[k].label)}</button>`).join('');
  $$('#nav button').forEach(b=>b.onclick=()=>switchView(b.dataset.view));
  const bs=$('#btnSettings'); if(bs) bs.classList.toggle('active',S.view==='settings');
  applyUserChip();
}

/* ---------------------------------------------------------------- 基础 */
async function api(url, method, body){
  const opt = { method: method || 'GET', headers:{'Content-Type':'application/json'} };
  const tk = getToken();
  if(tk) opt.headers['X-ER-Token'] = tk;
  if(body !== undefined) opt.body = JSON.stringify(body);
  let r, j;
  try { r = await fetch(url, opt); } catch(e){ throw new Error('无法连接服务：'+e.message); }
  try { j = await r.json(); } catch(e){ throw new Error('服务返回异常 (HTTP '+r.status+')'); }
  if(j.need_login){ clearToken(); showLogin('login'); throw new Error('未登录或会话已失效，请先登录'); }
  if(!r.ok || j.ok === false) throw new Error(j.error || ('HTTP '+r.status));
  return j;
}
let _toastTimer;
function toast(msg, type){
  const el=$('#toast'); el.textContent=msg; el.className='toast '+(type||'');
  el.classList.remove('hidden'); clearTimeout(_toastTimer);
  _toastTimer=setTimeout(()=>el.classList.add('hidden'), 2800);
}
let _loadCount=0;
function loading(on, text){ _loadCount = on ? _loadCount+1 : Math.max(0,_loadCount-1);
  if(text) $('#loadingText').textContent=text;
  $('#loading').classList.toggle('hidden', _loadCount===0); }
function withLoading(p, text){ loading(true,text); return p.finally(()=>loading(false)); }
function showLogin(mode){
  const setup = mode === 'setup';
  $('#loginMask').classList.remove('hidden');
  $('#loginTitle').textContent = setup ? '首次安装 · 创建管理员' : '报表系统登录';
  $('#loginDesc').textContent = setup ? '系统尚未创建账号，请先设置管理员' : '请输入账号密码后继续使用';
  $('#loginForm').classList.toggle('hidden', setup);
  $('#setupForm').classList.toggle('hidden', !setup);
  $('#loginErr').textContent = '';
  $('#loginHint').textContent = setup
    ? '该账号拥有全部菜单与用户管理权限，密码至少 8 位。'
    : '连续 5 次登录失败将锁定 10 分钟。';
  $('#loginLogo').textContent = (S.settings && S.settings.brand_name || 'E').trim().charAt(0).toUpperCase();
  setTimeout(()=>{ const el=$(setup?'#setupUser':'#loginPass'); if(el) el.focus(); },60);
}
function applyUserChip(){
  const u = S.user || {};
  const roleLabel = u.role === 'admin' ? '管理员'
    : ((S.roleTemplates.find(r=>r.key===u.role)||{}).label || u.role || '');
  $('#topUser').textContent = u.username ? '👤 ' + (u.name || u.username) + ' · ' + roleLabel : '';
  $('#btnSettings').classList.toggle('hidden', u.role !== 'admin');
  $('#btnLogout').classList.toggle('hidden', !u.username);
}
function setMain(html){ $('#main').innerHTML=html; }
function setSide(html){ $('#sidebar').innerHTML=html; }
function chartOptions(list, selected){
  return (list||[]).map(c=>`<option value="${esc(c.key)}" ${c.key===selected?'selected':''}>${esc(c.label)}</option>`).join('');
}
function dsOptions(selected){
  return S.ds.map(d=>`<option value="${d.id}" ${String(d.id)===String(selected)?'selected':''}>${esc(d.name)}</option>`).join('');
}
function fromPairs(names){ const o={}; (names||[]).forEach(n=>o[n]=''); return o; }
function mergeParams(rep, override){
  const p={}; (rep.params||[]).forEach(x=>p[x.name]=x.default==null?'':x.default);
  return Object.assign(p, override||{});
}
function num(v){ const n=Number(v); return isFinite(n)?n:0; }

/* ---------------------------------------------------------------- 参数面板 */
function paramHtml(params, values, id){
  const fields=(params||[]).map(p=>{
    const v = values && values[p.name]!=null ? values[p.name] : (p.default==null?'':p.default);
    let input;
    if(p.type==='select'){
      input=`<select data-p="${esc(p.name)}" data-opt="${esc(p.options_sql||'')}" data-empty="${esc(p.empty||'全部')}" data-val="${esc(v)}">
        <option value="">${esc(p.empty||'全部')}</option></select>`;
    } else if(p.type==='date'){
      input=`<input type="date" data-p="${esc(p.name)}" value="${esc(v)}">`;
    } else if(p.type==='number'){
      input=`<input type="number" data-p="${esc(p.name)}" value="${esc(v)}">`;
    } else {
      input=`<input type="text" data-p="${esc(p.name)}" value="${esc(v)}" placeholder="${esc(p.label||p.name)}">`;
    }
    return `<div class="field"><label>${esc(p.label||p.name)}</label>${input}</div>`;
  }).join('');
  return `<div class="param-bar" id="${id}">${fields || '<span class="hint">该报表无查询参数，直接点击查询即可</span>'}</div>`;
}
async function hydrateParams(container, dsId){
  const sels=$$(`#${container} select[data-opt]`);
  for(const sel of sels){
    const sql=sel.dataset.opt; if(!sql) continue;
    try{
      const r=await api('/api/options','POST',{ds_id:dsId,sql});
      const keep=sel.dataset.val||'';
      sel.innerHTML=`<option value="">${esc(sel.dataset.empty)}</option>`+
        r.items.map(x=>`<option value="${esc(x)}" ${String(x)===String(keep)?'selected':''}>${esc(x)}</option>`).join('');
    }catch(e){ sel.innerHTML=`<option value="">选项加载失败</option>`; }
  }
}
function readParams(container){
  const o={}; $$(`#${container} [data-p]`).forEach(el=>o[el.dataset.p]=el.value); return o;
}
function guessParams(sql, values){
  const names=[...new Set((sql.match(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g)||[])
    .map(x=>x.replace(/[{}\s]/g,'')))];
  return names.map(n=>{
    const t=/date|day|time|month|日期|时间/i.test(n)?'date':(/num|count|qty|id$|数量/i.test(n)?'number':'text');
    let d = values && values[n]!=null ? values[n] : '';
    if(!d && t==='date') d = /start|begin|from|起/i.test(n)?yearStart():todayStr();
    return {name:n,label:n,type:t,default:d,options_sql:'',empty:'全部'};
  });
}

/* ---------------------------------------------------------------- ECharts 映射 */
function baseOpt(){
  const cp=chartPalette();
  return {
    backgroundColor:'transparent', color:PALETTE,
    textStyle:{color:cp.ink,fontFamily:'Microsoft YaHei',fontSize:12},
    tooltip:{trigger:'axis',backgroundColor:cp.tipBg,borderColor:cp.tipBorder,
      borderWidth:1,textStyle:{color:cp.tipInk,fontSize:12},
      axisPointer:{type:'shadow',shadowStyle:{color:cp.grid}}},
    legend:{top:6,type:'scroll',textStyle:{color:cp.axis,fontSize:11},itemWidth:13,itemHeight:8},
    grid:{left:18,right:24,top:48,bottom:16,containLabel:true},
    animationDuration:520, animationEasing:'cubicOut',
  };
}
function pivot(ctx, cfg){
  const cols=ctx.columns||[], rows=ctx.rows||[];
  if(!rows.length) return {cats:[],series:[]};
  const xName=((cfg.x||'').split(',')[0]||cols[0]||'').trim();
  const yNames=(cfg.y||'').split(',').map(s=>s.trim()).filter(Boolean);
  const sName=(cfg.series||'').trim();
  const xi=cols.indexOf(xName), si=cols.indexOf(sName);
  let yi=yNames.map(n=>cols.indexOf(n)).filter(i=>i>=0);
  if(!yi.length) yi=[rows[0].length>1?1:0];
  const agg=cfg.agg||'sum';
  const catOrder=[], seriesMap=new Map();
  rows.forEach(r=>{
    const cat=xi>=0?String(r[xi]==null?'':r[xi]):'';
    if(!catOrder.includes(cat)) catOrder.push(cat);
    const group=si>=0?String(r[si]==null?'':r[si]):null;
    yi.forEach(yidx=>{
      const label=cols[yidx]||'数值';
      const name=si>=0?(yi.length>1?group+'·'+label:group):label;
      if(!seriesMap.has(name)) seriesMap.set(name,new Map());
      const m=seriesMap.get(name), v=num(r[yidx]);
      if(!m.has(cat)) m.set(cat,{sum:0,n:0,max:-Infinity,min:Infinity,first:v});
      const o=m.get(cat); o.sum+=v; o.n++; o.max=Math.max(o.max,v); o.min=Math.min(o.min,v);
    });
  });
  const series=[...seriesMap.entries()].map(([name,m])=>({
    name, data:catOrder.map(c=>{
      const o=m.get(c); if(!o) return 0;
      let v = agg==='avg'?o.sum/o.n : agg==='max'?o.max : agg==='min'?o.min
            : agg==='count'?o.n : agg==='none'?o.first : o.sum;
      return Math.round(v*100)/100;
    })
  }));
  return {cats:catOrder,series,yNames};
}
function axisValue(extra){
  const cp=chartPalette();
  return Object.assign({type:'value',nameTextStyle:{color:cp.axis,fontSize:11},
    axisLabel:{color:cp.axis,fontSize:11,formatter:v=>shortNum(v)},
    axisLine:{show:false}, axisTick:{show:false},
    splitLine:{lineStyle:{color:cp.grid,type:'dashed'}}}, extra||{});
}
function axisCategory(data, rotate){
  const cp=chartPalette();
  return {type:'category',data,boundaryGap:true,
    axisLabel:{color:cp.axis,fontSize:11,rotate:rotate||0,hideOverlap:true},
    axisLine:{lineStyle:{color:cp.line}},axisTick:{show:false}};
}
function toDateMs(v){
  if(v==null||v==='') return 0;
  if(typeof v==='number') return v<1e11?v*1000:v;
  const t=Date.parse(String(v).replace(' ','T'));
  return isNaN(t)?0:t;
}
function fmtDate(ms){ const d=new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`; }

function buildOption(rep, ctx){
  const t=rep.chart_type, cfg=rep.config||{}, o=baseOpt(), cp=chartPalette();
  const p=pivot(ctx,cfg);
  if(['line','area','bar'].includes(t)){
    const type=t==='area'?'line':t;
    const rot=p.cats.length>12?28:0;
    if(cfg.horizontal){
      o.xAxis=axisValue({name:cfg.unit||''});
      o.yAxis=axisCategory(p.cats,0);
      o.grid={left:18,right:34,top:44,bottom:14,containLabel:true};
    } else {
      o.xAxis=axisCategory(p.cats,rot);
      o.yAxis=axisValue({name:cfg.unit||''});
      o.grid={left:18,right:24,top:48,bottom:p.cats.length>12?36:16,containLabel:true};
    }
    o.series=p.series.map((s,i)=>({
      name:s.name,type,data:s.data,smooth:cfg.smooth!==false&&type==='line',
      showSymbol:p.cats.length<=16, symbolSize:6, barMaxWidth:30,
      stack:cfg.stack?'total':undefined,
      areaStyle:(t==='area'||cfg.area)?{opacity:.2}:undefined,
      lineStyle:{width:2.2}, itemStyle:{borderRadius:type==='bar'?[4,4,0,0]:0,color:PALETTE[i%PALETTE.length]},
      label:{show:!!cfg.show_label,color:cp.ink,fontSize:10,position:cfg.horizontal?'right':'top',formatter:q=>fmtNum(q.value)},
    }));
    return o;
  }
  if(t==='pie'){
    const s=p.series[0]||{data:[]};
    o.tooltip={trigger:'item',backgroundColor:cp.tipBg,borderColor:cp.tipBorder,
      textStyle:{color:cp.tipInk},formatter:'{b}<br/>{c} ({d}%)'};
    o.legend={type:'scroll',orient:'vertical',right:8,top:'middle',textStyle:{color:cp.axis,fontSize:11},itemWidth:11,itemHeight:8};
    o.series=[{type:'pie',radius:cfg.donut?['40%','68%']:'65%',center:['40%','52%'],
      data:p.cats.map((c,i)=>({name:c,value:s.data[i]||0})),
      label:{show:!!cfg.show_label,color:cp.ink,fontSize:11,formatter:'{b} {d}%'},
      labelLine:{lineStyle:{color:cp.line}},
      itemStyle:{borderColor:cp.border,borderWidth:2},
      emphasis:{scale:true,scaleSize:6}}];
    return o;
  }
  if(t==='gauge'){
    const cols=ctx.columns||[], rows=ctx.rows||[];
    const yName=((cfg.y||'').split(',')[0]||cols[1]||'').trim();
    const yi=cols.indexOf(yName); const vi=yi>=0?yi:(cols.length>1?1:0);
    const ni=cols.indexOf((cfg.x||cols[0]||'').trim());
    const max=Number(cfg.gauge_max)||100, warn=num(cfg.warn)||max*.7, danger=num(cfg.danger)||max*.85;
    const items=rows.slice(0,6).map(r=>({name:ni>=0?String(r[ni]):(cols[vi]||'指标'),value:num(r[vi])}));
    const n=items.length;
    const positions=items.map((_,i)=>{
      if(n===1) return ['50%','54%'];
      if(n<=3) return [(i+1)*100/(n+1)+'%','55%'];
      const perRow=Math.ceil(n/2); const row=Math.floor(i/perRow); const cnt=row===0?perRow:n-perRow;
      const k=i%perRow; return [(k+1)*100/(cnt+1)+'%', n>3?(row===0?'31%':'76%'):'55%'];
    });
    o.tooltip={show:true,backgroundColor:cp.tipBg,borderColor:cp.tipBorder,
      textStyle:{color:cp.tipInk},formatter:q=>`${q.name}<br/>${fmtNum(q.value)} ${cfg.gauge_unit||''}`};
    o.series=items.map((it,i)=>{
      const color=it.value>=danger?'#f87171':it.value>=warn?'#fbbf24':PALETTE[0];
      return {type:'gauge',center:positions[i],radius:n<=3?'68%':'39%',min:0,max,
        startAngle:210,endAngle:-30,splitNumber:5,
        axisLine:{lineStyle:{width:n<=3?13:9,color:[[1,cp.gaugeBg]]}},
        progress:{show:true,width:n<=3?13:9,itemStyle:{color}},
        pointer:{width:4,length:'58%',itemStyle:{color}},
        axisTick:{show:false},splitLine:{show:false},axisLabel:{show:false},
        anchor:{show:false},
        title:{color:cp.axis,fontSize:11,offsetCenter:[0,'70%']},
        detail:{valueAnimation:true,fontSize:n<=3?22:16,color:cp.ink,offsetCenter:[0,'40%'],
          formatter:v=>`${fmtNum(v)}${cfg.gauge_unit||''}`},
        data:[{value:it.value,name:it.name}]};
    });
    return o;
  }
  if(t==='gantt'){
    const g=cfg.gantt||{}, cols=ctx.columns||[];
    const ix=n=>cols.indexOf(n);
    const items=(ctx.rows||[]).map(r=>({
      name:String(ix(g.name)>=0?r[ix(g.name)]:''),
      group:String(ix(g.group)>=0?r[ix(g.group)]:''),
      owner:String(ix(g.label)>=0?r[ix(g.label)]:''),
      progress:ix(g.progress)>=0?num(r[ix(g.progress)]):0,
      s:toDateMs(ix(g.start)>=0?r[ix(g.start)]:''),
      e:toDateMs(ix(g.end)>=0?r[ix(g.end)]:''),
    })).filter(x=>x.s&&x.e&&x.e>x.s).slice(0,40);
    if(!items.length) return {...o,xAxis:{show:false},yAxis:{show:false},series:[]};
    const min=Math.min(...items.map(x=>x.s)), max=Math.max(...items.map(x=>x.e));
    const span=Math.max(max-min,86400000);
    const groups=[...new Set(items.map(x=>x.group))];
    o.tooltip={trigger:'item',backgroundColor:cp.tipBg,borderColor:cp.tipBorder,
      textStyle:{color:cp.tipInk},formatter:q=>{
        const i=items[q.dataIndex]; if(!i) return '';
        return `<b>${esc(i.name)}</b><br/>项目：${esc(i.group)}<br/>负责人：${esc(i.owner)}<br/>${fmtDate(i.s)} ~ ${fmtDate(i.e)}<br/>进度：${i.progress}%`;
      }};
    o.legend={show:false};
    o.grid={left:18,right:26,top:40,bottom:12,containLabel:true};
    o.xAxis={type:'value',min:min-span*.02,max:max+span*.02,
      axisLabel:{color:cp.axis,fontSize:10,formatter:v=>fmtDate(v)},
      splitLine:{lineStyle:{color:cp.grid,type:'dashed'}},axisLine:{show:false}};
    o.yAxis={type:'category',data:items.map(x=>x.name),inverse:true,
      axisLabel:{color:cp.axis,fontSize:11,width:100,overflow:'truncate'},
      axisLine:{show:false},axisTick:{show:false},splitLine:{show:false}};
    o.series=[
      {name:'起点',type:'bar',stack:'g',silent:true,itemStyle:{color:'transparent'},
       data:items.map(x=>x.s),barMaxWidth:18,tooltip:{show:false}},
      {name:'排期',type:'bar',stack:'g',barMaxWidth:18,
       data:items.map(x=>({value:x.e-x.s,
         itemStyle:{color:PALETTE[Math.max(0,groups.indexOf(x.group))%PALETTE.length],borderRadius:4,opacity:.9}})),
       label:{show:true,position:'insideLeft',color:'#fff',fontSize:10,
         formatter:q=>{const i=items[q.dataIndex];return i.progress?`${i.progress}%`:'';}}}];
    return o;
  }
  if(t==='scatter'){
    const cols=ctx.columns||[], xi=cols.indexOf((cfg.x||'').trim()), yi=cols.indexOf((cfg.y||'').trim());
    const si=cols.indexOf((cfg.series||'').trim());
    const groups=new Map();
    (ctx.rows||[]).forEach(r=>{
      const g=si>=0?String(r[si]):'数据';
      if(!groups.has(g)) groups.set(g,[]);
      groups.get(g).push([xi>=0?num(r[xi]):0, yi>=0?num(r[yi]):0, r]);
    });
    o.tooltip={trigger:'item',backgroundColor:cp.tipBg,borderColor:cp.tipBorder,
      textStyle:{color:cp.tipInk},formatter:q=>`${q.seriesName}<br/>${cfg.x}: ${fmtNum(q.value[0])}<br/>${cfg.y}: ${fmtNum(q.value[1])}`};
    o.xAxis=axisValue({name:cfg.x||''}); o.yAxis=axisValue({name:cfg.y||''});
    o.grid={left:20,right:30,top:46,bottom:14,containLabel:true};
    o.series=[...groups.entries()].map(([g,arr])=>({name:g,type:'scatter',symbolSize:14,data:arr,
      itemStyle:{opacity:.85}}));
    return o;
  }
  if(t==='funnel'){
    const s=p.series[0]||{data:[]};
    o.tooltip={trigger:'item',backgroundColor:cp.tipBg,borderColor:cp.tipBorder,
      textStyle:{color:cp.tipInk},formatter:'{b}: {c}'};
    o.series=[{type:'funnel',left:'12%',right:'12%',top:38,bottom:16,minSize:'22%',maxSize:'100%',
      sort:'descending',gap:3,label:{show:true,position:'inside',color:'#fff',fontSize:11,formatter:'{b}  {c}'},
      itemStyle:{borderColor:cp.border,borderWidth:2},
      data:p.cats.map((c,i)=>({name:c,value:s.data[i]||0}))}];
    return o;
  }
  if(t==='radar'){
    const s=p.series[0]||{data:[]}, maxv=Number(cfg.radar_max)||Math.max(1,...s.data)*1.2;
    o.tooltip={trigger:'item',backgroundColor:cp.tipBg,borderColor:cp.tipBorder,
      textStyle:{color:cp.tipInk}};
    o.radar={indicator:p.cats.map(c=>({name:c,max:maxv})),center:['50%','54%'],radius:'64%',
      axisName:{color:cp.axis,fontSize:11},
      splitLine:{lineStyle:{color:cp.line}},
      splitArea:{areaStyle:{color:cp.splitArea}},
      axisLine:{lineStyle:{color:cp.line}}};
    o.series=[{type:'radar',data:[{value:s.data,name:cfg.y||'指标',
      areaStyle:{opacity:.28},lineStyle:{width:2},itemStyle:{color:PALETTE[0]}}]}];
    return o;
  }
  return null;
}

/* ---------------------------------------------------------------- 渲染组件 */
function renderTable(el, ctx, cfg, rep, params){
  const cols=ctx.columns||[], rows=ctx.rows||[];
  const size=Number(cfg.page_size)||12;
  if(!rows.length){ el.innerHTML='<div class="empty"><span class="big">▦</span>查询无数据</div>'; return; }
  const state={page:0};
  const draw=()=>{
    const start=state.page*size, page=rows.slice(start,start+size);
    const body=page.map((r,ri)=>`<tr data-ri="${start+ri}">`+cols.map((c,i)=>{
      const v=r[i]; const isNum=typeof v==='number';
      return `<td class="${isNum?'num':''}">${esc(isNum?fmtNum(v):(v==null?'':v))}</td>`;
    }).join('')+'</tr>').join('');
    el.innerHTML=`<div class="table-wrap" style="max-height:100%;height:100%">
      <table class="dt"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody></table></div>
      <div class="pager"><span>共 ${rows.length} 行${ctx.truncated?'（已截断）':''}</span>
        <button class="btn sm" data-pg="-1">上一页</button><span>${state.page+1} / ${Math.max(1,Math.ceil(rows.length/size))}</span>
        <button class="btn sm" data-pg="1">下一页</button></div>`;
    el.querySelectorAll('[data-pg]').forEach(b=>b.onclick=()=>{
      const np=state.page+Number(b.dataset.pg), maxp=Math.ceil(rows.length/size);
      if(np>=0&&np<maxp){ state.page=np; draw(); }
    });
    if(rep && rep.drill && rep.drill.enabled){
      el.querySelectorAll('tr[data-ri]').forEach(tr=>{
        tr.style.cursor='pointer';
        tr.onclick=()=>{
          const ri=Number(tr.dataset.ri), row=rows[ri]||[];
          const key=(rep.config||{}).x||cols[0];
          const ki=cols.indexOf(key);
          const data={}; cols.forEach((c,i)=>data[c]=row[i]);
          handleDrill(rep,{name:ki>=0?String(row[ki]):'',value:'',data,seriesName:''},params||{});
        };
      });
    }
  };
  draw();
}
function renderKpi(el, ctx, cfg){
  const cols=ctx.columns||[], row=ctx.rows[0]||[];
  const names=(cfg.y||'').split(',').map(s=>s.trim()).filter(Boolean);
  let idxs=names.map(n=>cols.indexOf(n)).filter(i=>i>=0);
  if(!idxs.length) idxs=cols.map((_,i)=>i);
  el.innerHTML=`<div class="kpi-grid">`+idxs.map(i=>{
    const label=cols[i]||'', unit=/(额|利润|收入|金额|价)/.test(label)?(cfg.unit||''):'';
    return `<div class="kpi-item"><div class="k-label">${esc(label)}</div>
      <div class="k-value">${esc(fmtNum(row[i]))}<span class="k-unit">${esc(unit)}</span></div></div>`;
  }).join('')+'</div>';
}
function renderWidget(rep, ctx, el, opts){
  if(!el) return;
  opts=opts||{};
  const t=rep.chart_type, cfg=rep.config||{};
  if(t==='table'||t==='kpi'){
    const stale=echarts.getInstanceByDom(el); if(stale) stale.dispose();
    if(t==='table') renderTable(el,ctx,cfg,rep,opts.params); else renderKpi(el,ctx,cfg);
    return;
  }
  let chart=echarts.getInstanceByDom(el);
  if(!chart) chart=echarts.init(el,null,{renderer:'canvas'});
  const option=buildOption(rep,ctx);
  if(!option){ chart.dispose(); el.innerHTML='<div class="empty">暂不支持的图表类型</div>'; return; }
  chart.setOption(option,true);
  if(rep.drill && rep.drill.enabled){
    chart.off('click');
    chart.on('click',p=>handleDrill(rep,p,opts.params||{}));
  }
  el._chart=chart;
}
function resizeAllCharts(){
  $$('.chart-box').forEach(el=>{ const c=echarts.getInstanceByDom(el); if(c) c.resize(); });
}

/* ---------------------------------------------------------------- 下钻 */
function resolveToken(tpl, p, params){
  if(typeof tpl!=='string') return tpl;
  return tpl.replace(/\$\{([^}]+)\}/g,(_,k)=>{
    if(k.indexOf('param:')===0) return params[k.slice(6)]==null?'':params[k.slice(6)];
    if(k.indexOf('data:')===0) return (p.data&&typeof p.data==='object')?(p.data[k.slice(5)]??''):'';
    if(k==='name') return p.name==null?'':p.name;
    if(k==='seriesName') return p.seriesName==null?'':p.seriesName;
    if(k==='value'){
      const v=p.value;
      if(Array.isArray(v)) return v.length>1?v[1]:v[0];
      if(v&&typeof v==='object') return v.value??'';
      return v??'';
    }
    return params[k]==null?'':params[k];
  });
}
function openDrawer(title, sub){
  $('#drawerTitle').textContent=title; $('#drawerSub').textContent=sub||'';
  $('#drawerMask').classList.remove('hidden'); $('#drawer').classList.remove('hidden');
}
function closeDrawer(){ $('#drawerMask').classList.add('hidden'); $('#drawer').classList.add('hidden'); }
async function handleDrill(rep, p, params){
  const d=rep.drill||{}; if(!d.enabled||!d.target_id) return;
  const target=S.reports.find(r=>r.id===Number(d.target_id));
  if(!target){ toast('下钻目标报表不存在','bad'); return; }
  const next={};
  Object.keys(d.mapping||{}).forEach(k=>next[k]=resolveToken(d.mapping[k],p,params));
  if(d.mode==='page'){
    window.open('/?mode=view&report='+target.id+'&p='+encodeURIComponent(JSON.stringify(next)),'_blank');
    return;
  }
  openDrawer(target.name,'来自「'+rep.name+'」· '+(p.name||'')+' 下钻结果');
  const box='drillParam_'+uid();
  $('#drawerBody').innerHTML=paramHtml(target.params,next,box)+
    `<div class="row" style="margin:0 0 12px"><button class="btn primary sm" id="drillRun">重新查询</button>
     <button class="btn sm" id="drillNewPage">在新页面打开</button></div>
     <div class="card card-pad"><div class="chart-box" id="drillChart" style="height:${target.chart_type==='table'?'auto':'360px'};min-height:200px"></div></div>
     <div class="card card-pad" style="margin-top:12px;height:280px"><div id="drillTable" style="height:100%"></div></div>`;
  await hydrateParams(box,target.ds_id);
  const run=async()=>{
    const pv=readParams(box);
    try{
      const r=await withLoading(api('/api/reports/'+target.id+'/run','POST',{params:pv}),'下钻查询中…');
      renderWidget(target,r,$('#drillChart'),{params:pv});
      renderTable($('#drillTable'),r,{page_size:8},null,pv);
      $('#drawerSub').textContent='返回 '+r.row_count+' 行 · 耗时 '+r.elapsed_ms+' ms';
    }catch(e){ $('#drillChart').innerHTML='<div class="empty err">'+esc(e.message)+'</div>'; }
  };
  $('#drillRun').onclick=run;
  $('#drillNewPage').onclick=()=>window.open('/?mode=view&report='+target.id+'&p='+
    encodeURIComponent(JSON.stringify(readParams(box))),'_blank');
  run();
}
function openModal(title, body, foot, onReady){
  $('#modalTitle').textContent=title; $('#modalBody').innerHTML=body;
  $('#modalFoot').innerHTML=foot||'<button class="btn" id="mClose2">关闭</button>';
  $('#modalMask').classList.remove('hidden');
  const c2=$('#mClose2'); if(c2) c2.onclick=closeModal;
  if(onReady) onReady();
}
function closeModal(){ $('#modalMask').classList.add('hidden'); }

/* ---------------------------------------------------------------- 数据源视图 */
function renderDsSide(){
  setSide(`<div class="side-head"><b>数据源</b><button class="btn sm primary" id="dsNew">＋ 新建</button></div>
    <div class="side-block" style="margin-top:0;padding-top:0;border:0">
    ${S.ds.map(d=>`<div class="list-item ${S.curDs&&S.curDs.id===d.id?'on':''}" data-ds="${d.id}">
      <span class="li-icon">⛁</span><div class="li-name">${esc(d.name)}<span class="li-sub">${esc(d.type.toUpperCase())} · ${esc(d.database||d.host||'')}</span></div></div>`).join('')}
    </div>
    <div class="side-block"><div class="hint">支持 MySQL / PostgreSQL / SQLite / 自定义连接串。<br>密码经加密后保存在本地元数据库，接口不回传明文。</div></div>`);
  $$('#sidebar [data-ds]').forEach(el=>el.onclick=()=>{ S.curDs=S.ds.find(d=>d.id===Number(el.dataset.ds)); renderDatasources(); });
  $('#dsNew').onclick=()=>{ S.curDs=null; renderDatasources(); };
}
function renderDatasources(){
  S.view='datasources'; renderDsSide();
  const d=S.curDs||{type:'mysql',port:3306};
  setMain(`<div class="section-title"><h2>数据源接入 <span class="sub">连接管理 · 结构浏览</span></h2>
    <span class="tag g">${S.ds.length} 个数据源</span></div>
  <div class="hint" style="margin:-4px 0 12px">${d.id
    ? `正在编辑：<b>${esc(d.name)}</b>。修改类型或数据库会影响引用它的报表；若要新增，请点左侧「＋ 新建」清空表单。`
    : '正在新增数据源，保存后不会改动任何已有条目。'}</div>
  <div class="card card-pad">
    <div class="form-grid">
      <label>名称<input id="f_name" value="${esc(d.name||'')}" placeholder="如：生产只读库"></label>
      <label>类型<select id="f_type">
        <option value="mysql" ${d.type==='mysql'?'selected':''}>MySQL</option>
        <option value="postgresql" ${d.type==='postgresql'?'selected':''}>PostgreSQL</option>
        <option value="sqlite" ${d.type==='sqlite'?'selected':''}>SQLite（本地文件）</option>
        <option value="url" ${d.type==='url'?'selected':''}>自定义 SQLAlchemy 连接串</option>
      </select></label>
      <label>主机 / Host<input id="f_host" value="${esc(d.host||'')}" placeholder="127.0.0.1"></label>
      <label>端口<input id="f_port" type="number" value="${esc(d.port||3306)}"></label>
      <label>数据库 / 文件名<input id="f_db" value="${esc(d.database||'')}" placeholder="yam_realization 或 demo.db"></label>
      <label>用户名<input id="f_user" value="${esc(d.username||'')}"></label>
      <label class="full">密码 / 连接串<input id="f_pwd" type="${d.type==='url'?'text':'password'}" placeholder="${d.has_password?'已保存，留空表示不修改':'输入密码'}"></label>
      <label class="full" id="urlRow" style="display:${d.type==='url'?'block':'none'}">完整连接串（type=url 时填这里）
        <input id="f_url" class="mono" value="${esc(d.url||'')}" placeholder="mysql+pymysql://user:pass@host:3306/db?charset=utf8mb4"></label>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary" id="dsSave">${d.id?'保存修改':'创建数据源'}</button>
      <button class="btn" id="dsTest">测试连接</button>
      ${d.id?'<button class="btn danger" id="dsDel">删除</button>':''}
      ${d.id?'<button class="btn" id="dsSchema">查看表结构</button>':''}
      <span class="hint" id="dsMsg"></span>
    </div>
  </div>
  <div class="card card-pad" style="margin-top:14px">
    <div class="section-title"><h2 style="font-size:14px">表结构浏览</h2><span class="hint">点击表名可复制，用于编写 SQL</span></div>
    <div id="schemaBox"><div class="empty">选择数据源并点击「查看表结构」</div></div>
  </div>`);
  $('#f_type').onchange=e=>{
    $('#urlRow').style.display=e.target.value==='url'?'block':'none';
    $('#f_pwd').type=e.target.value==='url'?'text':'password';
  };
  const collect=()=>({name:$('#f_name').value.trim(),type:$('#f_type').value,
    host:$('#f_host').value.trim(),port:Number($('#f_port').value)||3306,
    database:$('#f_db').value.trim(),username:$('#f_user').value.trim(),
    password:$('#f_pwd').value,url:$('#f_url')?$('#f_url').value.trim():''});
  const saveDs=async(b)=>{
    try{
      if(d.id) await api('/api/ds/'+d.id,'PUT',b); else await api('/api/ds','POST',b);
      toast('保存成功','ok'); await refreshBootstrap(); S.curDs=null; renderDatasources();
    }catch(e){ toast(e.message,'bad'); }
  };
  $('#dsSave').onclick=()=>{
    const b=collect(); if(!b.name){ toast('请填写名称','bad'); return; }
    const changed=d.id && (b.type!==d.type || b.database!==(d.database||''));
    const used=changed?S.reports.filter(r=>Number(r.ds_id)===d.id).length:0;
    if(used){
      openModal('确认修改数据源',
        `<p>数据源「${esc(d.name)}」被 <b>${used}</b> 张报表引用。把类型 / 数据库从
         <span class="mono">${esc(d.type)} / ${esc(d.database||'')}</span> 改为
         <span class="mono">${esc(b.type)} / ${esc(b.database||'')}</span> 会导致这些报表查不到原来的表。</p>
         <p class="hint">如果只是想新增数据源，请点左侧「＋ 新建」后再填写。</p>`,
        '<button class="btn" id="mCancel">取消</button><button class="btn danger" id="mOk">仍然修改</button>',
        ()=>{ $('#mCancel').onclick=closeModal;
               $('#mOk').onclick=()=>{ closeModal(); saveDs(b); }; });
      return;
    }
    saveDs(b);
  };
  $('#dsTest').onclick=async()=>{
    const b=collect(); $('#dsMsg').textContent='正在连接…';
    try{ const r=await api('/api/ds/test','POST',Object.assign({id:d.id},b));
      $('#dsMsg').innerHTML=`<span class="tag g">连接成功 · ${r.elapsed_ms} ms</span>`;
    }catch(e){ $('#dsMsg').innerHTML=`<span class="tag r">${esc(e.message)}</span>`; }
  };
  if($('#dsDel')) $('#dsDel').onclick=()=>openModal('确认删除',
    `<p>确定删除数据源「${esc(d.name)}」？引用它的报表将无法查询。</p>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn danger" id="mOk">确认删除</button>`,
    ()=>{
      $('#mCancel').onclick=closeModal;
      $('#mOk').onclick=async()=>{ try{ await api('/api/ds/'+d.id,'DELETE'); closeModal();
        await refreshBootstrap(); S.curDs=null; renderDatasources(); toast('已删除','ok'); }catch(e){toast(e.message,'bad');} };
    });
  if($('#dsSchema')) $('#dsSchema').onclick=async()=>{
    $('#schemaBox').innerHTML='<div class="empty">读取中…</div>';
    try{ const r=await api('/api/ds/'+d.id+'/schema');
      $('#schemaBox').innerHTML=r.items.length?`<div class="schema-table">`+r.items.map(t=>
        `<div class="schema-item"><b>${esc(t.table)}</b> <span>${t.columns.length} 列</span>
         <div class="schema-cols">${t.columns.map(c=>esc(c.name)).join(' · ')||'—'}</div></div>`).join('')+'</div>'
        :'<div class="empty">未读取到表</div>';
    }catch(e){ $('#schemaBox').innerHTML='<div class="empty err">'+esc(e.message)+'</div>'; }
  };
}

/* ---------------------------------------------------------------- SQL 工作台 */
const DEFAULT_SQL = `SELECT substr(order_date, 1, 7) AS 月份,
       region AS 区域,
       ROUND(SUM(sales_amount), 2) AS 销售额
FROM sales_order
WHERE order_date >= {{start_date}}
  AND order_date <= {{end_date}}
GROUP BY substr(order_date, 1, 7), region
ORDER BY 月份`;
function renderWbSide(){
  setSide(`<div class="side-head"><b>选择数据源</b></div>
    ${S.ds.map(d=>`<div class="list-item ${S.wb.dsId===d.id?'on':''}" data-wbds="${d.id}">
      <span class="li-icon">⛁</span><div class="li-name">${esc(d.name)}<span class="li-sub">${esc(d.type.toUpperCase())}</span></div></div>`).join('')}
    <div class="side-block"><div class="side-head"><b>库内表</b><button class="btn sm" id="wbSchema">刷新</button></div>
      <div id="wbTables" class="hint">点击「刷新」加载表结构</div></div>
    <div class="side-block"><div class="hint">
      <b style="color:var(--blue-lite)">参数写法</b><br>在 SQL 中用 <span class="mono">{{参数名}}</span> 占位，
      系统会自动识别并生成查询控件，参数通过绑定变量传入，安全且可反复查询。<br>
      模糊匹配请把 % 写进参数值，或用 CONCAT('%', {{参数名}}, '%')。<br><br>
      <b style="color:var(--blue-lite)">只读护栏</b><br>仅允许 SELECT / WITH / SHOW / EXPLAIN，
      拦截写操作与多语句，单次最多 ${window.__MAXROWS__||20000} 行。
    </div></div>`);
  $$('#sidebar [data-wbds]').forEach(el=>el.onclick=()=>{
    S.wb.dsId=Number(el.dataset.wbds); renderWorkbench(); loadWbSchema(); });
  $('#wbSchema').onclick=loadWbSchema;
}
async function loadWbSchema(){
  const box=$('#wbTables'); if(!box) return;
  box.innerHTML='读取中…';
  try{ const r=await api('/api/ds/'+S.wb.dsId+'/schema');
    box.innerHTML=r.items.length?r.items.map(t=>`<div class="schema-item" style="padding:5px 2px;cursor:pointer"
      data-table="${esc(t.table)}" title="点击插入表名"><b>${esc(t.table)}</b>
      <div class="schema-cols">${t.columns.slice(0,8).map(c=>esc(c.name)).join(' · ')}</div></div>`).join('')
      :'未找到表';
    $$('#wbTables [data-table]').forEach(el=>el.onclick=()=>{
      const ta=$('#wbSql'); ta.value=ta.value.replace(/FROM\s*$/i,'FROM ')+' '+el.dataset.table; ta.focus(); });
  }catch(e){ box.innerHTML='<span class="err">'+esc(e.message)+'</span>'; }
}
function renderWorkbench(){
  S.view='workbench'; renderWbSide();
  const w=S.wb;
  setMain(`<div class="section-title"><h2>SQL 工作台 <span class="sub">即写即查 · 参数化 · 一键沉淀为报表</span></h2>
    <span class="tag">灵活查询</span></div>
  <div class="card card-pad">
    <div class="editor-bar">
      <div class="row"><span class="muted" style="font-size:12px">数据源</span>
        <select id="wbDs" style="width:210px">${dsOptions(w.dsId)}</select>
        <span class="muted" style="font-size:12px;margin-left:8px">图表</span>
        <select id="wbChart" style="width:150px">${chartOptions(S.chartTypes,w.chartType)}</select></div>
      <div class="row"><button class="btn sm" id="wbFormat">格式化</button>
        <button class="btn sm" id="wbSave">保存为报表</button>
        <button class="btn primary" id="wbRun">▶ 执行查询</button></div>
    </div>
    <textarea id="wbSql" class="sql-editor" spellcheck="false">${esc(w.sql||DEFAULT_SQL)}</textarea>
    <div id="wbParamSlot"></div>
    <div class="stat-line" id="wbStat" style="margin-top:10px">
      <span>状态：<b id="wbState">待执行</b></span><span id="wbRows"></span><span id="wbTime"></span></div>
  </div>
  <div class="result-split" style="margin-top:14px">
    <div class="card card-pad"><div class="section-title"><h2 style="font-size:14px">图形预览</h2>
      <span class="hint" id="wbChartHint">切换图表类型可即时重绘</span></div>
      <div class="chart-box chart-area" id="wbChartBox"></div></div>
    <div class="card card-pad"><div class="section-title"><h2 style="font-size:14px">结果数据</h2>
      <span class="hint">最多展示前 ${window.__MAXROWS__||20000} 行</span></div>
      <div id="wbTable" style="height:390px"></div></div>
  </div>`);
  $('#wbDs').onchange=e=>{ S.wb.dsId=Number(e.target.value); renderWorkbench(); loadWbSchema(); };
  $('#wbChart').onchange=e=>{
    S.wb.chartType=e.target.value;
    if(S.wb.result) previewWorkbench();
  };
  $('#wbFormat').onclick=()=>toast('编辑器保留原始 SQL，不做强制格式化，避免破坏自定义方言');
  syncWbParams();
  $('#wbRun').onclick=runWorkbench;
  $('#wbSave').onclick=saveAsReport;
}
function syncWbParams(){
  const sql=$('#wbSql').value;
  const defs=guessParams(sql,S.wb.params);
  const base={}; defs.forEach(d=>base[d.name]=d.default);
  const merged=Object.assign(base,S.wb.params);
  const box='wbParam_'+uid();
  $('#wbParamSlot').innerHTML=paramHtml(defs,merged,box);
  $('#wbSql').oninput=()=>{
    const nd=guessParams($('#wbSql').value,S.wb.params);
    if(nd.map(x=>x.name).join()!==defs.map(x=>x.name).join()) syncWbParams();
  };
  hydrateParams(box,S.wb.dsId);
  S.wb._paramBox=box;
}
async function runWorkbench(){
  const sql=$('#wbSql').value.trim(); if(!sql){ toast('SQL 不能为空','bad'); return; }
  S.wb.sql=sql;
  if(S.wb._paramBox) S.wb.params=readParams(S.wb._paramBox);
  $('#wbState').textContent='查询中…';
  try{
    const r=await withLoading(api('/api/query','POST',
      {ds_id:S.wb.dsId,sql,params:S.wb.params,max_rows:5000,source:'workbench'}),'执行查询中…');
    S.wb.result=r;
    $('#wbState').innerHTML='<span class="tag g">成功</span>';
    $('#wbRows').innerHTML='返回 <b>'+r.row_count+'</b> 行'+(r.truncated?'（已截断）':'');
    $('#wbTime').innerHTML='耗时 <b>'+r.elapsed_ms+'</b> ms';
    previewWorkbench();
  }catch(e){
    $('#wbState').innerHTML='<span class="tag r">失败</span>';
    $('#wbRows').textContent=''; $('#wbTime').textContent='';
    $('#wbChartBox').innerHTML='<div class="empty err">'+esc(e.message)+'</div>';
    toast(e.message,'bad');
  }
}
function previewWorkbench(){
  const r=S.wb.result; if(!r) return;
  const cols=r.columns||[];
  const auto=(t)=>{
    const cfg={x:cols[0]||'',y:cols[cols.length-1]||'',series:'',agg:'sum'};
    if(cols.length>=3&&['line','area','bar'].includes(t)) cfg.series=cols[1];
    if(t==='gantt') return {gantt:{name:cols[0],group:cols[1]||'',start:cols[2]||'',end:cols[3]||'',progress:cols[4]||'',label:''}};
    return cfg;
  };
  const rep={id:0,name:'临时预览',chart_type:S.wb.chartType,config:auto(S.wb.chartType),
    params:[],drill:{}};
  renderWidget(rep,r,$('#wbChartBox'),{params:S.wb.params});
  renderTable($('#wbTable'),r,{page_size:14},null,S.wb.params);
  $('#wbChartHint').textContent=S.wb.chartType==='table'?'表格模式：左侧同步展示':
    (S.wb.chartType==='kpi'?'指标卡模式':'可在配置中调整字段映射');
}
function saveAsReport(){
  const r=S.wb.result, cols=r?r.columns:[];
  const opt=n=>cols.map(c=>`<option value="${esc(c)}" ${c===n?'selected':''}>${esc(c)}</option>`).join('');
  openModal('保存为报表',`
    <div class="form-grid">
      <label class="full">报表名称<input id="sv_name" value="${esc((S.settings.report_title_prefix||'')+'新建报表 '+todayStr())}"></label>
      <label>所属合集${groupInput('sv_group','')}</label>
      <label>图表类型<select id="sv_type">${chartOptions(S.chartTypes,S.wb.chartType)}</select></label>
      <label>数据源<select id="sv_ds">${dsOptions(S.wb.dsId)}</select></label>
      <label>X 轴 / 名称字段<select id="sv_x">${opt(cols[0])}</select></label>
      <label>Y 轴 / 数值字段<select id="sv_y">${opt(cols[cols.length-1])}</select></label>
      <label>分组字段（可空）<select id="sv_s"><option value="">不分组</option>${opt(cols[1])}</select></label>
      <label>聚合方式<select id="sv_agg"><option value="sum">求和 sum</option><option value="avg">平均 avg</option>
        <option value="max">最大 max</option><option value="min">最小 min</option><option value="count">计数 count</option>
        <option value="none">不聚合</option></select></label>
      <label class="full">备注<input id="sv_remark" placeholder="用途说明（选填）"></label>
    </div>
    <p class="hint" style="margin-top:12px">SQL 中的 <span class="mono">{{参数}}</span> 会自动转为可配置查询条件，
      保存后可在「报表中心」继续编辑字段映射、下钻与刷新策略。</p>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">保存报表</button>`);
  $('#mCancel').onclick=closeModal;
  $('#mOk').onclick=async()=>{
    const body={name:$('#sv_name').value.trim(),ds_id:Number($('#sv_ds').value),
      sql_text:$('#wbSql').value,chart_type:$('#sv_type').value,
      params:guessParams($('#wbSql').value,S.wb.params),
      config:{x:$('#sv_x').value,y:$('#sv_y').value,series:$('#sv_s').value,
        agg:$('#sv_agg').value,unit:'元',smooth:true,
        group:$('#sv_group').value.trim()||'未分组'},
      remark:$('#sv_remark').value,drill:{},refresh_sec:0};
    if(!body.name){ toast('请填写名称','bad'); return; }
    try{ await api('/api/reports','POST',body); closeModal(); await refreshBootstrap();
      toast('已保存到报表中心','ok'); switchView('reports'); }
    catch(e){ toast(e.message,'bad'); }
  };
}

/* ---------------------------------------------------------------- 报表合集 */
function reportGroup(r){ return ((r||{}).config||{}).group || '未分组'; }
function groupedReports(list){
  const map=new Map();
  // 先放入所有已创建的合集（含空合集），保证新建后立即在侧栏可见
  (S.reportGroups||[]).forEach(g=>{ if(g&&!map.has(g)) map.set(g,[]); });
  (list||[]).forEach(r=>{
    const g=reportGroup(r);
    if(!map.has(g)) map.set(g,[]);
    map.get(g).push(r);
  });
  return [...map.entries()];
}
function groupInput(id, value){
  return `<input id="${id}" value="${esc(value||'')}" list="${id}_list" placeholder="如：销售分析">
    <datalist id="${id}_list">${(S.reportGroups||[]).map(g=>`<option value="${esc(g)}"></option>`).join('')}</datalist>`;
}
function isGroupOpen(store,g){ return store[g]!==false; }
function groupBlockHtml(g, items, store, itemHtml){
  const open=isGroupOpen(store,g);
  return `<div class="group-block" data-group="${esc(g)}">
    <div class="group-head" data-gtoggle="${esc(g)}">
      <span class="group-caret">${open?'▾':'▸'}</span>
      <span class="group-name">${esc(g)}</span><span class="group-count">${items.length}</span>
    </div>
    <div class="group-items ${open?'':'hidden'}">${items.length?items.map(itemHtml).join('')
      :'<div class="hint" style="padding:6px 10px;font-size:11px">暂无报表，保存报表时选择此合集即可加入</div>'}</div>
  </div>`;
}
function bindGroupToggles(){
  $$('#sidebar [data-gtoggle]').forEach(el=>el.onclick=()=>{
    const g=el.dataset.gtoggle;
    const blk=el.closest('.group-block');
    const items=blk.querySelector('.group-items');
    const open=!items.classList.toggle('hidden');
    const store=(S.view==='dashboards')?S.dashGroupOpen:S.groupOpen;
    store[g]=open;
    el.querySelector('.group-caret').textContent=open?'▾':'▸';
  });
}

/* ---------------------------------------------------------------- 报表中心 */
function renderReportSide(){
  const groups=groupedReports(S.reports);
  setSide(`<div class="side-head"><b>报表库 · 合集</b>
      <span class="row" style="gap:5px">
        <button class="btn sm" id="rpAddGroup" title="新增合集">＋ 合集</button>
        <button class="btn sm" id="rpManageGroup" title="管理合集">⚙ 管理</button>
        <button class="btn sm primary" id="rpNew">＋ 新增</button>
      </span></div>
    <input class="side-search" id="rpSearch" placeholder="搜索报表名称或合集…">
    <div id="rpList">${groups.map(([g,items])=>groupBlockHtml(g,items,S.groupOpen,r=>
      `<div class="list-item ${S.curReport&&S.curReport.id===r.id?'on':''}" data-rp="${r.id}">
        <span class="li-icon">${CHART_ICON[r.chart_type]||'▤'}</span>
        <div class="li-name">${esc(r.name)}<span class="li-sub">${esc((S.chartTypes.find(c=>c.key===r.chart_type)||{}).label||r.chart_type)}</span></div>
      </div>`)).join('')}</div>
    <div class="side-block"><div class="hint">共 ${S.reports.length} 张报表，按 ${groups.length} 个合集归类。<br>
      点击合集标题可折叠；搜索时会自动展开命中的合集。<br>
      单张报表的合集可在「配置与下钻 → 基础信息」里修改。</div></div>`);
  $$('#sidebar [data-rp]').forEach(el=>el.onclick=()=>{
    S.curReport=S.reports.find(r=>r.id===Number(el.dataset.rp)); S.reportTab='preview'; renderReports(); });
  bindGroupToggles();
  $('#rpSearch').oninput=e=>{
    const k=e.target.value.trim().toLowerCase();
    $$('#rpList .group-block').forEach(blk=>{
      const g=blk.dataset.group;
      const groupHit=k&&g.toLowerCase().includes(k);
      let hit=false;
      blk.querySelectorAll('[data-rp]').forEach(el=>{
        const r=S.reports.find(x=>x.id===Number(el.dataset.rp));
        const typeLabel=(((S.chartTypes.find(c=>c.key===r.chart_type)||{}).label)||r.chart_type||'').toLowerCase();
        const ok=!k||groupHit||r.name.toLowerCase().includes(k)||typeLabel.includes(k);
        el.style.display=ok?'':'none';
        if(ok&&k) hit=true;
      });
      blk.style.display=(!k||hit||groupHit)?'':'none';
      const items=blk.querySelector('.group-items');
      const open=k?(hit||groupHit):isGroupOpen(S.groupOpen,g);
      items.classList.toggle('hidden',!open);
      blk.querySelector('.group-caret').textContent=open?'▾':'▸';
    });
  };
  $('#rpAddGroup').onclick=()=>openModal('新增报表合集',`
    <label>合集名称<input id="cg_name" placeholder="如：电商鞋类、电商家用类"></label>
    <p class="hint">创建后可在「保存为报表 / 报表配置 / 新增报表」里把报表归入该合集；空合集也会保留。</p>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">创建合集</button>`,
    ()=>{
      $('#mCancel').onclick=closeModal;
      $('#mOk').onclick=async()=>{
        const name=$('#cg_name').value.trim();
        if(!name){ toast('请填写合集名称','bad'); return; }
        try{ await api('/api/collections','POST',{name}); closeModal();
          await refreshBootstrap(); toast('已新增合集：'+name,'ok'); renderReports(); }
        catch(e){ toast(e.message,'bad'); }
      };
    });
  $('#rpManageGroup').onclick=()=>{
    const html=(S.reportGroups||[]).map(g=>`<div class="menu-sort-item" data-cg="${esc(g)}">
      <input data-cgname="${esc(g)}" value="${esc(g)}" style="flex:1">
      <button class="btn sm" data-cgrename="${esc(g)}">改名</button>
      <button class="btn sm danger" data-cgdel="${esc(g)}">删除</button></div>`).join('');
    openModal('管理报表合集',
      `<p class="hint">改名会同步更新该合集下所有报表；删除合集会把报表移到「未分组」，不会删除报表本身。</p>
       <div id="cgList">${html||'<div class="empty">暂无合集</div>'}</div>`,
      '<button class="btn" id="mCancel">关闭</button>',
      ()=>{
        $('#mCancel').onclick=closeModal;
        $$('#cgList [data-cgrename]').forEach(b=>b.onclick=async()=>{
          const old=b.dataset.cgrename;
          const nn=b.closest('.menu-sort-item').querySelector('[data-cgname]').value.trim();
          if(!nn||nn===old) return;
          try{ await api('/api/collections/'+encodeURIComponent(old),'PUT',{name:nn});
            await refreshBootstrap(); toast('合集已改名','ok'); closeModal(); renderReports(); }
          catch(e){ toast(e.message,'bad'); }
        });
        $$('#cgList [data-cgdel]').forEach(b=>b.onclick=async()=>{
          const g=b.dataset.cgdel;
          try{ await api('/api/collections/'+encodeURIComponent(g),'DELETE');
            await refreshBootstrap(); toast('合集已删除，报表移至未分组','ok'); closeModal(); renderReports(); }
          catch(e){ toast(e.message,'bad'); }
        });
      });
  };
  $('#rpNew').onclick=()=>openModal('新增报表',`
    <label>报表名称<input id="nr_name" value="${esc((S.settings.report_title_prefix||'')+'新报表')}"></label>
    <label>所属合集${groupInput('nr_group','')}</label>
    <label>数据源<select id="nr_ds">${dsOptions(S.ds[0]&&S.ds[0].id)}</select></label>
    <label>初始 SQL<textarea id="nr_sql" rows="5" class="mono">SELECT * FROM sales_order LIMIT 20</textarea></label>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">创建</button>`,
    ()=>{
      $('#mCancel').onclick=closeModal;
      $('#mOk').onclick=async()=>{
        try{ const r=await api('/api/reports','POST',{name:$('#nr_name').value,
          ds_id:Number($('#nr_ds').value),sql_text:$('#nr_sql').value,chart_type:'table',
          config:{page_size:12,group:$('#nr_group').value.trim()||'未分组'},params:[],drill:{}});
          closeModal(); await refreshBootstrap(); S.curReport=S.reports.find(x=>x.id===r.id);
          S.reportTab='config'; renderReports(); }catch(e){ toast(e.message,'bad'); }
      };
    });
}
function renderReports(){
  S.view='reports'; renderReportSide();
  if(!S.curReport){ setMain('<div class="empty" style="margin-top:80px"><span class="big">▤</span>从左侧选择一张报表，或新建空白报表</div>'); return; }
  const r=S.curReport;
  const drillTarget=S.reports.find(x=>x.id===Number((r.drill||{}).target_id));
  setMain(`<div class="section-title">
    <h2>${esc(r.name)} <span class="tag p">${esc((S.chartTypes.find(c=>c.key===r.chart_type)||{}).label||r.chart_type)}</span></h2>
    <div class="row">
      <button class="btn sm" id="rpReload">↻ 刷新数据</button>
      <button class="btn sm" id="rpPage">⧉ 新页面打开</button>
      <button class="btn sm danger" id="rpDel">删除</button>
    </div></div>
  <div class="row" style="margin-bottom:12px">
    <button class="chip ${S.reportTab==='preview'?'on':''}" data-tab="preview">报表预览</button>
    <button class="chip ${S.reportTab==='config'?'on':''}" data-tab="config">配置与下钻</button>
    <span class="hint" style="margin-left:8px">${esc(r.remark||'')}</span></div>
  <div id="rpBody"></div>`);
  $$('[data-tab]').forEach(b=>b.onclick=()=>{ S.reportTab=b.dataset.tab; renderReports(); });
  $('#rpReload').onclick=()=>renderReportPreview();
  $('#rpPage').onclick=()=>window.open('/?mode=view&report='+r.id,'_blank');
  $('#rpDel').onclick=()=>openModal('确认删除',`<p>删除报表「${esc(r.name)}」？引用它的大屏组件会失效。</p>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn danger" id="mOk">确认删除</button>`,
    ()=>{
      $('#mCancel').onclick=closeModal;
      $('#mOk').onclick=async()=>{ try{ await api('/api/reports/'+r.id,'DELETE'); closeModal();
        await refreshBootstrap(); S.curReport=null; renderReports(); toast('已删除','ok'); }
        catch(e){ toast(e.message,'bad'); } };
    });
  if(S.reportTab==='preview') renderReportPreview();
  else renderReportConfig();
}
async function renderReportPreview(){
  const r=S.curReport; if(!r) return;
  const box='rpParam_'+uid();
  const values=mergeParams(r,{});
  $('#rpBody').innerHTML=`
    ${paramHtml(r.params,values,box)}
    <div class="row" style="margin:0 0 12px">
      <button class="btn primary" id="rpRun">▶ 查询</button>
      <span class="hint" id="rpStat">${r.params.length?'已加载 '+r.params.length+' 个查询条件':'无查询条件'}</span>
      ${(r.drill||{}).enabled?`<span class="tag y">可下钻 → ${esc((S.reports.find(x=>x.id===Number(r.drill.target_id))||{}).name||'子报表')}：点击图表或表格行</span>`:''}
    </div>
    <div class="card card-pad"><div class="section-title"><h2 style="font-size:14px">图形展示</h2>
      <span class="hint" id="rpElapsed"></span></div>
      <div class="chart-box chart-area" id="rpChart"></div></div>
    <div class="card card-pad" style="margin-top:14px"><div class="section-title"><h2 style="font-size:14px">明细数据</h2>
      <span class="hint">支持分页 · 点击行可下钻</span></div>
      <div id="rpTable" style="height:290px"></div></div>`;
  await hydrateParams(box,r.ds_id);
  const run=async()=>{
    const pv=readParams(box);
    try{
      const res=await withLoading(api('/api/reports/'+r.id+'/run','POST',{params:pv}),'报表查询中…');
      renderWidget(r,res,$('#rpChart'),{params:pv});
      renderTable($('#rpTable'),res,{page_size:10},r,pv);
      $('#rpStat').innerHTML=`<span class="tag g">成功</span> 返回 ${res.row_count} 行`;
      $('#rpElapsed').textContent='耗时 '+res.elapsed_ms+' ms · '+new Date().toLocaleTimeString('zh-CN');
    }catch(e){
      $('#rpChart').innerHTML='<div class="empty err">'+esc(e.message)+'</div>';
      $('#rpStat').innerHTML='<span class="tag r">查询失败</span>';
    }
  };
  $('#rpRun').onclick=run;
  run();
}
function paramRowsHtml(params){
  const head=`<div class="param-row" style="grid-template-columns:1fr 1fr .85fr 1fr 1.6fr 30px">
    <span class="head">参数名</span><span class="head">显示名</span><span class="head">类型</span>
    <span class="head">默认值</span><span class="head">下拉选项 SQL（type=select）</span><span></span></div>`;
  return head+(params||[]).map((p,i)=>`
    <div class="param-row" data-pi="${i}" style="grid-template-columns:1fr 1fr .85fr 1fr 1.6fr 30px">
      <input data-k="name" value="${esc(p.name||'')}" placeholder="region">
      <input data-k="label" value="${esc(p.label||'')}" placeholder="区域">
      <select data-k="type">
        <option value="text" ${p.type==='text'?'selected':''}>文本</option>
        <option value="number" ${p.type==='number'?'selected':''}>数字</option>
        <option value="date" ${p.type==='date'?'selected':''}>日期</option>
        <option value="select" ${p.type==='select'?'selected':''}>下拉</option>
      </select>
      <input data-k="default" value="${esc(p.default==null?'':p.default)}">
      <input data-k="options_sql" value="${esc(p.options_sql||'')}" placeholder="SELECT DISTINCT region FROM sales_order">
      <button class="icon-btn" data-del="${i}" title="删除">✕</button>
    </div>`).join('');
}
function collectParamRows(){
  return $$('#rpParamRows .param-row[data-pi]').map(row=>{
    const p={}; row.querySelectorAll('[data-k]').forEach(el=>p[el.dataset.k]=el.value);
    p.empty='全部'; return p;
  });
}
function renderReportConfig(){
  const r=S.curReport, c=r.config||{}, d=r.drill||{};
  $('#rpBody').innerHTML=`
  <div class="card card-pad">
    <div class="form-title">基础信息</div>
    <div class="form-grid">
      <label>报表名称<input id="cf_name" value="${esc(r.name)}"></label>
      <label>所属合集（报表库分组）${groupInput('cf_group', c.group||'')}</label>
      <label>数据源<select id="cf_ds">${dsOptions(r.ds_id)}</select></label>
      <label>图表类型<select id="cf_type">${chartOptions(S.chartTypes,r.chart_type)}</select></label>
      <label>自动刷新间隔（秒，0=不刷新）<input id="cf_refresh" type="number" min="0" value="${esc(r.refresh_sec||0)}"></label>
      <label class="full">备注<input id="cf_remark" value="${esc(r.remark||'')}"></label>
    </div>
    <div class="form-title">SQL（使用 {{参数名}} 占位，可写 '{{参数名}}'，系统统一按绑定变量处理）</div>
    <textarea id="cf_sql" class="sql-editor" style="min-height:180px">${esc(r.sql_text)}</textarea>
    <div class="row" style="margin-top:8px"><button class="btn sm" id="cf_guess">从 SQL 提取参数</button>
      <span class="hint">提示：可选条件建议写成 <span class="mono">({{region}} = '' OR region = {{region}})</span></span></div>
    <div class="form-title">查询参数（可增删，支持动态 SQL 下拉）</div>
    <div id="rpParamRows">${paramRowsHtml(r.params)}</div>
    <button class="btn sm" id="cf_addParam" style="margin-top:6px">＋ 增加参数</button>
    <div class="form-title">图表字段映射</div>
    <div class="form-grid">
      <label>X 轴 / 名称列<input id="cf_x" value="${esc(c.x||'')}" placeholder="月份"></label>
      <label>Y 轴 / 数值列（逗号分隔多列）<input id="cf_y" value="${esc(c.y||'')}" placeholder="销售额"></label>
      <label>分组 / 系列列<input id="cf_s" value="${esc(c.series||'')}" placeholder="区域（可空）"></label>
      <label>聚合方式<select id="cf_agg">${['sum','avg','max','min','count','none'].map(a=>
        `<option value="${a}" ${c.agg===a?'selected':''}>${a}</option>`).join('')}</select></label>
      <label>单位<input id="cf_unit" value="${esc(c.unit||'')}" placeholder="元"></label>
      <label>仪表盘上限 / 雷达上限<input id="cf_gmax" type="number" value="${esc(c.gauge_max||c.radar_max||100)}"></label>
    </div>
    <div class="row" style="margin-top:10px">
      ${[['smooth','平滑曲线'],['area','面积填充'],['stack','堆叠'],['horizontal','横向条形'],
         ['donut','环形饼图'],['show_label','显示数值标签']].map(([k,l])=>
        `<label class="chip ${c[k]?'on':''}" style="display:flex;gap:6px;align-items:center;margin:0">
          <input type="checkbox" data-flag="${k}" ${c[k]?'checked':''} style="width:auto">${l}</label>`).join('')}
    </div>
    <div class="form-title">高级配置（完整 config JSON，直接编辑可覆盖上面的字段）</div>
    <textarea id="cf_json" class="mono" rows="5" style="font-size:12px">${esc(JSON.stringify(c,null,2))}</textarea>
    <button class="btn sm" id="cf_sync" style="margin-top:6px">↑ 用上方表单覆盖 JSON</button>
    <div class="form-title">下钻（点击图表数据点跳转到子报表查询）</div>
    <div class="form-grid">
      <label class="full"><span class="chip ${d.enabled?'on':''}" style="display:inline-flex;gap:7px;align-items:center">
        <input type="checkbox" id="cf_drillOn" ${d.enabled?'checked':''} style="width:auto">启用下钻</span></label>
      <label>目标子报表<select id="cf_drillTarget"><option value="">不指定</option>
        ${S.reports.filter(x=>x.id!==r.id).map(x=>`<option value="${x.id}" ${Number(d.target_id)===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}
      </select></label>
      <label>打开方式<select id="cf_drillMode">
        <option value="drawer" ${d.mode==='drawer'?'selected':''}>右侧抽屉（当前页）</option>
        <option value="page" ${d.mode==='page'?'selected':''}>独立子页面（新标签）</option>
      </select></label>
      <label class="full">参数映射 JSON（key=子报表参数名，value=取值表达式）
        <textarea id="cf_drillMap" class="mono" rows="4" style="font-size:12px">${esc(JSON.stringify(d.mapping||{},null,2))}</textarea></label>
    </div>
    <p class="hint">可用表达式：&#36;{name}（点击的类目名）、&#36;{value}、&#36;{seriesName}、
      &#36;{param:开始日期}（父报表参数）、&#36;{data:字段名}（点击行字段）。</p>
    <div class="row" style="margin-top:18px;border-top:1px solid var(--line);padding-top:16px">
      <button class="btn primary" id="cf_save">保存全部配置</button>
      <span class="hint" id="cf_msg"></span></div>
  </div>`;
  $$('#rpParamRows [data-del]').forEach(b=>b.onclick=()=>{ b.closest('.param-row').remove(); });
  $('#cf_addParam').onclick=()=>{
    const div=document.createElement('div'); div.innerHTML=paramRowsHtml([{name:'',label:'',type:'text',default:'',options_sql:''}]);
    const row=div.querySelectorAll('.param-row')[1]; row.dataset.pi=uid();
    const del=row.querySelector('[data-del]'); del.onclick=()=>row.remove();
    $('#rpParamRows').appendChild(row);
  };
  $('#cf_guess').onclick=()=>{
    const defs=guessParams($('#cf_sql').value,{});
    const old=collectParamRows();
    defs.forEach(d=>{ if(!old.find(x=>x.name===d.name)) old.push(d); });
    $('#rpParamRows').innerHTML=paramRowsHtml(old);
    $$('#rpParamRows [data-del]').forEach(b=>b.onclick=()=>b.closest('.param-row').remove());
    toast('已提取 '+defs.length+' 个参数','ok');
  };
  const buildConfig=()=>{
    const base={x:$('#cf_x').value.trim(),y:$('#cf_y').value.trim(),series:$('#cf_s').value.trim(),
      agg:$('#cf_agg').value,unit:$('#cf_unit').value.trim(),
      group:$('#cf_group').value.trim()||'未分组',
      gauge_max:Number($('#cf_gmax').value)||100, radar_max:Number($('#cf_gmax').value)||0};
    $$('[data-flag]').forEach(el=>base[el.dataset.flag]=el.checked);
    return base;
  };
  $('#cf_sync').onclick=()=>{
    const cur=(()=>{try{return JSON.parse($('#cf_json').value)}catch(e){return {}}})();
    const merged=Object.assign({},cur,buildConfig());
    if(cur.gantt) merged.gantt=cur.gantt;
    $('#cf_json').value=JSON.stringify(merged,null,2); toast('已同步到 JSON','ok');
  };
  $('#cf_save').onclick=async()=>{
    let cfg; try{ cfg=JSON.parse($('#cf_json').value); }catch(e){ toast('高级配置 JSON 格式错误','bad'); return; }
    let map; try{ map=JSON.parse($('#cf_drillMap').value||'{}'); }catch(e){ toast('参数映射 JSON 格式错误','bad'); return; }
    const drill={enabled:$('#cf_drillOn').checked,target_id:Number($('#cf_drillTarget').value)||null,
      mode:$('#cf_drillMode').value,mapping:map};
    const body={name:$('#cf_name').value.trim(),ds_id:Number($('#cf_ds').value),
      chart_type:$('#cf_type').value,sql_text:$('#cf_sql').value,config:cfg,
      params:collectParamRows(),drill,refresh_sec:Number($('#cf_refresh').value)||0,
      remark:$('#cf_remark').value};
    try{ await withLoading(api('/api/reports/'+r.id,'PUT',body),'保存中…');
      await refreshBootstrap(); S.curReport=S.reports.find(x=>x.id===r.id);
      $('#cf_msg').innerHTML='<span class="tag g">已保存 '+new Date().toLocaleTimeString('zh-CN')+'</span>';
      toast('配置已保存','ok'); }
    catch(e){ toast(e.message,'bad'); }
  };
}

/* ---------------------------------------------------------------- 大屏画布 */
function renderDashSide(){
  const cur=S.curDash;
  const groups=groupedReports(S.reports);
  setSide(`<div class="side-head"><b>画布布局</b><button class="btn sm primary" id="dbNew">＋ 新增</button></div>
    ${S.dashboards.map(d=>`<div class="list-item ${cur&&cur.id===d.id?'on':''}" data-db="${d.id}">
      <span class="li-icon">▦</span><div class="li-name">${esc(d.name)}<span class="li-sub">${(d.layout||[]).length} 个组件 · ${d.refresh_sec||0}s 刷新</span></div></div>`).join('')}
    <div class="side-block"><div class="side-head"><b>报表组件库 · 合集</b><span class="hint">点击添加</span></div>
      <input class="side-search" id="dbSearch" placeholder="搜索组件或合集…">
      <div id="dbGroupList">${groups.map(([g,items])=>groupBlockHtml(g,items,S.dashGroupOpen,r=>
        `<div class="list-item" data-add="${r.id}">
          <span class="li-icon">${CHART_ICON[r.chart_type]||'▤'}</span>
          <div class="li-name">${esc(r.name)}</div><span class="tag">＋</span></div>`)).join('')}</div>
    </div>
    <div class="side-block"><div class="hint">从下方组件库点击报表即可把内容添加到画布；组件库按合集归类，标题可折叠。<br>
      拖动组件标题栏移动，右下角拖拽调整尺寸；完成后可到「大屏显示」切换查看。</div></div>`);
  $$('#sidebar [data-db]').forEach(el=>el.onclick=()=>{
    S.curDash=S.dashboards.find(d=>d.id===Number(el.dataset.db)); renderDashboards(); });
  $$('#sidebar [data-add]').forEach(el=>el.onclick=()=>addWidget(Number(el.dataset.add)));
  bindGroupToggles();
  $('#dbSearch').oninput=e=>{
    const k=e.target.value.trim().toLowerCase();
    $$('#dbGroupList .group-block').forEach(blk=>{
      const g=blk.dataset.group;
      const groupHit=k&&g.toLowerCase().includes(k);
      let hit=false;
      blk.querySelectorAll('[data-add]').forEach(el=>{
        const r=S.reports.find(x=>x.id===Number(el.dataset.add));
        const typeLabel=r?((((S.chartTypes.find(c=>c.key===r.chart_type)||{}).label)||r.chart_type||'').toLowerCase()):'';
        const ok=!k||groupHit||(r&&r.name.toLowerCase().includes(k))||typeLabel.includes(k);
        el.style.display=ok?'':'none';
        if(ok&&k) hit=true;
      });
      blk.style.display=(!k||hit||groupHit)?'':'none';
      const items=blk.querySelector('.group-items');
      const open=k?(hit||groupHit):isGroupOpen(S.dashGroupOpen,g);
      items.classList.toggle('hidden',!open);
      blk.querySelector('.group-caret').textContent=open?'▾':'▸';
    });
  };
  $('#dbNew').onclick=()=>openModal('新增画布布局',`
    <label>大屏名称<input id="nd_name" value="新建大屏"></label>
    <label>顶部标题<input id="nd_title" value="${esc(S.settings.screen_title||'经营数据驾驶舱')}"></label>
    <label>初始组件来源（报表合集）<select id="nd_group">
      <option value="">不添加组件，稍后从组件库挑选</option>
      ${groups.map(([g,items])=>`<option value="${esc(g)}">${esc(g)}（${items.length} 张报表）</option>`).join('')}
      <option value="__all__">全部报表（最多 8 张）</option>
    </select></label>
    <p class="hint">选择合集后会自动把该合集的报表铺到画布，创建后仍可自由拖拽调整。</p>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">创建</button>`,
    ()=>{
      $('#mCancel').onclick=closeModal;
      $('#mOk').onclick=async()=>{
        const grp=$('#nd_group').value;
        const picked=grp==='__all__'?S.reports.slice(0,8)
          :(grp?S.reports.filter(r=>reportGroup(r)===grp).slice(0,8):[]);
        const stamp=Date.now().toString(36);
        const layout=picked.map((r,i)=>({id:'w'+stamp+'_'+i,report_id:r.id,
          x:30+(i%4)*590,y:30+Math.floor(i/4)*340,w:560,h:310,refresh_sec:0}));
        try{ const res=await api('/api/dashboards','POST',
          {name:$('#nd_name').value,title:$('#nd_title').value,layout,refresh_sec:60});
          closeModal(); await refreshBootstrap(); S.curDash=S.dashboards.find(d=>d.id===res.id);
          renderDashboards();
          toast(layout.length?'已按合集生成 '+layout.length+' 个组件':'大屏已创建','ok');
        }catch(e){ toast(e.message,'bad'); }
      };
    });
}
function fitCanvas(){
  const vp=$('#canvasViewport'), cv=$('#canvas'); if(!vp||!cv) return;
  const s=Math.min(vp.clientWidth/S.canvasW,vp.clientHeight/S.canvasH)*0.995;
  S.scale=s; cv.style.transform=`scale(${s})`;
}
function bindSideToggle(){
  const b=$('#toggleSide'); if(!b) return;
  document.body.classList.toggle('side-collapsed',S.sideCollapsed);
  const label=()=>{ b.textContent=S.sideCollapsed?'▣ 展开侧栏':'◧ 收起侧栏'; };
  label();
  b.onclick=()=>{
    S.sideCollapsed=!S.sideCollapsed;
    document.body.classList.toggle('side-collapsed',S.sideCollapsed);
    label();
    setTimeout(()=>{ fitCanvas(); resizeAllCharts(); },60);
  };
}
function widgetHtml(w, readonly){
  const rep=S.reports.find(r=>r.id===Number(w.report_id));
  return `<div class="widget ${readonly?'readonly':''}" data-wid="${esc(w.id)}"
      style="left:${w.x}px;top:${w.y}px;width:${w.w}px;height:${w.h}px">
    <div class="widget-head"><span class="w-dot"></span>
      <span class="w-title">${esc(w.title||(rep?rep.name:'未绑定报表'))}</span>
      <span class="refresh-badge" data-badge="${esc(w.id)}"></span>
      <span class="w-actions">
        <button data-wcfg="${esc(w.id)}" title="设置">⚙</button>
        <button data-wdel="${esc(w.id)}" title="移除">✕</button></span></div>
    <div class="widget-body"><div class="chart-box" data-chart="${esc(w.id)}"></div></div>
    ${readonly?'':'<div class="resize-handle" data-resize="'+esc(w.id)+'"></div>'}
  </div>`;
}
async function refreshWidget(w, el){
  const rep=S.reports.find(r=>r.id===Number(w.report_id));
  if(!rep){ if(el) el.innerHTML='<div class="empty err">报表已不存在</div>'; return; }
  if(!el || el._busy) return; el._busy=true;
  try{
    const params=mergeParams(rep,w.params_override||{});
    const r=await api('/api/reports/'+rep.id+'/run','POST',{params,max_rows:2000});
    renderWidget(rep,r,el,{params});
    const badge=document.querySelector(`[data-badge="${w.id}"]`);
    if(badge) badge.textContent=r.row_count+' 行 · '+new Date().toLocaleTimeString('zh-CN',{hour12:false});
  }catch(e){ if(el) el.innerHTML='<div class="empty err" style="font-size:12px">'+esc(e.message)+'</div>'; }
  finally{ el._busy=false; }
}
function renderCanvas(readonly){
  const d=S.curDash; if(!d) return;
  $('#canvas').innerHTML=(d.layout||[]).map(w=>widgetHtml(w,readonly)).join('');
  fitCanvas();
  (d.layout||[]).forEach(w=>{
    const el=document.querySelector(`[data-chart="${w.id}"]`);
    S.lastRun[w.id]=Date.now();
    refreshWidget(w,el);
  });
  if(!readonly){ bindCanvasDrag(); }
  $$('[data-wdel]').forEach(b=>b.onclick=()=>{
    d.layout=d.layout.filter(x=>x.id!==b.dataset.wdel); S.dirty=true; renderCanvas(false); });
  $$('[data-wcfg]').forEach(b=>b.onclick=()=>widgetConfig(b.dataset.wcfg));
}
function addWidget(reportId){
  if(!S.curDash){ toast('请先选择或新建大屏','bad'); return; }
  const n=S.curDash.layout.length;
  const w={id:'w'+Date.now().toString(36),report_id:reportId,
    x:60+(n%4)*90,y:60+(n%4)*60,w:520,h:320,refresh_sec:0};
  S.curDash.layout.push(w); S.dirty=true; renderCanvas(false); toast('已添加组件，拖动调整位置','ok');
}
function widgetConfig(id){
  const d=S.curDash, w=d.layout.find(x=>x.id===id); if(!w) return;
  openModal('组件设置',`
    <label>绑定报表<select id="wc_rep">${S.reports.map(r=>
      `<option value="${r.id}" ${r.id===Number(w.report_id)?'selected':''}>${esc(r.name)}</option>`).join('')}</select></label>
    <label>组件标题（留空用报表名）<input id="wc_title" value="${esc(w.title||'')}"></label>
    <label>独立刷新秒数（0=跟随大屏全局）<input id="wc_ref" type="number" min="0" value="${esc(w.refresh_sec||0)}"></label>
    <label>参数覆盖 JSON（可选）<textarea id="wc_params" class="mono" rows="3">${esc(JSON.stringify(w.params_override||{},null,2))}</textarea></label>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">应用</button>`);
  $('#mCancel').onclick=closeModal;
  $('#mOk').onclick=()=>{
    try{ w.params_override=JSON.parse($('#wc_params').value||'{}'); }catch(e){ toast('参数 JSON 错误','bad'); return; }
    w.report_id=Number($('#wc_rep').value); w.title=$('#wc_title').value.trim();
    w.refresh_sec=Number($('#wc_ref').value)||0; S.dirty=true; closeModal(); renderCanvas(false);
  };
}
function bindCanvasDrag(){
  const cv=$('#canvas'); if(!cv) return;
  const widgets=[...cv.querySelectorAll('.widget')];
  widgets.forEach(el=>{
    const w=S.curDash.layout.find(x=>x.id===el.dataset.wid); if(!w) return;
    const head=el.querySelector('.widget-head');
    const handle=el.querySelector('[data-resize]');
    const startDrag=(ev,mode)=>{
      ev.preventDefault(); ev.stopPropagation();
      const sx=ev.clientX, sy=ev.clientY, ox=w.x, oy=w.y, ow=w.w, oh=w.h, sc=S.scale||1;
      const move=e=>{
        const dx=(e.clientX-sx)/sc, dy=(e.clientY-sy)/sc;
        if(mode==='move'){
          w.x=Math.max(0,Math.min(S.canvasW-ow,Math.round(ox+dx)));
          w.y=Math.max(0,Math.min(S.canvasH-oh,Math.round(oy+dy)));
          el.style.left=w.x+'px'; el.style.top=w.y+'px';
        } else {
          w.w=Math.max(220,Math.min(S.canvasW-ox,Math.round(ow+dx)));
          w.h=Math.max(150,Math.min(S.canvasH-oy,Math.round(oh+dy)));
          el.style.width=w.w+'px'; el.style.height=w.h+'px';
        }
      };
      const up=()=>{
        document.removeEventListener('mousemove',move); document.removeEventListener('mouseup',up);
        S.dirty=true;
        const chartEl=el.querySelector('.chart-box'); const c=chartEl&&echarts.getInstanceByDom(chartEl);
        if(c) c.resize();
      };
      document.addEventListener('mousemove',move); document.addEventListener('mouseup',up);
    };
    head.addEventListener('mousedown',e=>{ if(e.target.closest('button')) return; startDrag(e,'move'); });
    if(handle) handle.addEventListener('mousedown',e=>startDrag(e,'resize'));
  });
}
function renderDashboards(){
  S.view='dashboards';
  if(S.screenMode) return renderScreen();
  renderDashSide();
  if(!S.curDash){ setMain('<div class="empty" style="margin-top:80px"><span class="big">▦</span>从左侧选择大屏，或新建一个</div>'); return; }
  const d=S.curDash;
  setMain(`<div class="section-title"><h2>大屏画布 <span class="sub">1920 × 1080 自由布局 · 拖拽缩放</span></h2>
    <span class="tag ${S.dirty?'y':'g'}">${S.dirty?'有未保存修改':'已保存'}</span></div>
  <div class="canvas-toolbar">
    <input id="db_title" value="${esc(d.title||d.name)}" style="width:270px" placeholder="大屏标题">
    <span class="muted" style="font-size:12px">全局刷新</span>
    <select id="db_ref" style="width:110px">
      ${[0,10,30,60,120,300].map(s=>`<option value="${s}" ${Number(d.refresh_sec)===s?'selected':''}>${s===0?'关闭':s+' 秒'}</option>`).join('')}
    </select>
    <button class="btn primary sm" id="dbSave">保存布局</button>
    <button class="btn sm" id="dbPreview">⛶ 全屏预览</button>
    <button class="btn sm" id="toggleSide">◧ 收起侧栏</button>
    <button class="btn sm" id="dbScreen">▣ 打开放映页</button>
    <button class="btn sm danger" id="dbDel">删除大屏</button>
    <span class="hint">${(d.layout||[]).length} 个组件 · 左侧报表库点击添加</span>
  </div>
  <div class="canvas-viewport" id="canvasViewport"><div id="canvas"></div></div>`);
  $('#db_ref').onchange=e=>{ d.refresh_sec=Number(e.target.value); S.dirty=true; };
  $('#db_title').oninput=e=>{ d.title=e.target.value; S.dirty=true; };
  $('#dbSave').onclick=async()=>{
    try{ await api('/api/dashboards/'+d.id,'PUT',
      {name:d.name,title:d.title,layout:d.layout,refresh_sec:d.refresh_sec});
      S.dirty=false; await refreshBootstrap(); S.curDash=S.dashboards.find(x=>x.id===d.id);
      toast('布局已保存','ok'); renderDashboards(); }
    catch(e){ toast(e.message,'bad'); }
  };
  $('#dbPreview').onclick=()=>enterPresentation('dashboards');
  $('#dbScreen').onclick=()=>window.open('/?mode=screen&id='+d.id,'_blank');
  $('#dbDel').onclick=()=>openModal('确认删除',`<p>删除大屏「${esc(d.name)}」？</p>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn danger" id="mOk">确认删除</button>`,
    ()=>{
      $('#mCancel').onclick=closeModal;
      $('#mOk').onclick=async()=>{ try{ await api('/api/dashboards/'+d.id,'DELETE'); closeModal();
        await refreshBootstrap(); S.curDash=null; renderDashboards(); }
        catch(e){ toast(e.message,'bad'); } };
    });
  renderCanvas(false);
  bindSideToggle();
}
function startTicker(){
  if(S.tick) return;
  S.tick=setInterval(()=>{
    if(!S.screenMode && S.view!=='dashboards' && S.view!=='screen') return;
    if(!S.curDash) return;
    const global=Number(S.curDash.refresh_sec)||0;
    if(!global && !S.curDash.layout.some(w=>Number(w.refresh_sec)>0)) return;
    const now=Date.now();
    S.curDash.layout.forEach(w=>{
      const sec=Number(w.refresh_sec)||global;
      if(sec<=0 || now-(S.lastRun[w.id]||0)<sec*1000) return;
      const el=document.querySelector(`[data-chart="${w.id}"]`);
      if(!el) return;
      S.lastRun[w.id]=now; refreshWidget(w,el);
    });
  },1000);
}

/* ---------------------------------------------------------------- 大屏显示（可切换） */
function renderScreenView(){
  S.view='screen';
  if(!S.screenId && S.dashboards.length) S.screenId=S.dashboards[0].id;
  const cur=S.dashboards.find(d=>d.id===S.screenId)||S.dashboards[0];
  if(!cur){
    setSide('<div class="side-head"><b>大屏显示</b></div><div class="hint" style="padding:8px 6px">暂无大屏</div>');
    setMain('<div class="empty" style="margin-top:90px"><span class="big">▣</span>还没有大屏，请先到「画布布局」新增</div>');
    renderNav(); return;
  }
  S.curDash=cur;
  setSide(`<div class="side-head"><b>大屏显示</b><span class="hint">点击切换</span></div>
    ${S.dashboards.map(d=>`<div class="list-item ${d.id===cur.id?'on':''}" data-scr="${d.id}">
      <span class="li-icon">▣</span><div class="li-name">${esc(d.name)}<span class="li-sub">${(d.layout||[]).length} 个组件 · ${d.refresh_sec||0}s 刷新</span></div></div>`).join('')}
    <div class="side-block"><div class="hint">选择要展示的大屏；此处为只读展示态，编辑组件请到「画布布局」。<br>
      顶部下拉与左侧列表都可以切换。</div></div>`);
  setMain(`<div class="section-title"><h2>大屏显示 <span class="sub">切换查看 · 只读展示</span></h2>
      <span class="tag g">实时数据</span></div>
    <div class="canvas-toolbar">
      <span class="muted" style="font-size:12px">当前大屏</span>
      <select id="scrSelect" style="width:240px">${S.dashboards.map(d=>
        `<option value="${d.id}" ${d.id===cur.id?'selected':''}>${esc(d.name)}</option>`).join('')}</select>
      <button class="btn sm" id="scrReload">↻ 立即刷新</button>
      <button class="btn sm primary" id="scrFull">⛶ 全屏播放</button>
      <button class="btn sm" id="scrEdit">✎ 去画布布局编辑</button>
      <button class="btn sm" id="toggleSide">◧ 收起侧栏</button>
      <span class="hint">${(cur.layout||[]).length} 个组件 · 每 ${cur.refresh_sec||0} 秒自动刷新</span>
    </div>
    <div class="canvas-viewport" id="canvasViewport"><div id="canvas"></div></div>`);
  $$('#sidebar [data-scr]').forEach(el=>el.onclick=()=>{
    S.screenId=Number(el.dataset.scr); renderScreenView(); });
  $('#scrSelect').onchange=e=>{ S.screenId=Number(e.target.value); renderScreenView(); };
  $('#scrReload').onclick=()=>renderCanvas(true);
  $('#scrFull').onclick=()=>enterPresentation('screen');
  $('#scrEdit').onclick=()=>switchView('dashboards');
  renderCanvas(true);
  renderNav();
  bindSideToggle();
}

/* ---------------------------------------------------------------- 放映 / 独立页 */
function enterPresentation(from){
  S.previewFrom=from;
  if(from==='dashboards'||from==='screen'){
    if(!S.curDash){ toast('请先选择大屏','bad'); return; }
    S.previewFull=true;
    renderScreen(true);           // 纯净放映视图：只有标题、时钟与图表
  }
  document.body.classList.add('presentation');
  if(document.documentElement.requestFullscreen){
    document.documentElement.requestFullscreen().catch(()=>{});
  }
}
function renderScreen(preview){
  const d=S.curDash;
  if(S.clockTimer){ clearInterval(S.clockTimer); S.clockTimer=null; }
  document.body.classList.add('immersive','canvas-mode');
  setMain(`<div class="screen-head">
      <div><h1>${esc(d.title||d.name)}</h1><span class="hint">实时数据驾驶舱 · 自动刷新 ${d.refresh_sec||0} 秒</span></div>
      <div class="row"><span class="clock" id="scClock"></span>
        ${preview?'':`<button class="btn sm" id="scReload">↻ 立即刷新</button>
        <button class="btn sm primary" id="scFull">⛶ 全屏</button>
        <button class="btn sm" id="scBack">返回编辑</button>`}</div></div>
    <div class="screen-wrap"><div class="canvas-viewport" id="canvasViewport"><div id="canvas"></div></div></div>`);
  const clock=()=>{ const el=$('#scClock'); if(el) el.textContent=new Date().toLocaleString('zh-CN',{hour12:false}); };
  clock(); S.clockTimer=setInterval(clock,1000);
  if(!preview){
    $('#scFull').onclick=()=>enterPresentation('screenPage');
    $('#scReload').onclick=()=>{ (d.layout||[]).forEach(w=>{
      S.lastRun[w.id]=Date.now(); refreshWidget(w,document.querySelector(`[data-chart="${w.id}"]`)); }); };
    $('#scBack').onclick=()=>{ location.href='/'; };
  }
  renderCanvas(true);
}
function renderViewPage(reportId, urlParams){
  const r=S.reports.find(x=>x.id===Number(reportId));
  document.body.classList.add('immersive');
  if(!r){ setMain('<div class="empty" style="margin-top:100px">报表不存在或已删除</div>'); return; }
  const box='viewParam_'+uid();
  setMain(`<div class="screen-head">
    <div><h1>${esc(r.name)}</h1><span class="hint">独立查询页 · ${esc((S.chartTypes.find(c=>c.key===r.chart_type)||{}).label||'')}</span></div>
    <div class="row"><span class="clock" id="vwClock"></span>
      <button class="btn sm primary" id="vwFull">⛶ 全屏</button>
      <button class="btn sm" id="vwBack">返回首页</button></div></div>
    <div style="padding:18px 22px;overflow:auto;height:calc(100vh - 74px)">
      ${paramHtml(r.params,mergeParams(r,urlParams),box)}
      <div class="row" style="margin-bottom:12px"><button class="btn primary" id="vwRun">▶ 查询</button>
        <span class="hint" id="vwStat"></span>
        ${(r.drill||{}).enabled?'<span class="tag y">点击图表可继续下钻</span>':''}</div>
      <div class="result-split">
        <div class="card card-pad"><div class="chart-box" style="height:calc(100vh - 300px);min-height:320px" id="vwChart"></div></div>
        <div class="card card-pad"><div class="section-title"><h2 style="font-size:14px">明细数据</h2></div>
          <div id="vwTable" style="height:calc(100vh - 350px);min-height:260px"></div></div>
      </div></div>`);
  const clock=()=>{ const el=$('#vwClock'); if(el) el.textContent=new Date().toLocaleString('zh-CN',{hour12:false}); };
  clock(); setInterval(clock,1000);
  $('#vwFull').onclick=()=>{ if(document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(()=>{}); };
  $('#vwBack').onclick=()=>{ location.href='/?view=reports'; };
  $('#vwRun').onclick=run;
  hydrateParams(box,r.ds_id).then(run);
  async function run(){
    const pv=readParams(box);
    try{
      const res=await api('/api/reports/'+r.id+'/run','POST',{params:pv});
      renderWidget(r,res,$('#vwChart'),{params:pv});
      renderTable($('#vwTable'),res,{page_size:14},r,pv);
      $('#vwStat').innerHTML=`<span class="tag g">${res.row_count} 行 / ${res.elapsed_ms} ms</span>`;
    }catch(e){ $('#vwChart').innerHTML='<div class="empty err">'+esc(e.message)+'</div>'; }
  }
}

/* ------------------------------------------------- 查询日志（已合并进系统设置） */
async function fillLogs(){
  const box=$('#stLogBox'); if(!box) return;
  box.innerHTML='<div class="empty">读取中…</div>';
  try{
    const r=await api('/api/logs');
    const head=`<div class="log-row head"><span>时间</span><span>来源</span><span>状态</span><span>行数</span><span>耗时</span><span>SQL / 错误</span></div>`;
    box.innerHTML=head+(r.items.length?r.items.map(x=>`<div class="log-row">
      <span class="muted">${esc(x.ts)}</span><span>${esc(x.source)}</span>
      <span class="tag ${x.ok?'g':'r'}">${x.ok?'成功':'失败'}</span>
      <span>${x.rows}</span><span>${x.elapsed_ms} ms</span>
      <span class="log-sql" title="${esc(x.message||x.sql_text)}">${esc(x.message||x.sql_text)}</span></div>`).join('')
      :'<div class="empty">暂无记录</div>');
  }catch(e){ box.innerHTML='<div class="empty err">'+esc(e.message)+'</div>'; }
}

/* ---------------------------------------------------------------- 系统设置 */
function renderSettings(initialTab){
  S.view='settings';
  const isAdmin=(S.user||{}).role==='admin';
  const meta=S.menuMeta||[], presets=S.themePresets||[];
  const map={}; meta.forEach(m=>map[m.key]=m);
  const draft=deepCopy(S.settings||{});
  draft.menu_order=(draft.menu_order||[]).slice();
  draft.menu_hidden=(draft.menu_hidden||[]).slice();
  const colorDefs=[['primary','color_primary'],['accent','color_accent'],['bg','color_bg']];
  const titleMap={st_brand_name:'brand_name',st_brand_sub:'brand_sub',
    st_page_title:'page_title',st_screen_title:'screen_title',st_prefix:'report_title_prefix'};

  setSide(`<div class="side-head"><b>系统设置</b></div>
    ${isAdmin?'<div class="list-item" data-stab="appearance"><span class="li-icon">🎨</span><div class="li-name">外观<span class="li-sub">标题 · 配色 · 菜单顺序</span></div></div>':''}
    ${isAdmin?'<div class="list-item" data-stab="account"><span class="li-icon">👥</span><div class="li-name">账号<span class="li-sub">用户权限 · 修改密码</span></div></div>':''}
    ${isAdmin?'<div class="list-item" data-stab="upgrade"><span class="li-icon">⬆</span><div class="li-name">升级<span class="li-sub">安装包 · 版本与备份</span></div></div>':''}
    <div class="list-item" data-stab="logs"><span class="li-icon">≡</span><div class="li-name">查询日志<span class="li-sub">SQL 执行记录</span></div></div>
    <div class="side-block"><div class="hint">
      设置内容按标签页拆分，所有配置保存在服务端元数据库，刷新、重启或换设备访问都保持一致。<br><br>
      查询日志已完全并入设置，不再单独占用顶部菜单；系统设置仅管理员可见。
    </div></div>
    <div class="side-block"><button class="btn sm block" id="stRefreshSide">↻ 刷新页面看效果</button></div>`);

  setMain(`<div class="section-title"><h2>系统设置 <span class="sub">外观 · 账号 · 升级 · 查询日志</span></h2>
      <span class="tag">服务端保存</span></div>
    <div class="settings-tabs" id="settingsTabs">
      ${isAdmin?'<button class="settings-tab" data-stab="appearance">🎨 外观</button>':''}
      ${isAdmin?'<button class="settings-tab" data-stab="account">👥 账号</button>':''}
      ${isAdmin?'<button class="settings-tab" data-stab="upgrade">⬆ 升级</button>':''}
      <button class="settings-tab" data-stab="logs">≡ 查询日志</button>
    </div>
    <div class="settings-pane" data-pane="appearance"><div class="settings-grid">
      <div class="card card-pad">
        <div class="form-title">标题设置</div>
        <div class="form-grid">
          <label class="full">系统主标题（顶栏）<input id="st_brand_name" value="${esc(draft.brand_name||'')}"></label>
          <label class="full">副标题<input id="st_brand_sub" value="${esc(draft.brand_sub||'')}"></label>
          <label class="full">浏览器标签标题<input id="st_page_title" value="${esc(draft.page_title||'')}"></label>
          <label>新建大屏默认标题<input id="st_screen_title" value="${esc(draft.screen_title||'')}"></label>
          <label>新建报表名称前缀<input id="st_prefix" value="${esc(draft.report_title_prefix||'')}" placeholder="可留空，如：经营分析-"></label>
        </div>
        <div class="form-title">默认首页与极简模式</div>
        <label>打开系统时进入<select id="st_home">${meta.map(m=>
          `<option value="${m.key}" ${draft.home_view===m.key?'selected':''}>${esc(m.label)}</option>`).join('')}</select></label>
        <label class="check-line"><input type="checkbox" id="st_simple" ${draft.simple_mode?'checked':''}>
          极简模式：顶部只保留「数据报表」，隐藏其它模块</label>
        <p class="hint">极简模式只隐藏菜单，不删除任何报表或大屏数据；关闭后立即恢复。全站所有页面（含数据报表）统一跟随当前主题配色，切换主题时同步生效。</p>
        <div class="form-title">画布尺寸（画布布局 / 大屏显示）</div>
        <label>虚拟画布大小<select id="st_canvas">${[
          ['1920x1080','标准 1920 × 1080'],
          ['2400x1080','加宽 2400 × 1080（推荐）'],
          ['2560x1440','超宽 2560 × 1440']].map(([v,l])=>
          `<option value="${v}" ${draft.canvas_size===v?'selected':''}>${l}</option>`).join('')}</select></label>
        <p class="hint">加宽后可容纳更多组件；已有组件坐标保持不变，可拖动到新增区域。</p>
      </div>

      <div class="card card-pad">
        <div class="form-title">主题配色</div>
        <div class="theme-presets" id="stPresets">${presets.map(p=>
          `<span class="theme-chip ${draft.theme===p.key?'on':''}" data-preset="${p.key}">
             <i class="theme-swatch" style="background:${esc(p.color_primary)}"></i>${esc(p.label)}</span>`).join('')}</div>
        ${colorDefs.map(([sh,key])=>`<div class="color-row">
          <span class="cl-label">${sh==='primary'?'主色（按钮 / 图表第一色 / 高亮）':sh==='accent'?'强调色（渐变 / 图表第二色）':'背景底色'}</span>
          <input type="color" id="st_c_${sh}" value="${esc(draft[key]||'#000000')}">
          <input class="cl-hex" id="st_h_${sh}" value="${esc(draft[key]||'')}">
        </div>`).join('')}
        <div class="theme-preview" id="stPreview"></div>
        <p class="hint">修改即时预览 UI；保存后全站样式与图表调色板同步生效，已渲染的图表在切换视图或刷新后换色。</p>
      </div>

      <div class="card card-pad">
        <div class="form-title">菜单顺序与显隐</div>
        <div id="stMenuList"></div>
        <p class="hint">↑ / ↓ 调整顺序，取消勾选「显示」可从顶栏隐藏该模块。至少要保留一个可见菜单。</p>
      </div>

      <div class="card card-pad">
        <div class="form-title">当前配置概览</div>
        <div id="stSummary"></div>
        <div class="form-title">恢复默认</div>
        <p class="hint">默认：数据报表 → 画布布局 → 大屏显示 → 报表中心 → SQL 工作台 → 数据源；清爽绿主题；默认首页为数据报表；极简模式关闭。
          恢复操作不会删除报表、数据源或大屏数据。</p>
        <button class="btn sm danger" id="stReset">恢复出厂设置</button>
      </div>
    </div></div>

    <div class="settings-pane hidden" data-pane="account"><div class="settings-grid">
      <div class="card card-pad">
        <div class="form-title">用户与菜单权限（仅管理员）</div>
        <div class="row" style="margin-bottom:10px">
          <button class="btn sm primary" id="stAddUser">＋ 新增用户</button>
          <span class="hint">菜单权限由后端接口同步校验，前端隐藏只是第一层</span>
        </div>
        <div id="stUserList" class="table-wrap" style="max-height:360px"></div>
      </div>

      <div class="card card-pad">
        <div class="form-title">账号安全</div>
        <label>原密码<input type="password" id="st_oldPwd" autocomplete="current-password"></label>
        <label>新密码（至少 8 位）<input type="password" id="st_newPwd" autocomplete="new-password"></label>
        <button class="btn sm" id="stChangePwd">修改当前账号密码</button>
        <p class="hint">修改成功后该账号所有会话失效，需要重新登录。建议首次部署后立即修改默认密码。</p>
      </div>
    </div></div>

    <div class="settings-pane hidden" data-pane="upgrade"><div class="settings-grid">
      <div class="card card-pad">
        <div class="form-title">安装与升级</div>
        <div id="stUpgradeInfo"></div>
        <div class="form-title">上传官方安装包</div>
        <input type="file" id="stPkgFile" accept=".zip" style="font-size:12px">
        <div class="row" style="margin-top:10px">
          <button class="btn sm" id="stDryRun">校验安装包</button>
          <button class="btn sm primary" id="stUpgrade">执行升级</button>
          <label class="chip" style="display:flex;gap:6px;align-items:center;margin:0">
            <input type="checkbox" id="stForce" style="width:auto">允许降级</label>
        </div>
        <div id="stUpgradeMsg" class="hint" style="margin-top:10px"></div>
        <p class="hint">升级只覆盖代码文件，data/ 不会被覆盖；执行前自动备份到 data/backups/。
          版本只升不降，升级包会先做路径、体积、白名单与语法校验。生效需运行 restart.bat 重启服务。</p>
      </div>
    </div></div>

    <div class="settings-pane hidden" data-pane="logs"><div class="settings-grid">
      <div class="card card-pad" style="grid-column:1/-1">
        <div class="section-title"><h2 style="font-size:14px">查询日志</h2>
          <button class="btn sm" id="stLogRefresh">↻ 刷新日志</button></div>
        <p class="hint">记录最近 100 次 SQL 执行：来源、耗时、返回行数与错误信息，便于排查慢查询与失败原因。
          查询日志已合并进系统设置，不再占用独立页面与顶部菜单。</p>
        <div id="stLogBox" style="margin-top:12px"></div>
      </div>
    </div></div>

    <div class="setting-foot" id="settingFoot">
      <button class="btn primary" id="stSave">保存全部设置</button>
      <button class="btn" id="stReload">↻ 立即刷新页面</button>
      <span class="hint" id="stMsg">修改后请点击保存</span>
    </div>`);

  const markDirty=()=>{ const m=$('#stMsg'); if(m) m.innerHTML='<span class="tag y">有未保存的修改</span>'; };
  const syncPresets=()=>$$('#stPresets [data-preset]').forEach(c=>
    c.classList.toggle('on',c.dataset.preset===draft.theme));
  function preview(){
    const nm=draft.brand_name||'Easy-report';
    $('#stPreview').innerHTML=`<span class="brand-mark">${esc((nm.trim().charAt(0)||'E').toUpperCase())}</span>
      <span class="tp-title">${esc(nm)}</span>
      <span class="muted" style="font-size:12px">${esc(draft.brand_sub||'')}</span>
      <span class="btn primary sm" style="pointer-events:none">主按钮</span>
      <span class="tag">标签</span><span class="tag g">成功</span>`;
    const visible=draft.menu_order.filter(k=>!draft.menu_hidden.includes(k));
    $('#stSummary').innerHTML=`<div class="hint">
      菜单顺序：${visible.map(k=>esc((map[k]||{}).label||k)).join(' → ')||'（无）'}<br>
      默认首页：${esc((map[draft.home_view]||{}).label||draft.home_view)}<br>
      主题：${esc(draft.theme==='custom'?'自定义':((presets.find(p=>p.key===draft.theme)||{}).label||draft.theme))}
      · 主色 <span class="mono">${esc(draft.color_primary)}</span>
      · 强调色 <span class="mono">${esc(draft.color_accent)}</span></div>`;
  }
  function drawMenuList(){
    meta.forEach(m=>{ if(!draft.menu_order.includes(m.key)) draft.menu_order.push(m.key); });
    $('#stMenuList').innerHTML=draft.menu_order.map((k,i)=>{
      const m=map[k]||{label:k,icon:'•'}, off=draft.menu_hidden.includes(k);
      return `<div class="menu-sort-item ${off?'off':''}" data-k="${k}">
        <span class="m-order">${i+1}</span><span class="m-icon">${m.icon}</span>
        <span class="m-name">${esc(m.label)}</span>
        <button class="btn sm" data-mv="up" ${i===0?'disabled':''}>↑ 上移</button>
        <button class="btn sm" data-mv="down" ${i===draft.menu_order.length-1?'disabled':''}>↓ 下移</button>
        <label style="display:flex;gap:6px;align-items:center;margin:0;font-size:12px;white-space:nowrap">
          <input type="checkbox" data-vis="${k}" ${off?'':'checked'} style="width:auto">显示</label>
      </div>`;
    }).join('');
    $$('#stMenuList [data-mv]').forEach(b=>b.onclick=()=>{
      const k=b.closest('.menu-sort-item').dataset.k;
      const i=draft.menu_order.indexOf(k), j=b.dataset.mv==='up'?i-1:i+1;
      if(j<0||j>=draft.menu_order.length) return;
      const tmp=draft.menu_order[i]; draft.menu_order[i]=draft.menu_order[j]; draft.menu_order[j]=tmp;
      drawMenuList(); preview(); markDirty();
    });
    $$('#stMenuList [data-vis]').forEach(c=>c.onchange=()=>{
      const k=c.dataset.vis;
      draft.menu_hidden=draft.menu_hidden.filter(x=>x!==k);
      if(!c.checked) draft.menu_hidden.push(k);
      if(draft.menu_hidden.length>=meta.length){
        draft.menu_hidden=draft.menu_hidden.filter(x=>x!==k);
        toast('至少要保留一个可见菜单','bad');
      }
      drawMenuList(); preview(); markDirty();
    });
  }

  let pageTitleTouched=false;
  Object.keys(titleMap).forEach(id=>{
    $('#'+id).oninput=e=>{
      if(id==='st_page_title') pageTitleTouched=true;
      draft[titleMap[id]]=e.target.value;
      // 未单独编辑过浏览器标题时，跟随主标题与副标题自动拼接
      if(!pageTitleTouched && (id==='st_brand_name'||id==='st_brand_sub')){
        draft.page_title=[draft.brand_name,draft.brand_sub].filter(Boolean).join(' · ');
        $('#st_page_title').value=draft.page_title;
      }
      applyBranding(draft); preview(); markDirty();
    };
  });
  $('#st_home').onchange=e=>{ draft.home_view=e.target.value; preview(); markDirty(); };
  $('#st_simple').onchange=e=>{ draft.simple_mode=e.target.checked; preview(); markDirty(); };
  $('#st_canvas').onchange=e=>{
    draft.canvas_size=e.target.value; applyCanvasSize(e.target.value); markDirty();
  };
  colorDefs.forEach(([sh,key])=>{
    const c=$('#st_c_'+sh), h=$('#st_h_'+sh);
    c.oninput=()=>{ h.value=c.value; draft[key]=c.value; draft.theme='custom';
      syncPresets(); applyTheme(draft); preview(); markDirty(); };
    h.onchange=()=>{
      const v=h.value.trim();
      if(/^#[0-9a-fA-F]{6}$/.test(v)){
        c.value=v; draft[key]=v; draft.theme='custom';
        syncPresets(); applyTheme(draft); preview(); markDirty();
      } else { toast('颜色需为 #RRGGBB 格式','bad'); h.value=c.value; }
    };
  });
  $$('#stPresets [data-preset]').forEach(ch=>ch.onclick=()=>{
    const p=presets.find(x=>x.key===ch.dataset.preset); if(!p) return;
    draft.theme=p.key;
    colorDefs.forEach(([sh,key])=>{
      draft[key]=p[key]; $('#st_c_'+sh).value=p[key]; $('#st_h_'+sh).value=p[key];
    });
    syncPresets(); applyTheme(draft); preview(); markDirty();
  });

  $('#stSave').onclick=async()=>{
    const visible=draft.menu_order.filter(k=>!draft.menu_hidden.includes(k));
    if(!visible.includes(draft.home_view)) draft.home_view=visible[0]||'workbench';
    $('#st_home').value=draft.home_view;
    try{
      const r=await withLoading(api('/api/settings','PUT',draft),'保存设置中…');
      S.settings=r.settings; S.menuMeta=r.menu_meta||S.menuMeta;
      S.themePresets=r.theme_presets||S.themePresets;
      applyTheme(S.settings); applyBranding(S.settings);
      applyCanvasSize(S.settings.canvas_size); renderNav(); preview();
      $('#stMsg').innerHTML='<span class="tag g">已保存 '+new Date().toLocaleTimeString('zh-CN')+'</span>';
      toast('设置已保存，菜单与配色已生效','ok');
    }catch(e){ toast(e.message,'bad'); }
  };
  $('#stReset').onclick=()=>openModal('恢复默认设置',
    '<p>将清除已保存的标题、配色与菜单顺序，恢复为出厂配置。报表、数据源与大屏数据不受影响。</p>',
    '<button class="btn" id="mCancel">取消</button><button class="btn danger" id="mOk">确认恢复</button>',
    ()=>{
      $('#mCancel').onclick=closeModal;
      $('#mOk').onclick=async()=>{
        try{ const r=await api('/api/settings','PUT',{reset:true});
          S.settings=r.settings; applyTheme(S.settings); applyBranding(S.settings);
          closeModal(); renderNav(); renderSettings(); toast('已恢复默认设置','ok'); }
        catch(e){ toast(e.message,'bad'); }
      };
    });
  /* ---------- 用户与菜单权限 ---------- */
  const roleLabel=k=>((S.roleTemplates.find(x=>x.key===k)||{}).label)||k;
  const menuLabel=k=>((S.menuMeta.find(m=>m.key===k)||{}).label)||k;
  async function loadUsers(){
    try{
      const r=await api('/api/users');
      S.roleTemplates=r.role_templates||S.roleTemplates;
      S.menuMeta=r.menu_meta||S.menuMeta;
      $('#stUserList').innerHTML=`<table class="dt"><thead><tr>
        <th>登录名</th><th>显示名</th><th>角色</th><th>可访问菜单</th><th>状态</th><th>最后登录</th><th>操作</th>
        </tr></thead><tbody>${r.items.map(u=>`<tr>
          <td>${esc(u.username)}</td><td>${esc(u.name||'')}</td>
          <td><span class="tag ${u.role==='admin'?'p':''}">${esc(roleLabel(u.role))}</span></td>
          <td>${esc((u.menus||[]).map(menuLabel).join('、')||'—')}</td>
          <td><span class="tag ${u.active?'g':'r'}">${u.active?'启用':'停用'}</span></td>
          <td class="muted">${esc(u.last_login_at||'—')}</td>
          <td><button class="btn sm" data-uedit="${u.id}">编辑</button>
              <button class="btn sm danger" data-udel="${u.id}">删除</button></td></tr>`).join('')}</tbody></table>`;
      $$('#stUserList [data-uedit]').forEach(b=>b.onclick=()=>{
        const u=r.items.find(x=>String(x.id)===b.dataset.uedit);
        if(u) userModal(u);
      });
      $$('#stUserList [data-udel]').forEach(b=>b.onclick=()=>{
        const u=r.items.find(x=>String(x.id)===b.dataset.udel);
        if(!u) return;
        openModal('删除用户',`<p>确定删除用户「${esc(u.username)}」？其会话会立即失效。</p>`,
          '<button class="btn" id="mCancel">取消</button><button class="btn danger" id="mOk">确认删除</button>',
          ()=>{
            $('#mCancel').onclick=closeModal;
            $('#mOk').onclick=async()=>{
              try{ await api('/api/users/'+u.id,'DELETE'); closeModal(); loadUsers(); toast('已删除','ok'); }
              catch(e){ toast(e.message,'bad'); }
            };
          });
      });
    }catch(e){ $('#stUserList').innerHTML='<div class="empty err">'+esc(e.message)+'</div>'; }
  }
  function userModal(u){
    const isNew=!u;
    u=u||{username:'',name:'',role:'viewer',menus:[],active:true};
    const checks=(S.menuMeta||[]).map(m=>
      `<label class="chip" style="display:flex;gap:6px;align-items:center;margin:0">
        <input type="checkbox" data-umenu="${m.key}" ${(u.menus||[]).includes(m.key)?'checked':''} style="width:auto">${esc(m.label)}</label>`).join('');
    openModal(isNew?'新增用户':'编辑用户',`
      <div class="form-grid">
        <label>登录名<input id="um_user" value="${esc(u.username)}" ${isNew?'':'disabled'}></label>
        <label>显示名<input id="um_name" value="${esc(u.name||'')}"></label>
        <label class="full">角色模板<select id="um_role">${(S.roleTemplates||[]).map(t=>
          `<option value="${t.key}" ${u.role===t.key?'selected':''}>${esc(t.label)} — ${esc(t.desc)}</option>`).join('')}</select></label>
        <label>状态<select id="um_active">
          <option value="1" ${u.active?'selected':''}>启用</option>
          <option value="0" ${!u.active?'selected':''}>停用</option></select></label>
        <label>${isNew?'初始密码（至少 8 位）':'重置密码（留空不修改）'}
          <input type="password" id="um_pwd" autocomplete="new-password"></label>
      </div>
      <div class="form-title">可访问菜单（「系统管理员」自动拥有全部）</div>
      <div class="row" id="um_menus">${checks}</div>`,
      '<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">保存</button>',
      ()=>{
        const syncRole=()=>{
          const admin=$('#um_role').value==='admin';
          $$('#um_menus [data-umenu]').forEach(c=>{ if(admin) c.checked=true; c.disabled=admin; });
        };
        $('#um_role').onchange=syncRole; syncRole();
        $('#mCancel').onclick=closeModal;
        $('#mOk').onclick=async()=>{
          const body={name:$('#um_name').value,role:$('#um_role').value,
            active:$('#um_active').value==='1',
            menus:$$('#um_menus [data-umenu]').filter(c=>c.checked).map(c=>c.dataset.umenu)};
          if(isNew){ body.username=$('#um_user').value.trim(); body.password=$('#um_pwd').value; }
          else if($('#um_pwd').value) body.password=$('#um_pwd').value;
          try{
            if(isNew) await api('/api/users','POST',body);
            else await api('/api/users/'+u.id,'PUT',body);
            closeModal(); loadUsers(); toast('已保存','ok');
          }catch(e){ toast(e.message,'bad'); }
        };
      });
  }
  $('#stAddUser').onclick=()=>userModal(null);

  /* ---------- 账号安全 ---------- */
  $('#stChangePwd').onclick=async()=>{
    try{
      await api('/api/password','POST',{old:$('#st_oldPwd').value,new:$('#st_newPwd').value});
      toast('密码已修改，请重新登录','ok');
      setTimeout(()=>{ clearToken(); location.href='/'; },900);
    }catch(e){ toast(e.message,'bad'); }
  };

  /* ---------- 安装与升级 ---------- */
  const lu=S.lastUpgrade;
  $('#stUpgradeInfo').innerHTML=`<div class="hint">
    当前版本：<span class="tag p">${esc(S.version||'dev')}</span><br>
    数据目录：<span class="mono">${esc(S.dataDir||'data')}</span>（升级不覆盖）<br>
    上次升级：${lu?esc((lu.from||'dev')+' → '+(lu.tag||'')+' · '+(lu.at||'')+' · '+(lu.files||0)+' 个文件'):'尚未升级过'}<br>
    备份位置：<span class="mono">data/backups/</span></div>`;
  function readPkg(){
    return new Promise((res,rej)=>{
      const f=$('#stPkgFile').files[0];
      if(!f){ rej(new Error('请先选择安装包 (.zip)')); return; }
      const rd=new FileReader();
      rd.onload=()=>res(String(rd.result).split(',')[1]||'');
      rd.onerror=()=>rej(new Error('读取文件失败'));
      rd.readAsDataURL(f);
    });
  }
  async function doUpgrade(dry){
    const btn=$(dry?'#stDryRun':'#stUpgrade');
    btn.disabled=true;
    $('#stUpgradeMsg').textContent=dry?'正在校验安装包…':'正在升级，请勿关闭页面…';
    try{
      const pkg=await readPkg();
      const r=await api('/api/upgrade','POST',
        {package:pkg,force:$('#stForce').checked,dry_run:dry});
      $('#stUpgradeMsg').innerHTML=`<span class="tag ${dry?'y':'g'}">${esc(r.message)}</span>`+
        (r.backup?`<br>备份：<span class="mono">${esc(r.backup)}</span>`:'');
      if(!dry){
        S.lastUpgrade={from:r.from,tag:r.tag,files:r.files,at:r.at,backup:r.backup};
        toast('升级完成，请运行 restart.bat 重启','ok');
      }
    }catch(e){ $('#stUpgradeMsg').innerHTML='<span class="err">'+esc(e.message)+'</span>'; }
    finally{ btn.disabled=false; }
  }
  $('#stDryRun').onclick=()=>doUpgrade(true);
  $('#stUpgrade').onclick=()=>doUpgrade(false);

  const reload=()=>location.reload();
  $('#stReload').onclick=reload; $('#stRefreshSide').onclick=reload;
  $('#stLogRefresh').onclick=fillLogs;

  function setTab(tab){
    if(!isAdmin) tab='logs';
    S.settingsTab=tab;
    $$('#settingsTabs [data-stab]').forEach(b=>b.classList.toggle('on',b.dataset.stab===tab));
    $$('#sidebar [data-stab]').forEach(b=>b.classList.toggle('on',b.dataset.stab===tab));
    $$('#main .settings-pane').forEach(p=>p.classList.toggle('hidden',p.dataset.pane!==tab));
    const foot=$('#settingFoot'); if(foot) foot.classList.toggle('hidden',tab!=='appearance');
    if(tab==='account' && isAdmin && $('#stUserList').dataset.loaded!=='1'){
      $('#stUserList').dataset.loaded='1'; loadUsers();
    }
    if(tab==='logs') fillLogs();
    setTimeout(resizeAllCharts,60);
  }
  $$('#settingsTabs [data-stab]').forEach(b=>b.onclick=()=>setTab(b.dataset.stab));
  $$('#sidebar [data-stab]').forEach(b=>b.onclick=()=>setTab(b.dataset.stab));
  drawMenuList(); preview();
  setTab(initialTab || (isAdmin?'appearance':'logs'));
}

/* ---------------------------------------------------------------- 简洁报表（EasyReport 工作流） */
const ER_KIND = {text:'文本', number:'数值', link:'链接', rowno:'序号',
                 detail:'详情', percent:'百分比'};
const ER_DTYPE = ['VARCHAR','BIGINT','DECIMAL','FLOAT','DATE','DATETIME'];
const ER_ALIGN = {left:'左', center:'居中', right:'右'};
const ER_SORT  = {default:'默认', asc:'升序', desc:'降序'};

function erNodeName(id){
  const n=(S.easy.nodes||[]).find(x=>x.id===id);
  return n?n.name:'';
}
function erCrumb(pid){
  const names=[]; let cur=pid, guard=0;
  while(cur && guard++<10){
    const n=(S.easy.nodes||[]).find(x=>x.id===cur);
    if(!n) break; names.unshift(n.name); cur=n.pid;
  }
  return names.length?names.join(' / ')+' /':'根目录 /';
}
function erTreeHtml(nodes,pid,depth,key){
  const kids=nodes.filter(n=>n.pid===pid).sort((a,b)=>(a.sequence-b.sequence)||(a.id-b.id));
  return kids.filter(n=>{
    if(!key) return true;
    if(n.name.toLowerCase().includes(key)) return true;
    return n.flag===0 && nodes.some(c=>c.pid===n.id && c.name.toLowerCase().includes(key));
  }).map(n=>{
    const open=S.easy.open[n.id]!==false || !!key;
    const sub=n.flag===0?erTreeHtml(nodes,n.id,depth+1,key):'';
    return `<div class="er-node ${S.easy.curId===n.id?'on':''}" data-er="${n.id}" data-flag="${n.flag}"
        style="padding-left:${6+depth*15}px" title="${esc(n.name)}">
      <span class="er-caret" data-toggle="${n.id}">${n.flag===0?(open?'▾':'▸'):''}</span>
      <span class="er-ico">${n.flag===0?'📁':'📄'}</span>
      <span class="er-name">${esc(n.name)}</span>
      ${n.flag===1 && n.column_count?`<span class="er-badge">${n.column_count}</span>`:''}
    </div>${n.flag===0?`<div class="er-kids ${open?'':'hidden'}">${sub}</div>`:''}`;
  }).join('');
}
function renderEasySide(){
  const E=S.easy;
  setSide(`<div class="er-side">
    <div class="er-side-head"><b>报表分类</b><div class="er-side-btns">
      <button class="btn sm" id="erNewCat">＋分类</button>
      <button class="btn sm primary" id="erNewRep">＋报表</button></div></div>
    <input class="side-search" id="erSearch" placeholder="查找分类或报表…" value="${esc(E.treeKey)}">
    <div class="er-tree" id="erTree">${erTreeHtml(E.nodes,0,0,E.treeKey.trim().toLowerCase())}</div>
    <div class="er-side-foot">
      <button class="btn sm block" id="erRefresh">↻ 刷新分类</button>
      <div class="hint">右键节点：新增 / 复制 / 粘贴 / 改名 / 删除</div>
    </div>
    <div id="erCtx" class="er-ctx hidden"></div>
  </div>`);
  $$('#erTree [data-toggle]').forEach(el=>el.onclick=e=>{
    e.stopPropagation();
    const id=Number(el.dataset.toggle);
    S.easy.open[id]=S.easy.open[id]===false;
    renderEasySide();
  });
  $$('#erTree [data-er]').forEach(el=>{
    el.onclick=async()=>{
      const n=E.nodes.find(x=>x.id===Number(el.dataset.er));
      if(!n) return;
      if(n.flag===1) await openEasyReport(n.id);
      else { S.easy.open[n.id]=S.easy.open[n.id]===false; renderEasySide(); }
    };
    el.oncontextmenu=e=>{ e.preventDefault(); showErCtx(e,Number(el.dataset.er)); };
  });
  $('#erSearch').oninput=e=>{
    S.easy.treeKey=e.target.value;
    const k=e.target.value.trim().toLowerCase();
    $('#erTree').innerHTML=erTreeHtml(E.nodes,0,0,k);
    // 重新绑定树事件（搜索后结构已重建）
    renderEasySideEvents();
  };
  $('#erNewCat').onclick=()=>{ S.easy.ctxId=null; erPromptNode(0); };
  $('#erNewRep').onclick=()=>{ S.easy.ctxId=S.easy.curId; erPromptNode(1); };
  $('#erRefresh').onclick=async()=>{ await erReloadTree(null); toast('分类已刷新','ok'); };
}
function renderEasySideEvents(){
  const E=S.easy;
  $$('#erTree [data-toggle]').forEach(el=>el.onclick=e=>{
    e.stopPropagation(); const id=Number(el.dataset.toggle);
    S.easy.open[id]=S.easy.open[id]===false; renderEasySide();
  });
  $$('#erTree [data-er]').forEach(el=>{
    el.onclick=async()=>{
      const n=E.nodes.find(x=>x.id===Number(el.dataset.er)); if(!n) return;
      if(n.flag===1) await openEasyReport(n.id);
      else { S.easy.open[n.id]=S.easy.open[n.id]===false; renderEasySide(); }
    };
    el.oncontextmenu=e=>{ e.preventDefault(); showErCtx(e,Number(el.dataset.er)); };
  });
}
function showErCtx(e,id){
  const box=$('#erCtx'); if(!box) return;
  const n=S.easy.nodes.find(x=>x.id===id)||{};
  const acts=[
    ['addCat','＋ 新增分类'],['addRep','＋ 新增报表'],['sep',''],
    ['copy','⧉ 复制'],['paste','⇧ 粘贴到此'],['sep',''],
    ['rename','✎ 修改名称'],['delete','✕ 删除'],['sep',''],
    ['refresh','↻ 刷新'],
  ];
  box.innerHTML=acts.map(([a,t])=>a==='sep'?'<div class="er-ctx-sep"></div>':
    `<div data-act="${a}" class="${a==='delete'?'danger':''} ${a==='paste'&&!S.easy.clip?'disabled':''}">${t}</div>`).join('');
  box.classList.remove('hidden');
  box.style.left=Math.min(e.clientX,window.innerWidth-190)+'px';
  box.style.top=Math.min(e.clientY,window.innerHeight-260)+'px';
  S.easy.ctxId=id;
  $$('#erCtx [data-act]').forEach(el=>el.onclick=ev=>{
    ev.stopPropagation(); box.classList.add('hidden'); erCtxAction(el.dataset.act,n);
  });
}
async function erCtxAction(act,n){
  const E=S.easy;
  if(act==='addCat'||act==='addRep') return erPromptNode(act==='addCat'?0:1);
  if(act==='copy'){ E.clip=n.id; toast('已复制「'+n.name+'」，右键目标分类选择粘贴','ok'); return; }
  if(act==='paste'){
    if(!E.clip){ toast('请先复制一个节点','bad'); return; }
    const pid=n.flag===0?n.id:(n.pid||0);
    try{ const r=await api('/api/er/nodes/'+E.clip+'/copy','POST',{pid});
      E.clip=null; await erReloadTree(null); toast('已粘贴：'+r.name,'ok');
    }catch(e){ toast(e.message,'bad'); }
    return;
  }
  if(act==='rename'){
    openModal('修改名称',`<label>名称<input id="ern_name" value="${esc(n.name)}"></label>`,
      `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">保存</button>`,
      ()=>{ $('#mCancel').onclick=closeModal; $('#mOk').onclick=async()=>{
        const v=$('#ern_name').value.trim(); if(!v){toast('名称不能为空','bad');return;}
        try{ await api('/api/er/nodes/'+n.id,'PUT',{name:v}); closeModal();
          if(E.draft&&E.draft.id===n.id) E.draft.name=v;
          await erReloadTree(null); if(E.draft) renderEasyMain(); toast('已修改','ok');
        }catch(e){toast(e.message,'bad');} }; });
    return;
  }
  if(act==='delete'){
    openModal('删除确认',
      `<p>确定删除「${esc(n.name)}」？</p><p class="hint">${n.flag===0?'该分类下的子分类与报表会一并删除。':'仅删除这张报表。'}此操作不可撤销。</p>`,
      `<button class="btn" id="mCancel">取消</button><button class="btn danger" id="mOk">确认删除</button>`,
      ()=>{ $('#mCancel').onclick=closeModal; $('#mOk').onclick=async()=>{
        try{ await api('/api/er/nodes/'+n.id+'?cascade=1','DELETE'); closeModal();
          if(E.draft&&E.draft.id===n.id){ E.draft=null; E.curId=null; E.result=null; }
          await erReloadTree(null);
          if(!E.draft){
            const first=E.nodes.find(x=>x.flag===1);
            if(first) await openEasyReport(first.id); else setMain('<div class="er-empty">还没有报表，点左侧「＋报表」新建。</div>');
          }
          toast('已删除','ok');
        }catch(e){toast(e.message,'bad');} }; });
    return;
  }
  if(act==='refresh') await erReloadTree(null);
}
function erPromptNode(flag){
  const E=S.easy;
  const cur=E.nodes.find(x=>x.id===E.ctxId);
  const pid=cur?(cur.flag===0?cur.id:(cur.pid||0)):0;
  openModal(flag===0?'新增分类':'新增报表',
    `<label>名称<input id="ern_name" value="${flag===0?'新分类':'新报表'}"></label>
     <p class="hint">所属：${esc(pid?erNodeName(pid):'根目录')}。${flag===1?'创建后直接在右侧粘贴 SQL 并执行。':''}</p>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="mOk">创建</button>`,
    ()=>{ $('#mCancel').onclick=closeModal; $('#mOk').onclick=async()=>{
      const name=$('#ern_name').value.trim(); if(!name){toast('请填写名称','bad');return;}
      try{
        const r=await api('/api/er/nodes','POST',{flag,name,pid,sql_text:''});
        closeModal();
        if(pid) E.open[pid]=true;
        await erReloadTree(flag===1?r.id:null);
        toast('已创建「'+name+'」','ok');
      }catch(e){toast(e.message,'bad');} }; });
}
async function erReloadTree(selectId){
  const r=await api('/api/er/tree'); S.easy.nodes=r.items;
  if(selectId) await openEasyReport(selectId);
  else renderEasySide();
}

/* ---------------------------------------------------------------- 简洁报表 · 主工作面 */
async function renderEasy(){
  S.view='easy';
  document.body.classList.add('easy-scope');
  setSide('<div class="er-side"><div class="er-side-head"><b>报表分类</b></div></div>');
  setMain('<div class="er-empty">正在读取分类…</div>');
  try{
    const r=await api('/api/er/tree');
    S.easy.nodes=r.items;
    renderEasySide();
    let pick=S.easy.nodes.find(n=>n.id===S.easy.curId&&n.flag===1)
           ||S.easy.nodes.find(n=>n.flag===1);
    if(pick) await openEasyReport(pick.id);
    else setMain('<div class="er-empty">还没有报表。点左侧「＋分类」建目录，再「＋报表」添加。</div>');
  }catch(e){ setMain('<div class="er-empty err">'+esc(e.message)+'</div>'); }
}
async function openEasyReport(id){
  const E=S.easy;
  E.curId=id; E.result=null; E.sort={name:null,dir:0}; E.q=''; E.optional={};
  renderEasySide();
  setMain('<div class="er-empty">正在打开报表…</div>');
  try{
    const r=await api('/api/er/nodes/'+id);
    E.draft=deepCopy(r.item);
    (E.draft.meta_columns||[]).forEach(c=>{ if(c.optional) E.optional[c.name]=false; });
    E.sqlOpen=!E.draft.sql_text;
    E.colOpen=!(E.draft.meta_columns||[]).length;
    E.editorOpen=true;
    renderEasyMain();
    if(E.draft.sql_text) await erRun();
  }catch(e){ setMain('<div class="er-empty err">'+esc(e.message)+'</div>'); }
}
function syncEasyForm(){
  const d=S.easy.draft; if(!d) return;
  if($('#erSql')) d.sql_text=$('#erSql').value;
  if($('#erDs')) d.ds_id=Number($('#erDs').value);
  if($('#erMax')) d.max_rows=Number($('#erMax').value)||2000;
  if($('#erRemark')) d.remark=$('#erRemark').value;
  if($('#erQ')) S.easy.q=$('#erQ').value;
}
function renderEasyMain(){
  const E=S.easy, d=E.draft; if(!d) return;
  const cols=d.meta_columns||[];
  const optional=cols.filter(c=>c.optional&&!c.hidden);
  setMain(`<div class="er-wrap">
    <div class="er-head">
      <div class="er-head-left">
        <div class="er-crumb">${esc(erCrumb(d.pid))}</div>
        <h2>${esc(d.name)}</h2>
        <span class="er-meta">${esc(d.remark||'分类 → SQL → 数据列 → 表格，全部在本页完成')}</span>
      </div>
      <div class="er-actions">
        <button class="btn sm" id="erToggleEditor">${E.editorOpen?'⌃ 收起编辑区':'⌄ 展开编辑区'}</button>
        <button class="btn sm" id="erSave">💾 保存</button>
        <button class="btn sm primary" id="erRun">▶ 执行 SQL</button>
        <button class="btn sm" id="erExport">⇩ 导出 CSV</button>
      </div>
    </div>
    <div id="erEditor" class="er-editor ${E.editorOpen?'':'hidden'}">
      <section class="er-sec ${E.sqlOpen?'':'fold'}">
        <div class="er-sec-head" data-fold="sql"><span class="er-step">①</span><b>SQL 语句</b>
          <span class="hint">整段粘贴即可；{{参数名}} 会生成查询控件并走绑定变量</span>
          <span class="er-fold">${E.sqlOpen?'⌃':'⌄'}</span></div>
        <div class="er-sec-body ${E.sqlOpen?'':'hidden'}">
          <div class="er-form-row">
            <label>数据源<select id="erDs">${dsOptions(d.ds_id)}</select></label>
            <label>最大行数<input type="number" id="erMax" value="${d.max_rows||2000}" min="1"></label>
            <label class="grow">备注<input id="erRemark" value="${esc(d.remark||'')}"></label>
          </div>
          <textarea id="erSql" class="er-sql mono" spellcheck="false"
            placeholder="在这里粘贴整段 SQL，例如：&#10;SELECT region AS 区域, SUM(sales_amount) AS 销售额&#10;FROM sales_order GROUP BY region">${esc(d.sql_text||'')}</textarea>
        </div>
      </section>
      <section class="er-sec ${E.colOpen?'':'fold'}">
        <div class="er-sec-head" data-fold="col"><span class="er-step">②</span><b>数据列配置</b>
          <span class="hint">${cols.length?`已配置 ${cols.length} 列，决定表头、格式与合并表头`:'尚未配置，可由 SQL 结果自动生成'}</span>
          <button class="btn xs" id="erGenCol">⚡ 从 SQL 结果生成</button>
          <span class="er-fold">${E.colOpen?'⌃':'⌄'}</span></div>
        <div class="er-sec-body ${E.colOpen?'':'hidden'}" id="erCfg">${erColumnsHtml()}</div>
      </section>
    </div>
    <section class="er-sec er-result">
      <div class="er-sec-head"><span class="er-step">③</span><b>查询结果</b>
        <span class="er-stat" id="erStat">${E.result?`${E.result.row_count} 行 · ${E.result.elapsed_ms} ms`:'未执行'}</span>
        <span class="er-tools"><input class="er-search" id="erQ" placeholder="筛选表格内容…" value="${esc(E.q)}"></span></div>
      <div class="er-sec-body er-result-body">
        ${optional.length?`<div class="er-opt"><b>可选列：</b>${optional.map(c=>
          `<label><input type="checkbox" data-opt="${esc(c.name)}" ${E.optional[c.name]?'checked':''}>${esc(c.text||c.name)}</label>`).join('')}</div>`:''}
        <div class="er-table-box" id="erTableBox">${erTableHtml()}</div>
      </div>
    </section>
  </div>`);
  bindEasyMain();
}
function erColumnsHtml(){
  const cols=S.easy.draft.meta_columns||[];
  if(!cols.length) return '<div class="er-empty">点右上「⚡ 从 SQL 结果生成」，系统会按列名和样本值自动填好标题、类型、宽度、对齐。</div>';
  const opt=(map,v)=>Object.entries(map).map(([k,l])=>`<option value="${k}" ${v===k?'selected':''}>${l}</option>`).join('');
  return `<div class="er-cfg-scroll"><table class="er-cfg"><thead><tr>
    <th>#</th><th>列名</th><th>标题</th><th>类型</th><th>数据类型</th><th>宽度</th><th>精度</th>
    <th>对齐</th><th>排序</th><th>合并表头分组</th><th>隐藏</th><th>可选</th><th>%</th><th>操作</th>
  </tr></thead><tbody>${cols.map((c,i)=>`<tr data-ci="${i}">
    <td class="er-idx">${i+1}</td>
    <td><input data-k="name" value="${esc(c.name)}" class="mono"></td>
    <td><input data-k="text" value="${esc(c.text||c.name)}"></td>
    <td><select data-k="kind">${opt(ER_KIND,c.kind||'text')}</select></td>
    <td><select data-k="dataType">${ER_DTYPE.map(x=>`<option ${x===(c.dataType||'VARCHAR')?'selected':''}>${x}</option>`).join('')}</select></td>
    <td><input data-k="width" type="number" value="${Number(c.width)||100}" min="40" max="600"></td>
    <td><input data-k="decimals" type="number" value="${Number(c.decimals)||0}" min="0" max="8"></td>
    <td><select data-k="align">${opt(ER_ALIGN,c.align||'left')}</select></td>
    <td><select data-k="sort">${opt(ER_SORT,c.sort||'default')}</select></td>
    <td><input data-k="group" value="${esc(c.group||'')}" placeholder="同名即合并"></td>
    <td class="er-ck"><input type="checkbox" data-k="hidden" ${c.hidden?'checked':''}></td>
    <td class="er-ck"><input type="checkbox" data-k="optional" ${c.optional?'checked':''}></td>
    <td class="er-ck"><input type="checkbox" data-k="percent" ${c.percent?'checked':''}></td>
    <td class="er-ops"><button data-mv="up" title="上移">↑</button><button data-mv="down" title="下移">↓</button>
      <button data-del="${i}" title="删除">✕</button></td>
  </tr>`).join('')}</tbody></table></div>`;
}
function erVisibleModel(){
  const E=S.easy, r=E.result, d=E.draft;
  const out={r:r, visible:[], rows:[]};
  if(!r||!r.columns.length) return out;
  const cfg=(d.meta_columns||[]);
  const defs=cfg.length?cfg.map(c=>Object.assign({},c)):r.columns.map(n=>({
    name:n,text:n,kind:'text',dataType:'VARCHAR',width:130,decimals:0,
    align:'left',sort:'default',group:'',hidden:false,optional:false,percent:false}));
  const known=new Set(defs.map(c=>c.name));
  r.columns.forEach(n=>{ if(!known.has(n)) defs.push({
    name:n,text:n,kind:'text',dataType:'VARCHAR',width:130,decimals:0,
    align:'left',sort:'default',group:'',hidden:false,optional:false,percent:false}); });
  out.visible=defs.filter(c=>(r.columns.includes(c.name)||c.kind==='rowno'||c.kind==='detail')
      && !c.hidden && !(c.optional&&!E.optional[c.name]));
  let rows=r.rows.map((row,i)=>({row:row,ri:i}));
  const q=(E.q||'').trim().toLowerCase();
  if(q) rows=rows.filter(x=>x.row.some(v=>String(v==null?'':v).toLowerCase().includes(q)));
  if(E.sort.name&&E.sort.dir){
    const c=defs.find(x=>x.name===E.sort.name);
    const idx=r.columns.indexOf(E.sort.name);
    rows.sort((a,b)=>{
      let va=a.row[idx], vb=b.row[idx];
      if(c&&(c.kind==='number'||c.kind==='percent')){ va=Number(va)||0; vb=Number(vb)||0; }
      else { va=String(va==null?'':va); vb=String(vb==null?'':vb); }
      return (va>vb?1:va<vb?-1:0)*E.sort.dir;
    });
  }
  out.rows=rows;
  return out;
}
function erCellHtml(c,x,r){
  const E=S.easy;
  if(c.kind==='detail') return `<button class="er-detail" data-detail="${x.ri}">详情</button>`;
  const idx=r.columns.indexOf(c.name);
  let v=c.kind==='rowno'?(x.ri+1):(idx>=0?x.row[idx]:'');
  if(v==null) v='';
  if(c.kind==='link'){
    const u=String(v);
    if(/^https?:\/\//i.test(u)) return `<a href="${esc(u)}" target="_blank" rel="noopener" title="${esc(u)}">${esc(u)}</a>`;
    return esc(u);
  }
  if(c.kind==='number'||c.kind==='percent'){
    const n=Number(v);
    if(!isFinite(n)) return esc(String(v));
    const dec=Math.min(8,Math.max(0,Number(c.decimals)||0));
    const s=n.toLocaleString('zh-CN',{minimumFractionDigits:dec,maximumFractionDigits:dec});
    return (c.percent||c.kind==='percent')?s+'%':s;
  }
  return esc(String(v));
}
function erThHtml(c,span){
  const E=S.easy, on=E.sort.name===c.name&&E.sort.dir;
  const arrow=on?(E.sort.dir===1?' ▲':' ▼'):'';
  return `<th ${span||''} data-sort="${esc(c.name)}" style="min-width:${Number(c.width)||100}px"
      title="${esc(c.text||c.name)}（点击排序）">${esc(c.text||c.name)}${arrow}</th>`;
}
function erTableHtml(){
  const E=S.easy, m=erVisibleModel(), r=m.r;
  if(!r) return '<div class="er-empty">点「▶ 执行 SQL」生成表格；已保存的数据列配置会自动套用。</div>';
  if(!r.columns.length) return '<div class="er-empty">查询没有返回数据列。</div>';
  if(!m.visible.length) return '<div class="er-empty">所有列都被隐藏了，请在「数据列配置」里取消隐藏或勾选可选列。</div>';
  const grouped=m.visible.some(c=>c.group);
  let head='';
  if(grouped){
    let first='', i=0;
    while(i<m.visible.length){
      const g=m.visible[i].group||'';
      if(g){
        let j=i; while(j<m.visible.length&&(m.visible[j].group||'')===g) j++;
        first+=`<th colspan="${j-i}" class="er-group">${esc(g)}</th>`; i=j;
      } else { first+=erThHtml(m.visible[i],'rowspan="2"'); i++; }
    }
    head=`<tr>${first}</tr><tr>${m.visible.filter(c=>c.group).map(c=>erThHtml(c)).join('')}</tr>`;
  } else head=`<tr>${m.visible.map(c=>erThHtml(c)).join('')}</tr>`;
  const body=m.rows.map((x,ri)=>`<tr class="${ri%2?'odd':''}">${m.visible.map(c=>
    `<td class="er-c-${esc(c.kind||'text')}" style="text-align:${esc(c.align||'left')}">${erCellHtml(c,x,r)}</td>`).join('')}</tr>`).join('');
  return `<div class="er-table-scroll"><table class="er-table"><thead>${head}</thead>
    <tbody>${body||`<tr><td colspan="${m.visible.length}" class="er-empty">没有匹配的数据</td></tr>`}</tbody></table></div>
    <div class="er-table-foot">共 ${m.rows.length} 行 · ${m.visible.length} 列${r.truncated?' · 已达最大行数，可能还有更多':''}</div>`;
}
function erRefreshTable(){
  const box=$('#erTableBox'); if(box) box.innerHTML=erTableHtml();
  const st=$('#erStat');
  if(st&&S.easy.result) st.textContent=`${S.easy.result.row_count} 行 · ${S.easy.result.elapsed_ms} ms`;
  bindErTable();
}
function bindErTable(){
  $$('#erTableBox [data-sort]').forEach(th=>th.onclick=()=>{
    const name=th.dataset.sort, E=S.easy;
    if(E.sort.name===name) E.sort.dir=E.sort.dir===1?-1:E.sort.dir===-1?0:1;
    else { E.sort.name=name; E.sort.dir=1; }
    if(!E.sort.dir) E.sort.name=null;
    erRefreshTable();
  });
  $$('#erTableBox [data-detail]').forEach(b=>b.onclick=()=>{
    const r=S.easy.result, ri=Number(b.dataset.detail), row=r.rows[ri];
    openModal('行明细 · 第 '+(ri+1)+' 行',
      `<table class="er-detail-tbl">${r.columns.map((c,i)=>
        `<tr><th>${esc(c)}</th><td>${esc(String(row[i]==null?'':row[i]))}</td></tr>`).join('')}</table>`,
      '<button class="btn" id="mCancel">关闭</button>',
      ()=>{ $('#mCancel').onclick=closeModal; });
  });
}
function erExportCsv(){
  const m=erVisibleModel(); if(!m.r){ toast('请先执行 SQL','bad'); return; }
  const q=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
  const lines=[m.visible.map(c=>q(c.text||c.name)).join(',')];
  m.rows.forEach(x=>lines.push(m.visible.map(c=>{
    const i=m.r.columns.indexOf(c.name);
    let v=c.kind==='rowno'?(x.ri+1):(i>=0?x.row[i]:'');
    if(c.kind==='detail') v='';
    return q(v);
  }).join(',')));
  const blob=new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=(S.easy.draft.name||'报表')+'_'+todayStr()+'.csv';
  a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  toast('已导出 '+m.rows.length+' 行','ok');
}
async function erRun(){
  const E=S.easy, d=E.draft; if(!d) return;
  syncEasyForm();
  if(!String(d.sql_text||'').trim()){
    E.sqlOpen=true; E.editorOpen=true; renderEasyMain(); toast('请先填写 SQL 语句','bad'); return;
  }
  const st=$('#erStat'); if(st) st.textContent='查询中…';
  const box=$('#erTableBox'); if(box) box.innerHTML='<div class="er-empty">正在查询…</div>';
  try{
    const r=await api('/api/er/nodes/'+d.id+'/run','POST',
      {sql:d.sql_text,ds_id:d.ds_id,max_rows:d.max_rows});
    E.result=r;
    if(!(d.meta_columns||[]).length&&r.suggested){
      d.meta_columns=r.suggested; E.colOpen=false;
      toast('已自动按 SQL 结果生成 '+r.suggested.length+' 个数据列','ok');
    }
    (d.meta_columns||[]).forEach(c=>{ if(c.optional&&!(c.name in E.optional)) E.optional[c.name]=false; });
    renderEasyMain();
  }catch(e){
    E.result=null;
    if(st) st.textContent='查询失败';
    if(box) box.innerHTML='<div class="er-empty err">'+esc(e.message)+'</div>';
    toast(e.message,'bad');
  }
}
async function erGenCols(){
  const E=S.easy,d=E.draft; if(!d) return;
  syncEasyForm();
  if(!String(d.sql_text||'').trim()){ E.sqlOpen=true; E.editorOpen=true; renderEasyMain(); toast('请先填写 SQL 语句','bad'); return; }
  try{
    const r=await api('/api/er/nodes/'+d.id+'/columns','POST',{sql:d.sql_text,ds_id:d.ds_id});
    d.meta_columns=r.suggested; E.optional={}; E.colOpen=true; E.editorOpen=true;
    renderEasyMain(); toast('已按 SQL 结果生成 '+r.suggested.length+' 列，可继续微调','ok');
  }catch(e){ toast(e.message,'bad'); }
}
async function erSave(){
  const E=S.easy,d=E.draft; if(!d) return;
  syncEasyForm();
  try{
    await withLoading(api('/api/er/nodes/'+d.id,'PUT',{
      name:d.name,ds_id:d.ds_id,sql_text:d.sql_text,
      meta_columns:d.meta_columns,header_group:d.header_group||'',
      max_rows:d.max_rows,remark:d.remark||''}),'保存中…');
    await erReloadTree(null);
    toast('报表已保存','ok');
  }catch(e){ toast(e.message,'bad'); }
}
function bindEasyMain(){
  const E=S.easy,d=E.draft;
  ['#erSql','#erDs','#erMax','#erRemark'].forEach(sel=>{
    const el=$(sel); if(el){ el.oninput=()=>syncEasyForm(); el.onchange=()=>syncEasyForm(); }
  });
  $$('#main [data-fold]').forEach(h=>h.onclick=ev=>{
    if(ev.target.closest('#erGenCol')) return;
    syncEasyForm();
    if(h.dataset.fold==='sql') E.sqlOpen=!E.sqlOpen; else E.colOpen=!E.colOpen;
    renderEasyMain();
  });
  $('#erToggleEditor').onclick=()=>{ syncEasyForm(); E.editorOpen=!E.editorOpen; renderEasyMain(); };
  $('#erRun').onclick=erRun;
  $('#erGenCol').onclick=erGenCols;
  $('#erSave').onclick=erSave;
  $('#erExport').onclick=erExportCsv;
  const q=$('#erQ');
  if(q) q.oninput=e=>{ E.q=e.target.value; erRefreshTable(); };
  $$('#main [data-opt]').forEach(cb=>cb.onchange=e=>{
    E.optional[e.target.dataset.opt]=e.target.checked; erRefreshTable();
  });
  const cfg=$('#erCfg');
  if(cfg) cfg.onchange=e=>{
    const t=e.target, k=t.dataset.k, tr=t.closest('[data-ci]');
    if(!k||!tr) return;
    const i=Number(tr.dataset.ci), c=d.meta_columns[i]; if(!c) return;
    if(k==='hidden'||k==='optional'||k==='percent') c[k]=t.checked;
    else if(k==='width'||k==='decimals') c[k]=Number(t.value)||0;
    else c[k]=t.value;
    if(k==='optional'&&!c.optional) delete E.optional[c.name];
    if(k==='hidden'||k==='optional'||k==='text'||k==='group'||k==='kind') erRefreshTable();
  };
  if(cfg) cfg.onclick=e=>{
    const mv=e.target.closest('[data-mv]'), del=e.target.closest('[data-del]');
    if(mv){
      const i=Number(mv.closest('[data-ci]').dataset.ci), j=mv.dataset.mv==='up'?i-1:i+1;
      if(j<0||j>=d.meta_columns.length) return;
      [d.meta_columns[i],d.meta_columns[j]]=[d.meta_columns[j],d.meta_columns[i]];
      $('#erCfg').innerHTML=erColumnsHtml(); erRefreshTable();
    }
    if(del){ d.meta_columns.splice(Number(del.dataset.del),1);
      $('#erCfg').innerHTML=erColumnsHtml(); erRefreshTable(); }
  };
  bindErTable();
}
document.addEventListener('click',()=>{
  const box=document.getElementById('erCtx'); if(box) box.classList.add('hidden');
});

/* ---------------------------------------------------------------- 路由 / 启动 */
async function refreshBootstrap(){
  const r=await api('/api/bootstrap');
  S.ds=r.datasources; S.reports=r.reports; S.dashboards=r.dashboards;
  S.chartTypes=r.chart_types; window.__MAXROWS__=r.max_rows_cap;
  S.settings=r.settings||{}; S.menuMeta=r.menu_meta||[]; S.themePresets=r.theme_presets||[];
  S.reportGroups=r.collections||r.report_groups||[];
  S.user=r.user||null; S.roleTemplates=r.role_templates||[];
  S.version=r.version||''; S.lastUpgrade=r.last_upgrade||null; S.dataDir=r.data_dir||'';
  applyTheme(S.settings); applyBranding(S.settings);
  applyCanvasSize(S.settings.canvas_size);
  if(!S.wb.dsId && S.ds.length) S.wb.dsId=S.ds[0].id;
  if(!S.curDs && S.ds.length) S.curDs=S.ds[0];
  if(!S.curReport && S.reports.length) S.curReport=S.reports[0];
  if(!S.curDash && S.dashboards.length) S.curDash=S.dashboards[0];
}
function switchView(v){
  const u=S.user||{};
  const isAdmin=u.role==='admin';
  const menus=u.menus||[];
  let target=v, initialTab=null;
  if(v==='logs'){ target='settings'; initialTab='logs'; }   // 查询日志并入设置页
  const allowed=isAdmin ? (S.menuMeta||[]).map(m=>m.key).concat(['settings']) : menus;
  const permitted=allowed.includes(target);
  if(!permitted){
    S.view='denied';
    setSide('');
    setMain('<div class="empty" style="margin-top:90px"><span class="big">🔒</span>没有访问该模块的权限，请联系管理员</div>');
    renderNav(); return;
  }
  const views={easy:renderEasy, workbench:renderWorkbench, reports:renderReports,
    dashboards:renderDashboards, screen:renderScreenView, datasources:renderDatasources,
    settings:()=>renderSettings(initialTab)};
  document.body.classList.toggle('canvas-mode', target==='dashboards'||target==='screen');
  document.body.classList.toggle('easy-scope', target==='easy');
  (views[target]||renderWorkbench)();
  renderNav();
  if(target==='workbench') loadWbSchema();
}
async function boot(){
  $('#modalClose').onclick=closeModal;
  $('#modalMask').onclick=e=>{ if(e.target.id==='modalMask') closeModal(); };
  $('#drawerClose').onclick=closeDrawer;
  $('#drawerMask').onclick=closeDrawer;
  $('#btnFullscreen').onclick=()=>{
    if(S.view==='dashboards') enterPresentation('dashboards');
    else if(S.view==='screen') enterPresentation('screen');
    else if(S.screenMode) enterPresentation('screenPage');
    else if(document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(()=>{});
  };
  $('#btnSettings').onclick=()=>switchView('settings');
  $('#btnLogout').onclick=async()=>{
    try{ await api('/api/logout','POST'); }catch(e){}
    clearToken(); location.href='/';
  };

  const afterAuth=async()=>{
    $('#loginMask').classList.add('hidden');
    await refreshBootstrap();
    startTicker();
    bootView();
    applyUserChip();
  };
  const submitLogin=async()=>{
    $('#loginErr').textContent='';
    try{
      const r=await withLoading(api('/api/login','POST',
        {user:$('#loginUser').value.trim(),password:$('#loginPass').value}),'登录中…');
      setToken(r.token); S.user=r.user;
      await afterAuth();
    }catch(e){ $('#loginErr').textContent=e.message; }
  };
  $('#loginBtn').onclick=submitLogin;
  $('#loginPass').onkeydown=e=>{ if(e.key==='Enter') submitLogin(); };
  $('#loginUser').onkeydown=e=>{ if(e.key==='Enter') $('#loginPass').focus(); };

  const submitSetup=async()=>{
    $('#loginErr').textContent='';
    const p=$('#setupPass').value;
    if(p!==$('#setupPass2').value){ $('#loginErr').textContent='两次输入的密码不一致'; return; }
    try{
      const r=await withLoading(api('/api/setup','POST',
        {user:$('#setupUser').value.trim(),name:$('#setupName').value.trim(),password:p}),'正在初始化…');
      setToken(r.token); S.user=r.user;
      await afterAuth();
      toast('初始化完成，已创建管理员账号','ok');
    }catch(e){ $('#loginErr').textContent=e.message; }
  };
  $('#setupBtn').onclick=submitSetup;
  $('#setupPass2').onkeydown=e=>{ if(e.key==='Enter') submitSetup(); };

  window.addEventListener('resize',()=>{ fitCanvas(); resizeAllCharts(); });
  document.addEventListener('fullscreenchange',()=>{
    const on=!!document.fullscreenElement;
    if(on){
      const play=S.previewFull || S.screenMode || S.view==='dashboards';
      document.body.classList.toggle('presentation',play);
    } else {
      document.body.classList.remove('presentation');
      if(S.previewFull){          // 退出全屏后回到来源视图
        const from=S.previewFrom;
        S.previewFull=false; S.previewFrom=null;
        document.body.classList.remove('immersive');
        if(from==='screen') renderScreenView(); else renderDashboards();
      }
    }
    setTimeout(()=>{ fitCanvas(); resizeAllCharts(); },120);
  });
  const q=new URLSearchParams(location.search);
  const mode=q.get('mode'), id=Number(q.get('id')), rid=Number(q.get('report'));
  S.screenMode=mode==='screen'; S.viewMode=mode==='view';

  try{
    const st=await api('/api/setup_state');
    if(st.setup_required && st.auth){ showLogin('setup'); return; }
  }catch(e){ toast('无法连接服务：'+e.message,'bad'); return; }

  try{ await refreshBootstrap(); }
  catch(e){
    if(/登录|会话/.test(e.message)) return;   // api() 已弹出登录页
    toast('初始化失败：'+e.message,'bad'); return;
  }
  $('#loginMask').classList.add('hidden');
  startTicker();
  bootView();
  applyUserChip();

  function bootView(){
    if(S.screenMode){
      S.curDash=S.dashboards.find(d=>d.id===id)||S.dashboards[0];
      if(S.curDash) renderScreen(); else setMain('<div class="empty">大屏不存在</div>');
    } else if(S.viewMode){
      let p={}; try{ p=JSON.parse(q.get('p')||'{}'); }catch(e){}
      renderViewPage(rid,p);
    } else {
      const v=q.get('view');
      const menuKeys=(S.menuMeta||[]).map(m=>m.key);
      const allowed=menuKeys.concat(['settings']);
      const home=(S.settings||{}).home_view||'workbench';
      const fallback=allowed.includes(home)?home:(menuKeys[0]||'workbench');
      switchView(allowed.includes(v)?v:fallback);
    }
  }
}
document.addEventListener('DOMContentLoaded',boot);
})();
