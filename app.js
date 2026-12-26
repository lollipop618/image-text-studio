(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const art = $("art"), overlay = $("overlay"), stage = $("stage");
  const ctx = art.getContext("2d"), guide = overlay.getContext("2d");
  const base = document.createElement("canvas");
  const baseCtx = base.getContext("2d", {willReadFrequently: true});
  const fonts = {
    sans: '"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",Arial,sans-serif',
    serif: '"Songti SC","SimSun",Georgia,serif',
    mono: 'Consolas,"Courier New","Microsoft YaHei",monospace',
    rounded: '"Arial Rounded MT Bold","YouYuan","幼圆","Microsoft YaHei",sans-serif'
  };
  let layers = [], selected = null, tool = "select", scale = 1, fit = true;
  let name = "示例海报", nextId = 1, color = "#233244", dirty = false;
  let undo = [], redo = [], gesture = null, editStarted = false, toastTimer;
  let regions = [], revision = 0;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const current = () => layers.find(l => l.id === selected);
  function notify(message) {
    $("toast").textContent = message;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2800);
  }
  function setDimensions(w, h) {
    [base, art, overlay].forEach(c => { c.width = w; c.height = h; });
  }
  function font(l) { return l.weight + " " + l.size + "px " + fonts[l.family]; }
  function bounds(l) {
    ctx.save(); ctx.font = font(l);
    const lines = l.text.split("\n");
    const width = Math.max(12, ...lines.map(s => ctx.measureText(s || " ").width)) * (l.scaleX || 1);
    ctx.restore();
    return {x: l.x, y: l.y, w: width, h: Math.max(1, lines.length) * l.size * 1.2};
  }
  function drawLayer(target, l) {
    target.save(); target.font = font(l); target.fillStyle = l.color;
    target.globalAlpha = l.opacity / 100; target.textBaseline = "top";
    target.translate(l.x,l.y); target.scale(l.scaleX || 1,1);
    l.text.split("\n").forEach((s, i) => target.fillText(s, 0, i * l.size * 1.2));
    target.restore();
  }
  function render() {
    ctx.clearRect(0, 0, art.width, art.height);
    ctx.drawImage(base, 0, 0);
    layers.forEach(l => drawLayer(ctx, l));
    drawGuide();
    $("dirtyDot").hidden = !dirty;
    $("undoBtn").disabled = !undo.length;
    $("redoBtn").disabled = !redo.length;
  }
  function drawGuide() {
    guide.clearRect(0, 0, overlay.width, overlay.height);
    const l = current(), line = 1.5 / scale;
    if (tool === "replace") {
      guide.save(); guide.strokeStyle = "#257bff"; guide.fillStyle = "#247bff16"; guide.lineWidth = line;
      regions.forEach(r => { guide.fillRect(r.x,r.y,r.w,r.h); guide.strokeRect(r.x,r.y,r.w,r.h); });
      guide.restore();
    }
    if (l && (tool === "select" || tool === "text")) {
      const b = bounds(l), p = 4 / scale;
      guide.save(); guide.strokeStyle = "#257bff"; guide.lineWidth = line;
      guide.setLineDash([5 / scale, 3 / scale]);
      guide.strokeRect(b.x - p, b.y - p, b.w + 2*p, b.h + 2*p);
      guide.setLineDash([]); guide.fillStyle = "#fff";
      const r = 3.5 / scale;
      [[b.x-p,b.y-p],[b.x+b.w+p,b.y-p],[b.x-p,b.y+b.h+p],[b.x+b.w+p,b.y+b.h+p]].forEach(([x,y]) => {
        guide.fillRect(x-r,y-r,2*r,2*r); guide.strokeRect(x-r,y-r,2*r,2*r);
      }); guide.restore();
    }
    if (gesture && (gesture.kind === "erase" || gesture.kind === "replaceRegion")) {
      const r = rect(gesture.start, gesture.end);
      guide.save(); guide.fillStyle = "#247bff30"; guide.strokeStyle = "#257bff";
      guide.lineWidth = line; guide.setLineDash([5/scale,3/scale]);
      guide.fillRect(r.x,r.y,r.w,r.h); guide.strokeRect(r.x,r.y,r.w,r.h); guide.restore();
    }
  }
  function snapshot() {
    const copy = document.createElement("canvas"); copy.width = base.width; copy.height = base.height;
    copy.getContext("2d").drawImage(base, 0, 0);
    return {base: copy, layers: layers.map(l => ({...l})), selected, dirty};
  }
  function remember(s) {
    revision++; regions = [];
    undo.push(s); redo = [];
    const limit = Math.max(2, Math.min(25, Math.floor(24000000 / (base.width * base.height))));
    while (undo.length > limit) undo.shift();
    dirty = true;
  }
  function restore(s) {
    revision++; regions = [];
    baseCtx.clearRect(0, 0, base.width, base.height); baseCtx.drawImage(s.base, 0, 0);
    layers = s.layers.map(l => ({...l})); selected = s.selected; dirty = s.dirty;
    editStarted = false; sync(); render();
  }
  function undoAction() {
    if (!undo.length) return;
    redo.push(snapshot()); restore(undo.pop());
  }
  function redoAction() {
    if (!redo.length) return;
    undo.push(snapshot()); restore(redo.pop());
  }
  function resizeView() {
    const pad = parseFloat(getComputedStyle(stage).paddingLeft) * 2;
    if (fit) scale = Math.min(1, Math.max(.02, Math.min((stage.clientWidth-pad)/base.width, (stage.clientHeight-pad)/base.height)));
    $("canvasWrap").style.width = (base.width * scale) + "px";
    $("canvasWrap").style.height = (base.height * scale) + "px";
    $("zoomLabel").textContent = Math.round(scale * 100) + "%";
    drawGuide();
  }
  function setZoom(z) { fit = false; scale = clamp(z, .02, 4); resizeView(); }
  function sync() {
    const l = current(), textTool = tool === "select" || tool === "text";
    $("textPanel").hidden = !textTool; $("erasePanel").hidden = tool !== "erase"; $("pickPanel").hidden = tool !== "pick";
    $("replacePanel").hidden = tool !== "replace";
    $("emptyText").hidden = !!l; $("textControls").hidden = !l;
    if (l) {
      $("textValue").value = l.text; $("fontFamily").value = l.family;
      $("fontSize").value = l.size; $("fontWeight").value = l.weight;
      $("fontColor").value = l.color; $("colorHex").textContent = l.color.toUpperCase();
      $("posX").value = Math.round(l.x); $("posY").value = Math.round(l.y);
      $("opacity").value = l.opacity; $("opacityLabel").textContent = l.opacity + "%";
    }
    document.querySelectorAll("[data-tool]").forEach(b => {
      b.classList.toggle("active", b.dataset.tool === tool);
      b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
    });
    overlay.style.cursor = tool === "select" ? "default" : tool === "text" ? "text" : "crosshair";
    $("status").textContent = ({select:"选择文字后可拖动位置", replace:"点击识别框修改，或拖动框选文字", erase:"拖动框选原文字，松开后修复", text:"点击画布添加文字", pick:"点击画布吸取颜色"})[tool];
    $("layerList").replaceChildren();
    [...layers].reverse().forEach(item => {
      const b = document.createElement("button"); b.className = "layer-item" + (item.id === selected ? " selected" : "");
      const icon = document.createElement("span"); icon.className = "layer-symbol"; icon.textContent = "T";
      const label = document.createElement("span"); label.className = "layer-name"; label.textContent = item.text.replace(/\n/g, " ") || "空文字";
      b.append(icon, label); b.onclick = () => { selected = item.id; tool = "select"; editStarted = false; sync(); render(); };
      $("layerList").append(b);
    });
    const bg = document.createElement("div"); bg.className = "layer-item";
    const icon = document.createElement("span"); icon.className = "layer-symbol"; icon.textContent = "▣";
    bg.append(icon, document.createTextNode("底图")); $("layerList").append(bg);
    $("layerCount").textContent = layers.length + 1;
  }
  function chooseTool(t) {
    tool = t; editStarted = false; sync(); render();
    if (t === "replace" && !regions.length && window.recognition) window.recognition.scan();
  }
  function point(e) {
    const r = overlay.getBoundingClientRect();
    return {x: clamp((e.clientX-r.left)*overlay.width/r.width, 0, overlay.width),
      y: clamp((e.clientY-r.top)*overlay.height/r.height, 0, overlay.height)};
  }
  function rect(a,b) { return {x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), w:Math.abs(a.x-b.x), h:Math.abs(a.y-b.y)}; }
  function hit(p) {
    return [...layers].reverse().find(l => {
      const b = bounds(l), pad = 5 / scale;
      return p.x >= b.x-pad && p.x <= b.x+b.w+pad && p.y >= b.y-pad && p.y <= b.y+b.h+pad;
    });
  }
  function cornerHit(p) {
    const l = current(); if (!l) return null;
    const b = bounds(l), pad = 4/scale, reach = 9/scale;
    for (const sx of [-1,1]) for (const sy of [-1,1]) {
      const x = sx < 0 ? b.x-pad : b.x+b.w+pad;
      const y = sy < 0 ? b.y-pad : b.y+b.h+pad;
      if (Math.abs(p.x-x) <= reach && Math.abs(p.y-y) <= reach) return {sx,sy,b};
    }
    return null;
  }
  function addText(p) {
    remember(snapshot());
    const l = {id:nextId++, text:"新文字", x:Math.round(p.x), y:Math.round(p.y),
      size:Math.max(16,Math.round(base.width/22)), family:"sans", weight:"700", color, opacity:100};
    layers.push(l); selected = l.id; tool = "select"; sync(); render();
    $("textValue").focus(); $("textValue").select();
  }
  function sampleColor(p) {
    const d = ctx.getImageData(Math.min(art.width-1, Math.floor(p.x)), Math.min(art.height-1, Math.floor(p.y)), 1, 1).data;
    color = "#" + [d[0],d[1],d[2]].map(v => v.toString(16).padStart(2,"0")).join("");
    $("pickedSwatch").style.background = color; $("pickedHex").textContent = color.toUpperCase();
    if (current()) { remember(snapshot()); current().color = color; sync(); render(); }
    notify("已取色 " + color.toUpperCase());
  }
  overlay.addEventListener("pointerdown", e => {
    if (e.button !== 0 || gesture) return;
    const p = point(e); editStarted = false;
    if (tool === "replace") {
      const l = hit(p);
      if (l) { selected = l.id; chooseTool("select"); $("textValue").focus(); return; }
      const r = regions.filter(b => p.x >= b.x && p.x <= b.x+b.w && p.y >= b.y && p.y <= b.y+b.h)
        .sort((a,b) => a.w*a.h-b.w*b.h)[0];
      if (r) { window.recognition.open(r); return; }
      gesture = {kind:"replaceRegion",start:p,end:p,pointer:e.pointerId};
      overlay.setPointerCapture(e.pointerId); return;
    }
    if (tool === "text") { addText(p); return; }
    if (tool === "pick") { sampleColor(p); return; }
    if (tool === "erase") {
      gesture = {kind:"erase", start:p, end:p, pointer:e.pointerId};
    } else {
      const corner = cornerHit(p);
      if (corner) {
        gesture = {kind:"resize", ...corner, start:p, size:current().size,
          snapshot:snapshot(), moved:false, pointer:e.pointerId};
        overlay.setPointerCapture(e.pointerId); return;
      }
      const l = hit(p); selected = l ? l.id : null; sync(); render();
      if (!l) return;
      gesture = {kind:"move", start:p, x:l.x, y:l.y, snapshot:snapshot(), moved:false, pointer:e.pointerId};
    }
    overlay.setPointerCapture(e.pointerId); drawGuide();
  });
  overlay.addEventListener("pointermove", e => {
    if (!gesture || gesture.pointer !== e.pointerId) return;
    const p = point(e);
    if (gesture.kind === "erase" || gesture.kind === "replaceRegion") { gesture.end = p; drawGuide(); return; }
    const l = current(); if (!l) return;
    const dx = p.x-gesture.start.x, dy = p.y-gesture.start.y;
    if (!gesture.moved && Math.hypot(dx,dy)*scale < 3) return;
    if (!gesture.moved) { remember(gesture.snapshot); gesture.moved = true; }
    if (gesture.kind === "resize") {
      const g = gesture, b = g.b;
      const factor = clamp(1 + (dx*g.sx*b.w + dy*g.sy*b.h)/(b.w*b.w+b.h*b.h), 4/g.size, 1000/g.size);
      l.size = Math.round(g.size*factor);
      const nb = bounds(l);
      l.x = Math.round(clamp(g.sx < 0 ? b.x+b.w-nb.w : b.x,0,base.width-1));
      l.y = Math.round(clamp(g.sy < 0 ? b.y+b.h-nb.h : b.y,0,base.height-1));
      $("fontSize").value = l.size; $("posX").value = l.x; $("posY").value = l.y;
      render(); return;
    }
    l.x = Math.round(clamp(gesture.x+dx, 0, base.width-1)); l.y = Math.round(clamp(gesture.y+dy, 0, base.height-1));
    $("posX").value = l.x; $("posY").value = l.y; render();
  });
  function finishPointer(e, cancel) {
    if (!gesture || gesture.pointer !== e.pointerId) return;
    const g = gesture; gesture = null;
    if (!cancel && g.kind === "replaceRegion") {
      const r = rect(g.start,point(e));
      if (r.w >= 5 && r.h >= 5) window.recognition.open({...r,text:""});
    }
    if (!cancel && g.kind === "erase") {
      const r = rect(g.start, point(e));
      if (eraseRegion(r)) { render(); notify("底图修复完成，可添加新文字"); }
    }
    drawGuide();
  }
  overlay.addEventListener("pointerup", e => finishPointer(e, false));
  overlay.addEventListener("pointercancel", e => finishPointer(e, true));
  overlay.addEventListener("lostpointercapture", e => finishPointer(e, true));

  // Interpolate between the pixels immediately outside the selected rectangle.
  function eraseRegion(r) {
    const x0 = Math.max(1, Math.floor(r.x)), y0 = Math.max(1, Math.floor(r.y));
    const x1 = Math.min(base.width-1, Math.ceil(r.x+r.w)), y1 = Math.min(base.height-1, Math.ceil(r.y+r.h));
    if (x1-x0 < 3 || y1-y0 < 3) { notify("请框选更大的区域"); return false; }
    const image = baseCtx.getImageData(0,0,base.width,base.height);
    const src = new Uint8ClampedArray(image.data), out = image.data, w = base.width, h = base.height;
    const offsets = [[x1-x0+4,0],[-(x1-x0+4),0],[0,y1-y0+4],[0,-(y1-y0+4)]];
    let shift = null, best = Infinity;
    if ($("eraseMode").value === "texture") {
      offsets.forEach(([dx,dy]) => {
        if (x0+dx < 0 || x1+dx >= w || y0+dy < 0 || y1+dy >= h) return;
        let score = 0, count = 0;
        const compare = (x,y) => {
          const a = (y*w+x)*4, b = ((y+dy)*w+x+dx)*4;
          for (let c=0;c<3;c++) score += Math.abs(src[a+c]-src[b+c]);
          count++;
        };
        const sx = Math.max(1,Math.floor((x1-x0)/24)), sy = Math.max(1,Math.floor((y1-y0)/24));
        for (let x=x0;x<x1;x+=sx) { compare(x,y0-1); compare(x,y1); }
        for (let y=y0;y<y1;y+=sy) { compare(x0-1,y); compare(x1,y); }
        if (count && score/count < best) { best = score/count; shift = [dx,dy]; }
      });
    }
    const feather = Math.min(10, Math.max(2,Math.min(x1-x0,y1-y0)/5));
    for (let y=y0;y<y1;y++) for (let x=x0;x<x1;x++) {
      const left = x-x0+1, right = x1-x, top = y-y0+1, bottom = y1-y;
      const horizontal = 1/left + 1/right, vertical = 1/top + 1/bottom;
      const a = (y*w+x)*4, li = (y*w+x0-1)*4, ri = (y*w+x1)*4;
      const ti = ((y0-1)*w+x)*4, bi = (y1*w+x)*4;
      const mix = shift ? Math.min(1, Math.min(left,right,top,bottom)/feather) : 0;
      const sample = shift ? ((y+shift[1])*w+x+shift[0])*4 : 0;
      for (let c=0;c<4;c++) {
        const hv = (src[li+c]*right + src[ri+c]*left)/(left+right);
        const vv = (src[ti+c]*bottom + src[bi+c]*top)/(top+bottom);
        const smooth = (hv*horizontal + vv*vertical)/(horizontal+vertical);
        out[a+c] = shift ? smooth*(1-mix)+src[sample+c]*mix : smooth;
      }
    }
    remember(snapshot()); baseCtx.putImageData(image,0,0);
    if ($("eraseMode").value === "texture" && !shift) notify("附近空间不足，已使用平滑填充");
    return true;
  }
  function updateLayer(key, value) {
    const l = current(); if (!l || l[key] === value) return;
    if (!editStarted) { remember(snapshot()); editStarted = true; }
    l[key] = value;
    if (key === "text") {
      const label = $("layerList").querySelector(".selected .layer-name");
      if (label) label.textContent = value.replace(/\n/g," ") || "空文字";
    }
    render();
  }
  const fields = [
    ["textValue","text",v=>v], ["fontFamily","family",v=>v], ["fontSize","size",v=>clamp(Math.round(+v),4,1000)],
    ["fontWeight","weight",v=>v], ["fontColor","color",v=>v],
    ["posX","x",v=>clamp(Math.round(+v),0,base.width-1)], ["posY","y",v=>clamp(Math.round(+v),0,base.height-1)],
    ["opacity","opacity",v=>+v]
  ];
  fields.forEach(([id,key,convert]) => {
    const el = $(id);
    el.addEventListener("input", () => {
      if (el.type === "number" && (!el.value || !Number.isFinite(+el.value))) return;
      updateLayer(key,convert(el.value));
      if (id === "fontColor") { color = el.value; $("colorHex").textContent = color.toUpperCase(); }
      if (id === "opacity") $("opacityLabel").textContent = el.value + "%";
    });
    el.addEventListener("blur", () => {
      editStarted = false;
      const l = current();
      if (l && el.type === "number") el.value = Math.round(l[key]);
    });
  });
  $("deleteBtn").onclick = () => {
    if (!current()) return;
    remember(snapshot()); layers = layers.filter(l => l.id !== selected); selected = null;
    sync(); render();
  };
  document.querySelectorAll("[data-tool]").forEach(b => b.onclick = () => chooseTool(b.dataset.tool));
  $("undoBtn").onclick = undoAction; $("redoBtn").onclick = redoAction;
  $("plusBtn").onclick = () => setZoom(scale*1.25);
  $("minusBtn").onclick = () => setZoom(scale/1.25);
  $("fitBtn").onclick = () => { fit = true; resizeView(); };
  document.addEventListener("keydown", e => {
    if ($("exportDialog").open) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault(); if (e.shiftKey) redoAction(); else undoAction(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redoAction(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = {v:"select",r:"replace",e:"erase",t:"text",i:"pick"}[e.key.toLowerCase()];
    if (t) { e.preventDefault(); chooseTool(t); }
    if (e.key === "Escape") { selected = null; chooseTool("select"); }
    if ((e.key === "Delete" || e.key === "Backspace") && current()) { e.preventDefault(); $("deleteBtn").click(); }
  });
  async function loadFile(file) {
    if (!file || !/^image\/(png|jpeg|webp|bmp)$/i.test(file.type)) { notify("请选择 PNG、JPEG、WebP 或 BMP 图片"); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    try {
      img.src = url; await img.decode();
      if (dirty && !confirm("打开新图片会清除当前工作台。请先导出需要保留的图片。继续吗？")) return;
      const ratio = Math.min(1,4096/Math.max(img.width,img.height));
      const w = Math.max(1,Math.round(img.width*ratio)), h = Math.max(1,Math.round(img.height*ratio));
      setDimensions(w,h); baseCtx.drawImage(img,0,0,w,h);
      revision++; regions = [];
      layers = []; selected = null; undo = []; redo = []; dirty = false; gesture = null; editStarted = false;
      name = file.name.replace(/\.[^.]+$/,"") || "图片"; $("docName").textContent = name;
      tool = "select"; fit = true; sync(); render(); resizeView();
      notify(ratio < 1 ? "大图已等比缩至最长边 4096 像素" : "图片已打开");
    } catch (err) { notify("图片读取失败，请换一张图片"); }
    finally { URL.revokeObjectURL(url); }
  }
  $("openBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = e => { const file = e.target.files[0]; e.target.value = ""; if (file) loadFile(file); };
  stage.addEventListener("dragover", e => { e.preventDefault(); });
  stage.addEventListener("drop", e => { e.preventDefault(); if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); });
  $("exportBtn").onclick = () => {
    $("exportName").value = name + "-编辑后"; $("exportDialog").showModal();
  };
  $("cancelExport").onclick = () => $("exportDialog").close();
  $("exportForm").onsubmit = e => {
    e.preventDefault();
    const format = $("exportFormat").value, filename = $("exportName").value.trim().replace(/[\\/:*?"<>|]/g,"_") || "图片";
    const out = document.createElement("canvas"); out.width = art.width; out.height = art.height;
    const c = out.getContext("2d");
    if (format === "jpeg") { c.fillStyle = "#fff"; c.fillRect(0,0,out.width,out.height); }
    c.drawImage(art,0,0);
    out.toBlob(blob => {
      if (!blob) { notify("导出失败，请重试"); return; }
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = filename + (format === "jpeg" ? ".jpg" : ".png");
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url),10000);
      notify("已生成下载文件");
    }, "image/" + format, .94);
    $("exportDialog").close();
  };

  function makeSample() {
    setDimensions(1200,760);
    const c = baseCtx;
    c.fillStyle = "#f5e7cb"; c.fillRect(0,0,1200,760);
    // Fine paper grain, generated locally.
    let seed = 431;
    for (let i=0;i<52000;i++) {
      seed = (seed*16807)%2147483647; const x = seed%1200;
      seed = (seed*16807)%2147483647; const y = seed%760;
      c.fillStyle = i%2 ? "#a4794712" : "#ffffff35"; c.fillRect(x,y,2,2);
    }
    const line = (x,y,X,Y,stroke,width=2) => {
      c.strokeStyle = stroke; c.lineWidth = width; c.beginPath(); c.moveTo(x,y); c.lineTo(X,Y); c.stroke();
    };
    const text = (s,x,y,f,col) => { c.font=f; c.fillStyle=col; c.textBaseline="top"; c.fillText(s,x,y); };
    const ink = "#234639", rust = "#b54f2d";
    line(76,65,1124,65,ink,3);
    text("FIELD NOTES  /  MARKET EDITION",78,78,'700 18px Arial',ink);
    text("08 / 24",1030,78,'700 18px Arial',ink);
    text("夏日市集",72,174,'700 102px "Microsoft YaHei","PingFang SC",sans-serif',ink);
    text("SUMMER MARKET",79,300,'700 30px Arial',rust);
    line(79,365,547,365,ink,2);
    text("手作好物 · 周末限定",80,389,'500 27px "Microsoft YaHei","PingFang SC",sans-serif',ink);
    text("单品价格",80,462,'600 20px "Microsoft YaHei","PingFang SC",sans-serif',ink);
    text("¥",78,511,'500 55px Georgia,serif',rust);
    text("起",315,548,'600 24px "Microsoft YaHei","PingFang SC",sans-serif',ink);
    // A clipped arch with layered landscape shapes.
    c.save(); c.beginPath(); c.moveTo(655,610); c.lineTo(655,342);
    c.bezierCurveTo(655,210,756,142,886,142);
    c.bezierCurveTo(1016,142,1117,210,1117,342);
    c.lineTo(1117,610); c.closePath(); c.clip();
    const sky = c.createLinearGradient(0,145,0,610);
    sky.addColorStop(0,"#e5a75c"); sky.addColorStop(1,"#f1d296");
    c.fillStyle=sky; c.fillRect(650,140,475,475);
    c.fillStyle="#b94f30"; c.beginPath(); c.arc(933,303,84,0,Math.PI*2); c.fill();
    c.fillStyle="#d27b43"; c.beginPath(); c.moveTo(620,468);
    c.bezierCurveTo(737,345,822,404,904,453); c.bezierCurveTo(1000,500,1063,367,1150,408);
    c.lineTo(1150,630); c.lineTo(620,630); c.fill();
    c.fillStyle="#58765a"; c.beginPath(); c.moveTo(620,493);
    c.bezierCurveTo(762,445,826,533,940,494); c.bezierCurveTo(1033,463,1082,449,1150,470);
    c.lineTo(1150,630); c.lineTo(620,630); c.fill();
    c.fillStyle="#254b3e"; c.beginPath(); c.moveTo(620,565);
    c.bezierCurveTo(755,491,864,575,977,539); c.bezierCurveTo(1058,512,1106,532,1150,519);
    c.lineTo(1150,630); c.lineTo(620,630); c.fill();
    for(let i=0;i<8;i++) {
      c.strokeStyle="#eddb9d88"; c.lineWidth=1.5; c.beginPath();
      c.moveTo(642,570+i*9); c.bezierCurveTo(760,514+i*9,859,598+i*8,1130,540+i*9); c.stroke();
    }
    c.restore();
    line(76,650,1124,650,ink,3);
    text("周六 · 周日  /  10:00 — 18:00",79,670,'600 22px "Microsoft YaHei","PingFang SC",sans-serif',ink);
    text("STUDIO 08",1003,677,'700 18px Arial',ink);
    layers = [{id:nextId++,text:"128",x:119,y:500,size:83,family:"serif",weight:"700",color:rust,opacity:100}];
    selected = layers[0].id; color = rust;
    $("pickedSwatch").style.background = color; $("pickedHex").textContent = color.toUpperCase();
    sync(); render(); resizeView();
  }
  window.editorBridge = {
    get revision() { return revision; },
    get canvas() { return art; },
    fonts,
    registerFont(id, css, label) {
      fonts[id] = css;
      for (const select of [$("fontFamily")]) {
        if (![...select.options].some(o => o.value === id)) select.add(new Option(label,id));
      }
    },
    showRegions(items, expectedRevision) {
      if (revision !== expectedRevision) return false;
      regions = items; render(); return true;
    },
    activate() { tool = "replace"; editStarted = false; sync(); render(); },
    notify,
    apply(r, layer) {
      const previous = regions.slice(), pad = 2;
      $("eraseMode").value = "smooth";
      if (!eraseRegion({x:r.x-pad,y:r.y-pad,w:r.w+2*pad,h:r.h+2*pad})) return false;
      layers.push({...layer,id:nextId++}); selected = layers[layers.length-1].id;
      regions = previous.filter(b => b !== r && (b.x+b.w < r.x || b.x > r.x+r.w || b.y+b.h < r.y || b.y > r.y+r.h));
      tool = "select"; sync(); render(); return true;
    }
  };
  makeSample();
  new ResizeObserver(resizeView).observe(stage);
})();
