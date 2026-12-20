// Upload straight-alpha PNGs as premultiplied textures before linear filtering.
export function renderDimensions(cssWidth, cssHeight, dpr = 1, scale = 1, limit = 4096) {
  const ratio = Math.max(1, Math.min(3, (Number(dpr) || 1) * Math.max(1, Math.min(2, Number(scale) || 1))));
  const targetWidth = Math.max(1, Math.round(cssWidth * ratio)), targetHeight = Math.max(1, Math.round(cssHeight * ratio));
  const factor = Math.min(1, limit / targetWidth, limit / targetHeight, Math.sqrt(8388608 / (targetWidth * targetHeight)));
  return { width: Math.max(1, Math.floor(targetWidth * factor)), height: Math.max(1, Math.floor(targetHeight * factor)) };
}
// The shader, blending and transparent browser compositor must use the same convention.
export function createAtlasManager(spine, gl) {
  class PremultipliedTexture extends spine.webgl.GLTexture {
    update(useMipMaps) {
      const previous = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      try { super.update(useMipMaps); }
      finally { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, previous); }
    }
  }
  const manager = new spine.webgl.AssetManager(gl);
  manager.textureLoader = image => new PremultipliedTexture(gl, image);
  return manager;
}

export function stabilizeClothing(skeleton, character) {
  if (character !== 'plana') return;
  // Idle_01 crossfades these decorative overlays every half-second. Keep the
  // original opaque skirt underneath, without changing its mesh or bone motion.
  for (const name of ['Skirt_Pattern_01', 'Skirt_Pattern_02']) {
    const slot = skeleton.findSlot(name);
    if (slot) slot.color.a = 0;
  }
}
