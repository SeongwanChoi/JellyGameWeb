# Stage 2. 실시간 GPU/CPU 프로파일러 구축 및 카메라 연동 동적 컬링 (Three.js)

- **적용 시기 / 기준**: 2026-12-03 ([state_backup_before_gpu_opt.md](file:///d:/Git/JellyGameWeb/docs/state_backup_before_gpu_opt.md), [DEVLOG.md](file:///d:/Git/JellyGameWeb/DEVLOG.md))
- **목표**: CPU `1.60ms` 달성 이후에도 프레임이 `9 FPS`에 묶인 정확한 병목 지점 규명 및 줌 변화에 따른 동적 컬링 개선

---

## 1. 어떤 문제가 있었나?

1. **원인 불명의 프레임 정체 (`9 FPS`, `114.50ms`)**
   - Stage 1 이후 CPU Work는 `1.60ms`로 매우 낮았지만 실제 화면 프레임 시간은 `114.50ms`에 달해, **GPU 셰이더/필레이트**와 **브라우저 CSS 컴포지터** 중 어디에서 `~112ms`가 소비되는지 정량 데이터 없이 추정할 수 없었습니다.
2. **고정 거리 컬링과 카메라 줌의 불일치**
   - 플레이어가 성장(Lv.1→Lv.5)하면서 직교 카메라 크기(`orthoSize`)가 확대될 때도 고정 컬링 반경(`110/85/70`)을 그대로 써서 줌아웃 시 화면 가장자리 젤리가 먼저 사라지거나, 반대로 줌인 시 불필요하게 먼 젤리까지 렌더링했습니다.

---

## 2. 어떻게 수정했나?

| 대상 파일(당시 구조) | 변경 내용 |
|---|---|
| `src/game/Profiler.ts` *(신규)* | • `EXT_disjoint_timer_query_webgl2` 기반 **비동기 GPU 타이머 큐** (`beginGpuQuery` / `endGpuQuery` / `pollGpuQueries()`)<br>• **180프레임 스택 그래프** (World / Jelly / Player / Render / UI / GPU 분리)<br>• **4Hz Frustum Audit** (`runCullingAudit()`) 및 **1Hz 추정 VRAM 계측** (`runVramEstimate()`)<br>• **`Frustum` / `DistCull` / `Shadow` 실시간 A/B 토글** 및 Markdown 스냅샷 내보내기 |
| `src/game/CameraController.ts` | `getCurrentOrthoSize()` getter 추가 |
| `src/game/JellyManager.ts` | 카메라 `orthoSize`에 비례한 **동적 컬링 반경** 적용(하한선 `55 / 45 / 40`) |
| `src/game/WorldPhysics.ts` | `resetFrameStats()` 및 `sampleGround()` 프레임당 Raycast 횟수 실시간 계측 추가 |
| `src/main.ts`, `src/ui/GameUI.ts` | 프로파일러 HUD 버튼(`#btn-hud-profiler`) 및 `F3` 단축키 연결 |

---

## 3. 무엇을 규명했고 얼마나 개선됐나? (Before 프로파일러 실측)

Stage 2 프로파일러를 통해 **Intel UHD 60fps 미달(`9 FPS / 114.50ms`)의 정확한 시간 분해**를 확보했습니다.

```text
전체 프레임 시간 114.50ms (9 FPS)
 ├─ CPU Work                 :   1.60ms ( 1.4%)  ─ World 0.00 / Jelly 0.20 / Player 0.10 / Render 1.30 / UI 0.00
 ├─ WebGL GPU Render Time    :  80.55ms (70.3%)  ─ 66 Draw Calls / 70,708 Tris / RT 23.0MB / 1024PCF Shadow
 └─ 브라우저 CSS 컴포지터 손실 : ~32.35ms (28.3%) ─ HUD/모달 backdrop-filter: blur 매 프레임 블러 합성
```

- **추정 VRAM 실측 (Before)**: 총 **`182.4MB`** = Texture `127.7MB` + Geometry `31.7MB` + RenderTarget `23.0MB`
- **컬링 감사 실측**: `20 / 500` 메시 렌더링 (**96% 컬링**, Frustum 421 + Distance 59, Jelly `5/64`)
- **핵심 성과**: "CPU가 아니라 **GPU 필레이트(`80.55ms`) + CSS 블러(`~32.35ms`) = 총 `~113ms`**가 병목"임을 수치로 확정해 Stage 3 집중 최적화를 가능하게 했습니다.
