# Pre-Optimization State Backup (Before GPU Optimization)

- **백업 일시**: 2026-12-03
- **Git 브랜치 / 기준 커밋**: `main` (`9ab586b Initial commit`)
- **미커밋 변경/추가 파일 (1차 프로파일러 구축 상태)**:
  - Modified: `src/game/CameraController.ts`, `src/game/GameEngine.ts`, `src/game/JellyManager.ts`, `src/game/WorldPhysics.ts`, `src/main.ts`, `src/style.css`, `src/ui/GameUI.ts`
  - Untracked: `src/game/Profiler.ts`

---

## 1. Before Profiler Snapshot (실측)
```markdown
### Profiler Snapshot (2026-12-03 05:21:01)
- **GPU**: ANGLE (Intel, Intel(R) UHD Graphics (0x00009A60) Direct3D11 vs_5_0 ps_5_0, D3D11)
- **FPS / Frame**: 9 FPS (114.50ms) | **GPU Time**: 80.55ms
- **CPU Breakdown**: World 0.00ms, Jelly 0.20ms, Player 0.10ms, Render 1.30ms, UI 0.00ms
- **Draw Calls / Tris**: 66 calls / 70,708 tris
- **Culling**: 20/500 meshes rendered (Frustum culled 421, Distance culled 59; Jelly 5/64)
- **Estimated VRAM**: 182.4MB (Tex 127.7MB, Geo 31.7MB, RT 23.0MB)
```

---

## 2. 변경 전(Before) 렌더링·UI 설정 백업
- **`src/style.css`**:
  - `.hud-card`: `background: rgba(45, 22, 12, 0.82);`, `backdrop-filter: blur(6px);`
  - `.modal-overlay`: `background: rgba(16, 8, 5, 0.72);`, `backdrop-filter: blur(4px);`
- **`src/game/GameEngine.ts`**:
  - `new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })`
  - `setPixelRatio(Math.min(window.devicePixelRatio, 1.25))` (고정 최대 해상도 캡 없음 → `RT 23.0MB`)
  - `shadowMap.enabled = true`, `shadowMap.type = THREE.PCFShadowMap`, `dir.castShadow = true`, `dir.shadow.mapSize.set(1024, 1024)`
  - `toneMapping = THREE.ACESFilmicToneMapping`, `toneMappingExposure = 1.08`
- **`src/game/Player.ts`**:
  - 플레이어 메시에 `castShadow = true`, `receiveShadow = true` (별도 Blob Shadow 없음)
- **`src/game/AssetLoader.ts`**:
  - `cookie_normal`, `map_objects_normal`, `pudding_normal`, `scale_normal`, `machine_normal` 등 NormalMap 5종 추가 로드 (`Tex VRAM 127.7MB`)
- **`src/game/WorldBuilder.ts`**:
  - `cookieMat`, `mapObjMat`, `scaleMat`, `machineMat`, `mnmMat`, `arrowMat`, `candy` 재질이 `MeshStandardMaterial` + `normalMap` 사용
  - `scaleGroup`, `machine`, `milk`, `pSize.y >= 6` 대형 프롭이 `castShadow = true`

---

## 3. 복구 방법 (필요 시)
- `9ab586b` 커밋 이후 변경 사항을 되돌리려면 GitHub Desktop 또는 `git checkout -- <파일>`로 개별 파일을 복구할 수 있습니다.
