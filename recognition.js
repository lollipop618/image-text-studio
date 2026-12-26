(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const editor = window.editorBridge;
  const clamp = (n,a,b) => Math.max(a,Math.min(b,n));
  const candidates = {
    sans:["无衬线黑体"], serif:["衬线宋体"], mono:["等宽字体"], rounded:["圆体"],
    arial:["Arial",'"Arial",sans-serif'], times:["Times New Roman",'"Times New Roman",serif'],
    verdana:["Verdana",'"Verdana",sans-serif']
  };
  for (const [id,[label,css]] of Object.entries(candidates)) {
    if (css) editor.registerFont(id,css,label);
  }
  let workerPromise = null, scanning = false, activeRegion = null, match = null, customId = 0;
  let scriptPromise = null;
  const scratch = document.createElement("canvas"), c = scratch.getContext("2d",{willReadFrequently:true});
  const font = (id,weight,size) => weight + " " + size + "px " + editor.fonts[id];
  function loadLibrary() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!scriptPromise) scriptPromise = new Promise((resolve,reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js";
      s.onload = () => window.Tesseract ? resolve(window.Tesseract) : reject(Error("OCR 未加载"));
      s.onerror = () => { s.remove(); reject(Error("OCR 网络加载失败")); };
      document.head.append(s);
    }).catch(e => { scriptPromise = null; throw e; });
    return scriptPromise;
  }
  function getWorker() {
    if (!workerPromise) workerPromise = loadLibrary().then(T => T.createWorker(["chi_sim","eng"],1,{
      workerPath:"https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js",
      corePath:"https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0",
      logger:m => {
        if (scanning && m.status === "recognizing text")
          $("scanBtn").textContent = "识别中 " + Math.round(m.progress*100) + "%";
      }
    })).catch(e => { workerPromise = null; throw e; });
    return workerPromise;
  }
  async function scan() {
    if (scanning) return;
    scanning = true;
    const rev = editor.revision;
    $("scanBtn").disabled = true; $("scanBtn").textContent = "加载识别器…";
    $("rescanBtn").disabled = true;
    try {
      const w = await getWorker(), source = editor.canvas;
      // Upscale small images to improve recognition. Convert boxes back to image pixels.
      const factor = Math.min(2, Math.max(1, 2200/Math.max(source.width,source.height)));
      let input = source;
      if (factor > 1) {
        input = document.createElement("canvas");
        input.width = Math.round(source.width*factor); input.height = Math.round(source.height*factor);
        input.getContext("2d").drawImage(source,0,0,input.width,input.height);
      }
      const {data} = await w.recognize(input,{}, {blocks:true});
      const items = [];
      for (const block of data.blocks || []) for (const para of block.paragraphs || [])
        for (const line of para.lines || []) {
          const text = (line.text || "").trim().replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,"$1"), b = line.bbox;
          if (!text || !b || line.confidence < 20) continue;
          const x = clamp(b.x0/factor,0,source.width-1), y = clamp(b.y0/factor,0,source.height-1);
          const right = clamp(b.x1/factor,x,source.width), bottom = clamp(b.y1/factor,y,source.height);
          if (right-x >= 3 && bottom-y >= 3) items.push({x,y,w:right-x,h:bottom-y,text});
        }
      if (!editor.showRegions(items,rev)) editor.notify("图片已变更，请重新识别");
      else editor.notify(items.length ? "识别完成，点击蓝框修改" : "未识别到文字，可拖动框选");
    } catch (e) {
      workerPromise = null;
      editor.notify("识别器加载失败，请检查网络；也可手动框选");
    } finally {
      scanning = false; $("scanBtn").disabled = false; $("scanBtn").textContent = "识别文字";
      $("rescanBtn").disabled = false;
    }
  }
  function median(a) {
    if (!a.length) return 0;
    a.sort((x,y)=>x-y); return a[Math.floor(a.length/2)];
  }
  function inkEstimate(r) {
    const source = editor.canvas, sw = source.width, sh = source.height;
    const x = clamp(Math.floor(r.x),0,sw-1), y = clamp(Math.floor(r.y),0,sh-1);
    const w = Math.max(1,Math.min(sw-x,Math.ceil(r.w))), h = Math.max(1,Math.min(sh-y,Math.ceil(r.h)));
    scratch.width = w; scratch.height = h; c.drawImage(source,x,y,w,h,0,0,w,h);
    const pixels = c.getImageData(0,0,w,h).data;
    const edges = [[],[],[]], step = Math.max(1,Math.floor((w+h)/120));
    function addEdge(px,py) {
      const i=(py*w+px)*4; for(let k=0;k<3;k++) edges[k].push(pixels[i+k]);
    }
    for(let px=0;px<w;px+=step) { addEdge(px,0); addEdge(px,h-1); }
    for(let py=0;py<h;py+=step) { addEdge(0,py); addEdge(w-1,py); }
    const bg=edges.map(median), samples=[];
    const stride=Math.max(1,Math.floor(w*h/16000));
    for(let p=0;p<w*h;p+=stride) {
      const i=p*4, d=Math.hypot(pixels[i]-bg[0],pixels[i+1]-bg[1],pixels[i+2]-bg[2]);
      samples.push({d,rgb:[pixels[i],pixels[i+1],pixels[i+2]]});
    }
    samples.sort((a,b)=>b.d-a.d);
    const top=samples.slice(0,Math.max(1,Math.floor(samples.length*.12)));
    const rgb=[0,1,2].map(k=>median(top.map(s=>s.rgb[k])));
    const peak=Math.max(12,samples[Math.floor(samples.length*.04)]?.d || 12);
    const mask = new Float32Array(96*40);
    for(let py=0;py<40;py++) for(let px=0;px<96;px++) {
      const sx=Math.min(w-1,Math.floor((px+.5)*w/96)), sy=Math.min(h-1,Math.floor((py+.5)*h/40));
      const i=(sy*w+sx)*4, d=Math.hypot(pixels[i]-bg[0],pixels[i+1]-bg[1],pixels[i+2]-bg[2]);
      mask[py*96+px]=clamp((d/peak-.2)/.65,0,1);
    }
    return {mask,color:"#"+rgb.map(v=>v.toString(16).padStart(2,"0")).join("")};
  }
  function metrics(id,weight,size,text) {
    c.font=font(id,weight,size); c.textBaseline="alphabetic";
    const m=c.measureText(text || "字");
    return {left:m.actualBoundingBoxLeft || 0, right:m.actualBoundingBoxRight || m.width,
      ascent:m.actualBoundingBoxAscent || size*.8, descent:m.actualBoundingBoxDescent || 0, width:m.width};
  }
  function matchFonts(r,text,estimate) {
    let best = {id:"sans",weight:"700",score:Infinity};
    if (!text) return best;
    for(const id of Object.keys(candidates)) for(const weight of ["400","700"]) {
      scratch.width=96; scratch.height=40;
      const m=metrics(id,weight,100,text), iw=Math.max(1,m.left+m.right), ih=Math.max(1,m.ascent+m.descent);
      c.save(); c.scale(96/iw,40/ih); c.font=font(id,weight,100);
      c.textBaseline="alphabetic"; c.fillStyle="#fff"; c.fillText(text,m.left,m.ascent); c.restore();
      const data=c.getImageData(0,0,96,40).data;
      let diff=0, sum=0;
      for(let i=0;i<96*40;i++) {
        const a=data[i*4+3]/255,b=estimate.mask[i];
        diff+=Math.abs(a-b); sum+=a+b;
      }
      const aspectPenalty=Math.abs(Math.log((iw/ih)/(r.w/r.h)))*.12;
      const score=diff/Math.max(1,sum)+aspectPenalty;
      if(score<best.score) best={id,weight,score};
    }
    return best;
  }
  function suggestedSize(r,id,weight,text) {
    const m=metrics(id,weight,100,text);
    return clamp(Math.round(r.h*100/Math.max(1,m.ascent+m.descent)),4,1000);
  }
  function fillFontOptions(chosen) {
    const select=$("matchFont"); select.replaceChildren();
    for(const [id,[label]] of Object.entries(candidates)) for(const weight of ["400","700"]) {
      select.add(new Option(label+" · "+(weight==="700"?"粗体":"常规"),id+":"+weight));
    }
    select.value=chosen.id+":"+chosen.weight;
  }
  function prepare(r,text) {
    const estimate=inkEstimate(r); match=matchFonts(r,text,estimate);
    fillFontOptions(match);
    $("matchColor").value=estimate.color;
    $("matchSize").value=suggestedSize(r,match.id,match.weight,text);
  }
  function open(r) {
    activeRegion=r;
    $("originalText").value=r.text || ""; $("replacementText").value=r.text || "";
    $("fontFile").value="";
    prepare(r,r.text || "");
    $("replaceDialog").showModal(); $("replacementText").focus(); $("replacementText").select();
  }
  $("originalText").addEventListener("change", () => {
    if(activeRegion) prepare(activeRegion,$("originalText").value);
  });
  $("matchFont").addEventListener("change", () => {
    if (!activeRegion) return;
    const [id,weight]=$("matchFont").value.split(":");
    $("matchSize").value=suggestedSize(activeRegion,id,weight,$("originalText").value);
  });
  $("fontFile").addEventListener("change", async e => {
    const file=e.target.files[0]; if(!file) return;
    try {
      const id="localfont"+(++customId);
      const face=new FontFace(id,await file.arrayBuffer(),{weight:"400"});
      await face.load(); document.fonts.add(face);
      candidates[id]=[file.name,'"'+id+'",sans-serif'];
      editor.registerFont(id,'"'+id+'",sans-serif',file.name);
      fillFontOptions({id,weight:"400"});
      $("matchSize").value=suggestedSize(activeRegion,id,"400",$("originalText").value);
      $("matchNote").textContent="已加载本地字体，可继续调整字号和颜色。";
    } catch(err) { $("matchNote").textContent="字体加载失败，请尝试其他字体文件。"; }
  });
  $("cancelReplace").onclick=()=>$("replaceDialog").close();
  $("replaceForm").onsubmit=e=>{
    e.preventDefault(); if(!activeRegion) return;
    const text=$("replacementText").value;
    if(!text.trim()) { editor.notify("请输入新文字"); return; }
    const r=activeRegion, [family,weight]=$("matchFont").value.split(":");
    const size=clamp(Math.round(+$("matchSize").value),4,1000);
    const original=$("originalText").value || text;
    const m=metrics(family,weight,size,original), inkWidth=Math.max(1,m.left+m.right);
    const scaleX=clamp(r.w/inkWidth,.65,1.5);
    // The editor uses a top baseline. Convert the original ink box to that origin.
    c.font=font(family,weight,size); c.textBaseline="top";
    const top=c.measureText(original), x=r.x+top.actualBoundingBoxLeft*scaleX;
    const y=r.y+top.actualBoundingBoxAscent;
    const ok=editor.apply(r,{text,family,weight,size,color:$("matchColor").value,opacity:100,
      x:Math.round(x),y:Math.round(y),scaleX});
    if(ok) { $("replaceDialog").close(); activeRegion=null; editor.notify("已替换文字，可在右侧继续调整"); }
  };
  $("scanBtn").onclick=()=>{ editor.activate(); scan(); };
  $("rescanBtn").onclick=()=>{ editor.activate(); scan(); };
  window.recognition={scan,open};
})();
