// Контур Кинерета во втором (зелёном) канале tiles/eox-water-mask.png.
// Запуск: после tools/water_mask.py (он пишет только первый канал) открыть игру и выполнить в консоли браузера обе части.
// Первая часть вернёт картинку для проверки контура (должно быть около 165 км²), вторая — новый PNG (data URL) маски.
// Часть 1
window.TH=31;
// контур Кинерета со снимков Z12 → дополнение маски воды
(async()=>{const a=latLonToTile(32.92,35.49,12),b=latLonToTile(32.68,35.68,12),nx=b.tx-a.tx+1,ny=b.ty-a.ty+1,Q=4,W=nx*256/Q,H=ny*256/Q,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d',{willReadFrequently:true});g.imageSmoothingQuality='high';
for(let i=0;i<nx;i++)for(let j=0;j<ny;j++)await new Promise(r=>{const m=new Image();m.onload=()=>{g.drawImage(m,i*256/Q,j*256/Q,256/Q,256/Q);r()};m.onerror=r;m.src=`tiles/eox-s2cloudless-2024/12/${a.ty+j}/${a.tx+i}.jpg`});
const d=g.getImageData(0,0,W,H).data,w=new Uint8Array(W*H),at=(la,lo)=>{const n=1048576,r=la*Math.PI/180;return[((lo+180)/360*n-a.tx*256)/Q|0,((1-Math.asinh(Math.tan(r))/Math.PI)/2*n-a.ty*256)/Q|0]};
const[sx,sy]=at(32.82,35.59),st=[sy*W+sx],ok=i=>Math.max(d[i*4],d[i*4+1],d[i*4+2])<(window.TH||42);w[st[0]]=1;while(st.length){const i=st.pop(),x=i%W;for(const k of[i-W,i+W,x?i-1:-1,x<W-1?i+1:-1])if(k>=0&&k<W*H&&!w[k]&&ok(k)){w[k]=1;st.push(k)}}
// дыры внутри
const o=new Uint8Array(W*H),q=[0];o[0]=1;while(q.length){const i=q.pop(),x=i%W;for(const k of[i-W,i+W,x?i-1:-1,x<W-1?i+1:-1])if(k>=0&&k<W*H&&!o[k]&&!w[k]){o[k]=1;q.push(k)}}for(let i=0;i<W*H;i++)if(!o[i])w[i]=1;
// «раскрытие»: тонкие заливы в поля отпадают
const mor=(s,R,v)=>{const t=new Uint8Array(s);for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(s[y*W+x]===v)for(let j=-R;j<=R;j++)for(let i=-R;i<=R;i++){if(i*i+j*j>R*R)continue;const X=x+i,Y=y+j;if(X>=0&&Y>=0&&X<W&&Y<H)t[Y*W+X]=v}return t};
let m=mor(mor(w,6,0),6,1);let n=0;for(const v of m)n+=v;const mpx=40075016/1048576*Math.cos(.573)*Q;window.KM={m,W,H,Q,a};
const I=g.getImageData(0,0,W,H);for(let i=0;i<W*H;i++){if(m[i])I.data[i*4+2]=220;for(let k=0;k<2;k++)I.data[i*4+k]=Math.min(255,I.data[i*4+k]*2)}g.putImageData(I,0,0);g.fillStyle='#ff0';g.fillText((n*mpx*mpx/1e6).toFixed(0)+' км2',5,12);const O=document.createElement('canvas');O.width=W*4;O.height=H*4;O.getContext('2d').drawImage(c,0,0,W*4,H*4);return O.toDataURL('image/jpeg',.9)})()
// Часть 2
(async()=>{const{m,W:w,H:h,Q,a}=window.KM,im=new Image();await new Promise(r=>{im.onload=r;im.src='tiles/eox-water-mask.png'});const W=im.width,H=im.height,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d',{colorSpace:'srgb'});g.drawImage(im,0,0);const I=g.getImageData(0,0,W,H),d=I.data;
// точка снимка Z12 (Q=4 → Z10) в точку маски (Z7): делим на 8
const S=8,ox=a.tx*256/32-71*256,oy=a.ty*256/32-46*256,cov={};for(let i=0;i<W*H;i++){d[i*4+1]=0;d[i*4+2]=0}
for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(m[y*w+x]){const k=Math.floor(oy+y/S)*W+Math.floor(ox+x/S);cov[k]=(cov[k]||0)+1}
let n=0;for(const k in cov){d[k*4+1]=Math.round(255*cov[k]/(S*S));n++}g.putImageData(I,0,0);window.NN=n;const b=await new Promise(r=>c.toBlob(r,'image/png'));return await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(b)})})()
