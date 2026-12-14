(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const elements = {
    connectionBanner: $('connectionBanner'), connectionTitle: $('connectionTitle'), connectionDetail: $('connectionDetail'),
    serverState: $('serverState'), daemonState: $('daemonState'), lastSampleTime: $('lastSampleTime'),
    connectButton: $('connectButton'), refreshButton: $('refreshButton'), buildChip: $('buildChip'),
    sessionForm: $('sessionForm'), participantId: $('participantId'), sessionLabel: $('sessionLabel'),
    startingTrial: $('startingTrial'), protocolName: $('protocolName'), sessionNotes: $('sessionNotes'),
    startSessionButton: $('startSessionButton'), stopSessionButton: $('stopSessionButton'), sessionState: $('sessionState'),
    phaseSelect: $('phaseSelect'), trialId: $('trialId'), applyContextButton: $('applyContextButton'),
    nextTrialButton: $('nextTrialButton'), markerLabel: $('markerLabel'), markerButton: $('markerButton'),
    contextSummary: $('contextSummary'),
    rateMetric: $('rateMetric'), validMetric: $('validMetric'), gapMetric: $('gapMetric'), sampleMetric: $('sampleMetric'),
    sampleMetricHint: $('sampleMetricHint'),
    gazeCanvas: $('gazeCanvas'), gazeEmpty: $('gazeEmpty'), gazeCoordinates: $('gazeCoordinates'), gazeValidity: $('gazeValidity'),
    pupilCanvas: $('pupilCanvas'), pupilEmpty: $('pupilEmpty'), pupilLeft: $('pupilLeft'), pupilRight: $('pupilRight'),
    streamState: $('streamState'), fieldTableBody: $('fieldTableBody'), copySampleButton: $('copySampleButton'),
    profileName: $('profileName'), startCalibrationButton: $('startCalibrationButton'), profilesList: $('profilesList'),
    refreshProfilesButton: $('refreshProfilesButton'),
    calibrationOverlay: $('calibrationOverlay'), calibrationPointNumber: $('calibrationPointNumber'),
    calibrationPointTotal: $('calibrationPointTotal'), calibrationModeLabel: $('calibrationModeLabel'),
    calibrationEyeStatus: $('calibrationEyeStatus'), calibrationInstruction: $('calibrationInstruction'),
    calibrationTarget: $('calibrationTarget'), calibrationProgress: $('calibrationProgress'),
    cancelCalibrationButton: $('cancelCalibrationButton'), toastRegion: $('toastRegion'),
    validationResult: $('validationResult'), validationResultTitle: $('validationResultTitle'),
    validationResultSummary: $('validationResultSummary'), validationResultMetrics: $('validationResultMetrics'),
    closeValidationButton: $('closeValidationButton'),
    displayWidthMm: $('displayWidthMm'), displayHeightMm: $('displayHeightMm'),
    viewingDistanceMm: $('viewingDistanceMm'), startAccuracyButton: $('startAccuracyButton'),
    accuracyReadiness: $('accuracyReadiness'), accuracyResultState: $('accuracyResultState'),
    accuracyResultCanvas: $('accuracyResultCanvas'), accuracyPointTableBody: $('accuracyPointTableBody'),
    accuracyDiagnosisList: $('accuracyDiagnosisList'), recalibrateButton: $('recalibrateButton'),
    repeatAccuracyButton: $('repeatAccuracyButton'), downloadAccuracyButton: $('downloadAccuracyButton'),
    downloadAccuracyPngButton: $('downloadAccuracyPngButton'), accuracyDownloadStatus: $('accuracyDownloadStatus'),
    openGazeLabButton: $('openGazeLabButton'), gazeLabOverlay: $('gazeLabOverlay'),
    gazeLabCanvas: $('gazeLabCanvas'), gazeLabStatus: $('gazeLabStatus'),
    gazeLabCoordinates: $('gazeLabCoordinates'), gazeLabRate: $('gazeLabRate'),
    gazeLabValidity: $('gazeLabValidity'), gazeLabEmpty: $('gazeLabEmpty'),
    gazeLabSource: $('gazeLabSource'), gazeLabShowTrail: $('gazeLabShowTrail'),
    gazeLabShowEyes: $('gazeLabShowEyes'), closeGazeLabButton: $('closeGazeLabButton'),
  };

  // 13-point calibration: center + 8-point ring + 4 mid-edge points. The
  // mid-edge samples materially reduce upper- and lower-field bias that a
  // 9-point layout alone cannot fully constrain in the polynomial fit.
  const calibrationPoints = [
    { x: 0.5, y: 0.5 },
    { x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.9, y: 0.1 },
    { x: 0.9, y: 0.5 }, { x: 0.9, y: 0.9 }, { x: 0.5, y: 0.9 },
    { x: 0.1, y: 0.9 }, { x: 0.1, y: 0.5 },
    { x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 },
    { x: 0.3, y: 0.7 }, { x: 0.7, y: 0.7 },
  ];

  const state = {
    status: null,
    lastEnvelope: null,
    lastSample: null,
    eventSource: null,
    streamOpen: false,
    gazeTrail: [],
    pupilHistory: [],
    recentValidity: [],
    profiles: [],
    calibration: {
      active: false,
      busy: false,
      mode: 'idle',
      index: 0,
      profileName: '',
      participantId: '',
      previousContext: null,
      savedProfile: null,
      runAccuracyAfterCalibration: false,
    },
    accuracy: {
      active: false,
      busy: false,
      cancelled: false,
      testId: null,
      targets: [],
      index: 0,
      report: null,
      geometry: null,
      viewport: null,
      previousContext: null,
      closing: false,
    },
    liveView: {
      active: false,
      trail: [],
    },
    tableRows: new Map(),
    drawingQueued: false,
  };

  class ApiError extends Error {
    constructor(message, code = 'API_ERROR', status = 0) {
      super(message);
      this.name = 'ApiError';
      this.code = code;
      this.status = status;
    }
  }

  async function api(path, options = {}) {
    const init = { ...options, headers: { Accept: 'application/json', ...(options.headers || {}) } };
    if (init.body !== undefined && typeof init.body !== 'string') {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(init.body);
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch (error) {
      throw new ApiError(`Cannot reach the local recorder: ${error instanceof Error ? error.message : String(error)}`, 'NETWORK_ERROR');
    }
    const text = await response.text();
    let payload = {};
    if (text) {
      try { payload = JSON.parse(text); }
      catch { throw new ApiError(`Recorder returned invalid JSON (${response.status}).`, 'INVALID_JSON', response.status); }
    }
    if (!response.ok || payload.ok === false) {
      const detail = payload.error;
      const message = typeof detail === 'string' ? detail : detail?.message;
      const code = typeof detail === 'object' ? detail?.code : undefined;
      throw new ApiError(message || `Request failed (${response.status}).`, code || 'REQUEST_FAILED', response.status);
    }
    return payload;
  }

  function toast(message, kind = '') {
    const node = document.createElement('div');
    node.className = `toast ${kind}`.trim();
    node.textContent = message;
    elements.toastRegion.append(node);
    window.setTimeout(() => node.remove(), kind === 'error' ? 6500 : 4200);
  }

  function setButtonBusy(button, busy, busyLabel) {
    if (busy) {
      button.dataset.originalLabel = button.textContent;
      button.textContent = busyLabel || 'Working…';
      button.disabled = true;
    } else {
      button.textContent = button.dataset.originalLabel || button.textContent;
      delete button.dataset.originalLabel;
      syncControls();
    }
  }

  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function asState(value) { return String(value ?? '').trim().toLowerCase(); }
  function isRunningSession(session = state.status?.session) {
    return !!session && ['recording', 'active', 'started', 'running'].includes(asState(session.state));
  }
  function daemonConnected(status = state.status) {
    const daemon = status?.daemon;
    return daemon?.connected === true || ['connected', 'streaming', 'ready', 'running'].includes(asState(daemon?.state));
  }

  function shortDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function timeAgo(value) {
    if (!value) return '—';
    const ms = Date.now() - new Date(value).getTime();
    if (!Number.isFinite(ms)) return '—';
    if (ms < 1500) return 'now';
    if (ms < 60000) return `${Math.floor(ms / 1000)}s ago`;
    if (ms < 3600000) return `${Math.floor(ms / 60000)}m ago`;
    return shortDate(value);
  }

  function absorbStatus(payload) {
    const next = payload?.status ?? payload;
    if (!next || typeof next !== 'object') return;
    state.status = next;
    renderStatus();
  }

  async function refreshStatus({ quiet = false } = {}) {
    try {
      const payload = await api('/api/status');
      absorbStatus(payload);
      return state.status;
    } catch (error) {
      state.status = null;
      renderStatus(error);
      if (!quiet) toast(error.message, 'error');
      return null;
    }
  }

  function renderStatus(error = null) {
    const status = state.status;
    const connected = daemonConnected(status);
    const serverState = status?.server?.state || (error ? 'unreachable' : 'checking');
    const daemonState = status?.daemon?.state || (connected ? 'connected' : 'not connected');

    elements.connectionBanner.classList.remove('state-checking', 'state-connected', 'state-disconnected');
    elements.connectionBanner.classList.add(error ? 'state-disconnected' : connected ? 'state-connected' : 'state-checking');
    elements.serverState.textContent = titleCase(serverState);
    elements.daemonState.textContent = titleCase(daemonState);
    elements.lastSampleTime.textContent = timeAgo(status?.daemon?.last_sample_at_utc);

    if (error) {
      elements.connectionTitle.textContent = 'Local recorder is not reachable';
      elements.connectionDetail.textContent = 'Start the recorder service, then press Refresh status.';
    } else if (connected) {
      elements.connectionTitle.textContent = 'Tracker connected and gaze stream available';
      const url = status?.daemon?.url ? ` via ${status.daemon.url}` : '';
      elements.connectionDetail.textContent = `The local daemon is streaming${url}. You can start a recording.`;
    } else {
      elements.connectionTitle.textContent = 'Recorder is ready; tracker needs connection';
      const detail = status?.daemon?.last_error || 'Make sure the WSL daemon is running and the USB tracker is attached.';
      elements.connectionDetail.textContent = detail;
    }

    if (status?.version !== undefined) elements.buildChip.textContent = `API v${status.version}`;
    elements.connectButton.textContent = connected ? 'Reconnect tracker' : 'Connect tracker';

    const session = status?.session;
    const recording = isRunningSession(session);
    elements.sessionState.classList.toggle('recording', recording);
    elements.sessionState.querySelector('span:last-child').textContent = recording
      ? `Recording ${session.id || ''}`.trim()
      : session?.state ? titleCase(session.state) : 'No active recording';

    const context = status?.context || {};
    if (context.phase && document.activeElement !== elements.phaseSelect) elements.phaseSelect.value = context.phase;
    if (context.trial_id !== undefined && context.trial_id !== null && document.activeElement !== elements.trialId) {
      elements.trialId.value = String(context.trial_id);
    }
    updateContextSummary(context);
    renderMetrics();
    renderProfiles();
    syncControls();
  }

  function renderMetrics() {
    const stream = state.status?.stream || {};
    const session = state.status?.session;
    const rate = Number(stream.rate_hz);
    elements.rateMetric.textContent = Number.isFinite(rate) ? rate.toFixed(1) : '—';

    const cutoff = performance.now() - 5000;
    state.recentValidity = state.recentValidity.filter((item) => item.t >= cutoff);
    const validCount = state.recentValidity.filter((item) => item.binocular).length;
    elements.validMetric.textContent = state.recentValidity.length
      ? `${Math.round(validCount / state.recentValidity.length * 100)}%`
      : '—';

    const gaps = Number(stream.dropped_frames ?? 0);
    elements.gapMetric.textContent = Number.isFinite(gaps) ? gaps.toLocaleString() : '0';
    const samples = isRunningSession(session) ? Number(session.sample_count ?? 0) : Number(stream.samples_received ?? 0);
    elements.sampleMetric.textContent = Number.isFinite(samples) ? samples.toLocaleString() : '0';
    elements.sampleMetricHint.textContent = isRunningSession(session) ? 'current session' : 'daemon lifetime';
  }

  function syncControls() {
    const connected = daemonConnected();
    const recording = isRunningSession();
    const calibrationActive = state.calibration.active || ['starting', 'collecting', 'finishing'].includes(asState(state.status?.calibration?.state));
    const accuracyActive = state.accuracy.active || ['running', 'settling', 'capturing', 'finishing'].includes(asState(state.status?.accuracy?.state));
    const calibrationReady = ['complete', 'applied'].includes(asState(state.status?.calibration?.state))
      && Boolean(state.status?.calibration?.profile_id);

    elements.startSessionButton.disabled = !connected || recording || calibrationActive || accuracyActive;
    elements.stopSessionButton.disabled = !recording || calibrationActive || accuracyActive;
    elements.markerButton.disabled = !recording || accuracyActive;
    elements.applyContextButton.disabled = !recording || accuracyActive;
    elements.nextTrialButton.disabled = !recording || accuracyActive;
    elements.startCalibrationButton.disabled = !connected || !recording || calibrationActive || accuracyActive;
    elements.startAccuracyButton.disabled = !connected || !recording || !calibrationReady || calibrationActive || accuracyActive;
    elements.openGazeLabButton.disabled = !connected || calibrationActive || accuracyActive;
    if (accuracyActive) {
      setPill(elements.accuracyReadiness, 'Accuracy test in progress', 'warn');
    } else if (calibrationActive) {
      setPill(elements.accuracyReadiness, 'Calibration in progress', 'warn');
    } else if (calibrationReady) {
      setPill(elements.accuracyReadiness, 'Calibration ready', 'good');
    } else {
      setPill(elements.accuracyReadiness, 'Calibration required', 'neutral');
    }
    elements.participantId.disabled = recording;
    elements.sessionLabel.disabled = recording;
    elements.startingTrial.disabled = recording;
    elements.protocolName.disabled = recording;
    elements.sessionNotes.disabled = recording;
  }

  function titleCase(value) {
    return String(value || '—').replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
  }

  function connectEventStream() {
    state.eventSource?.close();
    const stream = new EventSource('/api/stream');
    state.eventSource = stream;

    stream.onopen = () => {
      state.streamOpen = true;
      setStreamPill('Live preview connected', 'good');
    };
    stream.addEventListener('sample', (event) => parseSse(event, handleSampleEnvelope));
    stream.addEventListener('status', (event) => parseSse(event, absorbStatus));
    stream.addEventListener('notification', (event) => parseSse(event, handleNotification));
    stream.onmessage = (event) => {
      parseSse(event, (payload) => {
        if (payload?.sample) handleSampleEnvelope(payload);
        else if (payload?.daemon || payload?.server || payload?.status) absorbStatus(payload);
        else if (payload?.message) handleNotification(payload);
      });
    };
    stream.onerror = () => {
      state.streamOpen = false;
      setStreamPill('Preview reconnecting', 'warn');
      // EventSource performs its own retry. Status polling remains available.
    };
  }

  function parseSse(event, handler) {
    try { handler(JSON.parse(event.data)); }
    catch (error) { console.warn('Ignored malformed SSE event', error); }
  }

  function handleNotification(notification) {
    if (!notification?.message) return;
    toast(notification.message, notification.level === 'error' ? 'error' : notification.level === 'success' ? 'success' : '');
  }

  function setStreamPill(text, kind) {
    elements.streamState.textContent = text;
    elements.streamState.className = `data-pill ${kind}`;
  }

  function handleSampleEnvelope(envelope) {
    const sample = envelope?.sample ?? envelope?.gaze ?? envelope;
    if (!sample || typeof sample !== 'object') return;
    state.lastEnvelope = envelope;
    state.lastSample = sample;

    const now = performance.now();
    const validL = sample.validity_L === 0;
    const validR = sample.validity_R === 0;
    state.recentValidity.push({
      t: now,
      binocular: validL && validR,
      eyeOriginL: sample.eye_origin_L_mm,
      eyeOriginR: sample.eye_origin_R_mm,
      trackboxL: sample.trackbox_eye_pos_L,
      trackboxR: sample.trackbox_eye_pos_R,
    });

    if (state.liveView.active) {
      const source = elements.gazeLabSource?.value === 'unfiltered'
        ? sample.gaze_point_2d_unfiltered
        : sample.gaze_point_2d_norm;
      if (source && finite(source.x) && finite(source.y)) {
        state.liveView.trail.push({
          t: now,
          x: source.x,
          y: source.y,
          valid: validL || validR,
        });
        const trailCutoff = now - 2_500;
        while (state.liveView.trail.length && state.liveView.trail[0].t < trailCutoff) {
          state.liveView.trail.shift();
        }
      }
    }

    const combined = sample.gaze_point_2d_norm;
    if (combined && finite(combined.x) && finite(combined.y)) {
      state.gazeTrail.push({ t: now, x: combined.x, y: combined.y, valid: validL || validR });
      if (state.gazeTrail.length > 100) state.gazeTrail.splice(0, state.gazeTrail.length - 100);
    }

    state.pupilHistory.push({
      t: now,
      left: sample.pupil_diameter_L_mm,
      right: sample.pupil_diameter_R_mm,
      validL,
      validR,
    });
    const pupilCutoff = now - 22000;
    while (state.pupilHistory.length && state.pupilHistory[0].t < pupilCutoff) state.pupilHistory.shift();

    updateLatestReadouts(sample);
    updateFieldTable(envelope, sample);
    updateCalibrationEyeStatus(sample);
    elements.gazeEmpty.hidden = true;
    elements.pupilEmpty.hidden = true;
    queueDraw();
    renderMetrics();
  }

  function updateLatestReadouts(sample) {
    const point = sample.gaze_point_2d_norm;
    const validL = sample.validity_L === 0;
    const validR = sample.validity_R === 0;
    if (point && finite(point.x) && finite(point.y)) {
      elements.gazeCoordinates.textContent = `x ${point.x.toFixed(5)} · y ${point.y.toFixed(5)}`;
      const outside = point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1;
      if (!validL && !validR) setPill(elements.gazeValidity, 'Invalid eye sample', 'bad');
      else if (outside) setPill(elements.gazeValidity, 'Valid · out of bounds', 'warn');
      else setPill(elements.gazeValidity, validL && validR ? 'Valid binocular' : 'Valid monocular', 'good');
    } else {
      elements.gazeCoordinates.textContent = 'x — · y —';
      setPill(elements.gazeValidity, 'Gaze absent', 'neutral');
    }
    elements.pupilLeft.textContent = formatScalar(sample.pupil_diameter_L_mm, 3);
    elements.pupilRight.textContent = formatScalar(sample.pupil_diameter_R_mm, 3);
  }

  function setPill(element, text, kind) {
    element.textContent = text;
    element.className = `data-pill ${kind}`;
  }

  function formatScalar(value, precision = 3) {
    return finite(value) ? value.toFixed(precision) : value === undefined || value === null ? '—' : String(value);
  }

  function prepareCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return { ctx, width, height };
  }

  function queueDraw() {
    if (state.drawingQueued) return;
    state.drawingQueued = true;
    requestAnimationFrame(() => {
      state.drawingQueued = false;
      drawGaze();
      drawPupils();
      if (state.liveView.active) drawGazeLab();
      if (state.accuracy.report && !elements.validationResult.hidden) drawAccuracyResults();
    });
  }

  function drawGaze() {
    const { ctx, width, height } = prepareCanvas(elements.gazeCanvas);
    const pad = 18;
    const minNorm = -0.25;
    const maxNorm = 1.25;
    const mapX = (x) => pad + (x - minNorm) / (maxNorm - minNorm) * (width - pad * 2);
    const mapY = (y) => pad + (y - minNorm) / (maxNorm - minNorm) * (height - pad * 2);

    ctx.fillStyle = '#07121d';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(104,139,166,.12)';
    ctx.lineWidth = 1;
    for (const v of [-0.25, 0, 0.25, 0.5, 0.75, 1, 1.25]) {
      ctx.beginPath(); ctx.moveTo(mapX(v), pad); ctx.lineTo(mapX(v), height - pad); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pad, mapY(v)); ctx.lineTo(width - pad, mapY(v)); ctx.stroke();
    }

    const sx = mapX(0), sy = mapY(0), sw = mapX(1) - sx, sh = mapY(1) - sy;
    ctx.fillStyle = 'rgba(31,63,88,.22)';
    ctx.fillRect(sx, sy, sw, sh);
    ctx.strokeStyle = 'rgba(118,242,223,.42)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx, sy, sw, sh);
    ctx.fillStyle = '#607a8e';
    ctx.font = '10px Cascadia Mono, monospace';
    ctx.fillText('(0,0)', sx + 6, sy + 14);
    ctx.fillText('(1,1)', sx + sw - 35, sy + sh - 7);

    const now = performance.now();
    state.gazeTrail = state.gazeTrail.filter((item) => now - item.t < 2600);
    for (const item of state.gazeTrail) {
      const age = (now - item.t) / 2600;
      const x = mapX(item.x), y = mapY(item.y);
      if (x < pad || x > width - pad || y < pad || y > height - pad) continue;
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = item.valid ? `rgba(54,214,208,${Math.max(.04, .28 * (1 - age))})` : `rgba(255,109,122,${Math.max(.04, .25 * (1 - age))})`;
      ctx.fill();
    }

    const sample = state.lastSample;
    if (!sample) return;
    drawPerEyePoint(ctx, sample.gaze_point_2d_L_norm, '#59a8ff', 'L', mapX, mapY, width, height, pad, sample.validity_L === 0);
    drawPerEyePoint(ctx, sample.gaze_point_2d_R_norm, '#9b8cff', 'R', mapX, mapY, width, height, pad, sample.validity_R === 0);

    const point = sample.gaze_point_2d_norm;
    if (!point || !finite(point.x) || !finite(point.y)) return;
    const valid = sample.validity_L === 0 || sample.validity_R === 0;
    const rawX = mapX(point.x), rawY = mapY(point.y);
    const visibleX = Math.max(pad, Math.min(width - pad, rawX));
    const visibleY = Math.max(pad, Math.min(height - pad, rawY));
    const offPreview = rawX !== visibleX || rawY !== visibleY;

    ctx.save();
    ctx.translate(visibleX, visibleY);
    if (offPreview) {
      const angle = Math.atan2(rawY - visibleY, rawX - visibleX);
      ctx.rotate(angle);
      ctx.beginPath(); ctx.moveTo(13, 0); ctx.lineTo(-3, -8); ctx.lineTo(-3, 8); ctx.closePath();
      ctx.fillStyle = valid ? '#ffc85c' : '#ff6d7a'; ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.fillStyle = valid ? 'rgba(54,214,208,.13)' : 'rgba(255,109,122,.12)'; ctx.fill();
      ctx.strokeStyle = valid ? '#36d6d0' : '#ff6d7a'; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath();
      if (valid) ctx.arc(0, 0, 5, 0, Math.PI * 2);
      else { ctx.moveTo(-6, -6); ctx.lineTo(6, 6); ctx.moveTo(6, -6); ctx.lineTo(-6, 6); }
      ctx.strokeStyle = valid ? '#e8ffff' : '#ffb0b8'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();

    if (offPreview) {
      const label = `raw (${point.x.toFixed(3)}, ${point.y.toFixed(3)}) beyond preview`;
      ctx.font = '10px Cascadia Mono, monospace';
      const labelWidth = ctx.measureText(label).width + 12;
      const lx = Math.max(5, Math.min(width - labelWidth - 5, visibleX + (visibleX > width / 2 ? -labelWidth - 10 : 10)));
      const ly = Math.max(17, Math.min(height - 5, visibleY + (visibleY > height / 2 ? -12 : 17)));
      ctx.fillStyle = 'rgba(4,10,16,.88)'; ctx.fillRect(lx, ly - 13, labelWidth, 18);
      ctx.fillStyle = valid ? '#ffd987' : '#ffb0b8'; ctx.fillText(label, lx + 6, ly);
    }
  }

  function drawPerEyePoint(ctx, point, color, label, mapX, mapY, width, height, pad, valid) {
    if (!point || !finite(point.x) || !finite(point.y)) return;
    const x = mapX(point.x), y = mapY(point.y);
    if (x < pad || x > width - pad || y < pad || y > height - pad) return;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.strokeStyle = valid ? color : '#6c3d48'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = valid ? color : '#8f5963';
    ctx.font = '8px Cascadia Mono, monospace'; ctx.fillText(label, x + 8, y - 7);
  }

  async function openGazeLab() {
    if (state.calibration.active || state.accuracy.active) {
      toast('Finish or cancel the calibration/accuracy workflow before opening the live visualizer.', 'error');
      return;
    }
    state.liveView.active = true;
    state.liveView.trail = [];
    elements.gazeLabOverlay.hidden = false;
    elements.gazeLabEmpty.hidden = state.lastSample != null;
    try {
      if (!document.fullscreenElement && elements.gazeLabOverlay.requestFullscreen) {
        await elements.gazeLabOverlay.requestFullscreen();
      }
    } catch {
      toast('Fullscreen was unavailable. Keep this window maximized on the tracker monitor.', 'error');
    }
    queueDraw();
  }

  async function closeGazeLab() {
    state.liveView.active = false;
    state.liveView.trail = [];
    elements.gazeLabOverlay.hidden = true;
    if (document.fullscreenElement === elements.gazeLabOverlay) {
      try { await document.exitFullscreen(); } catch { /* best effort */ }
    }
  }

  function drawGazeLab() {
    if (!state.liveView.active || !elements.gazeLabCanvas) return;
    const { ctx, width, height } = prepareCanvas(elements.gazeLabCanvas);
    ctx.fillStyle = '#030a11';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(89,168,255,.12)';
    ctx.lineWidth = 1;
    for (let index = 1; index < 4; index += 1) {
      const x = width * index / 4;
      const y = height * index / 4;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(118,242,223,.38)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, Math.max(0, width - 2), Math.max(0, height - 2));

    const now = performance.now();
    const showTrail = elements.gazeLabShowTrail?.checked !== false;
    if (showTrail) {
      state.liveView.trail = state.liveView.trail.filter((item) => now - item.t <= 2_500);
      for (const item of state.liveView.trail) {
        if (item.x < 0 || item.x > 1 || item.y < 0 || item.y > 1) continue;
        const age = (now - item.t) / 2_500;
        ctx.beginPath();
        ctx.arc(item.x * width, item.y * height, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = item.valid
          ? `rgba(54,214,208,${Math.max(.035, .34 * (1 - age))})`
          : `rgba(255,109,122,${Math.max(.035, .26 * (1 - age))})`;
        ctx.fill();
      }
    }

    const sample = state.lastSample;
    const rate = Number(state.status?.stream?.rate_hz);
    elements.gazeLabRate.textContent = finite(rate) ? `${rate.toFixed(1)} Hz` : '— Hz';
    if (!sample) {
      setPill(elements.gazeLabStatus, 'Waiting for gaze', 'neutral');
      elements.gazeLabValidity.textContent = 'No data';
      elements.gazeLabCoordinates.textContent = 'x — · y —';
      elements.gazeLabEmpty.hidden = false;
      return;
    }

    const validL = sample.validity_L === 0;
    const validR = sample.validity_R === 0;
    const source = elements.gazeLabSource?.value === 'unfiltered'
      ? sample.gaze_point_2d_unfiltered
      : sample.gaze_point_2d_norm;
    const sourceLabel = elements.gazeLabSource?.value === 'unfiltered' ? 'Unfiltered' : 'Filtered';
    const valid = validL || validR;

    if (elements.gazeLabShowEyes?.checked !== false) {
      drawLabEye(ctx, sample.gaze_point_2d_L_norm, '#59a8ff', 'L', width, height, validL);
      drawLabEye(ctx, sample.gaze_point_2d_R_norm, '#9b8cff', 'R', width, height, validR);
    }

    if (!source || !finite(source.x) || !finite(source.y)) {
      setPill(elements.gazeLabStatus, 'Gaze unavailable', 'bad');
      elements.gazeLabValidity.textContent = 'No finite gaze point';
      elements.gazeLabCoordinates.textContent = 'x — · y —';
      elements.gazeLabEmpty.hidden = false;
      return;
    }

    elements.gazeLabEmpty.hidden = true;
    elements.gazeLabCoordinates.textContent = `x ${source.x.toFixed(5)} · y ${source.y.toFixed(5)}`;
    elements.gazeLabValidity.textContent = validL && validR ? 'Valid binocular' : valid ? 'Valid monocular' : 'Invalid eyes';
    setPill(
      elements.gazeLabStatus,
      `${sourceLabel} · ${validL && validR ? 'both eyes' : valid ? 'one eye' : 'invalid'}`,
      validL && validR ? 'good' : valid ? 'warn' : 'bad',
    );

    const rawX = source.x * width;
    const rawY = source.y * height;
    const margin = 28;
    const drawX = Math.max(margin, Math.min(width - margin, rawX));
    const drawY = Math.max(margin, Math.min(height - margin, rawY));
    const outside = rawX !== drawX || rawY !== drawY;
    ctx.save();
    ctx.translate(drawX, drawY);
    if (outside) {
      ctx.rotate(Math.atan2(rawY - drawY, rawX - drawX));
      ctx.beginPath();
      ctx.moveTo(24, 0); ctx.lineTo(-9, -15); ctx.lineTo(-9, 15); ctx.closePath();
      ctx.fillStyle = valid ? '#ffc85c' : '#ff6d7a';
      ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(0, 0, 29, 0, Math.PI * 2);
      ctx.fillStyle = valid ? 'rgba(54,214,208,.13)' : 'rgba(255,109,122,.13)';
      ctx.fill();
      ctx.strokeStyle = valid ? '#36d6d0' : '#ff6d7a';
      ctx.lineWidth = 4; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-13, 0); ctx.lineTo(13, 0); ctx.moveTo(0, -13); ctx.lineTo(0, 13);
      ctx.strokeStyle = valid ? '#f1ffff' : '#ffc1c7';
      ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fillStyle = valid ? '#f1ffff' : '#ffc1c7'; ctx.fill();
    }
    ctx.restore();
  }

  function drawLabEye(ctx, point, color, label, width, height, valid) {
    if (!point || !finite(point.x) || !finite(point.y) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
    const x = point.x * width;
    const y = point.y * height;
    ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.strokeStyle = valid ? color : 'rgba(255,109,122,.55)';
    ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = valid ? color : '#ff7d88';
    ctx.font = '600 12px Cascadia Mono, monospace';
    ctx.fillText(label, x + 17, y - 11);
  }

  function accuracyViewport(report) {
    const candidate = report?.viewport
      ?? report?.points?.find((point) => point?.viewport)?.viewport
      ?? state.accuracy.viewport
      ?? {};
    const width = Number(candidate.width_px);
    const height = Number(candidate.height_px);
    return {
      ...candidate,
      width_px: finite(width) && width > 0 ? width : 16,
      height_px: finite(height) && height > 0 ? height : 9,
    };
  }

  function containedAspectRect(bounds, aspect) {
    const safeAspect = finite(aspect) && aspect > 0 ? aspect : 16 / 9;
    let width = bounds.width;
    let height = width / safeAspect;
    if (height > bounds.height) {
      height = bounds.height;
      width = height * safeAspect;
    }
    return {
      x: bounds.x + (bounds.width - width) / 2,
      y: bounds.y + (bounds.height - height) / 2,
      width,
      height,
    };
  }

  function accuracyTarget(point) {
    if (point?.target && finite(point.target.x) && finite(point.target.y)) {
      return point.target;
    }
    if (Array.isArray(point?.target_norm)) {
      return { x: point.target_norm[0], y: point.target_norm[1] };
    }
    return point?.target_norm ?? null;
  }

  function accuracyCentre(point) {
    if (point?.robust_center && finite(point.robust_center.x) && finite(point.robust_center.y)) {
      return point.robust_center;
    }
    if (point?.median_gaze && finite(point.median_gaze.x) && finite(point.median_gaze.y)) {
      return point.median_gaze;
    }
    if (Array.isArray(point?.median_gaze_norm)) {
      return { x: point.median_gaze_norm[0], y: point.median_gaze_norm[1] };
    }
    return point?.median_gaze_norm ?? null;
  }

  function accuracyCloud(point) {
    return point?.sample_cloud_norm ?? point?.sample_cloud ?? point?.samples_preview ?? [];
  }

  function drawAccuracyMap(ctx, report, rect, options = {}) {
    const pointFilter = options.scoredOnly
      ? (point) => point?.role !== 'center_anchor'
      : () => true;
    const points = (report?.points ?? []).filter(pointFilter);
    const mapX = (x) => rect.x + x * rect.width;
    const mapY = (y) => rect.y + y * rect.height;
    const scale = Math.max(0.8, Math.min(rect.width / 900, rect.height / 500));
    const sampleRadius = options.sampleRadius ?? Math.max(1.5, 2 * scale);
    const targetRadius = options.targetRadius ?? Math.max(7, 9 * scale);
    const centreSize = options.centreSize ?? Math.max(5, 6 * scale);

    ctx.save();
    ctx.fillStyle = options.background ?? 'rgba(31,63,88,.22)';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeStyle = options.border ?? 'rgba(118,242,223,.4)';
    ctx.lineWidth = options.borderWidth ?? 1.5;
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();

    ctx.strokeStyle = options.grid ?? 'rgba(112,153,182,.12)';
    ctx.lineWidth = 1;
    for (const fraction of [0.25, 0.5, 0.75]) {
      ctx.beginPath();
      ctx.moveTo(mapX(fraction), rect.y);
      ctx.lineTo(mapX(fraction), rect.y + rect.height);
      ctx.moveTo(rect.x, mapY(fraction));
      ctx.lineTo(rect.x + rect.width, mapY(fraction));
      ctx.stroke();
    }

    for (const point of points) {
      const target = accuracyTarget(point);
      if (!target || !finite(target.x) || !finite(target.y)) continue;
      const tx = mapX(target.x);
      const ty = mapY(target.y);
      for (const sample of accuracyCloud(point)) {
        const sx = Array.isArray(sample) ? sample[0] : sample?.x;
        const sy = Array.isArray(sample) ? sample[1] : sample?.y;
        if (!finite(sx) || !finite(sy) || sx < 0 || sx > 1 || sy < 0 || sy > 1) continue;
        ctx.beginPath();
        ctx.arc(mapX(sx), mapY(sy), sampleRadius, 0, Math.PI * 2);
        ctx.fillStyle = options.sampleColor ?? 'rgba(54,214,208,.16)';
        ctx.fill();
      }
      const centre = accuracyCentre(point);
      if (centre && finite(centre.x) && finite(centre.y)) {
        const cx = mapX(centre.x);
        const cy = mapY(centre.y);
        const sufficient = (
          point.counts?.analyzed_binocular_samples
          ?? point.counts?.analyzed_valid_samples
          ?? 0
        ) >= 20
          && (point.ratios?.analyzed_binocular_ratio ?? 0) >= 0.7;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(cx, cy);
        ctx.strokeStyle = sufficient
          ? (options.connectorColor ?? '#ffc85c')
          : (options.reviewConnectorColor ?? '#ff6d7a');
        ctx.lineWidth = options.connectorWidth ?? Math.max(1.5, 2 * scale);
        ctx.stroke();
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = options.centreColor ?? '#36d6d0';
        ctx.fillRect(-centreSize, -centreSize, centreSize * 2, centreSize * 2);
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(tx, ty, targetRadius, 0, Math.PI * 2);
      ctx.strokeStyle = options.targetRingColor ?? '#f5fbff';
      ctx.lineWidth = options.targetLineWidth ?? Math.max(1.5, 2 * scale);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tx, ty, Math.max(2.2, targetRadius * 0.28), 0, Math.PI * 2);
      ctx.fillStyle = options.targetCoreColor ?? '#ff6d7a';
      ctx.fill();
    }
    ctx.restore();
  }

  function drawAccuracyResults() {
    const report = state.accuracy.report;
    if (!report || !elements.accuracyResultCanvas) return;
    const { ctx, width, height } = prepareCanvas(elements.accuracyResultCanvas);
    const pad = Math.min(30, width * 0.05, height * 0.08);
    const viewport = accuracyViewport(report);
    const rect = containedAspectRect(
      { x: pad, y: pad, width: width - pad * 2, height: height - pad * 2 },
      viewport.width_px / viewport.height_px,
    );
    ctx.fillStyle = '#06111b';
    ctx.fillRect(0, 0, width, height);
    drawAccuracyMap(ctx, report, rect);
  }

  function drawPupils() {
    const { ctx, width, height } = prepareCanvas(elements.pupilCanvas);
    const leftPad = 45, rightPad = 14, topPad = 18, bottomPad = 30;
    const now = performance.now();
    const start = now - 20000;
    const history = state.pupilHistory.filter((item) => item.t >= start);
    const values = [];
    for (const item of history) {
      if (item.validL && finite(item.left) && item.left >= 0) values.push(item.left);
      if (item.validR && finite(item.right) && item.right >= 0) values.push(item.right);
    }
    let yMin = values.length ? Math.floor((Math.min(...values) - .5) * 2) / 2 : 2;
    let yMax = values.length ? Math.ceil((Math.max(...values) + .5) * 2) / 2 : 8;
    yMin = Math.max(0, yMin);
    if (yMax - yMin < 2) { yMin = Math.max(0, yMin - 1); yMax += 1; }

    const plotW = width - leftPad - rightPad;
    const plotH = height - topPad - bottomPad;
    const mapX = (t) => leftPad + (t - start) / 20000 * plotW;
    const mapY = (v) => topPad + (yMax - v) / (yMax - yMin) * plotH;

    ctx.fillStyle = '#07121d'; ctx.fillRect(0, 0, width, height);
    ctx.font = '10px Cascadia Mono, monospace';
    for (let i = 0; i <= 4; i++) {
      const v = yMin + (yMax - yMin) * i / 4;
      const y = mapY(v);
      ctx.beginPath(); ctx.moveTo(leftPad, y); ctx.lineTo(width - rightPad, y);
      ctx.strokeStyle = 'rgba(104,139,166,.16)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#688095'; ctx.fillText(v.toFixed(1), 8, y + 3);
    }
    for (let sec = 0; sec <= 20; sec += 5) {
      const x = leftPad + sec / 20 * plotW;
      ctx.beginPath(); ctx.moveTo(x, topPad); ctx.lineTo(x, topPad + plotH);
      ctx.strokeStyle = 'rgba(104,139,166,.1)'; ctx.stroke();
      ctx.fillStyle = '#60798e'; ctx.fillText(sec === 20 ? 'now' : `-${20 - sec}s`, x - (sec === 20 ? 20 : 11), height - 9);
    }

    for (const item of history) {
      if ((!item.validL || !item.validR) && item.t >= start) {
        const x = mapX(item.t);
        ctx.beginPath(); ctx.moveTo(x, topPad + plotH + 3); ctx.lineTo(x, topPad + plotH + 10);
        ctx.strokeStyle = 'rgba(255,109,122,.65)'; ctx.lineWidth = 1; ctx.stroke();
      }
    }
    drawPupilLine(ctx, history, 'left', 'validL', '#59a8ff', mapX, mapY);
    drawPupilLine(ctx, history, 'right', 'validR', '#9b8cff', mapX, mapY);
  }

  function drawPupilLine(ctx, history, valueKey, validKey, color, mapX, mapY) {
    let drawing = false;
    ctx.beginPath();
    for (const item of history) {
      const value = item[valueKey];
      const valid = item[validKey] && finite(value) && value >= 0;
      if (!valid) { drawing = false; continue; }
      const x = mapX(item.t), y = mapY(value);
      if (!drawing) { ctx.moveTo(x, y); drawing = true; }
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
  }

  const fieldDefinitions = [
    ['Timing', 'host_time_utc', 'UTC', null, (e) => e?.host_time_utc],
    ['Timing', 'host_monotonic_ms', 'ms · host monotonic', null, (e) => e?.host_monotonic_ms],
    ['Timing', 'timestamp_us', 'µs · device clock', null, (_, s) => s.timestamp_us],
    ['Timing', 'frame_counter', 'count', null, (_, s) => s.frame_counter],
    ['Schema', 'present_mask', 'bit mask', null, (_, s) => s.present_mask],
    ['Validity', 'validity_L', 'code · 0 valid', 'L', (_, s) => s.validity_L],
    ['Validity', 'validity_R', 'code · 0 valid', 'R', (_, s) => s.validity_R],
    ['Pupil', 'pupil_diameter_L_mm', 'mm · diameter', 'L', (_, s) => s.pupil_diameter_L_mm],
    ['Pupil', 'pupil_diameter_R_mm', 'mm · diameter', 'R', (_, s) => s.pupil_diameter_R_mm],
    ['Gaze 2D', 'gaze_point_2d_norm', 'normalized display · filtered', 'any', (_, s) => s.gaze_point_2d_norm],
    ['Gaze 2D', 'gaze_point_2d_unfiltered', 'normalized display · unfiltered', 'any', (_, s) => s.gaze_point_2d_unfiltered],
    ['Gaze 2D', 'gaze_point_2d_L_norm', 'normalized display', 'L', (_, s) => s.gaze_point_2d_L_norm],
    ['Gaze 2D', 'gaze_point_2d_R_norm', 'normalized display', 'R', (_, s) => s.gaze_point_2d_R_norm],
    ['Eye position', 'eye_origin_L_mm', 'mm · tracker space', 'L', (_, s) => s.eye_origin_L_mm],
    ['Eye position', 'eye_origin_R_mm', 'mm · tracker space', 'R', (_, s) => s.eye_origin_R_mm],
    ['Eye position', 'eye_origin_raw_L_mm', 'mm · tracker space · pre-cal', 'L', (_, s) => s.eye_origin_raw_L_mm],
    ['Eye position', 'eye_origin_raw_R_mm', 'mm · tracker space · pre-cal', 'R', (_, s) => s.eye_origin_raw_R_mm],
    ['Eye position', 'eye_origin_L_display_mm', 'mm · display frame', 'L', (_, s) => s.eye_origin_L_display_mm],
    ['Eye position', 'eye_origin_R_display_mm', 'mm · display frame', 'R', (_, s) => s.eye_origin_R_display_mm],
    ['Gaze 3D', 'gaze_point_3d_L_mm', 'mm · tracker space · plane hit', 'L', (_, s) => s.gaze_point_3d_L_mm],
    ['Gaze 3D', 'gaze_point_3d_R_mm', 'mm · tracker space · plane hit', 'R', (_, s) => s.gaze_point_3d_R_mm],
    ['Track box', 'trackbox_eye_pos_L', 'normalized track-box position', 'L', (_, s) => s.trackbox_eye_pos_L],
    ['Track box', 'trackbox_eye_pos_R', 'normalized track-box position', 'R', (_, s) => s.trackbox_eye_pos_R],
    ['Track box', 'trackbox_eye_pos_L_display', 'normalized · display frame', 'L', (_, s) => s.trackbox_eye_pos_L_display],
    ['Track box', 'trackbox_eye_pos_R_display', 'normalized · display frame', 'R', (_, s) => s.trackbox_eye_pos_R_display],
  ];

  function buildFieldTable() {
    const fragment = document.createDocumentFragment();
    for (const definition of fieldDefinitions) {
      const [group, field, unit] = definition;
      const row = document.createElement('tr');
      const groupCell = document.createElement('td'); groupCell.textContent = group;
      const fieldCell = document.createElement('td'); fieldCell.textContent = field;
      const valueCell = document.createElement('td'); valueCell.textContent = '—';
      const unitCell = document.createElement('td'); unitCell.textContent = unit;
      const statusCell = document.createElement('td');
      const statusLabel = document.createElement('span'); statusLabel.className = 'state-text'; statusLabel.textContent = 'absent';
      statusCell.append(statusLabel);
      row.append(groupCell, fieldCell, valueCell, unitCell, statusCell);
      fragment.append(row);
      state.tableRows.set(field, { row, valueCell, statusLabel });
    }
    elements.fieldTableBody.append(fragment);
  }

  function updateFieldTable(envelope, sample) {
    for (const definition of fieldDefinitions) {
      const [, field, , eye, getter] = definition;
      const value = getter(envelope, sample);
      const refs = state.tableRows.get(field);
      if (!refs) continue;
      const info = classifyField(field, value, eye, sample);
      refs.valueCell.textContent = formatFieldValue(field, value);
      refs.statusLabel.textContent = info.label;
      refs.statusLabel.className = `state-text ${info.kind}`.trim();
      refs.row.className = info.rowClass;
    }
  }

  function classifyField(field, value, eye, sample) {
    if (value === undefined || value === null) return { label: 'absent', kind: '', rowClass: 'field-absent' };
    if (field === 'validity_L' || field === 'validity_R') {
      return value === 0
        ? { label: 'valid', kind: 'good', rowClass: '' }
        : { label: `invalid (${value})`, kind: 'bad', rowClass: 'field-invalid' };
    }
    const validEye = eye === 'L' ? sample.validity_L === 0 : eye === 'R' ? sample.validity_R === 0 : eye === 'any' ? sample.validity_L === 0 || sample.validity_R === 0 : true;
    if (!validEye) return { label: 'eye invalid', kind: 'bad', rowClass: 'field-invalid' };
    if (field.startsWith('pupil_diameter') && (!finite(value) || value < 0)) return { label: 'invalid diameter', kind: 'bad', rowClass: 'field-invalid' };
    if (field.includes('gaze_point_2d') && isVector(value)) {
      if (value.x < 0 || value.x > 1 || value.y < 0 || value.y > 1) return { label: 'out of bounds', kind: 'warn', rowClass: 'field-outside' };
    }
    if ((typeof value === 'number' && !Number.isFinite(value)) || (isVector(value) && !Object.values(value).every(finite))) {
      return { label: 'non-finite', kind: 'bad', rowClass: 'field-invalid' };
    }
    return { label: 'present', kind: 'good', rowClass: '' };
  }

  function isVector(value) { return !!value && typeof value === 'object' && 'x' in value && 'y' in value; }

  function formatFieldValue(field, value) {
    if (value === undefined || value === null) return '—';
    if (field === 'host_time_utc') return String(value);
    if (field === 'present_mask' && Number.isInteger(value)) return `0x${value.toString(16).padStart(8, '0')} (${value})`;
    if (field === 'timestamp_us' || field === 'frame_counter') return Number(value).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 });
    if (isVector(value)) {
      const digits = field.includes('2d') ? 6 : 3;
      const parts = [value.x, value.y];
      if ('z' in value) parts.push(value.z);
      return `(${parts.map((v) => finite(v) ? v.toFixed(digits) : String(v)).join(', ')})`;
    }
    if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(4);
    return String(value);
  }

  async function connectTracker() {
    setButtonBusy(elements.connectButton, true, 'Connecting…');
    try {
      const payload = await api('/api/connect', { method: 'POST', body: {} });
      absorbStatus(payload);
      toast('Tracker connection requested successfully.', 'success');
      connectEventStream();
    } catch (error) {
      toast(error.message, 'error');
      await refreshStatus({ quiet: true });
    } finally {
      setButtonBusy(elements.connectButton, false);
    }
  }

  async function startSession(event) {
    event.preventDefault();
    const participantId = elements.participantId.value.trim();
    if (!participantId) {
      elements.participantId.focus();
      toast('Enter a coded participant ID before recording.', 'error');
      return;
    }
    setButtonBusy(elements.startSessionButton, true, 'Starting…');
    const payload = {
      participant_id: participantId,
      session_label: elements.sessionLabel.value.trim() || undefined,
      trial_id: elements.startingTrial.value.trim() || undefined,
      notes: elements.sessionNotes.value.trim() || undefined,
      metadata: {
        protocol: elements.protocolName.value.trim() || undefined,
        browser_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        viewport_px: [window.innerWidth, window.innerHeight],
        screen_px: [window.screen.width, window.screen.height],
      },
    };
    try {
      const result = await api('/api/session/start', { method: 'POST', body: payload });
      absorbStatus(result);
      if (result.session && state.status && !state.status.session) state.status.session = result.session;
      elements.trialId.value = String(payload.trial_id || '1');
      elements.phaseSelect.value = 'setup';
      await postContext({ phase: 'setup', trial_id: elements.trialId.value }, { quiet: true });
      toast(`Recording started${result.session?.id ? `: ${result.session.id}` : ''}.`, 'success');
      await refreshStatus({ quiet: true });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setButtonBusy(elements.startSessionButton, false);
    }
  }

  async function stopSession() {
    if (!window.confirm('Stop this recording and close its data files?')) return;
    setButtonBusy(elements.stopSessionButton, true, 'Saving…');
    try {
      const result = await api('/api/session/stop', { method: 'POST', body: { reason: 'operator_stop' } });
      absorbStatus(result);
      const directory = result.session?.directory;
      toast(directory ? `Recording saved in ${directory}` : 'Recording stopped and saved.', 'success');
      await refreshStatus({ quiet: true });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setButtonBusy(elements.stopSessionButton, false);
    }
  }

  async function postContext(context, { quiet = false } = {}) {
    try {
      const result = await api('/api/context', { method: 'POST', body: context });
      if (state.status) state.status.context = result.context ?? { ...(state.status.context || {}), ...context };
      updateContextSummary(result.context ?? context);
      return result.context ?? context;
    } catch (error) {
      if (!quiet) toast(error.message, 'error');
      throw error;
    }
  }

  async function applyContext() {
    setButtonBusy(elements.applyContextButton, true, 'Applying…');
    try {
      const context = await postContext({ phase: elements.phaseSelect.value, trial_id: elements.trialId.value.trim() || null });
      await safeEvent('context_changed', 'context_changed', { context });
      toast('Phase and trial context applied.', 'success');
    } catch { /* postContext displayed the error */ }
    finally { setButtonBusy(elements.applyContextButton, false); }
  }

  function updateContextSummary(context = state.status?.context || {}) {
    const phase = context.phase || elements.phaseSelect.value || 'setup';
    const trial = context.trial_id ?? elements.trialId.value ?? '—';
    const target = context.target_id ? ` · target ${context.target_id}` : '';
    elements.contextSummary.textContent = `Current: ${phase} · trial ${trial || '—'}${target}`;
  }

  async function nextTrial() {
    const current = elements.trialId.value.trim();
    if (!/^\d+$/.test(current)) {
      toast('Next numeric trial works when Trial ID is a whole number.', 'error');
      elements.trialId.focus();
      return;
    }
    elements.trialId.value = String(Number(current) + 1);
    await applyContext();
  }

  async function safeEvent(type, label, data = {}) {
    if (!isRunningSession()) return null;
    return api('/api/event', { method: 'POST', body: { type, label, data } });
  }

  async function addMarker() {
    const label = elements.markerLabel.value.trim();
    if (!label) {
      elements.markerLabel.focus();
      toast('Enter a marker label first.', 'error');
      return;
    }
    setButtonBusy(elements.markerButton, true, 'Adding…');
    try {
      await api('/api/event', {
        method: 'POST',
        body: {
          type: 'marker',
          label,
          data: { phase: elements.phaseSelect.value, trial_id: elements.trialId.value.trim() || null },
        },
      });
      elements.markerLabel.value = '';
      toast(`Marker added: ${label}`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setButtonBusy(elements.markerButton, false);
    }
  }

  async function loadProfiles({ quiet = false } = {}) {
    elements.refreshProfilesButton.disabled = true;
    try {
      const payload = await api('/api/calibration/profiles');
      state.profiles = Array.isArray(payload.profiles) ? payload.profiles : [];
      renderProfiles();
    } catch (error) {
      if (!quiet) toast(error.message, 'error');
      elements.profilesList.innerHTML = '';
      const empty = document.createElement('p'); empty.className = 'empty-state'; empty.textContent = 'Saved profiles are unavailable while the recorder is offline.';
      elements.profilesList.append(empty);
    } finally {
      elements.refreshProfilesButton.disabled = false;
    }
  }

  function renderProfiles() {
    if (!state.profiles.length) {
      elements.profilesList.innerHTML = '';
      const empty = document.createElement('p'); empty.className = 'empty-state'; empty.textContent = 'No calibration profiles saved yet.';
      elements.profilesList.append(empty);
      return;
    }
    const appliedId = state.status?.calibration?.profile_id;
    const workflowActive = state.calibration.active
      || state.accuracy.active
      || ['starting', 'collecting', 'finishing'].includes(asState(state.status?.calibration?.state))
      || ['running', 'settling', 'capturing', 'finishing'].includes(asState(state.status?.accuracy?.state));
    const fragment = document.createDocumentFragment();
    for (const profile of state.profiles) {
      const item = document.createElement('article'); item.className = 'profile-item';
      const copy = document.createElement('div');
      const title = document.createElement('h4'); title.textContent = profile.name || profile.profile_name || profile.id || 'Unnamed profile';
      const meta = document.createElement('div'); meta.className = 'profile-meta';
      const parts = [
        profile.participant_id ? `participant ${profile.participant_id}` : null,
        profile.created_at_utc ? shortDate(profile.created_at_utc) : null,
        finite(profile.size_bytes) ? `${profile.size_bytes} bytes` : null,
        profile.sha256 ? `sha256 ${String(profile.sha256).slice(0, 10)}…` : null,
      ].filter(Boolean);
      for (const part of parts) { const span = document.createElement('span'); span.textContent = part; meta.append(span); }
      if (String(appliedId) === String(profile.id)) {
        const applied = document.createElement('span'); applied.className = 'profile-applied'; applied.textContent = 'currently applied'; meta.append(applied);
      }
      copy.append(title, meta);
      const button = document.createElement('button'); button.type = 'button'; button.className = 'button button-secondary';
      button.textContent = String(appliedId) === String(profile.id) ? 'Apply again' : 'Apply explicitly';
      button.disabled = !daemonConnected() || workflowActive;
      button.addEventListener('click', () => applyProfile(profile, button));
      item.append(copy, button); fragment.append(item);
    }
    elements.profilesList.replaceChildren(fragment);
  }

  async function applyProfile(profile, button) {
    const profileName = profile.name || profile.profile_name || profile.id;
    const currentParticipant = elements.participantId.value.trim();
    const mismatch = profile.participant_id && currentParticipant && profile.participant_id !== currentParticipant;
    const warning = mismatch
      ? `\n\nWARNING: This profile belongs to ${profile.participant_id}, not ${currentParticipant}.`
      : '';
    const confirmed = window.confirm(
      `Apply calibration profile “${profileName}”?${warning}\n\nOnly continue if the participant, monitor, tracker mount, and physical placement match this profile.`,
    );
    if (!confirmed) return;
    setButtonBusy(button, true, 'Applying…');
    try {
      const result = await api('/api/calibration/apply', { method: 'POST', body: { profile_id: profile.id } });
      absorbStatus(result);
      toast(`Calibration profile applied: ${profileName}`, 'success');
      await safeEvent('calibration_profile_applied', 'calibration_profile_applied', { profile_id: profile.id, profile_name: profileName });
      await refreshStatus({ quiet: true });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setButtonBusy(button, false);
    }
  }

  function recentBinocularQuality(windowMs = 2_000) {
    const cutoff = performance.now() - windowMs;
    const recent = state.recentValidity.filter((item) => item.t >= cutoff);
    const binocular = recent.filter((item) => item.binocular).length;
    return {
      samples: recent.length,
      binocular,
      ratio: recent.length ? binocular / recent.length : 0,
    };
  }

  function latestEyePositionText() {
    const sample = state.lastSample;
    const vectors = [];
    if (
      sample?.validity_L === 0
      && sample.eye_origin_L_mm
      && finite(sample.eye_origin_L_mm.x)
      && finite(sample.eye_origin_L_mm.y)
      && finite(sample.eye_origin_L_mm.z)
    ) {
      vectors.push(sample.eye_origin_L_mm);
    }
    if (
      sample?.validity_R === 0
      && sample.eye_origin_R_mm
      && finite(sample.eye_origin_R_mm.x)
      && finite(sample.eye_origin_R_mm.y)
      && finite(sample.eye_origin_R_mm.z)
    ) {
      vectors.push(sample.eye_origin_R_mm);
    }
    if (!vectors.length) return 'Eye-position coordinates are not currently available.';
    const average = vectors.reduce(
      (sum, value) => ({ x: sum.x + value.x, y: sum.y + value.y, z: sum.z + value.z }),
      { x: 0, y: 0, z: 0 },
    );
    average.x /= vectors.length;
    average.y /= vectors.length;
    average.z /= vectors.length;
    return `Eye origin (tracker space): x ${average.x.toFixed(0)}, y ${average.y.toFixed(0)}, z ${average.z.toFixed(0)} mm.`;
  }

  async function runPositioningCheck() {
    state.calibration.mode = 'positioning';
    elements.calibrationOverlay.dataset.mode = 'positioning';
    elements.calibrationModeLabel.textContent = 'POSITION & EYE VISIBILITY CHECK';
    elements.calibrationPointNumber.textContent = '0';
    elements.calibrationPointTotal.textContent = String(calibrationPoints.length);
    elements.calibrationProgress.style.width = '0%';
    elements.calibrationTarget.style.left = '50%';
    elements.calibrationTarget.style.top = '50%';
    elements.calibrationTarget.style.opacity = '1';
    elements.calibrationTarget.disabled = true;
    const started = performance.now();
    while (state.calibration.active && state.calibration.mode === 'positioning') {
      const quality = recentBinocularQuality();
      const percent = Math.round(quality.ratio * 100);
      elements.calibrationInstruction.textContent = quality.samples < 12
        ? `Sit comfortably and look at the centre. Waiting for both eyes… ${latestEyePositionText()}`
        : `Both-eye visibility over the last two seconds: ${percent}%. Keep still. ${latestEyePositionText()}`;
      if (quality.samples >= 12 && quality.ratio >= 0.8) {
        setPill(elements.calibrationEyeStatus, `Position ready · ${percent}% both eyes`, 'good');
        elements.calibrationInstruction.textContent = `Position check passed (${percent}% binocular preview). Starting calibration…`;
        await delay(600);
        return state.calibration.active && state.calibration.mode === 'positioning';
      }
      if (performance.now() - started > 15_000) {
        throw new ApiError(
          'Position check did not see both eyes reliably. Move slightly nearer/farther or higher/lower, remove strong reflections, and try again.',
          'POSITION_CHECK_FAILED',
        );
      }
      await delay(250);
    }
    return false;
  }

  async function beginCalibration() {
    if (state.calibration.active || state.accuracy.active) return;
    if (!isRunningSession()) {
      elements.sessionForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast('Start a recording before calibration so every calibration and accuracy sample is saved.', 'error');
      return;
    }
    const participantId = elements.participantId.value.trim();
    if (!participantId) {
      elements.participantId.focus();
      toast('Enter the participant ID before calibration.', 'error');
      return;
    }
    try {
      readAccuracyGeometry();
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    const profileName = elements.profileName.value.trim() || `${participantId} · ${new Date().toISOString().slice(0, 10)}`;
    elements.profileName.value = profileName;
    state.calibration.active = true;
    state.calibration.busy = true;
    state.calibration.mode = 'positioning';
    state.calibration.index = 0;
    state.calibration.profileName = profileName;
    state.calibration.participantId = participantId;
    state.calibration.previousContext = { ...(state.status?.context || { phase: elements.phaseSelect.value, trial_id: elements.trialId.value }) };
    state.calibration.savedProfile = null;
    state.calibration.runAccuracyAfterCalibration = true;

    elements.calibrationOverlay.hidden = false;
    elements.calibrationOverlay.classList.remove('accuracy-mode');
    elements.calibrationOverlay.dataset.mode = 'positioning';
    elements.validationResult.hidden = true;
    elements.validationResult.className = 'validation-result';
    elements.calibrationModeLabel.textContent = 'POSITION & EYE VISIBILITY CHECK';
    elements.calibrationPointTotal.textContent = String(calibrationPoints.length);
    elements.cancelCalibrationButton.textContent = 'Cancel';
    elements.calibrationTarget.disabled = true;
    elements.calibrationTarget.style.opacity = '1';
    elements.calibrationTarget.style.left = '50%';
    elements.calibrationTarget.style.top = '50%';
    elements.calibrationInstruction.textContent = 'Checking that both eyes are visible before calibration…';
    syncControls();
    try {
      if (!document.fullscreenElement && elements.calibrationOverlay.requestFullscreen) {
        await elements.calibrationOverlay.requestFullscreen();
      }
      if (document.fullscreenElement !== elements.calibrationOverlay) {
        throw new ApiError('Accuracy testing requires this overlay to be fullscreen on the tracked monitor.', 'FULLSCREEN_REQUIRED');
      }
    } catch (error) {
      toast(error.message || 'Fullscreen was unavailable.', 'error');
      await closeCalibrationOverlay();
      return;
    }

    try {
      const positioned = await runPositioningCheck();
      if (!positioned) return;
      state.calibration.mode = 'calibration';
      elements.calibrationOverlay.dataset.mode = 'calibration';
      elements.calibrationModeLabel.textContent = '9-POINT CALIBRATION';
      elements.calibrationInstruction.textContent = 'Opening the device calibration realm…';
      const result = await api('/api/calibration/start', {
        method: 'POST', body: { profile_name: profileName, participant_id: participantId },
      });
      if (!state.calibration.active || state.calibration.mode !== 'calibration') {
        try {
          await api('/api/calibration/cancel', { method: 'POST', body: { reason: 'client_cancelled_during_start' } });
        } catch { /* cancellation may already have reached the server */ }
        return;
      }
      absorbStatus(result);
      try {
        await safeEvent('calibration_started', 'calibration_started', { profile_name: profileName, points: 9, margin: 0.1 });
      } catch (error) {
        toast(`Calibration audit marker warning: ${error.message}`, 'error');
      }
      if (!state.calibration.active || state.calibration.mode !== 'calibration') return;
      state.calibration.busy = false;
      await showCalibrationPoint(0);
    } catch (error) {
      toast(error.message, 'error');
      const refreshed = await refreshStatus({ quiet: true });
      if (['starting', 'collecting', 'error'].includes(asState(refreshed?.calibration?.state))) {
        try {
          await api('/api/calibration/cancel', { method: 'POST', body: { reason: 'client_start_failed' } });
        } catch { /* best effort: the status panel will expose any remaining realm */ }
      }
      await closeCalibrationOverlay({ restoreContext: true });
    }
  }

  async function showCalibrationPoint(index) {
    const point = calibrationPoints[index];
    if (!point || !state.calibration.active || state.calibration.mode !== 'calibration') return;
    state.calibration.index = index;
    elements.calibrationPointNumber.textContent = String(index + 1);
    elements.calibrationProgress.style.width = `${index / calibrationPoints.length * 100}%`;
    elements.calibrationTarget.style.left = `${point.x * 100}%`;
    elements.calibrationTarget.style.top = `${point.y * 100}%`;
    elements.calibrationTarget.style.opacity = '1';
    elements.calibrationTarget.disabled = true;
    elements.calibrationTarget.classList.remove('capturing');
    elements.calibrationInstruction.textContent = index === 0
      ? 'Centre point first. Ask the participant to look at the target, then click it when their gaze is steady.'
      : 'Ask the participant to follow the target. Click it once their gaze is steady.';
    const targetId = `cal-${String(index + 1).padStart(2, '0')}`;
    try {
      await postContext({
        phase: 'calibration',
        target_id: targetId,
        target_x_norm: point.x,
        target_y_norm: point.y,
        marker: `calibration_target_${index + 1}_shown`,
      }, { quiet: true });
      await safeEvent('calibration_target_shown', `calibration_target_${index + 1}_shown`, {
        target_id: targetId, index, x: point.x, y: point.y,
      });
    } catch (error) {
      toast(`Target tag failed: ${error.message}`, 'error');
    }
    window.setTimeout(() => {
      if (state.calibration.active && state.calibration.mode === 'calibration' && state.calibration.index === index && !state.calibration.busy) {
        elements.calibrationTarget.disabled = false;
        elements.calibrationTarget.focus({ preventScroll: true });
      }
    }, 450);
  }

  async function captureCalibrationPoint() {
    if (!state.calibration.active || state.calibration.mode !== 'calibration' || state.calibration.busy) return;
    const index = state.calibration.index;
    const point = calibrationPoints[index];
    const targetId = `cal-${String(index + 1).padStart(2, '0')}`;
    state.calibration.busy = true;
    elements.calibrationTarget.disabled = true;
    elements.calibrationTarget.classList.add('capturing');
    elements.calibrationInstruction.textContent = `Collecting point ${index + 1}… keep looking at the target.`;
    try {
      await safeEvent('calibration_target_capture_requested', `calibration_target_${index + 1}_capture`, {
        target_id: targetId, index, x: point.x, y: point.y,
      });
      await api('/api/calibration/point', {
        method: 'POST', body: { x: point.x, y: point.y, target_id: targetId },
      });
      if (!state.calibration.active || state.calibration.mode !== 'calibration') return;
      await safeEvent('calibration_target_captured', `calibration_target_${index + 1}_captured`, {
        target_id: targetId, index, x: point.x, y: point.y,
      });
      if (!state.calibration.active || state.calibration.mode !== 'calibration') return;
      elements.calibrationProgress.style.width = `${(index + 1) / calibrationPoints.length * 100}%`;
      if (index + 1 < calibrationPoints.length) {
        state.calibration.busy = false;
        await showCalibrationPoint(index + 1);
      } else {
        await finishCalibration();
      }
    } catch (error) {
      state.calibration.busy = false;
      elements.calibrationTarget.classList.remove('capturing');
      elements.calibrationTarget.disabled = false;
      elements.calibrationInstruction.textContent = `Point ${index + 1} failed. Check eye visibility, then click the same target to retry.`;
      toast(error.message, 'error');
    }
  }

  async function finishCalibration() {
    state.calibration.busy = true;
    elements.calibrationTarget.style.opacity = '0';
    elements.calibrationInstruction.textContent = 'Computing and saving calibration… do not move the tracker.';
    try {
      const result = await api('/api/calibration/finish', {
        method: 'POST',
        body: { profile_name: state.calibration.profileName, participant_id: state.calibration.participantId },
      });
      absorbStatus(result);
      if (!state.calibration.active || state.calibration.mode !== 'calibration') return;
      try {
        await safeEvent('calibration_finished', 'calibration_finished', {
          profile_id: result.profile?.id, profile_name: result.profile?.name || state.calibration.profileName,
        });
      } catch (error) {
        toast(`Calibration audit marker warning: ${error.message}`, 'error');
      }
      if (!state.calibration.active || state.calibration.mode !== 'calibration') return;
      state.calibration.savedProfile = result.profile || null;
      toast(`Calibration saved${result.profile?.name ? `: ${result.profile.name}` : ''}. Starting the independent accuracy test.`, 'success');
      await loadProfiles({ quiet: true });
      await beginAccuracyTest({ reuseOverlay: true });
    } catch (error) {
      if (!state.calibration.active || state.calibration.mode !== 'calibration') return;
      state.calibration.busy = false;
      elements.calibrationInstruction.textContent = 'Calibration could not be finished. Cancel safely or try finishing again by clicking the target.';
      elements.calibrationTarget.style.opacity = '1';
      elements.calibrationTarget.disabled = false;
      toast(error.message, 'error');
    }
  }

  function readAccuracyGeometry() {
    const raw = [
      elements.displayWidthMm.value.trim(),
      elements.displayHeightMm.value.trim(),
      elements.viewingDistanceMm.value.trim(),
    ];
    if (raw.every((value) => value === '')) return null;
    if (raw.some((value) => value === '')) {
      throw new ApiError(
        'Enter display width, display height, and viewing distance together, or leave all three empty.',
        'INCOMPLETE_GEOMETRY',
      );
    }
    const [screenWidth, screenHeight, viewingDistance] = raw.map(Number);
    if (
      !finite(screenWidth) || screenWidth < 50 || screenWidth > 5_000
      || !finite(screenHeight) || screenHeight < 50 || screenHeight > 5_000
      || !finite(viewingDistance) || viewingDistance < 100 || viewingDistance > 5_000
    ) {
      throw new ApiError(
        'Measured width/height must be 50–5000 mm and viewing distance must be 100–5000 mm.',
        'INVALID_GEOMETRY',
      );
    }
    return {
      screen_width_mm: screenWidth,
      screen_height_mm: screenHeight,
      viewing_distance_mm: viewingDistance,
      source: 'operator_measured',
    };
  }

  function currentAccuracyViewport() {
    return {
      width_px: Math.round(window.innerWidth),
      height_px: Math.round(window.innerHeight),
      device_pixel_ratio: window.devicePixelRatio || 1,
      screen_width_px: Math.round(window.screen.width),
      screen_height_px: Math.round(window.screen.height),
      fullscreen: document.fullscreenElement === elements.calibrationOverlay,
    };
  }

  function seedToUint32(seed) {
    let hash = 2166136261;
    for (const char of String(seed)) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function seededRandom(seed) {
    let value = seedToUint32(seed) || 0x6d2b79f5;
    return () => {
      value += 0x6d2b79f5;
      let mixed = value;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  function shuffled(values, random) {
    const result = values.slice();
    for (let index = result.length - 1; index > 0; index -= 1) {
      const other = Math.floor(random() * (index + 1));
      [result[index], result[other]] = [result[other], result[index]];
    }
    return result;
  }

  function newAccuracySeed() {
    if (window.crypto?.getRandomValues) {
      const values = new Uint32Array(2);
      window.crypto.getRandomValues(values);
      return `${values[0].toString(16).padStart(8, '0')}${values[1].toString(16).padStart(8, '0')}`;
    }
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  }

  function buildAccuracyTargets(seed) {
    const coordinates = [0.15, 0.38, 0.62, 0.85];
    const grid = [];
    for (let row = 0; row < coordinates.length; row += 1) {
      for (let column = 0; column < coordinates.length; column += 1) {
        grid.push({ x: coordinates[column], y: coordinates[row], row: row + 1, column: column + 1 });
      }
    }
    const random = seededRandom(seed);
    const targets = [{
      target_id: 'accuracy-center-before',
      x: 0.5,
      y: 0.5,
      role: 'center_anchor',
      block: 0,
    }];
    for (const block of [1, 2]) {
      for (const point of shuffled(grid, random)) {
        targets.push({
          target_id: `accuracy-b${block}-r${point.row}c${point.column}`,
          x: point.x,
          y: point.y,
          role: 'scored',
          block,
        });
      }
    }
    targets.push({
      target_id: 'accuracy-center-after',
      x: 0.5,
      y: 0.5,
      role: 'center_anchor',
      block: 3,
    });
    return targets;
  }

  function nextPaint() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  async function ensureAccuracyFullscreen() {
    elements.calibrationOverlay.hidden = false;
    if (document.fullscreenElement !== elements.calibrationOverlay) {
      if (!elements.calibrationOverlay.requestFullscreen) {
        throw new ApiError('This browser does not provide the fullscreen API required for scoring.', 'FULLSCREEN_UNAVAILABLE');
      }
      await elements.calibrationOverlay.requestFullscreen();
    }
    if (document.fullscreenElement !== elements.calibrationOverlay) {
      throw new ApiError('The accuracy test must stay fullscreen on the tracked monitor.', 'FULLSCREEN_REQUIRED');
    }
  }

  async function runAccuracyPositioningCheck() {
    elements.calibrationModeLabel.textContent = 'PRE-TEST EYE VISIBILITY CHECK';
    elements.calibrationPointNumber.textContent = '0';
    elements.calibrationPointTotal.textContent = String(state.accuracy.targets.length);
    elements.calibrationProgress.style.width = '0%';
    elements.calibrationTarget.style.left = '50%';
    elements.calibrationTarget.style.top = '50%';
    elements.calibrationTarget.style.opacity = '1';
    elements.calibrationTarget.disabled = true;
    const started = performance.now();
    while (state.accuracy.active) {
      const quality = recentBinocularQuality();
      const percent = Math.round(quality.ratio * 100);
      elements.calibrationInstruction.textContent = quality.samples < 12
        ? `Look at the centre while both eyes are checked… ${latestEyePositionText()}`
        : `Recent binocular visibility: ${percent}%. Keep the calibrated position. ${latestEyePositionText()}`;
      if (quality.samples >= 12 && quality.ratio >= 0.8) {
        setPill(elements.calibrationEyeStatus, `Ready · ${percent}% both eyes`, 'good');
        elements.calibrationInstruction.textContent = 'Eye visibility is ready. The scored targets will begin after a short countdown.';
        await delay(500);
        return state.accuracy.active;
      }
      if (performance.now() - started > 15_000) {
        throw new ApiError(
          'Both eyes were not visible reliably. Adjust seating, distance, height, lighting, or reflections, then recalibrate if the setup moved.',
          'POSITION_CHECK_FAILED',
        );
      }
      await delay(250);
    }
    return false;
  }

  async function beginAccuracyTest({ reuseOverlay = false } = {}) {
    if (!isRunningSession()) {
      toast('Start a recording before the accuracy test.', 'error');
      return;
    }
    const calibrationReady = ['complete', 'applied'].includes(asState(state.status?.calibration?.state))
      && Boolean(state.status?.calibration?.profile_id);
    if (!calibrationReady) {
      toast('Complete or apply a calibration before running the accuracy test.', 'error');
      return;
    }
    if (state.accuracy.active) return;

    let geometry;
    try {
      geometry = readAccuracyGeometry();
    } catch (error) {
      toast(error.message, 'error');
      return;
    }

    const seed = newAccuracySeed();
    state.accuracy = {
      ...state.accuracy,
      active: true,
      busy: true,
      cancelled: false,
      closing: false,
      testId: null,
      targets: buildAccuracyTargets(seed),
      index: 0,
      report: null,
      geometry,
      viewport: null,
      previousContext: { ...(state.status?.context || {}) },
      seed,
    };
    state.calibration.mode = 'accuracy';
    elements.calibrationOverlay.dataset.mode = 'accuracy';
    elements.calibrationOverlay.classList.add('accuracy-mode');
    elements.validationResult.hidden = true;
    elements.validationResult.className = 'validation-result accuracy-result-panel';
    elements.cancelCalibrationButton.textContent = 'Cancel accuracy test';
    elements.cancelCalibrationButton.disabled = false;
    elements.calibrationTarget.classList.remove('capturing');
    elements.calibrationTarget.disabled = true;
    elements.calibrationInstruction.textContent = 'Preparing the independent accuracy test…';
    syncControls();

    try {
      await ensureAccuracyFullscreen();
      const positioned = await runAccuracyPositioningCheck();
      if (!positioned) return;
      const viewport = currentAccuracyViewport();
      if (!viewport.fullscreen) throw new ApiError('Fullscreen was lost before scoring.', 'FULLSCREEN_REQUIRED');
      state.accuracy.viewport = viewport;
      const result = await api('/api/accuracy/start', {
        method: 'POST',
        body: {
          protocol: 'et5-static-accuracy-v1',
          mode: 'standard-4x4-two-blocks',
          sequence_seed: seed,
          fullscreen: true,
          viewport,
          geometry,
          settle_ms: 900,
          capture_ms: 1_800,
          warmup_ms: 200,
          targets: state.accuracy.targets,
        },
      });
      absorbStatus(result);
      state.accuracy.testId = result.accuracy?.test_id ?? null;
      if (!state.accuracy.active || state.accuracy.cancelled) {
        if (state.accuracy.testId) {
          try {
            await api('/api/accuracy/cancel', { method: 'POST', body: { reason: 'client_cancelled_during_start' } });
          } catch { /* cancellation may already have reached the server */ }
        }
        return;
      }
      elements.calibrationModeLabel.textContent = 'INDEPENDENT ACCURACY & PRECISION TEST';
      elements.calibrationPointTotal.textContent = String(state.accuracy.targets.length);
      elements.calibrationTarget.style.opacity = '0';
      for (let count = 3; count >= 1; count -= 1) {
        if (!state.accuracy.active) return;
        elements.calibrationInstruction.textContent = `Keep your head comfortable and steady. Test begins in ${count}…`;
        await delay(700);
      }
      await runAccuracySequence();
    } catch (error) {
      if (!state.accuracy.cancelled && error.code !== 'ACCURACY_CANCELLED' && !state.accuracy.closing) {
        toast(error.message, 'error');
        await cancelAccuracyWorkflow(error.code || 'accuracy_error', { notifyServer: state.accuracy.testId != null });
      }
    }
  }

  async function runAccuracySequence() {
    while (state.accuracy.active && state.accuracy.index < state.accuracy.targets.length) {
      const index = state.accuracy.index;
      const target = state.accuracy.targets[index];
      elements.calibrationTarget.style.opacity = '0';
      elements.calibrationInstruction.textContent = 'Move your eyes naturally to the next target when it appears.';
      await delay(300);
      if (!state.accuracy.active) return;

      elements.calibrationPointNumber.textContent = String(index + 1);
      elements.calibrationTarget.style.left = `${target.x * 100}%`;
      elements.calibrationTarget.style.top = `${target.y * 100}%`;
      elements.calibrationTarget.style.opacity = '1';
      elements.calibrationTarget.disabled = true;
      elements.calibrationProgress.style.width = `${index / state.accuracy.targets.length * 100}%`;
      elements.calibrationInstruction.textContent = `Point ${index + 1} of ${state.accuracy.targets.length}: look at the centre of the target. Capture is automatic; do not follow any gaze cursor.`;
      await nextPaint();
      if (!state.accuracy.active) return;
      const viewport = currentAccuracyViewport();
      if (!viewport.fullscreen) {
        throw new ApiError('Fullscreen was lost before this point could be captured.', 'FULLSCREEN_REQUIRED');
      }

      const result = await api('/api/accuracy/point', {
        method: 'POST',
        body: {
          target_id: target.target_id,
          viewport,
          client_painted_at_utc: new Date().toISOString(),
          client_painted_monotonic_ms: performance.now(),
        },
      });
      absorbStatus(result);
      if (!state.accuracy.active) return;
      state.accuracy.index = index + 1;
      elements.calibrationProgress.style.width = `${state.accuracy.index / state.accuracy.targets.length * 100}%`;
    }
    if (!state.accuracy.active) return;

    elements.calibrationTarget.style.opacity = '0';
    elements.calibrationInstruction.textContent = 'Computing full-rate accuracy, precision, validity, and drift results…';
    const result = await api('/api/accuracy/finish', { method: 'POST', body: {} });
    if (!state.accuracy.active) return;
    absorbStatus(result);
    state.accuracy.report = result.report;
    state.accuracy.active = false;
    state.accuracy.busy = false;
    state.calibration.active = false;
    state.calibration.busy = false;
    state.calibration.mode = 'result';
    elements.calibrationOverlay.dataset.mode = 'result';
    elements.calibrationOverlay.classList.remove('accuracy-mode');
    renderAccuracyReport(result.report);
    syncControls();
  }

  function metricValue(metric, geometry, digits = 1) {
    if (geometry && finite(metric?.visual_angle_deg)) return `${metric.visual_angle_deg.toFixed(2)}°`;
    if (finite(metric?.viewport_px)) return `${metric.viewport_px.toFixed(digits)} CSS viewport px`;
    return '—';
  }

  function appendResultMetric(fragment, label, value, unit = '') {
    const wrapper = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = unit ? `${value} ${unit}` : value;
    wrapper.append(dt, dd);
    fragment.append(wrapper);
  }

  function renderAccuracyReport(report) {
    if (!report) return;
    elements.accuracyDownloadStatus.textContent = '';
    elements.downloadAccuracyPngButton.disabled = false;
    const summary = report.summary ?? {};
    const outcome = summary.diagnostic_outcome ?? {};
    const passed = outcome.passed === true;
    const geometry = report.geometry != null;
    const accuracy = summary.accuracy_across_points ?? {};
    const precision = summary.precision_across_points ?? {};
    const accuracyPrimary = geometry
      ? accuracy.visual_angle_deg
      : accuracy.viewport_px;
    const precisionPrimary = geometry
      ? precision.rms_sample_to_sample_visual_angle_deg
      : precision.rms_sample_to_sample_viewport_px;
    const unit = geometry ? '°' : 'CSS viewport px';
    const metrics = document.createDocumentFragment();
    appendResultMetric(metrics, 'Median accuracy error', finite(accuracyPrimary?.median) ? accuracyPrimary.median.toFixed(geometry ? 2 : 1) : '—', unit);
    appendResultMetric(metrics, '95th percentile accuracy', finite(accuracyPrimary?.p95) ? accuracyPrimary.p95.toFixed(geometry ? 2 : 1) : '—', unit);
    appendResultMetric(metrics, 'Worst target', finite(accuracyPrimary?.worst) ? accuracyPrimary.worst.toFixed(geometry ? 2 : 1) : '—', unit);
    appendResultMetric(metrics, 'Median RMS precision', finite(precisionPrimary?.median) ? precisionPrimary.median.toFixed(geometry ? 2 : 1) : '—', unit);
    appendResultMetric(
      metrics,
      'Analyzed binocular gaze',
      finite(summary.validity?.overall_analyzed_binocular_ratio)
        ? `${(summary.validity.overall_analyzed_binocular_ratio * 100).toFixed(1)}%`
        : '—',
    );
    appendResultMetric(
      metrics,
      'Centre drift',
      metricValue(summary.center_drift?.radial, geometry),
    );
    elements.validationResultMetrics.replaceChildren(metrics);

    elements.validationResult.className = `validation-result accuracy-result-panel ${passed ? 'pass' : 'review'}`;
    elements.validationResultTitle.textContent = passed ? 'MEETS LOCAL EXPERIMENTAL CRITERIA' : 'REVIEW SETUP & RECALIBRATE';
    elements.validationResultSummary.textContent = passed
      ? 'The independent scored targets met this tool’s local completeness, validity, accuracy, and precision checks. Repeat the test if the participant or setup moves.'
      : 'One or more local checks failed. Review the guidance below, correct the physical setup, recalibrate, and run a new independent test.';
    setPill(elements.accuracyResultState, passed ? 'Local checks met' : 'Review required', passed ? 'good' : 'bad');

    renderAccuracyPointTable(report.points ?? [], geometry);
    renderAccuracyDiagnosis(report);
    elements.validationResult.hidden = false;
    elements.cancelCalibrationButton.textContent = 'Close';
    elements.calibrationInstruction.textContent = 'Accuracy and precision test complete. Review the report below.';
    queueDraw();
    toast(passed ? 'Accuracy test completed; local checks were met.' : 'Accuracy test completed; setup review is recommended.', passed ? 'success' : 'error');
  }

  function renderAccuracyPointTable(points, geometry) {
    const fragment = document.createDocumentFragment();
    for (const point of points) {
      const row = document.createElement('tr');
      const target = point.target ?? point.target_norm;
      const centre = point.median_gaze_norm;
      const accuracyMetric = point.accuracy?.robust_median_gaze_to_target;
      const precisionMetric = point.precision?.rms_sample_to_sample;
      const valid = point.counts?.analyzed_binocular_samples
        ?? point.counts?.analyzed_valid_samples
        ?? 0;
      const total = point.counts?.total_samples ?? 0;
      const binocular = point.ratios?.analyzed_binocular_ratio;
      const sufficient = valid >= 20 && (binocular ?? 0) >= 0.7;
      const cells = [
        `${Number(point.point_index ?? 0) + 1}${point.role === 'center_anchor' ? ' · anchor' : ''}`,
        target && finite(target.x) && finite(target.y) ? `${target.x.toFixed(2)}, ${target.y.toFixed(2)}` : '—',
        centre && finite(centre.x) && finite(centre.y) ? `${centre.x.toFixed(4)}, ${centre.y.toFixed(4)}` : '—',
        metricValue(accuracyMetric, geometry),
        metricValue(precisionMetric, geometry),
        `${valid} / ${total}`,
        finite(binocular) ? `${(binocular * 100).toFixed(0)}%` : '—',
        point.complete && sufficient ? 'Usable' : 'Review',
      ];
      for (const value of cells) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      if (!sufficient) row.classList.add('field-invalid');
      fragment.append(row);
    }
    elements.accuracyPointTableBody.replaceChildren(fragment);
  }

  function renderAccuracyDiagnosis(report) {
    const summary = report.summary ?? {};
    const failed = new Set(summary.diagnostic_outcome?.failed_check_ids ?? []);
    const items = [];
    if ([...failed].some((id) => id.includes('valid'))) {
      items.push('Validity was low: adjust chair distance/height, keep both eyes unobstructed, reduce strong reflections, and confirm the tracker is centred.');
    }
    if ([...failed].some((id) => id.includes('accuracy'))) {
      items.push('Accuracy error was high: confirm the browser is on the calibrated monitor, the tracker has not moved, then recalibrate from the participant’s normal posture.');
    }
    if ([...failed].some((id) => id.includes('precision'))) {
      items.push('Precision was noisy: keep the target fixation steady, stabilize the tracker and monitor, and check lighting, glasses, eyelashes, or head movement.');
    }
    const drift = summary.center_drift?.radial?.viewport_diagonal_fraction;
    if (finite(drift) && drift > 0.03) {
      items.push('The repeated centre target drifted noticeably. Let the participant rest, restore their original seating position, then recalibrate and retest.');
    }
    if (!items.length) {
      items.push('No local check failed. Keep the tracker, monitor, chair, lighting, and participant position unchanged during the task.');
    }
    items.push('Do not mathematically force gaze onto these targets. Any correction must be followed by a new calibration and independent retest.');
    const fragment = document.createDocumentFragment();
    for (const text of items) {
      const item = document.createElement('li');
      item.textContent = text;
      fragment.append(item);
    }
    elements.accuracyDiagnosisList.replaceChildren(fragment);
  }

  async function cancelAccuracyWorkflow(reason = 'operator_cancelled', { notifyServer = true, closeOverlay = true } = {}) {
    if (state.accuracy.closing) return;
    state.accuracy.closing = true;
    const wasActive = state.accuracy.active;
    state.accuracy.active = false;
    state.accuracy.cancelled = true;
    if (notifyServer && state.accuracy.testId) {
      try {
        await api('/api/accuracy/cancel', { method: 'POST', body: { reason } });
      } catch (error) {
        if (error.code !== 'ACCURACY_NOT_ACTIVE') toast(`Accuracy cancellation warning: ${error.message}`, 'error');
      }
    }
    state.calibration.active = false;
    state.calibration.busy = false;
    state.calibration.mode = 'idle';
    elements.calibrationOverlay.classList.remove('accuracy-mode');
    delete elements.calibrationOverlay.dataset.mode;
    state.accuracy.closing = false;
    if (closeOverlay) await closeCalibrationOverlay();
    if (wasActive && reason === 'operator_cancelled') toast('Accuracy test cancelled; the saved calibration was not removed.', 'success');
    await refreshStatus({ quiet: true });
  }

  function pngReportParticipant(report) {
    const session = state.status?.session;
    if (
      session?.participant_id
      && (!report?.raw_session?.id || !session.id || session.id === report.raw_session.id)
    ) {
      return String(session.participant_id);
    }
    return String(state.calibration.participantId || 'Not recorded');
  }

  function pngReportDate(report) {
    const value = report?.ended_at_utc
      ?? report?.summary?.finished_at_utc
      ?? report?.finished_at_utc;
    const date = new Date(value);
    return Number.isFinite(date.getTime())
      ? date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
      : 'Not recorded';
  }

  function pngReportDuration(report) {
    const started = new Date(report?.started_at_utc ?? report?.summary?.started_at_utc);
    const ended = new Date(
      report?.ended_at_utc
      ?? report?.summary?.finished_at_utc
      ?? report?.finished_at_utc,
    );
    const seconds = (ended.getTime() - started.getTime()) / 1000;
    if (!finite(seconds) || seconds < 0) return 'Not available';
    if (seconds < 60) return `${seconds.toFixed(1)} seconds`;
    return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} sec`;
  }

  function cssPixelAndDiagonalLines(px, fraction, digits = 1) {
    const lines = [];
    if (finite(px)) lines.push(`${px.toFixed(digits)} CSS px`);
    if (finite(fraction)) lines.push(`${(fraction * 100).toFixed(2)}% of viewport diagonal`);
    return lines.length ? lines : ['Not available'];
  }

  function roundedRectPath(ctx, x, y, width, height, radius) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function fillRoundedRect(ctx, x, y, width, height, radius, fill, stroke = null) {
    roundedRectPath(ctx, x, y, width, height, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function wrappedCanvasLines(ctx, text, maxWidth) {
    const words = String(text ?? '').split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    const lines = [];
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (!line || ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawWrappedCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines = Infinity) {
    const lines = wrappedCanvasLines(ctx, text, maxWidth);
    const count = Math.min(lines.length, maxLines);
    for (let index = 0; index < count; index += 1) {
      let line = lines[index];
      if (index === count - 1 && lines.length > maxLines) {
        while (line.length > 1 && ctx.measureText(`${line}...`).width > maxWidth) {
          line = line.slice(0, -1);
        }
        line += '...';
      }
      ctx.fillText(line, x, y + index * lineHeight);
    }
    return y + count * lineHeight;
  }

  function drawPngMetricCard(ctx, x, y, width, height, label, lines, accent) {
    ctx.save();
    ctx.lineWidth = 2;
    fillRoundedRect(ctx, x, y, width, height, 20, '#0b1c28', '#254359');
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, 7, height);
    ctx.fillStyle = '#8faabe';
    ctx.font = '700 21px Inter, "Segoe UI", sans-serif';
    ctx.fillText(label.toUpperCase(), x + 28, y + 39);
    const values = Array.isArray(lines) ? lines : [lines];
    ctx.fillStyle = '#f2fbff';
    ctx.font = '700 29px "Cascadia Mono", Consolas, monospace';
    values.slice(0, 2).forEach((value, index) => {
      ctx.fillText(String(value), x + 28, y + 82 + index * 34);
    });
    ctx.restore();
  }

  function drawPngMapLegend(ctx, x, y) {
    const entries = [
      ['target', 'Target'],
      ['sample', 'Valid gaze sample'],
      ['centre', 'Median gaze'],
      ['connector', 'Target-to-gaze connector'],
    ];
    let cursor = x;
    ctx.font = '600 20px Inter, "Segoe UI", sans-serif';
    for (const [type, label] of entries) {
      ctx.save();
      if (type === 'target') {
        ctx.beginPath();
        ctx.arc(cursor + 10, y - 6, 9, 0, Math.PI * 2);
        ctx.strokeStyle = '#f5fbff';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cursor + 10, y - 6, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#ff6d7a';
        ctx.fill();
      } else if (type === 'sample') {
        ctx.beginPath();
        ctx.arc(cursor + 10, y - 6, 5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(54,214,208,.82)';
        ctx.fill();
      } else if (type === 'centre') {
        ctx.translate(cursor + 10, y - 6);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#36d6d0';
        ctx.fillRect(-7, -7, 14, 14);
      } else {
        ctx.beginPath();
        ctx.moveTo(cursor, y - 6);
        ctx.lineTo(cursor + 22, y - 6);
        ctx.strokeStyle = '#ffc85c';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.restore();
      ctx.fillStyle = '#afc2d2';
      ctx.fillText(label, cursor + 31, y);
      cursor += 51 + ctx.measureText(label).width;
    }
  }

  function drawPngProvenanceRow(ctx, label, value, x, y, width) {
    ctx.fillStyle = '#7f9aae';
    ctx.font = '700 18px Inter, "Segoe UI", sans-serif';
    ctx.fillText(label.toUpperCase(), x, y);
    ctx.fillStyle = '#e1edf4';
    ctx.font = '600 22px "Cascadia Mono", Consolas, monospace';
    return drawWrappedCanvasText(ctx, value || 'Not recorded', x, y + 31, width, 29, 3) + 18;
  }

  function buildAccuracyPng(report) {
    const width = 2400;
    const height = 1800;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser could not create the report image.');
    const summary = report?.summary ?? {};
    const outcome = summary.diagnostic_outcome ?? {};
    const passed = outcome.passed === true;
    const viewport = accuracyViewport(report);
    const accuracy = summary.accuracy_across_points ?? {};
    const precision = summary.precision_across_points ?? {};
    const validity = summary.validity?.overall_analyzed_binocular_ratio;
    const drift = summary.center_drift?.radial ?? {};
    const scoredPoints = (report?.points ?? []).filter((point) => point?.role !== 'center_anchor');
    const participant = pngReportParticipant(report);
    const outcomeTitle = String(
      outcome.label
      ?? (passed ? 'Meets local experimental criteria' : 'Review local experimental result'),
    ).toUpperCase();

    const background = ctx.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, '#06121c');
    background.addColorStop(1, '#03080d');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(54,214,208,.05)';
    ctx.beginPath();
    ctx.arc(380, 120, 520, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#36d6d0';
    ctx.font = '800 23px Inter, "Segoe UI", sans-serif';
    ctx.fillText('ET5 RECORDER - ACCURACY & PRECISION REPORT', 90, 92);
    ctx.fillStyle = '#f3fbff';
    ctx.font = '800 58px Inter, "Segoe UI", sans-serif';
    ctx.fillText('Visual accuracy report', 90, 164);
    ctx.fillStyle = '#a7bdcc';
    ctx.font = '500 25px Inter, "Segoe UI", sans-serif';
    ctx.fillText(`Participant: ${participant}`, 90, 213);
    ctx.fillText(`Completed: ${pngReportDate(report)}`, 90, 251);
    ctx.fillText(`Test ID: ${report?.test_id ?? 'Not recorded'}`, 90, 289);

    ctx.lineWidth = 2;
    fillRoundedRect(
      ctx,
      1710,
      86,
      600,
      176,
      24,
      passed ? 'rgba(77,225,164,.12)' : 'rgba(255,200,92,.12)',
      passed ? '#4de1a4' : '#ffc85c',
    );
    ctx.fillStyle = passed ? '#90edc4' : '#ffe0a0';
    ctx.font = '800 21px Inter, "Segoe UI", sans-serif';
    ctx.fillText(passed ? 'LOCAL CHECK PASSED' : 'SETUP REVIEW REQUIRED', 1748, 132);
    ctx.fillStyle = '#f2fbff';
    ctx.font = '750 29px Inter, "Segoe UI", sans-serif';
    drawWrappedCanvasText(ctx, outcomeTitle, 1748, 177, 520, 36, 2);
    ctx.fillStyle = '#9db3c2';
    ctx.font = '500 18px Inter, "Segoe UI", sans-serif';
    ctx.fillText('Local experimental criteria only', 1748, 234);

    const metricGap = 20;
    const metricWidth = (2220 - metricGap * 2) / 3;
    const metricHeight = 132;
    const metricRows = [
      [
        'Median target error',
        cssPixelAndDiagonalLines(
          accuracy.viewport_px?.median,
          accuracy.viewport_diagonal_fraction?.median,
        ),
        '#36d6d0',
      ],
      [
        'Worst target error',
        cssPixelAndDiagonalLines(
          accuracy.viewport_px?.worst,
          accuracy.viewport_diagonal_fraction?.worst,
        ),
        '#ffc85c',
      ],
      [
        'Median RMS precision',
        cssPixelAndDiagonalLines(
          precision.rms_sample_to_sample_viewport_px?.median,
          precision.rms_sample_to_sample_viewport_diagonal_fraction?.median,
        ),
        '#59a8ff',
      ],
      [
        'Analyzed binocular data',
        finite(validity)
          ? [`${(validity * 100).toFixed(1)}%`, 'of unique received frames']
          : ['Not available'],
        '#9b8cff',
      ],
      [
        'Centre repeat drift',
        cssPixelAndDiagonalLines(drift.viewport_px, drift.viewport_diagonal_fraction),
        '#ff9f7a',
      ],
      [
        'Scored target points',
        [
          `${scoredPoints.filter((point) => point.complete).length} of ${scoredPoints.length}`,
          `${scoredPoints.length} point records in report`,
        ],
        '#4de1a4',
      ],
    ];
    metricRows.forEach(([label, values, accent], index) => {
      const column = index % 3;
      const row = Math.floor(index / 3);
      drawPngMetricCard(
        ctx,
        90 + column * (metricWidth + metricGap),
        330 + row * (metricHeight + 18),
        metricWidth,
        metricHeight,
        label,
        values,
        accent,
      );
    });

    const mapPanel = { x: 90, y: 646, width: 1510, height: 760 };
    fillRoundedRect(ctx, mapPanel.x, mapPanel.y, mapPanel.width, mapPanel.height, 24, '#07141e', '#28465b');
    ctx.fillStyle = '#eef8fc';
    ctx.font = '750 30px Inter, "Segoe UI", sans-serif';
    ctx.fillText('Scored-target map', mapPanel.x + 38, mapPanel.y + 49);
    ctx.fillStyle = '#839eaf';
    ctx.font = '500 20px Inter, "Segoe UI", sans-serif';
    ctx.fillText(
      `Recorded viewport ${viewport.width_px} x ${viewport.height_px} CSS px - aspect ratio preserved`,
      mapPanel.x + 38,
      mapPanel.y + 82,
    );
    drawPngMapLegend(ctx, mapPanel.x + 38, mapPanel.y + 120);
    const mapRect = containedAspectRect(
      {
        x: mapPanel.x + 38,
        y: mapPanel.y + 152,
        width: mapPanel.width - 76,
        height: mapPanel.height - 190,
      },
      viewport.width_px / viewport.height_px,
    );
    drawAccuracyMap(ctx, report, mapRect, {
      scoredOnly: true,
      sampleColor: 'rgba(54,214,208,.24)',
      connectorWidth: 3,
      borderWidth: 2,
    });

    const provenance = { x: 1630, y: 646, width: 680, height: 760 };
    fillRoundedRect(ctx, provenance.x, provenance.y, provenance.width, provenance.height, 24, '#07141e', '#28465b');
    ctx.fillStyle = '#eef8fc';
    ctx.font = '750 30px Inter, "Segoe UI", sans-serif';
    ctx.fillText('Test provenance', provenance.x + 34, provenance.y + 49);
    let provenanceY = provenance.y + 91;
    const provenanceX = provenance.x + 34;
    const provenanceWidth = provenance.width - 68;
    provenanceY = drawPngProvenanceRow(
      ctx,
      'Protocol / mode',
      `${report?.protocol ?? 'Not recorded'} / ${report?.mode ?? 'Not recorded'}`,
      provenanceX,
      provenanceY,
      provenanceWidth,
    );
    provenanceY = drawPngProvenanceRow(
      ctx,
      'Recorded viewport',
      `${viewport.width_px} x ${viewport.height_px} CSS px; DPR ${finite(Number(viewport.device_pixel_ratio)) ? Number(viewport.device_pixel_ratio).toFixed(2) : 'not recorded'}`,
      provenanceX,
      provenanceY,
      provenanceWidth,
    );
    provenanceY = drawPngProvenanceRow(
      ctx,
      'Point timing',
      `Settle ${report?.timings?.settle_ms ?? 'not recorded'} ms; capture ${report?.timings?.capture_ms ?? 'not recorded'} ms`,
      provenanceX,
      provenanceY,
      provenanceWidth,
    );
    provenanceY = drawPngProvenanceRow(
      ctx,
      'Raw session ID',
      report?.raw_session?.id ?? 'Not recorded',
      provenanceX,
      provenanceY,
      provenanceWidth,
    );
    const profile = report?.calibration_profile;
    const profileText = typeof profile === 'string'
      ? profile
      : [profile?.name, profile?.profile_id ?? profile?.id].filter(Boolean).join(' / ');
    provenanceY = drawPngProvenanceRow(
      ctx,
      'Calibration profile',
      profileText || 'Not recorded',
      provenanceX,
      provenanceY,
      provenanceWidth,
    );
    provenanceY = drawPngProvenanceRow(
      ctx,
      'Source JSON',
      report?.test_id ? `accuracy-test_${report.test_id}.json` : 'Not recorded',
      provenanceX,
      provenanceY,
      provenanceWidth,
    );
    drawPngProvenanceRow(
      ctx,
      'Test duration',
      pngReportDuration(report),
      provenanceX,
      provenanceY,
      provenanceWidth,
    );

    fillRoundedRect(ctx, 90, 1440, 2220, 244, 24, 'rgba(255,200,92,.075)', 'rgba(255,200,92,.42)');
    ctx.fillStyle = '#ffe0a0';
    ctx.font = '800 24px Inter, "Segoe UI", sans-serif';
    ctx.fillText('LOCAL EXPERIMENTAL RESULT - NOT TOBII CERTIFICATION', 126, 1492);
    ctx.fillStyle = '#d1c8b4';
    ctx.font = '500 23px Inter, "Segoe UI", sans-serif';
    drawWrappedCanvasText(
      ctx,
      'This visual report is produced by a local unsupported gaming-device pipeline. It is not a validated-instrument, medical-device, or research-device accuracy certification. CSS-pixel values refer to the recorded browser viewport; diagonal percentages are relative to that viewport diagonal.',
      126,
      1538,
      2148,
      32,
      3,
    );
    ctx.fillStyle = '#aef1d1';
    ctx.font = '650 22px Inter, "Segoe UI", sans-serif';
    ctx.fillText(
      'No target snapping, gaze correction, or mathematical adjustment was applied to make this result pass.',
      126,
      1650,
    );
    ctx.fillStyle = '#91aabd';
    ctx.font = '500 19px Inter, "Segoe UI", sans-serif';
    ctx.fillText(
      'Plotted sample dots may be a stored subset; the numeric metrics use every analyzed sample.',
      126,
      1684,
    );
    ctx.fillStyle = '#718a9c';
    ctx.font = '500 18px "Cascadia Mono", Consolas, monospace';
    ctx.fillText('Generated locally by ET5 Recorder from the persisted accuracy-test report.', 90, 1748);
    return canvas;
  }

  function canvasPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('The browser could not encode the report image.'));
      }, 'image/png');
    });
  }

  function safeDownloadPart(value) {
    return String(value ?? 'result')
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'result';
  }

  async function downloadAccuracyPngReport() {
    const report = state.accuracy.report;
    if (!report) {
      elements.accuracyDownloadStatus.textContent = 'No completed accuracy report is available.';
      toast('No completed accuracy report is available.', 'error');
      return;
    }
    elements.downloadAccuracyPngButton.disabled = true;
    elements.accuracyDownloadStatus.textContent = 'Creating the high-resolution PNG report...';
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      const canvas = buildAccuracyPng(report);
      const blob = await canvasPngBlob(canvas);
      const url = URL.createObjectURL(blob);
      const participant = safeDownloadPart(pngReportParticipant(report));
      const completedValue = report?.ended_at_utc
        ?? report?.summary?.finished_at_utc
        ?? report?.finished_at_utc;
      const completedTimestamp = Date.parse(completedValue);
      const completed = Number.isFinite(completedTimestamp)
        ? new Date(completedTimestamp)
            .toISOString()
            .replace(/[-:]/g, '')
            .replace(/\.\d{3}Z$/, 'Z')
        : 'completed';
      const testId = safeDownloadPart(report.test_id).slice(0, 8);
      const fileName = `ET5_accuracy_${participant}_${completed}_${testId}.png`;
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      elements.accuracyDownloadStatus.textContent = `Downloaded ${fileName}`;
      toast('Visual accuracy report downloaded as PNG.', 'success');
    } catch (error) {
      elements.accuracyDownloadStatus.textContent = `PNG download failed: ${error.message}`;
      toast(`PNG download failed: ${error.message}`, 'error');
    } finally {
      elements.downloadAccuracyPngButton.disabled = false;
    }
  }

  function downloadAccuracyReport() {
    if (!state.accuracy.report) {
      toast('No completed accuracy report is available.', 'error');
      return;
    }
    const data = JSON.stringify(state.accuracy.report, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `accuracy-test_${state.accuracy.report.test_id || 'result'}.json`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function repeatAccuracyTest() {
    elements.validationResult.hidden = true;
    state.accuracy.report = null;
    await beginAccuracyTest({ reuseOverlay: true });
  }

  async function recalibrateAndRetest() {
    elements.validationResult.hidden = true;
    state.accuracy.report = null;
    await beginCalibration();
  }

  function delay(ms) { return new Promise((resolve) => window.setTimeout(resolve, ms)); }

  async function cancelCalibration() {
    if (state.accuracy.active) {
      elements.cancelCalibrationButton.disabled = true;
      try {
        await cancelAccuracyWorkflow('operator_cancelled');
      } finally {
        elements.cancelCalibrationButton.disabled = false;
      }
      return;
    }
    if (!state.calibration.active) {
      await closeCalibrationOverlay({ restoreContext: true });
      return;
    }
    elements.cancelCalibrationButton.disabled = true;
    if (state.calibration.mode === 'positioning' || state.calibration.mode === 'result') {
      state.calibration.active = false;
      elements.cancelCalibrationButton.disabled = false;
      await closeCalibrationOverlay({ restoreContext: true });
      return;
    }
    const cancelledPointIndex = state.calibration.index;
    state.calibration.active = false;
    state.calibration.busy = false;
    try {
      const result = await api('/api/calibration/cancel', { method: 'POST', body: { reason: 'operator_cancel' } });
      try {
        await safeEvent('calibration_cancelled', 'calibration_cancelled', { point_index: cancelledPointIndex });
      } catch { /* the server records its own authoritative cancellation event */ }
      const requiresRestart = result.calibration?.requiresDaemonRestart === true
        || result.calibration?.requires_daemon_restart === true;
      if (requiresRestart) {
        const restartWarning = result.calibration?.warning
          || result.calibration?.last_error
          || 'Calibration target collection stopped locally. Restart tobiifreed before starting or trusting another calibration.';
        toast(restartWarning, 'error');
      } else {
        toast('Calibration realm closed; no profile was applied.', 'success');
      }
    } catch (error) {
      toast(`Cancellation response failed: ${error.message}`, 'error');
    } finally {
      elements.cancelCalibrationButton.disabled = false;
      await closeCalibrationOverlay({ restoreContext: true });
      await refreshStatus({ quiet: true });
    }
  }

  async function closeCalibrationOverlay({ restoreContext = false } = {}) {
    const previous = state.accuracy.previousContext ?? state.calibration.previousContext;
    state.calibration.active = false;
    state.calibration.busy = false;
    state.calibration.mode = 'idle';
    state.calibration.runAccuracyAfterCalibration = false;
    state.accuracy.active = false;
    state.accuracy.busy = false;
    state.accuracy.closing = false;
    elements.calibrationOverlay.hidden = true;
    elements.calibrationOverlay.classList.remove('accuracy-mode');
    delete elements.calibrationOverlay.dataset.mode;
    elements.validationResult.hidden = true;
    elements.calibrationTarget.classList.remove('capturing');
    elements.calibrationTarget.style.opacity = '0';
    if (document.fullscreenElement === elements.calibrationOverlay) {
      try { await document.exitFullscreen(); } catch { /* best effort */ }
    }
    if (restoreContext && previous && isRunningSession()) {
      const restored = {
        phase: previous.phase ?? elements.phaseSelect.value,
        trial_id: previous.trial_id ?? elements.trialId.value,
        target_id: null,
        target_x_norm: null,
        target_y_norm: null,
        marker: null,
      };
      try { await postContext(restored, { quiet: true }); } catch { /* status refresh will reconcile */ }
    }
    state.calibration.previousContext = null;
    state.accuracy.previousContext = null;
    syncControls();
    void loadProfiles({ quiet: true });
    void refreshStatus({ quiet: true });
  }

  function updateCalibrationEyeStatus(sample) {
    if (!state.calibration.active && !state.accuracy.active) return;
    const validL = sample.validity_L === 0;
    const validR = sample.validity_R === 0;
    if (validL && validR) setPill(elements.calibrationEyeStatus, 'Both eyes visible', 'good');
    else if (validL || validR) setPill(elements.calibrationEyeStatus, 'One eye visible', 'warn');
    else setPill(elements.calibrationEyeStatus, 'Eyes not detected', 'bad');
  }

  async function copyLatestSample() {
    if (!state.lastEnvelope) {
      toast('No sample is available to copy yet.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(state.lastEnvelope, null, 2));
      toast('Latest sample JSON copied.', 'success');
    } catch {
      toast('Clipboard access was denied by the browser.', 'error');
    }
  }

  function handleViewportIntegrityChange() {
    queueDraw();
    if (!state.accuracy.active || state.accuracy.closing) return;
    const current = currentAccuracyViewport();
    if (!current.fullscreen) {
      void cancelAccuracyWorkflow('fullscreen_lost', { notifyServer: state.accuracy.testId != null });
      toast('The fullscreen accuracy view was closed, so this attempt was invalidated.', 'error');
      return;
    }
    if (!state.accuracy.testId || !state.accuracy.viewport) return;
    const expected = state.accuracy.viewport;
    if (
      !current.fullscreen
      || current.width_px !== expected.width_px
      || current.height_px !== expected.height_px
      || Math.abs(current.device_pixel_ratio - expected.device_pixel_ratio) > 0.001
    ) {
      void cancelAccuracyWorkflow('viewport_changed');
      toast('The fullscreen viewport changed, so this accuracy attempt was invalidated. Run the test again without resizing or changing monitors.', 'error');
    }
  }

  function installListeners() {
    elements.refreshButton.addEventListener('click', () => refreshStatus());
    elements.connectButton.addEventListener('click', connectTracker);
    elements.sessionForm.addEventListener('submit', startSession);
    elements.stopSessionButton.addEventListener('click', stopSession);
    elements.applyContextButton.addEventListener('click', applyContext);
    elements.nextTrialButton.addEventListener('click', nextTrial);
    elements.markerButton.addEventListener('click', addMarker);
    elements.markerLabel.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); addMarker(); }
    });
    elements.copySampleButton.addEventListener('click', copyLatestSample);
    elements.refreshProfilesButton.addEventListener('click', () => loadProfiles());
    elements.startCalibrationButton.addEventListener('click', beginCalibration);
    elements.startAccuracyButton.addEventListener('click', () => beginAccuracyTest());
    elements.calibrationTarget.addEventListener('click', () => {
      if (state.calibration.mode === 'calibration') void captureCalibrationPoint();
    });
    elements.cancelCalibrationButton.addEventListener('click', cancelCalibration);
    elements.closeValidationButton.addEventListener('click', () => closeCalibrationOverlay({ restoreContext: true }));
    elements.recalibrateButton.addEventListener('click', recalibrateAndRetest);
    elements.repeatAccuracyButton.addEventListener('click', repeatAccuracyTest);
    elements.downloadAccuracyPngButton.addEventListener('click', downloadAccuracyPngReport);
    elements.downloadAccuracyButton.addEventListener('click', downloadAccuracyReport);
    elements.openGazeLabButton.addEventListener('click', openGazeLab);
    elements.closeGazeLabButton.addEventListener('click', closeGazeLab);
    elements.gazeLabSource.addEventListener('change', () => {
      state.liveView.trail = [];
      queueDraw();
    });
    elements.gazeLabShowTrail.addEventListener('change', queueDraw);
    elements.gazeLabShowEyes.addEventListener('change', queueDraw);
    window.addEventListener('resize', handleViewportIntegrityChange);
    document.addEventListener('fullscreenchange', () => {
      if (state.liveView.active && document.fullscreenElement !== elements.gazeLabOverlay) {
        void closeGazeLab();
      }
      if (
        state.calibration.active
        && !state.accuracy.active
        && ['positioning', 'calibration'].includes(state.calibration.mode)
        && document.fullscreenElement !== elements.calibrationOverlay
      ) {
        toast('Fullscreen was closed, so this calibration attempt was cancelled.', 'error');
        void cancelCalibration();
      }
      handleViewportIntegrityChange();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.accuracy.active && state.accuracy.testId && !state.accuracy.closing) {
        void cancelAccuracyWorkflow('page_hidden');
        toast('The test was invalidated because the page lost visibility.', 'error');
      }
    });
    const observer = new ResizeObserver(queueDraw);
    observer.observe(elements.gazeCanvas.parentElement);
    observer.observe(elements.pupilCanvas.parentElement);
  }

  async function initialize() {
    buildFieldTable();
    installListeners();
    queueDraw();
    connectEventStream();
    await Promise.all([refreshStatus({ quiet: true }), loadProfiles({ quiet: true })]);
    window.setInterval(() => refreshStatus({ quiet: true }), 2500);
    window.setInterval(() => {
      if (state.status) renderStatus();
    }, 1000);
  }

  initialize().catch((error) => {
    console.error(error);
    toast(`Dashboard initialization failed: ${error.message}`, 'error');
  });
})();
