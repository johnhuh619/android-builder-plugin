# Phase 3A 성능 인지 부채 기록

작성일: 2026-07-14

## 반영한 변경

Phase 3A는 기존 도구 38개를 유지한 채, 타입이 있는 성능 도메인과 MCP 도구
6개(총 44개)를 추가한다. 도구는 읽기 전용 점검, 설정 계획/적용, 세션 실행,
시간이 제한된 Perfetto 캡처, baseline 갱신 검토를 제공한다. 도메인은 버전이
있는 설정, 물리 기기 정책, 호환 가능한 상대 baseline 비교, 엄격한 Gradle 설정
인식, 외부 세션 산출물, 비밀값을 가린 명령 증거, 그리고 다섯 종결 상태를
검증한다.

생성되는 benchmark 모듈에는 AGP 9 namespace/compile SDK 형태와, 검토된
시나리오 asset으로 동작하는 Java Macrobenchmark·Baseline Profile·UI Automator
harness가 포함된다. 시나리오 ID는 instrumentation 인자로 명시 전달되므로,
세션이 첫 번째 시나리오를 조용히 대신 측정하지 않는다. Macrobenchmark 작업은
Macrobenchmark rule만, Baseline Profile 작업은 Baseline Profile rule만 활성화한다.
세션은 배타적인 외부 디렉터리에 summary와 manifest를 남기며, 성공 출력도 실패
출력과 동일한 수준으로 마스킹한다.

## 의사결정 표

| 결정 | 검토한 대안 | 선택 및 이유 | 결과 |
| --- | --- | --- | --- |
| 기존 파일 설정 변경 | 경로 검사 후 rename/unlink, 광범위한 Gradle 재작성 | 정확한 `manual_required` 미리보기 반환 | Node/POSIX는 inode 조건부 최종 리프 교체/삭제를 노출하지 않는다. 자동 덮어쓰기나 롤백은 경합 중인 사용자의 교체 파일을 삭제할 수 있다. |
| 누락된 config 생성 | 일반 쓰기로 재사용/생성 | 재검증하는 `O_EXCL` 생성 전용 트랜잭션 | 인식된 benchmark 체인은 누락된 config를 안전하게 생성할 수 있다. 오래된 계획이나 충돌 경로는 실패 종료하며 복구를 위해 남긴다. |
| Gradle 점검 | Gradle 실행 또는 임의 DSL 파싱 | 닫힌 KTS/Groovy 어휘 문법, DSL별 따옴표, 정적 catalog alias만 허용 | 수동 경로로 가는 프로젝트는 늘지만, 잘못되거나 동적인 문법을 플러그인 소유로 오인하지 않는다. |
| Benchmark 호환성 | AGP/Gradle semver 추정 | 검증된 Gradle 9.1.0 / AGP 9.0.1 / JDK 17 단일 행 | 프로젝트 전체 업그레이드, `newDsl` 전환, wrapper 변경, version catalog 재작성은 하지 않는다. |
| 기기 선택 | ADB 기기 자동 선택 또는 AVD 측정 허용 | 명시적으로 선택한 물리 기기만 허용 | 비교 의미가 안전해진다. emulator는 fixture 용도로만 남는다. |
| Baseline 변경 | 통과 후 config 자동 교체 | 최초 baseline 후보에 대해 정확한 수동 config patch 제공 | 기존 config 덮어쓰기는 동일한 최종 리프 CAS 한계가 있다. 회귀 결과를 정상화하지 않는다. |
| Baseline Profile 저장 | 기본적으로 생성 profile을 대상 소스에 복사 | 생성 대상 설정에 `saveInSrc = false` 적용 | 런타임 생성 결과는 Gradle build intermediate에 머문다. 버전 관리 source profile 변경은 명시적인 수동 결정이다. |
| Macrobenchmark 증거 | Gradle stdout에서 수치 추론 | 새 AndroidX host JSON report 하나를 찾아 외부 세션 디렉터리에 복사한 뒤 파싱 | 모호하지 않은 JSON report 없이 Gradle만 성공해도 수치를 만들지 않고 `inconclusive`로 처리한다. |
| 시나리오 표현력 | 범용 Java harness가 정확히 실행할 수 없는 값도 허용 | 안전하지 않은 ID, custom launch activity, launch timeout, swipe duration override 거부. launch mode, idle timeout, swipe distance는 보존 | 허용하는 설정 형태는 줄지만, 허용한 설정은 생성 benchmark 동작에 직접 대응한다. |
| Perfetto 해석 | 휴리스틱 기반 원인 귀속 | 제한된 캡처, 비어 있지 않은 trace 확인, 메타데이터 전달 | Perfetto UI가 진단의 최종 권한을 유지한다. |

## Alpha 의존성과 AGP 9의 트레이드오프

Benchmark/Baseline Profile plugin `1.5.0-alpha07`은 유일하게 허용한 AGP 9
fixture 형태를 위해 의도적으로 고정했다. 이는 폭넓은 안정성 주장을 포기하고,
알려진 호환 행을 선택한 것이다. 플러그인은 대상 프로젝트를 업그레이드하지
않으며 더 새롭거나 오래된 조합을 추정하지 않는다. 별도로 기록된
build/measurement fixture가 증명되기 전에는 새 호환 행을 추가하지 않는다.

## 개인정보 및 소유권 경계

`.android-performance/config.json`에는 검토된 시나리오, threshold, 집계된
baseline 값만 둔다. serial, 원시 명령 출력, trace, benchmark JSON, JUnit 파일,
비밀값은 제외한다. 외부 산출물 manifest는 성공과 실패 모두의 command, stdout,
stderr tail을 마스킹한다. 런타임 세션은 추적되는 소스를 변경하지 않는다.
AndroidX는 표준 Gradle `build/` 산출물을 일시적으로 쓰며, 플러그인은 허용한
JSON report와 명시된 Baseline Profile 파일을 요청된 외부 디렉터리로 복사한다.
설정과 baseline 검토만이 소스에 닿는 경로이고, 기존 파일 변경은 수동 전용이다.

## 잔여 위험과 미룬 작업

- 생성 Java harness는 source/template 및 API signature 계약으로 검증했을 뿐,
  이 기록에서는 연결된 기기에서 Gradle 컴파일을 마치지 못했다. 고정한 alpha
  artifact에 대해 생성 Android test source를 컴파일하려면 호환되는 JDK 17/SDK
  fixture가 추가로 필요하다.
- Fixture 수용에는 명시적으로 실행한 managed AVD, 수동 검토를 마친 setup chain,
  호환되는 JDK/toolchain이 필요하다. fixture는 성능 품질을 입증하지 않는다.
- 물리 기기 live 수용에는 고정된 기기, 정책 적합성, 호환 baseline,
  Macrobenchmark/Profile 출력, 설정했다면 비어 있지 않은 trace가 필요하다.
  이번 작업 중 물리 기기가 연결되지 않았으므로 정량적인 통과/회귀를 주장하지
  않는다.
- 안전한 최종 리프 CAS가 런타임 API에 없으므로, 기존 Gradle/config 변경과
  정리는 수동으로 유지한다. 향후 runtime이 실제 inode 조건부 교체/삭제 primitive를
  제공한다면 자동화를 켜기 전에 설계와 적대적 경합 테스트를 다시 검토해야 한다.
- Macrobenchmark 출력은 경계가 정해진 구조화 metric을 담은 새 host JSON report
  하나만 받는다. 출력이 없거나, 모호하거나, 지원하지 않는 형식이면 지어낸 수치
  대신 `inconclusive`가 된다. Profile 생성도 대상의 일시적 `build/` 트리 아래에
  있는 명시적 일반 파일을 create-only 방식으로 외부 증거에 복사할 수 있어야 한다.

## 검증 근거

[수용 기록](2026-07-14-phase3a-acceptance.md)을 참조한다. 최종 정적 검증에는
전체 Vitest suite, TypeScript build, skill validator, plugin validator, script
help 검사, 공백 검사가 포함된다. 원시 산출물은 커밋하지 않는다. 수용 기록은
검증한 정적 사실과 아직 사용할 수 없는 fixture/live 증거를 명확히 구분한다.

## 과거 및 향후 범위

Phase 1의 계약 불일치는 과거 기술 부채로 남아 있으며, Phase 3A는 이를 해결된
것으로 다시 분류하지 않는다. Phase 3B의 memory/leak 작업(heap, LeakCanary,
JDWP, retained object)과 Phase 4의 release/signing/publishing은 범위 밖이다.
CI/device farm, dashboard, cloud upload, 범용 visual diff 도구, 자동 원인 분석도
제외한다.

## 후속 작업 시작 조건

1. 깨끗한 fixture build와 문서화된 AndroidX/AGP 증거가 있을 때만 호환 행을
   추가한다.
2. 선택한 물리 기기를 사용할 수 있을 때 live 수용을 실행한다. 수용 기록에는
   마스킹한 manifest 경로와 상태만 붙인다.
3. 입증된 최종 리프 CAS primitive와 경합 테스트가 있을 때만 기존 파일의
   자동 변경을 다시 검토한다.
4. 별도로 승인된 memory/leak 설계가 있을 때만 Phase 3B를 시작한다.
