/* 静态自检：核对 DOM id 引用、面板映射与构建产物完整性 */
const fs = require('fs');
const path = require('path');

const root = path.dirname(__dirname);
const html = fs.readFileSync(path.join(root, 'src/template.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
const built = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
const refs = new Set([...js.matchAll(/\$\('#([\w-]+)'\)/g)].map(m => m[1]));
const missing = [...refs].filter(x => !ids.has(x));
const tools = [...html.matchAll(/data-tool="([^"]+)"/g)].map(m => m[1]);
const panes = [...html.matchAll(/data-pane="([^"]+)"/g)].map(m => m[1]);
const noPane = tools.filter(t => !panes.includes(t));

let fail = false;
function report(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) fail = true;
}

report('DOM id 引用完整', missing.length === 0, missing.length ? '缺失: ' + missing.join(', ') : `${ids.size} 个 id / ${refs.size} 处引用`);
report('导航与面板一一对应', noPane.length === 0, noPane.length ? '无面板: ' + noPane.join(', ') : `${tools.length} 个工具`);
report('构建产物内联完整', built.includes('<style>') && built.includes('<script>') && !built.includes('<!--INLINE_'));
report('构建产物无外部资源', !/(src|href)="https?:\/\//i.test(built));
report('无网络请求代码', !/\b(fetch|XMLHttpRequest|WebSocket)\s*\(/.test(js));
report('JS 语法', (() => { try { new Function(js); return true; } catch (e) { return false; } })());

process.exit(fail ? 1 : 0);
