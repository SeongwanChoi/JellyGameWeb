# Stage 3. Intel UHD GPU 셰이더 · 그림자 · VRAM · 블러 컴포지터 최적화 (Three.js)

- **적용 시기 / 기준**: 2026-12-03 ([DEVLOG.md](file:///d:/Git/JellyGameWeb/DEVLOG.md), [optimization_diagram.html](file:///d:/Git/JellyGameWeb/docs/optimization_diagram.html))
- **목표**: Stage 2에서 규명한 **`80.55ms` GPU 병목**과 **`~32.35ms` CSS 블러 손실**을 제거해 60fps GPU 예산(`16.67ms`) 이내로 진입

---

## 1. 어떤 문제가 있었나?

Stage 2 프로파일러 실측으로 드러난 4대 병목:
1. **CSS `backdrop-filter: blur()` 컴포지터 손실 (`~32.35ms`)**: `.hud-card`(`blur(6px)`), `.modal-overlay`(`blur(4px)`)가 WebGL 캔버스 위에서 매 프레임 전체 영역 블러 합성을 유발.
2. **프레임 버퍼·MSAA 필레이트 과부하 (`RT 23.0MB`)**: `antialias: true`(MSAA 4x) + 고해상도 DPR(`1.25`) 렌더타겟으로 내장 GPU 메모리 대역폭 포화.
3. **실시간 `1024×1024 PCFShadowMap` 2-Pass 렌더링 + `ACESFilmicToneMapping`**: 씬 전체를 그림자 맵 + 메인 패스로 2회 그리며 `66 Draw Calls / 70,708 Tris` 발생.
4. **무거운 PBR 재질과 2K 노말맵 5장 (`Tex VRAM 127.7MB`)**: `cookie`, `map_objects`, `scale`, `machine`, `pudding`의 2K 노말맵과 `MeshStandardMaterial` 프래그먼트 연산이 픽셀당 셰이더 비용을 급증시킴.

---

## 2. 어떻게 수정했나?

| 파일(당시 구조) | 변경 내용 |
|---|---|
| `src/style.css` | `.hud-card`, `.modal-overlay`의 `backdrop-filter: blur(...)` 제거, 불투명도 상향(`0.90` / `0.82`)으로 가독성 유지 |
| `src/game/GameEngine.ts` | • `antialias: false` (MSAA OFF)<br>• `pixelRatio = 1` + 내부 렌더 해상도 **최대 `1280×720` 캡핑(`applyRenderSize`)**<br>• `toneMapping = THREE.NoToneMapping`<br>• 기본 실시간 그림자 패스 `shadowMap.enabled = false` (프로파일러 `Shadow: ON` A/B 비교용 유지) |
| `src/game/Player.ts` | 플레이어 `SkinnedMesh` 실시간 `castShadow`/`receiveShadow` 제거 → **절차적 64×64 방사형 그라데이션 Blob Shadow(`CircleGeometry`)**로 대체(점프 높이에 따라 크기·투명도 연동) |
| `src/game/AssetLoader.ts` | 2K 노말맵 5종(`cookie_normal`, `map_objects_normal`, `scale_normal`, `machine_normal`, `pudding_normal`) 로딩 제거 |
| `src/game/WorldBuilder.ts` | 월드 주요 재질 7종을 `MeshStandardMaterial`(노말맵 포함) → **경량 `MeshLambertMaterial`**(Albedo 전용)로 전환 |

---

## 3. 얼마나 줄어들었나? (Before → After 실측)

- **측정 환경**: `ANGLE (Intel, Intel(R) UHD Graphics (0x00009A60) Direct3D11 vs_5_0 ps_5_0, D3D11)` / `http://localhost:5173/`

| 지표 | Before (Stage 2) | After (Stage 3) | 감소량 / 개선율 |
|---|---|---|---|
| **GPU Render Time** | `80.55ms` | **`13.10ms`** | **`-67.45ms` (-83.7%, 6.1배 단축)** |
| **Draw Calls** | `66 calls` | **`13 calls`** | **`-53 calls` (-80.3%)** |
| **Rendered Triangles** | `70,708 tris` | **`26,106 tris`** | **`-44,602 tris` (-63.1%)** |
| **추정 총 VRAM** | `182.4MB` | **`106.1MB`** | **`-76.3MB` (-41.8%)** |
| └─ Texture VRAM | `127.7MB` | **`69.2MB`** | **`-58.5MB` (-45.8%)** |
| └─ RenderTarget VRAM | `23.0MB` | **`5.2MB`** | **`-17.8MB` (-77.4%)** |
| └─ Geometry VRAM | `31.7MB` | `31.7MB` | 유지 |
| **메시 컬링 비율** | `96%` (`20/500`) | **`97%` (`13/502`)** | Frustum 432 + 거리 57, Jelly `8/65` |
| **Frame Time / FPS** | `114.50ms` (`9 FPS`) | **`63.10ms` (`16 FPS`)** | GPU+CPU 합계 `15.80ms`로 **60fps 예산(16.67ms) 내 진입** *(테스트 브라우저 D3D11 rAF 대기 `~47ms` 잔존)* |
