// Adapter between the existing wall inputs and the dedicated steady solver.
// Geometry inputs are kept separate from the transient window/jamb toggles.
function validateSteadyBridgeInputs(config, inputs, boundary = {}, options = {}) {
  const errors = [];
  const positive = [
    ["bracketWidthMm", "브래킷 가로 길이를 0보다 크게 입력해 주세요."],
    ["bracketHeightMm", "브래킷 세로 길이를 0보다 크게 입력해 주세요."],
    ["metalThicknessMm", "금속 두께를 0보다 크게 입력해 주세요."],
    ["thermalBreakThicknessMm", "열교 차단재 두께를 0보다 크게 입력해 주세요."],
    ["thermalBreakK", "열교 차단재 열전도율을 0보다 크게 입력해 주세요."]
  ];
  for (const [key, message] of positive) if (!(Number.isFinite(inputs[key]) && inputs[key] > 0)) errors.push(message);
  if (!(Number.isFinite(inputs.bracketPositionPct) && inputs.bracketPositionPct >= 0 && inputs.bracketPositionPct <= 100)) {
    errors.push("브래킷 위치는 0~100% 범위로 입력해 주세요.");
  }
  if (Number.isFinite(inputs.bracketWidthMm) && inputs.bracketWidthMm > config.thicknessMm) errors.push("브래킷 가로 길이는 벽체 두께를 넘을 수 없습니다.");
  if (Number.isFinite(inputs.bracketHeightMm) && Number.isFinite(inputs.metalThicknessMm) && inputs.metalThicknessMm > inputs.bracketHeightMm) {
    errors.push("금속 두께는 브래킷 세로 길이보다 클 수 없습니다.");
  }
  if (Number.isFinite(inputs.thermalBreakThicknessMm) && Number.isFinite(inputs.metalThicknessMm) && inputs.thermalBreakThicknessMm > inputs.metalThicknessMm) {
    errors.push("열교 차단재 두께는 금속 브래킷 두께보다 클 수 없습니다.");
  }
  for (const [key, label] of [["outdoorC", "외기 온도"], ["indoorC", "실내 온도"]]) {
    if (!Number.isFinite(boundary[key])) errors.push(`${label}가 입력되지 않았거나 올바르지 않습니다.`);
  }
  if (options.requireFilms !== false) {
    for (const [key, label] of [["hOut", "외부 대류 열전달계수"], ["hIn", "내부 대류 열전달계수"]]) {
      if (!(Number.isFinite(boundary[key]) && boundary[key] > 0)) errors.push(`${label}를 계산할 수 없습니다.`);
    }
  }
  if (!MATERIALS[config.material]) errors.push("벽체 재료를 확인할 수 없습니다.");
  if (!(Number.isFinite(config.thicknessMm) && config.thicknessMm > 0 && Number.isFinite(config.insulationMm) && config.insulationMm > 0)) {
    errors.push("벽체와 단열재 두께를 확인해 주세요.");
  }
  return errors;
}

function validateSteadyBridgeFormInputs(config, inputs, boundary = {}) {
  return validateSteadyBridgeInputs(config, inputs, boundary, { requireFilms: false });
}

function buildSteadyBridgeModel(config, inputs, boundary = {}) {
  const errors = validateSteadyBridgeInputs(config, inputs, boundary);
  if (errors.length) return { valid: false, errors, model: null };
  const mm = value => value / 1000;
  const bracketHeightM = mm(inputs.bracketHeightMm);
  const domainHeightM = Math.max(0.24, bracketHeightM + 0.12);
  const usablePositionM = domainHeightM - bracketHeightM;
  const positionM = bracketHeightM / 2 + usablePositionM * inputs.bracketPositionPct / 100;
  const wallMaterial = MATERIALS[config.material];
  const referenceWallU = inputs.referenceWallU;
  const referenceLengthMm = inputs.referenceLengthMm;
  const hasReference = Number.isFinite(referenceWallU) && referenceWallU > 0 &&
    Number.isFinite(referenceLengthMm) && referenceLengthMm > 0;
  return {
    valid: true, errors: [],
    model: {
      cellSizeM: mm(inputs.cellSizeMm || 10), domainHeightM,
      wallThicknessM: mm(config.thicknessMm), insulationThicknessM: mm(config.insulationMm),
      wallMaterial, insulationMaterial: WALL_INSULATION_MATERIAL,
      bracketHeightM, metalThicknessM: mm(inputs.metalThicknessMm),
      anchorDepthM: mm(inputs.bracketWidthMm), positionM,
      thermalBreakLengthM: mm(config.insulationMm),
      thermalBreakThicknessM: mm(inputs.thermalBreakThicknessMm),
      metalMaterial: STEADY_BRIDGE_MATERIALS.aluminum,
      thermalBreakMaterial: { name: "사용자 입력 열교 차단재", k: inputs.thermalBreakK },
      bracket: { positionM }, outdoorC: boundary.outdoorC, indoorC: boundary.indoorC,
      hOut: boundary.hOut, hIn: boundary.hIn,
      residualTolerance: 1e-7, maxIterations: 30000,
      reference: hasReference ? { wallU: referenceWallU, lengthM: mm(referenceLengthMm) } : null
    }
  };
}

function calculateSteadyBridgeComparison(config, inputs, boundary = {}, dependencies = {}) {
  const prepared = buildSteadyBridgeModel(config, inputs, boundary);
  if (!prepared.valid) return { ok: false, errors: prepared.errors, model: null, comparison: null };
  try {
    const comparer = dependencies.comparer || compareSteadyBridge2D;
    const solver = dependencies.solver || solveSteadyBridge2D;
    const comparison = comparer(prepared.model, solver);
    const cases = [comparison.ordinaryBracket, comparison.thermalBreakBracket];
    if (!cases.every(result => result.converged)) {
      return { ok: false, errors: ["정상상태 열교 계산이 수렴하지 않았습니다. 격자 크기나 입력 형상을 확인해 주세요."], model: prepared.model, comparison };
    }
    return { ok: true, errors: [], model: prepared.model, comparison };
  } catch (error) {
    return { ok: false, errors: [`열교 계산 중 오류가 발생했습니다: ${error.message || error}`], model: prepared.model, comparison: null };
  }
}
