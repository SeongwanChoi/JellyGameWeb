# Stage 5. WebGL2 그림자 패스 통합 · UI Scissor 클리핑 · 컨텍스트 폴백 최적화

- **적용 시기**: 2026-12-06 (2차 브라우저 플레이 테스트 분석 직후 적용 → 3차 브라우저 테스트로 검증 완료)
- **목표**: 이동/점프 시 `10 FPS` 급락을 유발한 **프레임당 1,280+ 그림자 드로우콜 제거**, UI 여백 누출 차단, 사용자 Chrome 환경 WebGL2 컨텍스트 호환성 확보

---

## 1. 어떤 문제가 있었나? (2차 브라우저 테스트 실측)

1. **그림자 드로우콜 폭증 (`Shadow: 1,257 ~ 1,283` / frame → `10 FPS`)**
   - [WebGLRenderer.ts](file:///d:/Git/JellyGameWeb/src/engine/WebGLRenderer.ts)가 원본 C++ 구조를 그대로 따라 **메인 카메라(4캐스케이드) + 256×256 미니맵 카메라(4캐스케이드) = 매 프레임 총 8회 그림자 패스**를 실행했습니다.
   - 게다가 직교(`orthographic`) 메인 카메라의 먼 캐스케이드가 `shadowDistance(300.2m)` 전체를 넓게 잡으면서 프러스텀 컬링을 통과한 약 150개 이상의 메시가 8번 중복 드로우되어 GPU에 **1,257~1,283회 Shadow Draw Call**이 몰렸습니다.
2. **프롤로그 1 진입 시 상단 레터박스 압정 돌출**
   - 메뉴 카드(`StartBtn`) 호버 확대 상태에서 프롤로그 1로 넘어가면 카드 위 빨간 압정이 16:9 뷰포트 바깥 검은 여백으로 삐져나왔습니다.
3. **일부 사용자 Chrome에서 `WebGL2 context could not be created` 발생**
   - `getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance', premultipliedAlpha: false })` 단일 조합만 시도해, 드라이버/듀얼 GPU 전환 정책에 걸리는 Chrome 환경에서 즉시 실패하고 원인 진단 메시지 없이 멈췄습니다.
4. **설정(`Settings`) 화면 `Escape` 키 불안정**
   - 브라우저 기본 `Escape` 동작이 가로채지지 않아 재입력 시 닫히지 않는 현상이 2차 테스트에서 관찰되었습니다.

---

## 2. 어떻게 수정했나?

| 수정 항목 | 파일 및 변경 내용 |
|---|---|
| **미니맵 그림자 패스 및 PCF 샘플링 제거** | [WebGLRenderer.ts](file:///d:/Git/JellyGameWeb/src/engine/WebGLRenderer.ts): `miniCam` 렌더링 전 `renderShadows()` 호출을 제거하고 `renderCamera(..., skipShadows = true)`를 전달해 프래그먼트 셰이더의 9-tap PCF 그림자 연산까지 생략 |
| **직교 카메라 단일 그림자 캐스케이드 통합** | [WebGLRenderer.ts](file:///d:/Git/JellyGameWeb/src/engine/WebGLRenderer.ts): `camera.orthographic`일 때 4분할 대신 **플레이어(`frame.player`) 중심의 단일 타이트 프러스텀 + 2048×2048 전체 해상도 1패스**만 렌더링(원근 모드 `F6`에서는 기존 4캐스케이드 유지) |
| **16:9 UI `gl.scissor` 클리핑** | [WebGLRenderer.ts](file:///d:/Git/JellyGameWeb/src/engine/WebGLRenderer.ts): `drawSprites()` 실행 시 `canvasViewportFit(width, height)` 영역으로 `gl.SCISSOR_TEST` 적용 후 해제 |
| **WebGL2 컨텍스트 3단계 폴백 & 진단** | [WebGLRenderer.ts](file:///d:/Git/JellyGameWeb/src/engine/WebGLRenderer.ts), [main.ts](file:///d:/Git/JellyGameWeb/src/main.ts): 컨텍스트 생성 전 캔버스 리사이즈 선실행, `webglcontextcreationerror` 리스너로 원인 수집, `{ alpha: false, antialias: false }` → 기본 `getContext('webgl2')` → `{ failIfMajorPerformanceCaveat: false }` 순차 재시도 |
| **`Escape` 기본 동작 차단** | [main.ts](file:///d:/Git/JellyGameWeb/src/main.ts): `keydown`에서 `e.code === 'Escape'`에도 `e.preventDefault()` 추가 |

---

## 3. 얼마나 줄어들었나? (2차 → 3차 브라우저 테스트 비교)

| 측정 항목 (`F3` 성능 HUD 실측) | Stage 4 (2차 테스트) | Stage 5 (3차 테스트) | 변화량 / 효과 |
|---|---|---|---|
| **Shadow Draw Calls / frame** | `1,257 ~ 1,283` | **`58 ~ 71`** | **약 `-1,200`콜 (`-94.5%` 감소)** |
| **그림자 패스 수 / frame** | `8` passes (메인 4 + 미니맵 4) | **`1` pass** (직교 메인 1) | **`-87.5%`** |
| **이동·점프 중 FPS** | `10 FPS` | **`41 ~ 46 FPS`** (정지 시 `60 FPS`) | **4.1× ~ 4.6× 향상** |
| **Main / Map Draw Calls** | `12~13` / `71~80` | `11~14` / `84~152` | 바닥·젤리 cast shadow 품질 유지 |
| **프롤로그 1 압정 돌출** | 상단 여백으로 돌출됨 | **완전 차단 (`gl.scissor`)** | 시각 결함 해소 |
| **설정 창 `Escape` 토글** | 열기만 되고 재입력 시 미닫힘 | **열기/닫기 모두 정상** | UI 조작 정상화 |
| **에러 (콘솔/WebGL/네트워크)** | `0` | **`0`** | `HDR RGBA16F` 안정 동작 |
