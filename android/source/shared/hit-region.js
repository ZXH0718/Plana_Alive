// Read only a tiny patch on pointer-down, never the full frame or a background poll.
export function hitRenderedCharacter(canvas,gl,x,y,padding=8){
  if(!canvas?.clientWidth||!canvas?.clientHeight||!gl)return false;
  const sx=gl.drawingBufferWidth/canvas.clientWidth,sy=gl.drawingBufferHeight/canvas.clientHeight;
  const left=Math.max(0,Math.floor((x-padding)*sx)),right=Math.min(gl.drawingBufferWidth,Math.ceil((x+padding)*sx)+1);
  const bottom=Math.max(0,Math.floor((canvas.clientHeight-y-padding)*sy)),top=Math.min(gl.drawingBufferHeight,Math.ceil((canvas.clientHeight-y+padding)*sy)+1);
  if(right<=left||top<=bottom)return false;
  const pixels=new Uint8Array((right-left)*(top-bottom)*4);
  gl.readPixels(left,bottom,right-left,top-bottom,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  for(let i=3;i<pixels.length;i+=4)if(pixels[i]>=20)return true;
  return false;
}
