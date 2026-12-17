/* 生成浏览器冒烟测试页：向页面注入内存钩子后依次触发各编辑功能 */
const fs = require('fs');
const path = require('path');

const root = path.dirname(__dirname);
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const hook = `window.__hook={setSource:function(cv){
  S.source=cv; S.sctx=cv.getContext('2d'); S.fileName='test'; S.mime='image/png';
  S.history=[]; S.histIdx=-1; S.crop.active=false; S.matte=null; S.mask=null; S.previewCut=false;
  pushHistory(); fitView(); render(); updateInfo();
}};`;
const pos = html.lastIndexOf('})();');
if (pos < 0) throw new Error('未找到 IIFE 结尾');
const injected = html.slice(0, pos) + hook + html.slice(pos);

const early = `<script>window.__earlyErrors=[];window.addEventListener('error',function(e){window.__earlyErrors.push(e.message);});</script>`;
const withEarly = injected.replace('<body>', '<body>' + early);

const test = `
(function(){
  const errors = (window.__earlyErrors || []).map(function(m){return 'early: '+m;});
  window.addEventListener('error', e => errors.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => errors.push('reject: ' + (e.reason && e.reason.message || e.reason)));
  function click(sel){ const el=document.querySelector(sel); if(!el){errors.push('missing '+sel); return;} el.click(); }
  function tab(t){ click('.nav-item[data-tool="'+t+'"]'); }
  function done(ok,msg){ document.title = (ok?'SMOKE_OK':'SMOKE_FAIL: '+msg) + ' | errors=' + errors.length + (errors.length?' ['+errors.join('; ')+']':''); }

  window.addEventListener('load', function(){
    try {
      const c = document.createElement('canvas'); c.width=300; c.height=200;
      const cx = c.getContext('2d');
      const g = cx.createLinearGradient(0,0,300,200);
      g.addColorStop(0,'#3498db'); g.addColorStop(1,'#e74c3c');
      cx.fillStyle=g; cx.fillRect(0,0,300,200);
      cx.fillStyle='#fff'; cx.fillRect(100,50,100,100);
      window.__hook.setSource(c);
      if (document.getElementById('imgInfo').textContent.indexOf('300') < 0) return done(false,'hook failed');
      runTests();
    } catch(e){ done(false, e.message); }
  });

  function runTests(){
    try {
      tab('resize');
      document.getElementById('resizeW').value=150;
      document.getElementById('resizeH').value=100;
      click('#btnResize');
      if (!document.getElementById('imgInfo').textContent.includes('150')) return done(false,'resize failed');
      tab('rotate'); click('[data-rot="90"]'); click('[data-flip="h"]');
      tab('filter'); click('.filter-chip[data-filter="gray"]'); click('#btnFilterApply');
      tab('crop'); click('#btnCropStart'); click('#btnCropApply');
      tab('compress'); document.getElementById('targetSize').value=40; click('#btnCompress');
      setTimeout(function(){
        try {
          tab('cutout'); click('#btnAutoCut'); click('#btnCutApply');
          tab('format'); click('#btnFormatApply');
          tab('info');
          setTimeout(function(){ done(errors.length===0, errors[0]||''); }, 800);
        } catch(e){ done(false,'phase2: '+e.message); }
      }, 1800);
    } catch(e){ done(false,'phase1: '+e.message); }
  }
})();
`;

fs.writeFileSync(path.join(root, 'test_smoke.html'),
  withEarly.replace('</body>', '<script>' + test + '</script>\n</body>'));
console.log('已生成 test_smoke.html');
