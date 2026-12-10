// Gritty retro look: render the 3D scene at a low internal resolution, then upscale with hard
// pixels, posterised colour, ordered (Bayer) dithering, crushed blacks and a vignette.
import * as THREE from 'three';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = `
precision highp float;
uniform sampler2D tDiffuse; uniform vec2 res; uniform float levels; uniform float tension; uniform float time;
varying vec2 vUv;
float bayer(vec2 p){
  int x = int(mod(p.x, 4.0)); int y = int(mod(p.y, 4.0));
  int i = x + y * 4;
  float m[16]; m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
  for (int k = 0; k < 16; k++) if (k == i) return m[k] / 16.0 - 0.5;
  return 0.0;
}
void main(){
  vec2 uv = vUv;
  // creature close: the image wobbles
  uv.x += sin(uv.y * 40.0 + time * 6.0) * 0.0015 * tension;
  vec3 c = texture2D(tDiffuse, uv).rgb;
  c = pow(max(c, 0.0), vec3(1.0 / 2.2)); // linear -> sRGB (ShaderMaterial skips the output transform)
  c = pow(c, vec3(1.15)); // crush shadows a little
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 0.85 - tension * 0.35); // drain colour as it gets close
  c.r += tension * 0.06 * l;
  vec2 px = floor(vUv * res);
  c += bayer(px) / levels;
  c = floor(c * levels + 0.5) / levels;
  vec2 d = vUv - 0.5;
  c *= 1.0 - dot(d, d) * (1.3 + tension * 1.4);
  gl_FragColor = vec4(c, 1.0);
}`;

export class Retro {
  enabled = true;
  pixelHeight = 300;
  tension = 0;
  private rt: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private mat: THREE.ShaderMaterial;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.rt = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { tDiffuse: { value: this.rt.texture }, res: { value: new THREE.Vector2() }, levels: { value: 14 }, tension: { value: 0 }, time: { value: 0 } },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  resize(w: number, h: number) {
    const ph = Math.min(this.pixelHeight, h);
    const pw = Math.round((w / h) * ph);
    this.rt.setSize(pw, ph);
    this.mat.uniforms.res.value.set(pw, ph);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, time: number) {
    if (!this.enabled) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }
    this.renderer.setRenderTarget(this.rt);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.mat.uniforms.tension.value = this.tension;
    this.mat.uniforms.time.value = time;
    this.renderer.render(this.scene, this.cam);
  }
}
