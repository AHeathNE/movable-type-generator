// A single sort in 3D. Drag to turn, scroll to zoom.
import * as THREE from '../vendor/three/three.module.js';
import { OrbitControls } from '../vendor/three/OrbitControls.js';

export function createView(container) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    container.textContent = '3D preview needs WebGL, which is not available. Downloads still work.';
    return { show() {}, clear() {} };
  }
  renderer.setPixelRatio(window.devicePixelRatio);
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 2000);
  camera.up.set(0, 0, 1);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-40, -30, 80);
  scene.add(sun);

  const material = new THREE.MeshStandardMaterial({ color: 0x9a9da3, roughness: 0.7, flatShading: true });
  const controls = new OrbitControls(camera, renderer.domElement);
  const render = () => renderer.render(scene, camera);
  controls.addEventListener('change', render);

  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    render();
  }).observe(container);

  let mesh = null;
  let framed = '';
  const clear = () => {
    if (mesh) {
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh = null;
    }
    render();
  };

  return {
    clear,
    show(positions, name) {
      clear();
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      mesh = new THREE.Mesh(geometry, material);
      scene.add(mesh);
      // keep the viewer's angle while the same sort is being adjusted
      if (framed !== name) {
        const centre = geometry.boundingBox.getCenter(new THREE.Vector3());
        const size = geometry.boundingBox.getSize(new THREE.Vector3()).length();
        controls.target.copy(centre);
        camera.position.set(centre.x - size * 0.7, centre.y - size * 1.7, centre.z + size * 1.5);
        controls.update();
        framed = name;
      }
      render();
    },
  };
}
