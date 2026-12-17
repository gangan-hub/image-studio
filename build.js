/* 构建脚本：把 src/ 下的模板、样式、脚本内联为单文件 index.html */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

const tpl = read('src/template.html');
const css = read('src/style.css');
const js = read('src/app.js');

if (/<\/script/i.test(js)) throw new Error('app.js 中包含 </script，无法安全内联');

// 必须用函数式替换：JS 中的 $('#...') 含 $' 会被字符串替换当作特殊模式
const out = tpl
  .replace('<!--INLINE_CSS-->', () => '<style>\n' + css + '\n</style>')
  .replace('<!--INLINE_JS-->', () => '<script>\n' + js + '\n</script>');

if (out.includes('<!--INLINE_')) throw new Error('模板占位符未完全替换');

fs.writeFileSync(path.join(root, 'index.html'), out, 'utf8');
console.log(`已生成 index.html（${(Buffer.byteLength(out) / 1024).toFixed(1)} KB）`);
