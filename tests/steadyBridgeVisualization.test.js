const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const root = path.join(__dirname, "..");
const elements = new Map();
function mockCanvas(id, width = 1000, height = 600) {
  const fills = [];
  const ctx = { fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", textBaseline: "", textAlign: "",
    clearRect() {}, fillRect(...args) { fills.push({ color: this.fillStyle, args }); }, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillText() {} };
  const element = { id, width, height, hidden: false, textContent: "", fills, ctx,
    getContext() { return ctx; } };
  elements.set(id, element);
  return element;
}
const document = { getElementById: id => elements.get(id) || null };
const context = vm.createContext({ Float64Array, Float32Array, Int32Array, Uint8Array, Math, Number, Array, Object, Infinity, document });
for (const file of ["js/materials.js", "js/heatTransfer.js", "js/steadyBridgeUI.js", "js/visualization.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
}
const api = vm.runInContext(`({compareSteadyBridge2D,getSteadyBridgeTemperatureRange,getSteadyBridgeCellInfo,
  getSteadyBridgeCanvasLayout,mapSteadyBridgeCanvasPoint,formatSteadyBridgeTooltip,steadyBridgeTemperatureColor,
  drawSteadyBridgeTemperatureMap,renderSteadyBridgeComparisonVisuals,clearSteadyBridgeVisualization})`, context);

function comparison() {
  const wallThicknessM = 0.20, insulationThicknessM = 0.08;
  return api.compareSteadyBridge2D({
    cellSizeM: 0.01, domainHeightM: 0.24, bracketHeightM: 0.04, metalThicknessM: 0.02,
    anchorDepthM: 0.04, thermalBreakLengthM: 0.04, wallThicknessM, insulationThicknessM,
    wallMaterial: { name: "Concrete", k: 1.95, zone: "wall" },
    insulationMaterial: { name: "Insulation", k: 0.04, zone: "insulation" },
    metalMaterial: { name: "Aluminum", k: 160 }, thermalBreakMaterial: { name: "Insert", k: 0.25 },
    bracket: { positionM: 0.12 }, outdoorC: -5, indoorC: 22, hOut: 10, hIn: 2.5,
    residualTolerance: 1e-7, maxIterations: 30000
  });
}

test("visual mapping reads actual [y][x] solver temperatures and material cells", () => {
  const data = comparison(), ordinary = data.ordinaryBracket;
  assert.equal(ordinary.converged, true);
  assert.equal(ordinary.temperatures.length, ordinary.grid.ny);
  assert.equal(ordinary.grid.cells.length, ordinary.grid.ny);
  const target = ordinary.grid.cells.flatMap((row, y) => row.map((cell, x) => ({ cell, x, y })))
    .find(entry => entry.cell.zone === "bracketMetal");
  assert.ok(target);
  const info = api.getSteadyBridgeCellInfo(ordinary, target.x, target.y);
  assert.equal(info.temperatureC, ordinary.temperatures[target.y][target.x]);
  assert.equal(info.zone, target.cell.zone);
  assert.match(info.materialName, /금속 브래킷/);
  assert.match(api.formatSteadyBridgeTooltip(info), /^-?\d+\.\d°C · 금속 브래킷/);
  const layout = api.getSteadyBridgeCanvasLayout(ordinary, 1000);
  const mapped = api.mapSteadyBridgeCanvasPoint(ordinary, layout.left + (target.x + 0.5) * layout.cellSize,
    layout.top + (target.y + 0.5) * layout.cellSize, 1000);
  assert.deepEqual({ x: mapped.x, y: mapped.y, t: mapped.temperatureC },
    { x: target.x, y: target.y, t: ordinary.temperatures[target.y][target.x] });
});

test("paired maps share one temperature range and render solver-dependent colors", () => {
  const data = comparison(), range = api.getSteadyBridgeTemperatureRange([data.ordinaryBracket, data.thermalBreakBracket]);
  assert.ok(range.max > range.min);
  assert.notDeepEqual(api.steadyBridgeTemperatureColor(range.min, range.min, range.max),
    api.steadyBridgeTemperatureColor(range.max, range.min, range.max));
  const metal = mockCanvas("steadyMetalTemperatureCanvas"), broken = mockCanvas("steadyBreakTemperatureCanvas");
  mockCanvas("steadyBridgeLegendCanvas", 420, 18);
  for (const id of ["steadyMetalVisualMessage", "steadyBreakVisualMessage", "steadyBridgeSharedLegend", "steadyBridgeLegendMin", "steadyBridgeLegendMax"])
    elements.set(id, { id, hidden: false, textContent: "" });
  assert.equal(api.renderSteadyBridgeComparisonVisuals(data), true);
  assert.equal(metal.hidden, false); assert.equal(broken.hidden, false);
  assert.equal(elements.get("steadyBridgeLegendMin").textContent, `${range.min.toFixed(1)}°C`);
  assert.equal(elements.get("steadyBridgeLegendMax").textContent, `${range.max.toFixed(1)}°C`);
  const actualCellColor = api.steadyBridgeTemperatureColor(data.ordinaryBracket.temperatures[0][0], range.min, range.max);
  assert.ok(metal.fills.some(fill => fill.color === `rgb(${actualCellColor.join(",")})`));
  assert.ok(broken.fills.length > 0);
});

test("failed or nonconverged results clear previously drawn distributions", () => {
  const metal = mockCanvas("steadyMetalTemperatureCanvas"), broken = mockCanvas("steadyBreakTemperatureCanvas");
  const legend = { hidden: false }; elements.set("steadyBridgeSharedLegend", legend);
  for (const id of ["steadyMetalVisualMessage", "steadyBreakVisualMessage"]) elements.set(id, { hidden: true, textContent: "" });
  assert.equal(api.renderSteadyBridgeComparisonVisuals({ ordinaryBracket: { converged: false }, thermalBreakBracket: null }), false);
  assert.equal(metal.hidden, true); assert.equal(broken.hidden, true); assert.equal(legend.hidden, true);
  assert.match(elements.get("steadyMetalVisualMessage").textContent, /수렴한 온도/);
});

test("rendering refreshes from changed temperature arrays rather than cached display values", () => {
  const data = comparison(), range = api.getSteadyBridgeTemperatureRange([data.ordinaryBracket, data.thermalBreakBracket]);
  const canvas = mockCanvas("refresh-check");
  api.drawSteadyBridgeTemperatureMap(canvas, data.ordinaryBracket, range);
  const before = canvas.fills.filter(fill => fill.args[0] >= 74 && fill.args[1] >= 58).map(fill => fill.color);
  data.ordinaryBracket.temperatures[0][0] = range.max;
  api.drawSteadyBridgeTemperatureMap(canvas, data.ordinaryBracket, range);
  const after = canvas.fills.slice(before.length + 2).filter(fill => fill.args[0] >= 74 && fill.args[1] >= 58).map(fill => fill.color);
  assert.notDeepEqual(after.slice(0, data.ordinaryBracket.nx), before.slice(0, data.ordinaryBracket.nx));
});
