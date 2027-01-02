/**
 * mobileWebApp.ts (ZAGO15 #15)
 * Self-contained responsive PWA served strictly at `/mobile` & `/mobile/manifest.webmanifest`
 * behind `isDirectLanRequest()` (loopback + RFC1918 LAN ONLY; rejects tunnel/proxy headers).
 */

export const MOBILE_WEB_MANIFEST = JSON.stringify({
  name: 'Zago Care Mobile Manager',
  short_name: 'Zago Mobile',
  display: 'standalone',
  start_url: '/mobile',
  background_color: '#0f172a',
  theme_color: '#2563eb',
  description: 'Ứng dụng quản lý Zago Care nội bộ qua mạng LAN có xác thực và phân quyền RBAC.',
}, null, 2);

export function renderMobileWebAppHtml(): string {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="theme-color" content="#2563eb" />
  <link rel="manifest" href="/mobile/manifest.webmanifest" />
  <title>Zago Care — Quản lý từ xa (LAN)</title>
  <style>
    :root { --bg:#0f172a; --card:#1e293b; --border:#334155; --text:#f8fafc; --muted:#94a3b8; --blue:#3b82f6; --green:#10b981; --amber:#f59e0b; --red:#ef4444; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:var(--bg); color:var(--text); }
    .wrap { max-width:640px; margin:0 auto; padding:16px; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:14px; margin-bottom:12px; }
    h1 { font-size:18px; margin:0 0 4px; }
    p.sub { margin:0; font-size:12px; color:var(--muted); }
    input, button { width:100%; border-radius:10px; border:1px solid var(--border); padding:10px 12px; font-size:14px; }
    input { background:#0b1220; color:var(--text); margin-bottom:10px; }
    button { background:var(--blue); color:#fff; border:none; font-weight:600; cursor:pointer; }
    button.ghost { background:transparent; border:1px solid var(--border); color:var(--text); }
    .grid { display:grid; grid-template-columns:repeat(2,1fr); gap:10px; margin:12px 0; }
    .kpi { background:#0b1220; border:1px solid var(--border); border-radius:12px; padding:10px; }
    .kpi .l { font-size:11px; color:var(--muted); }
    .kpi .v { font-size:20px; font-weight:700; margin-top:2px; }
    .tabs { display:flex; gap:6px; overflow-x:auto; margin:10px 0; }
    .tab { width:auto; white-space:nowrap; padding:7px 12px; font-size:12px; background:var(--card); border:1px solid var(--border); }
    .tab.active { background:var(--blue); border-color:var(--blue); }
    .row { border-top:1px solid var(--border); padding:8px 0; font-size:13px; display:flex; justify-content:space-between; gap:8px; }
    .row:first-child { border-top:none; }
    .badge { font-size:10px; padding:2px 7px; border-radius:99px; background:#334155; }
    .ok { color:var(--green); } .warn { color:var(--amber); } .err { color:var(--red); }
    .hidden { display:none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="loginBox" class="card">
      <h1>Zago Care Mobile Manager</h1>
      <p class="sub" style="margin-bottom:12px">Chỉ truy cập trong mạng nội bộ LAN · Bảo vệ bằng JWT & RBAC</p>
      <input id="u" placeholder="Tên đăng nhập" autocomplete="username" />
      <input id="p" type="password" placeholder="Mật khẩu" autocomplete="current-password" />
      <button onclick="doLogin()">Đăng nhập</button>
      <p id="loginErr" class="err" style="font-size:12px;margin-top:8px"></p>
    </div>

    <div id="appBox" class="hidden">
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div>
          <h1 id="hello">Dashboard</h1>
          <p class="sub" id="roleLine"></p>
        </div>
        <button class="ghost" style="width:auto;padding:6px 10px;font-size:12px" onclick="logout()">Đăng xuất</button>
      </div>
      <div class="tabs">
        <button class="tab active" onclick="showTab('dash',this)">Tổng quan</button>
        <button class="tab" onclick="showTab('leads',this)">Khách nóng</button>
        <button class="tab" onclick="showTab('alerts',this)">Cảnh báo</button>
        <button class="tab" onclick="showTab('qa',this)">QA</button>
        <button class="tab" onclick="showTab('rev',this)">Doanh thu</button>
      </div>
      <div id="content" class="card">Đang tải...</div>
    </div>
  </div>
<script>
let token = localStorage.getItem('zago_m_token') || '';
let me = null;
async function api(path, opts={}){
  const r = await fetch('/api/v1/mobile'+path, { ...opts, headers:{ 'Content-Type':'application/json', ...(token?{Authorization:'Bearer '+token}:{}), ...(opts.headers||{}) } });
  const j = await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(j.error || ('HTTP '+r.status));
  return j;
}
async function doLogin(){
  const errEl = document.getElementById('loginErr'); errEl.textContent='';
  try {
    const j = await api('/login', { method:'POST', body:JSON.stringify({ username:u.value, password:p.value }) });
    token = j.token; me = j.user; localStorage.setItem('zago_m_token', token);
    openApp();
  } catch(e){ errEl.textContent = e.message; }
}
function logout(){ token=''; me=null; localStorage.removeItem('zago_m_token'); loginBox.classList.remove('hidden'); appBox.classList.add('hidden'); }
async function openApp(){
  loginBox.classList.add('hidden'); appBox.classList.remove('hidden');
  try {
    if(!me){ const j = await api('/me'); me = j.user; }
    hello.textContent = 'Xin chào, '+(me.display_name||me.username);
    roleLine.textContent = 'Vai trò RBAC: '+me.role.toUpperCase();
    loadTab('dash');
  } catch { logout(); }
}
function showTab(t,btn){
  document.querySelectorAll('.tab').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active'); loadTab(t);
}
async function loadTab(t){
  const box = document.getElementById('content'); box.textContent='Đang tải...';
  try {
    if(t==='dash'){
      const d = await api('/dashboard');
      const s = d.summary || {};
      box.innerHTML = '<div class="grid">'+
        '<div class="kpi"><div class="l">Online / Tổng TK</div><div class="v ok">'+(s.online||0)+'/'+(s.total||0)+'</div></div>'+
        '<div class="kpi"><div class="l">Tin / giờ</div><div class="v">'+(s.msgsLastHourTotal||0)+'</div></div>'+
        '<div class="kpi"><div class="l">Khách nóng</div><div class="v warn">'+(s.hotLeadsCount||0)+'</div></div>'+
        '<div class="kpi"><div class="l">Cảnh báo TK</div><div class="v err">'+(s.critical||0)+'</div></div>'+
      '</div>' + (d.accounts||[]).map(a=>'<div class="row"><span>'+a.name+' <span class="badge">'+a.channel+'</span></span><span class="'+(a.connected?'ok':'err')+'">'+(a.connected?a.healthScore+'/100':'Offline')+'</span></div>').join('');
    } else if(t==='leads'){
      const d = await api('/leads');
      box.innerHTML = (d.leads||[]).length ? d.leads.map(l=>'<div class="row"><span><b>'+l.display_name+'</b><br><span class="sub">'+(l.intent_summary||'')+'</span></span><span class="badge">'+l.tier+' '+l.score+'</span></div>').join('') : 'Chưa có khách nóng.';
    } else if(t==='alerts'){
      const d = await api('/alerts');
      box.innerHTML = (d.alerts||[]).length ? d.alerts.map(a=>'<div class="row"><span>'+a.message+'</span><span class="badge">'+a.channel+'</span></div>').join('') : 'Không có cảnh báo.';
    } else if(t==='qa'){
      const d = await api('/qa');
      box.innerHTML = (d.reports||[]).length ? d.reports.map(r=>'<div class="row"><span><b>'+r.staff_name+'</b><br><span class="sub">'+r.summary+'</span></span><span class="badge">'+r.qa_score+'/100</span></div>').join('') : 'Chưa có báo cáo QA.';
    } else if(t==='rev'){
      const d = await api('/revenue');
      box.innerHTML = (d.campaigns||[]).length ? d.campaigns.map(c=>'<div class="row"><span><b>'+c.name+'</b><br><span class="sub">'+c.orderCount+' đơn</span></span><span class="ok">'+Number(c.revenueVnd||0).toLocaleString('vi-VN')+'đ</span></div>').join('') : 'Chưa có dữ liệu doanh thu.';
    }
  } catch(e){ box.innerHTML = '<p class="err">Không truy cập được: '+e.message+'</p>'; }
}
if(token) openApp();
</script>
</body>
</html>`;
}
