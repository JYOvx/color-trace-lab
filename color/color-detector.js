import {COLORS} from './color-palette.js';

// 웹캠 센서의 픽셀 단위 색상 노이즈를 줄이기 위한 미디언 블러 커널 크기입니다.
const DENOISE_KERNEL_SIZE = 3;
// 물체 표면의 빛 반사 구멍을 메우고 잔여 노이즈를 정리하는 형태학 커널 크기입니다.
const MORPH_KERNEL_SIZE = 3;
// 조명 반사나 그림자로 끊어진 물체 영역을 하나로 이어 붙이기 위한 닫기 커널 크기입니다.
const FRAGMENT_CLOSE_KERNEL_SIZE = 5;
// 중앙 안내 상자 테두리만 살짝 스치는 배경 오검출을 막기 위한 최소 상자 점유 비율입니다.
const MIN_ROI_OCCUPANCY = 0.03;

// 색상 담당 A의 입력 프레임을 색상별 후보와 실제 픽셀 비율로 변환합니다.
export class ColorDetector {
  // OpenCV 인스턴스를 받아 색상 검출기를 초기화합니다.
  constructor(cv){this.cv=cv;}

  // OpenCV 행렬을 외부로 넘기지 않고 직렬화 가능한 공통 후보만 반환합니다.
  detect(image,colorId,searchOnly=true,manualPoint=null){
    const cv=this.cv,{width,height}=image,size=width*height;
    const allocated=[];
    const own=mat=>{allocated.push(mat);return mat;};
    try{
      const rgba=own(cv.matFromImageData(image)),rgb=own(new cv.Mat()),hsv=own(new cv.Mat());
      cv.cvtColor(rgba,rgb,cv.COLOR_RGBA2RGB);
      cv.medianBlur(rgb,rgb,DENOISE_KERNEL_SIZE);
      cv.cvtColor(rgb,hsv,cv.COLOR_RGB2HSV);

      const colors=colorId===null?COLORS:[COLORS.find(c=>c.id===colorId)];
      if(!colors[0])throw new Error('알 수 없는 목표 색상');

      const candidates=[],colorStats=[];
      let rawCoverage=0,manualLabel=0;
      const left=Math.ceil(width*.35-.5),right=Math.ceil(width*.65-.5);
      const top=Math.ceil(height*.35-.5),bottom=Math.ceil(height*.65-.5);
      const roi=new cv.Rect(left,top,right-left,bottom-top),roiArea=(right-left)*(bottom-top);

      const morphKernel=own(cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(MORPH_KERNEL_SIZE,MORPH_KERNEL_SIZE)));
      const closeKernel=own(cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(FRAGMENT_CLOSE_KERNEL_SIZE,FRAGMENT_CLOSE_KERNEL_SIZE)));
      const minimumArea=Math.max(8,Math.ceil(size*.001));
      const minimumRoiArea=Math.max(4,Math.ceil(roiArea*MIN_ROI_OCCUPANCY));

      for(const color of colors){
        const raw=own(cv.Mat.zeros(height,width,cv.CV_8UC1)),part=own(new cv.Mat());
        for(const [h0,h1,s0,s1,v0,v1] of color.ranges){
          const lower=new cv.Mat(height,width,cv.CV_8UC3,new cv.Scalar(h0,s0,v0));
          const upper=new cv.Mat(height,width,cv.CV_8UC3,new cv.Scalar(h1,s1,v1));
          try{
            cv.inRange(hsv,lower,upper,part);
            cv.bitwise_or(raw,part,raw);
          }finally{
            lower.delete();
            upper.delete();
          }
        }

        // 계약에 따라 원본 마스크 기준으로 중앙 상자 비율을 기록합니다.
        const coverage=cv.countNonZero(own(raw.roi(roi)))/roiArea;
        rawCoverage+=coverage;
        colorStats.push({colorId:color.id,rawCoverage:coverage});

        // 빛 반사로 끊긴 물체 내부를 먼저 메운 뒤 잔여 점 노이즈를 제거합니다.
        const cleaned=own(new cv.Mat());
        cv.morphologyEx(raw,cleaned,cv.MORPH_CLOSE,morphKernel);
        cv.morphologyEx(cleaned,cleaned,cv.MORPH_OPEN,morphKernel);
        if(color.id==='black'||color.id==='white'||color.id==='yellow'){
          cv.morphologyEx(cleaned,cleaned,cv.MORPH_CLOSE,closeKernel);
        }

        const labels=own(new cv.Mat()),stats=own(new cv.Mat()),centroids=own(new cv.Mat());
        const count=cv.connectedComponentsWithStats(cleaned,labels,stats,centroids,8,cv.CV_32S);
        const roiCounts=new Uint32Array(count);
        for(let y=top;y<bottom;y++){
          for(let x=left;x<right;x++){
            const i=y*width+x;
            if(raw.data[i]&&labels.data32S[i])roiCounts[labels.data32S[i]]++;
          }
        }

        if(manualPoint){
          const x=Math.floor(manualPoint.x*width),y=Math.floor(manualPoint.y*height);
          if(x>=0&&x<width&&y>=0&&y<height&&raw.data[y*width+x])manualLabel=labels.intAt(y,x);
        }

        for(let label=1;label<count;label++){
          const area=stats.intAt(label,cv.CC_STAT_AREA);
          if(area<minimumArea||(searchOnly&&roiCounts[label]<minimumRoiArea))continue;
          const box=new cv.Rect(
            stats.intAt(label,cv.CC_STAT_LEFT),
            stats.intAt(label,cv.CC_STAT_TOP),
            stats.intAt(label,cv.CC_STAT_WIDTH),
            stats.intAt(label,cv.CC_STAT_HEIGHT)
          );
          // 후보를 연결할 때 채운 픽셀은 일치율과 중앙 상자 점유율에 포함하지 않습니다.
          const colorCoverage=cv.countNonZero(own(raw.roi(box)))/(box.width*box.height);
          candidates.push({
            colorId:color.id,
            labelId:label,
            x:(centroids.doubleAt(label,0)+.5)/width,
            y:(centroids.doubleAt(label,1)+.5)/height,
            area,
            roiArea:roiCounts[label],
            bounds:{x:box.x/width,y:box.y/height,width:box.width/width,height:box.height/height},
            colorCoverage
          });
        }
      }
      return {engine:'opencv',frameArea:size,roiArea,rawCoverage,candidates,manualLabel,colorStats};
    }finally{
      for(const mat of allocated.reverse())mat.delete();
    }
  }
}
