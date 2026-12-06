const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const root = path.join(__dirname, "..");
const context = vm.createContext({ Float64Array, Float32Array, Int32Array, Uint8Array, Math, Number, Array, Object, Infinity });
vm.runInContext(
  fs.readFileSync(path.join(root, "js/materials.js"), "utf8") + "\n" +
  fs.readFileSync(path.join(root, "js/heatTransfer.js"), "utf8"), context);
const api = vm.runInContext("({ solveSteadyBridge2D, compareSteadyBridge2D, buildSteadyBridgeGrid })", context);

function model(cellSizeM = 0.01) {
  const wallThicknessM = 0.20, insulationThicknessM = 0.08;
  const wallMaterial = { k: 1.95, zone: "wall" }, insulationMaterial = { k: 0.04, zone: "insulation" };
  return {
    cellSizeM, domainHeightM: 0.24, bracketHeightM: 0.04, metalThicknessM: 0.02, anchorDepthM: 0.04,
    thermalBreakLengthM: 0.04, wallThicknessM, insulationThicknessM,
    wallMaterial, insulationMaterial, metalMaterial: { name: "Aluminum", k: 160 },
    thermalBreakMaterial: { name: "Test insert", k: 0.25 },
    bracket: { positionM: 0.12 },
    outdoorC: -5, indoorC: 22, hOut: 10, hIn: 2.5,
    residualTolerance: 1e-7, maxIterations: 30000,
    reference: { wallU: 1 / (1 / 10 + insulationThicknessM / 0.04 + wallThicknessM / 1.95 + 1 / 2.5), lengthM: 0.24 }
  };
}

test("no-bracket wall converges, remains bounded, and satisfies the energy residual", () => {
  const result = api.solveSteadyBridge2D({ ...model(), bracket: { type: "none" } });
  assert.equal(result.converged, true);
  assert.ok(result.iterations > 0);
  assert.ok(result.residual <= result.residualTolerance);
  assert.ok(result.heatFlowPerLengthWPerM > 0);
  assert.ok(Math.abs(result.heatFlowPerLengthWPerM - result.indoorHeatFlowPerLengthWPerM) < 1e-3);
  assert.ok(result.temperatures.flat().every(t => t >= -5 && t <= 22));
  assert.ok(Number.isFinite(result.minIndoorSurfaceC));
  assert.ok(Number.isFinite(result.psiWPerMK));
});

test("ordinary and thermal-break brackets use distinct material cells and comparable conditions", () => {
  const results = api.compareSteadyBridge2D(model());
  assert.equal(results.noBracket.converged, true);
  assert.equal(results.ordinaryBracket.converged, true);
  assert.equal(results.thermalBreakBracket.converged, true);
  assert.ok(results.ordinaryBracket.heatFlowPerLengthWPerM > results.noBracket.heatFlowPerLengthWPerM);
  assert.ok(results.thermalBreakBracket.heatFlowPerLengthWPerM < results.ordinaryBracket.heatFlowPerLengthWPerM);
  assert.ok(results.ordinaryBracket.grid.cells.flat().some(c => c.zone === "bracketMetal"));
  assert.ok(results.thermalBreakBracket.grid.cells.flat().some(c => c.zone === "thermalBreak"));
});

test("mesh refinement runs the same case and exposes the change in heat flow", () => {
  const coarse = api.solveSteadyBridge2D({ ...model(0.02), bracket: { type: "metal" } });
  const fine = api.solveSteadyBridge2D({ ...model(0.01), bracket: { type: "metal" } });
  assert.equal(coarse.converged, true);
  assert.equal(fine.converged, true);
  const relativeChange = Math.abs(fine.heatFlowPerLengthWPerM - coarse.heatFlowPerLengthWPerM) / fine.heatFlowPerLengthWPerM;
  assert.ok(Number.isFinite(relativeChange));
  assert.ok(relativeChange < 0.5, `coarse/fine relative heat-flow change was ${(relativeChange * 100).toFixed(1)}%`);
});

test("nonconvergence and missing reference data never produce accepted results or psi", () => {
  const notConverged = api.solveSteadyBridge2D({ ...model(), bracket: { type: "none" }, maxIterations: 1, residualTolerance: 1e-14 });
  assert.equal(notConverged.converged, false);
  assert.equal(notConverged.temperatures, null);
  assert.equal(notConverged.heatFlowPerLengthWPerM, null);
  const noReference = api.solveSteadyBridge2D({ ...model(), reference: null, bracket: { type: "none" } });
  assert.equal(noReference.converged, true);
  assert.equal(noReference.psiWPerMK, null);
  assert.equal(noReference.reference.defined, false);
});

test("thermal-break properties remain required input instead of receiving a guessed conductivity", () => {
  const input = { ...model(), thermalBreakMaterial: {}, bracket: { type: "thermalBreak" } };
  const result = api.solveSteadyBridge2D(input);
  assert.equal(result.converged, false);
  assert.ok(result.missingInputs.includes("thermalBreakMaterial.k"));
});
