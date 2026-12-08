# Changelog

All notable changes to GHOSTWIRE.EXE are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Release sections below the `Unreleased` heading are generated from GitHub release notes
by the [Update Changelog](.github/workflows/update-changelog.yml) workflow.

## [Unreleased](https://github.com/zazieproductions/GHOSTWIRE.EXE/commits/main)

No tagged releases yet. Everything currently on `main` is unreleased.

### Added

- Continuous integration (`.github/workflows/ci.yml`): clean install, project type-check,
  tests, production build and dependency audit on every push and pull request. The
  `lint` script now runs the full project build (`tsc -b --force`) instead of a root
  config with no source files.
- Visible caps on retained data: Experiment A stops a capture window at 120 s, session
  recording finalises at 18,000 samples (about 1 h at 5 Hz), and the activity buffer is
  bounded at 300 frames.
- Repository automation: `slop-scan` package verification, `roast-my-codebase` pull
  request health reports, and automated changelog updates on release.
- Regression coverage for capture races, persistence reload/opt-out/corruption/quota,
  feature-only retention, spectral band accounting and export injection.

### Changed

- Activity analysis is time-aware: the rolling window is trimmed by frame timestamp, the
  RMS envelope is resampled onto a fixed 20 Hz grid, gaps from dropped frames are counted,
  and cadence estimates are suppressed when the envelope is not evenly sampled instead of
  reporting a period from irregular data.
- Retained buffers now hold feature projections (`ActivityFrame`, `FeatureFrame`) rather
  than full `DspFrame` objects, so time-domain PCM is never kept beyond the displayed
  frame; capture buffers are released on finish, stop, reset and unmount.
- Session provenance (source, sample rate, FFT size, label) is frozen when recording
  starts; input loss auto-pauses, a source change auto-finalises, and mismatched analysis
  grids are excluded from fingerprints instead of silently averaged.
- Experiment A integrates each FFT bin into exactly one log band, reports silent windows
  as having no spectral evidence, and marks profiles from different sample rates or FFT
  sizes as non-comparable instead of scoring them.

### Fixed

- A microphone permission grant that resolves after the user stopped, switched mode or
  unmounted is now stopped immediately instead of activating capture, and a superseded
  rejection can no longer tear down a newer capture.
- Opted-in local sessions survive a reload: a consent marker drives restoration, writes
  no longer delete stored data, and storage failures are surfaced rather than ignored.
- Session comparisons catch worker rejections, ignore stale responses and show failures.
- A DSP worker runtime failure now recomputes every pending comparison on the main thread
  and keeps later comparisons there; the pending queue is bounded at eight requests.
- A level change measured across a gap in the frame stream is no longer counted as an
  acoustic transient.
- CSV exports strip control characters from metadata and quote or prefix formula-like
  cells; HTML reports also escape single quotes.

### Security

- `slop-scan` fails CI when code or documentation references npm packages that do not
  exist on the registry, or that exist with implausibly low download counts.
- `SECURITY.md` now scopes `connect-src 'none'` and the meta-tag CSP to what they
  actually enforce, and documents the unavoidable one-frame waveform buffer.
- The active navigation button exposes `aria-current="page"` and every chart canvas has
  `role="img"` with a description, so assistive technology can identify the selected view
  and the purpose of each plot.
