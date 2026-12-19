/**
 * CantoFlow — Audio + Screen Capture & Smart Keyframe Detector
 * Captures Zoom / Tab / System Audio (+ optional Mic), produces standalone
 * valid audio blobs per interval, and detects slide/video visual changes.
 */

(function (global) {
  'use strict';

  function pickAudioMimeType() {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus'
    ];
    for (const mime of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  }

  class SessionCapture {
    constructor(options = {}) {
      this.intervalSec = options.intervalSec || 45;
      this.maxFrameWidth = options.maxFrameWidth || 768;
      this.captureVision = options.captureVision !== false;
      this.includeMic = !!options.includeMic;
      this.suppressLocalAudio = !!options.suppressLocalAudio;
      this.autoFinishOnSilence = !!options.autoFinishOnSilence;
      this.silenceThresholdSec = options.silenceThresholdSec || 75;
      this.playbackSpeed = this._normalizeSpeed(options.playbackSpeed);
      this.videoElement = options.videoElement || null;

      this.onChunkReady = options.onChunkReady || (() => {});
      this.onAudioLevel = options.onAudioLevel || (() => {});
      this.onFrameCaptured = options.onFrameCaptured || (() => {});
      this.onCountdownTick = options.onCountdownTick || (() => {});
      this.onSilenceProgress = options.onSilenceProgress || (() => {});
      this.onAutoSilenceTriggered = options.onAutoSilenceTriggered || (() => {});
      this.onWarning = options.onWarning || (() => {});
      this.onEnded = options.onEnded || (() => {});

      this.displayStream = null;
      this.micStream = null;
      this.mixedAudioStream = null;
      this.audioContext = null;
      this.analyser = null;

      this.recorder = null;
      this.recordedParts = [];
      this.mimeType = pickAudioMimeType();

      this.isRunning = false;
      this.isPaused = false;
      this.sessionStartMs = 0;
      this.chunkStartOffsetSec = 0;
      this.chunkStartVideoSec = 0;
      this.elapsedSec = 0;
      this.videoElapsedSec = 0;
      this.chunkElapsedSec = 0;
      this.hasDetectedAudioActivity = false;
      this.continuousSilentSec = 0;
      this.latestAudioLevel = 0;
      this.autoStopFired = false;

      // Visual capture state
      this.pendingFrames = [];
      this.totalFramesCaptured = 0;
      this.lastDiffPixels = null;
      this.diffCanvas = document.createElement('canvas');
      this.diffCanvas.width = 64;
      this.diffCanvas.height = 36;
      this.diffCtx = this.diffCanvas.getContext('2d', { willReadFrequently: true });

      this.captureCanvas = document.createElement('canvas');
      this.captureCtx = this.captureCanvas.getContext('2d');

      this.tickTimer = null;
      this.visionTimer = null;
      this.meterRaf = null;
      this.isFlushing = false;
    }

    async start() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        throw new Error('你的瀏覽器不支援螢幕與音訊擷取，請使用最新版 Chrome 或 Edge，並透過 HTTPS 或 localhost 開啟。');
      }

      // 1. Request display media (Zoom screen / tab + system/tab audio)
      this.displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 3, max: 6 },
          width: { ideal: 1280 }
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          suppressLocalAudioPlayback: this.suppressLocalAudio
        },
        systemAudio: 'include',
        preferCurrentTab: false
      });

      const displayAudioTracks = this.displayStream.getAudioTracks();
      const displayVideoTracks = this.displayStream.getVideoTracks();

      // Listen for user stopping screen share from browser native bar
      if (displayVideoTracks[0]) {
        displayVideoTracks[0].addEventListener('ended', () => {
          if (this.isRunning) {
            this.stop(true);
            this.onEnded('browser-stopped');
          }
        });
      }

      // Attach live video preview
      if (this.videoElement && displayVideoTracks.length > 0) {
        this.videoElement.srcObject = this.displayStream;
        try {
          await this.videoElement.play();
        } catch (_) {
          // Autoplay may resolve after metadata loads
        }
      }

      // 2. Optionally request microphone stream
      if (this.includeMic) {
        try {
          this.micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          });
        } catch (err) {
          this.onWarning('無法存取麥克風，已改為僅收錄 Zoom／系統聲音。');
        }
      }

      const hasSystemAudio = displayAudioTracks.length > 0;
      const hasMicAudio = this.micStream && this.micStream.getAudioTracks().length > 0;

      if (!hasSystemAudio && !hasMicAudio) {
        this.onWarning(
          '未偵測到系統或分頁音訊！請確認剛才分享畫面時有勾選「分享分頁音訊／分享系統音訊」，否則目前只會分析畫面截圖。'
        );
      } else if (!hasSystemAudio && hasMicAudio) {
        this.onWarning(
          '未偵測到 Zoom 系統音訊，目前僅收錄你的麥克風。如要聽取老師聲音，請重新開始並勾選「分享音訊」。'
        );
      }

      // 3. Mix audio sources using Web Audio API
      if (hasSystemAudio || hasMicAudio) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.audioContext = new AudioCtx();
        const destination = this.audioContext.createMediaStreamDestination();
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 256;

        if (hasSystemAudio) {
          const sysSource = this.audioContext.createMediaStreamSource(
            new MediaStream(displayAudioTracks)
          );
          sysSource.connect(destination);
          sysSource.connect(this.analyser);
        }

        if (hasMicAudio) {
          const micSource = this.audioContext.createMediaStreamSource(this.micStream);
          micSource.connect(destination);
          micSource.connect(this.analyser);
        }

        this.mixedAudioStream = destination.stream;
      }

      // 4. Initialize state & start rolling capture
      this.isRunning = true;
      this.isPaused = false;
      this.sessionStartMs = Date.now();
      this.elapsedSec = 0;
      this.videoElapsedSec = 0;
      this.chunkStartOffsetSec = 0;
      this.chunkStartVideoSec = 0;
      this.chunkElapsedSec = 0;
      this.hasDetectedAudioActivity = false;
      this.continuousSilentSec = 0;
      this.latestAudioLevel = 0;
      this.autoStopFired = false;
      this.pendingFrames = [];
      this.totalFramesCaptured = 0;
      this.lastDiffPixels = null;

      this._startAudioRecorder();
      this._startMeterLoop();
      this._startTimers();

      // Capture an initial screenshot once video dimensions are ready
      if (this.captureVision) {
        setTimeout(() => {
          if (this.isRunning && !this.isPaused) {
            this.captureFrame('初始畫面', true);
          }
        }, 900);
      }

      return {
        hasSystemAudio,
        hasMicAudio,
        hasVideo: displayVideoTracks.length > 0
      };
    }

    _normalizeSpeed(rate) {
      const n = Number(rate);
      if (!Number.isFinite(n) || n <= 0) return 1;
      return Math.min(4, Math.max(0.5, Math.round(n * 100) / 100));
    }

    setPlaybackSpeed(rate) {
      this.playbackSpeed = this._normalizeSpeed(rate);
    }

    setVisionEnabled(enabled) {
      this.captureVision = !!enabled;
    }

    setIntervalSec(sec) {
      this.intervalSec = Math.max(15, Number(sec) || 45);
    }

    setMaxFrameWidth(width) {
      this.maxFrameWidth = Number(width) === 1024 ? 1024 : 768;
    }

    setAutoFinishEnabled(enabled) {
      this.autoFinishOnSilence = !!enabled;
      if (!enabled) {
        this.continuousSilentSec = 0;
        this.onSilenceProgress(0, this.silenceThresholdSec);
      }
    }

    pause() {
      if (!this.isRunning || this.isPaused) return;
      this.isPaused = true;
      if (this.recorder && this.recorder.state === 'recording') {
        try {
          this.recorder.pause();
        } catch (_) {}
      }
    }

    resume() {
      if (!this.isRunning || !this.isPaused) return;
      this.isPaused = false;
      if (this.recorder && this.recorder.state === 'paused') {
        try {
          this.recorder.resume();
        } catch (_) {}
      }
    }

    /**
     * Immediately closes the current audio+frames chunk and emits it for Gemini analysis.
     */
    async flushChunk(keepGoing = true) {
      if (!this.isRunning || this.isFlushing) return;
      this.isFlushing = true;

      const rawStartSec = this.chunkStartOffsetSec;
      const rawEndSec = this.elapsedSec;
      const startSec = Math.round(this.chunkStartVideoSec);
      const endSec = Math.round(this.videoElapsedSec);
      const chunkSpeed = this.playbackSpeed;

      // Ensure at least one current screenshot is attached if vision is enabled and none captured in this chunk
      if (this.captureVision && this.pendingFrames.length === 0) {
        this.captureFrame('定時畫面', true);
      }

      const framesToSend = this._selectRepresentativeFrames(this.pendingFrames, 3);
      this.pendingFrames = [];
      this.chunkStartOffsetSec = rawEndSec;
      this.chunkStartVideoSec = this.videoElapsedSec;
      this.chunkElapsedSec = 0;

      try {
        const audioBlob = await this._stopAndCollectAudioBlob();
        if (keepGoing && this.isRunning && !this.isPaused) {
          this._startAudioRecorder();
        } else if (keepGoing && this.isRunning && this.isPaused) {
          this._startAudioRecorder();
          if (this.recorder && this.recorder.state === 'recording') {
            try { this.recorder.pause(); } catch (_) {}
          }
        }

        const hasMeaningfulAudio = audioBlob && audioBlob.size > 1800;
        const hasFrames = framesToSend.length > 0;

        if (hasMeaningfulAudio || hasFrames) {
          this.onChunkReady({
            audioBlob: hasMeaningfulAudio ? audioBlob : null,
            mimeType: this.mimeType || (audioBlob ? audioBlob.type : 'audio/webm'),
            frames: framesToSend,
            startSec,
            endSec,
            rawStartSec,
            rawEndSec,
            playbackSpeed: chunkSpeed
          });
        }
      } finally {
        this.isFlushing = false;
      }
    }

    async stop(flushFinal = true) {
      if (!this.isRunning) return;

      if (flushFinal && this.chunkElapsedSec >= 4) {
        try {
          await this.flushChunk(false);
        } catch (_) {}
      }

      this.isRunning = false;
      this.isPaused = false;

      clearInterval(this.tickTimer);
      clearInterval(this.visionTimer);
      cancelAnimationFrame(this.meterRaf);
      this.tickTimer = null;
      this.visionTimer = null;
      this.meterRaf = null;

      if (this.recorder && this.recorder.state !== 'inactive') {
        try { this.recorder.stop(); } catch (_) {}
      }
      this.recorder = null;

      if (this.displayStream) {
        this.displayStream.getTracks().forEach((t) => t.stop());
        this.displayStream = null;
      }
      if (this.micStream) {
        this.micStream.getTracks().forEach((t) => t.stop());
        this.micStream = null;
      }
      if (this.audioContext) {
        try { await this.audioContext.close(); } catch (_) {}
        this.audioContext = null;
      }
      if (this.videoElement) {
        this.videoElement.srcObject = null;
      }
      this.onAudioLevel(0);
    }

    /**
     * Captures a JPEG keyframe from the live shared screen video.
     * If force=false, only saves when pixel difference indicates a slide/scene change.
     */
    captureFrame(reason = '畫面變化', force = false) {
      if (!this.videoElement || !this.displayStream) return null;
      const vw = this.videoElement.videoWidth;
      const vh = this.videoElement.videoHeight;
      if (!vw || !vh) return null;

      // Scene-change check on tiny 64x36 buffer
      this.diffCtx.drawImage(this.videoElement, 0, 0, 64, 36);
      const currData = this.diffCtx.getImageData(0, 0, 64, 36).data;

      if (!force && this.lastDiffPixels) {
        let diffSum = 0;
        const len = currData.length;
        for (let i = 0; i < len; i += 4) {
          diffSum +=
            Math.abs(currData[i] - this.lastDiffPixels[i]) +
            Math.abs(currData[i + 1] - this.lastDiffPixels[i + 1]) +
            Math.abs(currData[i + 2] - this.lastDiffPixels[i + 2]);
        }
        const meanDiff = diffSum / ((len / 4) * 3 * 255);
        // Require at least ~4.5% average pixel change to count as a new slide or video scene
        if (meanDiff < 0.045) {
          return null;
        }
      }

      this.lastDiffPixels = new Uint8ClampedArray(currData);

      // Render crisp readable frame (default 768px = single 258-token tile on Gemini)
      const maxW = this.maxFrameWidth || 768;
      const scale = vw > maxW ? maxW / vw : 1;
      const cw = Math.round(vw * scale);
      const ch = Math.round(vh * scale);
      this.captureCanvas.width = cw;
      this.captureCanvas.height = ch;
      this.captureCtx.drawImage(this.videoElement, 0, 0, cw, ch);

      const dataUrl = this.captureCanvas.toDataURL('image/jpeg', 0.72);
      const base64 = dataUrl.split(',')[1];
      const frame = {
        base64,
        dataUrl,
        mimeType: 'image/jpeg',
        timestampSec: Math.round(this.videoElapsedSec),
        reason
      };

      this.pendingFrames.push(frame);
      // Keep rolling cap inside current chunk
      if (this.pendingFrames.length > 8) {
        this.pendingFrames.shift();
      }
      this.totalFramesCaptured += 1;
      this.onFrameCaptured(frame, this.totalFramesCaptured);
      return frame;
    }

    _selectRepresentativeFrames(frames, maxCount) {
      if (frames.length <= maxCount) return frames.slice();
      const picked = [];
      const lastIdx = frames.length - 1;
      for (let i = 0; i < maxCount; i++) {
        const idx = Math.round((i * lastIdx) / (maxCount - 1));
        picked.push(frames[idx]);
      }
      return picked;
    }

    _startAudioRecorder() {
      if (!this.mixedAudioStream) return;
      this.recordedParts = [];
      const opts = this.mimeType ? { mimeType: this.mimeType, audioBitsPerSecond: 64000 } : {};
      try {
        this.recorder = new MediaRecorder(this.mixedAudioStream, opts);
      } catch (_) {
        this.recorder = new MediaRecorder(this.mixedAudioStream);
      }
      this.recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.recordedParts.push(ev.data);
        }
      };
      this.recorder.start();
    }

    _stopAndCollectAudioBlob() {
      return new Promise((resolve) => {
        if (!this.recorder || this.recorder.state === 'inactive') {
          resolve(null);
          return;
        }
        const rec = this.recorder;
        rec.onstop = () => {
          const blob = new Blob(this.recordedParts, {
            type: this.mimeType || rec.mimeType || 'audio/webm'
          });
          this.recordedParts = [];
          resolve(blob);
        };
        try {
          rec.stop();
        } catch (_) {
          resolve(null);
        }
      });
    }

    _readAudioLevel() {
      if (!this.analyser) return 0;
      if (!this._meterBuf) {
        this._meterBuf = new Uint8Array(this.analyser.frequencyBinCount);
      }
      this.analyser.getByteTimeDomainData(this._meterBuf);
      let sumSq = 0;
      for (let i = 0; i < this._meterBuf.length; i++) {
        const v = (this._meterBuf[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / this._meterBuf.length);
      return Math.min(100, Math.round(rms * 360));
    }

    _startTimers() {
      // 1-second timer for elapsed duration, rolling chunk flush, and background-safe silence detection
      this.tickTimer = setInterval(() => {
        if (!this.isRunning || this.isPaused) return;
        this.elapsedSec += 1;
        this.videoElapsedSec += this.playbackSpeed;
        this.chunkElapsedSec += 1;
        const remaining = Math.max(0, this.intervalSec - this.chunkElapsedSec);
        this.onCountdownTick(this.elapsedSec, remaining, this.intervalSec, Math.round(this.videoElapsedSec));

        // Sample audio directly inside setInterval so background tabs still detect silence accurately
        const level = Math.max(this.latestAudioLevel, this._readAudioLevel());
        this.latestAudioLevel = 0;

        if (level >= 4) {
          this.hasDetectedAudioActivity = true;
          if (this.continuousSilentSec > 0) {
            this.continuousSilentSec = 0;
            this.onSilenceProgress(0, this.silenceThresholdSec);
          }
        } else if (this.autoFinishOnSilence && this.hasDetectedAudioActivity && !this.autoStopFired) {
          this.continuousSilentSec += 1;
          this.onSilenceProgress(this.continuousSilentSec, this.silenceThresholdSec);
          if (this.continuousSilentSec >= this.silenceThresholdSec) {
            this.autoStopFired = true;
            this.onAutoSilenceTriggered('silence-timeout');
            return;
          }
        }

        if (this.chunkElapsedSec >= this.intervalSec) {
          this.flushChunk(true);
        }
      }, 1000);

      // 3-second visual scene-change monitor
      this.visionTimer = setInterval(() => {
        if (!this.isRunning || this.isPaused || !this.captureVision) return;
        this.captureFrame('畫面變化', false);
      }, 3000);
    }

    _startMeterLoop() {
      if (!this.analyser) return;
      const update = () => {
        if (!this.isRunning) return;
        if (!this.isPaused && this.analyser) {
          const level = this._readAudioLevel();
          if (level > this.latestAudioLevel) {
            this.latestAudioLevel = level;
          }
          this.onAudioLevel(level);
        } else {
          this.onAudioLevel(0);
        }
        this.meterRaf = requestAnimationFrame(update);
      };
      this.meterRaf = requestAnimationFrame(update);
    }
  }

  global.CantoFlowCapture = {
    SessionCapture
  };
})(window);
