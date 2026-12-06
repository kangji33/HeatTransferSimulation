const TEMPERATURE_SCALE_MIN = -30;
const TEMPERATURE_SCALE_MAX = 40;

function temperatureColor(temp, min, max) {
  const p = max === min ? 0.5 : Math.max(0, Math.min(1, (temp - min) / (max - min)));
  // Ironbow-like thermal camera palette: black/purple -> red -> yellow -> white.
  const stops = [[8, 8, 18], [44, 13, 72], [114, 17, 94], [198, 30, 51], [244, 99, 20], [255, 202, 36], [255, 255, 226]];
  const v = p * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(v)), f = v - i;
  return stops[i].map((c, j) => Math.round(c + (stops[i + 1][j] - c) * f));
}

function drawTemperatureScale(canvas, min, max) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d"), width = canvas.width, height = canvas.height;
  const image = ctx.createImageData(width, height), pixels = image.data;
  for (let y = 0; y < height; y++) {
    const temp = max - (max - min) * y / Math.max(1, height - 1);
    const color = temperatureColor(temp, min, max);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      pixels[i] = color[0]; pixels[i + 1] = color[1]; pixels[i + 2] = color[2]; pixels[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function drawThermalSurface(canvas, snapshot, cfg, min, max) {
  if (!canvas || !snapshot?.facade) return;
  const ctx = canvas.getContext("2d"), width = canvas.width, height = canvas.height;
  const { nx, nz, x0, z0, winW, winH, frameCells } = snapshot.facadeGeometry, values = snapshot.facade;
  ctx.clearRect(0, 0, width, height); ctx.fillStyle = "#10151d"; ctx.fillRect(0, 0, width, height);
  const cellSize = Math.min((width - 68) / nx, (height - 52) / nz);
  const plotW = cellSize * nx, plotH = cellSize * nz;
  const left = (width - plotW) / 2, top = (height - plotH) / 2;
  const cellW = cellSize, cellH = cellSize;
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const color = temperatureColor(values[z * nx + x], min, max);
    ctx.fillStyle = `rgb(${color.join(",")})`;
    ctx.fillRect(left + x * cellW, top + z * cellH, Math.ceil(cellW), Math.ceil(cellH));
  }
  ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = Math.max(2, width / 500);
  ctx.strokeRect(left + x0 * cellW, top + z0 * cellH, winW * cellW, winH * cellH);
}

function drawTransientSection(canvas, snapshot, cfg, min, max) {
  if (!canvas || !snapshot?.temperatures) return;
  const ctx = canvas.getContext("2d"), width = canvas.width, height = canvas.height;
  const nx = snapshot.nx, ny = snapshot.ny, values = snapshot.temperatures;
  ctx.clearRect(0, 0, width, height); ctx.fillStyle = "#10151d"; ctx.fillRect(0, 0, width, height);
  const left = 96, top = 76, plotW = width - 126, plotH = height - 150;
  const cellW = plotW / nx, cellH = plotH / ny;
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#eef3fb";
  const zones = [[0, 24, "벽체"], [24, 26, "조인트"], [26, 33, "창틀"], [33, nx, "유리"]];
  ctx.font = "bold 18px Arial";
  for (const [start, end, label] of zones) {
    ctx.fillText(label, left + (start + end) * cellW / 2, 40);
  }
  ctx.fillStyle="#cbd6e5";ctx.font="12px Arial";
  const componentLabels=[];
  if(cfg.capstone)componentLabels.push("석재 캡스톤 설치");
  if(cfg.bracket)componentLabels.push(`알루미늄 브래킷 (k=160, 폭 ${cfg.bracketWidthMm} mm)`);
  ctx.fillText(`열 흐름 방향 · ${componentLabels.length?componentLabels.join(" · "):"추가 부재 없음"}`,left+plotW/2,61);
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) {
    const color = temperatureColor(values[x * ny + y], min, max);
    ctx.fillStyle = `rgb(${color.join(",")})`;
    ctx.fillRect(left + x * cellW, top + y * cellH, Math.ceil(cellW), Math.ceil(cellH));
  }
  // Directional arrows show the local heat-flow direction (-temperature gradient).
  ctx.save(); ctx.strokeStyle="rgba(255,255,255,.72)"; ctx.fillStyle="rgba(255,255,255,.82)"; ctx.lineWidth=1.5;
  const sx=Math.max(3,Math.floor(nx/9)), sy=Math.max(3,Math.floor(ny/7));
  for(let x=sx;x<nx-sx;x+=sx) for(let y=sy;y<ny-sy;y+=sy){
    const gx=values[(x+1)*ny+y]-values[(x-1)*ny+y], gy=values[x*ny+y+1]-values[x*ny+y-1];
    const mag=Math.hypot(gx,gy); if(mag<0.08) continue;
    const ux=-gx/mag, uy=-gy/mag, px=left+(x+.5)*cellW, py=top+(y+.5)*cellH, len=Math.min(13,Math.min(cellW,cellH)*.42);
    const ex=px+ux*len, ey=py+uy*len;
    ctx.beginPath();ctx.moveTo(px-ux*len*.35,py-uy*len*.35);ctx.lineTo(ex,ey);ctx.stroke();
    const angle=Math.atan2(uy,ux), head=4;
    ctx.beginPath();ctx.moveTo(ex,ey);ctx.lineTo(ex-head*Math.cos(angle-.55),ey-head*Math.sin(angle-.55));ctx.lineTo(ex-head*Math.cos(angle+.55),ey-head*Math.sin(angle+.55));ctx.closePath();ctx.fill();
  }
  ctx.restore();
  // Outline the cells whose material properties participate in this temperature solve.
  if(cfg.capstone){ctx.strokeStyle="#ffd65c";ctx.lineWidth=3;ctx.strokeRect(left+22*cellW,top,6*cellW,Math.max(5,cellH));}
  if(cfg.bracket){
    const insulationCells=Math.max(1,Math.ceil((cfg.insulationMm||100)/10));
    const widthCells=Math.max(1,Math.round((cfg.bracketWidthMm||40)/10));
    const start=Math.max(1,Math.min(24-widthCells-1,Math.round((24-widthCells-2)*(Number(cfg.bracketPosition||50)/100))));
    ctx.strokeStyle="#67e3d0";ctx.lineWidth=3;ctx.strokeRect(left+start*cellW,top,widthCells*cellW,Math.min(insulationCells,ny)*cellH);
  }
  ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 2; ctx.setLineDash([8, 5]);
  for (const x of [24, 26, 33]) { const px = left + x * cellW; ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, top + plotH); ctx.stroke(); }
  ctx.setLineDash([]); ctx.strokeStyle = "#d5deea"; ctx.lineWidth = 2; ctx.strokeRect(left, top, plotW, plotH);
  ctx.fillStyle = "#eef3fb"; ctx.font = "bold 15px Arial"; ctx.textAlign = "left";
  ctx.fillText(`외기측 ${cfg.outdoorC.toFixed(1)} °C`, 8, top + 14);
  ctx.fillText(`실내측 ${cfg.indoorC.toFixed(1)} °C`, 8, top + plotH - 14);
}

function drawChart(canvas, snapshots, index) {
  const ctx = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = "#10151d"; ctx.fillRect(0, 0, w, h);
  const values = snapshots.flatMap(s => { const v = s.facadeStats || s.stats; return [v.min, v.mean, v.max]; });
  const min = Math.min(...values) - 1, max = Math.max(...values) + 1;
  const L = 52, R = 15, T = 12, B = 28;
  ctx.strokeStyle = "#596474"; ctx.beginPath(); ctx.moveTo(L, T); ctx.lineTo(L, h - B); ctx.lineTo(w - R, h - B); ctx.stroke();
  const series = [["min", "#66aaff"], ["mean", "#ff9d42"], ["max", "#cb78ff"]];
  for (const [key, color] of series) {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
    snapshots.forEach((s, i) => {
      const x = L + i / (snapshots.length - 1 || 1) * (w - L - R);
      const stats = s.facadeStats || s.stats;
      const y = h - B - (stats[key] - min) / (max - min || 1) * (h - T - B);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
  }
  ctx.fillStyle = "#e8edf4"; ctx.font = "14px Arial";
  const current = snapshots[index].facadeStats || snapshots[index].stats;
  ctx.fillText(`최저 ${current.min.toFixed(1)} °C · 평균 ${current.mean.toFixed(1)} °C · 최고 ${current.max.toFixed(1)} °C`, L, h - 7);
  const x = L + index / (snapshots.length - 1 || 1) * (w - L - R);
  ctx.strokeStyle = "#fff"; ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, h - B); ctx.stroke();
}


// Steady-state bridge maps use the solver's row-major [y][x] temperature and material arrays directly.
function isSteadyBridgeVisualizationReady(result) {
  if (!result || result.converged !== true || !result.grid?.valid || !Array.isArray(result.temperatures)) return false;
  const { nx, ny, cells, dx } = result.grid;
  if (!(Number.isInteger(nx) && nx > 0 && Number.isInteger(ny) && ny > 0 && Number.isFinite(dx) && dx > 0)) return false;
  if (result.nx !== nx || result.ny !== ny || result.cellSizeM !== dx || result.temperatures.length !== ny || !Array.isArray(cells) || cells.length !== ny) return false;
  for (let y = 0; y < ny; y++) {
    if (!Array.isArray(result.temperatures[y]) || result.temperatures[y].length !== nx || !Array.isArray(cells[y]) || cells[y].length !== nx) return false;
    for (let x = 0; x < nx; x++) if (!Number.isFinite(result.temperatures[y][x]) || !cells[y][x] || typeof cells[y][x].zone !== "string") return false;
  }
  return true;
}

function getSteadyBridgeTemperatureRange(results) {
  if (!Array.isArray(results) || !results.length || !results.every(isSteadyBridgeVisualizationReady)) return null;
  let min = Infinity, max = -Infinity;
  for (const result of results) for (const row of result.temperatures) for (const value of row) {
    min = Math.min(min, value); max = Math.max(max, value);
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
}

function getSteadyBridgeCanvasLayout(result, width = 1000) {
  if (!isSteadyBridgeVisualizationReady(result) || !Number.isFinite(width) || width <= 0) return null;
  const margin = { left: 74, right: 28, top: 58, bottom: 34 };
  const cellSize = Math.min(28, (width - margin.left - margin.right) / result.nx);
  return { width, height: Math.ceil(margin.top + result.ny * cellSize + margin.bottom),
    left: margin.left, top: margin.top, cellSize,
    plotWidth: result.nx * cellSize, plotHeight: result.ny * cellSize };
}

function getSteadyBridgeCellInfo(result, x, y) {
  if (!isSteadyBridgeVisualizationReady(result) || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= result.nx || y < 0 || y >= result.ny) return null;
  const cell = result.grid.cells[y][x], zone = cell.zone;
  const material = cell.name || (zone === "thermalBreak" ? "열교 차단재" : zone === "bracketMetal" ? "알루미늄" : zone === "insulation" ? "단열재" : "벽체");
  const materialName = zone === "thermalBreak" ? `열교 차단재 (${material})`
    : zone === "bracketMetal" ? `금속 브래킷 (${material})`
    : zone === "insulation" ? `단열재 (${material})` : `벽체 (${material})`;
  return { x, y, temperatureC: result.temperatures[y][x], zone, materialName, cell };
}

function formatSteadyBridgeTooltip(info) {
  return info && Number.isFinite(info.temperatureC) ? `${info.temperatureC.toFixed(1)}°C · ${info.materialName}` : "";
}

function mapSteadyBridgeCanvasPoint(result, canvasX, canvasY, canvasWidth = 1000) {
  const layout = getSteadyBridgeCanvasLayout(result, canvasWidth);
  if (!layout || !Number.isFinite(canvasX) || !Number.isFinite(canvasY)) return null;
  const x = Math.floor((canvasX - layout.left) / layout.cellSize);
  const y = Math.floor((canvasY - layout.top) / layout.cellSize);
  if (canvasX < layout.left || canvasX >= layout.left + layout.plotWidth || canvasY < layout.top || canvasY >= layout.top + layout.plotHeight) return null;
  return getSteadyBridgeCellInfo(result, x, y);
}

function steadyBridgeTemperatureColor(value, min, max) {
  const p = max === min ? 0.5 : Math.max(0, Math.min(1, (value - min) / (max - min)));
  const stops = [[35, 75, 190], [35, 175, 220], [65, 190, 130], [245, 215, 65], [220, 55, 45]];
  const scaled = p * (stops.length - 1), index = Math.min(stops.length - 2, Math.floor(scaled)), blend = scaled - index;
  return stops[index].map((channel, i) => Math.round(channel + (stops[index + 1][i] - channel) * blend));
}

function steadyBridgeZoneColor(zone) {
  return zone === "bracketMetal" ? "#ffd45f" : zone === "thermalBreak" ? "#52e0c0"
    : zone === "insulation" ? "#85b9ff" : "#e7edf5";
}

function drawSteadyBridgeTemperatureMap(canvas, result, range) {
  if (!canvas || !isSteadyBridgeVisualizationReady(result) || !range || !Number.isFinite(range.min) || !Number.isFinite(range.max) || range.min > range.max) return false;
  const width = canvas.width || 1000, layout = getSteadyBridgeCanvasLayout(result, width), ctx = canvas.getContext("2d");
  if (!layout || !ctx) return false;
  canvas.height = layout.height;
  ctx.clearRect(0, 0, width, layout.height);
  ctx.fillStyle = "#10151d"; ctx.fillRect(0, 0, width, layout.height);
  for (let y = 0; y < result.ny; y++) for (let x = 0; x < result.nx; x++) {
    const color = steadyBridgeTemperatureColor(result.temperatures[y][x], range.min, range.max);
    ctx.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
    ctx.fillRect(layout.left + x * layout.cellSize, layout.top + y * layout.cellSize,
      Math.ceil(layout.cellSize), Math.ceil(layout.cellSize));
  }
  // Thin cell edges expose the solver mesh. Brighter lines mark actual material-zone changes.
  ctx.lineWidth = 0.55;
  for (let y = 0; y < result.ny; y++) for (let x = 0; x < result.nx; x++) {
    const cell = result.grid.cells[y][x], px = layout.left + x * layout.cellSize, py = layout.top + y * layout.cellSize;
    ctx.strokeStyle = "rgba(8,12,20,.28)"; ctx.strokeRect(px, py, layout.cellSize, layout.cellSize);
    if (x + 1 < result.nx && cell.zone !== result.grid.cells[y][x + 1].zone) {
      ctx.beginPath(); ctx.moveTo(px + layout.cellSize, py); ctx.lineTo(px + layout.cellSize, py + layout.cellSize);
      ctx.strokeStyle = steadyBridgeZoneColor(result.grid.cells[y][x + 1].zone); ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 0.55;
    }
    if (y + 1 < result.ny && cell.zone !== result.grid.cells[y + 1][x].zone) {
      ctx.beginPath(); ctx.moveTo(px, py + layout.cellSize); ctx.lineTo(px + layout.cellSize, py + layout.cellSize);
      ctx.strokeStyle = steadyBridgeZoneColor(result.grid.cells[y + 1][x].zone); ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 0.55;
    }
  }
  ctx.strokeStyle = "#eef3fb"; ctx.lineWidth = 1.5;
  ctx.strokeRect(layout.left, layout.top, layout.plotWidth, layout.plotHeight);
  ctx.fillStyle = "#eef3fb"; ctx.font = "bold 15px Arial"; ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left"; ctx.fillText("실외측", layout.left, 42);
  ctx.textAlign = "right"; ctx.fillText("실내측", layout.left + layout.plotWidth, 42);
  ctx.textAlign = "center"; ctx.fillStyle = "#cbd6e5"; ctx.font = "12px Arial";
  ctx.fillText("벽체 단면 · 계산 격자 셀", layout.left + layout.plotWidth / 2, layout.height - 8);
  return true;
}

function drawSteadyBridgeTemperatureLegend(canvas, range) {
  if (!canvas || !range || !Number.isFinite(range.min) || !Number.isFinite(range.max)) return false;
  const ctx = canvas.getContext("2d"); if (!ctx) return false;
  const width = canvas.width, height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  for (let x = 0; x < width; x++) {
    const value = range.min + (range.max - range.min) * x / Math.max(1, width - 1);
    const color = steadyBridgeTemperatureColor(value, range.min, range.max);
    ctx.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`; ctx.fillRect(x, 0, 1, height);
  }
  return true;
}

function clearSteadyBridgeVisualization(message = "계산 결과가 없습니다.") {
  if (typeof document === "undefined") return;
  for (const [canvasId, messageId] of [["steadyMetalTemperatureCanvas", "steadyMetalVisualMessage"], ["steadyBreakTemperatureCanvas", "steadyBreakVisualMessage"]]) {
    const canvas = document.getElementById(canvasId), output = document.getElementById(messageId);
    if (canvas) { const ctx = canvas.getContext("2d"); if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height); canvas.hidden = true; }
    if (output) { output.textContent = message; output.hidden = false; }
  }
  const legend = document.getElementById("steadyBridgeSharedLegend"); if (legend) legend.hidden = true;
}

function renderSteadyBridgeComparisonVisuals(comparison) {
  const ordinary = comparison?.ordinaryBracket, thermalBreak = comparison?.thermalBreakBracket;
  const range = getSteadyBridgeTemperatureRange([ordinary, thermalBreak]);
  if (!range) { clearSteadyBridgeVisualization("수렴한 온도 분포 결과가 없습니다."); return false; }
  const targets = [[ordinary, "steadyMetalTemperatureCanvas", "steadyMetalVisualMessage"],
    [thermalBreak, "steadyBreakTemperatureCanvas", "steadyBreakVisualMessage"]];
  for (const [result, canvasId, messageId] of targets) {
    const canvas = document.getElementById(canvasId), output = document.getElementById(messageId);
    if (!canvas || !drawSteadyBridgeTemperatureMap(canvas, result, range)) {
      clearSteadyBridgeVisualization("온도 분포를 표시할 수 없습니다."); return false;
    }
    canvas.hidden = false; output.hidden = true; output.textContent = "";
  }
  const legend = document.getElementById("steadyBridgeSharedLegend");
  const legendCanvas = document.getElementById("steadyBridgeLegendCanvas");
  if (legend && legendCanvas) {
    drawSteadyBridgeTemperatureLegend(legendCanvas, range);
    document.getElementById("steadyBridgeLegendMin").textContent = `${range.min.toFixed(1)}°C`;
    document.getElementById("steadyBridgeLegendMax").textContent = `${range.max.toFixed(1)}°C`;
    legend.hidden = false;
  }
  return true;
}
