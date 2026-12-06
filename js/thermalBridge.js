function renderThermalBridgeInfo(metrics) {
  if (!metrics) return;
  const geometry = metrics.geometry;
  const boundaryInfo = document.getElementById("bridgeBoundaryInfo");
  if (!boundaryInfo) return;
  const steady = metrics.steadyState2D;
  if (steady) {
    const cases = [steady.noBracket, steady.ordinaryBracket, steady.thermalBreakBracket];
    if (!cases.every(result => result.converged)) {
      const failures = cases.filter(result => !result.converged);
      const reasons = [...new Set(failures.flatMap(result => result.missingInputs || []))];
      boundaryInfo.textContent = `정상상태 2D 해석 확인 필요: ${reasons.length ? reasons.join(", ") : "잔차가 허용 기준 내에서 수렴하지 않았습니다."} 기준 ψ를 계산하려면 기준 벽체 U값과 길이가 필요합니다.`;
      return;
    }
    const psi = result => result.psiWPerMK == null ? "기준값 입력 필요" : `${result.psiWPerMK.toFixed(3)} W/(m·K)`;
    const flow = result => `${result.heatFlowPerLengthWPerM.toFixed(2)} W/m`;
    boundaryInfo.textContent = `정상상태 2D · 격자 ${steady.noBracket.nx} × ${steady.noBracket.ny} · 반복 횟수 ${cases.map(r => r.iterations).join(" / ")} · 잔차 ${Math.max(...cases.map(r => r.residual)).toExponential(2)} W/m · 기준 벽체: ${psi(steady.noBracket)} / ${flow(steady.noBracket)} · 일반 금속 브래킷: ${psi(steady.ordinaryBracket)} / ${flow(steady.ordinaryBracket)} · 열교 차단 브래킷: ${psi(steady.thermalBreakBracket)} / ${flow(steady.thermalBreakBracket)} · 실내측 최소 표면 온도 ${steady.noBracket.minIndoorSurfaceC.toFixed(2)} / ${steady.ordinaryBracket.minIndoorSurfaceC.toFixed(2)} / ${steady.thermalBreakBracket.minIndoorSurfaceC.toFixed(2)} °C`;
    return;
  }
  const delta = metrics.existing.psi - metrics.baseline.psi;
  boundaryInfo.textContent = `외부 표면 저항 Rse ${metrics.surfaceResistance.outside.toFixed(3)} m²·K/W, 내부 표면 저항 Rsi ${metrics.surfaceResistance.inside.toFixed(3)} m²·K/W · 격자 ${geometry.nx} × ${geometry.ny} · ψ ${metrics.existing.psi.toFixed(3)} W/(m·K) (부재 없음: ${metrics.baseline.psi.toFixed(3)}) · 선형 열류량 ${metrics.existing.heatFlow.toFixed(1)} W/m · ψ 변화 ${delta >= 0 ? "+" : ""}${delta.toFixed(3)} W/(m·K) · 외벽 표면 최대 온도차 ${metrics.surfaceComparison.maxAbsDeltaC.toFixed(2)} °C`;
}
