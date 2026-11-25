import {ColorDetector} from '../color/color-detector.js';
import {evaluateHeldCandidates,selectPreviewCandidates} from '../tracking/object-tracker.js';

// 통합 담당이 A의 색상 후보와 B의 물체 선택을 기존 게임의 반환 형식으로 연결합니다.
export class OpenCVTracker {
  constructor(cv){this.detector=new ColorDetector(cv);}
  // 기존 게임·미리보기의 호출 형식과 판정 지표를 보존합니다.
  analyze(image,colorId,previous=null,searchOnly=true,handContext=null){
    const detection=this.detector.detect(image,colorId,searchOnly,handContext?.manualPoint);
    const selectionContext=handContext?.manualPoint?{...handContext,manualLabel:detection.manualLabel}:handContext;
    const evaluated=selectionContext?evaluateHeldCandidates(detection.candidates,detection.frameArea,previous,selectionContext):null;
    const preview=evaluated?null:selectPreviewCandidates(detection.candidates,detection.frameArea,previous,colorId===null);
    const candidates=preview?.candidates??detection.candidates;
    const target=evaluated?evaluated.target:preview.target;
    return {engine:'opencv',coverage:handContext?(target?.roiArea??0)/detection.roiArea:detection.rawCoverage,rawCoverage:detection.rawCoverage,target,colorCoverage:target?.colorCoverage??null,candidateCount:candidates.length,candidates:candidates.slice(0,20),reason:evaluated?.reason??(target?'TRACKED':'NO_COLOR_COMPONENT'),rejectionCounts:evaluated?.rejectionCounts??{},diagnostics:evaluated?.diagnostics??[]};
  }
}
