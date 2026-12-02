export class HandDetector {
  constructor() {
    this.worker = null;
    this.hands = [];
    this.timestamp = -Infinity;
    this.busy = false;
    this.error = null;
  }

  async load() {
    // 손 인식 워커(hand-worker.js) 및 모델 로드를 생략하고 즉시 완료 처리
    return Promise.resolve();
  }

  submit(canvas, now, crop) {
    // 프레임을 워커로 전송하지 않음 (CPU/GPU 연산 제거)
  }

  getHands(now) {
    // 항상 손이 없는 상태로 반환
    return [];
  }

  close() {
    this.hands = [];
    this.busy = false;
  }
}