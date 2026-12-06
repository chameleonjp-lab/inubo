import * as THREE from 'three';
import { DOGS } from '../content/dogs';
import { createRig } from '../view/models';

type DogId = keyof typeof DOGS;
const portraits = new Map<DogId, HTMLCanvasElement>();

/** Same geometry, proportions and materials as the selected playable dog, without the rider. */
export function renderResultDogPortrait(dogId: DogId): HTMLCanvasElement | null {
  const cached = portraits.get(dogId);
  if (cached) return cached;
  const output = document.createElement('canvas');
  output.width = 480;
  output.height = 312;
  const ctx = output.getContext('2d');
  if (!ctx) return null;
  let renderer: THREE.WebGLRenderer | undefined;
  let rig: ReturnType<typeof createRig> | undefined;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(output.width, output.height);
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    rig = createRig(DOGS[dogId].look, '#fff', '#fff');
    scene.add(rig.root);
    rig.rider.visible = false;
    scene.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(rig.dog);
    const target = bounds.getCenter(new THREE.Vector3());
    const span = bounds.getSize(new THREE.Vector3()).length();
    const halfH = span * .44;
    const halfW = halfH * output.width / output.height;
    const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, .01, span * 12);
    camera.position.copy(target).add(new THREE.Vector3(.57, .35, 1.0).multiplyScalar(span * 2.8));
    camera.lookAt(target);
    scene.add(new THREE.HemisphereLight('#fff7ea', '#776b79', 2));
    const key = new THREE.DirectionalLight('#fff4e5', 2.3);
    key.position.set(2, 5, 4);
    scene.add(key);
    renderer.render(scene, camera);
    ctx.drawImage(renderer.domElement, 0, 0);
    portraits.set(dogId, output);
    return output;
  } catch {
    // The score must remain shareable if portrait rendering is unavailable.
    return null;
  } finally {
    rig?.root.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    rig?.materials.forEach(material => material.dispose());
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
}
