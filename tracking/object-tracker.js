// 추적 담당 B가 관리하는 좌표 변환과 물체 선택·유지 로직입니다. (손 인식 조건 제거 버전)
export function handsFromLandmarks(landmarks = [], crop = {x: 0, y: 0, width: 1, height: 1}) {
  return [];
}

export function selectHeldCandidate(candidates, frameArea, previous, options = {}) {
  return evaluateHeldCandidates(candidates, frameArea, previous, options).target;
}

// 기록 전과 동일하게 후보 선택을 맡고 전체 색 비교에서는 넓은 배경을 제외합니다.
export function selectPreviewCandidates(candidates, frameArea, previous, allColors = false) {
  const available = allColors ? candidates.filter(candidate => candidate.area / frameArea <= 0.3) : [...candidates];
  available.sort((a, b) =>
    previous
      ? Math.hypot(a.x - previous.x, a.y - previous.y) - Math.hypot(b.x - previous.x, b.y - previous.y) || b.area - a.area
      : b.area - a.area
  );
  return {target: available[0] ?? null, candidates: available};
}

export function evaluateHeldCandidates(
  candidates,
  frameArea,
  previous,
  {now = performance.now(), lastTargetAt = -Infinity, manualPoint = null, manualLabel = 0, manualLock = false, retainTarget = false} = {}
) {
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const recent = Boolean(previous && now - lastTargetAt < 750);
  // 그리기 중에는 검출 공백이나 직접 지정으로 다른 물체까지 선이 이어지는 것을 막습니다.
  const locked = Boolean(previous && (recent || retainTarget));
  const overlap = (a, b) =>
    a && b && Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);

  const diagnostics = candidates.map(candidate => {
    const sameRegion = locked && overlap(candidate.bounds, previous.bounds);
    let reason = 'ELIGIBLE';

    if (candidate.area / frameArea > 0.3) {
      reason = 'BACKGROUND_SIZED';
    } else if (manualPoint && (!manualLabel || candidate.labelId !== manualLabel)) {
      reason = 'NOT_SELECTED_OBJECT';
    } else if (manualLock && !manualPoint && !recent) {
      reason = 'SELECTED_OBJECT_LOST';
    } else if (locked && distance(candidate, previous) > (sameRegion ? 0.25 : 0.18)) {
      reason = 'POSITION_JUMP';
    } else if (locked && (candidate.area / previous.area > (sameRegion ? 6 : 3) || candidate.area / previous.area < (sameRegion ? 1 / 6 : 0.25))) {
      reason = 'SIZE_CHANGE';
    }

    return {candidate, reason};
  });

  const plausible = diagnostics.filter(d => d.reason === 'ELIGIBLE');

  // 이미 추적 중인 물체가 있으면 이전 위치와 가장 가까운 후보를 유지하고, 새로 찾을 때는 가장 면적이 큰 색상 물체를 우선 선택
  plausible.sort((a, b) =>
    locked
      ? distance(a.candidate, previous) - distance(b.candidate, previous) || b.candidate.area - a.candidate.area
      : b.candidate.area - a.candidate.area
  );

  const target = plausible[0]?.candidate ?? null;
  const rejectionCounts = {};
  for (const d of diagnostics) {
    if (d.reason !== 'ELIGIBLE') {
      rejectionCounts[d.reason] = (rejectionCounts[d.reason] ?? 0) + 1;
    }
  }

  const reason = target
    ? 'TRACKED'
    : !candidates.length
      ? 'NO_COLOR_COMPONENT'
      : Object.entries(rejectionCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'NO_ELIGIBLE_TARGET';

  return {
    target,
    reason,
    rejectionCounts,
    diagnostics: diagnostics.slice(0, 20).map((d, index) => ({candidateIndex: index, reason: d.reason}))
  };
}
