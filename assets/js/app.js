(function () {
  'use strict';

  var state = {
    data: Array.isArray(window.GPU_FALLBACK_DATA) ? window.GPU_FALLBACK_DATA.slice() : [],
    source: 'local', localUnsynced: false, cloudError: false, cloudFailureNotified: false, cls: 'all', category: 'all', query: '', vendor: '', arch: '', tdpMax: '',
    precision: 'FP16', sortKey: 'perf', sortDir: -1, compareIds: [], unlocked: false, unlockUntil: 0, editTimer: null
  };
  var colors = ['#2440C8', '#0E7C66', '#B45309', '#7C3AED', '#BE3455'];
  var modalRoot = document.getElementById('modal-root');
  var toastRoot = document.getElementById('toast-root');
  var searchTimer;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function text(value, fallback) { return value == null || value === '' ? (fallback === undefined ? '—' : fallback) : String(value); }
  function num(value) { var n = Number(value); return Number.isFinite(n) ? n : 0; }
  function fmtNum(value) { var n = num(value); return n ? n.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) : '—'; }
  function fmtTdp(value) { var n = num(value); return n ? (n >= 10000 ? fmtNum(n / 1000) + 'kW' : fmtNum(n) + ' W') : '—'; }
  function formatMetricValue(key, value, withUnit) {
    var n = num(value);
    if (key === 'tdp') return fmtTdp(n);
    var formatted = fmtNum(n);
    if (!withUnit || !n) return formatted;
    if (key === 'vram') return formatted + ' GB';
    if (key === 'bandwidth' || key === 'interconnect') return formatted + ' GB/s';
    return formatted;
  }
  function fmtPerf(value) { var n = num(value); return n ? (n >= 1000 ? (n / 1000).toFixed(2) + 'P' : n.toFixed(n >= 100 ? 0 : 1) + 'T') : '—'; }
  function getId(record) { return String(record && record.id != null ? record.id : ''); }
  function getCategory(record) { return String(record.category || record.vendorCategory || 'other').toLowerCase(); }
  function getClass(record) { return record && (record.class || record.cls || record.typeClass) || 'GPU'; }
  function field(record, key) {
    if (!record) return '';
    if (key === 'class') return getClass(record);
    if (key === 'category') return getCategory(record);
    return record[key] == null ? '' : record[key];
  }
  function metric(record, key) {
    try {
      if (window.GPUCore && typeof GPUCore.metrics === 'function') {
        var m = GPUCore.metrics(record, state.precision) || {};
        if (key === 'perf') return num(m.perf || m.tflops || m.compute);
        if (key === 'vram') return num(m.vram || m.vramGB);
        if (key === 'bandwidth') return num(m.bandwidth || m.bandwidthGBs);
        if (key === 'interconnect') return num(m.interconnect || m.interconnectGBs);
        if (key === 'tdp') return num(m.tdp || m.tdpW);
      }
    } catch (e) { /* malformed legacy field falls through to display parsing */ }
    return num(record[key]);
  }
  function perfRaw(record) {
    var value = metric(record, 'perf');
    return value || text(record[state.precision] || record.fp16, '');
  }
  function toast(message, quiet) {
    if (quiet) return;
    var node = document.createElement('div'); node.className = 'toast'; node.textContent = message; toastRoot.appendChild(node);
    setTimeout(function () { node.remove(); }, 3200);
  }
  function localStore() {
    try { return window.localStorage || null; } catch (e) { return null; }
  }
  function readLocalEdits() {
    var store = localStore();
    if (!store) return null;
    try {
      var raw = store.getItem('gpu_compare_local_edits_v1');
      var parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : null;
    } catch (e) { return null; }
  }
  function persistLocalEdits() {
    var store = localStore();
    if (!store) { toast('浏览器存储不可用，修改仅保留在当前页面'); return false; }
    try { store.setItem('gpu_compare_local_edits_v1', JSON.stringify(state.data)); state.localUnsynced = true; return true; } catch (e) { toast('本地保存失败'); return false; }
  }
  function hasUnlocked() {
    if (!state.unlocked || (state.unlockUntil && Date.now() >= state.unlockUntil)) {
      state.unlocked = false;
      return false;
    }
    return true;
  }
  function pruneCompareIds() {
    var valid = state.compareIds.filter(function (id) { return state.data.some(function (record) { return getId(record) === id; }); }).slice(0, 5);
    if (valid.length > 1) {
      var cls = getClass(state.data.find(function (record) { return getId(record) === valid[0]; }));
      valid = valid.filter(function (id) { var record = state.data.find(function (item) { return getId(item) === id; }); return record && getClass(record) === cls; });
    }
    state.compareIds = valid;
  }
  function recordsForView() {
    var options = { query: state.query, cls: state.cls, category: state.category, vendor: state.vendor, arch: state.arch, tdpMax: state.tdpMax };
    var filtered;
    if (window.GPUCore && typeof GPUCore.filterData === 'function') filtered = GPUCore.filterData(state.data, options);
    else filtered = state.data.filter(function (r) {
      var hay = Object.keys(r).map(function (k) { return String(r[k]); }).join(' ').toLowerCase();
      return (!state.query || hay.indexOf(state.query.toLowerCase()) !== -1) && (state.cls === 'all' || getClass(r) === state.cls) && (state.category === 'all' || getCategory(r) === state.category) && (!state.vendor || String(r.vendor) === state.vendor) && (!state.arch || String(r.arch) === state.arch) && (!state.tdpMax || metric(r, 'tdp') <= Number(state.tdpMax));
    });
    if (window.GPUCore && typeof GPUCore.sortData === 'function') return GPUCore.sortData(filtered, state.sortKey, state.sortDir, state.precision) || [];
    return filtered.sort(function (a, b) { var av = state.sortKey === 'name' ? String(a.name) : metric(a, state.sortKey); var bv = state.sortKey === 'name' ? String(b.name) : metric(b, state.sortKey); return (av > bv ? 1 : av < bv ? -1 : 0) * state.sortDir; });
  }
  function renderStats() {
    var all = state.data;
    document.getElementById('stat-total').textContent = all.length;
    document.getElementById('stat-gpu').textContent = all.filter(function (r) { return getClass(r) === 'GPU'; }).length;
    document.getElementById('stat-server').textContent = all.filter(function (r) { return getClass(r) === '服务器'; }).length;
    document.getElementById('stat-supernode').textContent = all.filter(function (r) { return getClass(r) === '超节点'; }).length;
    var cloud = state.source === 'cloud' || state.source === 'cloud-stale';
    document.getElementById('data-source-note').textContent = cloud ? (state.cloudError ? '数据来源：Supabase 实时数据（上次成功）' : '数据来源：Supabase 实时数据') : (state.localUnsynced ? '数据来源：本地编辑（未同步）' : '数据来源：本地兜底快照');
    document.getElementById('conn-badge').textContent = cloud ? (state.cloudError ? '云端连接异常' : '云端已连接') : (state.localUnsynced ? '本地未同步' : '本地兜底数据');
    document.getElementById('conn-badge').className = 'conn-badge ' + (cloud ? 'cloud' : 'local');
    document.querySelectorAll('[data-cls]').forEach(function (button) {
      var cls = button.dataset.cls; var count = cls === 'all' ? all.length : all.filter(function (r) { return getClass(r) === cls; }).length;
      var span = button.querySelector('span'); if (span) span.textContent = count;
      button.classList.toggle('active', state.cls === cls);
      button.setAttribute('aria-selected', state.cls === cls ? 'true' : 'false');
    });
    document.querySelectorAll('[data-cat]').forEach(function (button) { button.classList.toggle('active', state.category === button.dataset.cat); });
  }
  function updateOptions() {
    var pool = state.data.filter(function (r) { return state.cls === 'all' || getClass(r) === state.cls; });
    [['vendor-select', 'vendor', '全部厂商'], ['arch-select', 'arch', '全部架构']].forEach(function (spec) {
      var select = document.getElementById(spec[0]), values = [];
      if (window.GPUCore && typeof GPUCore.uniqueValues === 'function') values = GPUCore.uniqueValues(pool, spec[1]).map(function (value) { return String(value); });
      else pool.forEach(function (r) { var v = r[spec[1]]; if (v != null && v !== '' && values.indexOf(String(v)) < 0) values.push(String(v)); });
      values.sort(function (a, b) { return a.localeCompare(b, 'zh-CN'); });
      var current = state[spec[1]];
      select.innerHTML = '<option value="">' + esc(spec[2]) + '</option>' + values.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');
      select.value = values.indexOf(current) >= 0 ? current : ''; state[spec[1]] = select.value;
    });
  }
  function displayValue(record, key) {
    if (key === 'vram' || key === 'bandwidth' || key === 'interconnect' || key === 'tdp') return formatMetricValue(key, metric(record, key), true);
    return text(record[key]);
  }
  function row(record) {
    var id = getId(record), chosen = state.compareIds.indexOf(id) >= 0;
    return '<tr data-id="' + esc(id) + '"><td><strong>' + esc(text(record.name)) + '</strong><small><i class="vendor-dot"></i>' + esc(text(record.vendor)) + (record.year ? ' · ' + esc(record.year) : '') + '</small></td><td>' + esc(text(record.arch)) + '</td><td>' + esc(text(record.type || getClass(record))) + '</td><td>' + esc(displayValue(record, 'vram')) + '</td><td>' + esc(displayValue(record, 'bandwidth')) + '</td><td>' + esc(displayValue(record, 'interconnect')) + '</td><td>' + esc(displayValue(record, 'tdp')) + '</td><td><strong>' + esc(fmtPerf(perfRaw(record))) + '</strong><small>' + esc(state.precision) + '</small></td><td class="row-actions"><button type="button" data-action="compare" aria-label="' + (chosen ? '移除对比' : '加入对比') + '">' + (chosen ? '已选' : '对比') + '</button><button type="button" data-action="detail">详情</button>' + (state.unlocked ? '<button type="button" data-action="edit">编辑</button><button type="button" data-action="delete">删除</button>' : '') + '</td></tr>';
  }
  function card(record) {
    var id = getId(record), chosen = state.compareIds.indexOf(id) >= 0;
    return '<article class="data-card" data-id="' + esc(id) + '"><header><div><h3>' + esc(text(record.name)) + '</h3><p>' + esc(text(record.vendor)) + ' · ' + esc(text(record.arch)) + '</p></div><button type="button" data-action="compare" aria-label="' + (chosen ? '移除对比' : '加入对比') + '">' + (chosen ? '已选' : '对比') + '</button></header><dl><div><dt>形态</dt><dd>' + esc(text(record.type || getClass(record))) + '</dd></div><div><dt>显存</dt><dd>' + esc(displayValue(record, 'vram')) + '</dd></div><div><dt>带宽</dt><dd>' + esc(displayValue(record, 'bandwidth')) + '</dd></div><div><dt>算力</dt><dd>' + esc(fmtPerf(perfRaw(record))) + '</dd></div></dl><footer><button type="button" data-action="detail">查看详情</button>' + (state.unlocked ? '<button type="button" data-action="edit">编辑</button><button type="button" data-action="delete">删除</button>' : '') + '</footer></article>';
  }
  function renderList() {
    var filtered = recordsForView();
    document.getElementById('table-body').innerHTML = filtered.map(row).join('');
    document.getElementById('card-grid').innerHTML = filtered.map(card).join('');
    document.getElementById('result-count').textContent = filtered.length.toLocaleString('zh-CN') + ' 条记录';
    var notes = []; if (state.query) notes.push('搜索：' + state.query); if (state.vendor) notes.push('厂商：' + state.vendor); if (state.arch) notes.push('架构：' + state.arch); if (state.tdpMax) notes.push('TDP ≤ ' + state.tdpMax + 'W');
    document.getElementById('active-filter-note').textContent = notes.join(' · ');
    document.getElementById('empty-state').hidden = filtered.length > 0;
  }
  function updateCompareBar() {
    var tags = document.getElementById('compare-tags');
    tags.innerHTML = state.compareIds.map(function (id) { var r = state.data.find(function (x) { return getId(x) === id; }); return r ? '<span>' + esc(text(r.name)) + '<button type="button" data-remove-compare="' + esc(id) + '" aria-label="移除 ' + esc(text(r.name)) + '">×</button></span>' : ''; }).join('');
    document.getElementById('compare-bar').hidden = state.compareIds.length === 0;
  }
  function toggleCompare(record) {
    var id = getId(record), at = state.compareIds.indexOf(id);
    if (at >= 0) state.compareIds.splice(at, 1);
    else {
      if (state.compareIds.length >= 5) return toast('最多同时对比 5 条记录');
      if (state.compareIds.length && getClass(record) !== getClass(state.data.find(function (r) { return getId(r) === state.compareIds[0]; }))) return toast('只能对比相同形态的记录');
      state.compareIds.push(id);
    }
    render();
  }
  function radar(records, model) {
    var cx = 160, cy = 150, radius = 105, dims = model.dims || [], points = function (values, scale) { return values.map(function (v, i) { var a = -Math.PI / 2 + i * Math.PI * 2 / dims.length; return (cx + Math.cos(a) * radius * (scale == null ? v : scale)).toFixed(1) + ',' + (cy + Math.sin(a) * radius * (scale == null ? v : scale)).toFixed(1); }).join(' '); };
    var grid = [0.33, 0.66, 1].map(function (s) { return '<polygon points="' + points(dims.map(function () { return s; })) + '" fill="none" stroke="#D8D9DE"/>'; }).join('');
    var axes = dims.map(function (_, i) { var a = -Math.PI / 2 + i * Math.PI * 2 / dims.length; return '<line x1="' + cx + '" y1="' + cy + '" x2="' + (cx + Math.cos(a) * radius) + '" y2="' + (cy + Math.sin(a) * radius) + '" stroke="#D8D9DE"/><text x="' + (cx + Math.cos(a) * (radius + 18)) + '" y="' + (cy + Math.sin(a) * (radius + 18)) + '" text-anchor="middle">' + esc(dims[i].label) + '</text>'; }).join('');
    var polys = records.map(function (_, ri) { var vals = dims.map(function (d) { return d.values[ri] ? num(d.values[ri].normalized) : 0; }); return '<polygon points="' + points(vals) + '" fill="' + colors[ri] + '" fill-opacity=".12" stroke="' + colors[ri] + '"/><g fill="' + colors[ri] + '">' + vals.map(function (v, i) { var a = -Math.PI / 2 + i * Math.PI * 2 / dims.length; return '<circle cx="' + (cx + Math.cos(a) * radius * v) + '" cy="' + (cy + Math.sin(a) * radius * v) + '" r="3"/>'; }).join('') + '</g>'; }).join('');
    var legend = records.map(function (r, i) { return '<span><i style="background:' + colors[i] + '"></i>' + esc(text(r.name)) + '</span>'; }).join('');
    return '<svg viewBox="0 0 320 330" role="img" aria-label="性能雷达图">' + grid + axes + polys + '</svg><div class="radar-legend">' + legend + '</div>';
  }
  function renderCompare() {
    var records = state.compareIds.map(function (id) { return state.data.find(function (r) { return getId(r) === id; }); }).filter(Boolean);
    var panel = document.getElementById('compare-panel'), empty = document.getElementById('compare-empty');
    if (!records.length) { panel.hidden = true; empty.hidden = false; return; }
    empty.hidden = true; panel.hidden = false;
    var model = window.GPUCore && typeof GPUCore.compareModel === 'function' ? GPUCore.compareModel(records, state.precision) : null;
    if (!model || !model.dims) return;
    document.getElementById('radar-wrap').innerHTML = radar(records, model);
    document.getElementById('compare-bars').innerHTML = model.dims.map(function (dim) { return '<div class="compare-dimension"><h3>' + esc(dim.label + '（' + dim.unit + (dim.key === 'perf' ? '，' + state.precision : '') + '）') + '</h3>' + dim.values.map(function (v, i) { var value = v.available ? formatMetricValue(dim.key, v.raw, false) + ' ' + dim.unit : '缺值'; var width = v.available ? Math.max(2, num(v.normalized) * 100) : 0; return '<div class="bar-row"><span>' + esc(text(records[i].name)) + '</span><div class="bar-track"><i style="width:' + width + '%;background:' + colors[i] + '"></i></div><b>' + esc(value) + (v.best ? ' <em>最优</em>' : '') + (v.gapPct != null ? '<small>差距 ' + esc(Number(v.gapPct).toFixed(1)) + '%</small>' : '') + '</b></div>'; }).join('') + '</div>'; }).join('');
    document.getElementById('compare-table-wrap').innerHTML = '<table class="compare-table"><thead><tr><th>指标</th>' + records.map(function (r) { return '<th>' + esc(text(r.name)) + '</th>'; }).join('') + '</tr></thead><tbody>' + model.dims.map(function (d) { return '<tr><th>' + esc(d.label + '（' + d.unit + (d.key === 'perf' ? '，' + state.precision : '') + '）') + '</th>' + d.values.map(function (v) { return '<td class="' + (v.best ? 'best' : '') + '">' + esc(v.available ? formatMetricValue(d.key, v.raw, false) + ' ' + d.unit : '缺值') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
  }
  function openModal(title, body, actions) {
    modalRoot.innerHTML = '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><header><h2>' + esc(title) + '</h2><button type="button" data-close-modal aria-label="关闭">×</button></header><div class="modal-body">' + body + '</div>' + (actions ? '<footer>' + actions + '</footer>' : '') + '</div></div>';
  }
  function closeModal() { modalRoot.innerHTML = ''; }
  function detail(record) {
    var fields = ['id', 'vendor', 'name', 'arch', 'type', 'class', 'category', 'year', 'vram', 'bandwidth', 'interconnect', 'tdp', 'gpu_count', 'chassis', 'notes'];
    var dl = fields.map(function (key) { return '<div><dt>' + esc(key) + '</dt><dd>' + esc(key === 'class' ? getClass(record) : text(record[key])) + '</dd></div>'; }).join('');
    var chosen = state.compareIds.indexOf(getId(record)) >= 0;
    openModal(text(record.name), '<dl class="detail-grid">' + dl + '</dl><h3>算力原文</h3><pre>' + esc(Object.keys(record).filter(function (k) { return /fp16|fp8|tf32|fp4/i.test(k); }).map(function (k) { return k + ': ' + record[k]; }).join('\n')) + '</pre>', '<button type="button" data-modal-compare="' + esc(getId(record)) + '">' + (chosen ? '移除对比' : '加入对比') + '</button>');
  }
  function formModal(record) {
    var values = record || {}, fields = ['id', 'vendor', 'name', 'arch', 'type', 'class', 'category', 'year', 'vram', 'bandwidth', 'interconnect', 'tdp', 'fp16', 'gpu_count', 'chassis', 'notes'];
    var body = '<form id="record-form">' + fields.map(function (key) { var val = key === 'class' ? getClass(values) : text(values[key], ''); var control = key === 'class' ? '<select name="class"><option>GPU</option><option>服务器</option><option>超节点</option></select>' : key === 'category' ? '<select name="category"><option value="nvidia">nvidia</option><option value="china">china</option><option value="amd">amd</option><option value="intel">intel</option><option value="other">other</option></select>' : key === 'notes' || key === 'fp16' ? '<textarea name="' + key + '">' + esc(val) + '</textarea>' : '<input name="' + key + '" value="' + esc(val) + '"' + (key === 'id' ? ' readonly' : '') + (key === 'name' || key === 'vendor' ? ' required' : '') + '>'; return '<label>' + esc(key) + control + '</label>'; }).join('') + '</form>';
    openModal(record ? '编辑记录' : '新增记录', body, '<button type="button" data-close-modal>取消</button><button type="submit" form="record-form" data-save-record>保存</button>');
    var form = document.getElementById('record-form'); if (form) { form.dataset.editing = record ? 'true' : 'false'; form.class.value = getClass(values); form.category.value = getCategory(values); }
  }
  function unlockModal() { openModal('解锁编辑', '<form id="password-form"><label>密码<input name="password" type="password" autocomplete="current-password" required></label></form>', '<button type="button" data-close-modal>取消</button><button type="submit" form="password-form" data-verify-password>验证</button>'); }
  function configModal() { var cfg = window.GpuDB && GpuDB.getConfig ? (GpuDB.getConfig() || {}) : {}; openModal('连接设置', '<form id="config-form"><label>Supabase URL<input name="supabaseUrl" value="' + esc(cfg.supabaseUrl || cfg.url || '') + '"></label><label>Anon Key<input name="supabaseAnonKey" value="' + esc(cfg.supabaseAnonKey || cfg.anonKey || cfg.key || '') + '"></label></form>', '<button type="button" data-reset-config>恢复默认</button><button type="submit" form="config-form" data-save-config>保存并重载</button>'); }
  function changePasswordModal() { openModal('修改密码', '<form id="change-password-form"><label>旧密码<input name="old_password" type="password" required></label><label>新密码<input name="new_password" type="password" required></label></form>', '<button type="button" data-close-modal>取消</button><button type="submit" form="change-password-form" data-change-password>修改</button>'); }
  function keepUnlocked() { if (!hasUnlocked()) return; clearTimeout(state.editTimer); state.editTimer = setTimeout(function () { state.unlocked = false; state.unlockUntil = 0; closeModal(); document.getElementById('add-btn').hidden = true; document.getElementById('change-pw-btn').hidden = true; render(); toast('编辑权限已自动锁定'); }, Math.max(1, state.unlockUntil - Date.now())); }
  async function saveRecord(form) {
    if (!hasUnlocked()) { closeModal(); return toast('编辑权限已锁定，请重新验证'); }
    var values = {}; new FormData(form).forEach(function (v, k) { values[k] = v; });
    var editing = Boolean(form.dataset.editing === 'true');
    if (!values.name || !values.vendor) return toast('名称和厂商为必填项');
    if (values.year && (!/^\d{4}$/.test(String(values.year)) || Number(values.year) < 1900 || Number(values.year) > 2100)) return toast('年份格式无效');
    values.year = values.year ? Number(values.year) : '';
    if (!editing) {
      var numericIds = state.data.map(function (record) { return Number(record.id); }).filter(Number.isFinite);
      values.id = String((numericIds.length ? Math.max.apply(Math, numericIds) : Date.now()) + 1);
    } else values.id = String(values.id);
    var whitelist = ['id', 'vendor', 'name', 'arch', 'type', 'vram', 'bandwidth', 'interconnect', 'tdp', 'fp16', 'gpu_count', 'chassis', 'notes', 'category', 'class', 'year'];
    var payload = {}; whitelist.forEach(function (key) { if (values[key] !== undefined) payload[key] = values[key]; });
    if (payload.class === 'GPU') { payload.gpu_count = ''; payload.chassis = ''; }
    try {
      var cloudMode = (state.source === 'cloud' || state.source === 'cloud-stale') && window.GpuDB;
      var saved = cloudMode ? (editing ? await GpuDB.saveOne(payload.id, payload) : await GpuDB.addOne(payload)) : payload;
      if (!saved || String(saved.id) !== String(payload.id)) throw new Error('云端未返回保存记录');
      var at = state.data.findIndex(function (r) { return getId(r) === String(payload.id); });
      if (at >= 0) state.data[at] = saved; else state.data.push(saved);
      if (!cloudMode) { persistLocalEdits(); toast('已保存到本地，未同步云端'); }
      closeModal(); render(); keepUnlocked();
    } catch (e) { toast('保存失败，请检查连接'); }
  }
  async function deleteRecord(record) {
    if (!window.confirm('确认删除“' + text(record.name) + '”？')) return;
    if (!hasUnlocked()) return toast('编辑权限已锁定，请重新验证');
    try {
      var cloudMode = (state.source === 'cloud' || state.source === 'cloud-stale') && window.GpuDB;
      if (cloudMode && !(await GpuDB.deleteOne(getId(record)))) throw new Error('云端未删除记录');
      state.data = state.data.filter(function (r) { return getId(r) !== getId(record); });
      state.compareIds = state.compareIds.filter(function (id) { return id !== getId(record); });
      if (!cloudMode) persistLocalEdits();
      render(); toast(cloudMode ? '已删除' : '已从本地移除，未同步云端');
    } catch (e) { toast('删除失败'); }
  }
  function exportData(kind) {
    var records = recordsForView(), content, mime, ext;
    if (kind === 'csv' && window.GPUCore && typeof GPUCore.toCSV === 'function') { content = GPUCore.toCSV(records); mime = 'text/csv;charset=utf-8'; ext = 'csv'; }
    else { content = JSON.stringify(records, null, 2); mime = 'application/json;charset=utf-8'; ext = 'json'; }
    var blob = new Blob([content], { type: mime }), link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'gpu-compare.' + ext; link.click(); URL.revokeObjectURL(link.href);
  }
  function render() { pruneCompareIds(); renderStats(); updateOptions(); document.getElementById('tdp-select').value = state.tdpMax; document.getElementById('precision-select').value = state.precision; document.getElementById('sort-select').value = state.sortKey; document.getElementById('sort-dir').textContent = state.sortDir < 0 ? '降序' : '升序'; renderList(); updateCompareBar(); renderCompare(); }
  async function loadCloud() {
    if (!window.GpuDB || typeof GpuDB.loadAll !== 'function') return;
    try {
      var cloud = await GpuDB.loadAll();
      if (!cloud || !Array.isArray(cloud.data)) throw new Error('云端响应不是记录数组');
      state.data = cloud.data;
      state.source = 'cloud'; state.localUnsynced = false; state.cloudError = false; state.cloudFailureNotified = false;
      var store = localStore();
      if (store) { try { store.removeItem('gpu_compare_local_edits_v1'); } catch (ignore) {} }
      render();
    } catch (e) {
      state.cloudError = state.source === 'cloud' || state.source === 'cloud-stale';
      if (state.cloudError) { state.source = 'cloud-stale'; render(); return; }
      if (!state.cloudFailureNotified) { state.cloudFailureNotified = true; toast('云端暂不可用，继续使用本地数据'); }
      render();
    }
  }
  function bindEvents() {
    document.addEventListener('click', function (e) {
      if (modalRoot.contains(e.target)) return;
      var button = e.target.closest('button, [data-action], [data-remove-compare]'); if (!button) return;
      if (button.id === 'export-btn') { var menu = document.querySelector('.export-options'); menu.hidden = !menu.hidden; button.setAttribute('aria-expanded', String(!menu.hidden)); return; }
      if (button.dataset.export) { exportData(button.dataset.export); document.querySelector('.export-options').hidden = true; return; }
      if (button.dataset.cls) { state.cls = button.dataset.cls; render(); return; }
      if (button.dataset.cat) { state.category = button.dataset.cat; render(); return; }
      if (button.id === 'reset-filters') { clearTimeout(searchTimer); state.cls = 'all'; state.category = 'all'; state.query = state.vendor = state.arch = state.tdpMax = ''; document.getElementById('search-input').value = ''; render(); return; }
      if (button.id === 'sort-dir') { state.sortDir *= -1; button.textContent = state.sortDir < 0 ? '降序' : '升序'; render(); return; }
      if (button.id === 'unlock-btn') { unlockModal(); return; }
      if (button.id === 'add-btn') { formModal(); return; }
      if (button.id === 'config-btn') { configModal(); return; }
      if (button.id === 'change-pw-btn') { changePasswordModal(); return; }
      if (button.id === 'compare-go') { document.getElementById('compare').scrollIntoView({ behavior: 'smooth' }); renderCompare(); return; }
      if (button.id === 'compare-clear') { state.compareIds = []; render(); return; }
      if (button.dataset.removeCompare) { state.compareIds = state.compareIds.filter(function (id) { return id !== button.dataset.removeCompare; }); render(); return; }
      if (button.dataset.action) { var root = button.closest('[data-id]'), rec = state.data.find(function (r) { return getId(r) === root.dataset.id; }); if (!rec) return; if (button.dataset.action === 'compare') toggleCompare(rec); if (button.dataset.action === 'detail') detail(rec); if (button.dataset.action === 'edit') { keepUnlocked(); formModal(rec); } if (button.dataset.action === 'delete') { keepUnlocked(); deleteRecord(rec); } return; }
    });
    modalRoot.addEventListener('click', function (e) {
      var backdrop = e.target.closest('.modal-backdrop');
      if (backdrop && e.target === backdrop) return closeModal();
      var button = e.target.closest('button');
      if (!button || !modalRoot.contains(button)) return;
      if (button.dataset.closeModal != null) return closeModal();
      if (button.dataset.modalCompare) { var mr = state.data.find(function (r) { return getId(r) === button.dataset.modalCompare; }); closeModal(); if (mr) toggleCompare(mr); }
    });
    modalRoot.addEventListener('submit', function (e) {
      e.preventDefault();
      var form = e.target;
      if (form.id === 'password-form') {
        var password = form.elements.password.value;
        if (!GpuDB || typeof GpuDB.verifyPassword !== 'function') return toast('验证失败');
        GpuDB.verifyPassword(password).then(function (ok) {
          if (ok !== true) return toast('密码错误');
          state.unlocked = true; state.unlockUntil = Date.now() + 30 * 60 * 1000;
          document.getElementById('add-btn').hidden = false; document.getElementById('change-pw-btn').hidden = false;
          closeModal(); render(); keepUnlocked(); toast('编辑已解锁');
        }).catch(function () { toast('验证失败'); });
      }
      if (form.id === 'record-form') saveRecord(form);
      if (form.id === 'change-password-form') {
        if (!hasUnlocked()) return toast('编辑权限已锁定，请重新验证');
        var cf = form.elements;
        GpuDB.changePassword(cf.old_password.value, cf.new_password.value).then(function (ok) {
          if (ok !== true) return toast('修改失败');
          closeModal(); toast('密码已修改');
        }).catch(function () { toast('修改失败'); });
      }
      if (form.id === 'config-form') {
        try { if (GpuDB.setConfig) GpuDB.setConfig({ supabaseUrl: form.elements.supabaseUrl.value, supabaseAnonKey: form.elements.supabaseAnonKey.value }); closeModal(); location.reload(); } catch (error) { toast('无法保存连接设置'); }
      }
    });
    modalRoot.addEventListener('click', function (e) {
      var button = e.target.closest('[data-reset-config]');
      if (!button) return;
      try { if (GpuDB.setConfig) GpuDB.setConfig(null); closeModal(); location.reload(); } catch (error) { toast('无法重置连接设置'); }
    });
    document.getElementById('search-input').addEventListener('input', function (e) { clearTimeout(searchTimer); var value = e.target.value; searchTimer = setTimeout(function () { state.query = value.trim(); render(); }, 150); });
    ['vendor-select', 'arch-select', 'tdp-select', 'precision-select', 'sort-select'].forEach(function (id) { document.getElementById(id).addEventListener('change', function (e) { var key = id === 'vendor-select' ? 'vendor' : id === 'arch-select' ? 'arch' : id === 'tdp-select' ? 'tdpMax' : id === 'precision-select' ? 'precision' : 'sortKey'; state[key] = e.target.value; render(); }); });
    document.querySelectorAll('#data-table th[data-sort]').forEach(function (th) { th.addEventListener('click', function () { state.sortDir = state.sortKey === th.dataset.sort ? state.sortDir * -1 : -1; state.sortKey = th.dataset.sort; document.getElementById('sort-select').value = state.sortKey; render(); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
  }
  function init() {
    var localEdits = readLocalEdits();
    if (localEdits) { state.data = localEdits; state.localUnsynced = true; }
    bindEvents(); render(); loadCloud(); setInterval(function () { if (document.hidden) return; loadCloud(); }, 45000);
    // Test hook for screenshot and integration scripts. It intentionally exposes only UI state and render.
    window.__gpuApp = { state: state, render: render };
  }
  init();
}());
