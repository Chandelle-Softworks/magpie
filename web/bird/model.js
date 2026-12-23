// The magpie herself: about 3,000 separate feathers over a jointed skeleton, and the light on them.
// The body coat is laid once; the wing and tail feathers hang off a jointed arm and are placed again
// every frame. This file only knows how to stand in a pose. magpie3d.js moves her.
(function (global) {
'use strict';
const THREE = global.THREE;
if (!THREE) return;

const LIT = {
  uKey: { value: new THREE.Vector3(-0.3, 0.5, -0.8).normalize() },
  uKeyCol: { value: new THREE.Color(1.5, 1.7, 2.1) },
  uFill: { value: new THREE.Vector3(0.4, 0.5, 0.8).normalize() },
  uFillCol: { value: new THREE.Color(0.7, 0.8, 1.0) },
  uAmb: { value: new THREE.Color(0.1, 0.15, 0.24) },
  uMoon: { value: new THREE.Vector3(-0.2, 0.24, -1).normalize() },
  uTime: { value: 0 },
  uSheen: { value: .5 },                  // how strongly the feathers' colours show: 1 by moonlight, less by day
  uPass: { value: 0 },                    // 1 while the shadow map is being drawn
  uShadowM: { value: new THREE.Matrix4() },
  tShadow: { value: null }
};

const GLSL_COMMON = /* glsl */`
precision highp float;
uniform vec3 uKey,uKeyCol,uFill,uFillCol,uAmb,uMoon;
uniform float uTime,uPass,uSheen;
uniform mat4 uShadowM;
uniform highp sampler2D tShadow;
float h11(float n){return fract(sin(n*127.1)*43758.5453);}
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.7;a*=.5;}return s;}
// One number runs through the thin-film colours: .33 green, .5 teal, .67 blue, .85 violet
vec3 hue(float h){return .5+.5*cos(6.28318*(h-vec3(0.,.333,.667)));}
// What a polished thing sees around it: night sky, the moon and a few coloured glows
vec3 env(vec3 d){
  float u=d.y*.5+.5;
  vec3 c=mix(vec3(.01,.02,.04),mix(vec3(.07,.13,.24),vec3(.015,.03,.08),smoothstep(.0,.7,d.y)),smoothstep(.42,.52,u));
  float m=max(dot(d,uMoon),0.);
  c+=vec3(1.,.95,.85)*(smoothstep(.985,.992,m)*7.+pow(m,24.)*.5);
  float f=max(dot(d,uFill),0.);
  c+=uFillCol*(smoothstep(.90,.97,f)*2.2+pow(f,8.)*.18);
  return c;}
float shadowAt(vec3 w,float bias){
  vec4 p=uShadowM*vec4(w,1.);vec3 s=p.xyz*.5+.5;
  if(s.x<.01||s.y<.01||s.x>.99||s.y>.99)return 1.;
  float r=0.;float t=1./1024.;
  for(int i=0;i<5;i++){
    vec2 o=i==0?vec2(0):i==1?vec2(1.3,.5):i==2?vec2(-.5,1.3):i==3?vec2(-1.3,-.5):vec2(.5,-1.3);
    r+=step(s.z-bias,texture2D(tShadow,s.xy+o*t).r);}
  return r*.2;}
// Film-like highlights, then the screen's own curve
vec4 done(vec3 c){c*=1.08;c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);return vec4(pow(c,vec3(1./2.2)),1.);}
`;

function litMaterial(vertexShader, fragmentShader, uniforms = {}, opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...LIT, ...uniforms },
    vertexShader: GLSL_COMMON + vertexShader,
    fragmentShader: GLSL_COMMON + fragmentShader,
    side: THREE.DoubleSide, ...opts
  });
}

const Bird = (() => {
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const { lerp, clamp, degToRad: rad } = THREE.MathUtils;
  const sstep = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  let seedN = 7;
  const rnd = () => (seedN = (seedN * 16807) % 2147483647) / 2147483647;

  /* ---------- body shape: z, centre height, half width, up, down ---------- */
  const RINGS = [
    [-1.25, .07, .03, .03, .03], [-1.05, .06, .12, .08, .09], [-.8, .04, .22, .15, .18], [-.5, .01, .33, .23, .31],
    [-.15, 0, .41, .30, .40], [.2, .02, .43, .33, .42], [.48, .07, .37, .30, .36], [.72, .15, .29, .265, .285],
    [.92, .225, .265, .25, .25], [1.10, .265, .272, .255, .24], [1.28, .262, .232, .21, .20], [1.41, .24, .155, .14, .14], [1.50, .228, .08, .07, .075]
  ];
  function ring(z) {
    let i = 0;
    while (i < RINGS.length - 2 && z > RINGS[i + 1][0]) i++;
    const a = RINGS[Math.max(0, i - 1)], b = RINGS[i], c = RINGS[i + 1], d = RINGS[Math.min(RINGS.length - 1, i + 2)];
    const t = clamp((z - b[0]) / (c[0] - b[0]), 0, 1), h = c[0] - b[0];
    return [1, 2, 3, 4].map((k) => {
      const m0 = (c[k] - a[k]) / Math.max(.01, c[0] - a[0]) * h, m1 = (d[k] - b[k]) / Math.max(.01, d[0] - b[0]) * h;
      const t2 = t * t, t3 = t2 * t;
      return Math.max(.01 * (k > 1), (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m1);
    });
  }
  function skin(z, th) {          // th: 0 along the back, PI under the belly
    const [cy, a, up, dn] = ring(z), c = Math.cos(th);
    return V(a * Math.sin(th), cy + c * (c > 0 ? up : dn), z);
  }
  function skinN(z, th) {
    const p = skin(z, th), dz = skin(z + .01, th).sub(p), dt = skin(z, th + .01).sub(p);
    return dt.cross(dz).normalize().multiplyScalar(-1);
  }
  // Black hood, cream belly, white rump: how white the coat is here
  function coat(z, thRaw) {
    const th = Math.abs(thRaw) * 180 / Math.PI;
    const belly = sstep(84, 94, th + (z > .2 ? (z - .2) * -30 : 0)) * sstep(.42, .36, z + (180 - th) * .0012) * sstep(-.72, -.64, z);
    const rump = sstep(-.86, -.82, z) * sstep(-.62, -.66, z) * sstep(66, 50, th);
    return Math.max(belly, rump * .9);
  }
  const coatHue = (z, th) => (z > .7 ? .64 : z > .1 ? .60 : .52) + (rnd() - .5) * .05;

  /* ---------- feathers ---------- */
  function vaneGeometry(rows, cols) {
    const pos = [], idx = [];
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
      const t = r / rows; pos.push((c / cols) * 2 - 1, 0, 1 - Math.pow(1 - t, 1.5));
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + cols + 1; idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return g;
  }
  // Her neck bends as one even curve from the shoulders (z = NECK_FROM) to the back of the skull, so it never kinks
  const NECK_FROM = .44, NECK_LONG = .66, NECK_HIGH = .16;
  const NECK = {
    uNeckP: { value: V(NECK_HIGH, NECK_FROM, NECK_LONG) }, uNeckA: { value: new THREE.Vector4(1, 0, 0, 0) }, uReach: { value: 0 }, uJaw: { value: 0 }, uPuff: { value: 0 }, uBlink: { value: 0 }, uFold: { value: 0 }
  };
  const NECK_GLSL = /* glsl */`
    uniform vec3 uNeckP;uniform vec4 uNeckA;uniform float uReach,uJaw,uPuff;
    vec3 rot(vec3 v,vec3 k,float a){float c=cos(a),s=sin(a);return v*c+cross(k,v)*s+k*dot(k,v)*(1.-c);}
    float neckW(float z){return clamp((z-uNeckP.y)/uNeckP.z,0.,1.);}
    // w: how far along the neck this part is rooted
    vec3 neck(vec3 p,float w){vec3 k=uNeckA.xyz,e=vec3(0.,0.,1.);float A=uNeckA.w,f=A*w,L=uNeckP.z;
      vec3 c=A<1e-3?e*L*w:L/A*(e*sin(f)+cross(k,e)*(1.-cos(f))+k*k.z*(f-sin(f)));
      return vec3(0.,uNeckP.x,uNeckP.y)+c+rot(p-vec3(0.,uNeckP.x,uNeckP.y+L*w)+e*uReach*w,k,f);}
    vec3 neckN(vec3 n,float w){return rot(n,uNeckA.xyz,uNeckA.w*w);}`;

  const FEATHER_VS = /* glsl */`
    attribute vec4 iO,iS,iD,iP;   // root+bend, side+asymmetry, direction+normal sign, kind/hue/white/seed
    varying vec2 vF;varying vec3 vN,vW,vB,vD;varying vec4 vP;
    ${NECK_GLSL}
    void main(){
      float x=position.x,z=position.z,kind=iP.x;
      float prof=kind<.5? .5+.5*smoothstep(0.,.35,z) : mix(.32,1.,smoothstep(0.,.45,z));
      float tip=kind<.5?.62:(kind<1.5?.72:.8);
      float q=clamp((z-tip)/(1.-tip),0.,1.);prof*=sqrt(max(0.,1.-q*q));
      if(kind>.5&&kind<1.5)prof*=1.-.3*smoothstep(.45,.75,z);       // the fingers narrow towards the tip
      float w=length(iS.xyz),L=length(iD.xyz);
      vec3 S=iS.xyz/w,D=iD.xyz/L,N=normalize(cross(D,S))*iD.w;
      float sx=x*(x>0.?1.-iS.w:1.+iS.w*.35);
      float camber=kind<.5?.45:.22,bend=iO.w;
      vec3 p=iO.xyz+S*sx*w*prof+N*(w*camber*(1.-x*x)*prof+L*bend*z*z)+D*L*z*(1.-.3*bend*bend*z);
      vec3 n=normalize(N-D*2.*bend*z+S*2.*camber*x*prof);
      vec3 d=normalize(D+N*2.*bend*z);
      if(kind<.5){float nw=neckW(iO.z);p+=N*uPuff*z*w;p=neck(p,nw);n=neckN(n,nw);d=neckN(d,nw);S=neckN(S,nw);}
      vF=vec2(x,z);vP=iP;
      vN=mat3(modelMatrix)*n;vD=mat3(modelMatrix)*d;vB=mat3(modelMatrix)*S;
      vec4 W=modelMatrix*vec4(p,1.);vW=W.xyz;gl_Position=projectionMatrix*viewMatrix*W;}`;

  const FEATHER_FS = /* glsl */`
    varying vec2 vF;varying vec3 vN,vW,vB,vD;varying vec4 vP;uniform float uFold;
    void main(){
      if(uPass>.5){gl_FragColor=vec4(1.);return;}
      float x=vF.x,z=vF.y,kind=vP.x,seed=vP.w;
      vec3 V=normalize(cameraPosition-vW),N=normalize(vN);float side=1.;
      if(dot(N,V)<0.){N=-N;side=-1.;}
      vec3 B=normalize(vB*sign(x)+vD*.75);
      // barbs: fine diagonal ribs that melt away before they can shimmer
      float bp=(z*(kind<.5?16.:62.)-abs(x)*(kind<.5?4.:7.))*6.2832;float fw=fwidth(bp);
      float keep=1.-smoothstep(1.2,3.2,fw);float rib=sin(bp)*keep;
      N=normalize(N+vD*rib*.13);
      float tone=.75+.5*h11(seed*91.7);
      // pattern
      float white=vP.z,coat=kind<.5?.17:1.;vec3 dark=vec3(.011,.013,.019)*tone;float h=vP.y,gloss=1.;
      if(kind>.5&&kind<1.5){                                        // primaries: white inside, dark tip and edge
        float wob=.03*sin(z*40.+seed*20.)+.02*sin(z*90.+seed*7.);
        float m=smoothstep(.17,.23,z+wob)*(1.-smoothstep(.70,.75,z+.10*x*x+wob*.6));
        m*=1.-smoothstep(.50,.62,x+wob*2.);m*=smoothstep(-.97,-.88,x);
        white*=m*(1.-.92*uFold);dark=mix(dark,vec3(.03,.027,.028),.7);gloss=mix(.35,1.,1.-smoothstep(.3,.7,z));
      }else if(kind>2.5){h=mix(vP.y,.36,smoothstep(0.,.3,z));h=mix(h,.60,smoothstep(.42,.72,z));h=mix(h,.86,smoothstep(.78,.96,z));gloss=1.8;}
      else if(kind>1.5){h+=.10*z-.05*x;h=mix(h,.60+.05*z,uFold*.8);gloss=mix(1.,.34,uFold);}   // closed, a deep blue panel
      vec3 cream=vec3(.86,.83,.75)*(.93+.07*rib)*(kind<.5?mix(.80,1.,smoothstep(.1,.7,z)):1.);
      vec3 alb=mix(dark,cream,white);
      // shaft and worn edges
      float shaft=1.-smoothstep(.02,.055+fwidth(x),abs(x));
      if(kind>.5){alb*=1.-.45*shaft*white;alb+=vec3(.02,.022,.025)*shaft*(1.-white);}
      float edge=smoothstep(.72,1.,max(abs(x),smoothstep(.75,1.,z)));
      float under=kind<.5?mix(.35,1.,smoothstep(.05,.6,z)):mix(.62,1.,smoothstep(0.,.3,z));
      float lap=kind>1.5||kind<.5?1.-.35*smoothstep(.6,1.,-x)*(1.-white):1.;
      // light
      float sh=shadowAt(vW+N*.02,.004);
      vec3 H=normalize(uKey+V),Hf=normalize(uFill+V);
      float nl=dot(N,uKey),nf=dot(N,uFill),nv=clamp(dot(N,V),0.,1.);
      float dif=max((nl+.2)/1.2,0.)*sh;
      float thru=max(-nl,0.)*(.55*white+.05)*mix(.5,1.,sh);
      vec3 c=alb*(uKeyCol*(dif+thru)+uFillCol*max((nf+.35)/1.35,0.)*.62+uAmb*(.75+.45*N.y));
      float tb=dot(B,H),ts=pow(max(1.-tb*tb,0.),28.);
      float tf=dot(B,Hf),tfs=pow(max(1.-tf*tf,0.),16.);
      float s1=ts*max(nl,0.)*sh,s2=tfs*max(nf,0.);
      float fr=pow(1.-nv,3.);
      // thin film: colour slides with the angle between eye, feather and light
      float hh=h+.13*(1.-nv)-.11*(1.-max(dot(N,H),0.))+.03*rib+(h11(seed*13.)-.5)*.05;
      if(kind<2.5)hh=clamp(hh,.38,.40+.33*smoothstep(.40,.80,hh));
      vec3 film=hue(hh);film=mix(vec3(dot(film,vec3(.33))),film,1.15);film=max(film,0.);
      float vis=(1.-white)*gloss*under*lap*coat;
      c+=film*vis*uSheen*(uKeyCol*(s1*.34+max(nl,0.)*sh*.045)+uFillCol*(s2*.13+max(nf,0.)*.05)+uAmb*(.22+fr*.9));
      c+=vis*(uKeyCol*pow(max(dot(N,H),0.),60.)*sh*.12+vec3(.35,.5,.75)*fr*.10*(.5+.5*N.y));
      c+=(1.-white)*edge*(uFillCol*.012+uKeyCol*.010*sh);
      c*=mix(1.,under,.85)*lap;
      gl_FragColor=done(c);}`;

  /* ---------- beak, eyes, under-skin ---------- */
  const HARD_VS = /* glsl */`
    attribute vec4 aC;attribute vec2 aK;    // colour+gloss, jaw flag, neck weight
    varying vec3 vN,vW,vC;varying float vG;varying vec3 vL;
    ${NECK_GLSL}
    void main(){vec3 p=position,n=normal;
      if(aK.x>.5){vec3 h=vec3(0.,.215,1.36);p=h+rot(p-h,vec3(1,0,0),uJaw);n=rot(n,vec3(1,0,0),uJaw);}
      vL=position;p=neck(p,aK.y);n=neckN(n,aK.y);
      vN=mat3(modelMatrix)*n;vC=aC.rgb;vG=aC.a;vec4 W=modelMatrix*vec4(p,1.);vW=W.xyz;gl_Position=projectionMatrix*viewMatrix*W;}`;
  const HARD_FS = /* glsl */`
    varying vec3 vN,vW,vC;varying float vG;varying vec3 vL;uniform float uBlink;
    void main(){if(uPass>.5){gl_FragColor=vec4(1.);return;}
      vec3 N=normalize(vN),V=normalize(cameraPosition-vW);if(dot(N,V)<0.)N=-N;
      if(vG<.9)N=normalize(N+.10*(vec3(vn(vL.yz*vec2(90.,22.)),vn(vL.xz*vec2(80.,24.)),0.)-.5));
      float sh=shadowAt(vW+N*.02,.004),nl=max(dot(N,uKey),0.)*sh,nf=max(dot(N,uFill)*.8+.2,0.);
      vec3 H=normalize(uKey+V),Hf=normalize(uFill+V);float fr=.04+.6*pow(1.-max(dot(N,V),0.),4.);
      float pw=mix(24.,420.,vG);
      vec3 c=vC*(uKeyCol*nl+uFillCol*nf*.7+uAmb);
      c+=uKeyCol*pow(max(dot(N,H),0.),pw)*sh*3.*vG*vG+uFillCol*pow(max(dot(N,Hf),0.),pw)*4.*vG*vG;
      c+=env(reflect(-V,N))*fr*1.3*vG;
      // the third eyelid, a pale film that slides back from the bill side
      if(vG>.9&&uBlink>.01)c=mix(c,vec3(.30,.33,.36)*(uKeyCol*(nl*.6+.1)+uFillCol*nf*.4+uAmb),smoothstep(0.,.012,vL.z-(1.275-.125*uBlink)));
      gl_FragColor=done(c);}`;

  function hardParts() {
    const pos = [], nor = [], col = [], k = [], idx = [];
    const add = (geo, c, gloss, jaw, neck, m) => {
      if (m) geo.applyMatrix4(m);
      const o = pos.length / 3, p = geo.attributes.position, n = geo.attributes.normal;
      for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); const cc = typeof c === 'function' ? c(p.getX(i), p.getY(i), p.getZ(i)) : c; col.push(...cc, gloss); k.push(jaw, typeof neck === 'function' ? neck(p.getZ(i)) : neck); }
      for (const i of geo.index.array) idx.push(o + i);
    };
    const loft = (n, m, f) => {
      const p = [], ix = [];
      for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) p.push(...f(i / n, j / m * Math.PI * 2));
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const a = i * (m + 1) + j, b = a + m + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
    };
    // skin below the feathers, so no gap ever shows through
    add(loft(60, 30, (t, a) => { const z = lerp(-1.25, 1.5, t), p = skin(z, a), n = skinN(z, a); return [p.x - n.x * .02, p.y - n.y * .02, p.z]; }),
      (x, y, z) => { const r = ring(z), th = Math.atan2(x / r[1], (y - r[0]) / (y > r[0] ? r[2] : r[3])); const w = coat(z, th); return [lerp(.01, .6, w), lerp(.012, .57, w), lerp(.018, .5, w)]; }, 0, 0, (z) => clamp((z - NECK_FROM) / NECK_LONG, 0, 1));
    const dark = [.022, .023, .027];
    add(loft(18, 18, (t, a) => {                       // upper bill: stout, with a small hooked tip
      const w = .088 * Math.pow(1 - t, .62) + .004, up = .098 * Math.pow(1 - Math.pow(t, 1.9), .8) + .004, c = Math.cos(a);
      return [w * Math.sin(a), .232 - .058 * Math.pow(t, 2.6) + (c > 0 ? up * Math.pow(c, .85) : .012 * c * (1 - t)), 1.36 + .455 * t];
    }), dark, .55, 0, 1);
    add(loft(14, 16, (t, a) => {
      const w = .078 * Math.pow(1 - t, .6) + .003, dn = .062 * Math.pow(1 - t, .7) + .003, c = Math.cos(a);
      return [w * Math.sin(a), .214 - .03 * t * t + (c > 0 ? .008 * c : dn * c), 1.36 + .415 * t];
    }), dark, .5, 1, 1);
    for (const s of [1, -1]) {
      const p = skin(1.215, rad(70)), n = skinN(1.215, rad(70));
      const e = new THREE.SphereGeometry(.052, 20, 14), lid = new THREE.TorusGeometry(.05, .010, 8, 22);
      lid.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), V(n.x, n.y, n.z)));
      e.translate(p.x + n.x * .002, p.y, p.z + n.z * .002); lid.translate(p.x + n.x * .028, p.y + n.y * .028, p.z + n.z * .028);
      const c0 = p.clone().addScaledVector(n, .054);
      const iris = (x, y, z) => { const d = Math.hypot(x - c0.x, y - c0.y, z - c0.z); return d < .024 ? [.003, .003, .004] : d < .05 ? [.085, .04, .018] : [.01, .008, .008]; };
      if (s < 0) { for (const g of [e, lid]) { g.scale(-1, 1, 1); g.computeVertexNormals(); if (g === e) { const nn = g.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i)); } } }
      add(e, (x, y, z) => iris(Math.abs(x), y, z), 1, 0, 1);
      add(lid, [.03, .032, .038], .35, 0, 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aC', new THREE.Float32BufferAttribute(col, 4)); g.setAttribute('aK', new THREE.Float32BufferAttribute(k, 2)); g.setIndex(idx);
    return g;
  }

  /* ---------- legs: tapered rods between points ---------- */
  const ROD_VS = /* glsl */`
    attribute vec4 iA,iB;attribute vec3 iC;varying vec3 vN,vW,vC,vL;varying float vG;
    void main(){vec3 d=iB.xyz-iA.xyz;float L=length(d);d/=max(L,1e-5);
      vec3 u=normalize(cross(d,abs(d.y)>.9?vec3(1,0,0):vec3(0,1,0))),v=cross(d,u);
      float r=mix(iA.w,iB.w,position.y);vec3 n=u*position.x+v*position.z;
      vec3 p=iA.xyz+d*L*position.y+n*r+d*normal.y*r*.8;
      vN=mat3(modelMatrix)*normalize(n+d*normal.y);vC=iC;vG=.35;vL=p*3.;
      vec4 W=modelMatrix*vec4(p,1.);vW=W.xyz;gl_Position=projectionMatrix*viewMatrix*W;}`;
  function rodGeometry(n, sides = 8) {
    const c = new THREE.CylinderGeometry(1, 1, 1, sides, 1, true); c.translate(0, .5, 0);
    const p = [], nn = [], ix = [];
    const R = [[0, .02, -1], [0, .7, -.7], [0, 1, 0], [1, 1, 0], [1, .7, .7], [1, .02, 1]];
    for (const [y, r, ny] of R) for (let j = 0; j <= sides; j++) { const a = j / sides * Math.PI * 2; p.push(Math.cos(a) * r, y, Math.sin(a) * r); nn.push(0, ny, 0); }
    for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setIndex(ix);
    for (const [k, s] of [['iA', 4], ['iB', 4], ['iC', 3]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(n * s), s));
    g.instanceCount = n; return g;
  }

  /* ---------- lay the coat ---------- */
  function coatFeathers(sparse) {
    const out = [];
    const put = (p, n, d, len, w, bend, h, white, asym = 0) => {
      const D = d.clone().addScaledVector(n, -d.dot(n)).normalize().addScaledVector(n, .16).normalize();
      const S = new THREE.Vector3().crossVectors(n, D).normalize();
      const N = new THREE.Vector3().crossVectors(D, S);
      out.push({ o: p, s: S.multiplyScalar(w), d: D.multiplyScalar(len), sg: Math.sign(N.dot(n)), bend, p: [0, h, white, rnd()], asym });
    };
    const eye = skin(1.215, rad(70));
    for (let z = -1.12, row = 0; z < 1.5; row++) {
      const sp = (z > .75 ? lerp(.040, .024, sstep(.8, 1.4, z)) : lerp(.062, .044, sstep(.2, .8, z))) * sparse;
      const r = ring(z), per = Math.PI * (r[1] + (r[2] + r[3]) / 2), n = Math.max(6, Math.round(per / (sp * 1.05)));
      for (let i = 0; i < n; i++) {
        const th = ((i + (row % 2) * .5 + (rnd() - .5) * .35) / n) * Math.PI * 2 - Math.PI, zz = z + (rnd() - .5) * sp * .5;
        const p = skin(zz, th), nn = skinN(zz, th);
        const ax = V(Math.abs(p.x), p.y, p.z);
        if (ax.distanceTo(eye) < .058) continue;
        if (z > 1.46) continue;
        const back = skin(zz - .03, th).sub(p); back.y -= Math.abs(Math.sin(th)) * .004;
        const k = z < -.6 ? 1.5 : 1;
        put(p, nn, back, sp * 3.1 * k * (.85 + rnd() * .3), sp * .80 * k, -.10, coatHue(zz, th), coat(zz, th));
      }
      z += sp * .82;
    }
    for (const s of [1, -1]) {                          // the bold white shoulder stripes
      for (let row = 0; row < 5; row++) for (let i = 0; i < 13; i++) {
        const t = i / 12, z = lerp(.50, -.16, t) + (rnd() - .5) * .03, th = rad(lerp(50, 38, t) + (row - 2) * 6.4 * (1 - .35 * t));
        const p = skin(z, th * s), n = skinN(z, th * s); p.addScaledVector(n, .075 + .012 * Math.sin(t * 3.14) + .004 * row);
        put(p, n, V(s * .10, -.05, -1), lerp(.20, .36, t), .062, -.12, .6, 1);
      }
      for (let row = 0; row < 3; row++) for (let i = 0; i < 9; i++) {  // tail coverts
        const th = rad((i - 4) * 19) * 1, z = -.80 - row * .13, p = skin(z, th), n = skinN(z, th);
        if (s > 0) put(p, n, V(p.x * .5, 0, -1), .34, .07, -.05, .5, 0);
      }
    }
    return out;
  }

  /* ---------- wing plan ---------- */
  const HUM = .46, FORE = .66, HAND = .44;
  const WING = [];
  (() => {
    const f = (o) => { if (o.kind === 2) { o.len *= .92 + rnd() * .16; o.w *= .95 + rnd() * .12; o.ang += (rnd() - .5) * 5; o.t += (rnd() - .5) * .012; } WING.push({ up: 0, fwd: 0, hue: .6, white: 0, roll: .10, stiff: 1, asym: 0, foldAng: -92, ...o }); };
    const PL = [1.02, 1.08, 1.15, 1.22, 1.28, 1.33, 1.33, 1.25, 1.06, .74];
    for (let i = 0; i < 10; i++) f({ seg: 2, t: .06 + i * .1, ang: lerp(-80, -13, Math.pow(i / 9, .92)), len: PL[i], w: lerp(.105, .078, i / 9), up: -.004 * i, kind: 1, hue: .62, white: 1, asym: .38, roll: .13, stiff: 1.5, foldAng: -90 + i * .5, flex: 1 });
    for (let i = 0; i < 10; i++) f({ seg: 1, t: .04 + i * .1, ang: lerp(-99, -83, i / 9), len: lerp(.80, 1.0, i / 9), w: .112, up: .022 - .002 * i, kind: 2, hue: .56 + .05 * i / 9, asym: .2, flex: .5, foldAng: -91.5 });
    for (let i = 0; i < 5; i++) f({ seg: 0, t: .28 + i * .17, ang: lerp(-101, -97, i / 4), len: lerp(.62, .78, i / 4), w: .115, up: .035 - .003 * i, kind: 2, hue: .54, flex: .4, foldAng: -93 });
    for (let i = 0; i < 9; i++) f({ seg: 2, t: .04 + i * .11, ang: lerp(-79, -20, i / 8), len: .50 - .02 * i, w: .076, up: .030, kind: 2, hue: .57, asym: .2, flex: .3, foldAng: -90 });
    for (let i = 0; i < 13; i++) f({ seg: 1, t: .0 + i * .08, ang: lerp(-99, -82, i / 12), len: .48, w: .084, up: .052, kind: 2, hue: .52, flex: .3, foldAng: -91 });
    for (let i = 0; i < 9; i++) f({ seg: 0, t: .02 + i * .12, ang: -98, len: .44, w: .085, up: .062, kind: 2, hue: .52, flex: .2, foldAng: -93 });
    const rows = [[.32, .068, .070, 0, .46], [.24, .060, .086, .03, .50], [.17, .050, .094, .06, .56], [.13, .044, .088, .085, .62], [.12, .040, .058, .125, .64]];
    rows.forEach(([len, w, up, fwd, hue], r) => {
      const n = 11 + r * 2;
      for (let i = 0; i < n; i++) f({ seg: 1, t: (i + (r % 2) * .5) / n, ang: lerp(-98, -84, i / n), len, w, up, fwd, kind: 2, hue: hue + rnd() * .05, foldAng: -92 });
      for (let i = 0; i < 8; i++) f({ seg: 2, t: (i + (r % 2) * .5) / 8, ang: lerp(-80, -34, i / 8), len: len * .8, w: w * .9, up: up - .014, fwd: fwd * .75, kind: 2, hue: hue + .05, foldAng: -91 });
      for (let i = 0; i < 8; i++) f({ seg: 0, t: (i + (r % 2) * .5) / 8, ang: -97, len, w, up: up + .004, fwd, kind: 2, hue: hue + .02, foldAng: -93 });
    });
    // underside
    [[.46, .085, -.022, 0], [.30, .070, -.040, .02], [.19, .056, -.052, .055], [.13, .045, -.044, .085], [.12, .042, -.018, .118]].forEach(([len, w, up, fwd], r) => {
      const c = { up, fwd, w, kind: 2, hue: .60, roll: -.06, foldAng: -91 };
      for (let i = 0; i < 12; i++) f({ ...c, seg: 1, t: (i + (r % 2) * .5) / 12, ang: lerp(-98, -83, i / 12), len });
      for (let i = 0; i < 8; i++) f({ ...c, seg: 2, t: (i + (r % 2) * .5) / 8, ang: lerp(-80, -26, i / 8), len: len * .85, w: w * .9 });
      for (let i = 0; i < 8; i++) f({ ...c, seg: 0, t: (i + (r % 2) * .5) / 8, ang: -98, len: len * 1.05 });
    });
    // alula
    for (let i = 0; i < 3; i++) f({ seg: 2, t: .06 + i * .03, ang: -30 + i * 7, len: .34 - .05 * i, w: .05, up: .085 + .006 * i, fwd: .05, kind: 2, hue: .7, foldAng: -88 });
  })();

  const TAIL = [];
  for (let i = 0; i < 12; i++) {
    const k = i - 5.5, a = Math.abs(k) / 5.5;
    TAIL.push({ k: k / 5.5, len: lerp(2.55, 1.22, Math.pow(a, .85)), w: lerp(.135, .115, a), up: .016 * (6 - Math.abs(k)) });
  }

  function restPose() {
    return {
      flap: [0, 0], elbow: 0, wrist: 0, fold: 0, twist: 0, bend: 0, sweep: 0,
      tailSpread: .2, tailPitch: 0, tailYaw: 0, tailBend: 0,
      neckPitch: 0, neckYaw: 0, neckRoll: 0, reach: 0, jaw: 0, puff: 0, blink: 0,
      tuck: 1, feet: null, ruffle: 0, t: 0
    };
  }

  // sparse: 1 is every feather, 1.5 is under half of them, for when she is small
  function create({ sparse = 1 } = {}) {
    seedN = 7;
    const root = new THREE.Group(); root.matrixAutoUpdate = false;
    const mat = litMaterial(FEATHER_VS, FEATHER_FS, NECK), hard = litMaterial(HARD_VS, HARD_FS, NECK), rodM = litMaterial(ROD_VS, HARD_FS, NECK);
    const inst = (g, n, dyn) => { for (const k of ['iO', 'iS', 'iD', 'iP']) { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); if (dyn && k !== 'iP') a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); } g.instanceCount = n; };
    const mesh = (g, m) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.layers.enable(1); root.add(o); return o; };

    const coatList = coatFeathers(sparse), cg = vaneGeometry(4, 2); inst(cg, coatList.length);
    coatList.forEach((f, i) => {
      cg.attributes.iO.setXYZW(i, f.o.x, f.o.y, f.o.z, f.bend); cg.attributes.iS.setXYZW(i, f.s.x, f.s.y, f.s.z, f.asym);
      cg.attributes.iD.setXYZW(i, f.d.x, f.d.y, f.d.z, f.sg); cg.attributes.iP.setXYZW(i, ...f.p);
    });
    mesh(cg, mat); mesh(hardParts(), hard);

    const NW = WING.length * 2 + TAIL.length, wg = vaneGeometry(12, 4); inst(wg, NW, true);
    WING.forEach((f, i) => { for (const s of [0, 1]) wg.attributes.iP.setXYZW(i + s * WING.length, f.kind, f.hue + (rnd() - .5) * .04, f.white, rnd()); });
    TAIL.forEach((f, i) => wg.attributes.iP.setXYZW(WING.length * 2 + i, 3, .5, 0, rnd()));
    mesh(wg, mat);
    const LIMBS = 6 + 2 * (2 + 4 * 3), lg = rodGeometry(LIMBS); mesh(lg, rodM);

    const O = wg.attributes.iO.array, S = wg.attributes.iS.array, D = wg.attributes.iD.array;
    const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
    const q = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()], qt = new THREE.Quaternion(), qa = new THREE.Quaternion();
    const p = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)], o = V(0, 0, 0), d = V(0, 0, 0), n = V(0, 0, 0), s = V(0, 0, 0), a = V(0, 0, 0);
    const TIPS = [V(0, 0, 0), V(0, 0, 0)];
    let limb = 0;
    const rod = (A, B, ra, rb, c) => { lg.attributes.iA.setXYZW(limb, A.x, A.y, A.z, ra); lg.attributes.iB.setXYZW(limb, B.x, B.y, B.z, rb); lg.attributes.iC.setXYZ(limb, ...c); limb++; };

    function wing(side, P, base) {
      const fo = P.fold, fk = sstep(0, 1, fo), sg = side ? -1 : 1;
      const flap = lerp(P.flap[side], rad(-71), fk);
      q[0].setFromAxisAngle(Z, flap).multiply(qt.setFromAxisAngle(X, lerp(P.twist * .5, .10, fk)));
      q[1].copy(q[0]).multiply(qt.setFromAxisAngle(Z, P.elbow * (1 - fk))).multiply(qt.setFromAxisAngle(X, P.twist * .5 * (1 - fk)));
      q[2].copy(q[1]).multiply(qt.setFromAxisAngle(Z, P.wrist * (1 - fk))).multiply(qt.setFromAxisAngle(X, P.twist * .6 * (1 - fk)));
      const sw = P.sweep * (1 - fk);
      const ang = [lerp(rad(-14) + sw, rad(-88), fk), lerp(rad(15) + sw * 1.2, rad(84), fk), lerp(rad(-5) + sw * 1.6, rad(-87), fk)];
      p[0].set(lerp(.20, .33, fk), lerp(.17, .20, fk), lerp(.40, .43, fk));
      const L = [HUM, FORE, HAND];
      for (let i = 0; i < 3; i++) p[i + 1].copy(a.set(Math.cos(ang[i]), 0, Math.sin(ang[i])).applyQuaternion(q[i])).multiplyScalar(L[i]).add(p[i]);
      WING.forEach((f, i) => {
        const g = f.seg;
        // neighbouring segments share their turn near the joints, so the vanes stay one surface
        qa.copy(q[g]);
        if (g === 1 && f.t > .6) qa.slerp(q[2], (f.t - .6) * .9); else if (g === 2 && f.t < .3) qa.slerp(q[1], (.3 - f.t) * 1.2);
        else if (g === 1 && f.t < .3) qa.slerp(q[0], (.3 - f.t) * 1.2);
        const fan = f.ang + sw * 57.3 * (g === 2 ? 1.3 : .7);
        const an = rad(lerp(fan, f.foldAng, fk)) + (f.kind === 1 ? Math.sin(P.t * 31 + i * 1.7) * .012 * P.ruffle : 0);
        d.set(Math.cos(an), 0, Math.sin(an)).applyQuaternion(qa); n.copy(Y).applyQuaternion(qa);
        s.crossVectors(d, n);
        o.lerpVectors(p[g], p[g + 1], f.t).addScaledVector(n, f.up * lerp(1, 1.15, fk) + fk * (f.up < -.01 && f.kind !== 1 ? .02 : g === 2 ? -.045 : g === 1 ? -.012 * f.t : .012)).addScaledVector(a.set(0, 0, 1).applyQuaternion(qa), f.fwd * (1 - .6 * fk))
          .addScaledVector(a.set(1, 0, 0).applyQuaternion(qa), fk * (g === 0 ? -.05 + f.w * .5 : g === 1 ? lerp(.0, .17, f.t) : lerp(.10, .15, f.t)));
        const roll = lerp(f.roll, .16, fk), W = f.w * (f.up < -.01 && f.kind !== 1 ? 1 - .96 * fk : 1);   // lining feathers vanish into the closed wing
        s.multiplyScalar(Math.cos(roll)).addScaledVector(n, Math.sin(roll));
        const flex = f.flex || 0, bend = (P.bend * flex * (g === 2 ? .5 + f.t * .8 : .35) + (f.kind === 1 ? -.03 : -.05)) * (1 - fk) - .035 * fk
          + P.ruffle * .02 * Math.sin(P.t * 37 + i * 2.3) * flex;
        const e = (base + i) * 4;
        O[e] = o.x * sg; O[e + 1] = o.y; O[e + 2] = o.z; O[e + 3] = bend;
        S[e] = s.x * sg * W; S[e + 1] = s.y * W; S[e + 2] = s.z * W; S[e + 3] = f.asym;
        D[e] = d.x * sg * f.len; D[e + 1] = d.y * f.len; D[e + 2] = d.z * f.len; D[e + 3] = sg * -1;
        if (i === 6) TIPS[side].copy(o).addScaledVector(d, f.len).addScaledVector(n, bend * f.len).multiply(a.set(sg, 1, 1));
      });
      const m = (v) => V(v.x * sg, v.y, v.z), k = [.012, .013, .018];
      rod(m(p[0]), m(p[1]), .052, .045, k); rod(m(p[1]), m(p[2]), .045, .032, k); rod(m(p[2]), m(p[3]), .032, .015, k);
    }

    const LEG = [.045, .046, .052], THIGH = [.013, .014, .018];
    function leg(side, P) {
      const sg = side ? -1 : 1, hip = V(.14 * sg, -.21, -.12);
      const tuck = V(.10 * sg, -.215, -.80);
      let foot = tuck, grip = 0;
      if (P.feet) { foot = tuck.clone().lerp(P.feet[side], P.feet[2]); grip = P.feet[3]; }
      const A = .34, B = .44, v = foot.clone().sub(hip), L = clamp(v.length(), .15, A + B - .01); v.normalize();
      foot = hip.clone().addScaledVector(v, L);
      const c = (A * A + L * L - B * B) / (2 * A * L), sn = Math.sqrt(Math.max(0, 1 - c * c));
      const pole = V(0, .9, .2).lerp(V(0, 0, -1), P.feet ? P.feet[2] : 0); pole.addScaledVector(v, -pole.dot(v)).normalize();   // ankles point back, and fold away in flight
      if (pole.lengthSq() < .1) pole.set(0, -1, 0);
      const ankle = hip.clone().addScaledVector(v, A * c).addScaledVector(pole, A * sn);
      rod(hip, hip.clone().lerp(ankle, .92), .12, .045, THIGH); rod(ankle, foot, .030, .026, LEG);
      const inv = P.rootInvQ, dn = inv ? (P.down || V(0, -1, 0)).clone().applyQuaternion(inv) : V(0, -1, 0), fw = inv ? P.toeDir.clone().applyQuaternion(inv) : V(0, 0, 1);
      const w = P.feet ? P.feet[2] : 0;
      const down = V(0, -.25, -.95).normalize().lerp(dn, w).normalize(), fwd = V(0, -.95, .25).normalize().lerp(fw, w).normalize(), rt = new THREE.Vector3().crossVectors(down, fwd).normalize();
      for (let k = 0; k < 4; k++) {
        const a = [-.45, 0, .45, Math.PI][k], dir = fwd.clone().multiplyScalar(Math.cos(a)).addScaledVector(rt, Math.sin(a)), l = [.15, .19, .15, .15][k] * lerp(.7, 1, w);
        const curl = lerp(lerp(1.3, .45, w), 1.15, grip), j1 = foot.clone().addScaledVector(dir, l * .55).addScaledVector(down, -.012 + .05 * (1 - w));
        const j2 = j1.clone().addScaledVector(dir, l * .6 * Math.cos(curl)).addScaledVector(down, l * .6 * Math.sin(curl));
        const j3 = j2.clone().addScaledVector(dir, .05 * Math.cos(curl + .8)).addScaledVector(down, .07 * Math.sin(curl + .8));
        rod(foot, j1, .024, .021, LEG); rod(j1, j2, .021, .017, LEG); rod(j2, j3, .015, .002, [.012, .012, .014]);
      }
    }

    const headQ = new THREE.Quaternion(), eu = new THREE.Euler();
    function neckOf(P) {
      headQ.setFromEuler(eu.set(P.neckPitch, P.neckYaw, P.neckRoll, 'YXZ'));
      if (headQ.w < 0) headQ.set(-headQ.x, -headQ.y, -headQ.z, -headQ.w);
      const an = 2 * Math.acos(clamp(headQ.w, -1, 1)), k = Math.sin(an / 2);
      return k < 1e-4 ? [1, 0, 0, 0] : [headQ.x / k, headQ.y / k, headQ.z / k, an];
    }
    // Where the tip of her bill is, in world space
    function bill(P, out) {
      const k = neckOf(P);
      const A = k[3], sn = Math.sin(A), cs = Math.cos(A), L = NECK_LONG; a.set(k[0], k[1], k[2]);
      out.set(0, .198 + (P.jaw || 0) * -.05 - NECK_HIGH, 1.745 + P.reach - NECK_FROM - L).applyAxisAngle(a, A);
      if (A < 1e-3) out.z += L; else out.add(n.set(k[1] * (1 - cs) + k[0] * k[2] * (A - sn), -k[0] * (1 - cs) + k[1] * k[2] * (A - sn), sn + k[2] * k[2] * (A - sn)).multiplyScalar(L / A));
      out.y += NECK_HIGH; out.z += NECK_FROM; return out.applyMatrix4(root.matrix);
    }
    function setRoot(pos, quat, scale = 1) { root.matrix.compose(pos, quat, a.set(scale, scale, scale)); root.matrixWorldNeedsUpdate = true; }

    function pose(P) {
      const k = neckOf(P); NECK.uNeckA.value.set(...k); NECK.uReach.value = P.reach; NECK.uJaw.value = P.jaw; NECK.uPuff.value = P.puff; NECK.uBlink.value = P.blink || 0; NECK.uFold.value = sstep(.5, 1, P.fold);
      limb = 0; wing(0, P, 0); wing(1, P, WING.length); leg(0, P); leg(1, P);
      TAIL.forEach((f, i) => {
        const e = (WING.length * 2 + i) * 4, an = f.k * lerp(.05, .62, P.tailSpread) + P.tailYaw, tp = P.tailPitch;
        d.set(-Math.sin(an), 0, -Math.cos(an)).applyAxisAngle(X, tp); n.set(0, 1, 0).applyAxisAngle(X, tp);
        s.crossVectors(n, d).multiplyScalar(-1); const roll = -f.k * .22;
        s.multiplyScalar(Math.cos(roll)).addScaledVector(n, Math.sin(roll));
        o.set(-f.k * .075, .05, -1.0).addScaledVector(n, f.up);
        O[e] = o.x; O[e + 1] = o.y; O[e + 2] = o.z; O[e + 3] = P.tailBend + .012 * P.ruffle * Math.sin(P.t * 29 + i);
        S[e] = s.x * f.w; S[e + 1] = s.y * f.w; S[e + 2] = s.z * f.w; S[e + 3] = f.k > 0 ? .3 : -.3;
        D[e] = d.x * f.len; D[e + 1] = d.y * f.len; D[e + 2] = d.z * f.len; D[e + 3] = -1;
      });
      for (const g of [wg.attributes.iO, wg.attributes.iS, wg.attributes.iD, lg.attributes.iA, lg.attributes.iB, lg.attributes.iC]) g.needsUpdate = true;
      root.updateMatrixWorld(true);
    }
    return { root, pose, bill, setRoot, tips: TIPS, feathers: coatList.length + NW };
  }
  return { create, restPose, rodGeometry, ROD_VS, HARD_FS, NECK, sstep };
})();

global.MagpieModel = { ...Bird, LIT };
})(typeof window !== 'undefined' ? window : globalThis);
