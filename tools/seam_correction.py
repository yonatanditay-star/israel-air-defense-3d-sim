#!/usr/bin/env python3
"""Поле выравнивания швов мозаики EOX (tiles/eox-seam-correction.png).

В мозаике EOxCloudless соседние снимки разных дат стыкуются прямыми линиями с заметной разницей тона
(пустыни Сирии, Ирака, Иордании, север Саудовской Аравии). Скрипт:
  1. собирает мозаику Z7 региона из tiles/eox-s2cloudless-2024;
  2. ищет длинные прямые швы: производная поперёк линии, просуммированная вдоль отрезка ~150 км
     (у шва знак скачка одинаков по всей длине, у естественного рельефа гасится), затем Хаф и проверка,
     что скачок постоянен вдоль линии и держится по обе стороны (это ступень, а не дорога);
  3. решает уравнение Пуассона: поле поправки в лог-RGB гасит скачок ровно на шве и плавно сходит на нет;
  4. повторяет поиск 4 раза по уже исправленной мозаике.
Красные пески (Нефуд, Дехна) исключены: их край естественный. Шейдер карты применяет поле ко всем зумам.
Запуск: python3 tools/seam_correction.py  (нужны numpy, scipy, opencv-python-headless)
"""
import os, sys, time
import numpy as np, cv2
from scipy.fft import dctn, idctn

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TX0, TX1, TY0, TY1 = 71, 84, 46, 56


def build_mosaic():
    W = (TX1 - TX0 + 1) * 256; H = (TY1 - TY0 + 1) * 256
    m = np.zeros((H, W, 3), np.uint8)
    for x in range(TX0, TX1 + 1):
        for y in range(TY0, TY1 + 1):
            p = os.path.join(ROOT, 'tiles', 'eox-s2cloudless-2024', '7', str(y), f'{x}.jpg')
            if os.path.exists(p):
                m[(y - TY0) * 256:(y - TY0 + 1) * 256, (x - TX0) * 256:(x - TX0 + 1) * 256] = cv2.imread(p)
    return m.astype(np.float32) / 255


def masks(img):
    mx = img.max(2); b, r = img[..., 0], img[..., 2]
    water = ((mx < 0.2) & (b > r)) | (mx < 0.06) | (img.sum(2) == 0)
    water = cv2.dilate(water.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    o = cv2.GaussianBlur(img[..., 2] - img[..., 1], (0, 0), 6)
    m = (o > 0.28).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m)
    keep = np.zeros(n, bool); keep[1:] = st[1:, cv2.CC_STAT_AREA] > 4000
    red = cv2.dilate(keep[lab].astype(np.uint8), np.ones((25, 25))) > 0
    return water, red


def iterate(it, orig, Ctot, water, red):
    H,W,_=orig.shape
    H,W,_=orig.shape
    cur=np.clip((orig+0.03)*np.exp(Ctot)-0.03,0,1)
    wm=cv2.dilate(water.astype(np.uint8),np.ones((11,11)))>0
    X0,Y0,X1,Y1=1150,800,3100,2400   # пустыни Сирии, Ирака, Иордании, Саудовской Аравии, Кувейта
    sub=cur[Y0:Y1,X0:X1]; swm=wm[Y0:Y1,X0:X1]; sred=red[Y0:Y1,X0:X1]; h,w=swm.shape
    L=np.log(sub+0.03); Ls=cv2.GaussianBlur(L,(0,0),1.2)
    gx=cv2.Sobel(Ls,cv2.CV_32F,1,0,ksize=3)/8; gy=cv2.Sobel(Ls,cv2.CV_32F,0,1,ksize=3)/8
    mag=np.sqrt((gx**2+gy**2).sum(2,keepdims=True)); f=np.minimum(1,0.03/(mag+1e-6)); gx*=f; gy*=f
    gx[swm|sred]=0; gy[swm|sred]=0
    hp=L-cv2.GaussianBlur(L,(0,0),2.0); tex=np.sqrt(cv2.GaussianBlur((hp**2).sum(2),(0,0),12))
    SEG=121; D=int(np.ceil(np.hypot(h,w))); cx,cy=w/2,h/2
    best=np.zeros((h,w),np.float32); bang=np.zeros((h,w),np.float32)
    t0=time.time()
    for ang in np.arange(0,180,1.0):
        th=np.deg2rad(ang); c,s=np.cos(th),np.sin(th)
        Dn=(-s)*gx+c*gy
        M=cv2.getRotationMatrix2D((cx,cy),-(90-ang),1.0); M[0,2]+=D/2-cx; M[1,2]+=D/2-cy
        R=cv2.warpAffine(Dn,M,(D,D),flags=cv2.INTER_LINEAR,borderValue=0)
        Rs=cv2.boxFilter(R,-1,(5,SEG),normalize=False,borderType=cv2.BORDER_CONSTANT)
        B=cv2.warpAffine(Rs,cv2.invertAffineTransform(M),(w,h),flags=cv2.INTER_LINEAR)
        sc=np.sqrt((B**2).sum(2))/SEG
        m=sc>best; best[m]=sc[m]; bang[m]=ang
    best[swm]=0
    th=np.deg2rad(bang); nx=-np.sin(th); ny=np.cos(th)
    yy,xx=np.mgrid[0:h,0:w].astype(np.float32)
    nms=(best>=cv2.remap(best,xx+nx,yy+ny,cv2.INTER_LINEAR))&(best>=cv2.remap(best,xx-nx,yy-ny,cv2.INTER_LINEAR))
    tlo=np.percentile(tex[~swm],45)
    T_hi=np.percentile(best[~swm],98.5); T_lo=np.percentile(best[~swm],95)
    cand=(nms&~swm&~sred&((best>T_hi)|((best>T_lo)&(tex<tlo)))).astype(np.uint8)*255
    segs=cv2.HoughLinesP(cand,1,np.pi/360,30,minLineLength=45,maxLineGap=8)
    segs=[] if segs is None else segs.reshape(-1,4)
    def prof(x1,y1,x2,y2,o0,o1):
        n=max(2,int(np.hypot(x2-x1,y2-y1))); t=np.linspace(0,1,n)
        px=x1+(x2-x1)*t; py=y1+(y2-y1)*t; l=np.hypot(x2-x1,y2-y1); ex,ey=-(y2-y1)/l,(x2-x1)/l
        def s(o): return cv2.remap(Ls,(px+ex*o).astype(np.float32)[None],(py+ey*o).astype(np.float32)[None],cv2.INTER_LINEAR)[0]
        A=np.mean([s(o) for o in range(o0,o1+1)],0); B=np.mean([s(-o) for o in range(o0,o1+1)],0)
        return A-B
    keep=[]
    for x1,y1,x2,y2 in segs:
        d=prof(x1,y1,x2,y2,2,6); m=np.median(d,0); mn=np.linalg.norm(m)
        if mn<0.025 or mn>0.45: continue
        proj=d@m/mn; cons=(proj>0.35*mn).mean()
        d2=prof(x1,y1,x2,y2,8,16); persist=(np.median(d2,0)@m)/(mn*mn)
        if cons>0.7 and persist>0.55: keep.append((x1,y1,x2,y2))
    print('iter',it,'time',round(time.time()-t0),'segs',len(segs),'keep',len(keep))
    # Poisson correction on the crop for this iteration
    Fx=np.zeros((h,w,3),np.float32); Fy=np.zeros((h,w,3),np.float32); HALF=2.5; tt=2*HALF+1
    for x1,y1,x2,y2 in keep:
        l=np.hypot(x2-x1,y2-y1); tx,ty=(x2-x1)/l,(y2-y1)/l; ex,ey=-ty,tx
        d=prof(x1,y1,x2,y2,3,7); k=21; ker=np.ones(k)/k
        dsm=np.stack([np.convolve(np.pad(d[:,c],k//2,mode='edge'),ker,'valid') for c in range(3)],1)
        xmin,xmax=max(int(min(x1,x2)-4),0),min(int(max(x1,x2)+5),w); ymin,ymax=max(int(min(y1,y2)-4),0),min(int(max(y1,y2)+5),h)
        YY,XX=np.mgrid[ymin:ymax,xmin:xmax].astype(np.float32)
        a=(XX-x1)*tx+(YY-y1)*ty; c=(XX-x1)*ex+(YY-y1)*ey
        inb=((np.abs(c)<=HALF)&(a>=0)&(a<=l))[...,None]
        tp=np.clip(np.minimum(a,l-a)/12.0,0,1); tp=0.5-0.5*np.cos(np.pi*tp)
        step=dsm[np.clip(a.astype(int),0,len(dsm)-1)]*tp[...,None]
        sl=(slice(ymin,ymax),slice(xmin,xmax))
        Fx[sl]+=np.where(inb,-step*ex/tt,0); Fy[sl]+=np.where(inb,-step*ey/tt,0)
    div=np.zeros_like(Fx)
    div[:,1:]+=Fx[:,1:]-Fx[:,:-1]; div[:,0]+=Fx[:,0]; div[1:,:]+=Fy[1:,:]-Fy[:-1,:]; div[0,:]+=Fy[0,:]
    ky=np.arange(h)[:,None]; kx=np.arange(w)[None,:]
    den=(2*np.cos(np.pi*kx/w)-2)+(2*np.cos(np.pi*ky/h)-2); den[0,0]=1
    C=np.zeros_like(div)
    for ch in range(3):
        F=dctn(div[...,ch].astype(np.float64),type=2,norm='ortho'); F/=den; F[0,0]=0
        C[...,ch]=idctn(F,type=2,norm='ortho')
    # zero-mean border: subtract border mean so correction fades to ~0 at crop edges
    bm=np.concatenate([C[0],C[-1],C[:,0],C[:,-1]]).mean(0); C-=bm
    # feather to 0 near crop border (120 px)
    fy=np.clip(np.minimum(np.arange(h),h-1-np.arange(h))/120,0,1); fx=np.clip(np.minimum(np.arange(w),w-1-np.arange(w))/120,0,1)
    fe=(np.minimum(fy[:,None],fx[None,:]))[...,None]; fe=fe*fe*(3-2*fe)
    Ctot[Y0:Y1,X0:X1]+=C*fe
    return Ctot


def main():
    orig = build_mosaic()
    H, W, _ = orig.shape
    water, red = masks(orig)
    Ctot = np.zeros((H, W, 3), np.float32)
    for it in range(4):
        Ctot = iterate(it, orig, Ctot, water, red)
    C = np.clip(Ctot[800:2400, 1150:3100], -0.6, 0.6)
    enc = np.clip(np.round(128 + C * (127 / 0.6)), 0, 255).astype(np.uint8)
    out = os.path.join(ROOT, 'tiles', 'eox-seam-correction.png')
    cv2.imwrite(out, enc, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    print('written', out)


if __name__ == '__main__':
    main()
