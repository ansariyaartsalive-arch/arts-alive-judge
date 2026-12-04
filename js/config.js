// ==============================================================================
// ARTS ALIVE 2026 - BLAZE 8.0 | UNIFIED JUDGE ADJUDICATION CONFIGURATION
// Single Vercel URL & PWA supporting Da'awa Section and Madrasa Section.
// Wing switching is restricted to the Login Card with 2-step verification (PIN 1234).
// ==============================================================================

const FEST_WINGS = {
    daawa: {
        key: "daawa",
        label: "Da'awa Section",
        shortLabel: "Da'awa",
        SUPABASE_URL: "https://ryweahfnoefotmftzqwf.supabase.co",
        SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ5d2VhaGZub2Vmb3RtZnR6cXdmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwMjQ3MzcsImV4cCI6MjExMDYwMDczN30.1RBjYI2zA3arRXyGwfhHJwB31OBvaaZ6Lte4T8CmAX8",
        SECTION_NAME: "Da'awa Section",
        SECTION_CODE: "DAAWA",
        JUDGE_RANGE_HINT: "judge01 – judge12",
        DEFAULT_JUDGE_CODES: ["judge01", "judge02", "judge03", "judge04", "judge05", "judge06", "judge07", "judge08", "judge09", "judge10", "judge11", "judge12"]
    },
    madrasa: {
        key: "madrasa",
        label: "Madrasa Section",
        shortLabel: "Madrasa",
        SUPABASE_URL: "https://tpapryqpkwtrypjdiges.supabase.co",
        SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRwYXByeXFwa3d0cnlwamRpZ2VzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyODY2OTcsImV4cCI6MjExMDg2MjY5N30.J0S-fJncXCqoCc8pgNsf5U6iVNowcS6j2ZhK3XDoD9w",
        SECTION_NAME: "Madrasa Section",
        SECTION_CODE: "MADRASA",
        JUDGE_RANGE_HINT: "judge01 – judge08",
        DEFAULT_JUDGE_CODES: ["judge01", "judge02", "judge03", "judge04", "judge05", "judge06", "judge07", "judge08"]
    }
};

function getInitialJudgeWing() {
    try {
        if (typeof window !== "undefined" && window.location) {
            const params = new URLSearchParams(window.location.search);
            const qWing = (params.get("wing") || "").trim().toLowerCase();
            if (qWing === "daawa" || qWing === "madrasa") {
                localStorage.setItem("ARTS_ALIVE_JUDGE_WING", qWing);
                return qWing;
            }
        }
        const saved = (typeof localStorage !== "undefined" ? localStorage.getItem("ARTS_ALIVE_JUDGE_WING") || "" : "").trim().toLowerCase();
        if (saved === "daawa" || saved === "madrasa") {
            return saved;
        }
    } catch (_) {}
    return "daawa";
}

const initialJudgeWing = getInitialJudgeWing();
const activeJudgeWing = FEST_WINGS[initialJudgeWing] || FEST_WINGS.daawa;

const FEST_CONFIG = {
    ACTIVE_WING: activeJudgeWing.key,
    SUPABASE_URL: activeJudgeWing.SUPABASE_URL,
    SUPABASE_ANON_KEY: activeJudgeWing.SUPABASE_ANON_KEY,
    SECTION_NAME: activeJudgeWing.SECTION_NAME,
    SECTION_CODE: activeJudgeWing.SECTION_CODE,
    FEST_NAME: `Arts Alive 2026 - ${activeJudgeWing.label}`,
    FEST_SHORT_CODE: "ARTS ALIVE",
    FEST_YEAR: 2026,
    JUDGE_RANGE_HINT: activeJudgeWing.JUDGE_RANGE_HINT,
    DEFAULT_JUDGE_CODES: activeJudgeWing.DEFAULT_JUDGE_CODES
};

function getJudgeWingSuffix() {
    return (FEST_CONFIG && FEST_CONFIG.SECTION_CODE ? FEST_CONFIG.SECTION_CODE : "DAAWA").toUpperCase();
}

function getJudgeSessionKeys() {
    const suffix = getJudgeWingSuffix();
    return {
        session: `FEST_JUDGE_SESSION_${suffix}`,
        saved: `FEST_JUDGE_SAVED_SESSION_${suffix}`
    };
}

function applyVerifiedJudgeWingSwitch(targetWing) {
    const key = (targetWing || "").trim().toLowerCase();
    if (!FEST_WINGS[key] || key === FEST_CONFIG.ACTIVE_WING) return false;
    try {
        localStorage.setItem("ARTS_ALIVE_JUDGE_WING", key);
        const targetSuffix = FEST_WINGS[key].SECTION_CODE.toUpperCase();
        sessionStorage.removeItem(`FEST_JUDGE_SESSION_${targetSuffix}`);
        localStorage.removeItem(`FEST_JUDGE_SAVED_SESSION_${targetSuffix}`);
        const url = new URL(window.location.href);
        url.searchParams.set("wing", key);
        window.location.href = url.toString();
    } catch (_) {
        window.location.search = `?wing=${encodeURIComponent(key)}`;
    }
    return true;
}

function isSupabaseConfigured() {
    return !!(FEST_CONFIG.SUPABASE_URL &&
           !FEST_CONFIG.SUPABASE_URL.includes("YOUR_SUPABASE_PROJECT_ID") &&
           FEST_CONFIG.SUPABASE_ANON_KEY &&
           !FEST_CONFIG.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY"));
}

if (typeof window !== "undefined") {
    window.FEST_CONFIG = FEST_CONFIG;
    window.FEST_WINGS = FEST_WINGS;
    window.getInitialJudgeWing = getInitialJudgeWing;
    window.getJudgeWingSuffix = getJudgeWingSuffix;
    window.getJudgeSessionKeys = getJudgeSessionKeys;
    window.applyVerifiedJudgeWingSwitch = applyVerifiedJudgeWingSwitch;
}
if (typeof global !== "undefined") {
    global.FEST_CONFIG = FEST_CONFIG;
    global.FEST_WINGS = FEST_WINGS;
    global.getJudgeWingSuffix = getJudgeWingSuffix;
    global.getJudgeSessionKeys = getJudgeSessionKeys;
}
if (typeof module !== "undefined" && module.exports) {
    module.exports = FEST_CONFIG;
    module.exports.FEST_WINGS = FEST_WINGS;
    module.exports.getJudgeWingSuffix = getJudgeWingSuffix;
    module.exports.getJudgeSessionKeys = getJudgeSessionKeys;
    module.exports.isSupabaseConfigured = isSupabaseConfigured;
}
