(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const elements = {
    skipLink: document.querySelector('.skip-link'),
    appBar: $('appBar'),
    workflowMain: $('workflowMain'),
    setupView: $('setupView'),
    targetView: $('targetView'),
    recordingView: $('recordingView'),
    accuracyResultView: $('accuracyResultView'),
    participantForm: $('participantForm'),
    participantId: $('participantId'),
    participantError: $('participantError'),
    startWorkflowButton: $('startWorkflowButton'),
    startAccuracyTestButton: $('startAccuracyTestButton'),
    setupStatusMessage: $('setupStatusMessage'),
    connectionPill: $('connectionPill'),
    connectionText: $('connectionText'),
    targetPhaseLabel: $('targetPhaseLabel'),
    targetHeading: $('targetHeading'),
    targetInstruction: $('targetInstruction'),
    targetMessage: $('targetMessage'),
    targetProgressText: $('targetProgressText'),
    targetProgressBar: $('targetProgressBar'),
    targetHoldHint: $('targetHoldHint'),
    eyeStatus: $('eyeStatus'),
    eyeStatusText: $('eyeStatusText'),
    cancelWorkflowButton: $('cancelWorkflowButton'),
    liveGazeCanvas: $('liveGazeCanvas'),
    liveGazeEmpty: $('liveGazeEmpty'),
    recordingStatus: $('recordingStatus'),
    recordingTitle: $('recordingTitle'),
    recordingParticipant: $('recordingParticipant'),
    recordingTimer: $('recordingTimer'),
    stopSaveButton: $('stopSaveButton'),
    liveGazeCoordinates: $('liveGazeCoordinates'),
    liveGazeValidity: $('liveGazeValidity'),
    livePupilLeft: $('livePupilLeft'),
    livePupilRight: $('livePupilRight'),
    liveSampleRate: $('liveSampleRate'),
    liveSampleCount: $('liveSampleCount'),
    savingOverlay: $('savingOverlay'),
    savingTitle: $('savingTitle'),
    savingMessage: $('savingMessage'),
    saveDialog: $('saveDialog'),
    saveDialogTitle: $('saveDialogTitle'),
    saveDialogSummary: $('saveDialogSummary'),
    savedFilePath: $('savedFilePath'),
    newSessionButton: $('newSessionButton'),
    accuracyResultTitle: $('accuracyResultTitle'),
    accuracyResultSummary: $('accuracyResultSummary'),
    accuracyVerdict: $('accuracyVerdict'),
    accuracyVerdictLabel: $('accuracyVerdictLabel'),
    accuracyMedianError: $('accuracyMedianError'),
    accuracyWorstError: $('accuracyWorstError'),
    accuracyPrecision: $('accuracyPrecision'),
    accuracyValidity: $('accuracyValidity'),
    accuracyCenterDrift: $('accuracyCenterDrift'),
    accuracyPointCount: $('accuracyPointCount'),
    accuracyReportParticipant: $('accuracyReportParticipant'),
    accuracyReportDate: $('accuracyReportDate'),
    accuracyReportDuration: $('accuracyReportDuration'),
    accuracyReportTestId: $('accuracyReportTestId'),
    accuracyReportInterpretation: $('accuracyReportInterpretation'),
    accuracyPlotCanvas: $('accuracyPlotCanvas'),
    accuracyPointTableBody: $('accuracyPointTableBody'),
    accuracyResultPath: $('accuracyResultPath'),
    accuracyResultNote: $('accuracyResultNote'),
    downloadAccuracyPngButton: $('downloadAccuracyPngButton'),
    accuracyDownloadStatus: $('accuracyDownloadStatus'),
    rerunAccuracyButton: $('rerunAccuracyButton'),
    backFromAccuracyButton: $('backFromAccuracyButton'),
    errorDialog: $('errorDialog'),
    errorTitle: $('errorTitle'),
    errorMessage: $('errorMessage'),
    retryWorkflowButton: $('retryWorkflowButton'),
    backToSetupButton: $('backToSetupButton'),
    workflowAnnouncement: $('workflowAnnouncement'),
  };

  const dotElements = [...document.querySelectorAll('.target-dot')];
  const DOTS = dotElements.map((element) => ({
    element,
    index: Number(element.dataset.targetIndex),
    x: Number(element.dataset.x),
    y: Number(element.dataset.y),
  }));

  const ACTIVE_CALIBRATION_STATES = new Set(['starting', 'collecting', 'finishing', 'error']);
  const ACTIVE_ACCURACY_STATES = new Set(['running', 'settling', 'capturing', 'finishing']);
  const CALIBRATION_HOLD_MS = 1_100;
  const VALIDATION_DWELL_MS = 500;
  const TARGET_TIMEOUT_MS = 15_000;
  const POSITION_TIMEOUT_MS = 15_000;
  const PREVIEW_FRESH_MS = 750;
  const PROTOCOL = 'et5-simple-nine-point-v1';
  const MODE = 'simple-nine-point-dwell';
  const QUICK_ACCURACY_PROTOCOL = 'et5-quick-accuracy-v1';
  const QUICK_ACCURACY_MODE = 'five-point-plus-center-drift';
  const QUICK_ACCURACY_SETTLE_MS = 450;
  const QUICK_ACCURACY_CAPTURE_MS = 1_500;
  const QUICK_ACCURACY_WARMUP_MS = 180;

  const state = {
    status: null,
    eventSource: null,
    streamOpen: false,
    latestEnvelope: null,
    latestSample: null,
    latestSampleAt: 0,
    sampleSerial: 0,
    eyeHistory: [],
    trail: [],
    runToken: 0,
    participantId: '',
    session: null,
    ownedSessionId: null,
    pendingSessionStart: null,
    sessionDirectory: null,
    workflowState: 'setup',
    workflowMode: 'recording',
    calibrationActive: false,
    accuracyActive: false,
    accuracyViewport: null,
    lastAccuracyReport: null,
    workflowViewport: null,
    retryHandler: null,
    backHandler: null,
    recordingStartedAt: null,
    recordingTimerId: null,
    drawFrameId: null,
    stopping: false,
    intentionalFullscreenExit: false,
  };

  class ApiError extends Error {
    constructor(message, code = 'API_ERROR', status = 0) {
      super(message);
      this.name = 'ApiError';
      this.code = code;
      this.status = status;
    }
  }

  function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function normalizedState(value) {
    return String(value ?? '').trim().toLowerCase();
  }

  function sessionIsActive(session = state.status?.session) {
    return Boolean(session) && ['recording', 'active', 'started', 'running']
      .includes(normalizedState(session.state));
  }

  function ownsActiveSession(status = state.status) {
    const session = status?.session;
    return sessionIsActive(session)
      && Boolean(state.ownedSessionId)
      && session.id === state.ownedSessionId
      && String(session.participant_id ?? '') === state.participantId;
  }

  function assertSessionOwnership(status, expectedSessionId) {
    if (expectedSessionId === undefined) return;
    const session = status?.session;
    if (
      sessionIsActive(session)
      && (!expectedSessionId || session.id !== expectedSessionId)
    ) {
      throw new ApiError(
        'Another tab owns the active recording. This tab will not stop or change it.',
        'SESSION_OWNERSHIP_MISMATCH',
      );
    }
  }

  function daemonIsReady(status = state.status) {
    return status?.daemon?.connected === true && status?.daemon?.sample_fresh === true;
  }

  function assertCurrentRun(token) {
    if (token !== state.runToken) {
      throw new ApiError('This workflow was superseded by a newer action.', 'RUN_SUPERSEDED');
    }
  }

  function wait(milliseconds) {
    return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
  }

  function nextPaint() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  async function api(path, options = {}) {
    const init = {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    };
    if (init.body !== undefined && typeof init.body !== 'string') {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(init.body);
    }

    let response;
    try {
      response = await fetch(path, init);
    } catch (error) {
      throw new ApiError(
        `Cannot reach the local recorder: ${error instanceof Error ? error.message : String(error)}`,
        'NETWORK_ERROR',
      );
    }

    const text = await response.text();
    let payload = {};
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        throw new ApiError(`The recorder returned invalid JSON (${response.status}).`, 'INVALID_JSON', response.status);
      }
    }
    if (!response.ok || payload.ok === false) {
      const details = payload.error;
      const message = typeof details === 'string' ? details : details?.message;
      const code = typeof details === 'object' ? details?.code : null;
      throw new ApiError(message || `Request failed (${response.status}).`, code || 'REQUEST_FAILED', response.status);
    }
    return payload;
  }

  function announce(message) {
    elements.workflowAnnouncement.textContent = '';
    window.setTimeout(() => {
      elements.workflowAnnouncement.textContent = message;
    }, 20);
  }

  function setView(view, workflowState) {
    for (const candidate of [
      elements.setupView,
      elements.targetView,
      elements.recordingView,
      elements.accuracyResultView,
    ]) {
      const active = candidate === view;
      candidate.hidden = !active;
      candidate.classList.toggle('is-active', active);
    }
    state.workflowState = workflowState;
    document.body.dataset.workflowState = workflowState;
  }

  function setBackgroundInert(inert) {
    for (const element of [elements.skipLink, elements.appBar, elements.workflowMain]) {
      if (element) element.inert = inert;
    }
  }

  function setBusy(button, busy, busyLabel = 'Working...') {
    const label = button.querySelector('span:first-child') || button;
    if (busy) {
      button.dataset.label = label.textContent;
      label.textContent = busyLabel;
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
    } else {
      label.textContent = button.dataset.label || label.textContent;
      delete button.dataset.label;
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }

  function setConnectionStatus(kind, text) {
    elements.connectionPill.classList.remove('is-checking', 'is-connected', 'is-error');
    elements.connectionPill.classList.add(kind);
    elements.connectionText.textContent = text;
  }

  function absorbStatus(payload) {
    const status = payload?.status ?? payload;
    if (!status || typeof status !== 'object') return;
    state.status = status;
    state.session = status.session ?? null;
    if (status.session?.directory) state.sessionDirectory = status.session.directory;

    if (daemonIsReady(status)) {
      setConnectionStatus('is-connected', 'Tracker ready');
    } else if (status.daemon?.connected) {
      setConnectionStatus('is-checking', 'Tracker connected - waiting for eyes');
    } else {
      setConnectionStatus('is-error', 'Tracker not connected');
    }

    const samples = Number(status.session?.sample_count ?? 0);
    const rate = Number(status.stream?.rate_hz);
    elements.liveSampleCount.textContent = Number.isFinite(samples) ? samples.toLocaleString() : '0';
    elements.liveSampleRate.textContent = Number.isFinite(rate) && rate > 0 ? rate.toFixed(1) : '-';

    if (
      state.workflowState === 'recording'
      && !sessionIsActive(status.session)
      && !state.stopping
      && elements.saveDialog.hidden
    ) {
      const directory = status.last_session?.directory || state.sessionDirectory;
      stopRecordingClock();
      showError(
        'Recording stopped unexpectedly',
        directory
          ? `The session is no longer active. Any finalized data is in ${directory}.`
          : 'The session is no longer active. Check the tracker and the project logs before continuing.',
        { retry: null, backLabel: 'Start a new participant' },
      );
    }
  }

  async function refreshStatus({ quiet = false } = {}) {
    try {
      const result = await api('/api/status');
      absorbStatus(result);
      return state.status;
    } catch (error) {
      setConnectionStatus('is-error', 'Recorder not reachable');
      if (!quiet && state.workflowState === 'setup') {
        elements.setupStatusMessage.querySelector('span:last-child').textContent =
          'Start the eye-tracker launcher, then try again.';
      }
      return null;
    }
  }

  function parseSse(event, handler) {
    try {
      handler(JSON.parse(event.data));
    } catch (error) {
      console.warn('Ignored malformed recorder event', error);
    }
  }

  function connectEventStream() {
    state.eventSource?.close();
    const source = new EventSource('/api/stream');
    state.eventSource = source;
    source.onopen = () => {
      state.streamOpen = true;
    };
    source.addEventListener('sample', (event) => parseSse(event, handleSample));
    source.addEventListener('status', (event) => parseSse(event, absorbStatus));
    source.addEventListener('notification', (event) => parseSse(event, handleNotification));
    source.onerror = () => {
      state.streamOpen = false;
      if (!daemonIsReady()) setConnectionStatus('is-checking', 'Reconnecting...');
    };
  }

  function handleNotification(notification) {
    if (!notification?.message) return;
    if (notification.level === 'error' && state.workflowState === 'setup') {
      elements.setupStatusMessage.querySelector('span:last-child').textContent = notification.message;
    }
  }

  function sampleIsBinocular(sample) {
    return sample?.validity_L === 0 && sample?.validity_R === 0;
  }

  function finiteGaze(sample) {
    const point = sample?.gaze_point_2d_norm;
    return point && finite(point.x) && finite(point.y) ? point : null;
  }

  function validPupil(sample, eye) {
    const validity = eye === 'L' ? sample?.validity_L : sample?.validity_R;
    const value = eye === 'L' ? sample?.pupil_diameter_L_mm : sample?.pupil_diameter_R_mm;
    return validity === 0 && finite(value) && value > 0 ? value : null;
  }

  function handleSample(envelope) {
    const sample = envelope?.sample ?? envelope;
    if (!sample || typeof sample !== 'object') return;
    const now = performance.now();
    state.latestEnvelope = envelope;
    state.latestSample = sample;
    state.latestSampleAt = now;
    state.sampleSerial += 1;

    const binocular = sampleIsBinocular(sample);
    state.eyeHistory.push({ t: now, binocular });
    const historyCutoff = now - 3_000;
    while (state.eyeHistory.length && state.eyeHistory[0].t < historyCutoff) {
      state.eyeHistory.shift();
    }

    const gaze = finiteGaze(sample);
    if (gaze && (sample.validity_L === 0 || sample.validity_R === 0)) {
      state.trail.push({ t: now, x: gaze.x, y: gaze.y, binocular });
      const trailCutoff = now - 2_400;
      while (state.trail.length && state.trail[0].t < trailCutoff) state.trail.shift();
    }

    updateLiveReadouts(sample);
    updateEyeStatus();
    if (state.workflowState === 'recording') {
      elements.liveGazeEmpty.hidden = Boolean(gaze);
      queueVisualizerDraw();
    }
  }

  function updateLiveReadouts(sample) {
    const gaze = finiteGaze(sample);
    if (gaze) {
      elements.liveGazeCoordinates.textContent = `x ${gaze.x.toFixed(4)}  y ${gaze.y.toFixed(4)}`;
    } else {
      elements.liveGazeCoordinates.textContent = 'x -  y -';
    }

    const leftValid = sample?.validity_L === 0;
    const rightValid = sample?.validity_R === 0;
    elements.liveGazeValidity.textContent = leftValid && rightValid
      ? 'Both valid'
      : leftValid ? 'Left only' : rightValid ? 'Right only' : 'Not visible';

    const leftPupil = validPupil(sample, 'L');
    const rightPupil = validPupil(sample, 'R');
    elements.livePupilLeft.textContent = leftPupil == null ? '-' : leftPupil.toFixed(2);
    elements.livePupilRight.textContent = rightPupil == null ? '-' : rightPupil.toFixed(2);
  }

  function recentEyeQuality(windowMs = 1_600) {
    const cutoff = performance.now() - windowMs;
    const samples = state.eyeHistory.filter((item) => item.t >= cutoff);
    const binocularCount = samples.filter((item) => item.binocular).length;
    return {
      count: samples.length,
      binocularCount,
      ratio: samples.length ? binocularCount / samples.length : 0,
      latestBinocular: sampleIsBinocular(state.latestSample)
        && performance.now() - state.latestSampleAt <= PREVIEW_FRESH_MS,
    };
  }

  function updateEyeStatus() {
    if (!['preflight', 'calibration', 'validation'].includes(state.workflowState)) return;
    const quality = recentEyeQuality();
    elements.eyeStatus.classList.remove('is-waiting', 'is-ready', 'is-lost');
    if (quality.latestBinocular && quality.count >= 6 && quality.ratio >= 0.8) {
      elements.eyeStatus.classList.add('is-ready');
      elements.eyeStatusText.textContent = 'Both eyes visible';
    } else if (quality.count > 0) {
      elements.eyeStatus.classList.add('is-lost');
      elements.eyeStatusText.textContent = 'Adjust until both eyes are visible';
    } else {
      elements.eyeStatus.classList.add('is-waiting');
      elements.eyeStatusText.textContent = 'Finding both eyes...';
    }
  }

  function resetDots() {
    for (const dot of DOTS) {
      dot.element.classList.remove(
        'is-active',
        'is-holding',
        'is-complete',
        'is-error',
        'is-excluded',
      );
      dot.element.style.setProperty('--dwell-progress', '0deg');
    }
    elements.targetProgressBar.style.width = '0%';
  }

  function showOnlyTargetDots(dots) {
    const visible = new Set(dots.map((dot) => dot.element));
    for (const dot of DOTS) {
      dot.element.classList.toggle('is-excluded', !visible.has(dot.element));
    }
  }

  function activateDot(dot, index, total) {
    for (const candidate of DOTS) {
      candidate.element.classList.toggle('is-active', candidate.element === dot.element);
      candidate.element.classList.remove('is-holding', 'is-error');
      if (candidate.element === dot.element) {
        candidate.element.classList.remove('is-complete', 'is-excluded');
      }
      if (candidate.element !== dot.element) candidate.element.style.setProperty('--dwell-progress', '0deg');
    }
    dot.element.style.setProperty('--dwell-progress', '0deg');
    elements.targetProgressText.textContent = `Target ${index + 1} of ${total}`;
    elements.targetProgressBar.style.width = `${index / total * 100}%`;
  }

  function completeDot(dot, completed, total) {
    dot.element.classList.remove('is-active', 'is-holding', 'is-error');
    dot.element.classList.add('is-complete');
    dot.element.style.setProperty('--dwell-progress', '360deg');
    elements.targetProgressBar.style.width = `${completed / total * 100}%`;
  }

  function fnv1a(value) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }

  function seededRandom(seedText) {
    let value = fnv1a(seedText) || 0x9e3779b9;
    return () => {
      value += 0x6d2b79f5;
      let next = value;
      next = Math.imul(next ^ (next >>> 15), next | 1);
      next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
      return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
    };
  }

  function orderedDots(seedText) {
    const centre = DOTS.find((dot) => Math.abs(dot.x - 0.5) < 0.001 && Math.abs(dot.y - 0.5) < 0.001);
    const remaining = DOTS.filter((dot) => dot !== centre);
    const random = seededRandom(seedText);
    for (let index = remaining.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [remaining[index], remaining[swap]] = [remaining[swap], remaining[index]];
    }
    return centre ? [centre, ...remaining] : remaining;
  }

  function quickAccuracyPresentations(seedText) {
    const centre = DOTS.find(
      (dot) => Math.abs(dot.x - 0.5) < 0.001 && Math.abs(dot.y - 0.5) < 0.001,
    );
    const corners = DOTS.filter(
      (dot) => Math.abs(dot.x - 0.5) > 0.1 && Math.abs(dot.y - 0.5) > 0.1,
    );
    if (!centre || corners.length !== 4) {
      throw new ApiError(
        'The quick accuracy target layout is incomplete.',
        'QUICK_TARGET_LAYOUT_INVALID',
      );
    }
    const random = seededRandom(seedText);
    for (let index = corners.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [corners[index], corners[swap]] = [corners[swap], corners[index]];
    }
    const scored = corners.slice();
    scored.splice(2, 0, centre);
    return [
      {
        dot: centre,
        role: 'center_anchor',
        targetId: 'quick-anchor-start',
      },
      ...scored.map((dot, index) => ({
        dot,
        role: 'scored',
        targetId: `quick-scored-${String(index + 1).padStart(2, '0')}`,
      })),
      {
        dot: centre,
        role: 'center_anchor',
        targetId: 'quick-anchor-end',
      },
    ];
  }

  async function measureRenderedDots(order) {
    await nextPaint();
    requireStableWorkflowViewport();
    return order.map((dot) => {
      const rectangle = dot.element.getBoundingClientRect();
      const x = (rectangle.left + rectangle.width / 2) / window.innerWidth;
      const y = (rectangle.top + rectangle.height / 2) / window.innerHeight;
      if (!finite(x) || !finite(y) || x < 0.02 || x > 0.98 || y < 0.02 || y > 0.98) {
        throw new ApiError(
          'A calibration target was outside the usable fullscreen area. Restore browser zoom to 100% and try again.',
          'TARGET_GEOMETRY_INVALID',
        );
      }
      return { ...dot, x, y };
    });
  }

  function currentViewport() {
    return {
      width_px: window.innerWidth,
      height_px: window.innerHeight,
      device_pixel_ratio: window.devicePixelRatio || 1,
      screen_width_px: window.screen.width,
      screen_height_px: window.screen.height,
      fullscreen: Boolean(document.fullscreenElement),
    };
  }

  function sameViewport(first, second) {
    return Boolean(first && second)
      && first.width_px === second.width_px
      && first.height_px === second.height_px
      && Math.abs(first.device_pixel_ratio - second.device_pixel_ratio) < 0.001
      && second.fullscreen === true;
  }

  function requireStableWorkflowViewport() {
    if (!sameViewport(state.workflowViewport, currentViewport())) {
      throw new ApiError(
        'The fullscreen geometry changed. Restart calibration without resizing the browser or changing display scaling.',
        'VIEWPORT_CHANGED',
      );
    }
  }

  async function enterFullscreen() {
    if (document.fullscreenElement) {
      state.workflowViewport = currentViewport();
      return;
    }
    if (!document.documentElement.requestFullscreen) {
      throw new ApiError('This browser does not support the fullscreen mode required for calibration.', 'FULLSCREEN_UNAVAILABLE');
    }
    await document.documentElement.requestFullscreen();
    if (!document.fullscreenElement) {
      throw new ApiError('Fullscreen is required. Allow fullscreen and try again.', 'FULLSCREEN_REQUIRED');
    }
    state.workflowViewport = currentViewport();
  }

  async function leaveFullscreen() {
    if (!document.fullscreenElement) return;
    state.intentionalFullscreenExit = true;
    try {
      await document.exitFullscreen();
    } catch {
      // The browser may already be leaving fullscreen.
    } finally {
      window.setTimeout(() => {
        state.intentionalFullscreenExit = false;
      }, 100);
      state.workflowViewport = null;
    }
  }

  async function ensureTrackerReady(token) {
    elements.targetMessage.textContent = 'Checking the tracker and live eye stream...';
    let status = await refreshStatus({ quiet: true });
    assertCurrentRun(token);
    if (!status?.daemon?.connected) {
      try {
        const connected = await api('/api/connect', { method: 'POST', body: {} });
        absorbStatus(connected);
      } catch {
        // Status polling below provides the clearer final readiness message.
      }
    }

    const deadline = performance.now() + 10_000;
    while (performance.now() < deadline) {
      assertCurrentRun(token);
      status = await refreshStatus({ quiet: true });
      if (daemonIsReady(status)) return status;
      await wait(350);
    }
    throw new ApiError(
      'No fresh eye data arrived. Check that START_EYE_TRACKER.cmd says FULL DATA PATH IS READY, then adjust your position.',
      'TRACKER_NOT_READY',
    );
  }

  async function postEvent(type, label, data = {}) {
    try {
      await api('/api/event', {
        method: 'POST',
        body: {
          type,
          label,
          data,
          expected_session_id: state.ownedSessionId || undefined,
        },
      });
    } catch {
      // The backend also records authoritative lifecycle events.
    }
  }

  async function postContext(context) {
    const result = await api('/api/context', {
      method: 'POST',
      body: {
        ...context,
        expected_session_id: state.ownedSessionId || undefined,
      },
    });
    if (result.context && state.status) state.status.context = result.context;
    return result.context;
  }

  async function waitForEyePosition(token) {
    elements.targetPhaseLabel.textContent = 'EYE POSITION CHECK';
    elements.targetHeading.textContent = 'Centre yourself in front of the tracker';
    elements.targetInstruction.textContent = 'Keep your head comfortable and make sure both eyes can be seen.';
    elements.targetMessage.textContent = 'Looking for both eyes...';
    elements.targetProgressText.textContent = 'Getting ready';
    elements.targetHoldHint.textContent = 'Calibration starts automatically when both eyes are stable.';
    resetDots();
    const centre = DOTS.find((dot) => Math.abs(dot.x - 0.5) < 0.001 && Math.abs(dot.y - 0.5) < 0.001) || DOTS[0];
    centre.element.classList.add('is-active');

    const startedAt = performance.now();
    let stableAt = null;
    while (performance.now() - startedAt < POSITION_TIMEOUT_MS) {
      assertCurrentRun(token);
      requireStableWorkflowViewport();
      const quality = recentEyeQuality(1_800);
      const ready = quality.count >= 12 && quality.ratio >= 0.8 && quality.latestBinocular;
      if (ready) {
        stableAt ??= performance.now();
        const progress = Math.min(1, (performance.now() - stableAt) / 600);
        centre.element.classList.add('is-holding');
        centre.element.style.setProperty('--dwell-progress', `${progress * 360}deg`);
        elements.targetMessage.textContent = `Both eyes visible - ${Math.round(progress * 100)}%`;
        if (progress >= 1) {
          elements.targetMessage.textContent = 'Eye position ready.';
          await wait(250);
          return;
        }
      } else {
        stableAt = null;
        centre.element.classList.remove('is-holding');
        centre.element.style.setProperty('--dwell-progress', '0deg');
        elements.targetMessage.textContent = quality.count
          ? `Both-eye visibility ${Math.round(quality.ratio * 100)}% - adjust your height or distance.`
          : 'Looking for both eyes...';
      }
      await wait(50);
    }
    throw new ApiError(
      'Both eyes were not visible reliably. Adjust the chair height, distance, lighting, or reflections, then try again.',
      'EYE_POSITION_TIMEOUT',
    );
  }

  async function waitForCalibrationHold(token, dot) {
    const startedAt = performance.now();
    let stableAt = null;
    while (performance.now() - startedAt < TARGET_TIMEOUT_MS) {
      assertCurrentRun(token);
      requireStableWorkflowViewport();
      const quality = recentEyeQuality(950);
      const ready = quality.count >= 6 && quality.ratio >= 0.8 && quality.latestBinocular;
      if (ready) {
        stableAt ??= performance.now();
        const elapsed = performance.now() - stableAt;
        const progress = Math.min(1, elapsed / CALIBRATION_HOLD_MS);
        dot.element.classList.add('is-holding');
        dot.element.style.setProperty('--dwell-progress', `${progress * 360}deg`);
        elements.targetMessage.textContent = progress < 1
          ? 'Both eyes found - keep looking at the glowing dot.'
          : 'Tracker is collecting this point...';
        if (progress >= 1) return;
      } else {
        stableAt = null;
        dot.element.classList.remove('is-holding');
        dot.element.style.setProperty('--dwell-progress', '0deg');
        elements.targetMessage.textContent = 'Keep the glowing dot in view and make sure both eyes are visible.';
      }
      await wait(50);
    }
    dot.element.classList.add('is-error');
    throw new ApiError(
      'The tracker could not collect this point because both eyes were not stable. Reposition and try calibration again.',
      'CALIBRATION_HOLD_TIMEOUT',
    );
  }

  async function runCalibration(token, order) {
    assertCurrentRun(token);
    state.calibrationActive = true;
    state.workflowState = 'calibration';
    document.body.dataset.workflowState = 'calibration';
    elements.targetView.dataset.phase = 'calibration';
    elements.targetPhaseLabel.textContent = 'AUTOMATIC CALIBRATION';
    elements.targetHeading.textContent = 'Look at the glowing dot';
    elements.targetInstruction.textContent =
      'All dots stay in place. The active dot disappears after the tracker collects it with both eyes visible.';
    elements.targetHoldHint.textContent = 'Keep looking until the glowing dot fades away.';
    resetDots();
    const renderedOrder = await measureRenderedDots(order);

    const profileName = `Participant ${state.participantId} - ${new Date().toISOString().slice(0, 10)}`;
    const started = await api('/api/calibration/start', {
      method: 'POST',
      body: {
        profile_name: profileName,
        participant_id: state.participantId,
        expected_session_id: state.ownedSessionId,
      },
    });
    absorbStatus(started);
    assertCurrentRun(token);

    try {
      for (let index = 0; index < renderedOrder.length; index += 1) {
        assertCurrentRun(token);
        const dot = renderedOrder[index];
        const targetId = `simple-cal-${String(index + 1).padStart(2, '0')}`;
        activateDot(dot, index, renderedOrder.length);
        elements.targetMessage.textContent = 'Move only your eyes to the glowing dot.';
        await postEvent('simple_calibration_target_shown', targetId, {
          target_id: targetId,
          target_x_norm: dot.x,
          target_y_norm: dot.y,
          order_index: index,
        });
        await wait(450);
        await waitForCalibrationHold(token, dot);
        assertCurrentRun(token);
        const result = await api('/api/calibration/point', {
          method: 'POST',
          body: {
            x: dot.x,
            y: dot.y,
            target_id: targetId,
            expected_session_id: state.ownedSessionId,
          },
        });
        absorbStatus(result);
        assertCurrentRun(token);
        completeDot(dot, index + 1, renderedOrder.length);
        elements.targetMessage.textContent = `Point ${index + 1} collected.`;
        await wait(260);
      }

      elements.targetHeading.textContent = 'Saving calibration';
      elements.targetInstruction.textContent = 'Keep your position while the tracker finishes.';
      elements.targetMessage.textContent = 'Creating the participant calibration profile...';
      const finished = await api('/api/calibration/finish', {
        method: 'POST',
        body: {
          profile_name: profileName,
          participant_id: state.participantId,
          expected_session_id: state.ownedSessionId,
        },
      });
      absorbStatus(finished);
      assertCurrentRun(token);
      state.calibrationActive = false;
      return finished.profile;
    } catch (error) {
      if (error.code !== 'RUN_SUPERSEDED') state.calibrationActive = true;
      throw error;
    }
  }

  function gazeDistancePx(gaze, dot) {
    return Math.hypot(
      (gaze.x - dot.x) * window.innerWidth,
      (gaze.y - dot.y) * window.innerHeight,
    );
  }

  async function waitForValidationDwell(token, dot) {
    const radiusPx = Math.max(70, Math.min(120, Math.min(window.innerWidth, window.innerHeight) * 0.08));
    const startedAt = performance.now();
    let dwellStartedAt = null;
    let lastCountedSerial = -1;
    let hitSamples = 0;

    while (performance.now() - startedAt < TARGET_TIMEOUT_MS) {
      assertCurrentRun(token);
      if (!sameViewport(state.accuracyViewport, currentViewport())) {
        throw new ApiError('The fullscreen size changed. A fresh accuracy check is required.', 'VIEWPORT_CHANGED');
      }

      const gaze = finiteGaze(state.latestSample);
      const fresh = performance.now() - state.latestSampleAt <= PREVIEW_FRESH_MS;
      const hit = fresh
        && sampleIsBinocular(state.latestSample)
        && gaze
        && gaze.x >= 0 && gaze.x <= 1
        && gaze.y >= 0 && gaze.y <= 1
        && gazeDistancePx(gaze, dot) <= radiusPx;

      if (hit) {
        dwellStartedAt ??= performance.now();
        if (state.sampleSerial !== lastCountedSerial) {
          lastCountedSerial = state.sampleSerial;
          hitSamples += 1;
        }
        const progress = Math.min(1, (performance.now() - dwellStartedAt) / VALIDATION_DWELL_MS);
        dot.element.classList.add('is-holding');
        dot.element.style.setProperty('--dwell-progress', `${progress * 360}deg`);
        elements.targetMessage.textContent = 'Gaze found - hold steady.';
        if (progress >= 1 && hitSamples >= 4) return;
      } else {
        dwellStartedAt = null;
        hitSamples = 0;
        dot.element.classList.remove('is-holding');
        dot.element.style.setProperty('--dwell-progress', '0deg');
        elements.targetMessage.textContent = performance.now() - startedAt > 8_000
          ? 'Still waiting for your gaze. Keep your head still and look at the centre of the glowing dot.'
          : 'Look at the glowing dot. It disappears only after your measured gaze reaches it.';
      }
      await wait(35);
    }

    dot.element.classList.add('is-error');
    throw new ApiError(
      'Your measured gaze did not reach this dot reliably. Check position and lighting, then run calibration again.',
      'GAZE_DWELL_TIMEOUT',
    );
  }

  function validationTargets(order) {
    return order.map((dot, index) => ({
      target_id: `simple-check-${String(index + 1).padStart(2, '0')}`,
      x: dot.x,
      y: dot.y,
      role: 'scored',
      block: 1,
    }));
  }

  async function runValidation(token, order, seed) {
    assertCurrentRun(token);
    state.accuracyActive = true;
    state.workflowState = 'validation';
    document.body.dataset.workflowState = 'validation';
    elements.targetView.dataset.phase = 'validation';
    elements.targetPhaseLabel.textContent = 'AUTOMATIC ACCURACY CHECK';
    elements.targetHeading.textContent = 'Now let your gaze clear each dot';
    elements.targetInstruction.textContent =
      'The glowing dot disappears only after calibrated gaze reaches it and the recorder captures a stable sample.';
    elements.targetHoldHint.textContent = 'No clicking is needed. Keep looking until each dot fades.';
    resetDots();

    if (!document.fullscreenElement) {
      throw new ApiError('Fullscreen was closed. Validation must restart in fullscreen.', 'FULLSCREEN_REQUIRED');
    }
    const renderedOrder = await measureRenderedDots(order);
    const viewport = currentViewport();
    state.accuracyViewport = viewport;
    const targets = validationTargets(renderedOrder);
    const started = await api('/api/accuracy/start', {
      method: 'POST',
      body: {
        protocol: PROTOCOL,
        mode: MODE,
        sequence_seed: seed,
        fullscreen: true,
        viewport,
        geometry: null,
        settle_ms: 450,
        capture_ms: 1_500,
        warmup_ms: 180,
        targets,
        expected_session_id: state.ownedSessionId,
      },
    });
    absorbStatus(started);
    assertCurrentRun(token);

    for (let index = 0; index < renderedOrder.length; index += 1) {
      assertCurrentRun(token);
      const dot = renderedOrder[index];
      const target = targets[index];
      activateDot(dot, index, renderedOrder.length);
      elements.targetMessage.textContent = 'Look at the glowing dot.';
      await wait(250);
      await waitForValidationDwell(token, dot);
      assertCurrentRun(token);
      elements.targetMessage.textContent = 'Gaze found - measuring accuracy and precision...';
      dot.element.classList.add('is-holding');
      const captureViewport = currentViewport();
      if (!sameViewport(viewport, captureViewport)) {
        throw new ApiError('The fullscreen size changed. A fresh accuracy check is required.', 'VIEWPORT_CHANGED');
      }
      const captured = await api('/api/accuracy/point', {
        method: 'POST',
        body: {
          target_id: target.target_id,
          viewport: captureViewport,
          client_painted_at_utc: new Date().toISOString(),
          client_painted_monotonic_ms: performance.now(),
          expected_session_id: state.ownedSessionId,
        },
      });
      absorbStatus(captured);
      assertCurrentRun(token);
      completeDot(dot, index + 1, renderedOrder.length);
      elements.targetMessage.textContent = `Accuracy point ${index + 1} captured.`;
      await wait(220);
    }

    elements.targetHeading.textContent = 'Checking calibration quality';
    elements.targetInstruction.textContent = 'The recorder is calculating accuracy, precision, and valid-eye coverage.';
    elements.targetMessage.textContent = 'Finishing the independent nine-dot check...';
    const finished = await api('/api/accuracy/finish', {
      method: 'POST',
      body: { expected_session_id: state.ownedSessionId },
    });
    absorbStatus(finished);
    assertCurrentRun(token);
    state.accuracyActive = false;
    state.accuracyViewport = null;
    return finished.report;
  }

  async function runQuickAccuracyTest(token, seed) {
    assertCurrentRun(token);
    state.accuracyActive = true;
    state.workflowState = 'validation';
    document.body.dataset.workflowState = 'validation';
    elements.targetView.dataset.phase = 'validation';
    elements.targetPhaseLabel.textContent = 'SHORT ACCURACY TEST';
    elements.targetHeading.textContent = 'Look at each glowing point';
    elements.targetInstruction.textContent =
      'Keep looking at the active point. Each capture uses fixed timing so the result is not biased toward only good gaze samples.';
    elements.targetHoldHint.textContent =
      'The centre repeats to check stability. No clicking is needed.';
    resetDots();

    if (!document.fullscreenElement) {
      throw new ApiError(
        'Fullscreen was closed. The accuracy test must restart in fullscreen.',
        'FULLSCREEN_REQUIRED',
      );
    }

    const presentations = quickAccuracyPresentations(seed);
    showOnlyTargetDots(presentations.map((presentation) => presentation.dot));
    const renderedDots = await measureRenderedDots(
      presentations.map((presentation) => presentation.dot),
    );
    const renderedPresentations = presentations.map((presentation, index) => ({
      ...presentation,
      dot: renderedDots[index],
    }));
    const viewport = currentViewport();
    state.accuracyViewport = viewport;
    const targets = renderedPresentations.map((presentation, index) => ({
      target_id: presentation.targetId,
      x: presentation.dot.x,
      y: presentation.dot.y,
      role: presentation.role,
      block: index === 0 || index === renderedPresentations.length - 1 ? 0 : 1,
    }));

    const started = await api('/api/accuracy/start', {
      method: 'POST',
      body: {
        protocol: QUICK_ACCURACY_PROTOCOL,
        mode: QUICK_ACCURACY_MODE,
        sequence_seed: seed,
        fullscreen: true,
        viewport,
        geometry: null,
        settle_ms: QUICK_ACCURACY_SETTLE_MS,
        capture_ms: QUICK_ACCURACY_CAPTURE_MS,
        warmup_ms: QUICK_ACCURACY_WARMUP_MS,
        targets,
        expected_session_id: state.ownedSessionId,
      },
    });
    absorbStatus(started);
    assertCurrentRun(token);

    for (let index = 0; index < renderedPresentations.length; index += 1) {
      assertCurrentRun(token);
      const presentation = renderedPresentations[index];
      const target = targets[index];
      activateDot(presentation.dot, index, renderedPresentations.length);
      elements.targetMessage.textContent =
        presentation.role === 'scored'
          ? 'Keep looking at the centre of the glowing point.'
          : 'Look at the centre point for the stability check.';
      await nextPaint();
      requireStableWorkflowViewport();
      const paintedAtUtc = new Date().toISOString();
      const paintedAtMonotonic = performance.now();
      await wait(250);
      assertCurrentRun(token);
      requireStableWorkflowViewport();
      elements.targetMessage.textContent = 'Measuring target error and gaze stability...';
      presentation.dot.element.classList.add('is-holding');
      const captured = await api('/api/accuracy/point', {
        method: 'POST',
        body: {
          target_id: target.target_id,
          viewport: currentViewport(),
          client_painted_at_utc: paintedAtUtc,
          client_painted_monotonic_ms: paintedAtMonotonic,
          expected_session_id: state.ownedSessionId,
        },
      });
      absorbStatus(captured);
      assertCurrentRun(token);
      completeDot(presentation.dot, index + 1, renderedPresentations.length);
      elements.targetMessage.textContent = `Measurement ${index + 1} of ${renderedPresentations.length} captured.`;
      await wait(180);
    }

    elements.targetHeading.textContent = 'Calculating your result';
    elements.targetInstruction.textContent =
      'The recorder is calculating target error, precision, valid-eye coverage, and centre stability.';
    elements.targetMessage.textContent = 'Saving the short accuracy report...';
    const finished = await api('/api/accuracy/finish', {
      method: 'POST',
      body: { expected_session_id: state.ownedSessionId },
    });
    absorbStatus(finished);
    assertCurrentRun(token);
    state.accuracyActive = false;
    state.accuracyViewport = null;
    state.lastAccuracyReport = finished.report;
    return finished.report;
  }

  function reportFailureMessage(report) {
    const outcome = report?.summary?.diagnostic_outcome;
    const failed = Array.isArray(outcome?.failed_check_ids) ? outcome.failed_check_ids : [];
    const medianPx = report?.summary?.accuracy_across_points?.viewport_px?.median;
    const precisionPx = report?.summary?.precision_across_points?.rms_sample_to_sample_viewport_px?.median;
    const details = [];
    if (finite(medianPx)) details.push(`median target error ${medianPx.toFixed(0)} px`);
    if (finite(precisionPx)) details.push(`median precision ${precisionPx.toFixed(0)} px`);
    if (failed.length) details.push(`${failed.length} quality check${failed.length === 1 ? '' : 's'} need attention`);
    return `Calibration needs another pass${details.length ? ` (${details.join(', ')})` : ''}. Adjust position, lighting, or reflections, then try again. Saved gaze is never moved to make this test pass.`;
  }

  async function beginActualRecording(token, report) {
    assertCurrentRun(token);
    await postContext({
      phase: 'recording',
      trial_id: null,
      target_id: null,
      target_x_norm: null,
      target_y_norm: null,
      marker: 'actual_recording_started',
    });
    await postEvent('actual_recording_started', 'actual_recording_started', {
      participant_id: state.participantId,
      calibration_profile_id: report?.calibration_profile?.id ?? null,
      accuracy_test_id: report?.test_id ?? null,
      local_accuracy_check_passed: true,
    });
    assertCurrentRun(token);

    elements.targetPhaseLabel.textContent = 'CALIBRATION READY';
    elements.targetHeading.textContent = 'Recording will start now';
    elements.targetInstruction.textContent = 'The automatic calibration and independent check both completed.';
    elements.targetMessage.textContent = 'Opening the live gaze visualizer...';
    await wait(650);
    assertCurrentRun(token);

    state.recordingStartedAt = performance.now();
    elements.recordingParticipant.textContent = state.participantId;
    elements.recordingStatus.classList.add('is-recording');
    setView(elements.recordingView, 'recording');
    startRecordingClock();
    startVisualizer();
    elements.stopSaveButton.focus();
    announce('Calibration passed. Recording has started.');
  }

  async function cleanupActivePhases(
    reason,
    { allowRestartRequired = false, expectedSessionId } = {},
  ) {
    let restartWarning = null;
    if (state.pendingSessionStart) {
      try {
        await state.pendingSessionStart;
      } catch {
        // A failed start creates no session; status reconciliation below is authoritative.
      }
    }
    if (expectedSessionId === null && state.ownedSessionId) {
      expectedSessionId = state.ownedSessionId;
    }
    let status = await refreshStatus({ quiet: true });
    if (!status) {
      throw new ApiError(
        'The local recorder is unreachable, so calibration and save state cannot be verified.',
        'RECORDER_UNREACHABLE',
      );
    }
    assertSessionOwnership(status, expectedSessionId);
    const accuracyState = normalizedState(status?.accuracy?.state);
    if (ACTIVE_ACCURACY_STATES.has(accuracyState)) {
      assertSessionOwnership(status, expectedSessionId);
      try {
        const result = await api('/api/accuracy/cancel', {
          method: 'POST',
          body: {
            reason,
            expected_session_id: expectedSessionId || undefined,
          },
        });
        absorbStatus(result);
      } catch (error) {
        if (!['ACCURACY_NOT_ACTIVE', 'ACCURACY_CANCELLED'].includes(error.code)) throw error;
      }
    }
    state.accuracyActive = false;
    state.accuracyViewport = null;

    status = await refreshStatus({ quiet: true });
    if (!status) {
      throw new ApiError(
        'The local recorder is unreachable, so the device calibration state cannot be verified.',
        'RECORDER_UNREACHABLE',
      );
    }
    assertSessionOwnership(status, expectedSessionId);
    let calibrationState = normalizedState(status?.calibration?.state);
    if (status?.calibration?.requires_daemon_restart === true) {
      restartWarning = status.calibration.last_error
        || 'Restart the eye-tracker launcher before another calibration.';
      if (!allowRestartRequired) {
        throw new ApiError(restartWarning, 'DAEMON_RESTART_REQUIRED');
      }
      state.calibrationActive = false;
      return { restartRequired: true, warning: restartWarning };
    }
    if (calibrationState === 'finishing') {
      const deadline = performance.now() + 15_000;
      while (calibrationState === 'finishing' && performance.now() < deadline) {
        await wait(200);
        status = await refreshStatus({ quiet: true });
        if (!status) {
          throw new ApiError(
            'The recorder became unreachable while calibration was finishing.',
            'RECORDER_UNREACHABLE',
          );
        }
        calibrationState = normalizedState(status?.calibration?.state);
      }
      if (calibrationState === 'finishing') {
        throw new ApiError(
          'Calibration is still finishing. Keep the tracker connected and try Stop & save again in a few seconds.',
          'CALIBRATION_FINISH_PENDING',
        );
      }
    }
    if (['starting', 'collecting', 'error'].includes(calibrationState)) {
      status = await refreshStatus({ quiet: true });
      if (!status) {
        throw new ApiError(
          'The recorder became unreachable before calibration could be cancelled.',
          'RECORDER_UNREACHABLE',
        );
      }
      assertSessionOwnership(status, expectedSessionId);
      try {
        const result = await api('/api/calibration/cancel', {
          method: 'POST',
          body: {
            reason,
            expected_session_id: expectedSessionId || undefined,
          },
        });
        absorbStatus(result);
        const calibration = result.calibration || {};
        if (
          calibration.requires_daemon_restart === true
          || calibration.requiresDaemonRestart === true
        ) {
          restartWarning = calibration.warning || calibration.last_error
            || 'The calibration realm did not close safely. Stop and restart the eye-tracker launcher before another participant.';
          if (!allowRestartRequired) {
            throw new ApiError(restartWarning, 'DAEMON_RESTART_REQUIRED');
          }
        }
      } catch (error) {
        if (error.code !== 'CALIBRATION_NOT_ACTIVE') throw error;
      }
    }
    state.calibrationActive = false;
    return { restartRequired: Boolean(restartWarning), warning: restartWarning };
  }

  async function startBackendSession(token, { mode = state.workflowMode } = {}) {
    const accuracyOnly = mode === 'accuracy-only';
    const startPromise = api('/api/session/start', {
      method: 'POST',
      body: {
        participant_id: state.participantId,
        session_label: accuracyOnly ? 'accuracy-check' : 'guided-recording',
        metadata: {
          workflow: accuracyOnly
            ? 'simple-standalone-accuracy-v1'
            : 'simple-auto-calibration-v1',
          workflow_mode: mode,
          calibration_before_task: true,
          browser_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
          viewport_px: [window.innerWidth, window.innerHeight],
          screen_px: [window.screen.width, window.screen.height],
          raw_gaze_coordinates_preserved: true,
        },
      },
    });
    state.pendingSessionStart = startPromise;
    let result;
    try {
      result = await startPromise;
    } finally {
      if (state.pendingSessionStart === startPromise) state.pendingSessionStart = null;
    }
    absorbStatus(result);
    state.session = result.session;
    state.ownedSessionId = result.session?.id ?? null;
    state.sessionDirectory = result.session?.directory ?? null;
    assertCurrentRun(token);
    await postContext({
      phase: 'setup',
      trial_id: null,
      target_id: null,
      target_x_norm: null,
      target_y_norm: null,
      marker: accuracyOnly ? 'accuracy_check_setup_started' : 'guided_setup_started',
    });
    const eventName = accuracyOnly ? 'standalone_accuracy_started' : 'guided_workflow_started';
    await postEvent(eventName, eventName, {
      participant_id: state.participantId,
      workflow_mode: mode,
    });
  }

  async function runGuidedWorkflow({ reuseSession = false } = {}) {
    const token = ++state.runToken;
    state.workflowMode = 'recording';
    state.retryHandler = null;
    state.backHandler = null;
    elements.errorDialog.hidden = true;
    setBackgroundInert(false);
    setView(elements.targetView, 'preflight');
    elements.targetView.dataset.phase = 'calibration';
    elements.cancelWorkflowButton.disabled = false;
    elements.cancelWorkflowButton.textContent = 'Cancel & save';
    resetDots();

    try {
      await enterFullscreen();
      elements.targetHeading.focus();
      assertCurrentRun(token);
      const readyStatus = await ensureTrackerReady(token);
      if (reuseSession) {
        if (!ownsActiveSession(readyStatus)) {
          throw new ApiError(
            'The active recording does not match this participant. Stop it before starting another participant.',
            'SESSION_OWNERSHIP_MISMATCH',
          );
        }
        await cleanupActivePhases('simple_workflow_retry', {
          expectedSessionId: state.ownedSessionId,
        });
        assertCurrentRun(token);
      } else {
        if (sessionIsActive(readyStatus?.session)) {
          await recoverExistingSession(readyStatus);
          return;
        }
        await cleanupActivePhases('simple_prestart_recovery');
        assertCurrentRun(token);
        await startBackendSession(token, { mode: 'recording' });
      }
      await waitForEyePosition(token);
      assertCurrentRun(token);

      const calibrationSeed = `${state.participantId}:calibration:${Date.now()}`;
      const calibrationOrder = orderedDots(calibrationSeed);
      await runCalibration(token, calibrationOrder);
      assertCurrentRun(token);

      const validationSeed = `${state.participantId}:validation:${Date.now()}`;
      const validationOrder = orderedDots(validationSeed);
      const report = await runValidation(token, validationOrder, validationSeed);
      assertCurrentRun(token);

      if (report?.summary?.diagnostic_outcome?.passed !== true) {
        throw new ApiError(reportFailureMessage(report), 'LOCAL_ACCURACY_CHECK_FAILED');
      }
      await beginActualRecording(token, report);
    } catch (error) {
      if (error.code === 'RUN_SUPERSEDED' || token !== state.runToken) return;
      if (error.code === 'SESSION_ACTIVE' && !state.ownedSessionId) {
        const status = await refreshStatus({ quiet: true });
        const adopted = status ? await recoverExistingSession(status) : false;
        if (!adopted) {
          await leaveFullscreen();
          await resetForNewSession();
        }
        return;
      }
      if (error.code === 'SESSION_OWNERSHIP_MISMATCH') {
        const status = await refreshStatus({ quiet: true });
        const adopted = status ? await recoverExistingSession(status) : false;
        if (!adopted) {
          await leaveFullscreen();
          await resetForNewSession();
        }
        return;
      }
      try {
        await cleanupActivePhases(
          `simple_workflow_error_${error.code || 'unknown'}`,
          { expectedSessionId: state.ownedSessionId || undefined },
        );
      } catch (cleanupError) {
        error = cleanupError;
      }
      const restartRequired = error.code === 'DAEMON_RESTART_REQUIRED';
      const ownedSessionActive = ownsActiveSession();
      showError(
        restartRequired
          ? 'Eye-tracker restart required'
          : error.code === 'LOCAL_ACCURACY_CHECK_FAILED'
            ? 'Calibration needs another try'
            : 'Calibration could not finish',
        error.message || 'Check the tracker and try again.',
        {
          retry: !restartRequired && ownedSessionActive ? retryGuidedWorkflow : null,
          retryLabel: ownedSessionActive ? 'Calibrate again' : 'Try again',
          backLabel: ownedSessionActive ? 'Stop & save setup' : 'Back to participant ID',
          back: restartRequired && !ownedSessionActive
            ? () => resetForRequiredRestart(error.message)
            : undefined,
        },
      );
    }
  }

  async function retryGuidedWorkflow() {
    elements.errorDialog.hidden = true;
    setView(elements.targetView, 'preflight');
    await runGuidedWorkflow({ reuseSession: true });
  }

  async function runStandaloneAccuracyWorkflow({ reuseSession = false } = {}) {
    const token = ++state.runToken;
    state.workflowMode = 'accuracy-only';
    state.lastAccuracyReport = null;
    state.retryHandler = null;
    state.backHandler = null;
    elements.errorDialog.hidden = true;
    setBackgroundInert(false);
    setView(elements.targetView, 'preflight');
    elements.targetView.dataset.phase = 'calibration';
    elements.cancelWorkflowButton.disabled = false;
    elements.cancelWorkflowButton.textContent = 'Cancel & save';
    resetDots();

    try {
      await enterFullscreen();
      elements.targetHeading.focus();
      assertCurrentRun(token);
      const readyStatus = await ensureTrackerReady(token);
      if (reuseSession) {
        if (
          !ownsActiveSession(readyStatus)
          || readyStatus.session?.session_label !== 'accuracy-check'
        ) {
          throw new ApiError(
            'The active session is not this accuracy check. This page will not change it.',
            'SESSION_OWNERSHIP_MISMATCH',
          );
        }
        await cleanupActivePhases('standalone_accuracy_retry', {
          expectedSessionId: state.ownedSessionId,
        });
        assertCurrentRun(token);
      } else {
        if (sessionIsActive(readyStatus?.session)) {
          await recoverExistingSession(readyStatus);
          return;
        }
        await cleanupActivePhases('standalone_accuracy_prestart_recovery');
        assertCurrentRun(token);
        await startBackendSession(token, { mode: 'accuracy-only' });
      }

      await waitForEyePosition(token);
      assertCurrentRun(token);

      const calibrationSeed = `${state.participantId}:quick-calibration:${Date.now()}`;
      await runCalibration(token, orderedDots(calibrationSeed));
      assertCurrentRun(token);

      const accuracySeed = `${state.participantId}:quick-accuracy:${Date.now()}`;
      const report = await runQuickAccuracyTest(token, accuracySeed);
      assertCurrentRun(token);

      await postContext({
        phase: 'complete',
        trial_id: null,
        target_id: null,
        target_x_norm: null,
        target_y_norm: null,
        marker: 'standalone_accuracy_complete',
      });
      await postEvent(
        'standalone_accuracy_completed',
        'standalone_accuracy_completed',
        {
          participant_id: state.participantId,
          accuracy_test_id: report?.test_id ?? null,
          local_accuracy_check_passed:
            report?.summary?.diagnostic_outcome?.passed === true,
        },
      );
      assertCurrentRun(token);
      await stopAndSave('accuracy_test_complete', { accuracyReport: report });
    } catch (error) {
      if (error.code === 'RUN_SUPERSEDED' || token !== state.runToken) return;
      if (
        (error.code === 'SESSION_ACTIVE' && !state.ownedSessionId)
        || error.code === 'SESSION_OWNERSHIP_MISMATCH'
      ) {
        const status = await refreshStatus({ quiet: true });
        const adopted = status ? await recoverExistingSession(status) : false;
        if (!adopted) {
          await leaveFullscreen();
          await resetForNewSession();
        }
        return;
      }
      try {
        await cleanupActivePhases(
          `standalone_accuracy_error_${error.code || 'unknown'}`,
          { expectedSessionId: state.ownedSessionId || undefined },
        );
      } catch (cleanupError) {
        error = cleanupError;
      }
      const restartRequired = error.code === 'DAEMON_RESTART_REQUIRED';
      const ownedSessionActive = ownsActiveSession();
      showError(
        restartRequired ? 'Eye-tracker restart required' : 'Accuracy test interrupted',
        error.message || 'Check the tracker and try the calibration and test again.',
        {
          retry:
            !restartRequired && ownedSessionActive
              ? retryStandaloneAccuracyWorkflow
              : null,
          retryLabel: 'Calibrate & test again',
          backLabel: ownedSessionActive
            ? 'Cancel & save test data'
            : 'Back to participant ID',
          back:
            restartRequired && !ownedSessionActive
              ? () => resetForRequiredRestart(error.message)
              : undefined,
        },
      );
    }
  }

  async function retryStandaloneAccuracyWorkflow() {
    elements.errorDialog.hidden = true;
    setView(elements.targetView, 'preflight');
    await runStandaloneAccuracyWorkflow({ reuseSession: true });
  }

  function showError(title, message, options = {}) {
    elements.errorTitle.textContent = title;
    elements.errorMessage.textContent = message;
    state.retryHandler = options.retry ?? null;
    state.backHandler = options.back ?? (
      sessionIsActive()
        ? () => stopAndSave(
            state.workflowMode === 'accuracy-only'
              ? 'operator_cancelled_accuracy_test'
              : 'operator_cancelled_setup',
          )
        : async () => {
            await leaveFullscreen();
            await resetForNewSession();
          }
    );
    elements.retryWorkflowButton.hidden = !state.retryHandler;
    elements.retryWorkflowButton.textContent = options.retryLabel || 'Try again';
    elements.backToSetupButton.hidden = options.hideBack === true;
    elements.backToSetupButton.textContent = options.backLabel || 'Back to participant ID';
    elements.errorDialog.hidden = false;
    setBackgroundInert(true);
    window.setTimeout(() => {
      const focusTarget = state.retryHandler ? elements.retryWorkflowButton : elements.backToSetupButton;
      focusTarget.focus();
    }, 0);
    announce(`${title}. ${message}`);
  }

  function formatDuration(milliseconds) {
    const seconds = Math.max(0, Math.floor(milliseconds / 1_000));
    const hours = Math.floor(seconds / 3_600);
    const minutes = Math.floor(seconds % 3_600 / 60);
    const remainder = seconds % 60;
    return [hours, minutes, remainder].map((value) => String(value).padStart(2, '0')).join(':');
  }

  function startRecordingClock() {
    stopRecordingClock();
    const update = () => {
      const elapsed = performance.now() - (state.recordingStartedAt ?? performance.now());
      elements.recordingTimer.textContent = formatDuration(elapsed);
      elements.recordingTimer.dateTime = `PT${Math.max(0, Math.floor(elapsed / 1_000))}S`;
    };
    update();
    state.recordingTimerId = window.setInterval(update, 250);
  }

  function stopRecordingClock() {
    if (state.recordingTimerId != null) window.clearInterval(state.recordingTimerId);
    state.recordingTimerId = null;
  }

  function resizeCanvas() {
    const canvas = elements.liveGazeCanvas;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const context = canvas.getContext('2d');
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { context, width, height };
  }

  function drawVisualizer() {
    state.drawFrameId = null;
    if (state.workflowState !== 'recording') return;
    const { context, width, height } = resizeCanvas();
    context.clearRect(0, 0, width, height);
    const now = performance.now();

    for (const item of state.trail) {
      if (!finite(item.x) || !finite(item.y) || item.x < 0 || item.x > 1 || item.y < 0 || item.y > 1) continue;
      const age = Math.min(1, (now - item.t) / 2_400);
      context.beginPath();
      context.arc(item.x * width, item.y * height, 4 + (1 - age) * 5, 0, Math.PI * 2);
      context.fillStyle = `rgba(103, 245, 206, ${Math.max(0, (1 - age) * 0.25)})`;
      context.fill();
    }

    const sample = state.latestSample;
    const gaze = finiteGaze(sample);
    const valid = sample?.validity_L === 0 || sample?.validity_R === 0;
    if (!gaze || !valid) return;
    const x = Math.max(24, Math.min(width - 24, gaze.x * width));
    const y = Math.max(24, Math.min(height - 24, gaze.y * height));
    const gradient = context.createRadialGradient(x, y, 2, x, y, 42);
    gradient.addColorStop(0, 'rgba(236,255,250,0.95)');
    gradient.addColorStop(0.18, 'rgba(103,245,206,0.90)');
    gradient.addColorStop(0.55, 'rgba(103,245,206,0.20)');
    gradient.addColorStop(1, 'rgba(103,245,206,0)');
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(x, y, 42, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.arc(x, y, 7, 0, Math.PI * 2);
    context.fillStyle = '#f0fffb';
    context.fill();
  }

  function queueVisualizerDraw() {
    if (state.drawFrameId == null) state.drawFrameId = requestAnimationFrame(drawVisualizer);
  }

  function startVisualizer() {
    state.trail.length = 0;
    elements.liveGazeEmpty.hidden = false;
    queueVisualizerDraw();
  }

  function stopVisualizer() {
    if (state.drawFrameId != null) cancelAnimationFrame(state.drawFrameId);
    state.drawFrameId = null;
    state.trail.length = 0;
  }

  function formatErrorMetric(viewportPx, diagonalFraction) {
    if (!finite(viewportPx)) return 'Not available';
    const pixels = viewportPx < 10 ? viewportPx.toFixed(1) : viewportPx.toFixed(0);
    return finite(diagonalFraction)
      ? `${pixels} CSS viewport px · ${(diagonalFraction * 100).toFixed(2)}% viewport diagonal`
      : `${pixels} CSS viewport px`;
  }

  function compactErrorMetric(viewportPx, diagonalFraction) {
    if (!finite(viewportPx)) return 'Not available';
    const pixels = viewportPx < 10 ? viewportPx.toFixed(1) : viewportPx.toFixed(0);
    return finite(diagonalFraction)
      ? `${pixels} CSS px · ${(diagonalFraction * 100).toFixed(2)}% diag`
      : `${pixels} CSS px`;
  }

  function reportTableMetricLines(viewportPx, diagonalFraction) {
    if (!finite(viewportPx)) return ['Not available'];
    const pixels = viewportPx < 10 ? viewportPx.toFixed(1) : viewportPx.toFixed(0);
    const lines = [`${pixels} CSS px`];
    if (finite(diagonalFraction)) {
      lines.push(`${(diagonalFraction * 100).toFixed(2)}% diagonal`);
    }
    return lines;
  }

  function accuracyOutcomeView(report) {
    const summary = report?.summary ?? {};
    const outcome = summary.diagnostic_outcome ?? {};
    const code = String(outcome.code ?? '');
    const incomplete =
      summary.run_complete !== true
      || code === 'incomplete_local_experimental_test'
      || code === 'insufficient_valid_data_for_local_experimental_test';
    if (outcome.passed === true) {
      return {
        kind: 'pass',
        className: 'is-pass',
        label: 'LOCAL CHECK PASSED',
        title: 'Accuracy check passed',
        summary:
          'This calibration and tracker setup meet the recorder’s local experimental limits.',
      };
    }
    if (incomplete) {
      return {
        kind: 'incomplete',
        className: 'is-incomplete',
        label: 'NOT ENOUGH VALID DATA',
        title: 'Test could not be scored',
        summary:
          'There were not enough complete, stable both-eye samples. Adjust position or lighting and recalibrate.',
      };
    }
    return {
      kind: 'review',
      className: 'is-review',
      label: 'REVIEW SETUP',
      title: 'Recalibration recommended',
      summary:
        'The tracker produced a result, but target error or gaze stability needs improvement before recording.',
    };
  }

  function formatReportUtc(value) {
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return 'Not available';
    return new Date(timestamp).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
  }

  function formatReportDuration(report) {
    const started = Date.parse(report?.started_at_utc);
    const ended = Date.parse(report?.ended_at_utc);
    if (!Number.isFinite(started) || !Number.isFinite(ended) || ended < started) {
      return 'Not available';
    }
    return `${((ended - started) / 1_000).toFixed(1)} seconds`;
  }

  function finiteNormalizedPoint(point) {
    return point
      && finite(point.x)
      && finite(point.y)
      ? { x: point.x, y: point.y }
      : null;
  }

  function accuracyVisualPoints(report) {
    const points = Array.isArray(report?.points) ? report.points : [];
    let scoredIndex = 0;
    let anchorIndex = 0;
    return points.map((point, index) => {
      const anchor = point?.role === 'center_anchor';
      const label = anchor
        ? `A${++anchorIndex}`
        : `P${++scoredIndex}`;
      return {
        point,
        index,
        anchor,
        label,
        target: finiteNormalizedPoint(point?.target_norm ?? point?.target),
        gaze: finiteNormalizedPoint(point?.median_gaze_norm),
        cloud: Array.isArray(point?.sample_cloud_norm)
          ? point.sample_cloud_norm.map(finiteNormalizedPoint).filter(Boolean)
          : [],
      };
    });
  }

  function roundedRectPath(context, x, y, width, height, radius) {
    const usableRadius = Math.max(0, Math.min(radius, width / 2, height / 2));
    context.beginPath();
    context.moveTo(x + usableRadius, y);
    context.lineTo(x + width - usableRadius, y);
    context.quadraticCurveTo(x + width, y, x + width, y + usableRadius);
    context.lineTo(x + width, y + height - usableRadius);
    context.quadraticCurveTo(
      x + width,
      y + height,
      x + width - usableRadius,
      y + height,
    );
    context.lineTo(x + usableRadius, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - usableRadius);
    context.lineTo(x, y + usableRadius);
    context.quadraticCurveTo(x, y, x + usableRadius, y);
    context.closePath();
  }

  function drawAccuracyPlot(canvas, report, options = {}) {
    const width = Number.isInteger(options.width) ? options.width : 1_200;
    const viewportWidth = finite(report?.viewport?.width_px)
      && report.viewport.width_px > 0
      ? report.viewport.width_px
      : 16;
    const viewportHeight = finite(report?.viewport?.height_px)
      && report.viewport.height_px > 0
      ? report.viewport.height_px
      : 9;
    const height = Number.isInteger(options.height)
      ? options.height
      : Math.round(width * 9 / 16);
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    if (!context) return;
    const colors = {
      background: '#0a1d1a',
      surface: '#0f2823',
      grid: '#294b44',
      border: '#5d847a',
      text: '#effff9',
      muted: '#a6c5bd',
      target: '#ffd166',
      gaze: '#69f3c9',
      cloud: 'rgba(105, 243, 201, 0.24)',
      connector: 'rgba(203, 226, 219, 0.72)',
      anchor: '#ff9f68',
    };
    context.fillStyle = colors.background;
    context.fillRect(0, 0, width, height);

    const padding = Math.round(width * 0.055);
    const available = {
      x: padding,
      y: padding,
      width: width - padding * 2,
      height: height - padding * 2,
    };
    const viewportAspect = viewportWidth / viewportHeight;
    const availableAspect = available.width / available.height;
    const plot = availableAspect > viewportAspect
      ? {
          x: available.x + (available.width - available.height * viewportAspect) / 2,
          y: available.y,
          width: available.height * viewportAspect,
          height: available.height,
        }
      : {
          x: available.x,
          y: available.y + (available.height - available.width / viewportAspect) / 2,
          width: available.width,
          height: available.width / viewportAspect,
        };
    roundedRectPath(context, plot.x, plot.y, plot.width, plot.height, 18);
    context.fillStyle = colors.surface;
    context.fill();
    context.strokeStyle = colors.border;
    context.lineWidth = 2;
    context.stroke();

    const visualPoints = accuracyVisualPoints(report).filter((visual) => !visual.anchor);
    context.save();
    roundedRectPath(context, plot.x, plot.y, plot.width, plot.height, 18);
    context.clip();
    context.strokeStyle = colors.grid;
    context.lineWidth = 1;
    for (const fraction of [0.25, 0.5, 0.75]) {
      const x = plot.x + plot.width * fraction;
      const y = plot.y + plot.height * fraction;
      context.beginPath();
      context.moveTo(x, plot.y);
      context.lineTo(x, plot.y + plot.height);
      context.stroke();
      context.beginPath();
      context.moveTo(plot.x, y);
      context.lineTo(plot.x + plot.width, y);
      context.stroke();
    }

    const mapPoint = (point) => ({
      x: plot.x + point.x * plot.width,
      y: plot.y + point.y * plot.height,
    });
    for (const visual of visualPoints) {
      context.fillStyle = colors.cloud;
      for (const sample of visual.cloud) {
        const position = mapPoint(sample);
        context.beginPath();
        context.arc(position.x, position.y, 2.2, 0, Math.PI * 2);
        context.fill();
      }
    }

    for (const visual of visualPoints) {
      if (!visual.target || !visual.gaze) continue;
      const target = mapPoint(visual.target);
      const gaze = mapPoint(visual.gaze);
      context.strokeStyle = colors.connector;
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(target.x, target.y);
      context.lineTo(gaze.x, gaze.y);
      context.stroke();
    }
    context.restore();

    for (const visual of visualPoints) {
      if (!visual.target) continue;
      const target = {
        x: plot.x + visual.target.x * plot.width,
        y: plot.y + visual.target.y * plot.height,
      };
      context.strokeStyle = visual.anchor ? colors.anchor : colors.target;
      context.lineWidth = 3;
      context.beginPath();
      context.arc(target.x, target.y, visual.anchor ? 11 : 9, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.moveTo(target.x - 14, target.y);
      context.lineTo(target.x + 14, target.y);
      context.moveTo(target.x, target.y - 14);
      context.lineTo(target.x, target.y + 14);
      context.stroke();

      if (visual.gaze) {
        const gaze = {
          x: plot.x + visual.gaze.x * plot.width,
          y: plot.y + visual.gaze.y * plot.height,
        };
        context.save();
        context.translate(gaze.x, gaze.y);
        context.rotate(Math.PI / 4);
        context.fillStyle = colors.gaze;
        context.fillRect(-6.5, -6.5, 13, 13);
        context.strokeStyle = colors.background;
        context.lineWidth = 2;
        context.strokeRect(-6.5, -6.5, 13, 13);
        context.restore();
      }

      const centerOffset = Math.abs(visual.target.x - 0.5) < 0.08
        && Math.abs(visual.target.y - 0.5) < 0.12
        ? visual.index * 16 - 40
        : 0;
      context.font = '600 18px "Segoe UI", Arial, sans-serif';
      context.fillStyle = colors.text;
      context.fillText(
        visual.label,
        Math.max(plot.x + 6, Math.min(plot.x + plot.width - 32, target.x + 14)),
        Math.max(plot.y + 22, Math.min(plot.y + plot.height - 8, target.y - 12 + centerOffset)),
      );
    }

    context.fillStyle = colors.muted;
    context.font = '500 16px "Segoe UI", Arial, sans-serif';
    context.fillText('Top of tracked viewport', plot.x + 16, plot.y + 26);
  }

  function appendTableCell(row, value, className = '') {
    const cell = document.createElement('td');
    cell.textContent = value;
    if (className) cell.className = className;
    row.append(cell);
  }

  function renderAccuracyPointTable(report) {
    const body = elements.accuracyPointTableBody;
    body.replaceChildren();
    const scored = accuracyVisualPoints(report).filter((visual) => !visual.anchor);
    if (!scored.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 6;
      cell.textContent = 'No scored point details were available.';
      row.append(cell);
      body.append(row);
      return;
    }
    for (const visual of scored) {
      const point = visual.point;
      const target = visual.target;
      const error = point?.accuracy?.robust_median_gaze_to_target;
      const precision = point?.precision?.rms_sample_to_sample;
      const validity = point?.ratios?.analyzed_binocular_ratio;
      const samples = point?.counts?.analyzed_binocular_samples;
      const row = document.createElement('tr');
      appendTableCell(row, visual.label);
      appendTableCell(
        row,
        target
          ? `${(target.x * 100).toFixed(1)}%, ${(target.y * 100).toFixed(1)}%`
          : 'Not available',
      );
      appendTableCell(
        row,
        compactErrorMetric(
          error?.viewport_px,
          error?.viewport_diagonal_fraction,
        ),
        'numeric-cell',
      );
      appendTableCell(
        row,
        compactErrorMetric(
          precision?.viewport_px,
          precision?.viewport_diagonal_fraction,
        ),
        'numeric-cell',
      );
      appendTableCell(
        row,
        finite(validity) ? `${(validity * 100).toFixed(0)}%` : 'Not available',
        'numeric-cell',
      );
      appendTableCell(
        row,
        Number.isInteger(samples) ? String(samples) : 'Not available',
        'numeric-cell',
      );
      body.append(row);
    }
  }

  function drawWrappedText(context, text, x, y, maxWidth, lineHeight, maxLines = 3) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (context.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    const visible = lines.slice(0, maxLines);
    if (lines.length > maxLines) {
      let last = visible.at(-1);
      while (last && context.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1);
      }
      visible[visible.length - 1] = `${last}…`;
    }
    visible.forEach((line, index) => context.fillText(line, x, y + index * lineHeight));
    return visible.length;
  }

  function drawReportMetricCard(context, x, y, width, label, value) {
    roundedRectPath(context, x, y, width, 104, 16);
    context.fillStyle = '#102923';
    context.fill();
    context.strokeStyle = '#31544b';
    context.lineWidth = 2;
    context.stroke();
    context.fillStyle = '#9fbfb7';
    context.font = '500 20px "Segoe UI", Arial, sans-serif';
    context.fillText(label, x + 24, y + 34);
    context.fillStyle = '#effff9';
    context.font = '600 27px "Segoe UI", Arial, sans-serif';
    context.fillText(value, x + 24, y + 76);
  }

  function createAccuracyReportCanvas(report) {
    const canvas = document.createElement('canvas');
    canvas.width = 2_000;
    canvas.height = 1_520;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not create the report image.');

    const summary = report?.summary ?? {};
    const accuracy = summary.accuracy_across_points ?? {};
    const precision = summary.precision_across_points ?? {};
    const outcome = accuracyOutcomeView(report);
    const validity = summary.validity?.overall_analyzed_binocular_ratio;
    const drift = summary.center_drift?.radial;
    const protocolCounts = summary.protocol_point_counts ?? {};
    const metrics = [
      [
        'Typical target error',
        compactErrorMetric(
          accuracy.viewport_px?.median,
          accuracy.viewport_diagonal_fraction?.median,
        ),
      ],
      [
        'Worst target error',
        compactErrorMetric(
          accuracy.viewport_px?.worst,
          accuracy.viewport_diagonal_fraction?.worst,
        ),
      ],
      [
        'Gaze stability',
        compactErrorMetric(
          precision.rms_sample_to_sample_viewport_px?.median,
          precision.rms_sample_to_sample_viewport_diagonal_fraction?.median,
        ),
      ],
      [
        'Both-eye data used',
        finite(validity) ? `${(validity * 100).toFixed(0)}%` : 'Not available',
      ],
      [
        'Centre repeat shift',
        compactErrorMetric(
          drift?.viewport_px,
          drift?.viewport_diagonal_fraction,
        ),
      ],
      [
        'Measurements',
        Number.isInteger(protocolCounts.total)
          ? `${protocolCounts.total} captured · ${protocolCounts.scored} scored`
          : `${summary.completed_point_count ?? 0} scored`,
      ],
    ];

    context.fillStyle = '#071714';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#69f3c9';
    context.fillRect(0, 0, canvas.width, 12);
    context.fillStyle = '#effff9';
    context.font = '600 46px "Segoe UI", Arial, sans-serif';
    context.fillText('ET5 Accuracy Report', 80, 82);
    context.fillStyle = '#9fbfb7';
    context.font = '500 22px "Segoe UI", Arial, sans-serif';
    context.fillText(
      `Participant ${state.participantId || 'not recorded'} · ${formatReportUtc(report?.ended_at_utc)}`,
      80,
      124,
    );
    context.fillText(
      `Duration ${formatReportDuration(report)} · Test ${report?.test_id ?? 'not available'}`,
      80,
      158,
    );

    const statusColor = outcome.kind === 'pass'
      ? '#4fd59a'
      : outcome.kind === 'review' ? '#ffb45f' : '#ff7777';
    roundedRectPath(context, 1_540, 52, 380, 82, 41);
    context.fillStyle = statusColor;
    context.fill();
    context.fillStyle = '#071714';
    context.font = '700 22px "Segoe UI", Arial, sans-serif';
    context.textAlign = 'center';
    context.fillText(outcome.label, 1_730, 102);
    context.textAlign = 'start';

    const cardWidth = 586;
    for (const [index, metric] of metrics.entries()) {
      const column = index % 3;
      const row = Math.floor(index / 3);
      drawReportMetricCard(
        context,
        80 + column * 620,
        205 + row * 124,
        cardWidth,
        metric[0],
        metric[1],
      );
    }

    context.fillStyle = '#effff9';
    context.font = '600 28px "Segoe UI", Arial, sans-serif';
    context.fillText('Target versus measured gaze', 80, 493);
    context.fillStyle = '#9fbfb7';
    context.font = '500 18px "Segoe UI", Arial, sans-serif';
    context.fillText(
      'Crosshair = target · green diamond = median gaze · pale dots = analyzed samples',
      80,
      523,
    );
    const plotCanvas = document.createElement('canvas');
    drawAccuracyPlot(plotCanvas, report, { width: 1_140, height: 640 });
    context.drawImage(plotCanvas, 80, 545, 1_140, 640);

    context.fillStyle = '#effff9';
    context.font = '600 28px "Segoe UI", Arial, sans-serif';
    context.fillText('Scored point details', 1_270, 493);
    const tableX = 1_270;
    const tableWidth = 650;
    const rows = accuracyVisualPoints(report).filter((visual) => !visual.anchor);
    const columns = [
      { x: 0, label: 'Point', width: 80 },
      { x: 80, label: 'Target error', width: 230 },
      { x: 310, label: 'Stability', width: 200 },
      { x: 510, label: 'Valid', width: 140 },
    ];
    roundedRectPath(context, tableX, 545, tableWidth, 72 + Math.max(1, rows.length) * 88, 16);
    context.fillStyle = '#0e2521';
    context.fill();
    context.strokeStyle = '#31544b';
    context.lineWidth = 2;
    context.stroke();
    context.fillStyle = '#9fbfb7';
    context.font = '600 18px "Segoe UI", Arial, sans-serif';
    columns.forEach((column) => {
      context.fillText(column.label, tableX + column.x + 18, 587);
    });
    context.strokeStyle = '#31544b';
    context.beginPath();
    context.moveTo(tableX, 615);
    context.lineTo(tableX + tableWidth, 615);
    context.stroke();

    if (!rows.length) {
      context.fillStyle = '#9fbfb7';
      context.font = '500 20px "Segoe UI", Arial, sans-serif';
      context.fillText('No scored point details available.', tableX + 18, 670);
    } else {
      rows.forEach((visual, index) => {
        const point = visual.point;
        const error = point?.accuracy?.robust_median_gaze_to_target;
        const stability = point?.precision?.rms_sample_to_sample;
        const validRatio = point?.ratios?.analyzed_binocular_ratio;
        const rowTop = 616 + index * 88;
        if (index % 2 === 1) {
          context.fillStyle = 'rgba(255, 255, 255, 0.025)';
          context.fillRect(tableX + 2, rowTop, tableWidth - 4, 88);
        }
        context.fillStyle = '#effff9';
        context.font = '600 21px "Segoe UI", Arial, sans-serif';
        context.fillText(visual.label, tableX + 18, rowTop + 52);
        context.font = '500 17px "Segoe UI", Arial, sans-serif';
        reportTableMetricLines(
          error?.viewport_px,
          error?.viewport_diagonal_fraction,
        ).forEach((line, lineIndex) => {
          context.fillText(line, tableX + 98, rowTop + 34 + lineIndex * 25);
        });
        reportTableMetricLines(
          stability?.viewport_px,
          stability?.viewport_diagonal_fraction,
        ).forEach((line, lineIndex) => {
          context.fillText(line, tableX + 328, rowTop + 34 + lineIndex * 25);
        });
        context.font = '500 19px "Segoe UI", Arial, sans-serif';
        context.fillText(
          finite(validRatio) ? `${(validRatio * 100).toFixed(0)}%` : 'N/A',
          tableX + 528,
          rowTop + 52,
        );
      });
    }

    context.fillStyle = '#9fbfb7';
    context.font = '500 19px "Segoe UI", Arial, sans-serif';
    drawWrappedText(
      context,
      'Local experimental diagnostic only — not Tobii certification or a validated-instrument accuracy claim. Centre repeat shift is informational. Raw gaze was not moved or corrected to make this result pass.',
      80,
      1_265,
      1_840,
      29,
      3,
    );
    context.fillStyle = '#6f9c91';
    context.font = '500 16px "Segoe UI", Arial, sans-serif';
    const viewport = report?.viewport ?? {};
    const timings = report?.timings ?? {};
    const calibrationProfile = report?.calibration_profile;
    const calibrationLabel = calibrationProfile && typeof calibrationProfile === 'object'
      ? (calibrationProfile.name ?? calibrationProfile.id ?? 'not available')
      : (calibrationProfile ?? 'not available');
    context.fillText(
      `Protocol ${report?.protocol ?? 'not available'} · mode ${report?.mode ?? 'not available'} · calibration ${calibrationLabel}`,
      80,
      1_342,
      1_840,
    );
    context.fillText(
      `Viewport ${viewport.width_px ?? '?'} × ${viewport.height_px ?? '?'} CSS px · DPR ${viewport.device_pixel_ratio ?? '?'} · fullscreen ${viewport.fullscreen === true ? 'yes' : viewport.fullscreen === false ? 'no' : '?'}`,
      80,
      1_370,
      1_840,
    );
    const warmupLabel = timings.warmup_ms == null ? '?' : String(timings.warmup_ms);
    context.fillText(
      `Settle ${timings.settle_ms ?? '?'} ms · capture ${timings.capture_ms ?? '?'} ms · warmup ${warmupLabel} ms · raw session ${report?.raw_session?.id ?? 'not available'}`,
      80,
      1_398,
      1_840,
    );
    context.fillStyle = '#6f9c91';
    context.font = '500 17px "Segoe UI", Arial, sans-serif';
    const savedFolder = state.sessionDirectory
      ? state.sessionDirectory.split(/[\\/]/).filter(Boolean).at(-1)
      : 'not available';
    const sourceJson = report?.test_id
      ? `accuracy-test_${report.test_id}.json`
      : 'not available';
    context.fillText(
      `Source JSON: ${sourceJson} · saved session: ${savedFolder}`,
      80,
      1_426,
      1_840,
    );
    context.textAlign = 'end';
    context.fillText('Generated by ET5 Research Recorder 0.5.0', 1_920, 1_478);
    context.textAlign = 'start';
    return canvas;
  }

  function safeFilenameFragment(value, fallback) {
    const cleaned = String(value ?? '')
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    return cleaned || fallback;
  }

  async function canvasPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('The browser did not produce a PNG image.'));
      }, 'image/png');
    });
  }

  async function downloadAccuracyReportPng() {
    if (!state.lastAccuracyReport) {
      elements.accuracyDownloadStatus.textContent =
        'The report data is not available. Run the accuracy test again.';
      return;
    }
    elements.downloadAccuracyPngButton.disabled = true;
    elements.accuracyDownloadStatus.textContent = 'Preparing the PNG report...';
    try {
      const reportCanvas = createAccuracyReportCanvas(state.lastAccuracyReport);
      const blob = await canvasPngBlob(reportCanvas);
      const participant = safeFilenameFragment(state.participantId, 'participant');
      const completedTimestamp = Date.parse(state.lastAccuracyReport.ended_at_utc);
      const completed = Number.isFinite(completedTimestamp)
        ? new Date(completedTimestamp)
            .toISOString()
            .replace(/[-:]/g, '')
            .replace(/\.\d{3}Z$/, 'Z')
        : 'completed';
      const testId = safeFilenameFragment(
        state.lastAccuracyReport.test_id,
        'test',
      ).slice(0, 8);
      const fileName = `ET5_accuracy_${participant}_${completed}_${testId}.png`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      elements.accuracyDownloadStatus.textContent = `Downloaded ${fileName}`;
      announce(`Accuracy report downloaded as ${fileName}`);
    } catch (error) {
      elements.accuracyDownloadStatus.textContent =
        `Could not create the PNG: ${error.message}`;
    } finally {
      elements.downloadAccuracyPngButton.disabled = false;
    }
  }

  function renderAccuracyResult(report, directory, restartWarning = null) {
    const summary = report?.summary ?? {};
    const outcome = accuracyOutcomeView(report);
    const verdictIcon = elements.accuracyVerdict.querySelector('.accuracy-verdict-icon');

    elements.accuracyVerdict.classList.remove('is-pass', 'is-review', 'is-incomplete');
    elements.accuracyVerdict.classList.add(outcome.className);
    verdictIcon.textContent = outcome.kind === 'pass' ? '✓' : '!';
    elements.accuracyVerdictLabel.textContent = outcome.label;
    elements.accuracyResultTitle.textContent = outcome.title;
    elements.accuracyResultSummary.textContent = outcome.summary;

    const accuracy = summary.accuracy_across_points ?? {};
    const precision = summary.precision_across_points ?? {};
    const medianPx = accuracy.viewport_px?.median;
    const medianFraction = accuracy.viewport_diagonal_fraction?.median;
    const worstPx = accuracy.viewport_px?.worst;
    const worstFraction = accuracy.viewport_diagonal_fraction?.worst;
    const precisionPx = precision.rms_sample_to_sample_viewport_px?.median;
    const precisionFraction =
      precision.rms_sample_to_sample_viewport_diagonal_fraction?.median;
    const validity = summary.validity?.overall_analyzed_binocular_ratio;
    const driftPx = summary.center_drift?.radial?.viewport_px;
    const driftFraction = summary.center_drift?.radial?.viewport_diagonal_fraction;

    elements.accuracyMedianError.textContent =
      formatErrorMetric(medianPx, medianFraction);
    elements.accuracyWorstError.textContent =
      formatErrorMetric(worstPx, worstFraction);
    elements.accuracyPrecision.textContent =
      formatErrorMetric(precisionPx, precisionFraction);
    elements.accuracyValidity.textContent =
      finite(validity) ? `${(validity * 100).toFixed(0)}%` : 'Not available';
    elements.accuracyCenterDrift.textContent =
      formatErrorMetric(driftPx, driftFraction);
    const protocolCounts = summary.protocol_point_counts ?? {};
    const totalCaptured = Number(protocolCounts.total);
    const scoredCaptured = Number(protocolCounts.scored);
    const centreRepeats = Number(protocolCounts.center_anchors);
    const hasProtocolCounts = [totalCaptured, scoredCaptured, centreRepeats]
      .every((value) => Number.isInteger(value) && value >= 0);
    if (hasProtocolCounts) {
      elements.accuracyPointCount.textContent =
        `${totalCaptured} captured (${scoredCaptured} scored + ${centreRepeats} centre repeat${centreRepeats === 1 ? '' : 's'})`;
    } else {
      const completed = Number(summary.completed_point_count);
      const expected = Number(summary.expected_point_count);
      elements.accuracyPointCount.textContent =
        Number.isFinite(completed) && Number.isFinite(expected)
          ? `${completed} of ${expected} scored`
          : 'Not available';
    }
    state.lastAccuracyReport = report;
    elements.accuracyReportParticipant.textContent =
      state.participantId || 'Not available';
    elements.accuracyReportDate.textContent = formatReportUtc(report?.ended_at_utc);
    elements.accuracyReportDuration.textContent = formatReportDuration(report);
    elements.accuracyReportTestId.textContent = report?.test_id ?? 'Not available';
    const cloudIsTruncated = Array.isArray(report?.points)
      && report.points.some((point) => point?.sample_cloud_truncated === true);
    elements.accuracyReportInterpretation.textContent = cloudIsTruncated
      ? 'Smaller target errors and a tighter sample cloud indicate better accuracy and stability. The plotted cloud is a stored subset; numerical metrics use every analyzed sample.'
      : 'Smaller target errors and a tighter sample cloud indicate better accuracy and stability. Both-eye sample use should be as high as possible.';
    elements.accuracyPlotCanvas.setAttribute(
      'aria-label',
      `${outcome.title}. Plot of five scored targets, measured median gaze positions, analyzed sample clouds, and target-to-gaze error connectors.`,
    );
    elements.accuracyDownloadStatus.textContent = '';
    drawAccuracyPlot(elements.accuracyPlotCanvas, report);
    renderAccuracyPointTable(report);
    elements.accuracyResultPath.textContent = directory;
    const reportFile = report?.test_id
      ? `accuracy-test_${report.test_id}.json`
      : 'accuracy-test_<id>.json';
    elements.accuracyResultNote.textContent = restartWarning
      ? `${restartWarning} The test data and ${reportFile} were saved first. Restart START_EYE_TRACKER.cmd before another calibration. Centre repeat drift is informational and is not a pass criterion.`
      : `Detailed report: ${reportFile}. This is a local experimental check, not Tobii certification or a validated-instrument accuracy claim. Centre repeat drift is informational and is not part of the pass/review verdict. Raw gaze is never moved to make the result pass.`;
  }

  async function stopAndSave(
    reason = 'operator_stop_and_save',
    { accuracyReport = null } = {},
  ) {
    if (state.stopping) return;
    state.stopping = true;
    ++state.runToken;
    stopRecordingClock();
    stopVisualizer();
    setBackgroundInert(true);
    elements.savingTitle.textContent = accuracyReport
      ? 'Saving the accuracy test...'
      : 'Saving the recording...';
    elements.savingMessage.textContent = 'Please keep this window open.';
    elements.savingOverlay.hidden = false;
    elements.errorDialog.hidden = true;
    elements.stopSaveButton.disabled = true;
    elements.cancelWorkflowButton.disabled = true;

    try {
      const cleanupResult = await cleanupActivePhases(reason, {
        allowRestartRequired: true,
        expectedSessionId: state.ownedSessionId,
      });
      const reconciled = await refreshStatus({ quiet: true });
      if (!reconciled) {
        throw new ApiError(
          'The recorder cannot be reached, so finalization cannot be confirmed.',
          'RECORDER_UNREACHABLE',
        );
      }
      const sessionIdToStop = state.ownedSessionId;
      let result;
      if (sessionIsActive(reconciled.session)) {
        if (!sessionIdToStop || reconciled.session.id !== sessionIdToStop) {
          throw new ApiError(
            'Another tab owns the active recording. This tab will not stop or change it.',
            'SESSION_OWNERSHIP_MISMATCH',
          );
        }
      } else if (sessionIdToStop && reconciled.last_session?.id === sessionIdToStop) {
        result = { session: reconciled.last_session };
      } else if (!sessionIdToStop) {
        elements.savingOverlay.hidden = true;
        if (cleanupResult.restartRequired) {
          showError(
            'Eye-tracker restart required',
            cleanupResult.warning,
            {
              retry: null,
              backLabel: 'Back to setup',
              back: () => resetForRequiredRestart(cleanupResult.warning),
            },
          );
        } else {
          await leaveFullscreen();
          await resetForNewSession();
        }
        return;
      } else {
        throw new ApiError(
          'This session is no longer active, but its exact finalization could not be confirmed.',
          'SESSION_FINALIZATION_UNCONFIRMED',
        );
      }
      if (!result) {
        try {
          result = await api('/api/session/stop', {
            method: 'POST',
            body: {
              reason,
              expected_session_id: sessionIdToStop,
            },
          });
          absorbStatus(result);
        } catch (error) {
          const statusAfterLostResponse = await refreshStatus({ quiet: true });
          if (!statusAfterLostResponse || sessionIsActive(statusAfterLostResponse.session)) throw error;
          if (statusAfterLostResponse.last_session?.id !== sessionIdToStop) {
            throw new ApiError(
              'The stop response was lost and the recorder did not confirm finalization of this exact session.',
              'SESSION_FINALIZATION_UNCONFIRMED',
            );
          }
          result = { session: statusAfterLostResponse.last_session };
        }
      }
      const session = result.session || state.status?.last_session;
      if (sessionIdToStop && session?.id !== sessionIdToStop) {
        throw new ApiError(
          'The recorder returned a different session, so this recording is not yet confirmed as saved.',
          'SESSION_FINALIZATION_UNCONFIRMED',
        );
      }
      if (!session?.directory) {
        throw new ApiError(
          'The recorder did not return a finalized recording folder.',
          'SESSION_DIRECTORY_MISSING',
        );
      }
      const directory = session.directory;
      state.sessionDirectory = directory;
      state.session = null;
      state.ownedSessionId = null;
      state.workflowState = accuracyReport ? 'accuracy-result' : 'saved';
      document.body.dataset.workflowState = state.workflowState;
      elements.savedFilePath.textContent = directory;
      elements.saveDialogTitle.textContent = cleanupResult.restartRequired
        ? 'Data saved - restart required'
        : reason.includes('accuracy_test')
          ? 'Accuracy-test data was saved'
          : reason.includes('setup') ? 'Setup data was saved' : 'Your eye data is safe';
      elements.saveDialogSummary.textContent = cleanupResult.restartRequired
        ? `${cleanupResult.warning} Your session files were finalized first; restart START_EYE_TRACKER.cmd before another participant.`
        : reason.includes('accuracy_test')
          ? 'The completed diagnostic samples, calibration events, and checksums were finalized in this project.'
          : reason.includes('setup')
            ? 'Calibration/setup samples and events were finalized in this project.'
            : 'All gaze, pupil, calibration, validation, event, metadata, and checksum files were finalized automatically.';
      elements.savingOverlay.hidden = true;
      await leaveFullscreen();
      if (accuracyReport) {
        renderAccuracyResult(
          accuracyReport,
          directory,
          cleanupResult.restartRequired ? cleanupResult.warning : null,
        );
        setBackgroundInert(false);
        setView(elements.accuracyResultView, 'accuracy-result');
        elements.accuracyResultTitle.focus();
        announce(
          `${elements.accuracyResultTitle.textContent}. Test data saved in ${directory}`,
        );
      } else {
        elements.saveDialog.hidden = false;
        setBackgroundInert(true);
        elements.newSessionButton.focus();
        announce(`Recording saved in ${directory}`);
      }
    } catch (error) {
      elements.savingOverlay.hidden = true;
      showError(
        'Saving needs attention',
        `${error.message} Keep the launcher running and use Stop & save again; do not unplug the tracker.`,
        {
          retry: () => stopAndSave(reason, { accuracyReport }),
          retryLabel: 'Try Stop & save again',
          hideBack: true,
        },
      );
    } finally {
      state.stopping = false;
      elements.stopSaveButton.disabled = false;
      elements.cancelWorkflowButton.disabled = false;
    }
  }

  function readParticipantId() {
    const participantId = elements.participantId.value.trim();
    elements.participantError.hidden = true;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(participantId)) {
      elements.participantError.textContent =
        'Use 1-64 letters, numbers, dots, underscores, or hyphens. Start with a letter or number.';
      elements.participantError.hidden = false;
      elements.participantId.setAttribute('aria-invalid', 'true');
      elements.participantId.focus();
      return null;
    }
    elements.participantId.removeAttribute('aria-invalid');
    return participantId;
  }

  async function handleParticipantSubmit(event) {
    event.preventDefault();
    const participantId = readParticipantId();
    if (!participantId) return;
    if (sessionIsActive()) {
      await recoverExistingSession(state.status);
      return;
    }

    state.participantId = participantId;
    setBusy(elements.startWorkflowButton, true, 'Starting...');
    elements.startAccuracyTestButton.disabled = true;
    try {
      await runGuidedWorkflow();
    } finally {
      setBusy(elements.startWorkflowButton, false);
      elements.startAccuracyTestButton.disabled = sessionIsActive();
    }
  }

  async function handleAccuracyTestStart() {
    const participantId = readParticipantId();
    if (!participantId) return;
    if (sessionIsActive()) {
      await recoverExistingSession(state.status);
      return;
    }

    state.participantId = participantId;
    setBusy(elements.startAccuracyTestButton, true, 'Starting accuracy test...');
    elements.startWorkflowButton.disabled = true;
    try {
      await runStandaloneAccuracyWorkflow();
    } finally {
      setBusy(elements.startAccuracyTestButton, false);
      elements.startWorkflowButton.disabled = sessionIsActive();
    }
  }

  function resetLocalSessionState({ preserveParticipantId = false } = {}) {
    const preservedParticipantId = preserveParticipantId
      ? state.participantId || elements.participantId.value.trim()
      : '';
    ++state.runToken;
    state.participantId = preservedParticipantId;
    state.session = null;
    state.ownedSessionId = null;
    state.pendingSessionStart = null;
    state.sessionDirectory = null;
    state.recordingStartedAt = null;
    state.workflowMode = 'recording';
    state.retryHandler = null;
    state.backHandler = null;
    state.calibrationActive = false;
    state.accuracyActive = false;
    state.accuracyViewport = null;
    state.lastAccuracyReport = null;
    state.workflowViewport = null;
    elements.saveDialog.hidden = true;
    elements.accuracyResultView.hidden = true;
    elements.errorDialog.hidden = true;
    elements.savingOverlay.hidden = true;
    setBackgroundInert(false);
    elements.participantId.value = preservedParticipantId;
    elements.participantId.removeAttribute('aria-invalid');
    elements.participantError.hidden = true;
    elements.recordingTimer.textContent = '00:00:00';
    elements.liveSampleCount.textContent = '0';
    elements.savedFilePath.textContent = 'recordings';
    elements.accuracyResultPath.textContent = 'recordings';
    elements.accuracyReportParticipant.textContent = '-';
    elements.accuracyReportDate.textContent = '-';
    elements.accuracyReportDuration.textContent = '-';
    elements.accuracyReportTestId.textContent = '-';
    elements.accuracyDownloadStatus.textContent = '';
    elements.accuracyPointTableBody.replaceChildren();
    const reportContext = elements.accuracyPlotCanvas.getContext('2d');
    reportContext?.clearRect(
      0,
      0,
      elements.accuracyPlotCanvas.width,
      elements.accuracyPlotCanvas.height,
    );
    resetDots();
    setView(elements.setupView, 'setup');
    return preservedParticipantId;
  }

  async function resetForNewSession(options = {}) {
    const preservedParticipantId = resetLocalSessionState(options);
    const status = await refreshStatus({ quiet: true });
    const active = sessionIsActive(status?.session);
    elements.startWorkflowButton.disabled = active;
    elements.startAccuracyTestButton.disabled = active;
    if (preservedParticipantId) {
      elements.startAccuracyTestButton.focus();
    } else {
      elements.participantId.focus();
    }
  }

  async function resetForRequiredRestart(message) {
    elements.errorDialog.hidden = true;
    setBackgroundInert(false);
    await leaveFullscreen();
    await resetForNewSession();
    elements.startWorkflowButton.disabled = true;
    elements.startAccuracyTestButton.disabled = true;
    elements.setupStatusMessage.querySelector('span:last-child').textContent =
      `${message} Restart START_EYE_TRACKER.cmd, then reload this page.`;
  }

  async function recoverExistingSession(status) {
    if (!sessionIsActive(status?.session)) {
      const calibrationState = normalizedState(status?.calibration?.state);
      if (['starting', 'collecting', 'finishing', 'error'].includes(calibrationState)) {
        elements.setupStatusMessage.querySelector('span:last-child').textContent =
          'An unfinished calibration was found. Starting a participant will close it safely first.';
      }
      return false;
    }
    state.session = status.session;
    state.ownedSessionId = status.session.id;
    state.sessionDirectory = status.session.directory ?? null;
    state.participantId = status.session.participant_id || 'unknown';
    elements.participantId.value = state.participantId;
    const accuracyOnly = status.session.session_label === 'accuracy-check';
    state.workflowMode = accuracyOnly ? 'accuracy-only' : 'recording';
    const calibrationActive = ACTIVE_CALIBRATION_STATES.has(normalizedState(status.calibration?.state));
    const accuracyActive = ACTIVE_ACCURACY_STATES.has(normalizedState(status.accuracy?.state));
    const accuracyComplete = normalizedState(status.accuracy?.state) === 'complete';
    const phase = normalizedState(status.context?.phase);

    if (accuracyOnly && accuracyComplete) {
      const latest = await api('/api/accuracy/latest').catch(() => null);
      const reportFile = status.accuracy?.report_file;
      const activeSessionArtifacts = Array.isArray(status.session?.artifacts)
        ? status.session.artifacts
        : [];
      const reportIsInActiveSession = Boolean(reportFile)
        && activeSessionArtifacts.some((artifact) => artifact?.name === reportFile);
      if (
        latest?.report
        && latest.report.test_id === status.accuracy?.test_id
        && latest.report.protocol === QUICK_ACCURACY_PROTOCOL
        && latest.report.raw_session?.id === status.session.id
        && reportIsInActiveSession
      ) {
        state.lastAccuracyReport = latest.report;
        await stopAndSave('accuracy_test_recovered', {
          accuracyReport: latest.report,
        });
        return true;
      }
    }

    if (!accuracyOnly && !calibrationActive && !accuracyActive && phase === 'recording') {
      elements.recordingParticipant.textContent = state.participantId;
      elements.recordingTitle.textContent = 'Recording resumed';
      state.recordingStartedAt = performance.now();
      setView(elements.recordingView, 'recording');
      startRecordingClock();
      startVisualizer();
      elements.stopSaveButton.focus();
      return true;
    }

    showError(
      'An unfinished session was found',
      accuracyOnly
        ? 'The page cannot safely guess which accuracy-test point was active. Restart from calibration, or cancel and save the diagnostic data.'
        : 'The page cannot safely guess which calibration dot was active. Continue by restarting calibration, or stop and save the setup data.',
      {
        retry: accuracyOnly
          ? retryStandaloneAccuracyWorkflow
          : retryGuidedWorkflow,
        retryLabel: accuracyOnly
          ? 'Restart calibration & test'
          : 'Restart calibration',
        backLabel: accuracyOnly
          ? 'Cancel & save test data'
          : 'Stop & save setup',
      },
    );
    return true;
  }

  async function handleIntegrityFailure(reason, message) {
    if (!['preflight', 'calibration', 'validation'].includes(state.workflowState)) return;
    state.workflowState = 'interrupting';
    document.body.dataset.workflowState = 'interrupting';
    ++state.runToken;
    try {
      await cleanupActivePhases(reason, {
        expectedSessionId: state.ownedSessionId || undefined,
      });
    } catch (error) {
      message = error.message;
    }
    showError(
      state.workflowMode === 'accuracy-only'
        ? 'Accuracy test was interrupted'
        : 'Calibration was interrupted',
      message,
      {
        retry: ownsActiveSession()
          ? state.workflowMode === 'accuracy-only'
            ? retryStandaloneAccuracyWorkflow
            : retryGuidedWorkflow
          : null,
        retryLabel:
          state.workflowMode === 'accuracy-only'
            ? 'Restart calibration & test'
            : 'Restart calibration',
        backLabel: ownsActiveSession()
          ? state.workflowMode === 'accuracy-only'
            ? 'Cancel & save test data'
            : 'Stop & save setup'
          : 'Back to participant ID',
      },
    );
  }

  elements.participantForm.addEventListener('submit', handleParticipantSubmit);
  elements.startAccuracyTestButton.addEventListener('click', handleAccuracyTestStart);
  elements.stopSaveButton.addEventListener('click', () => stopAndSave('operator_stop_and_save'));
  elements.cancelWorkflowButton.addEventListener('click', () => stopAndSave(
    state.workflowMode === 'accuracy-only'
      ? 'operator_cancelled_accuracy_test'
      : 'operator_cancelled_setup',
  ));
  elements.newSessionButton.addEventListener('click', () => resetForNewSession());
  elements.downloadAccuracyPngButton.addEventListener('click', () => {
    void downloadAccuracyReportPng();
  });
  elements.rerunAccuracyButton.addEventListener('click', async () => {
    resetLocalSessionState({ preserveParticipantId: true });
    elements.startWorkflowButton.disabled = true;
    elements.startAccuracyTestButton.disabled = true;
    try {
      await runStandaloneAccuracyWorkflow();
    } finally {
      const active = sessionIsActive();
      elements.startWorkflowButton.disabled = active;
      elements.startAccuracyTestButton.disabled = active;
    }
  });
  elements.backFromAccuracyButton.addEventListener('click', () => resetForNewSession());
  elements.retryWorkflowButton.addEventListener('click', async () => {
    const retry = state.retryHandler;
    if (!retry) return;
    elements.retryWorkflowButton.disabled = true;
    elements.errorDialog.hidden = true;
    setBackgroundInert(false);
    try {
      await retry();
    } finally {
      elements.retryWorkflowButton.disabled = false;
    }
  });
  elements.backToSetupButton.addEventListener('click', async () => {
    const back = state.backHandler;
    if (back) await back();
  });

  document.addEventListener('fullscreenchange', () => {
    if (
      !document.fullscreenElement
      && !state.intentionalFullscreenExit
      && ['preflight', 'calibration', 'validation'].includes(state.workflowState)
    ) {
      void handleIntegrityFailure(
        'fullscreen_closed',
        'Fullscreen was closed. Calibration must restart so every target uses the same screen geometry.',
      );
    }
  });

  window.addEventListener('resize', () => {
    if (
      ['preflight', 'calibration', 'validation'].includes(state.workflowState)
      && state.workflowViewport
      && !sameViewport(state.workflowViewport, currentViewport())
    ) {
      void handleIntegrityFailure(
        'viewport_changed',
        'The fullscreen size changed. Restart calibration without resizing the browser or changing display scaling.',
      );
    }
    if (state.workflowState === 'recording') queueVisualizerDraw();
  });

  document.addEventListener('visibilitychange', () => {
    if (
      document.hidden
      && ['preflight', 'calibration', 'validation'].includes(state.workflowState)
    ) {
      void handleIntegrityFailure(
        'page_hidden_during_calibration',
        'The calibration screen was hidden or covered. Restart calibration and keep this screen visible.',
      );
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (!sessionIsActive()) return;
    event.preventDefault();
    event.returnValue = '';
  });

  window.setInterval(() => {
    void refreshStatus({ quiet: true });
  }, 1_000);

  elements.startWorkflowButton.disabled = true;
  elements.startAccuracyTestButton.disabled = true;
  connectEventStream();
  refreshStatus({ quiet: true }).then(async (status) => {
    await recoverExistingSession(status);
    if (!sessionIsActive(status?.session)) {
      elements.startWorkflowButton.disabled = false;
      elements.startAccuracyTestButton.disabled = false;
    }
  });
})();
