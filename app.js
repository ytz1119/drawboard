(() => {
  /** @type {HTMLCanvasElement} */
  const canvas = document.getElementById("canvas");
  const statusEl = document.getElementById("status");
  const hintEl = document.getElementById("hint");

  const toolPenBtn = document.getElementById("toolPen");
  const toolEraserBtn = document.getElementById("toolEraser");
  const colorEl = document.getElementById("color");
  const sizeEl = document.getElementById("size");
  const sizeOutEl = document.getElementById("sizeOut");
  const bgEl = document.getElementById("background");
  const undoBtn = document.getElementById("undo");
  const redoBtn = document.getElementById("redo");
  const clearBtn = document.getElementById("clear");
  const exportBtn = document.getElementById("export");

  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d", { alpha: false }));
  const inkCanvas = document.createElement("canvas");
  const inkCtx = /** @type {CanvasRenderingContext2D} */ (inkCanvas.getContext("2d", { alpha: true }));

  const state = {
    tool: /** @type {"pen" | "eraser"} */ ("pen"),
    color: colorEl.value,
    size: Number(sizeEl.value),
    background: bgEl.value,
    isDrawing: false,
    pointerId: /** @type {number | null} */ (null),
    last: /** @type {{x:number,y:number} | null} */ (null),
    lastRaw: /** @type {{x:number,y:number} | null} */ (null),
    shiftLineAnchor: /** @type {{x:number,y:number} | null} */ (null),
    dpr: Math.max(1, Math.min(3, window.devicePixelRatio || 1)),
    hideHintAt: 0,
  };

  /** @type {ImageData[]} */
  const undoStack = [];
  /** @type {ImageData[]} */
  const redoStack = [];
  const MAX_HISTORY = 50;

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function cssPxToCanvas(px) {
    return px * state.dpr;
  }

  function now() {
    return performance.now();
  }

  function fitCanvasToBoard() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * state.dpr));
    const h = Math.max(1, Math.floor(rect.height * state.dpr));

    if (canvas.width === w && canvas.height === h && inkCanvas.width === w && inkCanvas.height === h) return;

    const prevInk = snapshotInk();
    const prevInkW = inkCanvas.width;
    const prevInkH = inkCanvas.height;

    canvas.width = w;
    canvas.height = h;
    inkCanvas.width = w;
    inkCanvas.height = h;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    inkCtx.imageSmoothingEnabled = true;
    inkCtx.imageSmoothingQuality = "high";

    if (prevInk) {
      const off = document.createElement("canvas");
      off.width = prevInkW || prevInk.width;
      off.height = prevInkH || prevInk.height;
      const octx = off.getContext("2d", { alpha: true });
      octx.putImageData(prevInk, 0, 0);
      inkCtx.clearRect(0, 0, w, h);
      inkCtx.drawImage(off, 0, 0, w, h);
    } else {
      inkCtx.clearRect(0, 0, w, h);
    }

    render();
  }

  function drawBackgroundOnly() {
    // 画布采用 alpha:false，先铺白底，保证导出一致
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (state.background === "grid") {
      const step = cssPxToCanvas(24);
      ctx.strokeStyle = "rgba(17,24,39,.08)";
      ctx.lineWidth = Math.max(1, cssPxToCanvas(1));
      ctx.beginPath();
      for (let x = 0; x <= canvas.width; x += step) {
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, canvas.height);
      }
      for (let y = 0; y <= canvas.height; y += step) {
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(canvas.width, y + 0.5);
      }
      ctx.stroke();
    } else if (state.background === "dots") {
      const step = cssPxToCanvas(22);
      const r = cssPxToCanvas(1.2);
      ctx.fillStyle = "rgba(17,24,39,.10)";
      for (let y = step / 2; y < canvas.height; y += step) {
        for (let x = step / 2; x < canvas.width; x += step) {
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  function render() {
    drawBackgroundOnly();
    ctx.drawImage(inkCanvas, 0, 0);
  }

  function snapshotInk() {
    if (!inkCanvas.width || !inkCanvas.height) return null;
    try {
      return inkCtx.getImageData(0, 0, inkCanvas.width, inkCanvas.height);
    } catch {
      return null;
    }
  }

  function pushHistory() {
    const img = snapshotInk();
    if (!img) return;
    undoStack.push(img);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
    updateHistoryButtons();
  }

  function restore(img) {
    inkCtx.putImageData(img, 0, 0);
    render();
  }

  function updateHistoryButtons() {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
  }

  function setTool(tool) {
    state.tool = tool;
    const isPen = tool === "pen";
    toolPenBtn.classList.toggle("btn--primary", isPen);
    toolEraserBtn.classList.toggle("btn--primary", !isPen);
    toolPenBtn.setAttribute("aria-pressed", String(isPen));
    toolEraserBtn.setAttribute("aria-pressed", String(!isPen));
    canvas.style.cursor = isPen ? "crosshair" : "cell";
    setStatus(isPen ? "画笔模式" : "橡皮模式");
  }

  function getPointFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * state.dpr;
    const y = (e.clientY - rect.top) * state.dpr;
    return { x, y };
  }

  function effectiveLineWidth(e) {
    // 压感（0~1），在没有压感时通常为 0 或 0.5
    const pressure = typeof e.pressure === "number" ? e.pressure : 0.5;
    const p = pressure > 0 ? pressure : 0.5;
    const base = cssPxToCanvas(state.size);
    const scale = 0.55 + p * 0.9; // 约 0.55~1.45
    return Math.max(cssPxToCanvas(1), base * scale);
  }

  function beginStroke(e) {
    if (state.isDrawing) return;
    fitCanvasToBoard();
    pushHistory();
    state.isDrawing = true;
    state.pointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);

    const p = getPointFromEvent(e);
    state.last = p;
    state.lastRaw = p;
    state.shiftLineAnchor = p;

    inkCtx.save();
    inkCtx.lineCap = "round";
    inkCtx.lineJoin = "round";
    inkCtx.miterLimit = 2;
    inkCtx.globalCompositeOperation = state.tool === "eraser" ? "destination-out" : "source-over";
    inkCtx.strokeStyle = state.color;
    inkCtx.lineWidth = effectiveLineWidth(e);
    inkCtx.beginPath();
    inkCtx.moveTo(p.x, p.y);

    state.hideHintAt = now() + 500;
    setStatus("绘制中…");
  }

  function drawTo(p, e) {
    if (!state.isDrawing || state.pointerId !== e.pointerId || !state.last) return;

    const useLine = e.shiftKey && state.shiftLineAnchor;
    if (useLine) {
      const a = state.shiftLineAnchor;
      inkCtx.lineWidth = effectiveLineWidth(e);
      inkCtx.beginPath();
      inkCtx.moveTo(a.x, a.y);
      inkCtx.lineTo(p.x, p.y);
      inkCtx.stroke();
      state.last = p;
      render();
      return;
    }

    // 简单平滑：取中点做二次贝塞尔
    const prev = state.last;
    const mid = { x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2 };
    inkCtx.lineWidth = effectiveLineWidth(e);
    inkCtx.quadraticCurveTo(prev.x, prev.y, mid.x, mid.y);
    inkCtx.stroke();
    state.last = p;
    state.lastRaw = p;
    render();
  }

  function endStroke(e) {
    if (!state.isDrawing || state.pointerId !== e.pointerId) return;
    state.isDrawing = false;
    state.pointerId = null;
    state.last = null;
    state.lastRaw = null;
    state.shiftLineAnchor = null;
    inkCtx.restore();
    render();
    updateHistoryButtons();
    setStatus("就绪");
  }

  function clearBoard() {
    fitCanvasToBoard();
    pushHistory();
    inkCtx.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
    render();
    setStatus("已清空");
  }

  function undo() {
    const prev = undoStack.pop();
    if (!prev) return;
    const cur = snapshotInk();
    if (cur) redoStack.push(cur);
    restore(prev);
    updateHistoryButtons();
    setStatus("已撤销");
  }

  function redo() {
    const next = redoStack.pop();
    if (!next) return;
    const cur = snapshotInk();
    if (cur) undoStack.push(cur);
    restore(next);
    updateHistoryButtons();
    setStatus("已重做");
  }

  function exportPNG() {
    fitCanvasToBoard();
    render();
    const link = document.createElement("a");
    const ts = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const name =
      `drawboard-${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}` +
      `-${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}.png`;
    link.download = name;
    link.href = canvas.toDataURL("image/png");
    link.click();
    setStatus("已导出 PNG");
  }

  function applyBackground(newBg) {
    if (newBg === state.background) return;
    state.background = newBg;
    render();
    setStatus("背景已切换");
  }

  function maybeHideHint() {
    if (!hintEl) return;
    if (state.hideHintAt && now() > state.hideHintAt) {
      hintEl.style.display = "none";
      state.hideHintAt = 0;
    }
  }

  // UI wiring
  setTool("pen");
  updateHistoryButtons();
  sizeOutEl.textContent = String(state.size);

  toolPenBtn.addEventListener("click", () => setTool("pen"));
  toolEraserBtn.addEventListener("click", () => setTool("eraser"));
  colorEl.addEventListener("input", () => {
    state.color = colorEl.value;
  });
  sizeEl.addEventListener("input", () => {
    state.size = Number(sizeEl.value);
    sizeOutEl.textContent = String(state.size);
  });
  bgEl.addEventListener("change", () => applyBackground(bgEl.value));
  undoBtn.addEventListener("click", undo);
  redoBtn.addEventListener("click", redo);
  clearBtn.addEventListener("click", clearBoard);
  exportBtn.addEventListener("click", exportPNG);

  // Pointer events
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0) return; // 仅左键
    beginStroke(e);
    maybeHideHint();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!state.isDrawing) return;
    drawTo(getPointFromEvent(e), e);
    maybeHideHint();
  });
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
  canvas.addEventListener("pointerleave", (e) => {
    // 不强制结束，避免绘制到边缘抖动；但如果捕获丢失也能自然结束
    if (!canvas.hasPointerCapture(e.pointerId)) endStroke(e);
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;

    if (key === "z") {
      e.preventDefault();
      undo();
    } else if (key === "y") {
      e.preventDefault();
      redo();
    } else if (key === "s") {
      // 防止浏览器保存网页，改为导出
      e.preventDefault();
      exportPNG();
    }
  });

  // Resize
  const ro = new ResizeObserver(() => {
    fitCanvasToBoard();
  });
  ro.observe(canvas);
  window.addEventListener("resize", () => {
    // DPR 变化（拖动窗口到不同缩放屏）时同步
    state.dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    fitCanvasToBoard();
  });

  // Init
  fitCanvasToBoard();
  render();
  setStatus("就绪");
})();

