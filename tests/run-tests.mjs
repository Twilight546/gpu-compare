import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../assets/js/core.js');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(new URL('../assets/js/data.js', import.meta.url), 'utf8'), sandbox);
const data = sandbox.window.GPU_FALLBACK_DATA;
const meta = sandbox.window.GPU_DATA_META;

assert.equal(data.length, 93);
assert.equal(meta.byClass.GPU, 61);
assert.equal(meta.byClass['服务器'], 16);
assert.equal(meta.byClass['超节点'], 16);
assert.equal(core.filterData(data, { query: 'H100' }).length >= 2, true);
assert.equal(core.filterData(data, { query: 'H100' }).every((record) =>
  ['name', 'vendor', 'arch', 'type', 'vram', 'bandwidth', 'interconnect', 'notes']
    .some((field) => String(record[field] ?? '').toLowerCase().includes('h100'))), true);
assert.equal(core.filterData(data, { cls: '服务器' }).length, 16);
assert.equal(core.filterData(data, { category: 'china' }).length, meta.byCategory.china);

const sorted = core.sortData(data, 'perf', -1, 'FP16');
assert.equal(sorted[0] !== undefined, true);
assert.equal(core.metrics(sorted[0], 'FP16').perf >= core.metrics(sorted[1], 'FP16').perf, true);

for (const key of ['perf', 'vram', 'bandwidth', 'interconnect', 'tdp', 'year', 'name', 'arch', 'type']) {
  for (const direction of [-1, 1]) {
    const ordered = core.sortData(data, key, direction, 'FP16');
    for (let index = 1; index < ordered.length; index += 1) {
      const left = ['name', 'arch', 'type'].includes(key) ? String(ordered[index - 1][key] ?? '') : core.metrics(ordered[index - 1], 'FP16')[key];
      const right = ['name', 'arch', 'type'].includes(key) ? String(ordered[index][key] ?? '') : core.metrics(ordered[index], 'FP16')[key];
      if (typeof left === 'number' && typeof right === 'number') {
        if (left === 0 && right !== 0) assert.fail(`${key} ${direction} placed missing value before a value`);
        if (left !== 0 && right === 0) continue;
      }
      const comparison = ['name', 'arch', 'type'].includes(key) ? String(left).localeCompare(String(right), 'zh-Hans') : (left === right ? 0 : left > right ? 1 : -1);
      assert.equal(direction === -1 ? comparison >= 0 : comparison <= 0, true, `${key} ${direction} not sorted at ${index}`);
    }
  }
}
assert.equal(core.sortData([{ id: 1, arch: 'Z' }, { id: 2, arch: 'A' }], 'arch', -1)[0].arch, 'Z');
const typeOrder = core.sortData([{ id: 1, type: 'GPU' }, { id: 2, type: '服务器' }], 'type', 1).map((record) => record.type);
assert.equal(typeOrder[0].localeCompare(typeOrder[1], 'zh-Hans') <= 0, true);

const sameClass = data.filter((record) => record.class === data[0].class).slice(0, 3);
const comparison = core.compareModel(sameClass, 'FP16');
assert.equal(comparison.dims.length, 5);
for (const dimension of comparison.dims) {
  assert.equal(dimension.values.length, 3);
  assert.equal(dimension.values.some((value) => value.best), true);
  assert.equal(dimension.values.every((value) => value.normalized <= 1), true);
}

assert.equal(core.parsePerf('FP16:148T', 'FP16'), 148);
assert.equal(core.parsePerf('FP16:1/2P*', 'FP16'), 1000);
assert.equal(core.parsePerf('FP8:2/4P', 'FP8'), 2000);
assert.equal(core.parsePerf('FP4:1.44EF', 'FP4'), 1440000);
assert.equal(core.parsePerf('TF32:495/989T', 'TF32'), 495);
assert.equal(core.parsePerf('INT8/FP8:296T', 'FP8'), 296);
assert.equal(core.parsePerf('INT8/FP8:296T\nFP16:148T', 'FP16'), 148);
assert.equal(core.parsePerf('FP40:10T', 'FP4'), 0);
assert.equal(core.parseVramGB('96G HBM3'), 96);
assert.equal(core.parseVramGB('13.4TB HBM3e(72GPU)'), 13400);
assert.equal(core.parseVramGB('192G'), 192);
assert.equal(core.parseVramGB('无'), 0);
assert.equal(core.parseBandwidthGBs('4TB/s'), 4000);
assert.equal(core.parseBandwidthGBs('900GB/s'), 900);
assert.equal(core.parseInterconnectGBs('NVlink 900GB/s'), 900);
assert.equal(core.parseInterconnectGBs('NVLink 5.0 130TB/s'), 130000);
assert.equal(core.parseInterconnectGBs('PCIe 128GB/s'), 128);
assert.equal(core.parseInterconnectGBs('理论64GB/s'), 64);
assert.equal(core.parseTdpW('400W'), 400);
assert.equal(core.parseTdpW('~120kW'), 120000);
assert.equal(core.parseTdpW('300-400W'), 400);
assert.equal(core.parseTdpW('300W-400W'), 400);
assert.equal(core.parseTdpW('0.3-0.4kW'), 400);
assert.equal(core.parseTdpW('-400W'), 0);
assert.equal(core.parseTdpW('—'), 0);

const missingComparison = core.compareModel([
  { id: 'a', name: '有 FP8', fp16: 'FP8:100T', vram: '80G', bandwidth: '800GB/s', interconnect: '400GB/s', tdp: '300W' },
  { id: 'b', name: '无 FP8', fp16: 'FP16:100T', vram: '80G', bandwidth: '800GB/s', interconnect: '400GB/s', tdp: '300W' }
], 'FP8');
const perfDimension = missingComparison.dims.find((dimension) => dimension.key === 'perf');
assert.equal(perfDimension.values[0].available, true);
assert.equal(perfDimension.values[1].available, false);
assert.equal(perfDimension.values[1].gapPct, null);
assert.equal(core.toCSV(data).split('\n').length, 94);

console.log(`PASS ${data.length} records`);
