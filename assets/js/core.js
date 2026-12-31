(function (root, factory) {
  var api = factory();
  if (root) root.GPUCore = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var CSV_FIELDS = [
    'id', 'vendor', 'name', 'arch', 'type', 'vram', 'bandwidth', 'interconnect',
    'tdp', 'fp16', 'gpu_count', 'chassis', 'notes', 'category', 'class', 'year'
  ];

  function text(value) {
    return value === undefined || value === null ? '' : String(value);
  }

  function firstNumber(value) {
    var match = text(value).replace(/,/g, '').match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)/);
    return match ? Number(match[0]) : 0;
  }

  function unitNumber(value, pattern, multipliers) {
    var match = text(value).replace(/,/g, '').match(pattern);
    if (!match) return 0;
    var number = Number(match[1]);
    var unit = match[2].toUpperCase();
    return number * (multipliers[unit] || 1);
  }

  function parsePerf(fp16Text, precision) {
    var wanted = text(precision).trim().toUpperCase();
    if (!wanted) return 0;
    var lines = text(fp16Text).split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var match = line.match(/^\s*([^:：]+)\s*[:：]\s*(.*)$/);
      if (!match) continue;
      var labels = match[1].trim().toUpperCase().split('/').map(function (part) {
        return part.trim();
      });
      if (labels.indexOf(wanted) === -1) continue;
      var valueText = match[2].replace(/,/g, '');
      var numberMatch = valueText.match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)/);
      var unitMatch = valueText.match(/(EF|P|T)/i);
      if (!numberMatch || !unitMatch) continue;
      var value = Number(numberMatch[0]);
      var unit = unitMatch[1].toUpperCase();
      return value * (unit === 'EF' ? 1000000 : unit === 'P' ? 1000 : 1);
    }
    return 0;
  }

  function parseVramGB(value) {
    return unitNumber(value, /([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*(TB|T|GB|G)\b/i, {
      TB: 1000, T: 1000, GB: 1, G: 1
    });
  }

  function parseBandwidthGBs(value) {
    return unitNumber(value, /([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*(TB|GB)\s*\/\s*s\b/i, {
      TB: 1000, GB: 1
    });
  }

  function parseInterconnectGBs(value) {
    return parseBandwidthGBs(value);
  }

  function parseTdpW(value) {
    var source = text(value).replace(/,/g, '');
    var range = source.match(/([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*(kW|W)?\s*[-–]\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*(kW|W)\b/i);
    if (range) {
      var lower = Number(range[1]);
      var upper = Number(range[3]);
      if (lower < 0 || upper < 0) return 0;
      var lowerUnit = (range[2] || range[4]).toUpperCase();
      var upperUnit = range[4].toUpperCase();
      return Math.max(lower * (lowerUnit === 'KW' ? 1000 : 1), upper * (upperUnit === 'KW' ? 1000 : 1));
    }
    var matches = [];
    var pattern = /([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*(kW|W)\b/gi;
    var match;
    while ((match = pattern.exec(source))) {
      var number = Number(match[1]);
      if (number < 0) return 0;
      matches.push(number * (match[2].toUpperCase() === 'KW' ? 1000 : 1));
    }
    if (matches.length) return Math.max.apply(Math, matches);
    return 0;
  }

  function metrics(record, precision) {
    var item = record || {};
    var perf = parsePerf(item.fp16, precision);
    var vram = parseVramGB(item.vram);
    var bandwidth = parseBandwidthGBs(item.bandwidth);
    var interconnect = parseInterconnectGBs(item.interconnect);
    var tdp = parseTdpW(item.tdp);
    return {
      perf: perf,
      vram: vram,
      bandwidth: bandwidth,
      interconnect: interconnect,
      tdp: tdp,
      efficiency: tdp > 0 ? perf / tdp : 0,
      year: firstNumber(item.year)
    };
  }

  function filterData(data, opts) {
    var options = opts || {};
    var query = text(options.query).trim().toLowerCase();
    var fields = ['name', 'vendor', 'arch', 'type', 'vram', 'bandwidth', 'interconnect', 'notes'];
    var maxTdp = Number(options.tdpMax) || 0;
    return (Array.isArray(data) ? data : []).filter(function (record) {
      if (options.cls && options.cls !== 'all' && record.class !== options.cls) return false;
      if (options.category && options.category !== 'all' && String(record.category ?? '') !== String(options.category)) return false;
      if (options.vendor && options.vendor !== 'all' && String(record.vendor ?? '') !== String(options.vendor)) return false;
      if (options.arch && options.arch !== 'all' && String(record.arch ?? '') !== String(options.arch)) return false;
      if (options.type && options.type !== 'all' && String(record.type ?? '') !== String(options.type)) return false;
      if (query && !fields.some(function (field) {
        return text(record[field]).toLowerCase().indexOf(query) !== -1;
      })) return false;
      if (maxTdp > 0) {
        var tdp = parseTdpW(record.tdp);
        if (!(tdp > 0 && tdp <= maxTdp)) return false;
      }
      return true;
    });
  }

  function sortData(data, key, dir, precision) {
    var direction = Number(dir) === 1 ? 1 : -1;
    var list = Array.isArray(data) ? data.slice() : [];
    list.sort(function (a, b) {
      var av;
      var bv;
      if (['name', 'arch', 'type', 'vendor', 'category', 'class'].indexOf(key) !== -1) {
        av = text(a && a[key]);
        bv = text(b && b[key]);
        return av.localeCompare(bv, 'zh-Hans') * direction;
      }
      av = metrics(a, precision)[key];
      bv = metrics(b, precision)[key];
      av = Number.isFinite(av) ? av : 0;
      bv = Number.isFinite(bv) ? bv : 0;
      var azero = av === 0;
      var bzero = bv === 0;
      if (azero !== bzero) return azero ? 1 : -1;
      if (av === bv) return 0;
      return (av - bv) * direction;
    });
    return list;
  }

  function compareModel(records, precision) {
    var items = Array.isArray(records) ? records : [];
    var dimensions = [
      { key: 'perf', label: '算力', unit: 'TFLOPS' },
      { key: 'vram', label: '显存', unit: 'GB' },
      { key: 'bandwidth', label: '带宽', unit: 'GB/s' },
      { key: 'interconnect', label: '互联', unit: 'GB/s' },
      { key: 'efficiency', label: '能效', unit: 'TFLOPS/W' }
    ];
    var values = items.map(function (record) { return metrics(record, precision); });
    return {
      records: items.map(function (record) {
        return { id: record.id, name: record.name, vendor: record.vendor };
      }),
      dims: dimensions.map(function (dimension) {
        var rawValues = values.map(function (value) {
          var raw = Number(value[dimension.key]);
          return Number.isFinite(raw) && raw > 0 ? raw : null;
        });
        var maximum = rawValues.reduce(function (max, value) { return value == null ? max : Math.max(max, value); }, 0);
        return {
          key: dimension.key,
          label: dimension.label,
          unit: dimension.unit,
          values: rawValues.map(function (raw, index) {
            var available = raw != null;
            var normalized = available && maximum > 0 ? raw / maximum : 0;
            return {
              id: items[index].id,
              value: raw,
              raw: raw,
              normalized: normalized,
              available: available,
              best: available && maximum > 0 && raw === maximum,
              gapPct: available && maximum > 0 ? (maximum - raw) / maximum * 100 : null
            };
          })
        };
      })
    };
  }

  function uniqueValues(data, field) {
    var values = [];
    var seen = Object.create(null);
    (Array.isArray(data) ? data : []).forEach(function (record) {
      var value = record && record[field];
      if (value === undefined || value === null || value === '') return;
      var key = typeof value + ':' + String(value);
      if (!seen[key]) {
        seen[key] = true;
        values.push(value);
      }
    });
    return values.sort(function (a, b) {
      return String(a).localeCompare(String(b), 'zh-Hans');
    });
  }

  function csvEscape(value) {
    var result = text(value).replace(/\r\n|\r|\n/g, '\\n');
    return '"' + result.replace(/"/g, '""') + '"';
  }

  function toCSV(records) {
    var rows = [CSV_FIELDS.map(csvEscape).join(',')];
    (Array.isArray(records) ? records : []).forEach(function (record) {
      rows.push(CSV_FIELDS.map(function (field) { return csvEscape(record && record[field]); }).join(','));
    });
    return rows.join('\n');
  }

  return {
    parsePerf: parsePerf,
    parseVramGB: parseVramGB,
    parseBandwidthGBs: parseBandwidthGBs,
    parseInterconnectGBs: parseInterconnectGBs,
    parseTdpW: parseTdpW,
    metrics: metrics,
    filterData: filterData,
    sortData: sortData,
    compareModel: compareModel,
    uniqueValues: uniqueValues,
    toCSV: toCSV
  };
});
