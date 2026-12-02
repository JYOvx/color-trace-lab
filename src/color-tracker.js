export {COLORS} from '../color/color-palette.js';
export {handsFromLandmarks,selectHeldCandidate,evaluateHeldCandidates} from '../tracking/object-tracker.js';

// 색상 찾기 성공 기준: 중앙 상자 안 목표색 비율 15% 유지
export const SUCCESS_COVERAGE = 0.15;
// 목표 색상 유지 시간(ms): 너무 순식간에 넘어가지 않도록 0.4초(400ms)로 설정합니다.
export const HOLD_DURATION_MS = 400;
// 카메라 프레임 사이의 공백이 이 시간을 넘기면 연속 유지로 인정하지 않습니다.
const MAX_FRAME_GAP_MS = 250;

export class ColorHold {
  constructor(){this.reset();}
  reset(){this.since=null;this.last=null;this.success=false;}
  update(coverage, now) {
    if(this.success) return {success:true,progress:1};
    if(this.last!==null&&(now-this.last>MAX_FRAME_GAP_MS||now<this.last)) this.since=null;
    this.last=now;
    if(coverage<SUCCESS_COVERAGE){this.since=null;return {success:false,progress:0};}
    if(this.since===null) this.since=now;
    const progress=Math.min(1,(now-this.since)/HOLD_DURATION_MS);
    this.success=progress>=1;
    return {success:this.success,progress};
  }
}
