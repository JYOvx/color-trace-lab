// 손 인식 비활성화: MediaPipe 모델 로딩 및 추론을 수행하지 않습니다.
self.onmessage = ({ data }) => {
  if (data.type === 'init') {
    self.postMessage({ type: 'ready' });
  } else if (data.type === 'frame') {
    // 전달받은 비트맵 메모리만 즉시 해제하고 빈 결과 반환
    data.bitmap?.close();
    self.postMessage({
      type: 'hands',
      landmarks: [],
      timestamp: data.timestamp,
      crop: data.crop
    });
  }
};