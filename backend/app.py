import eventlet
eventlet.monkey_patch()

from flask import Flask, jsonify, request, render_template
from flask_socketio import SocketIO
from flask_cors import CORS
import psutil, threading, time, datetime, uuid, platform, json

app = Flask(__name__, template_folder='templates', static_folder='static')
app.config['SECRET_KEY'] = 'mir-secret-key-2026'
CORS(app)
socketio = SocketIO(app, cors_allowed_origins="*", async_mode='eventlet')

# ─── In-Memory Stores ────────────────────────────────────────────────────────
incidents = []
alerts    = []
audit_log = []

THRESHOLDS = {
    "cpu":    85.0,
    "memory": 80.0,
    "disk":   90.0,
    "net_mb": 100.0   # MB/s — flag if interface sends >100MB/s
}

_prev_net = psutil.net_io_counters()
_prev_net_time = time.time()

# ─── Helpers ─────────────────────────────────────────────────────────────────
def ts():
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

def add_audit(action, detail, level="info"):
    entry = {"id": str(uuid.uuid4()), "time": ts(), "action": action,
             "detail": detail, "level": level}
    audit_log.insert(0, entry)
    if len(audit_log) > 200:
        audit_log.pop()
    socketio.emit("audit_update", entry)

def raise_alert(category, message, value, threshold, severity="warning"):
    # Suppress duplicates — only raise if last alert for same category was >30s ago
    now_dt = datetime.datetime.now()
    for a in alerts[:5]:
        if a["category"] == category:
            try:
                last = datetime.datetime.strptime(a["time"], "%Y-%m-%d %H:%M:%S")
                if (now_dt - last).total_seconds() < 30:
                    return
            except Exception:
                pass
    alert = {
        "id":        str(uuid.uuid4()),
        "time":      ts(),
        "category":  category,
        "message":   message,
        "value":     round(value, 2),
        "threshold": threshold,
        "severity":  severity,
        "status":    "active"
    }
    alerts.insert(0, alert)
    if len(alerts) > 100:
        alerts.pop()
    add_audit("ALERT RAISED", f"{message} (value={round(value,2)}, threshold={threshold})", "alert")
    socketio.emit("new_alert", alert)

# ─── Metrics Collection ───────────────────────────────────────────────────────
def collect_metrics():
    global _prev_net, _prev_net_time
    cpu    = psutil.cpu_percent(interval=None)
    mem    = psutil.virtual_memory()
    disk   = psutil.disk_usage('/')
    cur_net  = psutil.net_io_counters()
    now_t    = time.time()
    elapsed  = max(now_t - _prev_net_time, 0.001)
    bytes_sent_s = (cur_net.bytes_sent - _prev_net.bytes_sent) / elapsed
    bytes_recv_s = (cur_net.bytes_recv - _prev_net.bytes_recv) / elapsed
    _prev_net      = cur_net
    _prev_net_time = now_t

    # Per-core CPU
    per_core = psutil.cpu_percent(percpu=True)

    # Top processes
    procs = []
    for p in sorted(psutil.process_iter(['pid','name','cpu_percent','memory_percent','status']),
                    key=lambda x: x.info['cpu_percent'] or 0, reverse=True)[:8]:
        procs.append({
            "pid":    p.info['pid'],
            "name":   p.info['name'][:24],
            "cpu":    round(p.info['cpu_percent'] or 0, 1),
            "mem":    round(p.info['memory_percent'] or 0, 2),
            "status": p.info['status']
        })

    # Disk partitions
    partitions = []
    for part in psutil.disk_partitions(all=False):
        try:
            usage = psutil.disk_usage(part.mountpoint)
            partitions.append({
                "device": part.device,
                "mountpoint": part.mountpoint,
                "fstype": part.fstype,
                "total_gb": round(usage.total / 1e9, 2),
                "used_gb":  round(usage.used  / 1e9, 2),
                "free_gb":  round(usage.free  / 1e9, 2),
                "percent":  usage.percent
            })
        except Exception:
            pass

    metrics = {
        "time":            ts(),
        "cpu_percent":     cpu,
        "cpu_cores":       per_core,
        "cpu_count":       psutil.cpu_count(),
        "cpu_freq":        round(psutil.cpu_freq().current, 1) if psutil.cpu_freq() else 0,
        "mem_percent":     mem.percent,
        "mem_total_gb":    round(mem.total    / 1e9, 2),
        "mem_used_gb":     round(mem.used     / 1e9, 2),
        "mem_available_gb":round(mem.available/ 1e9, 2),
        "mem_cached_gb":   round(getattr(mem,'cached',0)/ 1e9, 2),
        "disk_percent":    disk.percent,
        "disk_total_gb":   round(disk.total / 1e9, 2),
        "disk_used_gb":    round(disk.used  / 1e9, 2),
        "disk_free_gb":    round(disk.free  / 1e9, 2),
        "partitions":      partitions,
        "net_sent_mb":     round(bytes_sent_s / 1e6, 3),
        "net_recv_mb":     round(bytes_recv_s / 1e6, 3),
        "net_total_sent_gb": round(cur_net.bytes_sent / 1e9, 3),
        "net_total_recv_gb": round(cur_net.bytes_recv / 1e9, 3),
        "net_packets_sent":  cur_net.packets_sent,
        "net_packets_recv":  cur_net.packets_recv,
        "processes":       procs,
        "system": {
            "os":       platform.system() + " " + platform.release(),
            "hostname": platform.node(),
            "arch":     platform.machine(),
            "python":   platform.python_version(),
            "boot_time": datetime.datetime.fromtimestamp(
                psutil.boot_time()).strftime("%Y-%m-%d %H:%M:%S")
        }
    }

    # Check thresholds
    if cpu >= THRESHOLDS["cpu"]:
        raise_alert("CPU", f"CPU usage critical: {round(cpu,1)}%",
                    cpu, THRESHOLDS["cpu"], "critical")
    elif cpu >= THRESHOLDS["cpu"] * 0.8:
        raise_alert("CPU", f"CPU usage high: {round(cpu,1)}%",
                    cpu, THRESHOLDS["cpu"], "warning")

    if mem.percent >= THRESHOLDS["memory"]:
        raise_alert("Memory", f"Memory usage high: {round(mem.percent,1)}%",
                    mem.percent, THRESHOLDS["memory"], "warning")

    if disk.percent >= THRESHOLDS["disk"]:
        raise_alert("Disk", f"Disk usage critical: {round(disk.percent,1)}%",
                    disk.percent, THRESHOLDS["disk"], "critical")

    net_mb = max(bytes_sent_s, bytes_recv_s) / 1e6
    if net_mb >= THRESHOLDS["net_mb"]:
        raise_alert("Network", f"High network throughput: {round(net_mb,1)} MB/s",
                    net_mb, THRESHOLDS["net_mb"], "warning")

    return metrics

# ─── Background Worker ────────────────────────────────────────────────────────
def metrics_worker():
    # Prime the CPU counter
    psutil.cpu_percent(interval=None)
    time.sleep(1)
    while True:
        try:
            m = collect_metrics()
            socketio.emit("metrics_update", m)
        except Exception as e:
            print(f"[metrics_worker] error: {e}")
        time.sleep(2)

threading.Thread(target=metrics_worker, daemon=True).start()

# ─── REST API ─────────────────────────────────────────────────────────────────
@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/alerts')
def get_alerts():
    return jsonify(alerts)

@app.route('/api/alerts/<aid>/dismiss', methods=['POST'])
def dismiss_alert(aid):
    for a in alerts:
        if a['id'] == aid:
            a['status'] = 'dismissed'
            add_audit("ALERT DISMISSED", f"Alert '{a['message']}' dismissed", "info")
            socketio.emit("alert_update", a)
            return jsonify({"ok": True})
    return jsonify({"ok": False, "error": "not found"}), 404

@app.route('/api/incidents', methods=['GET'])
def get_incidents():
    return jsonify(incidents)

@app.route('/api/incidents', methods=['POST'])
def create_incident():
    data = request.json or {}
    inc = {
        "id":          str(uuid.uuid4()),
        "title":       data.get("title", "Untitled Incident"),
        "description": data.get("description", ""),
        "severity":    data.get("severity", "medium"),
        "category":    data.get("category", "General"),
        "status":      "open",
        "created_at":  ts(),
        "updated_at":  ts(),
        "timeline":    [{"time": ts(), "action": "Incident created", "by": "operator"}],
        "tags":        data.get("tags", [])
    }
    incidents.insert(0, inc)
    add_audit("INCIDENT CREATED", f"[{inc['severity'].upper()}] {inc['title']}", "incident")
    socketio.emit("incident_update", inc)
    return jsonify(inc), 201

@app.route('/api/incidents/<iid>', methods=['PATCH'])
def update_incident(iid):
    data = request.json or {}
    for inc in incidents:
        if inc['id'] == iid:
            old_status = inc['status']
            for key in ('status', 'severity', 'description', 'title'):
                if key in data:
                    inc[key] = data[key]
            inc['updated_at'] = ts()
            note = data.get('note', '')
            action = data.get('action', f"Status changed to {inc['status']}")
            if note:
                action += f": {note}"
            inc['timeline'].append({"time": ts(), "action": action, "by": "operator"})
            add_audit("INCIDENT UPDATED", f"{inc['title']} → {inc['status']}", "incident")
            socketio.emit("incident_update", inc)
            return jsonify(inc)
    return jsonify({"error": "not found"}), 404

@app.route('/api/incidents/<iid>', methods=['DELETE'])
def delete_incident(iid):
    global incidents
    for inc in incidents:
        if inc['id'] == iid:
            incidents = [i for i in incidents if i['id'] != iid]
            add_audit("INCIDENT DELETED", f"Incident '{inc['title']}' removed", "warning")
            socketio.emit("incident_deleted", {"id": iid})
            return jsonify({"ok": True})
    return jsonify({"error": "not found"}), 404

@app.route('/api/audit')
def get_audit():
    return jsonify(audit_log)

@app.route('/api/thresholds', methods=['GET'])
def get_thresholds():
    return jsonify(THRESHOLDS)

@app.route('/api/thresholds', methods=['POST'])
def set_thresholds():
    data = request.json or {}
    for key in ('cpu','memory','disk','net_mb'):
        if key in data:
            THRESHOLDS[key] = float(data[key])
    add_audit("THRESHOLDS UPDATED", json.dumps(THRESHOLDS), "info")
    return jsonify(THRESHOLDS)

@app.route('/api/system')
def system_info():
    mem  = psutil.virtual_memory()
    disk = psutil.disk_usage('/')
    return jsonify({
        "os":        platform.system() + " " + platform.release(),
        "hostname":  platform.node(),
        "arch":      platform.machine(),
        "cpu_count": psutil.cpu_count(),
        "cpu_count_logical": psutil.cpu_count(logical=True),
        "mem_total_gb": round(mem.total / 1e9, 2),
        "disk_total_gb": round(disk.total / 1e9, 2),
        "boot_time": datetime.datetime.fromtimestamp(
            psutil.boot_time()).strftime("%Y-%m-%d %H:%M:%S"),
        "python": platform.python_version()
    })

# ─── WebSocket Events ─────────────────────────────────────────────────────────
@socketio.on('connect')
def on_connect():
    print(f"[WS] Client connected: {request.sid}")
    add_audit("CLIENT CONNECTED", f"Session {request.sid[:8]}...", "info")

@socketio.on('disconnect')
def on_disconnect():
    print(f"[WS] Client disconnected: {request.sid}")

if __name__ == '__main__':
    print("🚀 MIR System starting on http://localhost:5000")
    socketio.run(app, host='0.0.0.0', port=5000, debug=False)
