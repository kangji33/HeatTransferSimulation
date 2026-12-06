const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const root = path.join(__dirname, "..");
const context = vm.createContext({ Float64Array, Float32Array, Int32Array, Uint8Array, Math, Number, Array, Object, Infinity });
vm.runInContext(
  fs.readFileSync(path.join(root, "js/materials.js"), "utf8") + "\n" +
  fs.readFileSync(path.join(root, "js/heatTransfer.js"), "utf8") + "\n" +
  fs.readFileSync(path.join(root, "js/steadyBridgeUI.js"), "utf8"), context);
const api = vm.runInContext("({ buildSteadyBridgeModel, calculateSteadyBridgeComparison, solveSteadyBridge2D, compareSteadyBridge2D, validateSteadyBridgeFormInputs })", context);

function fixture() {
  return {
    config: { material: "concrete", thicknessMm: 200, insulationMm: 100 },
    inputs: { bracketType: "metal", bracketWidthMm: 40, bracketHeightMm: 40, bracketPositionPct: 50,
      metalThicknessMm: 10, thermalBreakThicknessMm: 10, thermalBreakK: 0.25,
      referenceWallU: 0.3, referenceLengthMm: 240, cellSizeMm: 10 },
    boundary: { outdoorC: -5, indoorC: 22, hOut: 10, hIn: 2.5 }
  };
}

test("thermal-break conductivity is required and non-positive values are rejected", () => {
  for (const k of [undefined, 0, -0.2]) {
    const { config, inputs, boundary } = fixture();
    inputs.thermalBreakK = k;
    const outcome = api.calculateSteadyBridgeComparison(config, inputs, boundary);
    assert.equal(outcome.ok, false);
    assert.match(outcome.errors.join(" "), /열교 차단재 열전도율/);
    assert.equal(outcome.comparison, null);
  }
});

test("negative bracket dimensions are rejected before calculation", () => {
  for (const [key, value] of [["bracketWidthMm", -1], ["bracketHeightMm", -5], ["metalThicknessMm", -2], ["thermalBreakThicknessMm", -1]]) {
    const { config, inputs, boundary } = fixture();
    inputs[key] = value;
    const outcome = api.calculateSteadyBridgeComparison(config, inputs, boundary);
    assert.equal(outcome.ok, false, key);
    assert.equal(outcome.comparison, null, key);
  }
});

test("missing environment conditions are rejected", () => {
  const { config, inputs, boundary } = fixture();
  delete boundary.hIn;
  const outcome = api.calculateSteadyBridgeComparison(config, inputs, boundary);
  assert.equal(outcome.ok, false);
  assert.match(outcome.errors.join(" "), /내부 대류 열전달계수/);
  assert.equal(outcome.comparison, null);
});

test("comparison uses the selected wall, insulation, geometry, mesh and shared boundary conditions", () => {
  const { config, inputs, boundary } = fixture();
  const prepared = api.buildSteadyBridgeModel(config, inputs, boundary);
  assert.equal(prepared.valid, true);
  assert.equal(prepared.model.wallMaterial.k, 1.95);
  assert.equal(prepared.model.insulationMaterial.k, 0.04);
  assert.equal(prepared.model.anchorDepthM, 0.04);
  assert.equal(prepared.model.bracketHeightM, 0.04);
  assert.equal(prepared.model.metalThicknessM, 0.01);
  assert.equal(prepared.model.thermalBreakThicknessM, 0.01);
  assert.ok(Math.abs(prepared.model.positionM - 0.12) < 1e-12);
  assert.equal(prepared.model.outdoorC, -5);
  assert.equal(prepared.model.indoorC, 22);
  assert.equal(prepared.model.hOut, 10);
  assert.equal(prepared.model.hIn, 2.5);
  const outcome = api.calculateSteadyBridgeComparison(config, inputs, boundary);
  assert.equal(outcome.ok, true);
  const { conditions, ordinaryBracket, thermalBreakBracket } = outcome.comparison;
  assert.equal(conditions.wallMaterial.k, 1.95);
  assert.equal(conditions.insulationMaterial.k, 0.04);
  assert.equal(conditions.outdoorC, -5);
  assert.equal(conditions.indoorC, 22);
  assert.equal(conditions.hOut, 10);
  assert.equal(conditions.hIn, 2.5);
  assert.equal(ordinaryBracket.cellSizeM, thermalBreakBracket.cellSizeM);
  assert.equal(ordinaryBracket.nx, thermalBreakBracket.nx);
  assert.equal(ordinaryBracket.ny, thermalBreakBracket.ny);
  assert.equal(ordinaryBracket.grid.heightM, thermalBreakBracket.grid.heightM);
  assert.ok(ordinaryBracket.heatFlowPerLengthWPerM > thermalBreakBracket.heatFlowPerLengthWPerM);
});

test("nonconverged steady solution has no accepted temperatures or heat flow", () => {
  const { config, inputs, boundary } = fixture();
  const prepared = api.buildSteadyBridgeModel(config, inputs, boundary);
  const failed = api.solveSteadyBridge2D({ ...prepared.model, bracket: { type: "metal", positionM: prepared.model.positionM }, maxIterations: 1, residualTolerance: 1e-14 });
  assert.equal(failed.converged, false);
  assert.equal(failed.temperatures, null);
  assert.equal(failed.heatFlowPerLengthWPerM, null);
  assert.equal(failed.psiWPerMK, null);
});

test("invalid form values prevent both solver and comparer from being called", () => {
  const invalidCases = [
    inputs => { inputs.thermalBreakK = undefined; },
    inputs => { inputs.thermalBreakK = 0; },
    inputs => { inputs.thermalBreakK = -1; },
    inputs => { inputs.bracketWidthMm = NaN; },
    inputs => { inputs.bracketHeightMm = -10; },
    inputs => { inputs.metalThicknessMm = -1; },
    inputs => { inputs.thermalBreakThicknessMm = -1; }
  ];
  for (const invalidate of invalidCases) {
    const { config, inputs, boundary } = fixture();
    invalidate(inputs);
    let solverCalls = 0, comparerCalls = 0;
    const result = api.calculateSteadyBridgeComparison(config, inputs, boundary, {
      solver: () => { solverCalls++; throw new Error("solver must not run"); },
      comparer: () => { comparerCalls++; throw new Error("comparer must not run"); }
    });
    assert.equal(result.ok, false);
    assert.equal(result.comparison, null);
    assert.equal(solverCalls, 0);
    assert.equal(comparerCalls, 0);
  }
  {
    const { config, inputs, boundary } = fixture();
    boundary.outdoorC = NaN;
    let solverCalls = 0, comparerCalls = 0;
    const result = api.calculateSteadyBridgeComparison(config, inputs, boundary, {
      solver: () => { solverCalls++; },
      comparer: () => { comparerCalls++; }
    });
    assert.equal(result.ok, false);
    assert.equal(solverCalls, 0);
    assert.equal(comparerCalls, 0);
  }
});

test("valid inputs run the comparison and its three solver cases", () => {
  const { config, inputs, boundary } = fixture();
  let solverCalls = 0;
  const result = api.calculateSteadyBridgeComparison(config, inputs, boundary, {
    solver: () => {
      solverCalls++;
      return { converged: true, iterations: 3, residual: 0, nx: 1, ny: 1,
        cellSizeM: 0.01, grid: { heightM: 0.24 }, heatFlowPerLengthWPerM: 1,
        psiWPerMK: null, minIndoorSurfaceC: 18 };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(solverCalls, 3);
});

test("main screen restores the surface-time tab and side-by-side bracket comparison", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const main = fs.readFileSync(path.join(root, "js/main.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "css/style.css"), "utf8");
  const heatTransfer = fs.readFileSync(path.join(root, "js/heatTransfer.js"), "utf8");
  assert.match(html, /id="steadyMetalTemperatureCanvas"/);
  assert.match(html, /id="steadyBreakTemperatureCanvas"/);
  assert.doesNotMatch(html, /id="steadyTemperatureCanvas"/);
  assert.match(html, /id="steadyBracketType"/);
  assert.doesNotMatch(html, /id="runSteadyBridge"/);
  assert.match(html, /class="transient-section analysis-tab-panel hidden" id="transientTab"/);
  assert.match(html, /id="thermalCanvas"/);
  assert.match(html, /id="timeSlider"/);
  assert.match(html, /id="chartCanvas"/);
  assert.doesNotMatch(css, /#transientTab \.timeline,#transientTab \.charts\{display:none!important\}/);
  assert.match(main, /renderSteadyBridgeComparison\(\)/);
  assert.match(main, /result=simulateWall\(config\)/);
  assert.match(main, /renderSteadyBridgeComparisonVisuals\(outcome\.comparison\)/);
  assert.match(heatTransfer, /function compareSteadyBridge2D\(/);
});

test("temperature display uses the degree Celsius symbol", () => {
  const main = fs.readFileSync(path.join(root, "js/main.js"), "utf8");
  const visualization = fs.readFileSync(path.join(root, "js/visualization.js"), "utf8");
  const bridge = fs.readFileSync(path.join(root, "js/thermalBridge.js"), "utf8");
  assert.match(main, /\$\{value\.toFixed\(1\)\} °C/);
  assert.match(main, /\$\{max\.toFixed\(1\)\} °C/);
  assert.match(visualization, /최저 \$\{current\.min\.toFixed\(1\)\} °C/);
  assert.match(bridge, /minIndoorSurfaceC\.toFixed\(2\).*°C/);
  assert.doesNotMatch(`${main}\n${visualization}\n${bridge}`, /째C/);
});

test("all requested UI source files are valid UTF-8 and declare UTF-8 in HTML", () => {
  const files = ["index.html", "css/style.css", "js/main.js", "js/materials.js", "js/heatTransfer.js",
    "js/thermalBridge.js", "js/steadyBridgeUI.js", "js/visualization.js"];
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(root, file));
    assert.doesNotThrow(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes), file);
  }
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /<meta charset="utf-8">/i);
  const visibleHtml = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, "");
  assert.doesNotMatch(visibleHtml, /\?{2,}|[?][\uac00-\ud7af]|[\uac00-\ud7af][?]/);
  const combined = files.map(file => fs.readFileSync(path.join(root, file), "utf8")).join("\n");
  for (const brokenFragment of ["째C", "쨌", "踰쎌", "釉뚮", "李쏀", "怨꾩"]) {
    assert.equal(combined.includes(brokenFragment), false, `found broken text fragment: ${brokenFragment}`);
  }
});
