# Targets and Capability Vocabulary

This document defines the build targets, platforms, static capabilities, runtime capabilities, and runtime tokens declared in `contract/targets.json` and `contract/capabilities.json`.

## 1. Targets and platforms

A **target** is one shipped application build. A **platform** groups targets that share UI anchors and native frameworks.

| Target | Platform | Description |
|---|---|---|
| `ios` | `apple` | Cupcake for iPhone and iPad. |
| `macos` | `apple` | Cupcake for macOS. |
| `android-play` | `android` | Cupcake LIMS for Android (Google Play flavor). |
| `android-foss` | `android` | Cupcake LIMS for Android (FOSS / F-Droid flavor, no Google services). |
| `windows` | `windows` | Cupcake for Windows (WinUI 3, x64 and ARM64). |

## 2. Static capabilities

Static capabilities describe what a target build ships with. The build resolves them at build time from `contract/targets.json`.

### 2.1 Confirmed target matrix

Values verified against the Apple (`Cupcake`), Android (`CupcakeLIMS`), and Windows review records:

| Capability | `ios` | `macos` | `android-play` | `android-foss` | `windows` |
|---|---|---|---|---|---|
| `transcription.appleSpeech` | yes | yes | no | no | no |
| `transcription.whisperKit` | yes | yes | no | no | no |
| `transcription.whisperCpp` | no | no | yes | yes | no |
| `transcription.androidOnDevice` | no | no | yes | yes | no |
| `transcription.npu` | no | no | no | no | no |
| `translation.onDevice` | yes | yes | yes | no | no |
| `scanner.camera` | yes | yes | yes | yes | no |
| `watch` | yes | no | yes | no | no |
| `bench.wakeWord` | yes | yes | yes | no | no |
| `bench.ocr` | yes | yes | yes | yes | no |
| `feature.protocols` | yes | yes | yes | yes | yes |
| `feature.inventory` | yes | yes | yes | yes | yes |
| `feature.jobs` | yes | yes | yes | yes | yes |
| `feature.benchMode` | yes | yes | yes | yes | no |
| `feature.backup` | yes | yes | yes | yes | no |
| `feature.transcription` | yes | yes | yes | yes | no |

Notes:
- `feature.*` capabilities let tutorials stay hidden on clients that have not yet shipped a feature (for example, Windows before backup import or Bench Mode lands).
- `scanner.camera` is `true` on `macos` because Cupcake for macOS ships `AVCaptureSession` + Vision barcode scanning (`BarcodeScannerView.swift`). Whether a specific Mac has a webcam attached is reported at runtime via `device.camera`.
- `translation.onDevice` is `true` on `ios` and `macos` via Apple's `Translation` framework, `true` on `android-play` via ML Kit Translation, and `false` on `android-foss` (`StubTranslator`).
- `bench.ocr` is `true` on `android-foss` via `TesseractOcrBackend`; whether a Tesseract model file is downloaded is reported at runtime via `device.ocrModelDownloaded`.
- `windows` currently sets hardware and unimplemented feature capabilities to `false`. Because Windows ships x64 and ARM64 builds, NPU availability on a given PC is reported at runtime via `device.npu` once a build enables `transcription.npu`.

## 3. Runtime capabilities

Runtime capabilities depend on the user's hardware, OS services, or downloaded models. They are declared with `"kind": "runtime"` in `contract/capabilities.json` and reported by each client engine when a tutorial starts.

| Capability | Meaning |
|---|---|
| `device.camera` | A usable camera is attached and available on this device. |
| `device.npu` | This device has a usable NPU for accelerated on-device transcription. |
| `device.speechRecognizer` | The platform's built-in on-device speech recognizer is installed and available. |
| `device.whisperModelDownloaded` | At least one Whisper model is downloaded on this device. |
| `device.ocrModelDownloaded` | An on-device OCR model is ready on this device. |
| `device.watchPaired` | A companion watch is currently paired with this device. |

## 4. Runtime tokens

Declared under `tokens` in `contract/capabilities.json`:

| Token | `valueKind` | Meaning |
|---|---|---|
| `transcription.engines` | `list` | On-device transcription engines available on this device. Formatted as a localized list in the tutorial's language. |
| `transcription.modelsHint` | `string` | Short device-specific hint about downloading or selecting a transcription model. |

Every token declares a fallback string for every target in `contract/targets.json`. Clients use the fallback if no runtime value is supplied, and offline documentation tools (such as `cupcake-manual`) render tutorials directly using the target fallback.
