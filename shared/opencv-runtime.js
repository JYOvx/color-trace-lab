let loading;
// 공용 OpenCV 번들을 한 번만 준비하고 실패하면 다시 시도할 수 있게 합니다.
export function loadOpenCV(){
  if(loading)return loading;
  loading=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src=new URL('../vendor/opencv/opencv.js',import.meta.url).href;script.async=true;
    const timer=setTimeout(()=>reject(new Error('OpenCV 준비 시간 초과')),20000);
    script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('OpenCV 파일을 불러오지 못했습니다.'));};
    script.onload=()=>{
      // 4.9's module is a self-resolving Emscripten thenable, not a native Promise.
      // Wrap it so Promise assimilation never recursively awaits the module itself.
      const ready=cv=>{try{if(!cv?.Mat||!cv.connectedComponentsWithStats)throw new Error('필요한 OpenCV 기능이 없습니다.');clearTimeout(timer);resolve({cv});}catch(error){clearTimeout(timer);reject(error);}};
      const cv=window.cv;
      if(typeof cv?.then==='function')cv.then(ready);
      else if(cv?.Mat)ready(cv);
      else{clearTimeout(timer);reject(new Error('OpenCV 모듈을 초기화하지 못했습니다.'));}
    };
    document.head.append(script);
  }).catch(error=>{loading=null;throw error;});
  return loading;
}

