const $ = id => document.getElementById(id);
let config = { material:"concrete", thicknessMm:200, insulationMm:100, windowInstallPosition:"outer", outdoorC:-5, indoorC:22, initialC:8.5, durationHours:6, timeStep:10, glazing:"single", windowWidth:1200, windowHeight:1200, paneCount:1, paneWidths:[1200], samePaneWidths:true, frame:"aluminum", frameRho:2700, frameCp:900, capstone:false, bracket:false, bracketPosition:50, bracketWidthMm:40 };
let result, currentIndex=0, timer=null, playing=false, comparisonView=false, steadyBridgeDisplayData=null;
let temperatureLegendsReady=false;
const fmt=s=>{const h=Math.floor(s/3600),m=Math.floor(s%3600/60),v=Math.floor(s%60);return [h,m,v].map(x=>String(x).padStart(2,"0")).join(":")};

function refreshProps(){
  const m=MATERIALS[$("material").value];
  $("materialProperties").textContent=`벽체 재료: k ${m.k} W/(m·K), ρ ${m.rho} kg/m³, c ${m.cp} J/(kg·K)`;
  const f=$("frame").value;
  $("frameProperties").innerHTML=`창틀 물성: k ${f==="pvc"?0.17:160} W/(m·K), ρ <input id="frameRho" type="number" value="${f==="pvc"?1400:2700}"> kg/m³, c <input id="frameCp" type="number" value="${f==="pvc"?1000:900}"> J/(kg·K)<br>참고 자료: Engineering Toolbox의 PVC 및 aluminum 물성값(일반 참고값)`;
}

function installJunctionInputs(){
  if($("capstone")) return;
  const group=document.createElement("section");
  group.innerHTML=`<h3>접합부 열교 부재</h3><label class="check-label"><input id="capstone" type="checkbox">석재 캡스톤 설치</label><label class="check-label"><input id="bracket" type="checkbox">알루미늄 브래킷 설치 (k = 160 W/(m·K))</label><div class="two-col"><label>브래킷 위치 (벽체 길이 %)<input id="bracketPosition" type="number" min="10" max="90" step="5" value="50"></label><label>브래킷 폭 (mm)<input id="bracketWidthMm" type="number" min="20" max="120" step="10" value="40"></label></div><p class="small-note">브래킷은 단열층을 관통하는 대표 2D 경로로 계산합니다. 접합부 단면도에서 위치와 형상을 확인할 수 있습니다.</p>`;
  $("applySettings").parentElement.before(group);
}
function enteredPaneWidths(){
  return [...$("paneWidthInputs").querySelectorAll("input")].map(input=>Number(input.value));
}

function updatePaneWidthSummary(){
  const widths=enteredPaneWidths(), total=widths.reduce((sum,width)=>sum+width,0), target=+$("windowWidth").value;
  const windowWidth=Number.isFinite(target)?target:0;
  const valid=widths.length===+$("paneCount").value&&widths.every(width=>Number.isFinite(width)&&width>0)&&Math.abs(total-windowWidth)<=0.5;
  $("paneWidthSummary").textContent=`분할 폭 합계 ${total.toFixed(1)} / ${windowWidth.toFixed(1)} mm`;
  $("paneWidthSummary").classList.toggle("invalid",!valid);
}

function readSteadyBridgeInputs(){
  const read=id=>{const value=$(id).value.trim();return value===""?NaN:Number(value)};
  return {bracketType:$('steadyBracketType').value,bracketWidthMm:read('steadyBracketWidthMm'),
    bracketHeightMm:read('steadyBracketHeightMm'),bracketPositionPct:read('steadyBracketPositionPct'),
    metalThicknessMm:read('steadyMetalThicknessMm'),thermalBreakThicknessMm:read('steadyThermalBreakThicknessMm'),
    thermalBreakK:read('steadyThermalBreakK'),referenceWallU:read('steadyReferenceWallU'),
    referenceLengthMm:read('steadyReferenceLengthMm'),cellSizeMm:10};
}

function renderSteadyBridgeComparison(){
  const inputs=readSteadyBridgeInputs(),boundary={outdoorC:config.outdoorC,indoorC:config.indoorC,hOut:result.hOut,hIn:result.hIn};
  const outcome=calculateSteadyBridgeComparison(config,inputs,boundary);
  const status=$("steadyBridgeStatus"),cards=$("steadyBridgeResultCards");
  if(!outcome.ok){steadyBridgeDisplayData=null;clearSteadyBridgeVisualization(outcome.errors.join(" "));status.textContent=outcome.errors.join(" ");status.classList.add("error");cards.replaceChildren();return;}
  if(!renderSteadyBridgeComparisonVisuals(outcome.comparison)){
    steadyBridgeDisplayData=null;status.textContent="수렴한 온도 분포를 표시할 수 없습니다.";status.classList.add("error");cards.replaceChildren();return;
  }
  steadyBridgeDisplayData=outcome.comparison;
  status.textContent=`동일한 벽체·환경·격자 조건에서 비교 완료 · ${outcome.comparison.ordinaryBracket.nx}×${outcome.comparison.ordinaryBracket.ny} 격자`;
  status.classList.remove("error");
  const labels={ordinaryBracket:"일반 금속 브래킷",thermalBreakBracket:"열교 차단 브래킷"};
  const order=inputs.bracketType==="thermalBreak"?["thermalBreakBracket","ordinaryBracket"]:["ordinaryBracket","thermalBreakBracket"];
  cards.innerHTML=order.map(key=>{
    const value=outcome.comparison[key],psi=value.psiWPerMK==null?"기준값 입력 필요":`${value.psiWPerMK.toFixed(4)} W/(m·K)`;
    return `<article class="steady-result-card"><h4>${labels[key]}${key===(inputs.bracketType==="thermalBreak"?"thermalBreakBracket":"ordinaryBracket")?" · 선택":""}</h4>
      <div><span>계산 성공</span><b>성공</b></div><div><span>수렴 여부</span><b>수렴</b></div>
      <div><span>최소 실내측 표면 온도</span><b>${value.minIndoorSurfaceC.toFixed(2)} °C</b></div>
      <div><span>총 열류량</span><b>${value.heatFlowPerLengthWPerM.toFixed(3)} W/m</b></div>
      <div><span>반복 횟수</span><b>${value.iterations}</b></div><div><span>선형 열관류율 ψ</span><b>${psi}</b></div></article>`;
  }).join("");
}

function renderPaneWidthInputs(reset=false){
  const count=+$("paneCount").value,windowWidth=+$("windowWidth").value,same=$("samePaneWidths").checked;
  const current=reset?[]:enteredPaneWidths();
  let widths;
  if(same) widths=Array(count).fill(windowWidth/count);
  else if(current.length===count) widths=current;
  else if(config.paneCount===count&&config.paneWidths.length===count) widths=[...config.paneWidths];
  else widths=Array(count).fill(windowWidth/count);
  $("paneWidthInputs").innerHTML=widths.map((width,index)=>`<label>유리판 ${index+1} 폭 (mm)<input type="number" min="50" max="3000" step="1" value="${width.toFixed(1)}" ${same?"disabled":""}></label>`).join("");
  updatePaneWidthSummary();
}

async function applyConfig(){
  const paneCount=+$("paneCount").value,windowWidth=+$("windowWidth").value,samePaneWidths=$("samePaneWidths").checked;
  const frameName=$("frame").value,frameRhoInput=$("frameRho"),frameCpInput=$("frameCp");
  const frameRho=frameRhoInput?Number(frameRhoInput.value):(frameName==="pvc"?1400:2700);
  const frameCp=frameCpInput?Number(frameCpInput.value):(frameName==="pvc"?1000:900);
  let paneWidths=samePaneWidths?Array(paneCount).fill(windowWidth/paneCount):enteredPaneWidths();
  const nextConfig={material:$("material").value,thicknessMm:+$("thickness").value,insulationMm:+$("insulation").value,windowInstallPosition:$("windowInstallPosition").value,outdoorC:$("outdoor").value.trim()===""?NaN:Number($("outdoor").value),indoorC:$("indoor").value.trim()===""?NaN:Number($("indoor").value),initialC:+$("initial").value,durationHours:6,timeStep:+$("timeStep").value,glazing:$("glazing").value,windowWidth,windowHeight:+$("windowHeight").value,paneCount,paneWidths,samePaneWidths,frame:frameName,frameRho,frameCp};
  const bridgeInputs=readSteadyBridgeInputs();
  const bridgeConfig={material:nextConfig.material,thicknessMm:nextConfig.thicknessMm,insulationMm:nextConfig.insulationMm,outdoorC:nextConfig.outdoorC,indoorC:nextConfig.indoorC};
  const bridgeErrors=validateSteadyBridgeFormInputs(bridgeConfig,bridgeInputs,{outdoorC:nextConfig.outdoorC,indoorC:nextConfig.indoorC});
  if(bridgeErrors.length){markSteadyBridgeInputErrors(bridgeConfig,bridgeInputs,bridgeErrors);invalidateSimulationResults(bridgeErrors);return;}
  const paneWidthsValid=paneWidths.length===paneCount&&paneWidths.every(width=>Number.isFinite(width)&&width>=50)&&Math.abs(paneWidths.reduce((sum,width)=>sum+width,0)-windowWidth)<=0.5;
  nextConfig.capstone=$("capstone")?.checked||false;nextConfig.bracket=$("bracket")?.checked||false;nextConfig.bracketPosition=+($("bracketPosition")?.value||50);nextConfig.bracketWidthMm=+($("bracketWidthMm")?.value||40);
  const numericInputs=[nextConfig.thicknessMm,nextConfig.insulationMm,nextConfig.outdoorC,nextConfig.indoorC,nextConfig.initialC,nextConfig.timeStep,nextConfig.windowWidth,nextConfig.windowHeight,nextConfig.frameRho,nextConfig.frameCp,nextConfig.bracketPosition,nextConfig.bracketWidthMm];
  if(!numericInputs.every(Number.isFinite)||nextConfig.thicknessMm<50||nextConfig.thicknessMm>1000||nextConfig.insulationMm<20||nextConfig.insulationMm>300||nextConfig.timeStep<=0||nextConfig.timeStep>20||nextConfig.windowWidth<300||nextConfig.windowWidth>3000||nextConfig.windowHeight<300||nextConfig.windowHeight>3000||nextConfig.frameRho<=0||nextConfig.frameCp<=0||nextConfig.bracketPosition<10||nextConfig.bracketPosition>90||nextConfig.bracketWidthMm<20||nextConfig.bracketWidthMm>120||!paneWidthsValid){const errors=["벽체·환경·창호 입력값을 확인해 주세요."];invalidateSimulationResults(errors);alert(errors[0]);return}
  config=nextConfig;
  const button=$("applySettings"),status=$("calcStatus");
  button.disabled=true;button.textContent="계산 중...";
  $("settingsModal").classList.add("hidden");
  if(status){status.textContent="열교 및 비정상 열전달 계산 중입니다...";status.classList.add("active");}
  await new Promise(resolve=>setTimeout(resolve,60));
  try{
    calculate();
    if(status)status.textContent="계산이 완료되었습니다.";
  }catch(error){
    console.error("Simulation recalculation failed",error);
    invalidateSimulationResults([`계산 오류: ${error?.message||error}`]);
    if(status){status.textContent=`계산 오류: ${error?.message||error}`;status.title=error?.stack||"";}
    $("settingsModal").classList.remove("hidden");
    alert(`계산 오류: ${error?.message||error}`);
  }finally{
    button.disabled=false;button.textContent="적용 및 재계산";
  }
}

function clearSteadyBridgeInputErrors(){
  for(const id of ["steadyBracketWidthMm","steadyBracketHeightMm","steadyBracketPositionPct","steadyMetalThicknessMm","steadyThermalBreakThicknessMm","steadyThermalBreakK","outdoor","indoor","thickness","insulation"]){
    const input=$(id);input.classList.remove("invalid-input");input.removeAttribute("aria-invalid");
  }
}

function markSteadyBridgeInputErrors(modelConfig,inputs,errors){
  clearSteadyBridgeInputErrors();
  const invalid=new Set();
  if(!(Number.isFinite(inputs.bracketWidthMm)&&inputs.bracketWidthMm>0&&inputs.bracketWidthMm<=modelConfig.thicknessMm))invalid.add("steadyBracketWidthMm");
  if(!(Number.isFinite(inputs.bracketHeightMm)&&inputs.bracketHeightMm>0))invalid.add("steadyBracketHeightMm");
  if(!(Number.isFinite(inputs.bracketPositionPct)&&inputs.bracketPositionPct>=0&&inputs.bracketPositionPct<=100))invalid.add("steadyBracketPositionPct");
  if(!(Number.isFinite(inputs.metalThicknessMm)&&inputs.metalThicknessMm>0&&inputs.metalThicknessMm<=inputs.bracketHeightMm))invalid.add("steadyMetalThicknessMm");
  if(!(Number.isFinite(inputs.thermalBreakThicknessMm)&&inputs.thermalBreakThicknessMm>0&&inputs.thermalBreakThicknessMm<=inputs.metalThicknessMm))invalid.add("steadyThermalBreakThicknessMm");
  if(!(Number.isFinite(inputs.thermalBreakK)&&inputs.thermalBreakK>0))invalid.add("steadyThermalBreakK");
  if(!Number.isFinite(modelConfig.outdoorC))invalid.add("outdoor");
  if(!Number.isFinite(modelConfig.indoorC))invalid.add("indoor");
  if(!(Number.isFinite(modelConfig.thicknessMm)&&modelConfig.thicknessMm>0))invalid.add("thickness");
  if(!(Number.isFinite(modelConfig.insulationMm)&&modelConfig.insulationMm>0))invalid.add("insulation");
  for(const id of invalid){const input=$(id);input.classList.add("invalid-input");input.setAttribute("aria-invalid","true");}
  if(!$("settingsModal").classList.contains("hidden"))document.querySelector(".invalid-input")?.focus();
  return errors;
}

function invalidateSimulationResults(errors){
  stop();result=null;
  const message=errors.join(" ");
  steadyBridgeDisplayData=null;clearSteadyBridgeVisualization(message);
  $("steadyBridgeStatus").textContent=message;$("steadyBridgeStatus").classList.add("error");$("steadyBridgeInputError").textContent=message;
  $("steadyBridgeResultCards").replaceChildren();
  $("calcStatus").textContent=message;$("calcStatus").classList.add("active","error");
  $("bridgeBoundaryInfo").textContent="계산하지 않았습니다.";
  $("readouts").replaceChildren();$("modelInfo").replaceChildren();
  for(const id of ["thermalCanvas","bridgeTransientCanvas","chartCanvas"]){const canvas=$(id),ctx=canvas.getContext("2d");ctx.clearRect(0,0,canvas.width,canvas.height);}
  for(const id of ["timeSlider","bridgeTimeSlider","playBtn"]){$(id).disabled=true;}
  $("pauseBtn").disabled=true;
}

function calculate(){
  const inputs=readSteadyBridgeInputs();
  const validationErrors=validateSteadyBridgeFormInputs(config,inputs,{outdoorC:config.outdoorC,indoorC:config.indoorC});
  if(validationErrors.length){markSteadyBridgeInputErrors(config,inputs,validationErrors);invalidateSimulationResults(validationErrors);return false;}
  clearSteadyBridgeInputErrors();$("steadyBridgeInputError").textContent="";$("calcStatus").classList.remove("error");$("steadyBridgeStatus").classList.remove("error");
  stop();comparisonView=false;if(typeof compareButton!=="undefined")compareButton.textContent="부재 유무 비교 보기";result=simulateWall(config);renderFrame(0);
  renderThermalBridgeInfo(result.bridgeMetrics);renderSteadyBridgeComparison();
  const m=MATERIALS[config.material],paneText=config.paneWidths.map(width=>`${width.toFixed(0)} mm`).join(" + "),positionLabels={outer:"외측 정렬",center:"중앙 정렬",inner:"내측 정렬"};
  $("settingSummary").innerHTML=`<div class="summary-row"><span>벽체 / 단열재</span><b>${m.name} · ${config.thicknessMm} / ${config.insulationMm} mm</b></div><div class="summary-row"><span>창호 위치</span><b>${positionLabels[config.windowInstallPosition]}</b></div><div class="summary-row"><span>창 크기</span><b>${config.windowWidth} × ${config.windowHeight} mm</b></div><div class="summary-row"><span>창 분할 / 폭</span><b>${config.paneCount}장 · ${paneText}</b></div><div class="summary-row"><span>유리 / 창틀</span><b>${config.glazing} / ${config.frame}</b></div><div class="summary-row"><span>외기 / 실내</span><b>${config.outdoorC} / ${config.indoorC} °C</b></div>`;
  $("endTimeLabel").textContent=`${config.durationHours}시간`;$("bridgeEndTimeLabel").textContent=`${config.durationHours}시간`;
  $("modelInfo").innerHTML=`<div class="summary-row"><span>단면 격자</span><b>${result.nx} × ${result.ny}</b></div><div class="summary-row"><span>계산 시간 간격</span><b>${result.dt.toFixed(3)} s</b></div><div class="summary-row"><span>표면 모델 간격 / 격자</span><b>${result.facadeDt.toFixed(1)} s · ${result.snapshots[0].facadeGeometry.nx} × ${result.snapshots[0].facadeGeometry.nz}</b></div><div class="summary-row"><span>외부 / 내부 표면 h</span><b>${result.hOut.toFixed(1)} / ${result.hIn.toFixed(1)} W/(m²·K)</b></div><div class="summary-row"><span>유리 공기층 h</span><b>${result.hGap.toFixed(2)} W/(m²·K)</b></div><div class="summary-row"><span>창 분할 열교 보정</span><b>${result.mullionCorrection.toFixed(2)} W/(m²·K)</b></div>`;
  $("playBtn").disabled=false;$("timeSlider").disabled=false;$("bridgeTimeSlider").disabled=false;
  return true;
}
const surfaceTimeline=$("timeSlider").closest(".timeline");
$("thermalCanvas").parentElement.before(surfaceTimeline);
const compareButton=document.createElement("button");
compareButton.id="surfaceCompareButton";compareButton.className="secondary surface-compare";
compareButton.textContent="부재 유무 비교 보기";
$("thermalCanvas").parentElement.before(compareButton);
compareButton.onclick=()=>{comparisonView=!comparisonView;compareButton.textContent=comparisonView?"설치 조건 열화상 보기":"부재 유무 비교 보기";renderFrame(currentIndex)};

function renderFrame(i){
  if(!result)return;
  currentIndex=Math.max(0,Math.min(result.snapshots.length-1,i));
  const f=result.snapshots[currentIndex],min=TEMPERATURE_SCALE_MIN,max=TEMPERATURE_SCALE_MAX;
  const shown=comparisonView&&f.facadeBaseline?{...f,facade:f.facadeBaseline,facadeStats:f.facadeBaselineStats}:f;
  drawThermalSurface($("thermalCanvas"),shown,config,min,max);
  drawTransientSection($("bridgeTransientCanvas"),f,config,min,max);
  $("cameraTime").textContent=fmt(f.time);$("timeLabel").textContent=fmt(f.time);$("timeSlider").max=result.snapshots.length-1;$("timeSlider").value=currentIndex;
  $("bridgeTimeLabel").textContent=fmt(f.time);$("bridgeTimeSlider").max=result.snapshots.length-1;$("bridgeTimeSlider").value=currentIndex;
  if(!temperatureLegendsReady){
    for(const id of ["bridgeLegendHigh","surfaceLegendHigh"]) $(id).textContent=`${max.toFixed(1)} °C`;
    for(const id of ["bridgeLegendLow","surfaceLegendLow"]) $(id).textContent=`${min.toFixed(1)} °C`;
    drawTemperatureScale($("bridgeLegendCanvas"),min,max);drawTemperatureScale($("surfaceLegendCanvas"),min,max);
    temperatureLegendsReady=true;
  }
  const surfaceStats=shown.facadeStats||shown.stats;
  $("readouts").innerHTML=`<div class="readout"><span>외기 경계 온도</span><b>${config.outdoorC.toFixed(1)} °C</b></div><div class="readout"><span>실내 경계 온도</span><b>${config.indoorC.toFixed(1)} °C</b></div><div class="readout"><span>외벽 표면 최저 온도</span><b>${surfaceStats.min.toFixed(1)} °C</b></div><div class="readout"><span>외벽 표면 평균 온도</span><b>${surfaceStats.mean.toFixed(1)} °C</b></div><div class="readout"><span>외벽 표면 최고 온도</span><b>${surfaceStats.max.toFixed(1)} °C</b></div><div class="readout"><span>표면 격자</span><b>${f.facadeGeometry?.nx||f.nx} × ${f.facadeGeometry?.nz||f.ny} cells</b></div>`;
  drawChart($("chartCanvas"),result.snapshots,currentIndex);
}

function stop(){playing=false;clearInterval(timer);timer=null;if($("playBtn"))$("playBtn").disabled=false;if($("pauseBtn"))$("pauseBtn").disabled=true}

$("openSettings").onclick=()=>{
  installJunctionInputs();$("capstone").checked=config.capstone;$("bracket").checked=config.bracket;$("bracketPosition").value=config.bracketPosition;$("bracketWidthMm").value=config.bracketWidthMm;
  $("material").value=config.material;$("thickness").value=config.thicknessMm;$("insulation").value=config.insulationMm;$("windowInstallPosition").value=config.windowInstallPosition;$("outdoor").value=config.outdoorC;$("indoor").value=config.indoorC;$("initial").value=config.initialC;$("timeStep").value=config.timeStep;$("glazing").value=config.glazing;$("windowWidth").value=config.windowWidth;$("windowHeight").value=config.windowHeight;$("paneCount").value=config.paneCount;$("samePaneWidths").checked=config.samePaneWidths;$("frame").value=config.frame;
  renderPaneWidthInputs(true);refreshProps();$("settingsModal").classList.remove("hidden");
};
$("closeSettings").onclick=$("cancelSettings").onclick=()=>$("settingsModal").classList.add("hidden");
$("material").onchange=refreshProps;$("frame").onchange=refreshProps;
$("windowWidth").oninput=()=>renderPaneWidthInputs();$("paneCount").onchange=()=>renderPaneWidthInputs(true);
$("samePaneWidths").onchange=()=>renderPaneWidthInputs();$("paneWidthInputs").oninput=updatePaneWidthSummary;
$("applySettings").onclick=applyConfig;

$("playBtn").onclick=()=>{if(currentIndex===result.snapshots.length-1)renderFrame(0);playing=true;$("playBtn").disabled=true;$("pauseBtn").disabled=false;timer=setInterval(()=>{if(currentIndex>=result.snapshots.length-1)stop();else renderFrame(currentIndex+1)},50)};
$("pauseBtn").onclick=stop;$("resetBtn").onclick=()=>{stop();renderFrame(0)};$("timeSlider").oninput=e=>{stop();renderFrame(+e.target.value)};
$("bridgeTimeSlider").oninput=e=>{stop();renderFrame(+e.target.value)};
$("bridgeEndTimeLabel").textContent=$("endTimeLabel").textContent;
function activateAnalysisTab(which){
  const bridge=which==="bridge";
  $("bridgeTab").classList.toggle("hidden",!bridge);$("transientTab").classList.toggle("hidden",bridge);
  $("bridgeTabButton").classList.toggle("active",bridge);$("transientTabButton").classList.toggle("active",!bridge);
  $("bridgeTabButton").setAttribute("aria-selected",String(bridge));$("transientTabButton").setAttribute("aria-selected",String(!bridge));
}
$("bridgeTabButton").onclick=()=>activateAnalysisTab("bridge");$("transientTabButton").onclick=()=>activateAnalysisTab("transient");
function attachTemperatureTooltip(canvasId,tooltipId,readTemperature){
  const canvas=$(canvasId),tooltip=$(tooltipId),host=canvas.parentElement;
  const hide=()=>tooltip.classList.remove("visible");
  canvas.addEventListener("mousemove",event=>{
    const rect=canvas.getBoundingClientRect();
    const x=(event.clientX-rect.left)*canvas.width/rect.width,y=(event.clientY-rect.top)*canvas.height/rect.height;
    const value=readTemperature(result?.snapshots[currentIndex],canvas,x,y);
    if(!Number.isFinite(value)){hide();return}
    tooltip.textContent=`${value.toFixed(1)} °C`;
    tooltip.classList.add("visible");
    const localX=canvas.offsetLeft+event.clientX-rect.left+14,localY=canvas.offsetTop+event.clientY-rect.top+14;
    tooltip.style.left=`${Math.max(4,Math.min(host.clientWidth-tooltip.offsetWidth-6,localX))}px`;
    tooltip.style.top=`${Math.max(4,Math.min(host.clientHeight-tooltip.offsetHeight-6,localY))}px`;
  });
  canvas.addEventListener("mouseleave",hide);
}
attachTemperatureTooltip("thermalCanvas","surfaceHeatTooltip",(snapshot,canvas,x,y)=>{
  const facade=comparisonView?snapshot?.facadeBaseline:snapshot?.facade;
  if(!facade)return NaN;
  const {nx,nz}=snapshot.facadeGeometry,w=canvas.width,h=canvas.height;
  const cell=Math.min((w-68)/nx,(h-52)/nz),plotW=cell*nx,plotH=cell*nz,left=(w-plotW)/2,top=(h-plotH)/2;
  const col=Math.floor((x-left)/cell),row=Math.floor((y-top)/cell);
  if(col<0||col>=nx||row<0||row>=nz)return NaN;
  return facade[row*nx+col];
});
attachTemperatureTooltip("bridgeTransientCanvas","bridgeHeatTooltip",(snapshot,canvas,x,y)=>{
  if(!snapshot?.temperatures)return NaN;
  const {nx,ny}=snapshot,w=canvas.width,h=canvas.height,left=96,top=76,plotW=w-126,plotH=h-150;
  if(x<left||x>=left+plotW||y<top||y>=top+plotH)return NaN;
  const col=Math.floor((x-left)*nx/plotW),row=Math.floor((y-top)*ny/plotH);
  return snapshot.temperatures[col*ny+row];
});
function attachSteadyBridgeTooltip(canvasId,tooltipId,getResult){
  const canvas=$(canvasId),tooltip=$(tooltipId),host=canvas.parentElement;
  const hide=()=>tooltip.classList.remove("visible");
  canvas.addEventListener("mousemove",event=>{
    const rect=canvas.getBoundingClientRect();
    if(!rect.width||!rect.height){hide();return;}
    const info=mapSteadyBridgeCanvasPoint(getResult(),(event.clientX-rect.left)*canvas.width/rect.width,
      (event.clientY-rect.top)*canvas.height/rect.height,canvas.width);
    if(!info){hide();return;}
    tooltip.textContent=formatSteadyBridgeTooltip(info);
    tooltip.classList.add("visible");
    const hostRect=host.getBoundingClientRect(),localX=event.clientX-hostRect.left+14,localY=event.clientY-hostRect.top+14;
    tooltip.style.left=`${Math.max(4,Math.min(host.clientWidth-tooltip.offsetWidth-6,localX))}px`;
    tooltip.style.top=`${Math.max(4,Math.min(host.clientHeight-tooltip.offsetHeight-6,localY))}px`;
  });
  canvas.addEventListener("mouseleave",hide);
}
attachSteadyBridgeTooltip("steadyMetalTemperatureCanvas","steadyMetalTemperatureTooltip",()=>steadyBridgeDisplayData?.ordinaryBracket);
attachSteadyBridgeTooltip("steadyBreakTemperatureCanvas","steadyBreakTemperatureTooltip",()=>steadyBridgeDisplayData?.thermalBreakBracket);
$("steadyBridgeResultsTitle").textContent="브래킷 열교 비교 결과";
$("steadyBridgeStatus").textContent="입력값을 확인해 주세요.";
$("bridgeTabButton").textContent="창호 설치 위치별 열교 해석";$("transientTabButton").textContent="시간별 온도장 보기";
$("bridgeTitle").textContent="창호 설치 위치별 열교 해석";
$("steadyMetalVisualTitle").textContent="일반 금속 브래킷";$("steadyBreakVisualTitle").textContent="열교 차단 브래킷";
$("steadyBridgeLegendCanvas").setAttribute("aria-label","공통 온도 색상 범례");
$("steadyMetalTemperatureCanvas").setAttribute("aria-label","일반 금속 브래킷 정상상태 2차원 온도 분포");
$("steadyBreakTemperatureCanvas").setAttribute("aria-label","열교 차단 브래킷 정상상태 2차원 온도 분포");
document.querySelector(".steady-legend-unit").textContent="온도 (°C)";
document.querySelector(".steady-bridge-results .steady-zone-legend").innerHTML="<span><i class=\"zone-wall\"></i>벽체</span><span><i class=\"zone-insulation\"></i>단열재</span><span><i class=\"zone-metal\"></i>금속 브래킷</span><span><i class=\"zone-break\"></i>열교 차단재</span>";
$("steadyMetalVisualMessage").textContent="계산 결과가 없습니다.";$("steadyBreakVisualMessage").textContent="계산 결과가 없습니다.";
$("steadyBracketType").parentElement.nextElementSibling.textContent="두 조건을 같은 벽체 및 환경에서 계산해 비교합니다. 선택한 브래킷을 먼저 표시합니다.";
document.querySelector(".steady-bridge-results .small-note").textContent="ψ는 기준 열관류율과 기준 길이를 모두 입력한 경우에만 계산합니다. 2D 단면 모델은 브래킷의 3D 형상 전체를 나타내지 않습니다.";
document.querySelector(".topbar .status").textContent="2D 단면 해석 + 시간 해석";
document.querySelector(".settings .small-note").textContent="열교 단면은 10 mm 격자의 대표 단면 모델입니다. 설치 위치, 벽체·단열재 두께, 재료 및 경계조건을 바꿔 결과를 비교하세요.";
document.querySelector(".controls .small-note").textContent="조건을 바꾸면 계산 온도장과 시간 이력을 다시 계산합니다.";
document.querySelector(".bridge-boundary").childNodes[0].textContent="해석 조건 · ";
const startupErrors=validateSteadyBridgeFormInputs(config,readSteadyBridgeInputs(),{outdoorC:config.outdoorC,indoorC:config.indoorC});
if(startupErrors.length){markSteadyBridgeInputErrors(config,readSteadyBridgeInputs(),startupErrors);invalidateSimulationResults(startupErrors);}
else try{calculate()}catch(error){
  console.error("Initial simulation failed",error);
  invalidateSimulationResults([`초기 계산 오류: ${error?.message||error}`]);
  const status=$("calcStatus");
  if(status){status.textContent=`초기 계산 오류: ${error?.message||error}`;status.classList.add("active","error");status.title=error?.stack||"";}
}











