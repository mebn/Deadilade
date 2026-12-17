import { Container, Sprite, Texture } from 'pixi.js';
import { Atlas, canvas, K, softDot, sx, sy } from './art';
import type { Fx } from '../sim/types';
import { Rng } from '../sim/rng';

const tau = Math.PI * 2;
const rand = Math.random;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

// Bake a few turbulent volumes once. The same density field gives hot gas
// a luminous core and cool smoke a sunlit rim and occluded underside.
function plume(atlas: Atlas, seed: number, hot: boolean) {
  const size = 128, [c, g] = canvas(size, size), image = g.createImageData(size, size);
  const rng = new Rng(seed), field = Float32Array.from({ length: 65536 }, () => rng.next());
  function noise(x: number, y: number) {
    const i = Math.floor(x), j = Math.floor(y);
    let u = x-i, v = y-j;
    u *= u*(3-2*u); v *= v*(3-2*v);
    const a = i + j*256;
    return (field[a]*(1-u)+field[a+1]*u)*(1-v)+(field[a+256]*(1-u)+field[a+257]*u)*v;
  }
  const depth = new Float32Array(size*size);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    let n=0;
    for (let f=4;f<=128;f*=2) n += (noise(x*f/size,y*f/size)-.5)*Math.pow(4/f,.69);
    const r = Math.hypot(x-64,y-64)/64;
    depth[y*size+x] = clamp((.69-r+n*.53)*1.6)*clamp((1-r)*8);
  }
  for (let i=size+1;i<depth.length;i++) {
    const d = depth[i], p = i*4, out = image.data;
    const light = clamp(.48 + (d-depth[i-1-size])*2.4 + (d-(depth[i-size*7-4] ?? 0))*.78);
    if (hot) {
      out[p]=200+185*d; out[p+1]=24+340*d; out[p+2]=Math.max(0,d-.45)*485;
    } else {
      out[p]=82+light*173; out[p+1]=80+light*164; out[p+2]=83+light*149;
    }
    out[p+3]=255*clamp(d*(hot?2.1:1.75));
  }
  g.putImageData(image,0,0);
  return atlas.add(c);
}

function flare(atlas: Atlas) {
  const [c,g]=canvas(128,80);
  const fire=g.createRadialGradient(36,40,1,36,40,83);
  fire.addColorStop(0,'#fffffc'); fire.addColorStop(.33,'#fff6bb');
  fire.addColorStop(.65,'#ffb03d'); fire.addColorStop(1,'#ff621000');
  g.fillStyle=fire;
  for(let i=0;i<36;i++){
    const x=42+rand()*83, y=40+(rand()-.5)*(i%4?21:76);
    g.beginPath(); g.moveTo(12,40);g.lineTo(39,30+rand()*18);g.lineTo(x,y);
    g.lineTo(42,43+rand()*6);g.fill();
  }
  return atlas.add(c);
}

function streak(atlas: Atlas) {
  const [c,g]=canvas(96,12);
  for(const [h,color] of [[11,'#ff912a18'],[6,'#ffab4766'],[1.9,'#ffffe4']] as const){
    const fill=g.createLinearGradient(0,0,96,0);
    fill.addColorStop(0,'#ff8b1800');fill.addColorStop(.79,color);
    fill.addColorStop(.94,color);fill.addColorStop(1,'#ffdf7200');
    g.fillStyle=fill;
    g.beginPath();g.moveTo(0,6);g.lineTo(81,6-h/2);g.lineTo(96,6);
    g.lineTo(81,6+h/2);g.fill();
  }
  return atlas.add(c);
}

export function bloodMark(atlas: Atlas) {
  const [c,g]=canvas(48,32);
  for(let i=0;i<85;i++){
    const a=rand()*tau, d=rand()**1.8, r=(1-d)*rand()*3+.4;
    g.fillStyle=['#451612db','#631314eb','#841a12cf','#370f10ab'][i%4];
    g.beginPath();g.ellipse(20+Math.cos(a)*d*18+d*6,16+Math.sin(a)*d*12,r*1.35,r*.72,a*.18,0,tau);g.fill();
  }
  return atlas.add(c);
}

interface Motion {
  vx?: number; vy?: number; gravity?: number; drag?: number; spin?: number;
  angle?: number; alpha?: number; aspect?: number; tint?: number;
  delay?: number; add?: boolean; fade?: number; floor?: boolean;
}
interface Particle extends Motion {
  sprite: Sprite; age: number; life: number; x: number; y: number; size: number; end: number;
}

export class Combat {
  private smoke: Texture[];
  private fire: Texture[];
  private muzzle: Texture;
  private tracer: Texture;
  private glow: Texture;
  private drop: Texture;
  private ring: Texture;
  private soot: Texture;
  private active: Particle[]=[];
  private pool: Sprite[]=[];
  private scars: Sprite[]=[];
  private nextScar=0;
  private flameClock=0;

  constructor(atlas: Atlas, private air: Container, private floor: Container) {
    this.smoke=[11,71,133,204].map(seed=>plume(atlas,seed,false));
    this.fire=[38,210,61,305].map(seed=>plume(atlas,seed,true));
    this.muzzle=flare(atlas);
    this.tracer=streak(atlas);
    const [drop,brush]=canvas(16,12);
    brush.fillStyle='#fff'; brush.beginPath(); brush.ellipse(8,6,7,5,0,0,tau); brush.fill();
    this.drop=atlas.add(drop);
    this.glow=atlas.add(softDot(64,'rgba(255,255,255,1)'));
    const [c,g]=canvas(160,160);
    for(let i=0;i<14;i++){
      g.strokeStyle='rgba(255,234,184,'+(.34-i*.022)+')';
      g.beginPath();g.arc(80,80,74-i,0,tau);g.stroke();
    }
    this.ring=atlas.add(c);
    this.soot=plume(atlas,78,false);
  }

  // Positions, widths and velocities are in projected pixels before camera zoom.
  private emit(tex: Texture,x: number,y: number,size: number,end: number,life: number,m: Motion={}) {
    if(this.active.length>=900) return;
    const sprite=this.pool.pop() ?? new Sprite();
    sprite.texture=tex; sprite.anchor.set(.5);
    sprite.tint=m.tint ?? 0xffffff; sprite.blendMode=m.add?'add':'normal';
    sprite.visible=false;
    (m.floor?this.floor:this.air).addChild(sprite);
    this.active.push({sprite,x,y,size,end,age:-(m.delay??0),life,...m});
  }

  update(dt: number) {
    let count=0;
    for(const p of this.active){
      const s=p.sprite, t=p.age;
      p.age+=dt;
      if(t>=p.life){
        s.removeFromParent(); this.pool.push(s); continue;
      }
      this.active[count++]=p;
      if(t<0) continue;
      s.visible=true;
      const k=t/p.life, travel=p.drag ? (1-Math.exp(-p.drag*t))/p.drag : t;
      const width=p.size+(p.end-p.size)*(1-(1-k)**2);
      s.position.set(p.x+(p.vx??0)*travel,p.y+(p.vy??0)*travel+.5*(p.gravity??0)*t*t);
      s.rotation=(p.angle??0)+(p.spin??0)*t;
      s.scale.set(width/s.texture.width,width*(p.aspect??1)/s.texture.width);
      s.alpha=(p.alpha??1)*(1-k**(p.fade??1));
    }
    this.active.length=count;
  }

  shot(f: Extract<Fx,{type:'shot'}>) {
    const shotgun=f.gun==='shotgun', scale=shotgun?1.32:f.gun==='pistol'?.76:1;
    const dx=f.x2-f.x,dy=f.y2-f.y, dist=Math.hypot(dx,dy)||1;
    const barrel=Math.min(dist*.75,f.gun==='pistol'?.84:1.19);
    const x=sx(f.x+dx/dist*barrel),y=sy(f.y+dy/dist*barrel,1.19);
    const tx=sx(f.x2)-x,ty=sy(f.y2,f.miss?0:1)-y;
    const a=Math.atan2(ty,tx), c=Math.cos(a),s=Math.sin(a), length=Math.hypot(tx,ty);
    this.emit(this.glow,x,y,72*scale,45,.18,{add:true,tint:0xff9b39,alpha:.64});
    this.emit(this.muzzle,x+c*8*scale,y+s*8*scale,36*scale,16,.135,{angle:a,add:true,fade:2});
    for(let i=0;i<(shotgun?5:1);i++){
      const side=i?(rand()-.5)*23:0;
      const len=Math.min(116,length*.91)*(i ? .52+rand()*.31 : 1);
      this.emit(this.tracer,x+tx*.52-s*side,y+ty*.52+c*side,len,len*.34,.145,{
        angle:a+Math.atan2(side,length),vx:tx*2.7,vy:ty*2.7,add:true,alpha:i?.68:1,aspect:i?.63:1.13
      });
    }
    for(let i=0;i<6;i++) {
      const v=32+rand()*76, d=rand()*20;
      this.emit(this.smoke[i%4],x+c*d,y+s*d,10+rand()*11,42+rand()*22,.57+rand()*.63,{
        vx:c*v+rand()*35,vy:s*v-27+rand()*23,drag:3.5,gravity:-23,spin:rand()-.5,alpha:.46,delay:.045+rand()*.048
      });
    }
    for(let i=0;i<9;i++){
      const theta=a+rand()*1.7-.85, v=86+rand()*160;
      this.emit(this.tracer,x+c*14,y+s*14,4+rand()*14,1,.12+rand()*.18,{
        angle:theta,vx:Math.cos(theta)*v,vy:Math.sin(theta)*v,gravity:135,drag:4,add:true,aspect:2
      });
    }
    this.emit(Texture.WHITE,sx(f.x),sy(f.y,1.18),3,2,.48,{tint:0xe4b455,spin:23,aspect:.45,vx:-s*44,vy:c*19-52,gravity:425});
    if(f.miss) for(let i=0;i<5;i++) this.emit(this.smoke[i%4],x+tx,y+ty,7,26,.55,{
      tint:0xe8c689,alpha:.8,vx:rand()*46-23,vy:-rand()*55,drag:2,delay:.055
    });
  }

  // A burning target sheds embers instead of repeated bullet impacts.
  embers(x:number, y:number) {
    for(let i=0;i<5;i++) this.emit(this.tracer,sx(x),sy(y,1),12,2,.56,{
      angle:-1.38,vx:rand()*46-14,vy:-42-rand()*72,add:true,aspect:2,tint:0xffbd6a
    });
  }

  blood(x: number,y: number,dir: number,n: number,z: number) {
    const px=sx(x),py=sy(y,z);
    for(let i=0;i<4;i++)this.emit(this.smoke[i],px+Math.cos(dir)*i*2,py+Math.sin(dir)*i,7+i*2,17+n*4,.26+rand()*.18,{
      tint:0x9a140e,alpha:.62,vx:Math.cos(dir)*68+rand()*30-15,vy:Math.sin(dir)*42-20,drag:3
    });
    for(let i=0;i<9+n*5;i++){
      const a=dir+(rand()-.5)*2.15, v=41+rand()*106;
      const vx=Math.cos(a)*v,vy=Math.sin(a)*K*v-rand()*54;
      const time=(Math.sqrt(vy*vy+840*(sy(y)-py))-vy)/420;
      this.emit(this.drop,px+vx*.06,py+vy*.06,1.3+rand()*3.3,1,time,{vx,vy,gravity:420,fade:4,
        angle:Math.atan2(vy,vx),aspect:.48,spin:rand()*4,tint:i%3?0x610d0b:0xaf2316});
    }
  }

  blast(wx:number,wy:number) {
    const x=sx(wx),y=sy(wy);
    const scar=this.scars[this.nextScar%48] ?? new Sprite(this.soot);
    if(!scar.parent){ this.floor.addChild(scar); this.scars.push(scar); }
    this.nextScar++;scar.anchor.set(.5);scar.position.set(x,y);scar.scale.set(1.35,.8);
    scar.tint=0x291913;scar.alpha=.84;
    this.emit(this.ring,x,y,25,206,.52,{aspect:K,floor:true,alpha:.74});
    this.emit(this.glow,x,y,288,175,.52,{add:true,tint:0xff9427,alpha:.79,floor:true,aspect:K});
    for(let i=0;i<20;i++){
      const a=i*tau/20,v=125+rand()*125;
      this.emit(this.smoke[i%4],x+Math.cos(a)*18,y+Math.sin(a)*12,22,55+rand()*46,1.3+rand(),{
        vx:Math.cos(a)*v,vy:Math.sin(a)*v*K,drag:3.5,spin:rand()-.5,alpha:.77,tint:0xc2a57a
      });
    }
    // Mushrooming column with a dark base, backlit upper curls and wind drift.
    for(let i=0;i<26;i++){
      const a=i*2.4,v=rand()*110;
      this.emit(this.smoke[i%4],x+Math.cos(a)*25,y-24+Math.sin(a)*19,32+rand()*32,95+rand()*84,2.4+rand()*2.1,{
        vx:Math.cos(a)*v+31,vy:-45-rand()*128,drag:1.15,gravity:-5,spin:rand()-.5,
        tint:i%4===0?0xc2aea1:i%3?0x564f4b:0x302d2e,delay:rand()*.45,alpha:.96,fade:2
      });
    }
    for(let i=0;i<12;i++){
      const a=i*tau/12+rand()*.23, vx=Math.cos(a)*(72+rand()*110),vy=Math.sin(a)*112-89;
      for(let j=1;j<=6;j++){
        this.emit(this.smoke[(i+j)%4],x+vx*j*.008,y-9+vy*j*.008,24-j*2,53-j*4,.8+rand()*.57,{
          vx:vx*j/3,vy:vy*j/3,drag:2.8,gravity:83,tint:j<4?0x47372b:0x6a5441,delay:.012*j
        });
      }
    }
    this.emit(this.glow,x,y-22,310,148,.65,{add:true,tint:0xff9b32});
    for(let i=0;i<19;i++){
      const a=rand()*tau, d=rand()*39, v=rand()*94;
      this.emit(this.fire[i%4],x+Math.cos(a)*d,y-22+Math.sin(a)*d*K,33+rand()*53,65+rand()*57,.34+rand()*.63,{
        vx:Math.cos(a)*v,vy:Math.sin(a)*v*.65-78,drag:2.6,spin:rand()*2-1,add:i%7===0,fade:1.7,delay:rand()*.14
      });
    }
    this.emit(this.glow,x,y-24,175,82,.35,{add:true,fade:1.8});
    // Tight radial jets of soil break up the round silhouette of the flash.
    for(let i=0;i<9;i++){
      const a=i*tau/9+rand()*.28, vx=Math.cos(a)*209,vy=Math.sin(a)*146-73;
      for(let j=1;j<=16;j++){
        const d=(j+rand())/16, spread=(rand()-.5)*18*d;
        this.emit(this.soot,x+vx*d*.13+spread,y-11+vy*d*.13+spread,22-14*d,26-18*d,.34+rand()*.26,{
          vx:vx*d,vy:vy*d,angle:a,aspect:.6,drag:2.1,gravity:295,tint:j%3?0x4c3826:0x261e1b,
          spin:rand()*1.7,alpha:.86,fade:1.6
        });
      }
    }
    for(let i=0;i<128;i++){
      const a=rand()*tau, v=68+rand()*280, vx=Math.cos(a)*v,vy=Math.sin(a)*v*.66-93;
      const spark=i%3!==0,size=spark?6+rand()*23:2+rand()*5;
      this.emit(spark?this.tracer:Texture.WHITE,x+vx*.09,y-20+vy*.09,size,1,.42+rand()*.75,{
        angle:Math.atan2(vy,vx),vx,vy,drag:1.25,gravity:184,spin:spark?0:11,aspect:spark?1.5:.65,
        add:spark,tint:spark?0xffdb88:0x31271e,fade:2
      });
    }
  }

  flames(dt:number, fires: {x:number;y:number;r:number}[]) {
    this.flameClock-=dt;
    if(this.flameClock>0 || !dt) return;
    this.flameClock=.075;
    for(const f of fires) {
      for(let i=0;i<10;i++){
        const a=rand()*tau,r=Math.sqrt(rand())*f.r;
        const x=sx(f.x+Math.cos(a)*r),y=sy(f.y+Math.sin(a)*r,.23);
        if(i<2)this.emit(this.smoke[i],x,y-18,20,74,1.5+rand(),{
          vx:24,vy:-47,spin:rand()-.5,tint:0x4b4341,alpha:.53
        });
        this.emit(this.fire[i%4],x,y,17+rand()*18,6,.35+rand()*.34,{
          vx:12,vy:-34-rand()*29,aspect:1.1+rand()*.84,spin:rand()-.5,add:i%7===0,fade:1.45
        });
        this.emit(this.glow,x,y,49,32,.39,{add:true,tint:0xff7619,alpha:.28});
        if(i%3===0)this.emit(this.tracer,x,y,8,1,.67,{angle:-1.3,vx:rand()*38,vy:-62-rand()*49,add:true,aspect:2});
      }
    }
  }
}
