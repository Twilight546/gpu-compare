# GPU Compare Rebuild

数据中心 GPU、服务器与超节点算力对比索引。页面提供统一的搜索、筛选、排序、详情、对比和导出入口，并在云端不可用时使用本地快照继续工作。

## 在线与本地运行

- 在线地址由 GitHub Pages 发布，合并 `rebuild` 到 `main` 后由 Pages 自动部署。
- 本地可直接打开 `index.html`。也可以启动静态服务器后访问：

```bash
python3 -m http.server 8000
```

然后打开 `http://localhost:8000/`。项目不依赖构建工具或外部 CDN。

## 架构

```text
.
├── index.html              # 语义化页面壳与脚本加载顺序
├── assets/
│   ├── css/app.css         # 响应式视觉样式
│   └── js/
│       ├── config.js       # Supabase 连接配置
│       ├── data.js         # 93 条本地兜底快照
│       ├── core.js         # 解析、过滤、排序、对比与 CSV 逻辑
│       ├── supabase.js     # REST/RPC 数据访问
│       └── app.js          # 浏览器 UI 与交互
├── tools/extract-data.py   # 从 Supabase 提取并生成快照
├── tests/run-tests.mjs     # Node 逻辑测试
├── README.md
└── .nojekyll
```

## 数据与对账

当前快照包含 93 条记录，分类对账为 `93 = 61（GPU）+ 16（服务器）+ 16（超节点）`。旧版本默认数据为 64 条，页面显示云端数据或同一份 93 条本地快照。快照提取失败时使用最新备份作为兜底，并移除 `created_at` 等同步字段。

## Supabase 沿用说明

项目、`gpus` 表和 `verify_password`、`change_password` RPC 均沿用原配置，没有迁移，也没有新建项目。前端使用 anon key 作为公开客户端密钥，访问边界由 Supabase RLS 控制，仓库文档和日志不写出 key 值。

## 功能清单

- 全部、GPU 芯片、服务器、超节点分类及数量统计
- 名称、厂商、架构、类型和规格全文搜索
- 厂商分类、厂商、架构、TDP 上限筛选
- FP16、FP8、TF32、FP4 精度切换，按算力、显存、带宽、TDP、年份、名称排序
- 桌面表格与移动端卡片，详情弹窗和空结果状态
- 同类记录最多五项对比，雷达图、指标条、最优值和差距百分比
- JSON、CSV 导出
- 云端连接状态、静默刷新、本地保存与兜底快照
- 密码解锁后的新增、编辑、删除记录和修改密码
- Supabase 连接设置

## 为何无构建

项目面向 GitHub Pages 静态托管，使用原生 HTML、CSS 和经典脚本加载顺序。零依赖让 `file://` 和 Pages 都能运行，数据逻辑与 UI 分层后仍便于维护和测试。

## 测试与截图

运行逻辑测试：

```bash
node tests/run-tests.mjs
```

使用本地服务器后，可用无头浏览器生成桌面和移动截图：

```bash
npx playwright screenshot --device="Desktop Chrome" http://localhost:8000/ /tmp/gpu-compare-desktop.png
npx playwright screenshot --device="iPhone 13" http://localhost:8000/ /tmp/gpu-compare-mobile.png
```

## 未保留项

旧版的云端重置删除会一次性清空表内记录，重建版有意移除，避免在页面上提供不可逆的破坏性入口。服务器和超节点的多配置本地估算也未保留，当前页面只展示已有记录字段，避免引入没有数据依据的估算结果。

## 部署

将 `rebuild` 合并到 `main` 后，GitHub Pages 会自动从主分支发布静态文件。仓库根目录的 `.nojekyll` 让静态资源按原路径提供。

## 数据更新

使用 `tools/extract-data.py` 从 Supabase 提取最新记录并生成 `assets/js/data.js`。提取流程保留原有字段和分类，网络失败时回退到最新备份。更新后运行测试并检查 `93 = 61 + 16 + 16` 等分类对账，再提交快照。
