import {COLORS, ColorHold, HOLD_DURATION_MS, SUCCESS_COVERAGE} from './color-tracker.js';
import {loadOpenCV,OpenCVTracker} from './opencv-tracker.js';
import {createDebugRecorder} from './debug-recorder.js';
import {trianglePath,createTraceJudge} from './trace-path.js';
import {loadRankings, saveRankingEntry, renderRankingBoard} from './ranking.js';
const TIME_BUDGET=30000,COUNTDOWN=3000;

export function createColorPractice({video, playArea, isCameraReady}) {
  const panel=document.createElement('section');
  panel.className='color-practice';
  panel.innerHTML=`<details><summary>물체 지정과 인식 정보</summary>
    <div class="detection-stats"><span>상자 안 색상 비율 <b id="raw-color-coverage">—</b></span><span>선택한 물체 인정 비율 <b id="color-coverage">—</b></span><span>${HOLD_DURATION_MS/1000}초 유지 <b id="color-hold">—</b></span></div>
    <progress id="hold-progress" max="1" value="0" aria-label="목표 색상 ${HOLD_DURATION_MS/1000}초 유지 진행"></progress>
    <button id="select-held-object" class="secondary" disabled>물체 직접 지정</button><button id="auto-held-object" class="secondary" hidden>자동 색상 추적으로 전환</button>
    <small>같은 색 물체가 여럿이면 ‘물체 직접 지정’을 누르고 영상 속 물체를 선택하세요.</small></details>`;
  document.querySelector('aside').append(panel);
  const $=id=>document.getElementById(id);
  COLORS.forEach(color=>$('practice-color').add(new Option(color.name,color.id)));
  for(const color of COLORS){
    const button=document.createElement('button');button.type='button';button.dataset.color=color.id;
    button.className='color-choice';button.setAttribute('aria-label',`${color.name} 선택`);
    const swatch=document.createElement('span');swatch.style.background=color.hex;swatch.setAttribute('aria-hidden','true');
    button.append(swatch,color.name);
    button.addEventListener('click',()=>{$('practice-color').value=color.id;$('practice-color').dispatchEvent(new Event('change'));});
    $('color-palette').append(button);
  }
  function previewChoice(){
    const color=COLORS.find(c=>c.id===$('practice-color').value);
    $('target-name').textContent=color?`선택한 색상 · ${color.name}`:'시작할 때 랜덤으로 선택합니다';
    $('color-swatch').style.background=color?.hex??'transparent';
    for(const button of $('color-palette').children)button.setAttribute('aria-pressed',String(button.dataset.color===color?.id));
  }
  previewChoice();
  // 삼각형·궤적 표시: 플레이 영역과 같은 정규화 좌표(0~1). 반전 화면이면 마커처럼 좌우를 뒤집습니다.
  const svgNS='http://www.w3.org/2000/svg',overlay=document.createElementNS(svgNS,'svg');
  overlay.setAttribute('viewBox','0 0 1 1');overlay.setAttribute('preserveAspectRatio','none');overlay.classList.add('trace-overlay');overlay.setAttribute('aria-hidden','true');playArea.append(overlay);
  const marker=document.createElement('div');marker.className='object-marker';marker.hidden=true;
  marker.setAttribute('aria-hidden','true');playArea.append(marker);
  const canvas=document.createElement('canvas');canvas.width=160;canvas.height=160;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  const hold=new ColorHold();
  let generation=0,lastTargetAt=-Infinity;
  let tracker=null;
  let active=false,found=false,target=null,previous=null,lastProcessed=-Infinity,frameId=null;
  // 포인터 위치 보정용 상태: 천천히 움직일 때는 떨림을 줄이고, 빠를 때는 새 위치를 더 빠르게 반영합니다.
  let pointerX=null,pointerY=null,pointerAt=null;
  let practiceReady=false;
  // 미리보기는 게임 판정과 분리하고 약 4회/초만 전체 색상을 비교합니다.
  let previewPrevious=null,lastRecognized=-Infinity;
  let manualPoint=null,manualLock=false,selecting=false;
  let phase=null,searchStart=0,remaining=TIME_BUDGET,countdownUntil=0,drawStart=0,path=null,judge=null,lost=false,outcome=null;
  function timeLeft(now){return phase==='search'?TIME_BUDGET-(now-searchStart):phase==='countdown'?remaining:phase==='draw'?remaining-(now-drawStart):Math.max(0,remaining);}
  function renderOverlay(){
    overlay.replaceChildren();overlay.style.transform=video.classList.contains('mirrored')?'scaleX(-1)':'';
    if(!path)return;
    const el=(name,attrs)=>{const node=document.createElementNS(svgNS,name);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);overlay.append(node);return node;};
    if(phase!=='countdown')el('polygon',{points:path.vertices.map(p=>`${p.x},${p.y}`).join(' '),class:'trace-target'});
    el('circle',{cx:path.start.x,cy:path.start.y,r:.06,class:'trace-start'});
    const s=judge?.state();if(!s?.points.length)return;
    // 실제 검출 궤적은 실선, 끊김 뒤 복원한 직선은 점선(확정 규칙).
    s.points.forEach((p,i)=>{if(!i)return;const a=s.points[i-1];const line=el('line',{x1:a.x,y1:a.y,x2:p.x,y2:p.y,class:s.restoredSegments.includes(i)?'trace-line restored':'trace-line'});if(target?.hex)line.style.stroke=target.hex;});
  }
  let lastTime=-1;
  // 기록 시작 = 게임 시작, 기록 종료(직접·38초 상한·카메라 끄기) = 게임 초기화.
  let deadline=null;
  const debug=createDebugRecorder({video,container:document.querySelector('aside'),isCameraReady,prepare:prepareGame,onStart:start,
    onStop:reason=>{if(reason!=='game-ended')reset('기록을 마쳤습니다. 새 기록을 시작할 수 있어요.');},
    onAvailability:(available,message,failed)=>{
      $('play-again').disabled=!available;
      $('result-save').textContent=message;
      $('result-retry').hidden=!failed;
    }});
  $('play-again').addEventListener('click',()=>{
    $('practice-color').value=target.id;
    previewChoice();
    debug.start();
  });
  $('result-retry').addEventListener('click',()=>debug.retry());
  // 프레임 수신이 멎어도 시간 제한을 지킵니다.
  function armDeadline(at,reason){
    clearTimeout(deadline);
    deadline=setTimeout(()=>finishGame(reason,at),Math.max(0,at-performance.now()));
  }
  // 마지막 판정을 보존하고 현재 녹화만 자동 저장합니다.
  function finishGame(reason,now){
    if(!active)return;
    remaining=reason==='complete'?Math.max(0,timeLeft(now)):0;
    phase='done';$('lobby').dataset.phase='done';outcome=reason;active=false;
    clearTimeout(deadline);cancelFrame();
    const state=judge?.state();
    const accuracy=state?.accuracy==null?'—':state.accuracy.toFixed(1)+'%';
    const progress=Math.round((state?.progress??0)*100)+'%';
    const seconds=(remaining/1000).toFixed(1)+'초';
    $('time-left').textContent=seconds;$('trace-progress').textContent=progress;$('trace-accuracy').textContent=accuracy;
    $('result-title').textContent={complete:'삼각형 완성!',timeout:'시간 종료 · 미완성','color-failed':'색 찾기 실패'}[reason];
    $('result-score').textContent=accuracy;
    $('result-stats').textContent='진행률 '+progress+' · 남은 시간 '+seconds;
    $('color-status').textContent=$('result-title').textContent;
    $('select-held-object').disabled=true;
    for(const button of $('color-palette').children)button.disabled=false;

    // 결과창에 오늘의 도형 정확도 순위표를 표시하고, 삼각형 완성 시 현재 플레이어 닉네임으로 순위를 등록합니다.
    let rankBoard = document.getElementById('ranking-board');
    if (!rankBoard) {
      rankBoard = document.createElement('div');
      rankBoard.id = 'ranking-board';
      rankBoard.className = 'ranking-board';
      rankBoard.tabIndex = 0;
      rankBoard.setAttribute('role','region');
      rankBoard.setAttribute('aria-label','오늘의 도형 정확도 순위');
      $('play-again').before(rankBoard);
    }
    if (reason === 'complete' && state?.accuracy != null) {
      const nickname = (() => { try { return sessionStorage.getItem('color-trace.nickname') || '익명'; } catch { return '익명'; } })();
      const saved = saveRankingEntry({name: nickname, accuracy: state.accuracy, timeLeftMs: remaining, colorName: target?.name});
      if (saved.rank > 0) $('result-stats').textContent += ` · 현재 ${saved.rank}위`;
      renderRankingBoard(rankBoard, saved.rankings, saved.entry.id);
    } else {
      renderRankingBoard(rankBoard, loadRankings());
    }

    $('game-result').hidden=false;$('result-title').focus({preventScroll:true});
    debug.event(reason==='complete'?'trace-complete:'+state.accuracy.toFixed(1):reason==='timeout'?'trace-timeout':'trace-color-failed');
    debug.endGame({timestamp:now,phase,outcome,timeLeftMs:Math.round(remaining),trace:state?{started:state.started,direction:state.direction,passed:state.passed,accuracy:state.accuracy,complete:state.complete}:null});
  }
  function cancelFrame(){
    if(frameId===null)return;
    if(video.requestVideoFrameCallback)video.cancelVideoFrameCallback(frameId);
    else cancelAnimationFrame(frameId);
    frameId=null;
  }
  function reset(message='목표 색을 고르고 아래에서 기록 시작을 누르면 게임이 시작됩니다.') {
    clearTimeout(deadline);$('lobby').dataset.phase='search';$('game-result').hidden=true;$('game-hud').classList.remove('urgent');
    for(const button of $('color-palette').children)button.disabled=false;
    manualPoint=null;manualLock=false;selecting=false;
    $('select-held-object').disabled=true;$('auto-held-object').hidden=true;
    video.parentElement.classList.remove('selecting-object');
    debug.event('practice-reset');
    debug.setTelemetry({timestamp:performance.now(),color:null,hands:[],target:null,reason:'PRACTICE_IDLE',rawCoverage:0,coverage:0});
    generation++;lastTargetAt=-Infinity;
    active=false;cancelFrame();found=false;previous=null;hold.reset();
    marker.hidden=true;pointerX=null;pointerY=null;pointerAt=null;playArea.classList.remove('color-found');
    phase=null;path=null;judge=null;lost=false;outcome=null;remaining=TIME_BUDGET;renderOverlay();
    $('time-left').textContent='30.0초';$('trace-accuracy').textContent='—';$('trace-progress').textContent='—';
    previewPrevious=null;lastRecognized=-Infinity;
    $('color-match').textContent='—';$('detected-color').textContent='—';
    $('raw-color-coverage').textContent='—';$('color-coverage').textContent='—';$('color-hold').textContent='—';$('hold-progress').value=0;
    $('color-status').textContent=message;
    previewChoice();
    if(practiceReady&&isCameraReady())void preparePreview();
  }
  // 카메라 연결만으로 OpenCV 미리보기를 준비하며 녹화와 게임은 시작하지 않습니다.
  async function preparePreview(){
    const version=generation;
    $('color-status').textContent='색상 미리보기를 준비하고 있어요…';
    try{
      const {cv}=await loadOpenCV();
      if(version!==generation||!practiceReady||!isCameraReady()||active||phase==='done')return;
      tracker=new OpenCVTracker(cv);
      $('color-status').textContent='중앙 상자에 물체를 보여 주세요. 기록 전에도 색상을 확인할 수 있어요.';
      lastProcessed=-Infinity;lastTime=-1;schedule();
    }catch(error){
      if(version===generation)$('color-status').textContent='색상 미리보기를 준비하지 못했습니다. 카메라를 다시 연결해 주세요.';
    }
  }
  function updateReady(ready){
    practiceReady=ready;
    $('game-hud').hidden=!ready;
    debug.updateReady();
    reset();
  }
  function schedule(){
    if(frameId!==null||!isCameraReady()||!tracker||phase==='done')return;
    frameId=video.requestVideoFrameCallback ? video.requestVideoFrameCallback(process) : requestAnimationFrame(process);
  }
  function process(now){
    frameId=null;
    if(!isCameraReady()||!tracker||phase==='done')return;
    if(document.hidden){hold.reset();schedule();return;}
    if(now-lastProcessed<80||video.readyState<2||video.currentTime===lastTime){schedule();return;}
    lastTime=video.currentTime;lastProcessed=now;
    try {
      // Crop the source video, not the CSS-scaled or mirrored display.
      const side=Math.min(video.videoWidth,video.videoHeight)*.8;
      context.drawImage(video,(video.videoWidth-side)/2,(video.videoHeight-side)/2,side,side,0,0,160,160);
      const image=context.getImageData(0,0,160,160);
      if(now-lastRecognized>=250){
        const recognized=tracker.analyze(image,null,previewPrevious,!active||!found);
        previewPrevious=recognized.target;lastRecognized=now;
        const color=COLORS.find(c=>c.id===recognized.target?.colorId);
        $('color-match').textContent=color?`${(recognized.colorCoverage*100).toFixed(1)}%`:'—';
        $('detected-color').textContent=color?.name??'미검출';
      }
      if(!active){schedule();return;}
      if(phase==='countdown'&&now>=countdownUntil){phase='draw';drawStart=countdownUntil;lost=false;debug.event('trace-draw-start');}
      const result=tracker.analyze(image,target.id,previous,!found,{now,lastTargetAt,manualPoint,manualLock,retainTarget:phase==='draw'});
      if(manualPoint){manualPoint=null;if(result.target){selecting=false;video.parentElement.classList.remove('selecting-object');}}
      const state=hold.update(result.target ? result.coverage : 0,now);
      debug.setTelemetry({engine:result.engine,selectionMode:manualLock?'manual-held-object':'automatic-color',timestamp:now,videoTime:video.currentTime,color:target.id,rawCoverage:result.rawCoverage,coverage:result.coverage,hands:[],handAgeMs:null,target:result.target,candidateCount:result.candidateCount,candidates:result.candidates,reason:result.reason,rejectionCounts:result.rejectionCounts,diagnostics:result.diagnostics,holdProgress:state.progress,found:state.success,mirrored:video.classList.contains('mirrored'),phase,timeLeftMs:Math.round(timeLeft(now)),outcome,path:path?.vertices??null,trace:judge?(({started,direction,passed,accuracy,complete})=>({started,direction,passed,accuracy,complete}))(judge.state()):null});
      $('raw-color-coverage').textContent=`${(result.rawCoverage*100).toFixed(1)}%`;
      $('color-coverage').textContent=`${(result.coverage*100).toFixed(1)}%`;
      $('color-hold').textContent=`${(state.progress*HOLD_DURATION_MS/1000).toFixed(1)}초`;
      $('hold-progress').value=state.progress;
      if(result.target){
        previous=result.target;
        lastTargetAt=now;
        // 검출 결과에는 색상 ID가 없으므로, 이번 게임에서 인식하는 목표 색상을 직접 적용합니다.
        if(target?.hex){playArea.style.setProperty('--target-color',target.hex);marker.style.backgroundColor=target.hex;}
        const rawX=result.target.x,rawY=result.target.y;
        if(pointerX===null||pointerY===null||pointerAt===null){pointerX=rawX;pointerY=rawY;}
        else {
          const elapsed=Math.max(1,now-pointerAt)/1000;
          const speed=Math.hypot(rawX-pointerX,rawY-pointerY)/elapsed;
          // 속도가 빠를수록 새 검출 위치 비중을 높여 포인터 지연을 줄입니다.
          const alpha=speed>1.2?.92:speed>.55?.78:.48;
          pointerX+=(rawX-pointerX)*alpha;pointerY+=(rawY-pointerY)*alpha;
        }
        pointerAt=now;
        const mirror=video.classList.contains('mirrored');
        marker.style.left=`${(mirror?1-pointerX:pointerX)*100}%`;
        marker.style.top=`${pointerY*100}%`;marker.hidden=false;
      } else marker.hidden=true;
      if((phase==='search'||phase==='draw')&&timeLeft(now)<=0){finishGame(phase==='search'?'color-failed':'timeout',now);return;}
      if(phase==='search'&&state.success){
        // 색상 찾기 성공: 남은 시간을 보존하고 3초 준비(시간 차감 없음) 동안 시작점만 보여 줍니다.
        remaining=Math.max(0,TIME_BUDGET-(now-searchStart));phase='countdown';$('lobby').dataset.phase='draw';countdownUntil=now+COUNTDOWN;
        path=trianglePath(true,video.classList.contains('mirrored'));judge=createTraceJudge(path.vertices);debug.event('trace-countdown');
        armDeadline(countdownUntil+remaining,'timeout');
      }
      if(phase==='draw'){
        if(result.target){judge.add({x:result.target.x,y:result.target.y},{restored:lost});lost=false;}else lost=true;
        const s=judge.state();
        if(timeLeft(now)<=0){finishGame('timeout',now);return;}
        if(s.complete){renderOverlay();finishGame('complete',now);return;}
      }
      const ts=judge?.state();
      $('game-hud').classList.toggle('urgent',timeLeft(now)<=5000);
      $('time-left').textContent=`${(Math.max(0,timeLeft(now))/1000).toFixed(1)}초`;
      $('trace-accuracy').textContent=ts?.started&&ts.accuracy!==null?`${ts.accuracy.toFixed(1)}%`:'—';
      $('trace-progress').textContent=ts?`${Math.round(ts.progress*100)}%`:'—';
      renderOverlay();
      if(state.success){found=true;playArea.classList.add('color-found');}
      let message;
      if(selecting)message=phase==='draw'?'물체를 마지막으로 보인 위치 가까이에서 다시 선택하세요.':'영상 속 물체의 목표색 부분을 눌러 주세요.';
      else if(phase==='countdown')message=`${Math.ceil((countdownUntil-now)/1000)}초 뒤 시작 · 물체를 동그라미(시작점)로 옮기세요.`;
      else if(phase==='draw')message=!result.target?'물체를 마지막으로 보인 위치 가까이 보여 주세요.':ts.started?'삼각형을 따라 한 번에 그려 시작점으로 돌아오세요.':'시작점으로 이동하세요.';
      else if(manualLock&&!result.target)message='지정한 물체를 놓쳤어요. 물체를 다시 지정해 주세요.';
      else if(result.coverage>=SUCCESS_COVERAGE)message=`좋아요! 이 상태를 ${HOLD_DURATION_MS/1000}초 유지해 주세요.`;
      else message=`중앙 상자의 ${SUCCESS_COVERAGE*100}% 이상을 목표색 물체로 채워 주세요.`;
      $('color-status').textContent=message;
    } catch(error) {
      debug.event(`analysis-error:${error.name}`);
      debug.stop();
      reset('영상 분석을 중단했습니다. 카메라를 다시 연결한 뒤 재시도해 주세요.');
      generation++;cancelFrame();
      return;
    }
    schedule();
  }
  // 색상 분석을 먼저 준비해 녹화 상한과 게임 시간을 모두 보장합니다.
  async function prepareGame(){
    if(!isCameraReady())return false;
    reset();
    // 게임 중에는 목표 색을 바꾸지 않습니다(기록 한 개 = 색 한 개).
    for(const button of $('color-palette').children)button.disabled=true;
    $('pencils').open=false;
    const version=generation;
    $('color-status').textContent='색상 분석을 준비하고 있어요…';
    try{const {cv}=await loadOpenCV();tracker=new OpenCVTracker(cv);}catch(error){
      if(version!==generation)return false;
      reset('색상 분석을 준비하지 못했습니다. 다시 시작해 주세요.');return false;
    }
    return version===generation&&isCameraReady();
  }
  // 녹화가 시작된 시각부터 30초 게임을 진행합니다.
  function start(){
    target=COLORS.find(color=>color.id===$('practice-color').value)??COLORS[Math.floor(Math.random()*COLORS.length)];
    $('target-name').textContent=`목표 색상 · ${target.name}`;$('color-swatch').style.background=target.hex;
    playArea.style.setProperty('--target-color',target.hex);marker.style.backgroundColor=target.hex;
    $('color-status').textContent='중앙 상자 안에 목표 색상 물체를 가까이 대 주세요.';
    active=true;lastProcessed=-Infinity;lastTime=-1;phase='search';searchStart=performance.now();debug.event(`game-start:${target.id}`);armDeadline(searchStart+TIME_BUDGET,'color-failed');schedule();
    $('select-held-object').disabled=false;
  }
  // 그리기 중에 선택 방식을 바꿔도 마지막 물체를 복구 기준으로 유지합니다.
  function clearObjectLock(){if(phase!=='draw')previous=null;lastTargetAt=-Infinity;marker.hidden=true;hold.reset();if(found)hold.success=true;}
  $('select-held-object').addEventListener('click',()=>{
    if(!active)return;clearObjectLock();manualLock=true;manualPoint=null;selecting=true;
    $('auto-held-object').hidden=false;video.parentElement.classList.add('selecting-object');debug.event('manual-held-object-selection-armed');
    $('color-status').textContent='영상 속 쥔 물체의 목표색 부분을 클릭하세요.';
  });
  video.parentElement.addEventListener('click',event=>{
    if(!active||!selecting)return;
    const rect=playArea.getBoundingClientRect();let x=(event.clientX-rect.left)/rect.width;const y=(event.clientY-rect.top)/rect.height;
    if(x<0||x>=1||y<0||y>=1){$('color-status').textContent='물체를 점선 플레이 영역 안에 놓고 클릭해 주세요. 손은 밖에 있어도 됩니다.';return;}
    if(video.classList.contains('mirrored'))x=1-x;
    manualPoint={x,y};clearObjectLock();debug.event(`manual-held-object-point:${x.toFixed(3)},${y.toFixed(3)}`);
  });
  $('auto-held-object').addEventListener('click',()=>{clearObjectLock();manualLock=false;manualPoint=null;selecting=false;$('auto-held-object').hidden=true;video.parentElement.classList.remove('selecting-object');debug.event('automatic-color-selection');});
  // A new tab-visible frame must establish a fresh continuous 0.5 second hold.
  document.addEventListener('visibilitychange',()=>{if(!found)hold.reset();});
  $('practice-color').addEventListener('change',()=>{if(!active)previewChoice();});
  return {updateReady,stop:()=>{practiceReady=false;debug.stop();reset();}};
}
