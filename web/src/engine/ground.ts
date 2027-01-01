import * as THREE from 'three';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';

// index order must match MAT in tools/bake/bake.py  [day colour]
const PAL: [string, string][] = [
  ['land', '#cdc5b3'],
  ['park', '#a3b57c'],
  ['wood', '#869b68'],
  ['grass', '#adbb85'],
  ['pitch', '#93b070'],
  ['cemetery', '#a9b68c'],
  ['golf', '#a6ba7d'],
  ['beach', '#e6d8b4'],
  ['wetland', '#a5ad84'],
  ['rock', '#b3ada2'],
  ['residential', '#c9c4ae'],
  ['commercial', '#d4cabb'],
  ['industrial', '#c9c3b8'],
  ['campus', '#d2cfb4'],
  ['railyard', '#b8b0a3'],
  ['construction', '#cdb997'],
  ['parking', '#b9b4aa'],
  ['plaza', '#d9cbb3'],
  ['aerodrome', '#b9bd96'],
  ['apron', '#bdb9b0'],
  ['pier', '#b39f84'],
  ['seawall', '#a1988a'],
  ['track', '#b56a50'],
  ['playground', '#cdb58b'],
  ['scrub', '#9ba878'],
  ['reserve', '#9fb07c'],
  ['pool', '#6fb7c4'],
  ['sidewalk', '#c3bbac'],
  ['footpath', '#d6cbb4'],
  ['service', '#a19b90'],
  ['street', '#86837f'],
  ['avenue', '#7a7774'],
  ['highway', '#6f6d6b'],
  ['runway', '#6e6f72'],
  ['taxiway', '#8a8987'],
  ['rail', '#8d8274'],
  ['breakwater', '#9c948a'],
  ['water', '#4f7f8e'],
  ['deckside', '#b2aca2'],
  ['busway', '#a0685a'],
  ['concourse', '#c8c0b0'],
];
const col = PAL.map(([, c]) => {
  const k = new THREE.Color(c);
  return new THREE.Vector3(k.r, k.g, k.b);
});
export const MATS = Object.fromEntries(PAL.map(([n], i) => [n, i]));

const VERT =
  COMMON_VERT +
  /* glsl */ `
attribute vec4 pos4; attribute vec4 attr; varying vec3 vW; varying float vAlong; varying float vMat; varying float vW8; varying float vInfo; varying float vAcross; varying vec2 vL;
void main(){ vec4 A=floor(attr*255.+.5); vec4 w=modelMatrix*vec4(pos4.xyz,1.); vW=w.xyz; vL=pos4.xz*2047.9375; vMat=A.x; vAcross=A.y/127.5-1.; vW8=A.z*.25; vInfo=A.w; vAlong=pos4.w*8191.75; gl_Position=projectionMatrix*viewMatrix*w; }`;

const FRAG =
  COMMON_FRAG +
  /* glsl */ `
varying vec3 vW; varying float vAlong; varying float vMat; varying float vW8; varying float vInfo; varying float vAcross; varying vec2 vL;
uniform vec3 uPal[41]; uniform float uMode; uniform vec2 uFarO; uniform float uMaskLo;
uniform float uDetOn; uniform sampler2D uDetTex, uDetMask;
uniform float uHmAlpha; uniform vec4 uHmBounds; uniform sampler2D uHmTex;
float band(float x,float c,float w,float aa){return 1.-smoothstep(w,w+aa,abs(x-c));}
vec3 applyHeatmap(vec3 c,vec3 N,vec3 wp){
  if(uHmAlpha>.01){
    vec2 huv=(wp.xz-uHmBounds.xy)*uHmBounds.zw;
    if(huv.x>=0.&&huv.x<=1.&&huv.y>=0.&&huv.y<=1.){
      vec4 hm=texture2D(uHmTex,huv);
      float ha=hm.a*uHmAlpha*mix(1.,.72,uNight);
      if(ha>.005){
        vec3 halb=pow(max(hm.rgb,0.),vec3(2.2));
        vec3 hc=lit(halb*.78,N,wp,1.)+halb*mix(vec3(.04),vec3(.12,.10,.09),uNight);
        c=mix(c,hc,ha);
      }
    }
  }
  return c;
}
void main(){
  int m=int(vMat+.5);
  ${'' /* far tiles give way, cell by cell, to loaded near tiles */}
  REFLCLIP
  if(uMode>1.5&&farMasked(vL,uMaskLo)) discard;
  float px=max(length(dFdx(vW)),length(dFdy(vW)));
  vec3 N=terrainN(vW.xz,2.1); float rough=noise(vW.xz*.011)*.6+noise(vW.xz*.0017)*.4; vec3 emit=vec3(0.); float road=0.;
  if(uDetOn>.5){
    ${'' /* near high-res rasterized ground tile with smooth independent RGB surface mask (R=veg, G=pave, B=road/rail) */}
    vec2 duv=clamp((vL+500.)*.001,vec2(.0005),vec2(.9995));
    vec3 alb=texture2D(uDetTex,duv).rgb;
    vec3 dm=texture2D(uDetMask,duv).rgb;
    float vegW=dm.r, paveW=dm.g, roadW=dm.b, yardW=clamp(1.-vegW-paveW-roadW,0.,1.);
    road=roadW;
    float micro=smoothstep(.85,.08,px);
    if(vegW>.01){
      float s=noise(vW.xz*.045), s2=noise(vW.xz*.14+2.3);
      vec3 lush=mix(alb*vec3(.92,1.06,.86),alb*vec3(1.06,1.02,.82),s);
      vec3 dorm=mix(vec3(.34,.36,.22),vec3(.44,.42,.26),s);
      vec3 vAlb=mix(lush,dorm,(1.-uGrass)*.55);
      vAlb=mix(vAlb,mix(vec3(.46,.30,.12),vec3(.52,.38,.14),s2),uAutumn*uLeaf*.35);
      float meso=smoothstep(2.5,.22,px), microG=smoothstep(.75,.06,px);
      float tuft=noise(vW.xz*.42)*.55+noise(vW.xz*1.25+1.7)*.45;
      float blade=noise(vW.xz*3.6)*.55+noise(vW.xz*9.5+.8)*.45;
      vAlb*=(.84+.30*rough)*mix(1.,.82+.38*tuft,meso)*mix(1.,.80+.42*blade,microG);
      alb=mix(alb,vAlb,vegW);
      if(microG>.001){
        float g1=noise(vW.xz*4.2), g2=noise(vW.xz*4.2+vec2(.08,0.)), g3=noise(vW.xz*4.2+vec2(0.,.08));
        N=normalize(N+vec3(g1-g2,0.,g1-g3)*3.2*microG*vegW);
      }
    }
    if(paveW>.01){
      float pvVis=smoothstep(.65,.08,px)*paveW;
      if(pvVis>.001){
        vec2 puv=vW.xz*1.65; vec2 cell=floor(puv); vec2 pf=fract(puv);
        float grout=smoothstep(.04,.11,pf.x)*smoothstep(.04,.11,1.-pf.x)*smoothstep(.04,.11,pf.y)*smoothstep(.04,.11,1.-pf.y);
        float tone=.93+.13*h21(cell+11.3);
        float grit=.94+.12*noise(vW.xz*4.5);
        alb*=mix(1.,tone*grit*mix(.86,1.,grout),pvVis);
      }
    }
    if(roadW>.01){
      float rMul=.95+.09*noise(vW.xz*.021);
      if(micro>.001){
        float gr=noise(vW.xz*1.6)*.6+noise(vW.xz*4.9+1.7)*.4;
        rMul*=.93+.14*mix(.5,gr,micro);
      }
      alb*=mix(1.,rMul,roadW);
    }
    if(yardW>.01){
      float yMul=.94+.12*rough;
      if(micro>.001){
        float gr=noise(vW.xz*1.1)*.55+noise(vW.xz*3.4+.9)*.45;
        yMul*=.93+.14*mix(.5,gr,micro);
      }
      alb*=mix(1.,yMul,yardW);
    }
    float plow=mix(1.,mix(.45,.22,roadW),clamp(paveW+roadW,0.,1.));
    float sn=uSnow*plow*smoothstep(.2,.75,N.y)*(.72+.28*smoothstep(.2,.7,rough));
    if(vegW>.05&&sn>.02&&sn<.85){
      float poke=noise(vW.xz*.85)*.6+noise(vW.xz*3.1+.5)*.4;
      sn*=mix(1.,smoothstep(.15,.72,poke+.35*sn),vegW);
    }
    if(sn>.1&&px<.8){
      float s1=noise(vW.xz*.55), s2=noise(vW.xz*.55+vec2(.12,0.)), s3=noise(vW.xz*.55+vec2(0.,.12));
      N=normalize(N+vec3(s1-s2,0.,s1-s3)*1.4*sn*smoothstep(.8,.1,px));
    }
    alb=mix(alb,vec3(.86,.88,.92),clamp(sn,0.,1.));
    alb*=1.-.34*uWet*(1.-sn)*mix(1.,.45,vegW);
    vec3 c=lit(alb,N,vW,1.);
    if(uWet>.02&&vegW<.95&&sn<.5){ vec3 V=normalize(cameraPosition-vW); vec3 R=reflect(-V,normalize(N+vec3(noise(vW.xz*.09)-.5,0.,noise(vW.zx*.09+.4)-.5)*.05)); float fr=.03+.6*pow(1.-max(V.y,0.),5.); c+=sky(R)*fr*uWet*(1.-vegW)*mix(.35,1.,roadW); }
    if(uLamps>.01){
      if(roadW>.01){
        float sp=38.; vec2 gp=vW.xz/sp, gi=floor(gp), gf=fract(gp)-.5; float q=0.;
        for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
          vec2 cId=gi+vec2(float(i),float(j)); vec2 off=(vec2(h21(cId),h21(cId+19.3))-.5)*.32;
          vec2 dv=(vec2(float(i),float(j))+off-gf)*sp; q=max(q,exp(-dot(dv,dv)/220.));
        }
        vec3 lc=mix(vec3(1.,.62,.30),vec3(1.,.83,.60),smoothstep(.35,.65,noise(vW.xz*.0006+.37)));
        emit+=lc*mix(q,.24,smoothstep(1.,6.,px))*.82*uLamps*.8*(alb+.12)*roadW;
      }
      emit+=vec3(1.,.75,.5)*alb*uLamps*(.055*paveW);
    }
    c+=emit;
    c=applyHeatmap(c,N,vW);
    if(uXray>.01) c=mix(c,c*.32+vec3(.012,.018,.026),uXray);
    gl_FragColor=vec4(fog(c,vW,cameraPosition),1.);
    return;
  }
  vec3 alb=uPal[m];
  bool veg=(m>=1&&m<=6)||m==8||m==18||m==24||m==25;
  if(m==21||m==38||m==20&&abs(normalize(cross(dFdx(vW),dFdy(vW))).y)<.4){ N=normalize(cross(dFdx(vW),dFdy(vW))); if(m==21) alb*=.82+.18*step(.12,fract(vW.y*.8)); }
  if(veg||m==10||m==13){
    float g=veg?1.:.35; float s=noise(vW.xz*.045);
    vec3 dorm=mix(vec3(.34,.36,.22),vec3(.44,.42,.26),s); alb=mix(alb,dorm,(1.-uGrass)*.55*g);
    if(m==2||m==24||m==25) alb=mix(alb,mix(vec3(.44,.25,.09),vec3(.50,.36,.12),s),uAutumn*uLeaf*.4);
    alb*=.84+.30*rough; if(m==4&&px<2.) alb*=.97+.06*step(.5,fract(dot(vW.xz,vec2(.7,.7))*.1));
    if(veg){
      float meso=smoothstep(2.5,.22,px), microG=smoothstep(.75,.06,px);
      float tuft=noise(vW.xz*.42)*.55+noise(vW.xz*1.25+1.7)*.45;
      float blade=noise(vW.xz*3.6)*.55+noise(vW.xz*9.5+.8)*.45;
      alb*=mix(1.,.82+.38*tuft,meso)*mix(1.,.80+.42*blade,microG);
      if(microG>.001){
        float g1=noise(vW.xz*4.2), g2=noise(vW.xz*4.2+vec2(.08,0.)), g3=noise(vW.xz*4.2+vec2(0.,.08));
        N=normalize(N+vec3(g1-g2,0.,g1-g3)*3.2*microG);
      }
    }
  } else if(m==0||m==11||m==12||m==15||m==16) alb*=.93+.13*rough;
  if(m==17||m==27||m==28||m==40){
    ${'' /* close-up paving tiles / Prague mosaic cobbles on plazas, sidewalks, footpaths */}
    float pvVis=smoothstep(.65,.09,px);
    if(pvVis>.001){
      float sc=m==17?1.8:m==28?2.4:1.35; vec2 puv=vW.xz*sc; vec2 cell=floor(puv); vec2 pf=fract(puv);
      float grout=smoothstep(.04,.11,pf.x)*smoothstep(.04,.11,1.-pf.x)*smoothstep(.04,.11,pf.y)*smoothstep(.04,.11,1.-pf.y);
      float tone=.93+.13*h21(cell+float(m)*7.1);
      alb*=mix(1.,tone*mix(.84,1.,grout),pvVis);
    }
  }
  if(m==20){ alb*=.9+.14*step(.5,fract(vW.x*.35+vW.z*.2))*smoothstep(1.5,.2,px); }
  if(m==7) alb*=.95+.1*rough;
  if(m>=28&&m<=34||m==39){
    road=1.; float ax=abs(vAcross), hw=vW8*.5, d=vAcross*hw, aa=px*.9; float n=floor(mod(vInfo,16.)+.5), one=step(15.5,mod(vInfo,32.));
    alb*=.94+.1*noise(vW.xz*.021);
    ${'' /* detect rounded end-caps (constant vAlong) so curbs/dashes never cut across road joints */}
    float da=max(abs(dFdx(vAlong)),abs(dFdy(vAlong)))/max(px,.001);
    float strip=smoothstep(.05,.30,da);
    float micro=smoothstep(.85,.08,px);
    if(micro>.001&&m>=29&&m<=32){
      ${'' /* asphalt aggregate grain + curb/gutter relief only along road strips */}
      float gr=noise(vW.xz*1.5)*.6+noise(vW.xz*4.8+1.7)*.4;
      alb*=.93+.14*mix(.5,gr,micro);
      float gutter=(1.-smoothstep(.0,.55,hw-abs(d)))*strip;
      float curb=band(abs(d),hw-.10,.09,max(aa,.03))*strip;
      alb=mix(alb,alb*.76,gutter*.55*micro);
      alb=mix(alb,vec3(.78,.76,.72),curb*.7*micro);
    }
    if(m>=30&&m<=32){
      if(px<1.35&&strip>.01){
        float vis=smoothstep(1.3,.25,px)*strip, dash=step(.6,fract(vAlong/12.)); vec3 wl=vec3(.93,.91,.86), yl=vec3(.86,.66,.2);
        float lw=(hw*2.-(m==32?2.4:m==31?1.6:2.))/max(n,1.);
        ${'' /* subtle darkened tire tracks in each lane up close */}
        if(micro>.001&&n>=1.){
          float ld=fract((d+lw*n*.5)/lw)-.5;
          float trk=exp(-pow((abs(ld)-.24)/.09,2.));
          alb*=1.-.08*trk*micro*strip;
        }
        if(n>1.5){ for(float k=1.;k<n;k++){ float c=-lw*n*.5+lw*k; bool ctr=one<.5&&abs(k-floor(n*.5))<.1; if(ctr) alb=mix(alb,yl,(band(d,c-.16,.05,aa)+band(d,c+.16,.05,aa))*.8*vis*step(30.5,float(m)+.6)); else alb=mix(alb,wl,band(d,c,.07,aa)*dash*.75*vis); } }
        if(m>=31) alb=mix(alb,wl,band(abs(d),hw-.55,.07,aa)*.5*vis);
      }
    } else if(m==33){ float c=band(d,0.,.45,aa)*step(.45,fract(vAlong/60.)); alb=mix(alb,vec3(.95),max(c,band(abs(d),hw-1.2,.4,aa))*.8*smoothstep(6.,1.,px)); float el=step(.93,fract(vAlong/60.))*step(.96,ax); emit+=vec3(1.,.95,.7)*el*uLamps*6.; }
    else if(m==34){ alb=mix(alb,vec3(.8,.62,.15),band(d,0.,.18,aa)*.8*smoothstep(2.5,.5,px)); float el=step(.9,fract(vAlong/30.))*step(.93,ax); emit+=vec3(.15,.35,1.)*el*uLamps*3.; }
    if(m==39) alb=mix(vec3(.52,.36,.31),vec3(.45),.35);
  }
  if(m==35){
    road=.3; float vis=smoothstep(1.4,.3,px);
    float ra=band(abs(vAcross*1.5),.72,.06,px*.6);
    if(vInfo>.5){
      ${'' /* urban tramway: embedded cobblestone/asphalt with twin steel rails, no ladder ties */}
      alb=mix(vec3(.50,.48,.45),vec3(.24,.23,.22),ra*vis);
    } else {
      float tie=step(.55,fract(vAlong/1.6));
      alb=mix(mix(alb,vec3(.50,.46,.40),.5),mix(vec3(.52,.47,.41)*(.82+.22*tie),vec3(.32,.30,.29),ra),vis);
    }
  }
  ${'' /* winter */}
  float plow=road>.5?mix(.55,.12,smoothstep(28.5,31.5,float(m))):1.; float sn=uSnow*plow*smoothstep(.2,.75,N.y)*(.72+.28*smoothstep(.2,.7,rough)); if(m==26||m==37) sn*=.15;
  alb=mix(alb,vec3(.86,.88,.92),clamp(sn,0.,1.)); alb*=1.-.34*uWet*(1.-sn)*(road>.5||!veg?1.:.45);
  vec3 c=lit(alb,N,vW,1.);
  if(uWet>.02&&!veg&&sn<.5){ vec3 V=normalize(cameraPosition-vW); vec3 R=reflect(-V,normalize(N+vec3(noise(vW.xz*.09)-.5,0.,noise(vW.zx*.09+.4)-.5)*.05)); float fr=.03+.6*pow(1.-max(V.y,0.),5.); c+=sky(R)*fr*uWet*(road>.5?1.:.35); }
  ${'' /* street lamps: world-space pools so lighting never breaks at road segment joints/caps */}
  if(road>.5&&m!=33&&m!=34&&uLamps>.01){
    float sp=m==32?46.:m==31?36.:44.;
    vec2 gp=vW.xz/sp, gi=floor(gp), gf=fract(gp)-.5;
    float q=0.;
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
      vec2 cId=gi+vec2(float(i),float(j));
      vec2 off=(vec2(h21(cId),h21(cId+19.3))-.5)*.32;
      vec2 dv=(vec2(float(i),float(j))+off-gf)*sp;
      q=max(q,exp(-dot(dv,dv)/(m==32?340.:210.)));
    }
    ${'' /* arterials carry the light; side streets are dim; paths in parks are dark */}
    float far=smoothstep(1.,6.,px), lum=mix(q,.24,far), k=m==28?0.:m==29?.13:m==30?.56:m==31?.98:m==39?.6:1.;
    vec3 lc=m==32?vec3(1.,.70,.40):mix(vec3(1.,.62,.30),vec3(1.,.83,.60),smoothstep(.35,.65,noise(vW.xz*.0006+.37)));
    emit+=lc*lum*k*uLamps*.8*(alb+.12);
  } else if(uLamps>.01&&(m==27||m==16||m==17||m==19||m==20||m==11)) emit+=vec3(1.,.75,.5)*alb*uLamps*(m==19?.22:m==27?.09:.045);
  ${'' /* representative traffic: simulated, density follows observed/typical conditions */}
  float carGl=max(uLamps,uWet*.35);
  float flatVis=uCar3d>.001?1.-uCar3d*(1.-smoothstep(uCar3dBox.z,uCar3dBox.w,length(vW.xz-uCar3dBox.xy))):1.;
  if(uTrafficOn>.5&&flatVis>.001&&m>=30&&m<=32&&vInfo<250.&&(px<2.7||carGl>.02)){
    float n=max(1.,floor(mod(vInfo,16.)+.5)), one=step(15.5,mod(vInfo,32.)), hw=vW8*.5, lw=(hw*2.-(m==32?2.4:m==31?1.6:2.))/n, d=vAcross*hw+lw*n*.5, ln=floor(d/lw);
    if(ln>=0.&&ln<n){
      float dir=one>.5?1.:(ln>=n*.5?1.:-1.); float spd=(m==32?24.:m==31?10.:7.5)*(.9+.2*h11(ln+3.)); float gap=m==32?42.:m==31?38.:74.;
      float s=dir*vAlong-uTime*spd; float cell=floor(s/gap); float r=h21(vec2(cell+ln*17.,floor(vInfo+.5)+7.)); float den=uTraffic*(m==32?.95:m==31?.7:.42);
      if(r<den){
        float o=fract(s/gap)*gap-gap*.5+(h11(cell*3.7+ln)-.5)*gap*.4, x=d-(ln+.5)*lw, big=step(.93,h11(cell+9.)); float L=2.2+big*2.4, W=.92+big*.25;
        float vis=smoothstep(2.6,.7,px)*flatVis;
        if(vis>.001){
          float r0=min(.35,W*.42); vec2 qb=abs(vec2(o,x))-vec2(L-r0,W-r0);
          float sd=length(max(qb,0.))+min(max(qb.x,qb.y),0.)-r0;
          float body=1.-smoothstep(-.05,max(.08,px*.55),sd);
          vec2 qs=abs(vec2(o+.28,x-.28))-vec2(L-.1,W-.1);
          float sh=1.-smoothstep(-.05,.55+px*.9,length(max(qs,0.))+min(max(qs.x,qs.y),0.));
          c*=1.-sh*.45*vis;
          if(body>.001){
            vec3 cc=h11(cell*7.3)<.24?vec3(.84,.83,.81):h11(cell*5.1)<.35?vec3(.13,.14,.16):h11(cell*2.9)<.4?vec3(.45,.47,.50):h11(cell*4.3)<.3?vec3(.58,.62,.65):mix(vec3(.46,.09,.08),vec3(.11,.20,.38),step(.5,h11(cell*1.7)));
            ${'' /* sculpted hood / windshield / roof / rear window (or cab + cargo box for trucks) */}
            float roof=0., gls=0., hood=0.;
            if(big>.5){
              float cab=smoothstep(L*.32,L*.38,o);
              gls=(1.-smoothstep(.35,.42,abs(o-L*.72)))*(1.-smoothstep(W*.78,W*.86,abs(x)));
              cc=mix(vec3(.86,.85,.82),cc,cab);
              roof=1.-cab;
            } else {
              float ws=(1.-smoothstep(.30,.36,abs(o-.52)))*(1.-smoothstep(W*.72,W*.80,abs(x)));
              float rw=(1.-smoothstep(.24,.30,abs(o+.88)))*(1.-smoothstep(W*.68,W*.76,abs(x)));
              float sw=(1.-smoothstep(.65,.72,abs(o+.18)))*smoothstep(W*.62,W*.72,abs(x))*(1.-smoothstep(W*.82,W*.88,abs(x)));
              gls=clamp(ws+rw+sw*.65,0.,1.);
              roof=(1.-smoothstep(.58,.66,abs(o+.18)))*(1.-smoothstep(W*.66,W*.74,abs(x)));
              hood=smoothstep(.75,1.25,o)*(1.-smoothstep(W*.78,W*.88,abs(x)));
            }
            ${'' /* dark wheel peeks + side bevel shading for pseudo-3D volume */}
            float whl=(1.-smoothstep(.36,.42,abs(abs(o)-L*.62)))*smoothstep(W*.82,W*.95,abs(x));
            float bevel=1.-.26*smoothstep(W*.55,W,abs(x))-.16*smoothstep(L*.7,L,abs(o));
            vec3 carCol=cc*bevel*(1.+.12*roof+.05*hood);
            carCol=mix(carCol,vec3(.07,.09,.12),gls*.78);
            carCol=mix(carCol,vec3(.08,.08,.09),whl*.85);
            vec3 cN=normalize(vec3(x/max(W,1.)*.35,1.,o/max(L,1.)*.22));
            vec3 litCar=lit(carCol,cN,vW,1.)+carCol*vec3(1.,.78,.52)*uLamps*.18;
            vec3 cV=normalize(cameraPosition-vW); vec3 cR=reflect(-cV,cN);
            litCar+=sky(vec3(cR.x,max(cR.y,.05),cR.z))*(.08+gls*.35)*pow(1.-max(dot(cN,cV),0.),2.5);
            litCar+=uSunCol*pow(max(dot(cR,uSunDir),0.),48.)*(.12+gls*.35)*(1.-uCloud);
            c=mix(c,litCar,body*vis);
          }
        }
        ${'' /* dual left & right headlights and taillights */}
        if(carGl>.01){
          float lx=abs(x)-W*.56;
          float hd=max(0.,o-L)/6.5, td=(o+L)/1.05;
          float hl=exp(-hd*hd-lx*lx*3.2)*step(L-.25,o);
          float tl=exp(-td*td-lx*lx*4.5);
          float k=mix(1.,2.0,smoothstep(1.,5.,px));
          emit+=(vec3(1.,.93,.78)*hl*.85+vec3(1.,.06,.03)*tl*.95)*carGl*k*flatVis;
        }
      }
    }
  }
  c+=emit;
  c=applyHeatmap(c,N,vW);
  if(uXray>.01){ float g=max(0.,1.-abs(fract(vW.x/200.)-.5)*200./max(px*1.2,.6))*0.; c=mix(c,c*.32+vec3(.012,.018,.026),uXray); }
  gl_FragColor=vec4(fog(c,vW,cameraPosition),1.);
}`;

export function groundMaterial(mode: 'base' | 'overlay' | 'structure' | 'far' | 'faroverlay') {
  const far = mode.startsWith('far'),
    ov = mode === 'overlay' || mode === 'faroverlay';
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...U,
      uPal: { value: col },
      uMode: { value: far ? 2 : 0 },
      uMaskLo: { value: 0 },
      uFarO: { value: new THREE.Vector2() },
      uDetOn: { value: 0 },
      uDetTex: { value: null },
      uDetMask: { value: null },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: mode === 'structure' || mode === 'base' || mode === 'far' ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (ov) {
    m.depthWrite = false;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -1.5;
    m.polygonOffsetUnits = -6;
  } else if (mode === 'structure') {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -1;
    m.polygonOffsetUnits = -1600;
  } else {
    m.polygonOffset = true;
    m.polygonOffsetFactor = 1;
    m.polygonOffsetUnits = 4;
  }
  return m;
}
