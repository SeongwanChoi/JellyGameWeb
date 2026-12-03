import * as THREE from 'three';

export class CameraController {
  readonly camera: THREE.OrthographicCamera;

  private offset = new THREE.Vector3(0, 60, -68.9);
  private yawDeg = 135;
  private smoothTime = 0.25;
  private velocity = new THREE.Vector3();

  readonly baseOrthoSize = 9;
  private currentOrthoSize = 9;
  private targetOrthoSize = 9;
  private zoomTween: {
    start: number;
    target: number;
    elapsed: number;
    duration: number;
  } | null = null;
  private zoomQueue: Array<{ delta: number; duration: number }> = [];

  private camForward = new THREE.Vector3();
  private camRight = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.OrthographicCamera(
      -this.baseOrthoSize * aspect,
      this.baseOrthoSize * aspect,
      this.baseOrthoSize,
      -this.baseOrthoSize,
      0.1,
      1000
    );
    this.updateAspect(aspect);
  }

  updateAspect(aspect: number): void {
    const h = this.currentOrthoSize;
    this.camera.left = -h * aspect;
    this.camera.right = h * aspect;
    this.camera.top = h;
    this.camera.bottom = -h;
    this.camera.updateProjectionMatrix();
  }

  getCurrentOrthoSize(): number {
    return this.currentOrthoSize;
  }

  snapToTarget(targetPos: THREE.Vector3): void {
    const rot = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      THREE.MathUtils.degToRad(this.yawDeg)
    );
    const rotatedOffset = this.offset.clone().applyQuaternion(rot);
    this.camera.position.copy(targetPos).add(rotatedOffset);
    this.camera.lookAt(targetPos);
    this.velocity.set(0, 0, 0);
  }

  resetZoom(): void {
    this.zoomQueue = [];
    this.zoomTween = null;
    this.currentOrthoSize = this.baseOrthoSize;
    this.targetOrthoSize = this.baseOrthoSize;
  }

  queueScaleZoom(deltaSize: number, duration: number): void {
    this.zoomQueue.push({ delta: deltaSize, duration });
  }

  setImmediateZoomToLevel(level: number, stepSize = 7, duration = 1.0): void {
    this.zoomQueue = [];
    const target = this.baseOrthoSize + (level - 1) * stepSize;
    this.zoomTween = {
      start: this.currentOrthoSize,
      target,
      elapsed: 0,
      duration,
    };
    this.targetOrthoSize = target;
  }

  triggerGameFailZoom(): void {
    this.zoomQueue = [];
    this.zoomTween = {
      start: this.currentOrthoSize,
      target: Math.max(4.5, this.currentOrthoSize * 0.5),
      elapsed: 0,
      duration: 0.5,
    };
  }

  getPlanarBasis(): { forward: THREE.Vector3; right: THREE.Vector3 } {
    this.camera.getWorldDirection(this.camForward);
    this.camForward.y = 0;
    if (this.camForward.lengthSq() < 1e-5) this.camForward.set(0, 0, 1);
    this.camForward.normalize();
    this.camRight.crossVectors(this.camForward, new THREE.Vector3(0, 1, 0)).normalize();
    return { forward: this.camForward, right: this.camRight };
  }

  update(targetPos: THREE.Vector3, unscaledDt: number, aspect: number): void {
    // 1. Follow target smoothly (Unity SmoothDamp equivalent)
    const rot = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      THREE.MathUtils.degToRad(this.yawDeg)
    );
    const desired = targetPos.clone().add(this.offset.clone().applyQuaternion(rot));
    const lerpAlpha = 1 - Math.exp(-unscaledDt / Math.max(0.02, this.smoothTime * 0.5));
    this.camera.position.lerp(desired, lerpAlpha);
    const lookPoint = this.camera.position.clone().sub(this.offset.clone().applyQuaternion(rot));
    this.camera.lookAt(lookPoint);

    // 2. Process queued orthographic zoom
    if (!this.zoomTween && this.zoomQueue.length > 0) {
      const next = this.zoomQueue.shift()!;
      this.targetOrthoSize = Math.max(4.5, this.currentOrthoSize + next.delta);
      this.zoomTween = {
        start: this.currentOrthoSize,
        target: this.targetOrthoSize,
        elapsed: 0,
        duration: next.duration,
      };
    }

    if (this.zoomTween) {
      this.zoomTween.elapsed += unscaledDt;
      const t = Math.min(1, this.zoomTween.elapsed / Math.max(0.01, this.zoomTween.duration));
      this.currentOrthoSize = THREE.MathUtils.lerp(this.zoomTween.start, this.zoomTween.target, t);
      if (t >= 1) {
        this.currentOrthoSize = this.zoomTween.target;
        this.zoomTween = null;
      }
    }

    this.updateAspect(aspect);
  }
}
