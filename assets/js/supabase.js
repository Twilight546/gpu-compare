(function (root) {
  'use strict';

  var CONFIG_KEY = 'gpu_compare_supabase_config';
  var TIMEOUT_MS = 15000;
  var fields = ['id', 'vendor', 'name', 'arch', 'type', 'vram', 'bandwidth', 'interconnect', 'tdp', 'fp16', 'gpu_count', 'chassis', 'notes', 'category', 'class', 'year'];

  function storage() {
    try {
      return root && root.sessionStorage ? root.sessionStorage : null;
    } catch (error) {
      return null;
    }
  }

  function getConfig() {
    var base = root && root.GPU_CONFIG && typeof root.GPU_CONFIG === 'object' ? root.GPU_CONFIG : {};
    var override = {};
    var store = storage();
    if (store) {
      try {
        var raw = store.getItem(CONFIG_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') override = parsed;
        }
      } catch (error) {
        override = {};
      }
    }
    var config = Object.assign({}, base, override);
    if (override.url) config.supabaseUrl = override.url;
    if (override.anonKey || override.key) config.supabaseAnonKey = override.anonKey || override.key;
    if (!config.supabaseUrl && config.url) config.supabaseUrl = config.url;
    if (!config.supabaseAnonKey && (config.anonKey || config.key)) config.supabaseAnonKey = config.anonKey || config.key;
    return config;
  }

  function setConfig(config) {
    var next = config && typeof config === 'object' ? {
      supabaseUrl: config.supabaseUrl || config.url || '',
      supabaseAnonKey: config.supabaseAnonKey || config.anonKey || config.key || ''
    } : null;
    var store = storage();
    if (!store) throw new Error('浏览器存储不可用');
    if (next) store.setItem(CONFIG_KEY, JSON.stringify(next));
    else store.removeItem(CONFIG_KEY);
    return getConfig();
  }

  function isConfigured() {
    var config = getConfig();
    return Boolean(config.supabaseUrl && config.supabaseAnonKey);
  }

  function normalize(record) {
    var item = Object.assign({}, record || {});
    if (item.class === 'Supernode') item.class = '超节点';
    if (item.class === 'GPU') {
      item.gpu_count = '';
      item.chassis = '';
    }
    return item;
  }

  function errorMessage(response, body) {
    if (body && typeof body === 'object') {
      if (body.message) return String(body.message);
      if (body.error_description) return String(body.error_description);
      if (body.error) return String(body.error);
      if (body.details) return String(body.details);
    }
    return response.statusText || ('HTTP ' + response.status);
  }

  async function request(path, options) {
    var config = getConfig();
    if (!config.supabaseUrl || !config.supabaseAnonKey) throw new Error('Supabase 未配置');
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, TIMEOUT_MS) : null;
    var headers = Object.assign({
      apikey: config.supabaseAnonKey,
      Authorization: 'Bearer ' + config.supabaseAnonKey
    }, options && options.headers ? options.headers : {});
    try {
      var requestOptions = Object.assign({}, options || {}, { headers: headers });
      if (controller) requestOptions.signal = controller.signal;
      var response = await fetch(config.supabaseUrl.replace(/\/$/, '') + path, requestOptions);
      var body = null;
      var contentType = response.headers && response.headers.get ? response.headers.get('content-type') : '';
      if (contentType && contentType.indexOf('application/json') !== -1) {
        body = await response.json();
      } else {
        var raw = await response.text();
        if (raw) {
          try { body = JSON.parse(raw); } catch (error) { body = raw; }
        }
      }
      if (!response.ok) throw new Error(errorMessage(response, body));
      return body;
    } catch (error) {
      if (error && error.name === 'AbortError') throw new Error('请求超时');
      if (error instanceof Error) throw error;
      throw new Error(String(error));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function tablePath(config, suffix) {
    return '/rest/v1/' + encodeURIComponent(config.table || 'gpus') + suffix;
  }

  async function loadAll() {
    var config = getConfig();
    var rows = await request(tablePath(config, '?select=*&order=id.asc'), { method: 'GET' });
    if (!Array.isArray(rows)) throw new Error('云端响应不是记录数组');
    return { data: rows.map(normalize), source: 'cloud' };
  }

  function writePayload(values, includeId) {
    var payload = {};
    fields.forEach(function (field) {
      if ((!includeId && field === 'id') || !values || values[field] === undefined) return;
      payload[field] = values[field];
    });
    return normalize(payload);
  }

  async function saveOne(id, fieldsToSave) {
    var config = getConfig();
    var body = await request(tablePath(config, '?id=eq.' + encodeURIComponent(id)), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(writePayload(fieldsToSave, false))
    });
    var row = Array.isArray(body) ? body[0] : body;
    return row && String(row.id) === String(id) ? normalize(row) : null;
  }

  async function addOne(record) {
    var config = getConfig();
    var body = await request(tablePath(config, ''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(writePayload(record, true))
    });
    var row = Array.isArray(body) ? body[0] : body;
    return row ? normalize(row) : null;
  }

  async function deleteOne(id) {
    var config = getConfig();
    var body = await request(tablePath(config, '?id=eq.' + encodeURIComponent(id)), {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' }
    });
    if (!Array.isArray(body) || !body.some(function (row) { return String(row && row.id) === String(id); })) return false;
    return true;
  }

  function rpcResult(body) {
    var result = Array.isArray(body) ? body[0] : body;
    if (typeof result === 'boolean') return result;
    if (result && typeof result === 'object') {
      if (typeof result.result === 'boolean') return result.result;
      if (typeof result.ok === 'boolean') return result.ok;
      if (typeof result.success === 'boolean') return result.success;
      var keys = Object.keys(result);
      if (keys.length === 1 && typeof result[keys[0]] === 'boolean') return result[keys[0]];
    }
    return false;
  }

  async function callRpc(name, payload) {
    var config = getConfig();
    var body = await request('/rest/v1/rpc/' + encodeURIComponent(name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return rpcResult(body);
  }

  var api = {
    getConfig: getConfig,
    setConfig: setConfig,
    isConfigured: isConfigured,
    normalize: normalize,
    loadAll: loadAll,
    saveOne: saveOne,
    addOne: addOne,
    deleteOne: deleteOne,
    verifyPassword: function (password) {
      var config = getConfig();
      return callRpc(config.rpcVerify || 'verify_password', { input_password: password });
    },
    changePassword: function (oldPassword, newPassword) {
      var config = getConfig();
      return callRpc(config.rpcChange || 'change_password', {
        old_password: oldPassword,
        new_password: newPassword
      });
    }
  };

  if (root) root.GpuDB = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
