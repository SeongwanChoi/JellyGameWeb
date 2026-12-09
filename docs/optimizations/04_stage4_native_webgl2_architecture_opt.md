# Stage 4. 네이티브 WebGL2 포팅 및 아키텍처 · 메모리 · 로딩 최적화

- **적용 시기**: 2026-12-06 (`JellyGame-OpenGL-main.zip`을 웹 WebGL2 환경으로 1:1 포팅하면서 설계·적용)
- **목표**: Three.js/FBX 기반의 맵 위치 오차와 엔진 오버헤드를 제거하고, 708개 원본 에셋·물리·NavMesh·클로스·포스트프로세싱을 웹에서 가볍고 빠르게 구동

---

## 1. 어떤 문제가 있었나?

1. **프레임워크·런타임 파싱 오버헤드**
   - Three.js + `FBXLoader`는 번들 크기가 크고 런타임에 텍스트/바이너리 FBX 노드를 파싱해 지오메트리·재질을 생성해야 했습니다.
   - Unity `.unity` YAML 직접 파싱 방식은 `machine.fbx` 피벗 오프셋, 중첩 프리팹, 좌표계 불일치를 유발했습니다.
2. **원본 1:1 이식 시 예상되는 웹 CPU/메모리/로딩 병목**
   - `play.json` + `presentation.json` 기반 **708개 런타임 파일**(308개 이상 `.jgm` 메시, 79장 UI PNG, 6MB float32 큐브맵, 한글 오디오/텍스처) 로딩 지연 가능성.
   - 물리 콜라이더 **253개(MeshCollider 56,130 삼각형 포함)** + NavMesh **4,195 삼각형** + 플레이어 **정점 클로스(Cloth) 시뮬레이션**의 매 프레임 CPU/GC 부하.
   - `RGBA16F` 렌더타겟과 float32 큐브맵 밉맵이 WebGL2 확장(`OES_texture_float_linear`) 미지원 GPU에서 실패할 위험.
   - 파일명에 `#` 문자가 포함된 `11`개 메시(`*#m_Mesh.jgm`)가 Vite 정적 서버에서 URL 프래그먼트로 처리돼 `index.html`(`0x6f64213c`)을 반환하던 1차 테스트 블로커.

---

## 2. 어떻게 수정했나? (아키텍처 최적화 내역)

| 영역 | 적용된 최적화 기법 | 관련 파일 |
|---|---|---|
| **엔진 교체 & 바이너리 포맷** | Three.js/FBXLoader 제거 → **네이티브 WebGL2 (`#version 300 es`)** + 리틀엔디안 `DataView` 기반 **`JGM1` 바이너리 메시 직독 로더** (stride 48B 인터리브 VBO 직결) | [JgmLoader.ts](file:///d:/Git/JellyGameWeb/src/engine/JgmLoader.ts), [Shaders.ts](file:///d:/Git/JellyGameWeb/src/engine/Shaders.ts) |
| **물리 브로드페이즈** | 253개 콜라이더(56,130 MeshCollider 삼각형 + 133 OBB)를 **8m XZ 공간 해시 그리드**로 색인해 캡슐 주변 셀만 검사 | [PhysicsWorld.ts](file:///d:/Git/JellyGameWeb/src/engine/PhysicsWorld.ts) |
| **NavMesh 경로 탐색** | 9,149 정점(50Hz 반올림 웰딩) + 4,195 삼각형을 **8m 그리드 + MinHeap A\* + Funnel**로 경량화(확장 상한 1,500) | [Navigation.ts](file:///d:/Git/JellyGameWeb/src/engine/Navigation.ts) |
| **프레임당 GC 제로화** | 플레이어 포즈 보간·클로스 변형·노멀 재계산에서 JS 객체 할당 없이 **사전 할당된 `Float32Array` 버퍼 재사용** 및 `gl.bufferSubData` 동적 VBO 부분 업로드 | [Cloth.ts](file:///d:/Git/JellyGameWeb/src/engine/Cloth.ts), [PlayerVisual.ts](file:///d:/Git/JellyGameWeb/src/engine/PlayerVisual.ts) |
| **렌더 컬링 & 정렬** | 바운딩 박스(8코너 클립 공간 비트마스크) 프러스텀 컬링 `visibleInFrustum()` + 불투명 앞→뒤(오버드로우 감소) / 투명 뒤→앞 정렬 | [WebGLRenderer.ts](file:///d:/Git/JellyGameWeb/src/engine/WebGLRenderer.ts) |
| **병렬 프리로드 & 캐싱** | **16-동시성 워커 풀**로 메시·UI 이미지 병렬 로드 및 GPU 텍스처/머티리얼 사전 적재(게임 중 I/O 스터터링 차단) | [ContentLoader.ts](file:///d:/Git/JellyGameWeb/src/engine/ContentLoader.ts), [main.ts](file:///d:/Git/JellyGameWeb/src/main.ts) |
| **GPU 호환성 & 해상도 캡** | • `EXT_color_buffer_float`/`half_float` 감지 후 `RGBA16F` HDR ↔ `RGBA8` LDR 자동 폴백<br>• float32 큐브맵을 **IEEE-754 `HALF_FLOAT`(`Uint16Array`)**로 변환 업로드해 `OES_texture_float_linear` 없이 밉맵 생성<br>• `devicePixelRatio` 최대 **`1.5`** 캡핑 | [WebGLRenderer.ts](file:///d:/Git/JellyGameWeb/src/engine/WebGLRenderer.ts), [main.ts](file:///d:/Git/JellyGameWeb/src/main.ts) |
| **정적 파일명 정규화** | 추출 시 `#` → `__hash__` 치환(`11`개 파일) + `encodeURIComponent` 경로 세그먼트 인코딩으로 한글·공백·특수문자 404/HTML 폴백 제거 | [import-opengl-content.mjs](file:///d:/Git/JellyGameWeb/scripts/import-opengl-content.mjs), [ContentLoader.ts](file:///d:/Git/JellyGameWeb/src/engine/ContentLoader.ts) |

---

## 3. 얼마나 줄어들었고 어떤 문제가 새로 발견됐나?

### 달성 지표 (빌드 및 2차 브라우저 테스트)
- **프로덕션 JS 번들 크기**: **`142.86 ~ 143.86 kB`** (gzip **`47.66 ~ 48.10 kB`**, 빌드 시간 `~790ms`) — 외부 3D 엔진 번들 0KB.
- **에셋 정합성**: 런타임 파일 **708개 중 누락 0개**, `#` 잔존 파일 `0`개, 콘솔/네트워크 실패 **0건**.
- **초기 정지 상태 성능**: `FPS: 60 | HDR RGBA16F | Calls: 13`.

### 2차 테스트에서 발견된 새로운 병목 (→ Stage 5로 이어짐)
- 초기 정지 프레임은 `60 FPS`였으나, 플레이어 이동·점프 중 **`Shadow: 1,257 ~ 1,283` 드로우콜(`Tris: 189,685 ~ 192,921`)**이 터지면서 **`FPS: 10`**으로 급락하는 GPU 그림자 패스 병목이 확인되었습니다.
