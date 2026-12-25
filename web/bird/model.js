// The magpie herself. Her body, her feathers and how they lie were made in Blender (art/bird) and come in as
// body.js: a light mesh with some 6,000 coat feathers baked onto it, loose feathers over that, and every wing
// and tail feather on its own, hanging off a jointed arm and placed again every frame. Here is the light on
// them, and how she stands in a pose. magpie3d.js moves her.
(function (global) {
'use strict';
const THREE = global.THREE, MADE = global.MagpieBody;
if (!THREE || !MADE) return;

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

/* ---------- what Blender made ---------- */
const bytes = (s) => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
const floats = (s) => new Float32Array(bytes(s).buffer), shorts = (s) => new Uint16Array(bytes(s).buffer);
// Pictures come out of the script itself, so she needs no server and works in a file, an app or a worker
let pictures = null;
function load() {
  return pictures || (pictures = Promise.all(['normal', 'pattern', 'sheet'].map((k) =>
    createImageBitmap(new Blob([bytes(MADE[k].split(',')[1])], { type: 'image/webp' }), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))));
}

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
// The colours a magpie's black feathers throw back: 0 bronze, .25 green, .5 teal, .7 blue, 1 violet
vec3 film(float h){h=clamp(h,0.,1.)*4.;
  vec3 a=vec3(.42,.27,.06),b=vec3(.05,.45,.17),c=vec3(.02,.38,.46),d=vec3(.035,.20,.68),e=vec3(.20,.06,.36);
  return h<1.?mix(a,b,h):h<2.?mix(b,c,h-1.):h<3.?mix(c,d,h-2.):mix(d,e,h-3.);}
vec3 env(vec3 d){
  vec3 c=mix(vec3(.05,.055,.06),mix(vec3(.30,.36,.44),vec3(.55,.62,.72),smoothstep(.0,.8,d.y)),smoothstep(-.15,.12,d.y));
  float m=max(dot(d,uKey),0.);c+=uKeyCol*(smoothstep(.965,.985,m)*2.6+pow(m,20.)*.25);
  float f=max(dot(d,uFill),0.);return c+uFillCol*pow(f,10.)*.25;}
float shadowAt(vec3 w,float bias){
  vec4 p=uShadowM*vec4(w,1.);vec3 s=p.xyz*.5+.5;
  if(s.x<.01||s.y<.01||s.x>.99||s.y>.99)return 1.;
  float r=0.;float t=1./1024.;
  for(int i=0;i<5;i++){
    vec2 o=i==0?vec2(0):i==1?vec2(1.7,.6):i==2?vec2(-.6,1.7):i==3?vec2(-1.7,-.6):vec2(.6,-1.7);
    r+=step(s.z-bias,texture2D(tShadow,s.xy+o*t).r);}
  return r*.2;}
// Film-like highlights, then the screen's own curve
vec4 done(vec3 c){c*=1.08;c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);return vec4(pow(c,vec3(1./2.2)),1.);}
// White down: light goes in and spreads. Black down: hardly any comes back, but for a soft gloss along the feather
vec3 plume(vec3 N,vec3 T,vec3 V,float white,float ao,float tone,float h,float gloss,float sh){
  float nl=dot(N,uKey),nf=dot(N,uFill),nv=clamp(dot(N,V),0.,1.);
  float wrap=mix(.12,.26,white),dif=max((nl+wrap)/(1.+wrap),0.)*mix(sh,mix(.30,1.,sh),white*.5),fil=max((nf+.4)/1.4,0.);
  vec3 sky=uAmb*(.72+.60*N.y);
  vec3 alb=mix(vec3(.0062,.0062,.0070)*(.2+1.9*tone),vec3(.70,.695,.675)*(.93+.07*tone),white);
  vec3 c=alb*(uKeyCol*dif*.92+uFillCol*fil*.44+sky)*mix(mix(.45,1.,ao),mix(.80,1.,ao),white);
  c+=alb*white*uKeyCol*max(-nl,0.)*.10;
  vec3 H=normalize(uKey+V),F=normalize(uFill+V);
  float a=dot(T,H),b=dot(T,F),s1=pow(max(1.-a*a,0.),22.)*smoothstep(-.1,.5,nl)*sh,s2=pow(max(1.-b*b,0.),12.)*smoothstep(-.2,.6,nf),fr=pow(1.-nv,4.);
  vec3 col=film(h+.10*(1.-nv)-.10*(1.-max(dot(N,H),0.))+(tone-.5)*.07);
  float dark=(1.-white)*ao;
  c+=dark*gloss*col*uSheen*(uKeyCol*(s1*.62+max(nl,0.)*sh*.055)+uFillCol*(s2*.24+fil*.075)+sky*.30);
  c+=dark*(uKeyCol*s1*.020+uFillCol*(s2*.012+fr*.014)+vec3(.006)*fr);
  return c;}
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

  /* ---------- how she bends ---------- */
  // Her neck bends as one even curve from the shoulders (z = NECK_FROM) to the back of the skull, so it never kinks
  const [NECK_FROM, NECK_LONG, NECK_HIGH] = MADE.neck;
  const TAIL_ROOT = [0, .02, -.90], TAIL_FROM = -.66;
  const NECK = {
    uNeckP: { value: V(NECK_HIGH, NECK_FROM, NECK_LONG) }, uNeckA: { value: new THREE.Vector4(1, 0, 0, 0) }, uReach: { value: 0 }, uJaw: { value: 0 }, uLoose: { value: 1 }, uBlink: { value: 0 }, uTail: { value: 0 },
    tNormal: { value: null }, tPattern: { value: null }, tSheet: { value: null }
  };
  const NECK_GLSL = /* glsl */`
    uniform vec3 uNeckP;uniform vec4 uNeckA;uniform float uReach,uJaw,uLoose,uTail;
    vec3 rot(vec3 v,vec3 k,float a){float c=cos(a),s=sin(a);return v*c+cross(k,v)*s+k*dot(k,v)*(1.-c);}
    float neckW(float z){return clamp((z-uNeckP.y)/uNeckP.z,0.,1.);}
    // w: how far along the neck this part is rooted
    vec3 neck(vec3 p,float w){vec3 k=uNeckA.xyz,e=vec3(0.,0.,1.);float A=uNeckA.w,f=A*w,L=uNeckP.z;
      vec3 c=A<1e-3?e*L*w:L/A*(e*sin(f)+cross(k,e)*(1.-cos(f))+k*k.z*(f-sin(f)));
      return vec3(0.,uNeckP.x,uNeckP.y)+c+rot(p-vec3(0.,uNeckP.x,uNeckP.y+L*w)+e*uReach*w,k,f);}
    vec3 neckN(vec3 n,float w){return rot(n,uNeckA.xyz,uNeckA.w*w);}
    // Her rump and the feathers over the root of the tail go up and down with it
    float tailA(float z){return uTail*smoothstep(${TAIL_FROM.toFixed(3)},${TAIL_ROOT[2].toFixed(3)},z);}
    vec3 tail(vec3 p,float a){vec3 c=vec3(${TAIL_ROOT.map((v) => v.toFixed(3)).join(',')});return c+rot(p-c,vec3(1.,0.,0.),a);}
    vec3 tailN(vec3 n,float a){return rot(n,vec3(1.,0.,0.),a);}`;

  /* ---------- body ---------- */
  const BODY_VS = /* glsl */`
    attribute vec3 aT;varying vec2 vU;varying vec3 vN,vW;varying float vK;
    ${NECK_GLSL}
    void main(){float w=neckW(position.z);float ta=tailA(position.z);vec3 p=neck(tail(position+aT*(1.-uLoose),ta),w);
      vU=uv;vK=w;vN=mat3(modelMatrix)*neckN(tailN(normal,ta),w);vec4 W=modelMatrix*vec4(p,1.);vW=W.xyz;gl_Position=projectionMatrix*viewMatrix*W;}`;
  const BODY_FS = /* glsl */`
    varying vec2 vU;varying vec3 vN,vW;varying float vK;uniform sampler2D tNormal,tPattern;uniform mat4 modelMatrix;
    ${NECK_GLSL}
    void main(){if(uPass>.5){gl_FragColor=vec4(1.);return;}
      vec3 V=normalize(cameraPosition-vW),G=normalize(vN),m=texture2D(tPattern,vU).rgb;
      float white=smoothstep(.35,.6,m.r)*mix(.82,1.,smoothstep(.8,.95,m.r));
      vec3 D=normalize(mat3(modelMatrix)*neckN(texture2D(tNormal,vU).rgb*2.-1.,vK)),N=normalize(mix(G,D,mix(1.0,.42,white)));
      vec3 T=normalize(mat3(modelMatrix)*neckN(vec3(0.,0.,1.),vK));T=normalize(T-N*dot(T,N));
      float head=smoothstep(.25,.8,vK);
      gl_FragColor=done(plume(N,T,V,white,m.g,m.b,mix(.66,.80,head),.55,shadowAt(vW+G*.03,.006)));}`;

  /* ---------- feathers ---------- */
  const CELLS = 8, KIND = { finger: 0, primary: 1, secondary: 2, tail: 3, covert: 4, scapular: 5, contour: 6, wisp: 7 };
  function vaneGeometry(rows, cols) {
    const pos = [], idx = [];
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) pos.push((c / cols) * 2 - 1, 0, r / rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + cols + 1; idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return g;
  }
  const FEATHER_VS = /* glsl */`
    attribute vec4 iO,iS,iD,iP;   // root+bend, side, direction+normal sign, kind/hue/white/seed
    #ifdef LOOSE
    attribute vec3 iT;            // where the root goes when she pulls her feathers tight
    #endif
    varying vec2 vF;varying vec3 vN,vW,vB,vD;varying vec4 vP;varying float vShut;   // how far this wing is shut
    ${NECK_GLSL}
    void main(){
      float x=position.x,z=position.z,w=length(iS.xyz),L=length(iD.xyz);
      vec3 S=iS.xyz/max(w,1e-5),D=iD.xyz/max(L,1e-5),N=normalize(cross(D,S))*iD.w;
      float bend=iO.w,camber=iP.x>3.5?.30:.16;
      vec3 p=iO.xyz+S*x*w+N*(w*camber*(1.-x*x)+L*bend*z*z)+D*L*z*(1.-.3*bend*bend*z);
      vec3 n=normalize(N-D*2.*bend*z+S*2.*camber*x),d=normalize(D+N*2.*bend*z);
      #ifdef LOOSE
      float nw=neckW(iO.z);p+=iT*(1.-uLoose)+N*max(uLoose-1.,0.)*z*L*.55;float ta=tailA(iO.z);p=tail(p,ta);n=tailN(n,ta);d=tailN(d,ta);p=neck(p,nw);n=neckN(n,nw);d=neckN(d,nw);S=neckN(S,nw);
      #endif
      vF=vec2(x,z);vP=iP;vShut=iS.w;vN=mat3(modelMatrix)*n;vD=mat3(modelMatrix)*d;vB=mat3(modelMatrix)*S;
      vec4 W=modelMatrix*vec4(p,1.);vW=W.xyz;gl_Position=projectionMatrix*viewMatrix*W;}`;
  const FEATHER_FS = /* glsl */`
    varying vec2 vF;varying vec3 vN,vW,vB,vD;varying vec4 vP;varying float vShut;uniform sampler2D tSheet;
    void main(){
      float x=vF.x,z=vF.y,kind=floor(vP.x+.5),seed=vP.w;
      vec3 t=texture2D(tSheet,vec2((kind+.5+x*.48)/8.,.004+z*.992)).rgb;
      float cut=clamp((t.g-.45)/max(fwidth(t.g),.02)+.5,0.,1.);
      if(uPass>.5){if(t.g<.5)discard;gl_FragColor=vec4(1.);return;}
      if(cut<.04)discard;
      vec3 V=normalize(cameraPosition-vW),N=normalize(vN);if(dot(N,V)<0.)N=-N;
      vec3 S=normalize(vB),D=normalize(vD);
      float tone=clamp(t.b+(h11(seed*91.7)-.5)*.25,0.,1.),white=vP.z,h=vP.y,gloss=1.,ao=1.;
      if(kind<1.5){                                                 // primaries: white inside, dark at the root, tip and edge
        float ext=vP.z,wob=.012*sin(z*70.+seed*20.)+.010*sin(z*31.+seed*47.);
        float m=smoothstep(-.012,.012,z+wob-mix(.60,.20,ext)-.05*x)*(1.-smoothstep(-.012,.012,z+wob-mix(.84,.80,ext)+.05*x*x));
        m*=smoothstep(-.30,-.24,x+wob)*(1.-smoothstep(.86,.93,x+wob));
        white=m*(1.-vShut);gloss=mix(.55,.20,smoothstep(.25,.6,z));gloss=mix(gloss,.30,vShut);h=mix(h,.42,vShut);
        N=normalize(N+S*(t.r-.5)*.5);
      }else if(kind<2.5){                                           // secondaries: blue on the outer vane, black on the hidden one
        gloss=mix(1.30,.28,smoothstep(-.1,.4,x));h+=.04*(1.-z)-.08*smoothstep(.8,1.,z);N=normalize(N+S*(t.r-.5)*.6);
      }else if(kind<3.5){                                           // tail: green, through bronze and violet to a black tip
        h=mix(.36,.27,smoothstep(0.,.55,z));h=mix(h,.08,smoothstep(.70,.80,z));h=mix(h,.97,smoothstep(.80,.87,z));
        gloss=mix(1.9,2.0,smoothstep(.66,.80,z))*mix(1.,.15,smoothstep(.90,.96,z))*mix(1.,.30,smoothstep(-.1,.7,x));N=normalize(N+S*(t.r-.5)*.6);
      }else if(kind<4.5){gloss=mix(.38,.85,step(.53,vP.y))*mix(1.,.55,smoothstep(.1,.6,x));N=normalize(N+S*(t.r-.5)*.35);}
      else{gloss=.10;tone*=.6;ao=.7;N=normalize(N+S*(t.r-.5)*mix(.5,.18,white));}
      ao*=mix(kind>3.5?.35:.55,1.,smoothstep(0.,.45,z))*mix(1.,.72,smoothstep(.55,1.,x)*step(kind,4.5));
      vec3 B=normalize(S*sign(x)*(kind<4.5?.55:.12)+D);
      vec3 c=plume(N,B,V,white,ao,tone,h,gloss,shadowAt(vW+N*.025,.005));
      if(kind<4.5)c*=1.-mix(.45,.30,white)*smoothstep(.80,.95,t.b);           // the shaft
      gl_FragColor=vec4(done(c).rgb,cut);}`;

  /* ---------- bill, eyes and legs ---------- */
  const HARD_VS = /* glsl */`
    attribute vec4 aC;attribute float aJ;    // colour+gloss, 1 on the lower bill
    varying vec3 vN,vW,vC;varying float vG;varying vec3 vL;
    ${NECK_GLSL}
    void main(){vec3 p=position,n=normal;
      if(aJ>.5){vec3 h=vec3(${MADE.jaw.map((v) => v.toFixed(4)).join(',')});p=h+rot(p-h,vec3(1,0,0),uJaw);n=rot(n,vec3(1,0,0),uJaw);}
      vL=position;p=neck(p,1.);n=neckN(n,1.);
      vN=mat3(modelMatrix)*n;vC=aC.rgb;vG=aC.a;vec4 W=modelMatrix*vec4(p,1.);vW=W.xyz;gl_Position=projectionMatrix*viewMatrix*W;}`;
  const HARD_FS = /* glsl */`
    varying vec3 vN,vW,vC;varying float vG;varying vec3 vL;uniform float uBlink;
    void main(){if(uPass>.5){gl_FragColor=vec4(1.);return;}
      vec3 N=normalize(vN),V=normalize(cameraPosition-vW);if(dot(N,V)<0.)N=-N;
      if(vG<.9)N=normalize(N+.10*(vec3(vn(vL.yz*vec2(90.,22.)),vn(vL.xz*vec2(80.,24.)),0.)-.5));
      float sh=shadowAt(vW+N*.02,.004),nl=max(dot(N,uKey),0.)*sh,nf=max(dot(N,uFill)*.8+.2,0.);
      vec3 H=normalize(uKey+V),Hf=normalize(uFill+V);float fr=.035+.5*pow(1.-max(dot(N,V),0.),4.),pw=mix(24.,520.,vG*vG);
      vec3 c=vC*(uKeyCol*nl+uFillCol*nf*.7+uAmb);
      c+=uKeyCol*pow(max(dot(N,H),0.),pw)*sh*3.*vG*vG*mix(.28,1.,step(.9,vG))+uFillCol*pow(max(dot(N,Hf),0.),pw)*vG*vG*.5;
      c+=env(reflect(-V,N))*fr*1.2*vG*mix(.75,1.,sh);
      // the third eyelid, a pale film that slides back from the bill side
      if(vG>.9&&uBlink>.01)c=mix(c,vec3(.30,.33,.36)*(uKeyCol*(nl*.6+.1)+uFillCol*nf*.4+uAmb),smoothstep(0.,.012,vL.z-(${(MADE.eyeZ + .064).toFixed(4)}-.13*uBlink)));
      gl_FragColor=done(c);}`;
  const ROD_VS = /* glsl */`
    attribute vec4 iA,iB;attribute vec3 iC;varying vec3 vN,vW,vC,vL;varying float vG;
    void main(){vec3 d=iB.xyz-iA.xyz;float L=length(d);d/=max(L,1e-5);
      vec3 u=normalize(cross(d,abs(d.y)>.9?vec3(1,0,0):vec3(0,1,0))),v=cross(d,u);
      float r=mix(iA.w,iB.w,position.y);vec3 n=u*position.x+v*position.z;
      vec3 p=iA.xyz+d*L*position.y+n*r+d*normal.y*r*.8;
      vN=mat3(modelMatrix)*normalize(n+d*normal.y);vC=iC;vG=.42;vL=vec3(position.x*.2,position.y*L*3.,position.y*L*4.)+iA.xyz;
      vec4 W=modelMatrix*vec4(p,1.);vW=W.xyz;gl_Position=projectionMatrix*viewMatrix*W;}`;
  function rodGeometry(n, sides = 8) {
    const p = [], nn = [], ix = [];
    const R = [[0, .02, -1], [0, .7, -.7], [0, 1, 0], [1, 1, 0], [1, .7, .7], [1, .02, 1]];
    for (const [y, r, ny] of R) for (let j = 0; j <= sides; j++) { const a = j / sides * Math.PI * 2; p.push(Math.cos(a) * r, y, Math.sin(a) * r); nn.push(0, ny, 0); }
    for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setIndex(ix);
    for (const [k, s] of [['iA', 4], ['iB', 4], ['iC', 3]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(n * s), s));
    g.instanceCount = n; return g;
  }

  /* ---------- wing and tail plan ---------- */
  const HUM = .46, FORE = .64, HAND = .50;
  const table = (s, n) => { const a = floats(s), out = []; for (let i = 0; i < a.length; i += n) out.push(a.subarray(i, i + n)); return out; };
  const WING = table(MADE.wing, MADE.wingSize).map((a) => ({
    kind: a[0], seg: a[1], t: a[2], ang: a[3], len: a[4], w: a[5], up: a[6], fwd: a[7], hue: a[8], white: a[9], roll: a[10], flex: a[11],
    fo: V(a[12], a[13], a[14]), fd: V(a[15], a[16], a[17]), fn: V(a[18], a[19], a[20]), sag: a[21], lining: a[22] > .5
  }));
  const TAIL = table(MADE.tail, 4).map(([k, len, w, up]) => ({ k, len, w, up }));
  const TROUSERS = 22;                    // black feathers down each shank

  function restPose() {
    return {
      flap: [0, 0], elbow: 0, wrist: 0, fold: 0, twist: 0, bend: 0, sweep: 0,
      tailSpread: .2, tailPitch: 0, tailYaw: 0, tailBend: 0,
      neckPitch: 0, neckYaw: 0, neckRoll: 0, reach: 0, jaw: 0, puff: 0, blink: 0,
      tuck: 1, feet: null, ruffle: 0, t: 0
    };
  }

  // sparse: above 1 she has fewer loose feathers, for when she is small
  function create({ sparse = 1 } = {}) {
    seedN = 7;
    const root = new THREE.Group(); root.matrixAutoUpdate = false;
    // These hold her pose, so each bird has her own
    const own = Object.fromEntries(Object.entries(NECK).map(([k, u]) => [k, { value: u.value && u.value.clone ? u.value.clone() : u.value }]));
    const soft = { alphaToCoverage: true };
    const bodyM = litMaterial(BODY_VS, BODY_FS, own), hard = litMaterial(HARD_VS, HARD_FS, own), rodM = litMaterial(ROD_VS, HARD_FS, own);
    const mat = litMaterial(FEATHER_VS, FEATHER_FS, own, soft), looseM = litMaterial(FEATHER_VS, FEATHER_FS, own, { ...soft, defines: { LOOSE: 1 } });
    // Soft edges leave part of a pixel's worth of see-through behind. This goes over all she covers and makes it solid
    const seal = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: 'void main(){gl_Position=vec4(position.xy,.99999,1.);}', fragmentShader: 'void main(){gl_FragColor=vec4(1.);}', transparent: true, depthWrite: false, depthFunc: THREE.GreaterDepth,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor
    }));
    seal.frustumCulled = false; seal.renderOrder = 9; root.add(seal);
    const textures = [];
    const ready = load().then((maps) => {
      maps.forEach((m, i) => {
        const x = new THREE.Texture(m); x.flipY = false; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter; x.magFilter = THREE.LinearFilter; x.anisotropy = 4;
        if (i < 2) x.wrapS = THREE.RepeatWrapping;
        x.needsUpdate = true; textures.push(x); own[['tNormal', 'tPattern', 'tSheet'][i]].value = x;
      });
    });
    const inst = (g, n, dyn) => { for (const k of ['iO', 'iS', 'iD', 'iP']) { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); if (dyn && k !== 'iP') a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); } g.instanceCount = n; };
    const mesh = (g, m) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.layers.enable(1); root.add(o); return o; };
    const plain = (d, sizes) => { const g = new THREE.BufferGeometry(); for (const [k, name, n] of sizes) g.setAttribute(name, new THREE.BufferAttribute(floats(d[k]), n)); g.setIndex(new THREE.BufferAttribute(shorts(d.i), 1)); return g; };

    mesh(plain(MADE.body, [['p', 'position', 3], ['n', 'normal', 3], ['t', 'aT', 3], ['uv', 'uv', 2]]), bodyM);
    mesh(plain(MADE.hard, [['p', 'position', 3], ['n', 'normal', 3], ['c', 'aC', 4], ['k', 'aJ', 1]]), hard);

    const coat = table(MADE.loose, MADE.looseSize).filter((f) => sparse <= 1 || f[12] !== KIND.contour || rnd() < 1 / sparse), cg = vaneGeometry(4, 2);
    inst(cg, coat.length); cg.setAttribute('iT', new THREE.InstancedBufferAttribute(new Float32Array(coat.length * 3), 3));
    coat.forEach((f, i) => { ['iO', 'iS', 'iD', 'iP'].forEach((k, j) => cg.attributes[k].array.set(f.subarray(j * 4, j * 4 + 4), i * 4)); cg.attributes.iT.array.set(f.subarray(16, 19), i * 3); });
    mesh(cg, looseM);

    const NT = WING.length * 2, NL = NT + TAIL.length, NW = NL + 2 * TROUSERS, wg = vaneGeometry(9, 2); inst(wg, NW, true);
    WING.forEach((f, i) => { for (const s of [0, 1]) wg.attributes.iP.setXYZW(i + s * WING.length, f.kind, f.hue + (rnd() - .5) * .04, f.white, rnd()); });
    TAIL.forEach((f, i) => wg.attributes.iP.setXYZW(NT + i, KIND.tail, .3, 0, rnd()));
    const shank = Array.from({ length: TROUSERS }, (_, i) => ({ t: .02 + .62 * Math.floor(i / 6) / 3 + rnd() * .06, a: (i % 6 + .5 * (Math.floor(i / 6) % 2) + rnd() * .3) / 6 * Math.PI * 2 }));
    for (let i = 0; i < 2 * TROUSERS; i++) wg.attributes.iP.setXYZW(NL + i, KIND.contour, .6, 0, rnd());
    mesh(wg, mat);
    const LIMBS = 6 + 2 * (3 + 4 * 5), lg = rodGeometry(LIMBS); mesh(lg, rodM);

    const O = wg.attributes.iO.array, S = wg.attributes.iS.array, D = wg.attributes.iD.array;
    const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
    const q = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()], qt = new THREE.Quaternion(), qa = new THREE.Quaternion();
    const p = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)], o = V(0, 0, 0), d = V(0, 0, 0), n = V(0, 0, 0), s = V(0, 0, 0), a = V(0, 0, 0);
    const TIPS = [V(0, 0, 0), V(0, 0, 0)];
    let limb = 0, loose = 1;
    const rod = (A, B, ra, rb, c) => { lg.attributes.iA.setXYZW(limb, A.x, A.y, A.z, ra); lg.attributes.iB.setXYZW(limb, B.x, B.y, B.z, rb); lg.attributes.iC.setXYZ(limb, ...c); limb++; };

    // Up to about half shut the arm folds at its joints; from there each feather slides to its own place in the shut wing
    function wing(side, P, base) {
      const fo = clamp(P.folds ? P.folds[side] : P.fold, 0, 1), fk = sstep(0, 1, fo) * .92, lay = sstep(.42, 1, fo), sg = side ? -1 : 1;
      const flap = lerp(P.flap[side], rad(-62), fk), wrist = P.wrist, elbow = P.elbow;
      q[0].setFromAxisAngle(Z, flap).multiply(qt.setFromAxisAngle(X, lerp(P.twist * .5, .10, fk)));
      q[1].copy(q[0]).multiply(qt.setFromAxisAngle(Z, elbow * (1 - fk))).multiply(qt.setFromAxisAngle(X, P.twist * .5 * (1 - fk)));
      q[2].copy(q[1]).multiply(qt.setFromAxisAngle(Z, wrist * (1 - fk))).multiply(qt.setFromAxisAngle(X, P.twist * .6 * (1 - fk)));
      const sw = P.sweep * (1 - fk), hand = (P.hand || 0) * (1 - fk) ;          // hand: the wrist swept back, feathers closing with it
      const ang = [lerp(rad(-14) + sw - hand * .35, rad(-88), fk), lerp(rad(15) + sw * 1.2 + hand * .35, rad(84), fk), lerp(rad(-5) + sw * 1.6 - hand, rad(-87), fk)];
      p[0].set(lerp(.22, .33, fk), lerp(.20, .20, fk), lerp(.42, .43, fk));
      const L = [HUM, FORE, HAND];
      for (let i = 0; i < 3; i++) p[i + 1].copy(a.set(Math.cos(ang[i]), 0, Math.sin(ang[i])).applyQuaternion(q[i])).multiplyScalar(L[i]).add(p[i]);
      const wide = lerp(.86, 1, Math.min(loose, 1)), shut = sstep(.6, 1, fo);
      WING.forEach((f, i) => {
        const g = f.seg, long = f.kind < 3;
        // neighbouring segments share their turn near the joints, so the vanes stay one surface
        qa.copy(q[g]);
        if (g === 1 && f.t > .6) qa.slerp(q[2], (f.t - .6) * .9); else if (g === 2 && f.t < .3) qa.slerp(q[1], (.3 - f.t) * 1.2);
        else if (g === 1 && f.t < .3) qa.slerp(q[0], (.3 - f.t) * 1.2);
        const fan = f.ang + sw * (g === 2 ? 1.3 : .7) - (g === 2 ? hand * (.55 + .75 * f.t) : hand * .15 * f.t);
        const an = lerp(Math.max(fan, rad(-112)), rad(-92), fk) + (f.kind < 2 ? Math.sin(P.t * 31 + i * 1.7) * .012 * P.ruffle : 0);
        d.set(Math.cos(an), 0, Math.sin(an)).applyQuaternion(qa); n.copy(Y).applyQuaternion(qa);
        o.lerpVectors(p[g], p[g + 1], f.t).addScaledVector(n, f.up).addScaledVector(a.set(0, 0, 1).applyQuaternion(qa), f.fwd * (1 - .6 * fk));
        let roll = f.roll, W = f.w, flex = f.flex, bend = P.bend * flex * (g === 2 ? .5 + f.t * .8 : .35) + (f.kind < 2 ? -.03 : -.05);
        if (lay > 0) {
          a.copy(f.fo); a.x *= wide; o.lerp(a, lay); d.lerp(f.fd, lay).normalize(); n.lerp(f.fn, lay).normalize();
          roll = lerp(roll, .05, lay); bend = lerp(bend, f.sag, lay); if (f.lining) W *= 1 - .97 * lay;      // lining feathers vanish into the shut wing
          if (long) W *= 1 - .22 * lay;
        }
        bend += P.ruffle * .02 * Math.sin(P.t * 37 + i * 2.3) * flex;
        n.addScaledVector(d, -n.dot(d)).normalize(); s.crossVectors(d, n);
        s.multiplyScalar(Math.cos(roll)).addScaledVector(n, Math.sin(roll));
        const e = (base + i) * 4;
        O[e] = o.x * sg; O[e + 1] = o.y; O[e + 2] = o.z; O[e + 3] = bend;
        S[e] = s.x * sg * W; S[e + 1] = s.y * W; S[e + 2] = s.z * W; S[e + 3] = shut;
        D[e] = d.x * sg * f.len; D[e + 1] = d.y * f.len; D[e + 2] = d.z * f.len; D[e + 3] = -sg;
        if (i === 6) TIPS[side].copy(o).addScaledVector(d, f.len).addScaledVector(n, bend * f.len).multiply(a.set(sg, 1, 1));
      });
      const m = (v) => V(v.x * sg, v.y, v.z), k = [.010, .010, .012], thin = 1 - .9 * lay;
      rod(m(p[0]), m(p[1]), .060 * thin, .048 * thin, k); rod(m(p[1]), m(p[2]), .048 * thin, .034 * thin, k); rod(m(p[2]), m(p[3]), .034 * thin, .014 * thin, k);
    }

    const LEG = [.020, .020, .023], CLAW = [.010, .010, .012], SHANK = .46, TARSUS = .60;
    function leg(side, P) {
      const sg = side ? -1 : 1, hip = V(.17 * sg, -.26, -.20), tuck = V(.09 * sg, -.10, -.84);
      let foot = tuck, grip = 0, w = 0;
      if (P.feet) { w = P.feet[2]; foot = tuck.clone().lerp(P.feet[side], w); grip = P.feet[3]; }
      const A = SHANK, B = TARSUS, v = foot.clone().sub(hip), L = clamp(v.length(), .2, A + B - .01); v.normalize();
      foot = hip.clone().addScaledVector(v, L);
      const c = (A * A + L * L - B * B) / (2 * A * L), sn = Math.sqrt(Math.max(0, 1 - c * c));
      const pole = V(0, .9, .2).lerp(V(0, .1, -1), w); pole.addScaledVector(v, -pole.dot(v)).normalize();   // ankles point back, and fold away in flight
      if (pole.lengthSq() < .1) pole.set(0, -1, 0);
      const ankle = hip.clone().addScaledVector(v, A * c).addScaledVector(pole, A * sn);
      rod(hip, hip.clone().lerp(ankle, .7), .15, .060, CLAW); rod(hip.clone().lerp(ankle, .7), ankle, .046, .034, CLAW); rod(ankle, foot, .036, .029, LEG);
      // feathers down the shank
      const ax = ankle.clone().sub(hip).normalize(), e1 = V(1, 0, 0).addScaledVector(ax, -ax.x).normalize(), e2 = new THREE.Vector3().crossVectors(ax, e1);
      shank.forEach((f, i) => {
        const e = (NL + side * TROUSERS + i) * 4, r = lerp(.150, .050, f.t), len = lerp(.30, .17, f.t), W = lerp(.10, .055, f.t);
        n.copy(e1).multiplyScalar(Math.cos(f.a)).addScaledVector(e2, Math.sin(f.a)); d.copy(ax).addScaledVector(n, -.10).normalize(); s.crossVectors(n, d);
        o.copy(hip).addScaledVector(ax, f.t * A).addScaledVector(n, r);
        O[e] = o.x; O[e + 1] = o.y; O[e + 2] = o.z; O[e + 3] = -.08; S[e] = s.x * W; S[e + 1] = s.y * W; S[e + 2] = s.z * W; D[e] = d.x * len; D[e + 1] = d.y * len; D[e + 2] = d.z * len; D[e + 3] = 1;
      });
      const inv = P.rootInvQ, dn = inv ? (P.down || V(0, -1, 0)).clone().applyQuaternion(inv) : V(0, -1, 0), fw = inv ? P.toeDir.clone().applyQuaternion(inv) : V(0, 0, 1);
      const air = P.feet && P.feet.air ? P.feet.air[side] : 0;                                 // 1: this foot is lifted, toes hanging shut
      const down = V(0, -.96, .28).normalize().lerp(dn, w).normalize(), fwd = V(0, -.28, -.96).normalize().lerp(fw, w).addScaledVector(dn, air * 1.1).normalize(), rt = new THREE.Vector3().crossVectors(down, fwd).normalize();
      down.crossVectors(fwd, rt).normalize();
      for (let k = 0; k < 4; k++) {
        const sp = lerp(.16, .42, w * (1 - air)), t = [-sp, 0, sp, Math.PI][k], dir = fwd.clone().multiplyScalar(Math.cos(t)).addScaledVector(rt, Math.sin(t)), l = [.24, .31, .24, .22][k];
        const curl = lerp(lerp(.26, .10, w), .34, grip) + air * .45;
        let at = foot.clone(), an = -.05 - .12 * grip * (1 - air), r = .027;
        for (let j = 0; j < 3; j++) {                                                          // three joints, each curling a little more, then the claw
          const nx = at.clone().addScaledVector(dir, l * .36 * Math.cos(an)).addScaledVector(down, l * .36 * Math.sin(an)); rod(at, nx, r, r * .90, LEG); at = nx; an += curl; r *= .88;
        }
        for (let j = 0; j < 2; j++) { an += .42; const nx = at.clone().addScaledVector(dir, .052 * Math.cos(an)).addScaledVector(down, .052 * Math.sin(an)); rod(at, nx, j ? .013 : .018, j ? .002 : .013, CLAW); at = nx; }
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
      out.set(0, MADE.bill[1] - .01 + (P.jaw || 0) * -.05 - NECK_HIGH, MADE.bill[2] - .05 + P.reach - NECK_FROM - L).applyAxisAngle(a, A);
      if (A < 1e-3) out.z += L; else out.add(n.set(k[1] * (1 - cs) + k[0] * k[2] * (A - sn), -k[0] * (1 - cs) + k[1] * k[2] * (A - sn), sn + k[2] * k[2] * (A - sn)).multiplyScalar(L / A));
      out.y += NECK_HIGH; out.z += NECK_FROM; return out.applyMatrix4(root.matrix);
    }
    function setRoot(pos, quat, scale = 1) { root.matrix.compose(pos, quat, a.set(scale, scale, scale)); root.matrixWorldNeedsUpdate = true; }

    function pose(P) {
      const k = neckOf(P); loose = Math.min(1, P.puff * 5) + Math.max(0, P.puff - .2) * .45;
      own.uNeckA.value.set(...k); own.uReach.value = P.reach; own.uJaw.value = P.jaw; own.uLoose.value = loose; own.uBlink.value = P.blink || 0; own.uTail.value = P.tailPitch;
      limb = 0; wing(0, P, 0); wing(1, P, WING.length); leg(0, P); leg(1, P);
      TAIL.forEach((f, i) => {
        const e = (NT + i) * 4, an = f.k * lerp(.030, .66, P.tailSpread) + P.tailYaw, tp = P.tailPitch;
        d.set(-Math.sin(an), 0, -Math.cos(an)).applyAxisAngle(X, tp); n.set(0, 1, 0).applyAxisAngle(X, tp);
        s.crossVectors(d, n); const roll = f.k * lerp(.34, .10, P.tailSpread);                    // shut, the outer feathers hang like a roof
        s.multiplyScalar(Math.cos(roll)).addScaledVector(n, Math.sin(roll));
        o.set(-f.k * .070, .055 - TAIL_ROOT[1], -.98 - TAIL_ROOT[2]).applyAxisAngle(X, tp).addScaledVector(n, f.up); o.y += TAIL_ROOT[1]; o.z += TAIL_ROOT[2];
        O[e] = o.x; O[e + 1] = o.y; O[e + 2] = o.z; O[e + 3] = P.tailBend + .012 * P.ruffle * Math.sin(P.t * 29 + i);
        const W = f.w * (f.k < 0 ? 1 : -1);                                                      // the outer vane is the narrow one
        S[e] = s.x * W; S[e + 1] = s.y * W; S[e + 2] = s.z * W;
        D[e] = d.x * f.len; D[e + 1] = d.y * f.len; D[e + 2] = d.z * f.len; D[e + 3] = f.k < 0 ? -1 : 1;
      });
      for (const g of [wg.attributes.iO, wg.attributes.iS, wg.attributes.iD, lg.attributes.iA, lg.attributes.iB, lg.attributes.iC]) g.needsUpdate = true;
      root.updateMatrixWorld(true);
    }
    const dispose = () => { for (const t of textures) t.dispose(); };
    return { root, pose, bill, setRoot, tips: TIPS, feathers: coat.length + NL, ready, dispose };
  }
  return { create, restPose, rodGeometry, ROD_VS, HARD_FS, NECK, sstep };
})();

global.MagpieModel = { ...Bird, LIT };
})(typeof window !== 'undefined' ? window : globalThis);
