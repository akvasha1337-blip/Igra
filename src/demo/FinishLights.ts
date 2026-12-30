// The way out: a line of lamps across the mountainside, visible through fog and trees.
import * as THREE from 'three';
import type { Terrain } from '../game/Terrain';

const COUNT = 13;
const GAP = 12;

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  // additive light is brightened by the final gamma step, so fall off steeply or the rim shows as a disc
  for (let i = 0; i <= 10; i++) r.addColorStop(i / 10, `rgba(255,${230 - i * 4},${180 - i * 8},${Math.pow(1 - i / 10, 7)})`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class FinishLights {
  readonly root = new THREE.Group();
  private lamps: { post: THREE.Mesh; glow: THREE.Sprite }[] = [];
  private halo: THREE.Sprite;
  private slot = NaN;
  z = 0;

  constructor() {
    const map = glowTexture();
    const lampMat = new THREE.SpriteMaterial({ map, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const postGeo = new THREE.CylinderGeometry(0.08, 0.12, 5, 5).translate(0, 2.5, 0);
    const postMat = new THREE.MeshLambertMaterial({ color: 0x3a3a3a });
    for (let i = 0; i < COUNT; i++) {
      const post = new THREE.Mesh(postGeo, postMat);
      const glow = new THREE.Sprite(lampMat);
      glow.scale.setScalar(11);
      this.lamps.push({ post, glow });
      this.root.add(post, glow);
    }
    // a wash of light above the ridge, so there is a goal to ride at before the lamps come into view
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map, fog: false, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.halo);
    this.root.visible = false;
  }

  place(z: number) {
    this.z = z;
    this.slot = NaN;
    this.root.visible = true;
  }

  hide() {
    this.root.visible = false;
  }

  update(terrain: Terrain, x: number, y: number, z: number) {
    if (!this.root.visible) return;
    const slot = Math.round(x / GAP);
    if (slot !== this.slot) {
      this.slot = slot;
      this.lamps.forEach(({ post, glow }, i) => {
        const lx = (slot + i - (COUNT - 1) / 2) * GAP + GAP / 2;
        const h = terrain.height(lx, this.z);
        post.position.set(lx, h, this.z);
        glow.position.set(lx, h + 5, this.z);
      });
    }
    // the halo stays inside the camera's far plane and grows as you close in
    const d = Math.max(1, this.z - z);
    const shown = Math.min(d, 180);
    const slope = (terrain.height(x, this.z) - y) / d;
    this.halo.position.set(x, y + slope * shown + 6, z + shown);
    this.halo.scale.setScalar(shown * (0.5 + 0.5 * Math.min(1, 180 / d)));
    this.halo.material.opacity = 0.45 * Math.min(1, d / 120); // hands over to the real lamps up close
  }
}
