# el/x_y.png (Mapzen terrarium tiles, zoom 4, on AWS open data) -> two plain grids of heights, latitude by longitude
import numpy as np
from PIL import Image
N=4096;E=np.zeros((N,N),np.float32)
for x in range(16):
    for y in range(16):
        a=np.asarray(Image.open(f'el/{x}_{y}.png').convert('RGB')).astype(np.float32);E[y*256:y*256+256,x*256:x*256+256]=a[...,0]*256+a[...,1]+a[...,2]/256-32768
def blur(a,s):
    if s<=0:return a
    r=int(s*3)+1;k=np.exp(-.5*(np.arange(-r,r+1)/s)**2);k/=k.sum()
    b=np.pad(a,((0,0),(r,r)),'wrap');b=sum(k[i]*b[:,i:i+a.shape[1]] for i in range(2*r+1));b=np.pad(b,((r,r),(0,0)),'edge');return sum(k[i]*b[i:i+a.shape[0]] for i in range(2*r+1))
for name,w,s in(('far',900,1.5),('near',2400,1.0)):
    h=w//2;M=blur(E,N/w/2.2);lat=90-(np.arange(h)+.5)*180/h;la=np.clip(lat,-84.9,84.9)*np.pi/180
    my=(1-np.log(np.tan(la)+1/np.cos(la))/np.pi)/2*N-.5;mx=(np.arange(w)+.5)*N/w-.5
    y0=np.clip(np.floor(my).astype(int),0,N-2);fy=(my-y0)[:,None];x0=np.floor(mx).astype(int);fx=mx-x0;x1=(x0+1)%N;x0%=N
    g=(M[y0][:,x0]*(1-fx)+M[y0][:,x1]*fx)*(1-fy)+(M[y0+1][:,x0]*(1-fx)+M[y0+1][:,x1]*fx)*fy
    blur(g,s).astype('<f4').tofile(f'el/{name}.bin');print(name,w,h,g.min(),g.max())
