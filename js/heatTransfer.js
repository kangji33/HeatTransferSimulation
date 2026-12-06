// Explicit 2D transient finite-volume model of a representative wall-to-jamb section.
// Coordinates: x runs from opaque wall toward the opening; y runs outdoors to indoors.
// The model is a sectional approximation, not a full-height 3D window simulation.
const WINDOW_MATERIALS = {
  glass: { k: 1.0, rho: 2500, cp: 750 },
  air: { k: 0.026, rho: 1.2, cp: 1005 },
  argon: { k: 0.018, rho: 1.66, cp: 520 },
  aluminum: { k: 160, rho: 2700, cp: 900 },
  pvc: { k: 0.17, rho: 1400, cp: 1000 },
  foam: { k: 0.023, rho: 35, cp: 1470 }
};
const LOW_E_EMISSIVITY = 0.08;
// Material data used only by the dedicated steady 2D bridge model. The
// thermal-break conductivity is intentionally not assigned a guessed value.
const STEADY_BRIDGE_MATERIALS = Object.freeze({
  aluminum: Object.freeze({ name: "Aluminum", k: 160 }),
  thermalBreak: Object.freeze({ name: "Thermal-break insert", k: null })
});
const WALL_INSULATION_MATERIAL = Object.freeze({ k: 0.04, rho: 30, cp: 1400 });
const frameStartIndex = (totalCells, frameCells, position, insulationCells) => {
  const maxStart = Math.max(0, totalCells - frameCells);
  if (position === "inner") return maxStart;
  if (position === "center") return Math.max(0, Math.min(maxStart, Math.floor(insulationCells + (totalCells - insulationCells - frameCells) / 2)));
  return Math.max(0, Math.min(maxStart, insulationCells));
};

/**
 * Solve a user-defined wall/bracket 2D steady conduction unit cell.
 * Coordinates: x is through the wall (outdoors -> indoors); y is along the
 * facade. Each grid cell stores the same material record used by renderers.
 *
 * `model` dimensions are explicit inputs because no bracket pitch, profile,
 * or thermal-break product data are defined by the existing UI.
 */
function buildSteadyBridgeGrid(model) {
  const bracketType = model.bracket?.type || "none";
  const required = ["cellSizeM", "domainHeightM"];
  if (bracketType !== "none") required.push("bracketHeightM", "metalThicknessM", "anchorDepthM");
  if (bracketType === "thermalBreak") required.push("thermalBreakLengthM");
  const missing = required.filter(key => !(Number.isFinite(model[key]) && model[key] > 0));
  // An omitted position uses the domain center below; an explicitly supplied
  // position must be finite and within the generated domain.
  if (bracketType !== "none" && model.bracket?.positionM !== undefined &&
      !(Number.isFinite(model.bracket.positionM) && model.bracket.positionM >= 0)) missing.push("bracket.positionM");
  if (missing.length) return { valid: false, missing, cells: null };
  const wallThicknessM = model.wallThicknessM, insulationThicknessM = model.insulationThicknessM;
  if (![wallThicknessM, insulationThicknessM].every(v => Number.isFinite(v) && v > 0)) {
    return { valid: false, missing: ["wallThicknessM", "insulationThicknessM"], cells: null };
  }
  const dx = model.cellSizeM, nx = Math.ceil((wallThicknessM + insulationThicknessM) / dx);
  const ny = Math.ceil(model.domainHeightM / dx), actualWidth = nx * dx, actualHeight = ny * dx;
  if (ny < 3 || nx < 3) return { valid: false, missing: ["domain resolution"], cells: null };
  const wall = model.wallMaterial, insulation = model.insulationMaterial;
  if (![wall, insulation].every(m => Number.isFinite(m?.k) && m.k > 0)) {
    return { valid: false, missing: ["wall/insulation conductivity"], cells: null };
  }
  const cells = Array.from({ length: ny }, (_, iy) => Array.from({ length: nx }, (_, ix) => {
    const x = (ix + 0.5) * dx;
    const material = x < insulationThicknessM ? insulation : wall;
    return { ...material, zone: x < insulationThicknessM ? "insulation" : "wall" };
  }));
  const bracket = model.bracket || { type: "none" };
  const centerY = Number.isFinite(bracket.positionM) ? bracket.positionM : actualHeight / 2;
  const halfH = (model.bracketHeightM || 0) / 2, halfArmT = (model.metalThicknessM || 0) / 2;
  const breakThickness = model.thermalBreakThicknessM ?? model.metalThicknessM ?? 0;
  if (bracket.type === "thermalBreak" && (!(Number.isFinite(breakThickness) && breakThickness > 0) || breakThickness > model.metalThicknessM)) {
    return { valid: false, missing: ["thermalBreakThicknessM"], cells: null };
  }
  const halfBreakT = breakThickness / 2;
  const xBreak0 = insulationThicknessM - (model.thermalBreakLengthM || 0);
  const xBreak1 = insulationThicknessM;
  const metal = model.metalMaterial || STEADY_BRIDGE_MATERIALS.aluminum;
  const breakK = model.thermalBreakMaterial?.k;
  if (bracket.type === "thermalBreak" && !(Number.isFinite(breakK) && breakK > 0)) {
    return { valid: false, missing: ["thermalBreakMaterial.k"], cells: null };
  }
  const breakMaterial = { ...(model.thermalBreakMaterial || {}), name: model.thermalBreakMaterial?.name || STEADY_BRIDGE_MATERIALS.thermalBreak.name, k: breakK, zone: "thermalBreak" };
  if (!(Number.isFinite(metal.k) && metal.k > 0)) return { valid: false, missing: ["metalMaterial.k"], cells: null };
  if (bracket.type !== "none" && (centerY - halfH < 0 || centerY + halfH > actualHeight)) {
    return { valid: false, missing: ["bracket.positionM within domainHeightM"], cells: null };
  }
  // A bracket is an explicit plate-and-arm profile, not a single high-k patch.
  // Its anchor plate is on the structural side; its outer plate is on the
  // exterior side. The connecting arm crosses the insulation layer.
  for (let iy = 0; iy < ny; iy++) {
    const y = (iy + 0.5) * dx;
    for (let ix = 0; ix < nx; ix++) {
      if (bracket.type === "none") continue;
      const x = (ix + 0.5) * dx;
      const inArmBand = y >= centerY - halfArmT && y < centerY + halfArmT;
      const inPlateBand = y >= centerY - halfH && y < centerY + halfH;
      const arm = x < insulationThicknessM && inArmBand;
      const anchor = x >= insulationThicknessM && x < insulationThicknessM + (model.anchorDepthM || 0) && inPlateBand;
      const outerPlate = x < model.metalThicknessM && inPlateBand;
      if (!(arm || anchor || outerPlate)) continue;
      const inBreak = bracket.type === "thermalBreak" && x >= xBreak0 && x < xBreak1 &&
        y >= centerY - halfBreakT && y < centerY + halfBreakT;
      const material = inBreak ? breakMaterial : { ...metal, zone: "bracketMetal" };
      cells[iy][ix] = material;
    }
  }
  return { valid: true, cells, nx, ny, dx, widthM: actualWidth, heightM: actualHeight,
    bracket: { ...bracket, centerY, boundsM: { y0: centerY - halfH, y1: centerY + halfH,
      x0: 0, x1: Math.min(actualWidth, insulationThicknessM + (model.anchorDepthM || 0)) } } };
}

/** Finite-volume solution of div(k grad T)=0 with Robin surface films. */
function solveSteadyBridge2D(model) {
  // Validate the product property before grid construction so callers always
  // receive an actionable missing-input result for an unspecified insert.
  if (model.bracket?.type === "thermalBreak" &&
      !(Number.isFinite(model.thermalBreakMaterial?.k) && model.thermalBreakMaterial.k > 0)) {
    return { converged: false, valid: false, missingInputs: ["thermalBreakMaterial.k"],
      iterations: 0, residual: null, grid: null };
  }
  const grid = buildSteadyBridgeGrid(model);
  if (!grid.valid) return { converged: false, valid: false, missingInputs: grid.missing, iterations: 0, residual: null, grid };
  const { cells, nx, ny, dx } = grid, count = nx * ny;
  const outdoorC = model.outdoorC, indoorC = model.indoorC, hOut = model.hOut, hIn = model.hIn;
  const invalid = [outdoorC, indoorC, hOut, hIn].some(v => !Number.isFinite(v)) || hOut <= 0 || hIn <= 0;
  if (invalid) return { converged: false, valid: false, missingInputs: ["outdoorC", "indoorC", "hOut", "hIn"], iterations: 0, residual: null, grid };
  const maxIterations = Math.max(1, Math.floor(model.maxIterations || 30000));
  const tolerance = Number.isFinite(model.residualTolerance) ? model.residualTolerance : 1e-8;
  // SOR substantially accelerates this elliptic solve, especially across the
  // large conductivity jump between aluminum and insulation. Keep the
  // requested relaxation available, but reject unstable values.
  const relax = Number.isFinite(model.relaxation) ? model.relaxation : 1.85;
  if (!(tolerance > 0) || !(relax > 0 && relax < 2)) return { converged: false, valid: false,
    missingInputs: [], iterations: 0, residual: null, residualTolerance: tolerance,
    error: "residualTolerance must be positive and relaxation must be between 0 and 2", grid };
  const T = new Float64Array(count); T.fill((outdoorC + indoorC) / 2);
  const index = (y, x) => y * nx + x;
  const faceG = (a, b) => 2 * a.k * b.k / (a.k + b.k); // harmonic face conductivity
  // Cache the finite-volume stencil once; recalculating harmonic means and
  // allocating neighbor tuples inside every sweep dominated runtime.
  const neighbors = new Int32Array(count * 4), conductance = new Float64Array(count * 4);
  const boundaryG = new Float64Array(count), boundaryT = new Float64Array(count);
  neighbors.fill(-1);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = index(y, x), c = cells[y][x], base = i * 4;
    const adjacent = [x > 0 ? i - 1 : -1, x + 1 < nx ? i + 1 : -1,
      y > 0 ? i - nx : -1, y + 1 < ny ? i + nx : -1];
    for (let d = 0; d < 4; d++) if (adjacent[d] >= 0) {
      const n = adjacent[d]; neighbors[base + d] = n;
      conductance[base + d] = faceG(c, cells[Math.floor(n / nx)][n % nx]);
    }
    if (x === 0) { boundaryG[i] += dx / (1 / hOut + dx / (2 * c.k)); boundaryT[i] += boundaryG[i] * outdoorC; }
    if (x === nx - 1) { const g = dx / (1 / hIn + dx / (2 * c.k)); boundaryG[i] += g; boundaryT[i] += g * indoorC; }
  }
  let residual = Infinity, iterations = 0;
  for (; iterations < maxIterations; iterations++) {
    for (let i = 0; i < count; i++) {
      let diag = boundaryG[i], weighted = boundaryT[i], base = i * 4;
      for (let d = 0; d < 4; d++) { const n = neighbors[base + d]; if (n >= 0) {
        const g = conductance[base + d]; diag += g; weighted += g * T[n];
      } }
      const candidate = weighted / diag;
      T[i] += relax * (candidate - T[i]);
    }
    // Residual is the largest absolute finite-volume energy imbalance (W/m out
    // of plane) per cell, evaluated independently from the update magnitude.
    residual = 0;
    for (let i = 0; i < count; i++) {
      let balance = boundaryT[i] - boundaryG[i] * T[i], base = i * 4;
      for (let d = 0; d < 4; d++) { const n = neighbors[base + d]; if (n >= 0) balance += conductance[base + d] * (T[n] - T[i]); }
      residual = Math.max(residual, Math.abs(balance));
    }
    if (residual <= tolerance) { iterations++; break; }
    if (!Number.isFinite(residual)) break;
  }
  const converged = Number.isFinite(residual) && residual <= tolerance;
  const temperatures = converged ? Array.from({ length: ny }, (_, y) => Array.from(T.slice(y * nx, (y + 1) * nx))) : null;
  let heatFlowPerLength = null, indoorHeatFlowPerLength = null, minIndoorSurfaceC = null;
  if (converged) {
    heatFlowPerLength = 0; indoorHeatFlowPerLength = 0;
    for (let y = 0; y < ny; y++) {
      const c = cells[y][0], g = dx / (1 / hOut + dx / (2 * c.k));
      heatFlowPerLength += g * (T[index(y, 0)] - outdoorC);
      const ci = cells[y][nx - 1], gi = dx / (1 / hIn + dx / (2 * ci.k));
      indoorHeatFlowPerLength += gi * (indoorC - T[index(y, nx - 1)]);
    }
    // The surface node is inside the solid; recover the air-side surface
    // temperature from the half-cell conduction resistance and interior film.
    minIndoorSurfaceC = Infinity;
    for (let y = 0; y < ny; y++) {
      const c = cells[y][nx - 1], g = dx / (1 / hIn + dx / (2 * c.k));
      const surfaceC = indoorC + g * (T[index(y, nx - 1)] - indoorC) / (hIn * dx);
      minIndoorSurfaceC = Math.min(minIndoorSurfaceC, surfaceC);
    }
  }
  const reference = model.reference || {};
  const hasReference = Number.isFinite(reference.wallU) && reference.wallU > 0 && Number.isFinite(reference.lengthM) && reference.lengthM > 0;
  const referenceHeatFlow = hasReference ? reference.wallU * reference.lengthM * (indoorC - outdoorC) : null;
  const nonzeroTemperatureDifference = indoorC !== outdoorC;
  const psi = converged && hasReference && nonzeroTemperatureDifference ? (heatFlowPerLength - referenceHeatFlow) / (indoorC - outdoorC) : null;
  return { valid: converged, converged, iterations, residual, residualTolerance: tolerance,
    temperatures, nx, ny, cellSizeM: dx, grid, heatFlowWAt1mDepth: converged ? heatFlowPerLength : null,
    heatFlowPerLengthWPerM: heatFlowPerLength, indoorHeatFlowPerLengthWPerM: indoorHeatFlowPerLength, minIndoorSurfaceC, reference: {
      wallU: hasReference ? reference.wallU : null, lengthM: hasReference ? reference.lengthM : null,
      heatFlowWPerM: referenceHeatFlow, defined: hasReference,
      missing: hasReference ? [] : ["reference.wallU", "reference.lengthM"] },
    psiStatus: !converged ? "not-converged" : !hasReference ? "reference-required" : !nonzeroTemperatureDifference ? "zero-temperature-difference" : "calculated",
    psiWPerMK: psi };
}

function compareSteadyBridge2D(model, solver = solveSteadyBridge2D) {
  const noBracket = solver({ ...model, bracket: { type: "none" } });
  const ordinary = solver({ ...model, bracket: { ...(model.bracket || {}), type: "metal" } });
  const thermalBreak = solver({ ...model, bracket: { ...(model.bracket || {}), type: "thermalBreak" } });
  return { noBracket, ordinaryBracket: ordinary, thermalBreakBracket: thermalBreak,
    conditions: { wallThicknessM: model.wallThicknessM, insulationThicknessM: model.insulationThicknessM,
      wallMaterial: model.wallMaterial, insulationMaterial: model.insulationMaterial, cellSizeM: model.cellSizeM,
      domainHeightM: model.domainHeightM, outdoorC: model.outdoorC, indoorC: model.indoorC, hOut: model.hOut, hIn: model.hIn },
    comparisonConditions: "Same wall, mesh, and boundary conditions; only bracket profile differs." };
}

function simulateWall(config) {
  const dx = 0.01;
  const nx = 44, insulationCells = Math.max(1, Math.ceil((config.insulationMm || 100) / 1000 / dx));
  const ny = Math.max(16, Math.ceil(config.thicknessMm / 1000 / dx) + insulationCells);
  const frameDepthCells = Math.min(ny, Math.max(1, Math.round(0.08 / dx)));
  const frameStart = frameStartIndex(ny, frameDepthCells, config.windowInstallPosition || "outer", insulationCells);
  const wall = MATERIALS[config.material], wallInsulation = WALL_INSULATION_MATERIAL;
  const frame = { ...WINDOW_MATERIALS[config.frame], rho: config.frameRho, cp: config.frameCp };
  const glazing = config.glazing;
  const gas = glazing === "lowe" ? WINDOW_MATERIALS.argon : WINDOW_MATERIALS.air;
  // Natural convection and long-wave radiation across the sealed cavity are combined
  // as an effective gap conductance, with Low-E emissivity reducing radiation.
  const gapM = 0.012, tMean = (config.outdoorC + config.indoorC) / 2 + 273.15;
  const eps = glazing === "lowe" ? LOW_E_EMISSIVITY : 0.84;
  const hRad = 4 * 5.670374419e-8 * tMean ** 3 / (2 / eps - 1);
  const hGapBase = gas.k / gapM + hRad;
  const mullionCount = Math.max(0, (Number(config.paneCount) || 1) - 1);
  const mullionFraction = Math.min(0.25, mullionCount * 0.04 / Math.max((config.windowWidth || 1200) / 1000, 0.3));
  const mullionCorrection = mullionFraction * (config.frame === "pvc" ? 4 : 8);
  const hGap = Math.max(hGapBase + mullionCorrection, 1.5);
  const cells = Array.from({ length: nx }, () => Array(ny));
  // x zones: wall, 20 mm polyurethane joint, representative frame, glazing.
  const jointStart = 24, jointEnd = 26, frameEnd = 33;
  const bracketWidthCells = Math.max(1, Math.round((config.bracketWidthMm || 40) / (dx * 1000)));
  const bracketX = Math.max(1, Math.min(jointStart - bracketWidthCells - 1,
    Math.round((jointStart - bracketWidthCells - 2) * (Number(config.bracketPosition || 50) / 100))));
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) {
    let m = wall, zone = "wall";
    if (x >= jointStart && x < jointEnd) { m = WINDOW_MATERIALS.foam; zone = "joint"; }
    else if (x >= jointEnd && x < frameEnd) { m = frame; zone = "frame"; }
    else if (x >= frameEnd) { m = WINDOW_MATERIALS.glass; zone = "glass"; }
    // Across cavity the equivalent conductance is represented by a low-k layer.
    if (zone === "glass" && glazing !== "single" && y >= Math.floor(ny * 0.46) && y < Math.ceil(ny * 0.54)) {
      m = { k: hGap * gapM, rho: gas.rho, cp: gas.cp };
    }
    if (zone === "frame" && (y < frameStart || y >= frameStart + frameDepthCells)) { m = WINDOW_MATERIALS.foam; zone = "joint"; }
    if (zone === "wall" && y < insulationCells) m = wallInsulation;
    // Aluminum support crosses the exterior insulation and remains in direct
    // thermal contact with the adjacent wall cells through the finite-volume faces.
    if (config.bracket && x >= bracketX && x < bracketX + bracketWidthCells && y < insulationCells) {
      m = WINDOW_MATERIALS.aluminum; zone = "bracket";
    }
    // A representative stone cap sits at the exterior head/jamb edge.
    if (config.capstone && x >= jointStart - 2 && x < jointEnd + 2 && y === 0) {
      m = { k: 2.5, rho: 2600, cp: 850 }; zone = "capstone";
    }
    cells[x][y] = { ...m, zone, T: config.initialC };
  }
  const total = config.durationHours * 3600;
  // A locally implicit update keeps high-conductivity frame cells stable without
  // forcing the whole wall to use sub-second explicit time steps.
  const requestedDt = Math.min(config.timeStep, 20);
  const dt = Math.max(requestedDt, total / 4000);
  const steps = Math.ceil(total / dt), actualDt = total / steps;
  // Indoor and outdoor air are fixed-temperature boundary conditions for the
  // entire transient run. Only the solid cell temperatures evolve in time.
  const outdoorBoundaryC = config.outdoorC, indoorBoundaryC = config.indoorC;
  // Surface films include convection and long-wave exchange with the
  // surroundings. These representative values assume sheltered outdoor air
  // and a naturally convecting indoor room (no explicit wind input).
  const hRoomRadiation = 4 * 5.670374419e-8 * tMean ** 3 * 0.9;
  const hOut = 10 + hRoomRadiation, hIn = 2.5 + hRoomRadiation, snapshots = [];
  const count = nx * ny;
  let temperatures = new Float64Array(count), nextTemperatures = new Float64Array(count);
  const neighbors = new Int32Array(count * 4), coefficients = new Float64Array(count * 4);
  const outdoorCoefficients = new Float64Array(count), indoorCoefficients = new Float64Array(count);
  neighbors.fill(-1);
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) {
    const i = x * ny + y, c = cells[x][y], capacity = c.rho * c.cp;
    temperatures[i] = config.initialC;
    const dirs = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
    for (let d = 0; d < dirs.length; d++) {
      const [xx, yy] = dirs[d], n = cells[xx]?.[yy];
      if (!n) continue;
      const slot = i * 4 + d;
      neighbors[slot] = xx * ny + yy;
      coefficients[slot] = (2 * c.k * n.k / (c.k + n.k)) / (dx * dx * capacity);
    }
    if (y === 0) outdoorCoefficients[i] = hOut / (dx * capacity);
    if (y === ny - 1) indoorCoefficients[i] = hIn / (dx * capacity);
  }
  const save = time => {
    const field = new Float32Array(temperatures);
    let min = Infinity, max = -Infinity, sum = 0;
    for (let i = 0; i < field.length; i++) { min = Math.min(min, field[i]); max = Math.max(max, field[i]); sum += field[i]; }
    const zoneTotals = { wall: [0, 0], joint: [0, 0], frame: [0, 0], glass: [0, 0], bracket: [0, 0], capstone: [0, 0] };
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) {
      const zone = cells[x][y].zone, value = field[x * ny + y];
      zoneTotals[zone][0] += value; zoneTotals[zone][1]++;
    }
    const sectionMeans = Object.fromEntries(Object.entries(zoneTotals).map(([zone, total]) => [zone, total[0] / Math.max(1, total[1])]));
    snapshots.push({ time, sectionMeans, stats: { min, max, mean: sum / field.length }, temperatures: field, nx, ny, outdoorBoundary: outdoorBoundaryC, indoorBoundary: indoorBoundaryC });
  };
  save(0);
  const saveEvery = Math.max(1, Math.floor(steps / 500));
  for (let step = 1; step <= steps; step++) {
    for (let i = 0; i < count; i++) {
      const t = temperatures[i], base = i * 4;
      let weightedTemperature = 0, totalCoefficient = 0;
      for (let d = 0; d < 4; d++) {
        const n = neighbors[base + d];
        if (n >= 0) {
          const coefficient = coefficients[base + d];
          weightedTemperature += coefficient * temperatures[n];
          totalCoefficient += coefficient;
        }
      }
      const outdoorCoefficient = outdoorCoefficients[i], indoorCoefficient = indoorCoefficients[i];
      if (outdoorCoefficient) { weightedTemperature += outdoorCoefficient * outdoorBoundaryC; totalCoefficient += outdoorCoefficient; }
      if (indoorCoefficient) { weightedTemperature += indoorCoefficient * indoorBoundaryC; totalCoefficient += indoorCoefficient; }
      nextTemperatures[i] = (t + actualDt * weightedTemperature) / (1 + actualDt * totalCoefficient);
    }
    [temperatures, nextTemperatures] = [nextTemperatures, temperatures];
    if (step % saveEvery === 0 || step === steps) save(step * actualDt);
  }

  // Separate steady-state jamb section: x runs from glazing, through frame
  // and joint, into the insulated wall; y runs from outdoors to indoors.
  // The grid is deliberately a named, inspectable representative detail.
  const bridgeDx = 0.02, windowCells = 15, glassEnd = 10, bridgeFrameEnd = 14, wallCells = 50;
  const bridgeInsulationCells = Math.max(1, Math.round((config.insulationMm || 100) / (bridgeDx * 1000)));
  const coreCells = Math.max(1, Math.round(config.thicknessMm / (bridgeDx * 1000)));
  const bridgeNy = bridgeInsulationCells + coreCells, bridgeNx = windowCells + wallCells, bridgeCount = bridgeNx * bridgeNy;
  const bridgeFrameCells = Math.min(bridgeNy, Math.max(1, Math.round(0.08 / bridgeDx)));
  const bridgeFrameStart = frameStartIndex(bridgeNy, bridgeFrameCells, config.windowInstallPosition || "outer", bridgeInsulationCells);
  const bridgeInsulation = { ...wallInsulation, zone: "insulation" };
  const structure = { ...wall, zone: "structure" };
  const glazingLayersR = (config.glazing === "single" ? 0.005 : 0.010) + (config.glazing === "single" ? 0 : 1 / hGap);
  const bridgeDepth = bridgeNy * bridgeDx;
  const bridgeGlass = { ...WINDOW_MATERIALS.glass, k: bridgeDepth / glazingLayersR, zone: "glass" };
  const bridgeFrame = { ...frame, zone: "frame" }, bridgeJoint = { ...WINDOW_MATERIALS.foam, zone: "joint" };
  const makeJamb = () => Array.from({ length: bridgeNx }, (_, x) => Array.from({ length: bridgeNy }, (_, y) => {
    if (x >= windowCells) return y < bridgeInsulationCells ? bridgeInsulation : structure;
    let material = x < glassEnd ? bridgeGlass : x < bridgeFrameEnd ? bridgeFrame : bridgeJoint;
    if (material.zone === "frame" && (y < bridgeFrameStart || y >= bridgeFrameStart + bridgeFrameCells)) material = bridgeJoint;
    return material;
  })).map((column, x) => {
    // A metal bracket crosses the insulation band at the selected junction height.
    // The section is 2D, so its footprint is represented by a narrow conductive path.
    const bracketWidthCells = Math.max(1, Math.round((config.bracketWidthMm || 40) / (bridgeDx * 1000)));
    const bracketX = windowCells + Math.round((Number(config.bracketPosition || 50) / 100) * Math.max(1, wallCells - bracketWidthCells));
    if (config.bracket && x >= bracketX && x < bracketX + bracketWidthCells) {
      for (let y = 0; y < bridgeInsulationCells; y++) column[y] = { k: WINDOW_MATERIALS.aluminum.k, zone: "bracket" };
    }
    // Capstone is represented as a high-conductivity strip at the exterior edge
    // of the wall/window junction, where it can bridge the insulation return.
    if (config.capstone && x >= windowCells - 2 && x < windowCells + 3) {
      column[0] = { k: 2.5, zone: "capstone" };
    }
    return column;
  });
  const steadyBridgeMetrics = sourceCells => {
    const steady = new Float64Array(bridgeCount); steady.fill(0.5);
    const gFace = (a, b) => 2 * a.k * b.k / (a.k + b.k);
    const neighbors = new Int32Array(bridgeCount * 4), conductances = new Float64Array(bridgeCount * 4);
    const diagonal = new Float64Array(bridgeCount), source = new Float64Array(bridgeCount);
    neighbors.fill(-1);
    for (let x = 0; x < bridgeNx; x++) for (let y = 0; y < bridgeNy; y++) {
      const i = x * bridgeNy + y, cell = sourceCells[x][y], base = i * 4;
      const adjacent = [x > 0 ? i - bridgeNy : -1, x + 1 < bridgeNx ? i + bridgeNy : -1, y > 0 ? i - 1 : -1, y + 1 < bridgeNy ? i + 1 : -1];
      for (let d = 0; d < 4; d++) if (adjacent[d] >= 0) {
        const n = adjacent[d], nxCell = Math.floor(n / bridgeNy), nyCell = n % bridgeNy;
        const g = gFace(cell, sourceCells[nxCell][nyCell]);
        neighbors[base + d] = n; conductances[base + d] = g; diagonal[i] += g;
      }
      if (y === 0) diagonal[i] += hOut * bridgeDx;
      if (y === bridgeNy - 1) { const g = hIn * bridgeDx; diagonal[i] += g; source[i] += g; }
    }
    let iterations = 0;
    for (; iterations < 5000; iterations++) {
      let maxChange = 0;
      for (let i = 0; i < bridgeCount; i++) {
        const old = steady[i], base = i * 4;
        let weighted = source[i];
        for (let d = 0; d < 4; d++) { const n = neighbors[base + d]; if (n >= 0) weighted += conductances[base + d] * steady[n]; }
        const candidate = weighted / diagonal[i];
        const updated = old + 1.55 * (candidate - old); steady[i] = updated;
        maxChange = Math.max(maxChange, Math.abs(updated - old));
      }
      if (maxChange < 1e-6) break;
    }
    const deltaT = indoorBoundaryC - outdoorBoundaryC;
    const l2d = Array.from({ length: bridgeNx }, (_, x) => {
      const cell = sourceCells[x][0], gCell = 2 * cell.k, gFilm = hOut * bridgeDx;
      const outsideSurface = gCell * steady[x * bridgeNy] / (gCell + gFilm);
      return gFilm * outsideSurface;
    }).reduce((a, b) => a + b, 0);
    let referenceL2d = 0;
    for (let x = 0; x < bridgeNx; x++) {
      if (x === windowCells - 1) continue; // installation joint is part of the bridge, not a reference element
      let resistance = 1 / hOut + 1 / hIn;
      for (let y = 0; y < bridgeNy; y++) resistance += bridgeDx / sourceCells[x][y].k;
      referenceL2d += bridgeDx / resistance;
    }
    const insideFactors = Array.from({ length: bridgeNx }, (_, x) => {
      const cell = sourceCells[x][bridgeNy - 1], gCell = 2 * cell.k, gFilm = hIn * bridgeDx;
      return (gCell * steady[x * bridgeNy + bridgeNy - 1] + gFilm) / (gCell + gFilm);
    });
    const minSurfaceFactor = Math.min(...insideFactors);
    const field = Array.from({ length: bridgeNx }, (_, x) => Array.from({ length: bridgeNy }, (_, y) => outdoorBoundaryC + steady[x * bridgeNy + y] * deltaT));
    return { l2d, referenceL2d, psi: l2d - referenceL2d, heatFlow: l2d * deltaT,
      minSurfaceC: outdoorBoundaryC + minSurfaceFactor * deltaT, minSurfaceFactor,
      temperatures: field, iterations: iterations + 1 };
  };
  const withComponents = steadyBridgeMetrics(makeJamb());
  const savedComponents = [config.capstone, config.bracket];
  config.capstone = false; config.bracket = false;
  const baseline = steadyBridgeMetrics(makeJamb());
  [config.capstone, config.bracket] = savedComponents;
  const bridgeMetrics = {
    existing: withComponents, baseline,
    geometry: { nx: bridgeNx, ny: bridgeNy, dx: bridgeDx, windowCells, glassEnd, frameEnd: bridgeFrameEnd, insulationCells: bridgeInsulationCells, coreCells },
    surfaceResistance: { outside: 1 / hOut, inside: 1 / hIn }
  };
  // The user-driven steady solve is run by the dedicated UI adapter so its
  // validation and errors stay isolated from the transient calculation.
  bridgeMetrics.steadyState2D = null;
  // Solve a reduced 2D indoor-facing surface field, including the position-dependent
  // junction heat loss estimated by the jamb calculation.
  const facadeDt = simulateFacadeSurface(config, hOut, hIn, hGap, snapshots, total, bridgeMetrics);
  // Re-solve the same surface with both optional details removed so the user
  // can compare equal-time temperature fields, not just differently colored parts.
  const baselineSnapshots = snapshots.map(s => ({ time: s.time }));
  const baselineConfig = { ...config, capstone: false, bracket: false };
  simulateFacadeSurface(baselineConfig, hOut, hIn, hGap, baselineSnapshots, total,
    { ...bridgeMetrics, existing: baseline });
  for (let i = 0; i < snapshots.length; i++) {
    snapshots[i].facadeBaseline = baselineSnapshots[i].facade;
    snapshots[i].facadeBaselineStats = baselineSnapshots[i].facadeStats;
  }
  const activeEnd=snapshots[snapshots.length-1], baselineEnd=baselineSnapshots[baselineSnapshots.length-1];
  bridgeMetrics.surfaceComparison = {
    meanDeltaC: activeEnd.facadeStats.mean - baselineEnd.facadeStats.mean,
    maxAbsDeltaC: Math.max(...activeEnd.facade.map((value,i)=>Math.abs(value-baselineEnd.facade[i])))
  };
  return { snapshots, dt: actualDt, facadeDt, steps, nx, ny, hOut, hIn, hGap, mullionCorrection, bridgeMetrics };
}

function simulateFacadeSurface(config, hOut, hIn, hGap, snapshots, totalSeconds, bridgeMetrics) {
  const nx = 72, nz = 48, count = nx * nz;
  const facadeWidthM = Math.max(3.2, config.windowWidth / 1000 + 2.0), facadeHeightM = Math.max(2.4, config.windowHeight / 1000 + 1.2);
  const dx = facadeWidthM / nx, dz = facadeHeightM / nz;
  const winW = Math.max(8, Math.min(nx - 8, Math.round((config.windowWidth / 1000) / dx)));
  const winH = Math.max(8, Math.min(nz - 8, Math.round((config.windowHeight / 1000) / dz)));
  const x0 = Math.floor((nx - winW) / 2), z0 = Math.floor((nz - winH) / 2);
  const frameCells = Math.max(2, Math.round(0.08 / Math.min(dx, dz)));
  const types = new Uint8Array(count); // 0 wall, 1 frame, 2 glazing, 3 mullion
  const paneCount = Math.max(1, Math.min(3, Number(config.paneCount) || 1));
  const paneWidths = Array.isArray(config.paneWidths) && config.paneWidths.length === paneCount
    ? config.paneWidths : Array(paneCount).fill(config.windowWidth / paneCount);
  for (let z = z0; z < z0 + winH; z++) for (let x = x0; x < x0 + winW; x++) {
    const inFrame = x < x0 + frameCells || x >= x0 + winW - frameCells || z < z0 + frameCells || z >= z0 + winH - frameCells;
    types[z * nx + x] = inFrame ? 1 : 2;
  }
  let accumulatedWidth = 0;
  for (let pane = 0; pane < paneCount - 1; pane++) {
    accumulatedWidth += paneWidths[pane];
    const mullionX = x0 + frameCells + Math.round((winW - 2 * frameCells) * accumulatedWidth / config.windowWidth);
    for (let z = z0 + frameCells; z < z0 + winH - frameCells; z++) for (let x = mullionX - 1; x <= mullionX; x++) {
      if (x > x0 + frameCells && x < x0 + winW - frameCells) types[z * nx + x] = 3;
    }
  }

  const wall = MATERIALS[config.material], insulation = WALL_INSULATION_MATERIAL;
  const frame = WINDOW_MATERIALS[config.frame];
  const wallSheetK = wall.k * config.thicknessMm / 1000 + insulation.k * config.insulationMm / 1000;
  const frameSheetK = frame.k * 0.08, glassSheetK = WINDOW_MATERIALS.glass.k * 0.01;
  const wallCapacity = wall.rho * wall.cp * config.thicknessMm / 1000 + insulation.rho * insulation.cp * config.insulationMm / 1000;
  const frameCapacity = frame.rho * frame.cp * 0.08;
  const glassCapacity = WINDOW_MATERIALS.glass.rho * WINDOW_MATERIALS.glass.cp * 0.01 + 1.2 * 1005 * 0.012;
  const wallU = 1 / (1 / hOut + config.thicknessMm / 1000 / wall.k + config.insulationMm / 1000 / insulation.k);
  const frameCoreU = config.frame === "pvc" ? 2.2 : 5.5;
  const junctionU = (bridgeMetrics.existing.psi - bridgeMetrics.baseline.psi) / 0.16;
  const frameU = Math.max(0, 1 / (1 / hOut + 1 / frameCoreU) + junctionU);
  const glassR = config.glazing === "single" ? 0.005 : 0.010 + 1 / hGap;
  const glassU = 1 / (glassR + 1 / hOut);
  const sheetK = new Float32Array(count), capacity = new Float32Array(count), uOutside = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const type = types[i];
    sheetK[i] = type === 0 ? wallSheetK : type === 2 ? glassSheetK : frameSheetK;
    capacity[i] = type === 0 ? wallCapacity : type === 2 ? glassCapacity : frameCapacity;
    uOutside[i] = type === 0 ? wallU : type === 2 ? glassU : frameU;
  }
  const neighbors = new Int32Array(count * 4), coefficients = new Float32Array(count * 4);
  const source = new Float32Array(count), diagonalBase = new Float32Array(count); neighbors.fill(-1);
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = z * nx + x, c = capacity[i], base = i * 4;
    for (let d = 0; d < 4; d++) {
      const xx = x + dirs[d][0], zz = z + dirs[d][1];
      if (xx < 0 || xx >= nx || zz < 0 || zz >= nz) continue;
      const n = zz * nx + xx, faceK = 2 * sheetK[i] * sheetK[n] / (sheetK[i] + sheetK[n]);
      neighbors[base + d] = n;
      coefficients[base + d] = faceK / (c * (d < 2 ? dx * dx : dz * dz));
      diagonalBase[i] += coefficients[base + d];
    }
    source[i] = (hIn * config.indoorC + uOutside[i] * config.outdoorC) / c;
    diagonalBase[i] += (hIn + uOutside[i]) / c;
  }
  let temperatures = new Float32Array(count), next = new Float32Array(count);
  temperatures.fill(config.initialC);
  const facadeSteps = Math.min(900, Math.max(120, Math.ceil(totalSeconds / 30)));
  const dt = totalSeconds / facadeSteps;
  const geometry = { nx, nz, x0, z0, winW, winH, frameCells };
  let nextSnapshot = 0;
  const saveThrough = time => {
    while (nextSnapshot < snapshots.length && snapshots[nextSnapshot].time <= time + 1e-6) {
      const field = new Float32Array(temperatures);
      let min = Infinity, max = -Infinity, sum = 0;
      for (let i = 0; i < field.length; i++) { min = Math.min(min, field[i]); max = Math.max(max, field[i]); sum += field[i]; }
      snapshots[nextSnapshot].facade = field;
      snapshots[nextSnapshot].facadeStats = { min, max, mean: sum / field.length };
      snapshots[nextSnapshot].facadeGeometry = geometry;
      nextSnapshot++;
    }
  };
  saveThrough(0);
  for (let step = 1; step <= facadeSteps; step++) {
    for (let i = 0; i < count; i++) {
      const base = i * 4;
      let weighted = source[i], sum = diagonalBase[i];
      for (let d = 0; d < 4; d++) { const n = neighbors[base + d]; if (n >= 0) weighted += coefficients[base + d] * temperatures[n]; }
      next[i] = (temperatures[i] + dt * weighted) / (1 + dt * sum);
    }
    [temperatures, next] = [next, temperatures];
    saveThrough(step * dt);
  }
  if (nextSnapshot < snapshots.length) saveThrough(totalSeconds + dt);
  return dt;
}


