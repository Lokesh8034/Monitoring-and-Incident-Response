// ── State ────────────────────────────────────────────────────────────────────
const state = { alerts: [], incidents: [], audit: [], metrics: null, thresholds: {} };
const MAX_POINTS = 30;
const labels = [], cpuData = [], memData = [], diskData = [], netUpData = [], netDnData = [];

// ── Clock ─────────────────────────────────────────────────────────────────────
setInterval(() => {
  document.getElementById('clock').textContent = new Date().toLocaleTimeString();
}, 1000);

// ── Nav ───────────────────────────────────────────────────────────────────────
function showPage(id, btn) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  document.getElementById('page-' + id).classList.add('active');
  if (btn) btn.classList.add('active');
  else document.querySelectorAll('.nav-tab').forEach(t => {
    if (t.textContent.toLowerCase().includes(id.slice(0,4))) t.classList.add('active');
  });
}

// ── Chart factory ─────────────────────────────────────────────────────────────
function mkChart(id, datasets, opts = {}) {
  const ctx = document.getElementById(id);
  if (!ctx) return null;
  return new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { labels: { color: '#94a3b8', font: { size: 11 }, boxWidth: 12 } },
        tooltip: { backgroundColor: '#111d35', borderColor: '#1e2d4a', borderWidth: 1,
          titleColor: '#e2e8f0', bodyColor: '#94a3b8', padding: 10 } },
      scales: {
        x: { ticks: { color: '#475569', font: { size: 10 }, maxTicksLimit: 8 },
          grid: { color: 'rgba(30,45,74,.4)' } },
        y: { min: 0, max: opts.max || 100,
          ticks: { color: '#475569', font: { size: 10 },
            callback: v => v + (opts.unit || '%') },
          grid: { color: 'rgba(30,45,74,.4)' } }
      }
    }
  });
}

function ds(label, color, data) {
  return { label, data, borderColor: color, backgroundColor: color + '22',
    borderWidth: 2, pointRadius: 2, pointHoverRadius: 5, fill: true, tension: 0.4 };
}

// ── Charts ───────────────────────────────────────────────────────────────────
const charts = {};
window.addEventListener('DOMContentLoaded', () => {
  charts.overview = mkChart('chart-overview',
    [ds('CPU %','#3b82f6', cpuData), ds('Memory %','#6366f1', memData)]);
  charts.cpu  = mkChart('chart-cpu',  [ds('CPU %','#3b82f6', cpuData)]);
  charts.mem  = mkChart('chart-mem',  [ds('Memory %','#6366f1', memData)]);
  charts.disk = mkChart('chart-disk', [ds('Disk %','#f59e0b', diskData)]);
  charts.net  = mkChart('chart-net',  [ds('Upload MB/s','#10b981', netUpData), ds('Download MB/s','#6366f1', netDnData)], { max: 10, unit: '' });
  charts.net2 = mkChart('chart-net2', [ds('Upload MB/s','#10b981', netUpData), ds('Download MB/s','#6366f1', netDnData)], { max: 10, unit: '' });
  charts.alertsHist = new Chart(document.getElementById('chart-alerts-hist'), {
    type: 'bar',
    data: { labels: ['CPU','Memory','Disk','Network'], datasets: [{ data: [0,0,0,0],
      backgroundColor: ['#3b82f622','#6366f122','#f59e0b22','#10b98122'],
      borderColor:     ['#3b82f6', '#6366f1', '#f59e0b', '#10b981'], borderWidth: 2,
      borderRadius: 4 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { ticks: { color:'#64748b', font:{size:10} }, grid:{display:false} },
        y: { ticks: { color:'#64748b', font:{size:10} }, grid:{color:'rgba(30,45,74,.4)'} } } }
  });
  loadThresholds(); loadSysInfo();
});

function pushPoint(t, cpu, mem, disk, up, dn) {
  if (labels.length >= MAX_POINTS) {
    labels.shift(); cpuData.shift(); memData.shift();
    diskData.shift(); netUpData.shift(); netDnData.shift();
  }
  labels.push(t); cpuData.push(cpu); memData.push(mem);
  diskData.push(disk); netUpData.push(up); netDnData.push(dn);
  Object.values(charts).forEach(c => { if (c && c.update) c.update('none'); });
}

// ── Gauges ───────────────────────────────────────────────────────────────────
function setGauge(fillId, valId, pct) {
  const circ = 276.46;
  const fill = document.getElementById(fillId);
  const val  = document.getElementById(valId);
  if (!fill || !val) return;
  fill.style.strokeDashoffset = circ - (circ * Math.min(pct, 100) / 100);
  fill.style.stroke = pct >= 85 ? 'var(--red)' : pct >= 65 ? 'var(--yellow)' : undefined;
  val.textContent = pct.toFixed(1) + '%';
}

// ── Metrics Update ────────────────────────────────────────────────────────────
function applyMetrics(m) {
  state.metrics = m;
  const ts = m.time.split(' ')[1];

  // Dashboard stat cards
  set('d-cpu', m.cpu_percent.toFixed(1) + '%');
  set('d-cpu-sub', `${m.cpu_count} cores @ ${m.cpu_freq} MHz`);
  setBar('d-cpu-bar', m.cpu_percent);
  set('d-mem', m.mem_percent.toFixed(1) + '%');
  set('d-mem-sub', `${m.mem_used_gb}GB / ${m.mem_total_gb}GB`);
  setBar('d-mem-bar', m.mem_percent);
  set('d-disk', m.disk_percent.toFixed(1) + '%');
  set('d-disk-sub', `${m.disk_used_gb}GB / ${m.disk_total_gb}GB`);
  setBar('d-disk-bar', m.disk_percent);
  const netMax = Math.max(m.net_sent_mb, m.net_recv_mb);
  set('d-net', `↑${m.net_sent_mb} ↓${m.net_recv_mb}`);
  set('d-net-sub', 'MB/s upload | download');
  setBar('d-net-bar', Math.min(netMax, 100));
  set('dash-refresh-ts', 'Updated ' + ts);

  // Gauges
  setGauge('g-cpu-fill','g-cpu-val', m.cpu_percent);
  setGauge('g-mem-fill','g-mem-val', m.mem_percent);
  setGauge('g-disk-fill','g-disk-val', m.disk_percent);

  // Metrics page
  set('cpu-badge', m.cpu_percent.toFixed(1)+'%');
  set('mem-badge', m.mem_percent.toFixed(1)+'%');
  set('disk-badge', m.disk_percent.toFixed(1)+'%');
  set('m-cpu-freq', m.cpu_freq + ' MHz');
  set('m-cpu-cores', m.cpu_count);
  set('m-mem-total', m.mem_total_gb + ' GB');
  set('m-mem-used',  m.mem_used_gb  + ' GB');
  set('m-mem-avail', m.mem_available_gb + ' GB');
  set('m-mem-cached', m.mem_cached_gb + ' GB');
  set('m-disk-total', m.disk_total_gb + ' GB');
  set('m-disk-used',  m.disk_used_gb  + ' GB');
  set('m-disk-free',  m.disk_free_gb  + ' GB');
  set('m-net-sent',  m.net_total_sent_gb + ' GB');
  set('m-net-recv',  m.net_total_recv_gb + ' GB');
  set('m-net-psent', m.net_packets_sent.toLocaleString());
  set('m-net-precv', m.net_packets_recv.toLocaleString());

  // Network page
  set('nn-up', m.net_sent_mb + ' MB/s');
  set('nn-dn', m.net_recv_mb + ' MB/s');
  set('nn-tsent', m.net_total_sent_gb + ' GB');
  set('nn-trecv', m.net_total_recv_gb + ' GB');
  set('nn-ps', m.net_packets_sent.toLocaleString());
  set('nn-pr', m.net_packets_recv.toLocaleString());
  set('nn-ei', '0'); set('nn-eo', '0');

  // Per-core grid
  const cg = document.getElementById('core-grid');
  if (cg && m.cpu_cores) {
    cg.innerHTML = m.cpu_cores.map((v,i) => `
      <div class="core-item">
        <div class="core-label">Core ${i}</div>
        <div style="display:flex;justify-content:space-between;font-size:.7rem;margin-bottom:3px">
          <span style="font-family:var(--mono)">${v.toFixed(1)}%</span>
          <span style="color:${v>80?'var(--red)':v>60?'var(--yellow)':'var(--green)'}">${v>80?'HIGH':v>60?'MED':'OK'}</span>
        </div>
        <div class="core-bar"><div class="core-fill" style="width:${v}%;background:${v>80?'var(--red)':v>60?'var(--yellow)':'var(--accent)'}"></div></div>
      </div>`).join('');
  }

  // Partitions
  const pl = document.getElementById('partitions-list');
  if (pl && m.partitions) {
    pl.innerHTML = m.partitions.map(p => `
      <div class="partition-item">
        <div class="part-header">
          <span><strong>${p.device}</strong> <span style="color:var(--muted);font-size:.68rem">(${p.fstype})</span></span>
          <span>${p.percent}%</span>
        </div>
        <div class="part-bar"><div class="part-fill" style="width:${p.percent}%;background:${p.percent>90?'var(--red)':p.percent>75?'var(--yellow)':'var(--accent)'}"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:.68rem;color:var(--muted);margin-top:4px">
          <span>Used: ${p.used_gb}GB</span><span>Free: ${p.free_gb}GB</span><span>Total: ${p.total_gb}GB</span>
        </div>
      </div>`).join('');
  }

  // Processes
  const pt = document.getElementById('proc-table');
  if (pt && m.processes) {
    pt.innerHTML = m.processes.map(p => `
      <tr>
        <td style="font-family:var(--mono);color:var(--muted)">${p.pid}</td>
        <td style="font-weight:500">${p.name}</td>
        <td style="font-family:var(--mono);color:${p.cpu>50?'var(--red)':p.cpu>20?'var(--yellow)':'var(--text)'}">${p.cpu}%</td>
        <td style="width:120px"><div class="proc-bar"><div class="proc-bar-fill" style="width:${Math.min(p.cpu,100)}%"></div></div></td>
        <td style="font-family:var(--mono)">${p.mem}%</td>
        <td><span class="badge badge-${p.status==='running'?'ok':'info'}">${p.status}</span></td>
      </tr>`).join('');
  }

  pushPoint(ts, m.cpu_percent, m.mem_percent, m.disk_percent, m.net_sent_mb, m.net_recv_mb);
}

// ── Alerts ────────────────────────────────────────────────────────────────────
function renderAlerts() {
  const filter = document.getElementById('alert-filter')?.value || 'all';
  let list = state.alerts;
  if (filter === 'active')    list = list.filter(a => a.status === 'active');
  else if (filter === 'critical') list = list.filter(a => a.severity === 'critical');
  else if (filter === 'warning')  list = list.filter(a => a.severity === 'warning');
  else if (filter === 'dismissed')list = list.filter(a => a.status === 'dismissed');

  const al = document.getElementById('alerts-list');
  if (!al) return;
  if (!list.length) { al.innerHTML = '<div class="empty"><div class="empty-icon">✅</div><div class="empty-text">No alerts match filter</div></div>'; }
  else al.innerHTML = list.map(a => `
    <div class="alert-item ${a.severity} ${a.status}">
      <div class="alert-icon">${a.severity==='critical'?'🔴':a.severity==='warning'?'🟡':'🔵'}</div>
      <div class="alert-content">
        <div class="alert-title">${a.message}</div>
        <div class="alert-meta">
          <span class="alert-value">Value: <strong>${a.value}</strong> | Threshold: <strong>${a.threshold}</strong></span>
          &nbsp;·&nbsp; Category: <strong>${a.category}</strong> &nbsp;·&nbsp; ${a.time}
        </div>
        <div style="margin-top:6px;font-size:.72rem;color:var(--muted)">
          Exceeded threshold by <strong style="color:var(--red)">${(a.value-a.threshold).toFixed(2)}</strong>
          &nbsp;·&nbsp; Status: <span class="badge badge-${a.status==='active'?'critical':'ok'}">${a.status}</span>
        </div>
      </div>
      ${a.status==='active'?`<button class="btn btn-success btn-sm" onclick="dismissAlert('${a.id}')">Dismiss</button>`:''}
    </div>`).join('');

  // Stats
  set('at-total', state.alerts.length);
  set('at-crit',  state.alerts.filter(a=>a.severity==='critical').length);
  set('at-warn',  state.alerts.filter(a=>a.severity==='warning').length);
  set('at-dis',   state.alerts.filter(a=>a.status==='dismissed').length);

  // Mini alert hist chart
  const cats = { CPU:0, Memory:0, Disk:0, Network:0 };
  state.alerts.forEach(a => { if (cats[a.category] !== undefined) cats[a.category]++; });
  if (charts.alertsHist) {
    charts.alertsHist.data.datasets[0].data = Object.values(cats);
    charts.alertsHist.update('none');
  }

  // Dashboard preview
  const da = document.getElementById('dash-alerts');
  if (da) {
    const active = state.alerts.filter(a=>a.status==='active').slice(0,3);
    const badge = document.getElementById('alert-badge');
    if (badge) { badge.textContent = active.length + ' Active'; badge.style.display = active.length ? '' : 'none'; }
    da.innerHTML = active.length
      ? active.map(a => `<div class="alert-item ${a.severity}" style="margin-bottom:8px">
          <div class="alert-icon">${a.severity==='critical'?'🔴':'🟡'}</div>
          <div class="alert-content">
            <div class="alert-title">${a.message}</div>
            <div class="alert-meta">${a.category} · ${a.time}</div>
          </div></div>`).join('')
      : '<div class="empty"><div class="empty-icon">✅</div><div class="empty-text">No active alerts</div></div>';
  }
}

function dismissAlert(id) {
  fetch(`/api/alerts/${id}/dismiss`, { method:'POST' })
    .then(r => r.json()).then(() => {
      const a = state.alerts.find(x=>x.id===id);
      if (a) a.status = 'dismissed';
      renderAlerts();
      showToast('Alert dismissed', '', 'success');
    });
}

function dismissAll() {
  const active = state.alerts.filter(a=>a.status==='active');
  Promise.all(active.map(a => fetch(`/api/alerts/${a.id}/dismiss`,{method:'POST'})))
    .then(() => { active.forEach(a=>a.status='dismissed'); renderAlerts(); showToast('All alerts dismissed','','success'); });
}

// ── Incidents ─────────────────────────────────────────────────────────────────
function renderIncidents() {
  const filter = document.getElementById('inc-filter')?.value || 'all';
  let list = state.incidents;
  if (filter !== 'all') list = list.filter(i=>i.status===filter);

  const el = document.getElementById('incidents-list');
  if (!el) return;
  if (!list.length) { el.innerHTML='<div class="empty"><div class="empty-icon">🟢</div><div class="empty-text">No incidents found</div></div>'; }
  else el.innerHTML = list.map(inc => `
    <div class="incident-card ${inc.status}">
      <div class="inc-header">
        <span class="badge badge-${inc.severity}">${inc.severity}</span>
        <span class="badge badge-${inc.status}">${inc.status.replace('_',' ')}</span>
        <div class="inc-title">${inc.title}</div>
        <span class="badge badge-info">${inc.category}</span>
      </div>
      <div class="inc-meta">Created: ${inc.created_at} &nbsp;·&nbsp; Updated: ${inc.updated_at}</div>
      <div class="inc-desc">${inc.description || 'No description provided.'}</div>
      <div class="timeline">
        ${inc.timeline.slice().reverse().map(t=>`
          <div class="tl-item">
            <div class="tl-time">${t.time} — <em>${t.by}</em></div>
            <div>${t.action}</div>
          </div>`).join('')}
      </div>
      <div class="inc-actions" style="margin-top:12px">
        ${inc.status!=='resolved'?`<button class="btn btn-primary btn-sm" onclick="openUpdate('${inc.id}','${inc.status}')">✏️ Update</button>`:''}
        <button class="btn btn-danger btn-sm" onclick="deleteIncident('${inc.id}')">🗑 Delete</button>
      </div>
    </div>`).join('');

  set('it-total', state.incidents.length);
  set('it-open',  state.incidents.filter(i=>i.status==='open').length);
  set('it-prog',  state.incidents.filter(i=>i.status==='in_progress').length);
  set('it-res',   state.incidents.filter(i=>i.status==='resolved').length);

  // Dashboard preview
  const di = document.getElementById('dash-incidents');
  if (di) {
    const open = state.incidents.filter(i=>i.status!=='resolved').slice(0,3);
    di.innerHTML = open.length
      ? open.map(i=>`<div class="incident-card ${i.status}" style="margin-bottom:8px">
          <div class="inc-header"><span class="badge badge-${i.severity}">${i.severity}</span>
          <div class="inc-title">${i.title}</div></div>
          <div class="inc-meta">${i.status} · ${i.created_at}</div></div>`).join('')
      : '<div class="empty"><div class="empty-icon">🟢</div><div class="empty-text">No open incidents</div></div>';
  }
}

function openCreateIncident() {
  document.getElementById('inc-title').value = '';
  document.getElementById('inc-desc').value = '';
  document.getElementById('modal-create').classList.add('open');
}

function submitIncident() {
  const title = document.getElementById('inc-title').value.trim();
  if (!title) { showToast('Title required','','warning'); return; }
  fetch('/api/incidents', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({
      title, severity: document.getElementById('inc-severity').value,
      category: document.getElementById('inc-category').value,
      description: document.getElementById('inc-desc').value
    })
  }).then(r=>r.json()).then(inc=>{
    state.incidents.unshift(inc);
    renderIncidents();
    document.getElementById('modal-create').classList.remove('open');
    showToast('Incident created', inc.title, 'success');
  });
}

function openUpdate(id, status) {
  document.getElementById('upd-id').value = id;
  document.getElementById('upd-status').value = status;
  document.getElementById('upd-note').value = '';
  document.getElementById('modal-update').classList.add('open');
}

function submitUpdate() {
  const id = document.getElementById('upd-id').value;
  fetch(`/api/incidents/${id}`, {
    method:'PATCH', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({
      status: document.getElementById('upd-status').value,
      note: document.getElementById('upd-note').value
    })
  }).then(r=>r.json()).then(inc=>{
    const idx = state.incidents.findIndex(i=>i.id===id);
    if (idx>=0) state.incidents[idx] = inc;
    renderIncidents();
    document.getElementById('modal-update').classList.remove('open');
    showToast('Incident updated', inc.status, 'success');
  });
}

function deleteIncident(id) {
  if (!confirm('Delete this incident?')) return;
  fetch(`/api/incidents/${id}`, { method:'DELETE' }).then(()=>{
    state.incidents = state.incidents.filter(i=>i.id!==id);
    renderIncidents();
    showToast('Incident deleted','','info');
  });
}

// ── Audit ─────────────────────────────────────────────────────────────────────
function renderAudit() {
  const tb = document.getElementById('audit-table');
  if (!tb) return;
  tb.innerHTML = state.audit.slice(0, 100).map(a => `
    <tr>
      <td style="font-family:var(--mono);font-size:.72rem;color:var(--muted)">${a.time}</td>
      <td class="audit-level-${a.level}" style="font-weight:600;font-size:.8rem">${a.action}</td>
      <td style="font-size:.78rem;color:var(--muted)">${a.detail}</td>
      <td><span class="badge badge-${a.level==='alert'?'critical':a.level==='incident'?'warning':'info'}">${a.level}</span></td>
    </tr>`).join('');
}

function clearAudit() { state.audit = []; renderAudit(); }

// ── Settings ─────────────────────────────────────────────────────────────────
function loadThresholds() {
  fetch('/api/thresholds').then(r=>r.json()).then(t=>{
    state.thresholds = t;
    document.getElementById('th-cpu').value  = t.cpu;
    document.getElementById('th-mem').value  = t.memory;
    document.getElementById('th-disk').value = t.disk;
    document.getElementById('th-net').value  = t.net_mb;
  });
}

function saveThresholds() {
  fetch('/api/thresholds', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({
      cpu:    parseFloat(document.getElementById('th-cpu').value),
      memory: parseFloat(document.getElementById('th-mem').value),
      disk:   parseFloat(document.getElementById('th-disk').value),
      net_mb: parseFloat(document.getElementById('th-net').value)
    })
  }).then(r=>r.json()).then(t=>{ state.thresholds=t; showToast('Thresholds saved','','success'); });
}

function loadSysInfo() {
  fetch('/api/system').then(r=>r.json()).then(s=>{
    const el = document.getElementById('sys-info-list');
    if (!el) return;
    el.innerHTML = Object.entries({
      'Operating System': s.os, 'Hostname': s.hostname, 'Architecture': s.arch,
      'CPU Cores (Physical)': s.cpu_count, 'CPU Cores (Logical)': s.cpu_count_logical,
      'Total RAM': s.mem_total_gb + ' GB', 'Total Disk': s.disk_total_gb + ' GB',
      'Boot Time': s.boot_time, 'Python Version': s.python
    }).map(([k,v])=>`<div class="metric-row"><span class="metric-key">${k}</span><span class="metric-val">${v}</span></div>`).join('');
  });
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function showToast(title, msg, type='info') {
  const icons = { critical:'🔴', warning:'🟡', success:'✅', info:'🔵' };
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = `<div class="toast-icon">${icons[type]||'ℹ️'}</div>
    <div class="toast-body"><div class="toast-title">${title}</div>${msg?`<div class="toast-msg">${msg}</div>`:''}</div>`;
  document.getElementById('toast-container').prepend(t);
  setTimeout(()=>t.remove(), 4500);
}

// ── Modal close ───────────────────────────────────────────────────────────────
function closeModal(e) { if (e.target.classList.contains('modal-overlay')) e.target.classList.remove('open'); }

// ── Helpers ───────────────────────────────────────────────────────────────────
function set(id, val) { const el=document.getElementById(id); if(el) el.textContent=val; }
function setBar(id, pct) { const el=document.getElementById(id); if(el) el.style.width=Math.min(pct,100)+'%'; }

// ── WebSocket ─────────────────────────────────────────────────────────────────
const socket = io();

socket.on('connect', () => {
  document.getElementById('conn-dot').style.background = 'var(--green)';
  document.getElementById('conn-dot').style.boxShadow = '0 0 8px var(--green)';
  set('conn-label','LIVE');
  showToast('Connected','Real-time monitoring active','success');
  // Load initial data
  fetch('/api/alerts').then(r=>r.json()).then(d=>{ state.alerts=d; renderAlerts(); });
  fetch('/api/incidents').then(r=>r.json()).then(d=>{ state.incidents=d; renderIncidents(); });
  fetch('/api/audit').then(r=>r.json()).then(d=>{ state.audit=d; renderAudit(); });
});

socket.on('disconnect', () => {
  document.getElementById('conn-dot').style.background = 'var(--red)';
  set('conn-label','OFFLINE');
});

socket.on('metrics_update', m => applyMetrics(m));

socket.on('new_alert', a => {
  state.alerts.unshift(a);
  renderAlerts();
  showToast(a.message, `${a.category}: ${a.value} (threshold: ${a.threshold})`, a.severity);
});

socket.on('alert_update', a => {
  const idx = state.alerts.findIndex(x=>x.id===a.id);
  if (idx>=0) state.alerts[idx]=a;
  renderAlerts();
});

socket.on('incident_update', inc => {
  const idx = state.incidents.findIndex(i=>i.id===inc.id);
  if (idx>=0) state.incidents[idx]=inc; else state.incidents.unshift(inc);
  renderIncidents();
});

socket.on('incident_deleted', ({id}) => {
  state.incidents = state.incidents.filter(i=>i.id!==id);
  renderIncidents();
});

socket.on('audit_update', a => {
  state.audit.unshift(a);
  renderAudit();
});
