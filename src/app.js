/* 图片工坊 Image Studio — 纯本地 Canvas 图片处理，无任何网络请求 */
(function () {
  'use strict';

  // ---------------- 状态 ----------------
  const S = {
    source: null,          // 当前图像离屏 canvas
    sctx: null,
    fileName: 'image',
    mime: 'image/png',
    history: [], histIdx: -1,
    zoom: 1, fitScale: 1,
    crop: { active: false, x: 0, y: 0, w: 0, h: 0, ratio: 0 },
    cropDrag: null,
    filters: { brightness: 0, contrast: 0, saturation: 0, hue: 0, sharpen: 0 },
    previewFilter: false,
    mask: null, maskCtx: null,
    brushMode: 'keep',
    matte: null,           // 抠图结果 canvas
    bgImage: null,
    autoCutActive: false,
    compressUnit: 'KB',
    exportQuality: 0.92,
    busy: false,
  };

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const canvas = $('#canvas'), ctx = canvas.getContext('2d');
  const overlay = $('#overlay'), octx = overlay.getContext('2d');
  const MAX_HISTORY = 25;

  // ---------------- 通用工具 ----------------
  function toast(msg, ms = 2200) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), ms);
  }
  function status(msg) { $('#statusText').textContent = msg; }
  function dialog(title, body) {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = body;
    $('#modal').hidden = false;
  }
  $('#modalOk').onclick = () => { $('#modal').hidden = true; };

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  }
  function toBlob(cv, type, quality) {
    return new Promise(res => cv.toBlob(res, type || 'image/png', quality));
  }
  function fmtSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }
  function extOf(mime) {
    return ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/gif': 'gif' })[mime] || 'png';
  }
  function needImage() {
    if (!S.source) { toast('请先打开一张图片'); return false; }
    return true;
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------------- 图像加载 ----------------
  function loadFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('请选择图片文件'); return; }
    status('正在加载图片…');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = makeCanvas(img.naturalWidth, img.naturalHeight);
      const cx = c.getContext('2d');
      cx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      S.source = c; S.sctx = cx;
      S.fileName = (file.name || 'image').replace(/\.[^.]+$/, '');
      S.mime = file.type || 'image/png';
      S.history = []; S.histIdx = -1;
      S.crop.active = false; S.matte = null; S.mask = null; S.bgImage = null;
      S.previewFilter = false; S.zoom = 1;
      resetFiltersUI();
      pushHistory(); fitView(); render(); updateInfo();
      $('#emptyState').style.display = 'none';
      status('已打开 ' + file.name);
      toast('已打开：' + file.name);
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('图片加载失败'); status('加载失败'); };
    img.src = url;
  }

  // ---------------- 历史记录 ----------------
  function pushHistory() {
    if (!S.source) return;
    const data = S.sctx.getImageData(0, 0, S.source.width, S.source.height);
    S.history = S.history.slice(0, S.histIdx + 1);
    S.history.push(data);
    if (S.history.length > MAX_HISTORY) S.history.shift();
    S.histIdx = S.history.length - 1;
    updateHistoryBtns();
  }
  function restoreHistory() {
    const d = S.history[S.histIdx];
    if (!d) return;
    S.source.width = d.width; S.source.height = d.height;
    S.sctx.putImageData(d, 0, 0);
    fitView(); render(); updateInfo();
    updateHistoryBtns();
  }
  function undo() { if (S.histIdx > 0) { S.histIdx--; restoreHistory(); status('已撤销'); } }
  function redo() { if (S.histIdx < S.history.length - 1) { S.histIdx++; restoreHistory(); status('已重做'); } }
  function updateHistoryBtns() {
    $('#btnUndo').disabled = S.histIdx <= 0;
    $('#btnRedo').disabled = S.histIdx >= S.history.length - 1;
  }
  function commit(cv, mime, quiet) {
    S.source = cv; S.sctx = cv.getContext('2d');
    if (mime) S.mime = mime;
    S.crop.active = false; S.matte = null; S.previewFilter = false;
    pushHistory(); fitView(); render(); updateInfo();
    if (!quiet) status('修改已应用');
  }

  // ---------------- 渲染与视图 ----------------
  function displayScale() { return S.fitScale * S.zoom; }
  function fitView() {
    if (!S.source) return;
    const wrap = $('#canvasWrap');
    const aw = Math.max(100, wrap.clientWidth - 48), ah = Math.max(100, wrap.clientHeight - 48);
    const s = Math.min(aw / S.source.width, ah / S.source.height);
    S.fitScale = isFinite(s) && s > 0 ? s : 1;
  }
  function render() {
    if (!S.source) return;
    const w = S.source.width, h = S.source.height;
    canvas.width = w; canvas.height = h;
    overlay.width = w; overlay.height = h;
    ctx.clearRect(0, 0, w, h);
    if (S.previewCut && S.matte) {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#cfcfd8';
      const cs = Math.max(8, Math.round(Math.min(w, h) / 30));
      for (let y = 0; y < h; y += cs) for (let x = 0; x < w; x += cs)
        if (((x / cs | 0) + (y / cs | 0)) % 2 === 0) ctx.fillRect(x, y, cs, cs);
      ctx.drawImage(S.matte, 0, 0);
    } else {
      ctx.drawImage(S.source, 0, 0);
    }
    canvas.style.filter = S.previewFilter && !S.previewCut ? cssFilter() : 'none';
    const ds = displayScale();
    const pw = Math.round(w * ds), ph = Math.round(h * ds);
    canvas.style.width = overlay.style.width = pw + 'px';
    canvas.style.height = overlay.style.height = ph + 'px';
    $('#canvasStage').style.width = pw + 'px';
    $('#canvasStage').style.height = ph + 'px';
    $('#zoomValue').textContent = Math.round(ds * 100) + '%';
    drawOverlay();
  }
  function setZoom(z) {
    S.zoom = Math.min(6, Math.max(0.1, z));
    render();
  }
  function fitZoom() { S.zoom = 1; fitView(); render(); }

  // ---------------- 面板导航 ----------------
  function switchTool(tool) {
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.tool === tool));
    $$('.pane').forEach(p => p.classList.toggle('active', p.dataset.pane === tool));
    S.crop.active = false; S.previewFilter = false;
    S.previewCut = false; S.brushActive = false; S.cropDrag = null;
    canvas.style.filter = 'none';
    drawOverlay();
    if (tool === 'info') updateInfo();
  }
  $$('.nav-item').forEach(n => n.addEventListener('click', () => switchTool(n.dataset.tool)));

  // ---------------- 图片信息 ----------------
  function currentBytes(cb) {
    if (!S.source) { cb(0); return; }
    toBlob(S.source, S.mime, 0.92).then(b => cb(b ? b.size : 0)).catch(() => cb(0));
  }
  function updateInfo() {
    if (!S.source) return;
    const w = S.source.width, h = S.source.height;
    $('#imgInfo').textContent = `${w} × ${h} px`;
    const d = S.sctx.getImageData(0, 0, Math.min(w, 200), Math.min(h, 200)).data;
    let opaque = true;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) { opaque = false; break; }
    currentBytes(size => {
      $('#infoTable').innerHTML =
        row('文件名', S.fileName) +
        row('尺寸', `${w} × ${h} px`) +
        row('总像素', (w * h).toLocaleString()) +
        row('格式', S.mime.replace('image/', '').toUpperCase()) +
        row('预计大小', fmtSize(size)) +
        row('透明度', opaque ? '无透明通道' : '含透明像素') +
        row('宽高比', (w / h).toFixed(3));
    });
  }
  function row(k, v) { return `<div><span>${k}</span><span>${v}</span></div>`; }

  // ---------------- 尺寸缩放 ----------------
  const $rw = $('#resizeW'), $rh = $('#resizeH'), $rs = $('#resizeScale');
  function syncResizeFromSource() {
    if (!S.source) return;
    $rw.value = S.source.width; $rh.value = S.source.height;
    $rs.value = 100; $('#resizeScaleVal').textContent = '100%';
  }
  $rw.addEventListener('input', () => {
    if (!S.source || !$('#resizeLock').checked) return;
    $rh.value = Math.round(Number($rw.value) * S.source.height / S.source.width);
  });
  $rh.addEventListener('input', () => {
    if (!S.source || !$('#resizeLock').checked) return;
    $rw.value = Math.round(Number($rh.value) * S.source.width / S.source.height);
  });
  $rs.addEventListener('input', () => {
    const p = Number($rs.value); $('#resizeScaleVal').textContent = p + '%';
    if (!S.source) return;
    $rw.value = Math.round(S.source.width * p / 100);
    $rh.value = Math.round(S.source.height * p / 100);
  });
  $$('#panel .pane[data-pane="resize"] .chip').forEach(chip => chip.onclick = () => {
    if (!needImage()) return;
    const n = Number(chip.dataset.size);
    if (n === 1080) { $rw.value = 1080; $rh.value = Math.round(S.source.height * 1080 / S.source.width); }
    else { $rw.value = $rh.value = n; }
    $('#resizeScaleVal').textContent = Math.round($rw.value / S.source.width * 100) + '%';
    $rs.value = Math.min(400, Math.round($rw.value / S.source.width * 100));
  });
  $('#btnResize').onclick = () => {
    if (!needImage()) return;
    const w = Math.round(Number($rw.value)), h = Math.round(Number($rh.value));
    if (!w || !h || w > 20000 || h > 20000) { toast('请输入有效的尺寸（1–20000）'); return; }
    const q = $('#resizeQuality').value;
    const c = makeCanvas(w, h), cx = c.getContext('2d');
    cx.imageSmoothingEnabled = q !== 'fast';
    cx.imageSmoothingQuality = q === 'high' ? 'high' : q === 'medium' ? 'medium' : 'low';
    cx.drawImage(S.source, 0, 0, w, h);
    commit(c); toast(`已缩放至 ${w} × ${h}`);
  };

  // ---------------- 大小压缩 ----------------
  $$('#panel .pane[data-pane="compress"] .chip[data-unit]').forEach(chip => chip.onclick = () => {
    $$('#panel .pane[data-pane="compress"] .chip[data-unit]').forEach(c => c.classList.remove('active'));
    chip.classList.add('active'); S.compressUnit = chip.dataset.unit;
  });
  function updateOrigSize() { if (S.source) currentBytes(n => $('#origSize').textContent = fmtSize(n)); }
  $('#btnCompress').onclick = async () => {
    if (!needImage() || S.busy) return;
    const target = Number($('#targetSize').value) * (S.compressUnit === 'MB' ? 1048576 : 1024);
    if (!target || target <= 0) { toast('请输入有效的目标大小'); return; }
    const format = $('#compressFormat').value;
    const mode = $('#compressMode').value;
    const keepAlpha = $('#compressTransparent').checked;
    const result = $('#compressResult');
    result.className = 'result-box'; result.textContent = '正在压缩…'; status('正在压缩…');
    S.busy = true;
    try {
      let work = S.source, best = null;
      // 二分查找质量
      let lo = 0.02, hi = 1;
      for (let i = 0; i < 14; i++) {
        const q = (lo + hi) / 2;
        const blob = await toBlob(work, format, q);
        if (blob.size <= target) { best = { blob, q }; lo = q; } else hi = q;
      }
      // 极限模式：质量不够时逐步缩小尺寸
      if (!best && mode === 'both') {
        for (let step = 0.9; step >= 0.25; step -= 0.1) {
          const c = makeCanvas(S.source.width * step, S.source.height * step);
          c.getContext('2d').drawImage(S.source, 0, 0, c.width, c.height);
          for (let q = 0.9; q >= 0.1; q -= 0.1) {
            const blob = await toBlob(c, format, q);
            if (blob.size <= target) { best = { blob, q, w: c.width, h: c.height }; break; }
          }
          if (best) break;
        }
      }
      if (!best) {
        result.className = 'result-box error';
        result.textContent = '无法压到该大小，请调高目标值或改用极限压缩模式';
        status('压缩未达标'); return;
      }
      const url = URL.createObjectURL(best.blob);
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const c = makeCanvas(img.naturalWidth, img.naturalHeight);
      c.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      commit(c, format, true);
      const finalSize = best.blob.size;
      result.className = 'result-box';
      result.textContent = `完成：${fmtSize(finalSize)}（目标 ${$('#targetSize').value} ${S.compressUnit}）${best.w ? `，尺寸 ${best.w}×${best.h}` : ''}`;
      status('压缩完成'); toast('压缩完成：' + fmtSize(finalSize));
      updateOrigSize();
    } catch (e) {
      result.className = 'result-box error'; result.textContent = '压缩失败：' + e.message;
    } finally { S.busy = false; }
  };

  // ---------------- 旋转矫正 ----------------
  function rotateBy(deg, expand) {
    if (!needImage()) return;
    const w = S.source.width, h = S.source.height;
    const rad = deg * Math.PI / 180;
    let cw, ch;
    if (expand && Math.abs(deg % 180) !== 0) {
      cw = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
      ch = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
    } else if (Math.abs(Math.abs(deg % 180) - 90) < 0.01) {
      cw = h; ch = w;
    } else { cw = w; ch = h; }
    const c = makeCanvas(cw, ch), cx = c.getContext('2d');
    if (!$('#angleExpand').checked && expand !== false) cx.fillStyle = $('#angleBg').value || '#ffffff', cx.fillRect(0, 0, cw, ch);
    if (expand) { cx.fillStyle = $('#angleBg').value || '#ffffff'; cx.fillRect(0, 0, cw, ch); }
    cx.translate(cw / 2, ch / 2); cx.rotate(rad); cx.drawImage(S.source, -w / 2, -h / 2);
    commit(c);
  }
  $$('[data-rot]').forEach(b => b.onclick = () => rotateBy(Number(b.dataset.rot), false));
  $$('[data-flip]').forEach(b => b.onclick = () => {
    if (!needImage()) return;
    const c = makeCanvas(S.source.width, S.source.height), cx = c.getContext('2d');
    if (b.dataset.flip === 'h') { cx.translate(c.width, 0); cx.scale(-1, 1); }
    else { cx.translate(0, c.height); cx.scale(1, -1); }
    cx.drawImage(S.source, 0, 0); commit(c);
  });
  $('#angle').addEventListener('input', e => $('#angleVal').textContent = e.target.value + '°');
  $('#btnAngle').onclick = () => {
    const deg = Number($('#angle').value);
    if (!deg) { toast('角度为 0，无需旋转'); return; }
    rotateBy(deg, $('#angleExpand').checked);
    $('#angle').value = 0; $('#angleVal').textContent = '0°';
  };

  // ---------------- 格式转换 ----------------
  $('#formatQuality').addEventListener('input', e => $('#formatQualityVal').textContent = e.target.value + '%');
  $('#btnFormatApply').onclick = async () => {
    if (!needImage() || S.busy) return;
    const mime = $('#formatSelect').value;
    if (mime === 'image/jpeg' && S.mime === 'image/png') {
      // 透明像素转白底，避免 JPEG 黑块
      const c = makeCanvas(S.source.width, S.source.height), cx = c.getContext('2d');
      cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, c.width, c.height);
      cx.drawImage(S.source, 0, 0);
      commit(c, mime, true);
    } else commit(S.source, mime, true);
    S.exportQuality = Number($('#formatQuality').value) / 100;
    updateInfo(); toast('已转换为 ' + mime.replace('image/', '').toUpperCase());
  };

  // ---------------- 导出 ----------------
  $('#btnExport').onclick = async () => {
    if (!needImage() || S.busy) return;
    S.busy = true; status('正在生成导出文件…');
    try {
      const blob = await toBlob(S.source, S.mime, S.exportQuality);
      if (!blob) throw new Error('浏览器导出失败');
      download(blob, S.fileName + '_edited.' + extOf(S.mime));
      status('已导出'); toast('已导出：' + fmtSize(blob.size));
    } catch (e) { toast('导出失败：' + e.message); }
    finally { S.busy = false; }
  };

  // ---------------- 打开按钮 / 拖放 / 粘贴 ----------------
  $('#btnOpen').onclick = $('#btnOpen2').onclick = () => $('#fileInput').click();
  $('#fileInput').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); });
  document.addEventListener('paste', e => {
    const item = Array.from(e.clipboardData?.items || []).find(i => i.type.startsWith('image/'));
    if (item) loadFile(item.getAsFile());
  });
  $('#btnUndo').onclick = undo;
  $('#btnRedo').onclick = redo;
  $('#zoomIn').onclick = $('#zoomIn2').onclick = () => setZoom(S.zoom * 1.25);
  $('#zoomOut').onclick = $('#zoomOut2').onclick = () => setZoom(S.zoom / 1.25);
  $('#zoomFit').onclick = $('#zoomFit2').onclick = fitZoom;
  $('#zoom100').onclick = () => setZoom(1 / S.fitScale);
  $('#canvasWrap').addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(S.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)); }
  }, { passive: false });
  window.addEventListener('resize', () => { fitView(); render(); });
  document.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); }
    else if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); $('#btnExport').click(); }
    else if ((e.ctrlKey || e.metaKey) && k === 'o') { e.preventDefault(); $('#fileInput').click(); }
  });

  // ---------------- 覆盖层绘制 ----------------
  function drawOverlay() {
    octx.clearRect(0, 0, overlay.width, overlay.height);
    if (!S.source) return;
    const ds = Math.max(displayScale(), 0.01);
    if (S.crop.active) {
      const { x, y, w, h } = S.crop;
      octx.fillStyle = 'rgba(0,0,0,.55)';
      octx.fillRect(0, 0, overlay.width, overlay.height);
      octx.clearRect(x, y, w, h);
      octx.strokeStyle = '#5b8cff'; octx.lineWidth = 2 / ds;
      octx.strokeRect(x, y, w, h);
      octx.strokeStyle = 'rgba(255,255,255,.45)'; octx.lineWidth = 1 / ds;
      for (let i = 1; i < 3; i++) {
        octx.beginPath(); octx.moveTo(x + w * i / 3, y); octx.lineTo(x + w * i / 3, y + h); octx.stroke();
        octx.beginPath(); octx.moveTo(x, y + h * i / 3); octx.lineTo(x + w, y + h * i / 3); octx.stroke();
      }
      const hs = 9 / ds;
      octx.fillStyle = '#5b8cff';
      [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].forEach(([hx, hy]) =>
        octx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs));
    }
    if (S.mask && S.brushActive) {
      octx.globalAlpha = 0.5; octx.drawImage(S.mask, 0, 0); octx.globalAlpha = 1;
    }
  }
  function evPos(e) {
    const r = overlay.getBoundingClientRect(), ds = displayScale();
    return { x: (e.clientX - r.left) / ds, y: (e.clientY - r.top) / ds };
  }

  // ---------------- 裁剪 ----------------
  function clampCrop() {
    const c = S.crop, w = S.source.width, h = S.source.height;
    c.w = Math.min(c.w, w); c.h = Math.min(c.h, h);
    c.x = Math.max(0, Math.min(c.x, w - c.w));
    c.y = Math.max(0, Math.min(c.y, h - c.h));
  }
  function syncCropInputs() {
    const c = S.crop;
    $('#cropX').value = Math.round(c.x); $('#cropY').value = Math.round(c.y);
    $('#cropW').value = Math.round(c.w); $('#cropH').value = Math.round(c.h);
  }
  function startCrop(ratio) {
    if (!needImage()) return;
    const w = S.source.width, h = S.source.height;
    let cw = Math.round(w * 0.75), ch = Math.round(h * 0.75);
    if (ratio) {
      ch = Math.round(cw / ratio);
      if (ch > h) { ch = h; cw = Math.round(ch * ratio); }
    }
    S.crop = { active: true, x: Math.round((w - cw) / 2), y: Math.round((h - ch) / 2), w: cw, h: ch, ratio: ratio || 0 };
    clampCrop(); syncCropInputs(); drawOverlay();
    toast('拖动裁剪框调整位置，拖动四角调整大小');
  }
  $$('.pane[data-pane="crop"] .chip[data-ratio]').forEach(chip => chip.onclick = () => {
    $$('.pane[data-pane="crop"] .chip[data-ratio]').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    startCrop(chip.dataset.ratio === 'free' ? 0 : Number(chip.dataset.ratio));
  });
  $$('.chip[data-crop]').forEach(chip => chip.onclick = () => {
    if (!needImage()) return;
    const [pw, ph] = chip.dataset.crop.split(',').map(Number);
    const w = S.source.width, h = S.source.height;
    const scale = Math.min(w / pw, h / ph, 1);
    const cw = Math.round(pw * scale), ch = Math.round(ph * scale);
    S.crop = { active: true, x: Math.round((w - cw) / 2), y: Math.round((h - ch) / 2), w: cw, h: ch, ratio: pw / ph };
    clampCrop(); syncCropInputs(); drawOverlay();
    toast(`已选择 ${pw}×${ph} 比例裁剪框`);
  });
  $('#btnCropStart').onclick = () => startCrop(S.crop.ratio);
  ['cropX', 'cropY', 'cropW', 'cropH'].forEach(id => $('#' + id).addEventListener('change', () => {
    const c = S.crop;
    c.x = Number($('#cropX').value) || 0; c.y = Number($('#cropY').value) || 0;
    c.w = Math.max(1, Number($('#cropW').value) || 1); c.h = Math.max(1, Number($('#cropH').value) || 1);
    clampCrop(); syncCropInputs(); drawOverlay();
  }));
  $('#btnCropApply').onclick = () => {
    if (!needImage()) return;
    const c = S.crop;
    if (!c.active || c.w < 1 || c.h < 1) { toast('请先显示并调整裁剪框'); return; }
    const out = makeCanvas(c.w, c.h);
    out.getContext('2d').drawImage(S.source, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
    commit(out); toast(`已裁剪为 ${c.w} × ${c.h}`);
  };
  overlay.addEventListener('mousedown', e => {
    if (!S.source) return;
    if (S.crop.active) {
      const p = evPos(e), c = S.crop, ds = Math.max(displayScale(), 0.01), hs = 14 / ds;
      const near = (ax, ay) => Math.abs(p.x - ax) <= hs && Math.abs(p.y - ay) <= hs;
      let mode = null;
      if (near(c.x, c.y)) mode = 'nw';
      else if (near(c.x + c.w, c.y)) mode = 'ne';
      else if (near(c.x, c.y + c.h)) mode = 'sw';
      else if (near(c.x + c.w, c.y + c.h)) mode = 'se';
      else if (p.x > c.x && p.x < c.x + c.w && p.y > c.y && c.y < c.y + c.h) mode = 'move';
      if (!mode) return;
      S.cropDrag = { mode, sx: p.x, sy: p.y, orig: { ...c } };
      e.preventDefault();
    } else if (S.brushActive && S.matte) {
      paintStart(evPos(e));
    }
  });
  window.addEventListener('mousemove', e => {
    if (S.source) {
      const p = evPos(e);
      $('#cursorPos').textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
    }
    if (S.cropDrag && S.crop.active) {
      const p = evPos(e), d = S.cropDrag, o = d.orig;
      const dx = p.x - d.sx, dy = p.y - d.sy, c = S.crop;
      if (d.mode === 'move') { c.x = o.x + dx; c.y = o.y + dy; }
      else {
        let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
        if (d.mode.includes('e')) nw = o.w + dx;
        if (d.mode.includes('s')) nh = o.h + dy;
        if (d.mode.includes('w')) { nx = o.x + dx; nw = o.w - dx; }
        if (d.mode.includes('n')) { ny = o.y + dy; nh = o.h - dy; }
        if (S.crop.ratio) {
          nw = Math.max(20, nw); nh = nw / S.crop.ratio;
          if (d.mode.includes('n')) ny = o.y + o.h - nh;
        }
        c.x = nx; c.y = ny; c.w = Math.max(20, nw); c.h = Math.max(20, nh);
      }
      clampCrop(); syncCropInputs(); drawOverlay();
    } else if (S.painting && S.brushActive) paintMove(evPos(e));
  });
  window.addEventListener('mouseup', () => {
    if (S.cropDrag) { S.cropDrag = null; syncCropInputs(); }
    if (S.painting) { S.painting = false; }
  });

  // ---------------- 调色滤镜 ----------------
  function cssFilter() {
    const f = S.filters;
    return `brightness(${1 + f.brightness / 100}) contrast(${1 + f.contrast / 100}) saturate(${Math.max(0, 1 + f.saturation / 100)}) hue-rotate(${f.hue}deg)`;
  }
  const FILTERS = {
    original: { brightness: 0, contrast: 0, saturation: 0, hue: 0, sharpen: 0 },
    gray: { brightness: 0, contrast: 5, saturation: -100, hue: 0, sharpen: 0 },
    warm: { brightness: 6, contrast: 8, saturation: 15, hue: -12, sharpen: 0 },
    cool: { brightness: 0, contrast: 6, saturation: -8, hue: 16, sharpen: 0 },
    vintage: { brightness: 8, contrast: -12, saturation: -30, hue: -15, sharpen: 0 },
    vivid: { brightness: 0, contrast: 16, saturation: 40, hue: 0, sharpen: 0 },
  };
  function resetFiltersUI() {
    S.filters = { ...FILTERS.original };
    ['brightness', 'contrast', 'saturation', 'hue', 'sharpen'].forEach(k => {
      $('#' + k).value = S.filters[k];
      $('#' + k + 'Val').textContent = k === 'hue' ? S.filters[k] + '°' : S.filters[k];
    });
    $$('.filter-chip').forEach(c => c.classList.toggle('active', c.dataset.filter === 'original'));
    S.previewFilter = false;
  }
  ['brightness', 'contrast', 'saturation', 'hue', 'sharpen'].forEach(k => {
    $('#' + k).addEventListener('input', e => {
      S.filters[k] = Number(e.target.value);
      $('#' + k + 'Val').textContent = k === 'hue' ? e.target.value + '°' : e.target.value;
      S.previewFilter = true;
      $$('.filter-chip').forEach(c => c.classList.remove('active'));
      render();
    });
  });
  $$('.filter-chip').forEach(chip => chip.onclick = () => {
    if (!needImage()) return;
    const f = FILTERS[chip.dataset.filter];
    Object.assign(S.filters, f);
    ['brightness', 'contrast', 'saturation', 'hue', 'sharpen'].forEach(k => {
      $('#' + k).value = f[k];
      $('#' + k + 'Val').textContent = k === 'hue' ? f[k] + '°' : f[k];
    });
    $$('.filter-chip').forEach(c => c.classList.toggle('active', c === chip));
    S.previewFilter = true; render();
  });
  $('#btnFilterReset').onclick = () => { resetFiltersUI(); render(); toast('已重置调色参数'); };
  function sharpenCanvas(cv, amount) {
    const cx = cv.getContext('2d'), w = cv.width, h = cv.height;
    const d = cx.getImageData(0, 0, w, h);
    const src = new Uint8ClampedArray(d.data), k = Math.min(1, amount * 4);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = 5 * src[i + c] - src[i - 4 + c] - src[i + 4 + c] - src[i - w * 4 + c] - src[i + w * 4 + c];
        d.data[i + c] = src[i + c] * (1 - k) + v * k;
      }
    }
    cx.putImageData(d, 0, 0);
  }
  $('#btnFilterApply').onclick = () => {
    if (!needImage()) return;
    const f = S.filters, c = makeCanvas(S.source.width, S.source.height), cx = c.getContext('2d');
    cx.filter = cssFilter(); cx.drawImage(S.source, 0, 0); cx.filter = 'none';
    if (f.sharpen > 0) sharpenCanvas(c, f.sharpen / 100);
    commit(c); toast('调色已应用');
  };

  // ---------------- 抠图换背景 ----------------
  function estimateBg(d, w, h) {
    let r = 0, g = 0, b = 0, n = 0;
    [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].forEach(([px, py]) => {
      const x0 = Math.max(0, px - 4), y0 = Math.max(0, py - 4);
      for (let y = y0; y < Math.min(h, y0 + 9); y++) for (let x = x0; x < Math.min(w, x0 + 9); x++) {
        const i = (y * w + x) * 4; r += d.data[i]; g += d.data[i + 1]; b += d.data[i + 2]; n++;
      }
    });
    return [r / n, g / n, b / n];
  }
  function autoCutout() {
    const w = S.source.width, h = S.source.height;
    const d = S.sctx.getImageData(0, 0, w, h);
    const bg = estimateBg(d, w, h);
    const tol = Number($('#tolerance').value), fz = Number($('#feather').value) * 8;
    for (let i = 0; i < d.data.length; i += 4) {
      const dist = Math.hypot(d.data[i] - bg[0], d.data[i + 1] - bg[1], d.data[i + 2] - bg[2]);
      d.data[i + 3] = dist <= tol ? 0 : (dist >= tol + fz ? 255 : Math.round((dist - tol) / fz * 255));
    }
    const c = makeCanvas(w, h); c.getContext('2d').putImageData(d, 0, 0);
    return c;
  }
  function ensureMask() {
    if (!S.mask) { S.mask = makeCanvas(S.source.width, S.source.height); S.maskCtx = S.mask.getContext('2d'); }
  }
  function paintStart(p) { S.painting = true; ensureMask(); paintDot(p); }
  function paintMove(p) { if (S.painting) paintDot(p); }
  function paintDot(p) {
    const r = Math.max(2, Number($('#brushSize').value) / 2 / Math.max(displayScale(), 0.01));
    const cx = S.maskCtx;
    cx.fillStyle = S.brushMode === 'keep' ? 'rgba(0,255,0,1)' : 'rgba(255,0,0,1)';
    cx.beginPath(); cx.arc(p.x, p.y, r, 0, Math.PI * 2); cx.fill();
    drawOverlay();
  }
  $('#tolerance').addEventListener('input', e => $('#toleranceVal').textContent = e.target.value);
  $('#feather').addEventListener('input', e => $('#featherVal').textContent = e.target.value);
  $('#btnAutoCut').onclick = () => {
    if (!needImage()) return;
    S.matte = autoCutout(); S.brushActive = false; S.previewCut = true;
    $('#btnAutoCut').classList.add('active'); $('#btnManualCut').classList.remove('active');
    render(); toast('已自动识别背景，可调整容差后重新预览');
  };
  $('#btnManualCut').onclick = () => {
    if (!needImage()) return;
    if (!S.matte) S.matte = autoCutout();
    ensureMask(); S.brushActive = true; S.previewCut = true;
    $('#btnManualCut').classList.add('active'); $('#btnAutoCut').classList.remove('active');
    render(); toast('画笔已开启：绿色保留、红色擦除');
  };
  $('#brushKeep').onclick = () => { S.brushMode = 'keep'; $('#brushKeep').classList.add('active'); $('#brushRemove').classList.remove('active'); };
  $('#brushRemove').onclick = () => { S.brushMode = 'remove'; $('#brushRemove').classList.add('active'); $('#brushKeep').classList.remove('active'); };
  $('#btnCutPreview').onclick = () => {
    if (!needImage()) return;
    S.matte = autoCutout(); S.previewCut = true; render(); toast('已刷新抠图预览');
  };
  $('#btnBgImage').onclick = () => $('#bgFileInput').click();
  $('#bgFileInput').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => { S.bgImage = img; URL.revokeObjectURL(url); toast('背景图片已设置'); };
    img.src = url; e.target.value = '';
  });
  $('#btnCutApply').onclick = () => {
    if (!needImage()) return;
    if (!S.matte) S.matte = autoCutout();
    const c = S.matte, w = c.width, h = c.height, cx = c.getContext('2d');
    const d = cx.getImageData(0, 0, w, h);
    if (S.mask) {
      const m = S.maskCtx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < d.data.length; i += 4) {
        if (m[i] > 128 && m[i + 1] < 128) d.data[i + 3] = 0;
        else if (m[i + 1] > 128 && m[i] < 128) d.data[i + 3] = 255;
      }
    }
    cx.putImageData(d, 0, 0);
    const out = makeCanvas(w, h), octx2 = out.getContext('2d');
    if (S.bgImage) octx2.drawImage(S.bgImage, 0, 0, w, h);
    else { octx2.fillStyle = $('#bgColor').value; octx2.fillRect(0, 0, w, h); }
    octx2.drawImage(c, 0, 0);
    S.previewCut = false; S.brushActive = false; S.mask = null; S.matte = null;
    commit(out, 'image/png'); toast('抠图与换背景已应用');
  };

  // 首次同步
  syncResizeFromSource(); updateOrigSize();
})();
