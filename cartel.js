import qrcode from "./qr-code.js";

// Todo se genera en el navegador. La dirección coincide con Abrir tienda.
export function storeCode(url) {
  const code = qrcode(0,"Q");
  code.addData(url,"Byte");
  code.make();
  return code;
}

function imageCanvas(width,height) {
  const c = document.createElement("canvas");
  c.width=width; c.height=height;
  const ctx=c.getContext("2d");
  if (!ctx) throw Error("No hay memoria para preparar la imagen. Volvé a intentarlo.");
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,width,height);
  return ctx;
}

// Cuatro módulos blancos en cada borde. Todo el patrón se alinea a píxeles
// enteros y se dibuja en negro, sin tapar módulos con la marca del comercio.
function bars(code, draw) {
  const n=code.getModuleCount();
  for(let y=0;y<n;y++) {
    for(let x=0;x<n;){
      if(!code.isDark(y,x)){x++;continue;}
      const start=x++;
      while(x<n && code.isDark(y,x))x++;
      draw(start+4,y+4,x-start);
    }
  }
}

export function qrImage(code, scale=26) {
  const n=(code.getModuleCount()+8)*scale;
  const ctx=imageCanvas(n,n);
  ctx.fillStyle="#000";
  bars(code,(x,y,len)=>ctx.fillRect(x*scale,y*scale,len*scale,scale));
  return ctx.canvas;
}

function fitName(ctx,name,cx,cy,width,height) {
  const text=name.trim().replace(/\s+/g," ");
  const words=text.split(" ");
  for(let size=142;size>=32;size-=2) {
    ctx.font="bold "+size+"px Georgia, 'Times New Roman', serif";
    const fits=t=>ctx.measureText(t).width<=width;
    const lines=[];
    let line="";
    for (const word of words) {
      if (line && !fits(line+" "+word)) {lines.push(line);line="";}
      if (line) line+=" ";
      for (const char of word) {
        if(!fits(line+char)){lines.push(line);line="";}
        line+=char;
      }
    }
    if(line)lines.push(line);
    const step=size*1.12;
    if(lines.length*step>height && size>32)continue;
    const dy=Math.min(step,height/lines.length);
    lines.forEach((row,i)=>ctx.fillText(row,cx,cy+(i-(lines.length-1)/2)*dy,width));
    return;
  }
}

// Vista y archivo usan la misma composición sobre una hoja A5 o A4.
export function poster(code, name, logo, color, paper="A5") {
  const large=paper==="A4";
  const w=large?2480:1748, h=large?3508:2480;
  const ctx=imageCanvas(w,h);
  ctx.save();
  ctx.scale(w/1748,h/2480);
  const accent=/^#[0-9a-f]{6}$/i.test(color)?color:"#087f72";
  const ink="#14272b";
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  ctx.strokeStyle=accent;
  ctx.fillStyle=accent;
  ctx.lineWidth=5;
  const cx=874;
  function ornament(y) {
    for(const sign of [-1,1]) {
      ctx.fillRect(cx+sign*73,y-2,sign*252,4);
      ctx.beginPath(); ctx.arc(cx+sign*46,y,6,0,Math.PI*2);ctx.fill();
    }
    ctx.beginPath();ctx.moveTo(cx,y-24);ctx.lineTo(cx+15,y);
    ctx.lineTo(cx,y+24);ctx.lineTo(cx-15,y);ctx.closePath();ctx.fill();
  }
  // Los adornos se mantienen fuera del área de lectura.
  for (const sy of [-1,1]) for(const sx of [-1,1]) {
    ctx.save();
    ctx.translate(sx===1?87:1661,sy===1?87:2393);
    ctx.scale(sx,sy);
    ctx.beginPath();ctx.moveTo(0,210);ctx.lineTo(0,40);
    ctx.quadraticCurveTo(0,0,40,0);ctx.lineTo(210,0);ctx.stroke();
    ctx.restore();
  }
  if(logo) {
    const scale=Math.min(1120/logo.naturalWidth,292/logo.naturalHeight);
    const lw=scale*logo.naturalWidth,lh=scale*logo.naturalHeight;
    ctx.drawImage(logo,cx-lw/2,268-lh/2,lw,lh);
  } else ornament(242);
  ctx.fillStyle=ink;
  fitName(ctx,name,cx,logo?575:482,1430,logo?294:366);
  ctx.font="bold 92px Arial, sans-serif";
  ctx.fillText("Escaneá y conocé",cx,2010,1420);
  ctx.fillText("nuestros productos",cx,2122,1420);
  ctx.fillStyle=accent;
  ornament(2280);
  ctx.restore();
  const n=code.getModuleCount()+8, step=Math.floor(w*.673/n);
  const side=step*n, left=Math.round((w-side)/2), top=Math.round(h*.532-side/2);
  const drawQR=()=>{
    ctx.fillStyle="#000";
    bars(code,(x,y,len)=>ctx.fillRect(left+x*step,top+y*step,len*step,step));
  };
  drawQR();
  return {
    canvas:ctx.canvas,
    pdf(){
      // La imagen de fondo contiene únicamente diseño y texto. En el PDF
      // el QR es vectorial y conserva sus bordes a cualquier tamaño.
      ctx.fillStyle="#fff";
      ctx.fillRect(left,top,side,side);
      try {
        const b64=ctx.canvas.toDataURL("image/jpeg",.96).split(",")[1];
        const image=Uint8Array.from(atob(b64),ch=>ch.charCodeAt(0));
        return makePDF({image,w,h,large,code,left,top,step});
      } finally {drawQR();}
    }
  };
}

function makePDF({image,w,h,large,code,left,top,step}) {
  const pt=mm=>(mm*72/25.4).toFixed(5);
  const pw=pt(large?210:148), ph=pt(large?297:210);
  const encoder=new TextEncoder(), parts=[], offsets=[0];
  let length=0;
  const append=value=>{
    const bytes=typeof value==="string"?encoder.encode(value):value;
    parts.push(bytes);length+=bytes.length;
  };
  const start=num=>{offsets.push(length);append(num+" 0 obj\n");};
  append("%PDF-1.4\n%âãÏÓ\n");
  start(1);append("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  start(2);append("<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n");
  start(3);append(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /BG 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`);
  start(4);append(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`);
  append(image);append("\nendstream\nendobj\n");
  let ops=`q ${pw} 0 0 ${ph} 0 0 cm /BG Do Q\nq ${(pw/w).toFixed(10)} 0 0 ${(ph/h).toFixed(10)} 0 0 cm 0 g\n`;
  bars(code,(x,y,len)=>{ops+=(left+x*step)+" "+(h-top-(y+1)*step)+" "+(len*step)+" "+step+" re\n";});
  ops+="f Q\n";
  start(5);append("<< /Length "+ops.length+" >>\nstream\n"+ops+"endstream\nendobj\n");
  const xref=length;
  append("xref\n0 6\n0000000000 65535 f \n");
  for(const offset of offsets.slice(1)) append(String(offset).padStart(10,"0")+" 00000 n \n");
  append("trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
  return new Blob(parts,{type:"application/pdf"});
}
