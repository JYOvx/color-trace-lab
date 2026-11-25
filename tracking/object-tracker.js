// 추적 담당 B가 관리하는 좌표 변환과 물체 선택·유지 로직입니다.
export function handsFromLandmarks(landmarks,crop={x:0,y:0,width:1,height:1}) {
  return landmarks.map(fullPoints=>{
    const points=fullPoints.map(point=>({...point,x:(point.x-crop.x)/crop.width,y:(point.y-crop.y)/crop.height}));
    const palm=Math.hypot(points[5].x-points[17].x,points[5].y-points[17].y);
    return {points:points.filter((_,i)=>i!==0),gripPoints:[4,8,12,16,20].map(i=>points[i]),radius:Math.max(.07,Math.min(.22,palm*1.4))};
  });
}

export function selectHeldCandidate(candidates, frameArea, previous, {hands,now,lastHandAt,lastTargetAt}) {
  return evaluateHeldCandidates(candidates,frameArea,previous,{hands,now,lastHandAt,lastTargetAt}).target;
}

// 기록 전처럼 손 정보가 없는 후보 선택을 맡고 전체 색 비교에서는 넓은 배경을 제외합니다.
export function selectPreviewCandidates(candidates,frameArea,previous,allColors=false){
  // 정렬이 호출자 소유의 원본 후보 배열 순서를 바꾸지 않도록 복사합니다.
  const available=(allColors?candidates.filter(candidate=>candidate.area/frameArea<=.3):candidates).slice();
  available.sort((a,b)=>previous?Math.hypot(a.x-previous.x,a.y-previous.y)-Math.hypot(b.x-previous.x,b.y-previous.y)||b.area-a.area:b.area-a.area);
  return {target:available[0]??null,candidates:available};
}

export function evaluateHeldCandidates(candidates,frameArea,previous,{hands,now,lastHandAt,lastTargetAt,manualPoint=null,manualLabel=0,manualLock=false}) {
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const locked=previous&&now-lastTargetAt<750;
  const boxDistance=(point,box)=>Math.hypot(Math.max(box.x-point.x,0,point.x-box.x-box.width),Math.max(box.y-point.y,0,point.y-box.y-box.height));
  const overlap=(a,b)=>a&&b&&Math.min(a.x+a.width,b.x+b.width)>Math.max(a.x,b.x)&&Math.min(a.y+a.height,b.y+b.height)>Math.max(a.y,b.y);
  const diagnostics=candidates.map(candidate=>{
    const contactDistances=hands.map(hand=>Math.min(...(hand.gripPoints??hand.points).map(point=>candidate.bounds?boxDistance(point,candidate.bounds):distance(candidate,point))));
    const contactDistance=Math.min(...contactDistances);
    const nearHand=hands.some((hand,index)=>contactDistances[index]<=Math.min(.12,hand.radius*.65));
    const sameRegion=nearHand&&locked&&overlap(candidate.bounds,previous.bounds);
    let reason='ELIGIBLE';
    if(candidate.area/frameArea>.3)reason='BACKGROUND_SIZED';
    else if(manualPoint&&(!manualLabel||candidate.labelId!==manualLabel))reason='NOT_SELECTED_OBJECT';
    else if(manualLock&&!manualPoint&&!locked)reason='SELECTED_OBJECT_LOST';
    else if(locked&&distance(candidate,previous)>(sameRegion ? .25 : .18))reason='POSITION_JUMP';
    else if(locked&&(candidate.area/previous.area>(sameRegion?6:3)||candidate.area/previous.area<(sameRegion?1/6:.25)))reason='SIZE_CHANGE';
    else if(!manualPoint&&!manualLock&&hands.length&&!nearHand)reason='HAND_TOO_FAR';
    else if(!manualPoint&&!manualLock&&!hands.length&&!(locked&&now-lastHandAt<=300&&distance(candidate,previous)<=.08))reason='NO_HAND';
    return {candidate,reason,contactDistance};
  });
  const plausible=diagnostics.filter(d=>d.reason==='ELIGIBLE');
  plausible.sort((a,b)=>previous&&locked ? distance(a.candidate,previous)-distance(b.candidate,previous)||b.candidate.area-a.candidate.area : a.contactDistance-b.contactDistance||b.candidate.area-a.candidate.area);
  const target=plausible[0]?.candidate??null;
  const rejectionCounts={};for(const d of diagnostics)if(d.reason!=='ELIGIBLE')rejectionCounts[d.reason]=(rejectionCounts[d.reason]??0)+1;
  const reason=target?'TRACKED':!candidates.length?'NO_COLOR_COMPONENT':Object.entries(rejectionCounts).sort((a,b)=>b[1]-a[1])[0]?.[0]??'NO_ELIGIBLE_TARGET';
  return {target,reason,rejectionCounts,diagnostics:diagnostics.slice(0,20).map((d,index)=>({candidateIndex:index,reason:d.reason}))};
}

