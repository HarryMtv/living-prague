import * as THREE from 'three';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';

const V_BODY = /* glsl */ `
attribute vec4 inst; varying vec3 vW; varying vec3 vN; varying float vR; varying float vY; varying float vTr; varying vec3 vLp; uniform float uKeep,uLeaf;
float hh(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453);}
void main(){
  vec4 I=inst*32767.; float r=hh(I.xyz*.01); float H=I.w*.1; vec3 p=position; float rad=min(H*(.30+.14*r),6.4); bool con=r>.86; if(!con) rad*=mix(.84,1.,uLeaf); vR=r; vY=position.y;
  float tr=step(position.y,.35)*step(length(position.xz),.17); vTr=tr;
  if(tr<.5){
    if(con){ float t=clamp((p.y-.16)/.84,0.,1.); float tier=1.+.16*sin(t*18.85); p.xz*=mix(1.22,.14,t)*.60*tier; rad*=.85; H*=1.10; }
    else { float w=.84+.32*hh(position*3.1+I.xyz*.01); p.xz*=w; p.y*=.93+.14*hh(position+I.zxy*.013); }
  }
  float a=r*40.; p.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.xz; vec3 q=vec3(p.x*rad,p.y*H,p.z*rad); q.x+=sin(uTime*1.3+I.x*.02+I.z*.013)*.02*H*p.y*p.y*(1.-tr); vLp=position;
  if(hh(I.zyx*.017)>uKeep) q*=0.;
  vec4 w=modelMatrix*vec4(I.xyz*.0625+q,1.); vW=w.xyz;
  vN=tr>.5?normalize(vec3(p.x,0.,p.z)):normalize(vec3(p.x/max(rad*.4,.1),(position.y-.56)*1.55,p.z/max(rad*.4,.1)));
  gl_Position=projectionMatrix*viewMatrix*w; }`;
const FRAG =
  COMMON_FRAG +
  /* glsl */ `
uniform float uA2C; varying vec3 vW; varying vec3 vN; varying float vR; varying float vY; varying float vTr; varying vec3 vLp;
void main(){
  bool con=vR>.86; float r2=fract(vR*13.7), r3=fract(vR*31.3); vec3 N=normalize(vN);
  if(vTr>.5){
    float ang=atan(vLp.x,vLp.z); float bark=.86+.26*noise(vec2(ang*4.5+vR*13.,vLp.y*12.));
    vec3 bk=mix(vec3(.22,.16,.12),vec3(.30,.23,.18),r2)*bark;
    float ao=mix(.48,.85,smoothstep(0.,.34,vY));
    vec3 c=lit(bk,N,vW,ao);
    c+=vec3(1.,.72,.42)*bk*uLamps*.12;
    if(uXray>.01) c=mix(c,c*.25,uXray);
    gl_FragColor=vec4(fog(c,vW,cameraPosition),1.);
    return;
  }
  float bare=con?0.:1.-uLeaf;
  float alpha=1.;
  if(bare>.02){
    ${'' /* winter: limbs and twigs up close, a faint haze of branches from afar */}
    float px=length(dFdx(vW)), ang=atan(vLp.x,vLp.z), crown=smoothstep(.14,.36,vLp.y);
    float l1=abs(fract(ang*3.5+vR*9.)-.5), reach=.62+.6*h11(floor(ang*3.5+vR*9.)+vR*31.);
    float limb=smoothstep(.17,.06,l1)*step(vLp.y,reach), l2=abs(fract(ang*9.3+vR*3.+vLp.y*1.7)-.5), twig=smoothstep(.22,.08,l2)*.55*smoothstep(.3,.62,vLp.y);
    float a=mix(max(limb,twig)*.9+.05,.2,smoothstep(.05,.28,px)); alpha=mix(1.,a,bare*crown);
    if(alpha<.1||(uA2C<.5&&alpha<fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))))) discard;
  }
  vec3 g=mix(vec3(.115,.175,.068),vec3(.195,.235,.092),r2); if(con) g=mix(vec3(.058,.114,.072),vec3(.095,.145,.084),r2);
  vec3 fall=r3<.28?vec3(.62,.20,.07):r3<.55?vec3(.70,.40,.08):r3<.78?vec3(.66,.52,.12):vec3(.42,.30,.12); vec3 spr=mix(vec3(.42,.50,.20),vec3(.82,.55,.60),step(.9,r3));
  if(!con){ g=mix(g,fall,uAutumn*smoothstep(0.,.35,uAutumn+.35-r2*.5)); g=mix(g,spr,uSpring*.6); g=mix(g,mix(vec3(.20,.17,.15),vec3(.27,.23,.20),r2),bare); }
  ${'' /* multi-scale dappled foliage clumps & sunlit outer crown tips */}
  float px=max(length(dFdx(vW)),length(dFdy(vW)));
  float clump=noise(vLp.xz*7.5+vLp.y*5.2+vR*41.)*.65+noise(vLp.xz*18.+vLp.y*14.+vR*17.)*.35;
  float tip=smoothstep(.45,.95,vY)*smoothstep(.1,.7,N.y);
  float ao=mix(.36,1.,smoothstep(.12,.88,vY))*(.82+.28*clump);
  vec3 alb=mix(g*(.84+.34*clump),g*1.18+vec3(.03,.04,.01),tip*.45*(1.-bare));
  if(px<.45) alb*=.90+.22*h21(floor(vLp.xy*16.+vLp.z*11.)+vR*77.);
  alb=mix(alb,vec3(.86,.89,.93),uSnow*smoothstep(.1,.8,N.y)*(con?.75:.5));
  vec3 c=lit(alb,N,vW,ao); float back=pow(max(dot(normalize(vW-cameraPosition),uSunDir),0.),3.); c+=g*uSunCol*back*.42*(1.-bare);
  c+=vec3(1.,.72,.42)*alb*uLamps*.10*(1.-vY);
  if(uXray>.01) c=mix(c,c*.25,uXray);
  gl_FragColor=vec4(fog(c,vW,cameraPosition),alpha);
}`;
export const treeUniforms = { uKeep: { value: 1 }, uA2C: { value: 1 } };
export const treeMaterial = new THREE.ShaderMaterial({
  uniforms: { ...U, ...treeUniforms },
  vertexShader: COMMON_VERT + V_BODY,
  fragmentShader: FRAG,
  alphaToCoverage: true,
});
export const treeDepth = new THREE.ShaderMaterial({
  uniforms: { ...U, ...treeUniforms },
  vertexShader: COMMON_VERT + V_BODY,
  fragmentShader:
    'precision highp float; uniform float uLeaf; varying vec3 vLp; varying float vR; varying float vTr; void main(){ if(vTr<.5&&vR<=.86&&vLp.y>.2&&fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))<(1.-uLeaf)*.72) discard; }',
  colorWrite: false,
});
export function treeGeometry(detail: number): THREE.BufferGeometry {
  if (!detail) {
    const g = new THREE.IcosahedronGeometry(0.68, 0),
      p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * 1.55, 0.58 + p.getY(i) * 0.68, p.getZ(i) * 1.55);
    return new THREE.BufferGeometry().setAttribute('position', p);
  }
  // Multi-lobed 3D canopy (core + 3 organic outer clusters) + tapered bark trunk
  const parts: Float32Array[] = [];
  const lobe = (rx: number, ry: number, rz: number, ox: number, oy: number, oz: number, sub: number) => {
    const g = new THREE.IcosahedronGeometry(1, sub),
      p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, ox + p.getX(i) * rx, oy + p.getY(i) * ry, oz + p.getZ(i) * rz);
    parts.push((p.array as Float32Array).slice());
  };
  lobe(0.76, 0.34, 0.76, 0, 0.64, 0, 1);
  lobe(0.56, 0.25, 0.56, 0.38, 0.54, 0.22, 0);
  lobe(0.54, 0.24, 0.54, -0.36, 0.56, 0.24, 0);
  lobe(0.55, 0.25, 0.55, -0.04, 0.53, -0.4, 0);
  lobe(0.46, 0.22, 0.46, 0.06, 0.84, 0.04, 0);
  const t = new THREE.CylinderGeometry(0.065, 0.125, 0.36, 6, 1, true).toNonIndexed();
  t.translate(0, 0.18, 0);
  parts.push((t.getAttribute('position').array as Float32Array).slice());
  const total = parts.reduce((s, a) => s + a.length, 0),
    out = new Float32Array(total);
  let off = 0;
  for (const a of parts) {
    out.set(a, off);
    off += a.length;
  }
  const r = new THREE.BufferGeometry();
  r.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return r;
}

export const lampMaterial = new THREE.ShaderMaterial({
  uniforms: { ...U },
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  vertexShader:
    COMMON_VERT +
    `uniform float uPx; varying float vA; void main(){ vec4 w=modelMatrix*vec4(position.xyz,1.); w.y+=7.5; vec4 mv=viewMatrix*w; gl_Position=projectionMatrix*mv; float s=2.4/(uPx*-mv.z); gl_PointSize=clamp(s,1.6,22.); vA=min(1.,s/1.6); }`,
  fragmentShader: `precision highp float; uniform float uLamps; varying float vA; void main(){ vec2 p=gl_PointCoord*2.-1.; float d=dot(p,p); if(d>1.) discard; gl_FragColor=vec4(vec3(1.,.70,.40)*(exp(-d*5.)*1.2+exp(-d*28.)*3.2)*uLamps*vA,1.); }`,
});
