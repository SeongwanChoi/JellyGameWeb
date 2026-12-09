# JellyGameWeb 단계별 최적화 기록 인덱스

`JellyGameWeb` 프로젝트에서 **기존 Three.js + FBX 프로토타입(Stage 1~3)**부터 **현재 네이티브 WebGL2 포팅 버전(Stage 4~5)**까지 진행한 모든 최적화 시도, 문제 원인, 수정 내용, 실측 감소량을 단계별로 분리해 정리한 문서 모음입니다.

---

## 단계별 문서 목록

| 단계 | 문서 | 대상 엔진 | 핵심 문제 | 핵심 개선 및 실측 감소량 |
|---|---|---|---|---|
| **Stage 1** | [01_stage1_cpu_spatial_grid_and_culling.md](file:///d:/Git/JellyGameWeb/docs/optimizations/01_stage1_cpu_spatial_grid_and_culling.md) | Three.js | 약 41.9만 삼각형 지형 Raycast, 무제한 거리 젤리 렌더링, 매 프레임 2D 미니맵 재드로우 | 16×16 공간 해시 + 평면 타일 O(1) 조회, 거리 컬링, 12.5Hz 미니맵 스로틀 → **CPU Work `1.60ms` 단축, 메시 `96%` 컬링(`20/500`)** |
| **Stage 2** | [02_stage2_profiler_and_dynamic_culling.md](file:///d:/Git/JellyGameWeb/docs/optimizations/02_stage2_profiler_and_dynamic_culling.md) | Three.js | CPU `1.60ms`에도 Intel UHD에서 **9 FPS(`114.50ms`)** 정체, 고정 컬링 반경이 카메라 줌과 불일치 | `Profiler.ts` (WebGL2 GPU 타이머·4Hz 감사·1Hz VRAM·A/B 토글) + `orthoSize` 연동 동적 컬링 → **GPU `80.55ms`(70%) + 블러 컴포지터 `~32.35ms`(28%) 원인 규명** |
| **Stage 3** | [03_stage3_gpu_shader_and_compositor_opt.md](file:///d:/Git/JellyGameWeb/docs/optimizations/03_stage3_gpu_shader_and_compositor_opt.md) | Three.js | Intel UHD 필레이트 포화(MSAA 4x, 1024 그림자 패스, 2K 노말맵 5종, `MeshStandardMaterial`, CSS 블러) | 블러 제거, MSAA OFF, 720p 캡, Shadow OFF + 64×64 Blob Shadow, Lambert 전환, 노말맵 제거 → **GPU `80.55 → 13.10ms (-83.7%)`, Draw `66 → 13 (-80.3%)`, Tris `70.7k → 26.1k (-63.1%)`, VRAM `182.4 → 106.1MB (-41.8%)`** |
| **Stage 4** | [04_stage4_native_webgl2_architecture_opt.md](file:///d:/Git/JellyGameWeb/docs/optimizations/04_stage4_native_webgl2_architecture_opt.md) | WebGL2 | Three.js/FBX 런타임 파싱 오버헤드·오브젝트 배치 오차, 708개 에셋·56,130 물리 삼각형·4,195 NavMesh·정점 클로스 부하 | 네이티브 WebGL2 + 바이너리 `JGM1`, 8m XZ 공간 해시, 무할당 `Float32Array` 버퍼, 16-동시성 프리로더, HDR/LDR 자동 적응, DPR 1.5 캡 → **JS 번들 `143.86 kB` (gzip `48.10 kB`), 708에셋 0에러, 정지 시 `60 FPS`** |
| **Stage 5** | [05_stage5_webgl2_shadow_and_ui_pass_opt.md](file:///d:/Git/JellyGameWeb/docs/optimizations/05_stage5_webgl2_shadow_and_ui_pass_opt.md) | WebGL2 | 프레임당 8회 그림자 패스(**`Shadow: 1,257~1,283`콜**)로 이동 시 **`10 FPS`** 급락, 프롤로그 상단 압정 누출, Chrome WebGL2 컨텍스트 생성 실패 | 미니맵 그림자 패스/PCF 생략 + 직교 카메라 단일 `2048×2048` 캐스케이드 통합, `gl.scissor` 16:9 클리핑, WebGL2 폴백 3단계 → **Shadow Calls `1,257~1,283 → 58~71 (-94.5%)`, 이동 중 `10 → 41~46 FPS` 회복** |

---

## 참고 원본 문서
- [DEVLOG.md](file:///d:/Git/JellyGameWeb/DEVLOG.md)
- [state_backup_before_gpu_opt.md](file:///d:/Git/JellyGameWeb/docs/state_backup_before_gpu_opt.md)
- [optimization_diagram.html](file:///d:/Git/JellyGameWeb/docs/optimization_diagram.html)
