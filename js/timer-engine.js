// ==============================================================================
// FEST MANAGER PRO - PRECISION STAGE TIMER ENGINE
// Centralized Event Clock Model & Distributed Server Synchronization
// ==============================================================================

const TimerEngine = {
    MAX_CLOCK_OFFSET_MS: 6 * 60 * 60 * 1000,   // Reject >6h skewed/stale calibration payloads
    MAX_AUTO_LAG_MS: 15 * 60 * 1000,           // Only auto-nudge small inter-device skew (<=15m)
    STALE_OVERDUE_LIMIT_SEC: 3600,             // >1h past totalAllowed is an abandoned running timer
    STALE_PAUSED_LIMIT_MS: 12 * 60 * 60 * 1000,// >12h paused without updates is an abandoned paused timer

    _sanitizeOffset(offsetMs) {
        const n = Number(offsetMs);
        if (!Number.isFinite(n) || Math.abs(n) > this.MAX_CLOCK_OFFSET_MS) return 0;
        return Math.round(n);
    },

    // In-memory clock offset between server and client local clock (ms)
    // ServerTime = ClientLocalTime + _clockOffset
    _clockOffset: (() => {
        try {
            if (typeof sessionStorage !== 'undefined') {
                const raw = sessionStorage.getItem('FEST_CLOCK_OFFSET');
                const parsed = raw ? parseInt(raw, 10) : 0;
                if (Number.isFinite(parsed) && Math.abs(parsed) <= 6 * 60 * 60 * 1000) {
                    return parsed;
                }
                if (raw !== null) sessionStorage.removeItem('FEST_CLOCK_OFFSET');
            }
        } catch (_) {}
        return 0;
    })(),

    // Get current clock offset
    getClockOffset() {
        return this._clockOffset;
    },

    // Set clock offset and persist to session cache
    setClockOffset(offsetMs) {
        const n = Number(offsetMs);
        if (!Number.isFinite(n) || Math.abs(n) > this.MAX_CLOCK_OFFSET_MS) {
            return this._clockOffset;
        }
        this._clockOffset = Math.round(n);
        try {
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem('FEST_CLOCK_OFFSET', String(this._clockOffset));
            }
        } catch (_) {}
        return this._clockOffset;
    },

    // Calibrate with authoritative live server timestamp (ms) and optional round-trip time
    calibrateWithServerTime(serverMs, roundTripMs = 0) {
        const srv = Number(serverMs);
        if (!Number.isFinite(srv) || srv <= 0) return this._clockOffset;
        const nowLocal = Date.now();
        const estimatedServerNow = srv + Math.round((Number(roundTripMs) || 0) / 2);
        const calculatedOffset = estimatedServerNow - nowLocal;

        // Guard against stale DB timestamps (e.g. from days ago) poisoning local clock
        if (Math.abs(calculatedOffset) > this.MAX_CLOCK_OFFSET_MS) {
            return this._clockOffset;
        }

        // Snap on initial calibration or large step change; smooth small jitter only
        if (this._clockOffset !== 0 && Math.abs(calculatedOffset - this._clockOffset) <= 60000) {
            this._clockOffset = Math.round((this._clockOffset * 0.3) + (calculatedOffset * 0.7));
        } else {
            this._clockOffset = Math.round(calculatedOffset);
        }

        try {
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem('FEST_CLOCK_OFFSET', String(this._clockOffset));
            }
        } catch (_) {}
        return this._clockOffset;
    },

    // Authoritative synchronized current time (in ms)
    now() {
        return Date.now() + this._sanitizeOffset(this._clockOffset);
    },

    // Sync server clock via FestDB or HTTP header
    async syncServerClock() {
        if (typeof FestDB !== 'undefined' && typeof FestDB.syncServerClock === 'function') {
            try {
                return await FestDB.syncServerClock();
            } catch (_) {}
        }
        return this._clockOffset;
    },

    getNormalizedStatus(timerState) {
        if (!timerState) return 'idle';
        return timerState.status || (timerState.paused ? 'paused' : (timerState.running ? 'running' : 'idle'));
    },

    _computeElapsed(timerState, customNow, exact) {
        if (!timerState) return 0;
        const status = this.getNormalizedStatus(timerState);
        if (status === 'idle') return 0;

        const rawBase = timerState.elapsed_before_pause !== undefined
            ? timerState.elapsed_before_pause
            : (timerState.elapsedBeforePause || 0);
        const baseElapsed = Math.max(0, Number(rawBase) || 0);

        if (status === 'paused') {
            return baseElapsed;
        }

        if (status === 'finished') {
            const rawFinal = timerState.final_elapsed !== undefined ? timerState.final_elapsed : baseElapsed;
            return Math.max(0, Number(rawFinal) || 0);
        }

        // Status is 'running'
        const hasCustomNow = (typeof customNow === 'number' && Number.isFinite(customNow));
        let now = hasCustomNow ? customNow : this.now();
        const startedAt = Number(timerState.server_started_at || timerState.startTime);
        if (!Number.isFinite(startedAt) || startedAt <= 0) {
            return baseElapsed;
        }

        // Bounded auto-calibration guard: nudge only small inter-device clock lag when live
        if (startedAt > now && !hasCustomNow) {
            const lag = startedAt - now;
            if (lag <= this.MAX_AUTO_LAG_MS) {
                this.setClockOffset(this._clockOffset + lag);
                now = this.now();
            }
        }

        const rawDelta = Math.max(0, (now - startedAt) / 1000);
        const runDelta = exact ? rawDelta : Math.floor(rawDelta);
        return Math.max(0, baseElapsed + runDelta);
    },

    // Calculate whole elapsed seconds from authoritative timerState
    getElapsedSeconds(timerState, customNow) {
        return this._computeElapsed(timerState, customNow, false);
    },

    // Calculate exact high-precision elapsed seconds (floating point) from authoritative timerState
    getElapsedExactSeconds(timerState, customNow) {
        return this._computeElapsed(timerState, customNow, true);
    },

    // Detect abandoned/stale running or paused timer sessions from past sessions/days
    isStaleState(timerState, program, customNow) {
        const status = this.getNormalizedStatus(timerState);
        if (status !== 'running' && status !== 'paused') return false;

        const { totalAllowed } = this.getLimits(timerState, program);
        const elapsedSec = this.getElapsedSeconds(timerState, customNow);
        if (!Number.isFinite(elapsedSec)) return true;
        if (elapsedSec > (totalAllowed + this.STALE_OVERDUE_LIMIT_SEC)) return true;

        if (status === 'paused') {
            const now = (typeof customNow === 'number' && Number.isFinite(customNow)) ? customNow : this.now();
            const refMs = Number(timerState.server_time || timerState.paused_at || timerState.server_started_at || timerState.startTime || 0);
            if (Number.isFinite(refMs) && refMs > 0 && (now - refMs) > this.STALE_PAUSED_LIMIT_MS) {
                return true;
            }
        }
        return false;
    },

    // True only when timerState is actively running or paused and not stale/abandoned
    isActiveState(timerState, program, customNow) {
        const status = this.getNormalizedStatus(timerState);
        return (status === 'running' || status === 'paused') && !this.isStaleState(timerState, program, customNow);
    },

    // Parse numeric standard & grace minutes cleanly (supports 0 and guards null)
    getLimits(timerState, program) {
        const parseNum = (val, fallback) => {
            if (val === undefined || val === null || val === '') return fallback;
            const n = Number(val);
            return (Number.isFinite(n) && n >= 0) ? n : fallback;
        };
        const rawStd = (timerState && timerState.std_min !== undefined && timerState.std_min !== null)
            ? timerState.std_min
            : (timerState && timerState.stdMin !== undefined && timerState.stdMin !== null)
                ? timerState.stdMin
                : (program ? program.std_time_minutes : undefined);
        const rawGrace = (timerState && timerState.grace_min !== undefined && timerState.grace_min !== null)
            ? timerState.grace_min
            : (timerState && timerState.graceMin !== undefined && timerState.graceMin !== null)
                ? timerState.graceMin
                : (program ? program.grace_time_minutes : undefined);

        const stdMin = parseNum(rawStd, 5);
        const graceMin = parseNum(rawGrace, 1);
        const stdSec = Math.round(stdMin * 60);
        const graceSec = Math.round(graceMin * 60);
        const totalAllowed = stdSec + graceSec;
        return { stdMin, graceMin, stdSec, graceSec, totalAllowed };
    },

    // Format seconds as MM:SS
    formatClock(totalSeconds) {
        const safe = Math.max(0, Math.floor(totalSeconds || 0));
        const m = Math.floor(safe / 60).toString().padStart(2, '0');
        const s = (safe % 60).toString().padStart(2, '0');
        return `${m}:${s}`;
    },

    // Calculate current timer state and visual color classes for unified total (std + grace) countdown
    calculateState(timerState, customNow, program) {
        const { stdMin, graceMin, stdSec, graceSec, totalAllowed } = this.getLimits(timerState, program);
        const activeCode = (timerState && (timerState.active_code || timerState.activeCode)) ? (timerState.active_code || timerState.activeCode) : "WAITING";
        const activeRegId = (timerState && (timerState.active_registration_id || timerState.activeRegistrationId)) ? (timerState.active_registration_id || timerState.activeRegistrationId) : null;
        const controllerKey = (timerState && timerState.controller_judge_key) ? timerState.controller_judge_key : 'JUDGE01';

        const status = this.getNormalizedStatus(timerState);

        const totalDigits = this.formatClock(totalAllowed);

        if (!timerState || status === 'idle') {
            return {
                status: 'idle',
                running: false,
                paused: false,
                isStale: false,
                digits: totalDigits,
                totalDigits,
                colorClass: "timer-green",
                statusLabel: `STAGE READY (${totalDigits} · ${stdMin}+${graceMin} MIN)`,
                activeCode,
                activeRegistrationId: activeRegId,
                controllerJudgeKey: controllerKey,
                remaining: totalAllowed,
                elapsedSec: 0,
                isOverdue: false,
                percentProgress: 0,
                phase: 'idle',
                totalAllowed,
                stdMin,
                graceMin
            };
        }

        const isPaused = (status === 'paused');
        const elapsedSec = this.getElapsedSeconds(timerState, customNow);

        // Guard against abandoned/runaway running or paused sessions from past days/events
        if (this.isStaleState(timerState, program, customNow)) {
            return {
                status: 'stale',
                running: false,
                paused: false,
                isStale: true,
                rawElapsedSec: elapsedSec,
                digits: totalDigits,
                totalDigits,
                colorClass: "timer-dim",
                statusLabel: "SESSION EXPIRED · READY TO RESET",
                activeCode,
                activeRegistrationId: activeRegId,
                controllerJudgeKey: controllerKey,
                remaining: totalAllowed,
                elapsedSec: 0,
                isOverdue: false,
                percentProgress: 0,
                phase: 'stale',
                totalAllowed,
                stdMin,
                graceMin
            };
        }

        let digits = "00:00";
        let colorClass = "timer-green";
        let statusLabel = `STANDARD TIME (${totalDigits})`;
        let isOverdue = false;
        let remaining = 0;
        let phase = 'standard';

        if (elapsedSec < stdSec) {
            // PHASE 1: Unified Total Countdown while inside standard time (e.g. 02:00 down to 01:01)
            remaining = totalAllowed - elapsedSec;
            digits = this.formatClock(remaining);
            const stdRemaining = stdSec - elapsedSec;

            if (stdRemaining <= 30 && stdSec > 0) {
                colorClass = "timer-yellow";
                statusLabel = isPaused ? "PAUSED (LAST 30s · 1st BELL)" : "WARNING (LAST 30s MAIN · 1st BELL)";
                phase = 'warning';
            } else {
                colorClass = "timer-green";
                statusLabel = isPaused ? `PAUSED (${stdMin}+${graceMin}m)` : `STANDARD TIME (${stdMin}+${graceMin}m)`;
                phase = 'standard';
            }
        } else if (graceSec > 0 && elapsedSec < totalAllowed) {
            // PHASE 2: Continues smoothly into grace zone without resetting digits (e.g. 01:00 down to 00:01)
            remaining = totalAllowed - elapsedSec;
            digits = this.formatClock(remaining);
            colorClass = "timer-grace-red";
            statusLabel = isPaused ? `PAUSED (GRACE +${graceMin}m)` : `GRACE TIME (+${graceMin}m · BELL RUNG)`;
            phase = 'grace';
        } else {
            // PHASE 3: Overdue / Time Expired
            isOverdue = true;
            const overSec = elapsedSec - totalAllowed;
            digits = `-${this.formatClock(overSec)}`;
            colorClass = isPaused ? "timer-red" : "timer-red timer-blink";
            statusLabel = isPaused ? "PAUSED (TIME OVERDUE)" : "TIME OVERDUE (PENALTY)";
            phase = 'overdue';
        }

        const percentProgress = Math.min(100, Math.round((elapsedSec / Math.max(1, totalAllowed)) * 100));

        return {
            status,
            running: (status === 'running'),
            paused: isPaused,
            isStale: false,
            digits,
            totalDigits,
            colorClass,
            statusLabel,
            activeCode: (activeCode && activeCode !== 'WAITING') ? activeCode : "LIVE",
            activeRegistrationId: activeRegId,
            controllerJudgeKey: controllerKey,
            remaining,
            elapsedSec,
            isOverdue,
            percentProgress,
            phase,
            totalAllowed,
            stdMin,
            graceMin
        };
    },

    // Builder: Create clean Running state
    createRunningState(opts = {}) {
        const sNow = (typeof opts.customNow === 'number') ? opts.customNow : (typeof opts.startTime === 'number' ? opts.startTime : this.now());
        const { stdMin, graceMin } = this.getLimits(
            { stdMin: opts.stdMin, graceMin: opts.graceMin },
            opts.program
        );
        const activeCode = opts.activeCode || (opts.program ? opts.program.active_code : null);
        const activeRegId = opts.activeRegId || null;
        const controllerKey = (opts.controllerKey || 'JUDGE01').toUpperCase();

        return {
            status: 'running',
            server_started_at: sNow,
            paused_at: null,
            elapsed_before_pause: 0,
            active_registration_id: activeRegId,
            active_code: activeCode,
            std_min: stdMin,
            grace_min: graceMin,
            server_time: sNow,
            controller_judge_key: controllerKey,

            // Backward compatibility aliases
            running: true,
            paused: false,
            startTime: sNow,
            elapsedBeforePause: 0,
            activeCode: activeCode,
            stdMin: stdMin,
            graceMin: graceMin
        };
    },

    // Builder: Create clean Paused state
    createPausedState(prevTimerState, customNow) {
        const sNow = (typeof customNow === 'number') ? customNow : this.now();
        const currentElapsed = this.getElapsedSeconds(prevTimerState, sNow);
        return {
            ...prevTimerState,
            status: 'paused',
            paused_at: sNow,
            elapsed_before_pause: currentElapsed,
            server_time: sNow,

            // Backward compatibility aliases
            running: false,
            paused: true,
            elapsedBeforePause: currentElapsed
        };
    },

    // Builder: Create clean Resumed state
    createResumedState(prevTimerState, customNow) {
        const sNow = (typeof customNow === 'number') ? customNow : this.now();
        const baseElapsed = prevTimerState.elapsed_before_pause !== undefined
            ? prevTimerState.elapsed_before_pause
            : (prevTimerState.elapsedBeforePause || 0);

        return {
            ...prevTimerState,
            status: 'running',
            server_started_at: sNow,
            paused_at: null,
            elapsed_before_pause: baseElapsed,
            server_time: sNow,

            // Backward compatibility aliases
            running: true,
            paused: false,
            startTime: sNow - (baseElapsed * 1000),
            elapsedBeforePause: baseElapsed
        };
    },

    // Builder: Create clean Finished state
    createFinishedState(prevTimerState, customNow) {
        const sNow = (typeof customNow === 'number') ? customNow : this.now();
        const finalElapsed = this.getElapsedSeconds(prevTimerState, sNow);
        return {
            ...prevTimerState,
            status: 'finished',
            paused_at: null,
            elapsed_before_pause: finalElapsed,
            final_elapsed: finalElapsed,
            server_time: sNow,

            // Backward compatibility aliases
            running: false,
            paused: false,
            elapsedBeforePause: finalElapsed
        };
    },

    // Format duration string e.g. "4m 12s"
    formatDuration(seconds) {
        const safe = Math.max(0, Math.floor(Number(seconds) || 0));
        const m = Math.floor(safe / 60);
        const s = safe % 60;
        return `${m}m ${s}s`;
    }
};

if (typeof window !== 'undefined') {
    window.TimerEngine = TimerEngine;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = TimerEngine;
}
