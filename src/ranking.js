// 일별 도형 정확도 랭킹 저장 키 접두사와 최대 표시 순위입니다.
const RANKING_KEY_PREFIX = 'color-trace.rankings.v1.';
const MAX_RANKING_ITEMS = 10;

// 사용자 로컬 시간 기준 오늘 날짜 문자열(YYYY-MM-DD)을 반환합니다.
function getTodayKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// 오늘 날짜의 저장 키를 반환하고, 날짜가 지난 이전 랭킹 데이터는 자동 삭제합니다.
function getTodayStorageKey() {
  const todayKey = `${RANKING_KEY_PREFIX}${getTodayKey()}`;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith(RANKING_KEY_PREFIX) && key !== todayKey) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // 저장소 접근이 제한된 환경에서도 오류 없이 진행합니다.
  }
  return todayKey;
}

// 오늘 저장된 랭킹 목록을 정확도 내림차순, 동점 시 남은 시간 내림차순으로 정렬해 반환합니다.
export function loadRankings() {
  try {
    const raw = localStorage.getItem(getTodayStorageKey());
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item.name === 'string' && Number.isFinite(item.accuracy))
      .sort((a, b) => (b.accuracy - a.accuracy) || ((b.timeLeftMs || 0) - (a.timeLeftMs || 0)) || ((a.createdAt || 0) - (b.createdAt || 0)))
      .slice(0, MAX_RANKING_ITEMS);
  } catch {
    return [];
  }
}

// 오늘의 삼각형 완성 기록을 저장하고 갱신된 랭킹 목록과 현재 순위(순위권 밖이면 0)를 반환합니다.
export function saveRankingEntry({name, accuracy, timeLeftMs, colorName}) {
  const cleanName = (name || '').trim() || '익명';
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    accuracy: Math.round(accuracy * 10) / 10,
    timeLeftMs: Math.max(0, Math.round(timeLeftMs || 0)),
    colorName: colorName || '',
    createdAt: Date.now()
  };
  const next = [...loadRankings(), entry]
    .sort((a, b) => (b.accuracy - a.accuracy) || (b.timeLeftMs - a.timeLeftMs) || (a.createdAt - b.createdAt))
    .slice(0, MAX_RANKING_ITEMS);
  try {
    localStorage.setItem(getTodayStorageKey(), JSON.stringify(next));
  } catch {
    // 저장소 용량 제한이나 차단 환경에서도 현재 세션 순위 표시는 유지합니다.
  }
  const rank = next.findIndex((item) => item.id === entry.id) + 1;
  return {rankings: next, rank, entry};
}

// 전달받은 컨테이너 요소 안에 오늘의 도형 정확도 순위표를 렌더링합니다.
export function renderRankingBoard(container, rankings, highlightId = null) {
  if (!container) return;
  container.replaceChildren();
  const title = document.createElement('h3');
  title.textContent = `오늘의 도형 정확도 랭킹 TOP 10 (${getTodayKey()})`;
  container.append(title);

  if (!rankings.length) {
    const empty = document.createElement('p');
    empty.className = 'ranking-empty';
    empty.textContent = '오늘 첫 번째 완성 기록을 남겨보세요!';
    container.append(empty);
    return;
  }

  const list = document.createElement('ol');
  list.className = 'ranking-list';
  rankings.forEach((item, index) => {
    const row = document.createElement('li');
    if (highlightId && item.id === highlightId) row.className = 'is-me';
    const sec = (item.timeLeftMs / 1000).toFixed(1);
    const colorTag = item.colorName ? ` · ${item.colorName}` : '';
    row.textContent = `${index + 1}위  ${item.name}${colorTag} — 정확도 ${item.accuracy.toFixed(1)}% (남은 시간 ${sec}초)`;
    list.append(row);
  });
  container.append(list);
}