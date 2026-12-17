import { canvas, shade, type Look } from './art';

/** Draw a three-quarter bust with the field sprite's exact palette and equipment. */
export function portrait(k: Look) {
  const [canvasEl,g]=canvas(128,128);
  const {hair,skin,coat,hat,style}=k;
  const long=k.figure==='woman' && style%3!==0;
  const beard=k.figure==='man' && style%3===1;
  const wide=k.figure==='man'?1.06:.94;
  const poly=(paint:string,...points:number[])=>{
    g.fillStyle=paint;g.beginPath();
    for(let i=0;i<points.length;i+=2)g.lineTo(points[i],points[i+1]);
    g.closePath();g.fill();
  };
  const oval=(color:string,x:number,y:number,rx:number,ry:number)=>{
    g.fillStyle=color;g.beginPath();g.ellipse(x,y,rx,ry,0,0,Math.PI*2);g.fill();
  };
  const pencil=(color:string,width:number,...points:number[])=>{
    g.strokeStyle=color;g.lineWidth=width;g.beginPath();
    for(let i=0;i<points.length;i+=2)g.lineTo(points[i],points[i+1]);
    g.stroke();
  };
  const backdrop=g.createLinearGradient(0,0,120,128);
  backdrop.addColorStop(0,'#a29473');backdrop.addColorStop(.55,'#575744');backdrop.addColorStop(1,'#25281f');
  g.fillStyle=backdrop;g.fillRect(0,0,128,128);
  if(k.pack){
    oval(shade(k.pack,.6),91,101,39,26);
    pencil(k.pack,9,98,81,118,92,124,111);
  }
  g.save();g.translate(64,0);g.scale(wide,1);g.translate(-64,0);
  if(long) poly(shade(hair,.63),24,37,97,32,104,75,116,106,65,112,21,98,27,64);
  poly(shade(skin,.6),42,58,87,56,85,91,100,107,48,122,34,94);
  poly(shade(skin,.87),41,76,71,91,60,106,39,95);
  oval(shade(hair,.51),62,45,36,39);
  poly(skin,30,31,53,18,85,29,91,56,78,78,60,90,45,89,29,71,26,50);
  poly(shade(skin,.71),56,34,86,26,93,56,78,78,60,90,46,87,65,77,69,62,54,51);
  poly(shade(skin,1.16),29,53,42,59,30,65);
  poly(shade(skin,.53),72,53,86,47,80,69,64,76);
  oval(shade(skin,.88),87,56,6,10); oval(shade(skin,.56),86,55,3,6);
  for(const x of [36,60]){
    const y=49+(style%3);
    oval(shade(skin,.68),x,y,9,5);
    pencil(shade(hair,.48),3.6,x-8,y-5,x+1,y-6,x+9,y-4);
    oval('#e3d8bd',x,y,5.6,1.85);
    oval('#272922',x-1.6,y,2.4,2.6);
    pencil('#3c2b21',1.6,x-6,y-1,x,y-2,x+6,y-1);
  }
  poly(shade(skin,1.14),45,49,47,63,38,62);
  poly(shade(skin,.54),47,49,52,63,46,66,39,63,47,62);
  if(beard) poly(shade(hair,.74),30,65,40,69,54,67,66,71,81,52,81,73,61,92,42,92,30,77);
  pencil(shade(skin,.44),2.3,36,74,46,73,57,74);
  pencil(shade(skin,.9),1.6,40,76,51,76);
  if(!hat && !(k.figure==='man' && style===5)){
    poly(hair,24,44,22,25,39,8,69,5,92,17,99,36,86,48,81,60,74,37,60,28,40,37,45,30);
    for(let j=0;j<7;j++)pencil(shade(hair,1.47),2,28+j*3,31-j*2,46+j*3,13,61+j*3,11+j);
    if(long)poly(hair,84,29,97,30,97,71,105,99,85,84,92,59);
  } else if(hat){
    poly(hat,24,32,29,15,51,5,77,6,94,19,98,42,75,39);
    poly(shade(hat,.57),69,6,89,16,98,42,68,35);
    poly(shade(hat,.66),24,30,67,32,78,40,12,39,6,36);
    pencil(shade(hat,1.32),2,27,29,57,30,73,35);
    poly('#dfcda0',42,17,54,17,54,24,42,24);
  }
  g.restore();
  poly(shade(coat,.6),-4,137,6,106,39,89,61,111,85,87,120,105,135,137);
  poly(coat,-2,128,8,107,39,90,54,128);
  poly(shade(coat,1.22),29,94,35,80,62,107,57,123);
  poly(coat,59,112,92,79,97,97,73,128,58,128);
  pencil('#b79c72',2,60,127,63,111,91,84);
  for(const x of [23,100]){
    pencil('#29281e',14,x,98,x-5,128);
    pencil(k.pack??'#706449',9,x-2,98,x-7,128);
    pencil('#b29d76',3,x-9,114,x+2,116);
  }
  return canvasEl;
}
