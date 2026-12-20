import { createClient } from "npm:@supabase/supabase-js@2";

const encoder = new TextEncoder();
const ACTIVE_MODEL_VERSION = "xgb260-static-seed1729-v1";
const EMOTIONS = ["Boredom", "Engagement", "Confusion", "Frustration"];
const ACTIVITY_TYPES = new Set(["without_edit", "with_edit", "with_edit_justification"]);
const FEEDBACK_MODES = new Set(["standard", "uncertainty", "feature_importance"]);
const SESSION_COLUMNS = "id,session_id,label,created_at,cohort_id,activity_type,feedback_mode,participant_id,status,locked_at,locked_by";
const PARTICIPANT_ACTIONS = new Set([
  "session_status", "save_blendshape_batch", "save_prediction", "feature_explanations",
  "save_log", "save_pause_aoi", "save_delivery_event", "manual_overrides", "save_manual_override",
]);
const ACTIVITY_EVENTS = new Set([
  "changes_made", "session_relogin_success", "session_login_success", "session_started",
  "session_resumed", "session_paused", "session_stopped", "monitor_window_closed", "vlearn_link_added",
  "feature_importance_opened",
]);
const BLENDSHAPES = [
  "_neutral", "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
  "cheekPuff", "cheekSquintLeft", "cheekSquintRight", "eyeBlinkLeft", "eyeBlinkRight",
  "eyeLookDownLeft", "eyeLookDownRight", "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft", "eyeLookOutRight",
  "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight", "eyeWideLeft", "eyeWideRight",
  "jawForward", "jawLeft", "jawOpen", "jawRight", "mouthClose", "mouthDimpleLeft", "mouthDimpleRight",
  "mouthFrownLeft", "mouthFrownRight", "mouthFunnel", "mouthLeft", "mouthLowerDownLeft", "mouthLowerDownRight",
  "mouthPressLeft", "mouthPressRight", "mouthPucker", "mouthRight", "mouthRollLower", "mouthRollUpper",
  "mouthShrugLower", "mouthShrugUpper", "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft",
  "mouthStretchRight", "mouthUpperUpLeft", "mouthUpperUpRight", "noseSneerLeft", "noseSneerRight",
];
const PREDICTION_FEATURES = BLENDSHAPES.flatMap(name =>
  ["mean", "std", "min", "max", "median"].map(stat => `${name}_${stat}`)
);

function isUnitNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function storedFeedbackMode(value: string | null) {
  return value === null || FEEDBACK_MODES.has(value) ? value : "standard";
}

function isPercentagePair(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 2 &&
    value.every(number => typeof number === "number" && isUnitNumber(number / 100)) &&
    Math.abs(value[0] + value[1] - 100) <= 1.1;
}

function json(body: unknown, status = 200, origin = "") {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-headers": "authorization, apikey, content-type",
      "access-control-allow-methods": "POST, OPTIONS",
      "vary": "Origin",
    },
  });
}

function allowedOrigin(request: Request) {
  const origin = request.headers.get("origin") || "";
  const allowed = (Deno.env.get("OELM_ALLOWED_ORIGINS") || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
  return allowed.includes(origin) ? origin : "";
}

function getPublishableKey() {
  const configured = Deno.env.get("OELM_SUPABASE_PUBLISHABLE_KEY") || "";
  if (configured) return configured;
  const legacy = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
    return String(keys?.default || Object.values(keys || {})[0] || "");
  } catch {
    return "";
  }
}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

async function hmac(value: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}

async function safeEqual(left: string, right: string) {
  const leftHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(left)));
  const rightHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(right)));
  let difference = 0;
  for (let index = 0; index < leftHash.length; index++) difference |= leftHash[index] ^ rightHash[index];
  return difference === 0;
}

async function createAdminToken(secret: string) {
  const payload = base64url(encoder.encode(JSON.stringify({ role: "oelm-admin", exp: Date.now() + 60 * 60 * 1000 })));
  return `${payload}.${await hmac(payload, secret)}`;
}

async function readSignedToken(token: string, secret: string) {
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !(await safeEqual(signature, await hmac(payload, secret)))) return null;
  try {
    const normalized = payload.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const decoded = JSON.parse(atob(padded));
    return Number(decoded?.exp) > Date.now() ? decoded : null;
  } catch {
    return null;
  }
}

async function verifyAdminToken(token: string, secret: string) {
  const decoded = await readSignedToken(token, secret);
  return decoded?.role === "oelm-admin";
}

async function createParticipantToken(
  secret: string,
  participantId: string,
  cohortId: string,
  sessionId: string,
) {
  const body = {
    role: "oelm-participant",
    participant_id: participantId,
    cohort_id: cohortId,
    session_id: sessionId,
    exp: Date.now() + 12 * 60 * 60 * 1000,
  };
  const payload = base64url(encoder.encode(JSON.stringify(body)));
  return `${payload}.${await hmac(payload, secret)}`;
}

function normalizeStoredLabel(value: unknown) {
  if (typeof value !== "string") return value || {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

Deno.serve(async request => {
  const origin = allowedOrigin(request);
  if (!origin) return json({ error: "Origin not allowed." }, 403, "null");
  if (request.method === "OPTIONS") return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-headers": "authorization, apikey, content-type",
      "access-control-allow-methods": "POST, OPTIONS",
      "vary": "Origin",
    },
  });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);

  const input = await request.json().catch(() => ({}));
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  if (input?.action === "public_config") {
    const publishableKey = getPublishableKey();
    const hfSpaceUrl = Deno.env.get("OELM_HF_SPACE_URL") || "";
    if (!supabaseUrl || !publishableKey || !hfSpaceUrl) {
      return json({ error: "Public application configuration is incomplete." }, 503, origin);
    }
    return json({
      SUPABASE_URL: supabaseUrl,
      SUPABASE_KEY: publishableKey,
      HF_SPACE_URL: hfSpaceUrl,
      API_BASE_URL: hfSpaceUrl,
      ADMIN_API_URL: `${supabaseUrl.replace(/\/$/, "")}/functions/v1/oelm-admin`,
    }, 200, origin);
  }

  const adminId = Deno.env.get("OELM_ADMIN_USER_ID") || "";
  const adminPassword = Deno.env.get("OELM_ADMIN_PASSWORD") || "";
  const sessionSecret = Deno.env.get("OELM_ADMIN_SESSION_SECRET") || "";
  const supabaseSecret = Deno.env.get("OELM_SUPABASE_SECRET_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!sessionSecret || !supabaseUrl || !supabaseSecret) {
    return json({ error: "Application data service is not configured." }, 503, origin);
  }

  const db = createClient(supabaseUrl, supabaseSecret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (input?.action === "participant_login") {
    const participantId = String(input?.participant_id || "").trim();
    const accessCode = String(input?.access_code || "").trim();
    if (!/^\d+$/.test(participantId) || !accessCode) {
      return json({ error: "Participant ID and access code are required." }, 400, origin);
    }

    const { data: cohorts, error: cohortError } = await db.from("login_credentials")
      .select("cohort_id,created_at,activity_type,feedback_mode,task_description,active")
      .eq("access_code", accessCode)
      .or("active.eq.true,active.is.null")
      .limit(1);
    if (cohortError) return json({ error: cohortError.message }, 500, origin);
    const cohort = cohorts?.[0];
    if (!cohort?.cohort_id) return json({ error: "Invalid access code. Access denied." }, 401, origin);

    const cohortId = String(cohort.cohort_id);
    const { data: previousSessions, error: sessionLookupError } = await db.from("sessions")
      .select(SESSION_COLUMNS)
      .eq("cohort_id", cohortId)
      .eq("participant_id", participantId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1);
    if (sessionLookupError) return json({ error: sessionLookupError.message }, 500, origin);

    let session = previousSessions?.[0] || null;
    const resumed = Boolean(session);
    if (!session) {
      const sessionId = crypto.randomUUID();
      const { data: created, error: createError } = await db.from("sessions").insert({
        session_id: sessionId,
        label: participantId,
        participant_id: participantId,
        cohort_id: cohortId,
        activity_type: cohort.activity_type || "without_edit",
        feedback_mode: storedFeedbackMode(cohort.feedback_mode),
        created_at: new Date().toISOString(),
        status: "active",
      }).select(SESSION_COLUMNS).single();
      if (createError) {
        if (/SESSION_LOCKED/i.test(createError.message)) {
          return json({ error: "This class has ended and no longer accepts participants.", code: "SESSION_LOCKED" }, 423, origin);
        }
        return json({ error: createError.message }, 500, origin);
      }
      session = created;
    }

    const sessionId = String(session?.session_id || session?.id || "");
    const loadPredictions = async (columns: string) => {
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; offset < 5000; offset += 1000) {
        const page = await db.from("emotion_predictions")
          .select(columns)
          .eq("session_id", sessionId)
          .eq("model_version", ACTIVE_MODEL_VERSION)
          .order("predicted_at", { ascending: true })
          .range(offset, offset + 999);
        if (page.error) return { data: null, error: page.error };
        rows.push(...(page.data || []));
        if ((page.data || []).length < 1000) break;
      }
      return { data: rows, error: null };
    };

    let predictionQuery = await loadPredictions(
      "request_id,predicted_at,label,probabilities,pause_and_reflect_number,active_elapsed_ms,segment_id,segment_start_ts,model_version",
    );
    // This fallback keeps existing deployments usable while the migration is
    // being applied. Exact elapsed-time restoration starts after the new
    // columns exist.
    if (predictionQuery.error && /active_elapsed_ms|segment_id|segment_start_ts/i.test(predictionQuery.error.message)) {
      predictionQuery = await loadPredictions("request_id,predicted_at,label,probabilities,pause_and_reflect_number,model_version");
    }
    if (predictionQuery.error) return json({ error: predictionQuery.error.message }, 500, origin);

    const predictions = (predictionQuery.data || []).map((row, index) => ({
      request_id: row.request_id,
      predicted_at: row.predicted_at,
      labels: normalizeStoredLabel(row.label),
      probabilities: row.probabilities,
      pause_and_reflect_number: row.pause_and_reflect_number || row.segment_id || 1,
      segment_id: row.segment_id || row.pause_and_reflect_number || 1,
      active_elapsed_ms: row.active_elapsed_ms || ((index + 1) * 10_000),
      segment_start_ts: row.segment_start_ts ? new Date(String(row.segment_start_ts)).getTime() : null,
    }));

    return json({
      token: await createParticipantToken(sessionSecret, participantId, cohortId, sessionId),
      expires_in: 12 * 60 * 60,
      resumed,
      cohort: {
        cohort_id: cohortId,
        created_at: cohort.created_at,
        activity_type: cohort.activity_type,
        feedback_mode: cohort.feedback_mode,
        task_description: cohort.task_description,
      },
      session: { ...session, session_id: sessionId },
      predictions,
    }, 200, origin);
  }

  if (PARTICIPANT_ACTIONS.has(input?.action)) {
    const bearer = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const participant = await readSignedToken(bearer, sessionSecret);
    if (participant?.role !== "oelm-participant") {
      return json({ error: "Participant session is invalid or expired." }, 401, origin);
    }

    const { data: currentSession, error: currentSessionError } = await db.from("sessions")
      .select("session_id,status,locked_at,activity_type,feedback_mode")
      .eq("session_id", participant.session_id)
      .eq("participant_id", participant.participant_id)
      .eq("cohort_id", participant.cohort_id)
      .maybeSingle();
    if (currentSessionError) return json({ error: currentSessionError.message }, 500, origin);
    if (!currentSession) {
      return json({ error: "Participant session was not found.", code: "SESSION_NOT_FOUND" }, 404, origin);
    }

    const sessionActive = currentSession.status === "active";
    const feedbackMode = storedFeedbackMode(currentSession.feedback_mode);
    // Older cohorts already used this endpoint before feedback was assigned per cohort.
    const featureImportanceEnabled = feedbackMode === "feature_importance" || feedbackMode === null;
    if (input?.action === "session_status") {
      return json({
        active: sessionActive,
        status: currentSession.status || "locked",
        locked_at: currentSession.locked_at || null,
      }, 200, origin);
    }

    if (input?.action === "feature_explanations") {
      if (!featureImportanceEnabled) return json({ error: "Feature importance is disabled for this session." }, 403, origin);
      const emotion = String(input?.emotion || "");
      if (!EMOTIONS.includes(emotion)) {
        return json({ error: "Emotion is invalid." }, 400, origin);
      }
      const requestIds = Array.isArray(input?.request_ids)
        ? [...new Set(input.request_ids.map((value: unknown) => String(value || "").trim()))]
        : [];
      if (
        requestIds.length < 1 ||
        requestIds.length > 100 ||
        requestIds.some(value => !value || value.length > 128 || !/^[a-zA-Z0-9-]+$/.test(value))
      ) {
        return json({ error: "Between 1 and 100 valid prediction IDs are required." }, 400, origin);
      }

      const { data, error } = await db.from("prediction_explanations")
        .select("request_id,emotion,status,feature_contributions,top_features,attempt_count,completed_at")
        .eq("session_id", participant.session_id)
        .eq("emotion", emotion)
        .in("request_id", requestIds);
      if (error) return json({ error: error.message }, 500, origin);
      return json({ explanations: data || [], expected_count: requestIds.length }, 200, origin);
    }

    const identity = {
      session_id: currentSession.session_id,
      participant_id: participant.participant_id,
      cohort_id: participant.cohort_id,
    };
    if (input.action === "manual_overrides") {
      if (input.session_id !== identity.session_id) return json({ error: "Session mismatch." }, 403, origin);
      const [active, history] = await Promise.all([
        db.from("manual_overrides").select("bucket_label,label_col,level_percentages")
          .match(identity).eq("status", true).order("overridden_at", { ascending: false }),
        db.from("manual_overrides").select("id", { count: "exact", head: true }).match(identity),
      ]);
      if (active.error || history.error) return json({ error: "Manual edits could not be loaded." }, 500, origin);
      return json({ rows: active.data || [], count: history.count || 0 }, 200, origin);
    }

    if (!sessionActive) {
      return json({
        error: "This class has ended and the session is locked.",
        code: "SESSION_LOCKED",
        locked_at: currentSession.locked_at || null,
      }, 423, origin);
    }

    if (["save_log", "save_pause_aoi", "save_delivery_event", "save_manual_override"].includes(input.action)) {
      const item = input.payload;
      if (item?.session_id !== identity.session_id) return json({ error: "Session mismatch." }, 403, origin);
      const pause = item.pause_and_reflect_number;
      const validPause = isNonnegativeInteger(pause) && pause > 0 && pause <= 2147483647;
      let result;
      if (input.action === "save_log") {
        const url = item.vlearn_url;
        if (!ACTIVITY_EVENTS.has(item.event_name) ||
            (url != null && (typeof url !== "string" || url.length > 4096))) {
          return json({ error: "Activity event is invalid." }, 400, origin);
        }
        let eventData = {};
        if (item.event_name === "feature_importance_opened") {
          if (!featureImportanceEnabled) return json({ error: "Feature importance is disabled for this session." }, 403, origin);
          const { emotion, bucket_key } = item.event_data || {};
          if (!EMOTIONS.includes(emotion) || typeof bucket_key !== "string" ||
              !/^seg\d{1,10}:\d{1,16}-\d{1,16}$/.test(bucket_key)) {
            return json({ error: "Explanation event is invalid." }, 400, origin);
          }
          eventData = { emotion, bucket_key };
        }
        result = await db.from("logs").insert({
          ...identity, event_name: item.event_name, feedback_mode: feedbackMode,
          event_data: eventData, vlearn_url: url ?? null,
        });
      } else if (input.action === "save_pause_aoi") {
        const { total_pause_ms: total, inside_aoi_ms: inside, valid_gaze_frames: valid, total_gaze_frames: frames } = item;
        if (!validPause || ![total, inside, valid, frames].every(isNonnegativeInteger) ||
            inside > total || valid > frames || frames > 2147483647 ||
            typeof item.paused_at !== "string" || typeof item.resumed_at !== "string" ||
            !Number.isFinite(Date.parse(item.paused_at)) || !Number.isFinite(Date.parse(item.resumed_at)) ||
            Date.parse(item.resumed_at) < Date.parse(item.paused_at) ||
            !["resumed", "stopped"].includes(item.ended_by)) {
          return json({ error: "Reflection metrics are invalid." }, 400, origin);
        }
        result = await db.from("pause_reflection_aoi").upsert({
          ...identity, pause_and_reflect_number: pause, paused_at: item.paused_at, resumed_at: item.resumed_at,
          total_pause_ms: total, inside_aoi_ms: inside, aoi_percent: total ? Number((100 * inside / total).toFixed(2)) : 0,
          valid_gaze_frames: valid, total_gaze_frames: frames, ended_by: item.ended_by,
        }, { onConflict: "session_id,pause_and_reflect_number" });
      } else if (input.action === "save_delivery_event") {
        if (typeof item.request_id !== "string" || !/^[a-zA-Z0-9-]{1,128}$/.test(item.request_id) ||
            !["hugging_face", "supabase"].includes(item.event_source) ||
            !["missed", "failed", "recovered"].includes(item.delivery_status) ||
            !isNonnegativeInteger(item.attempt_count) || item.attempt_count < 1 || item.attempt_count > 2147483647 ||
            (pause != null && !validPause)) {
          return json({ error: "Delivery event is invalid." }, 400, origin);
        }
        const event = {
          pause_and_reflect_number: pause ?? null,
          feedback_mode: feedbackMode,
          event_source: item.event_source, delivery_status: item.delivery_status, attempt_count: item.attempt_count,
          error_message: String(item.error_message || "").slice(0, 1000), last_attempt_at: new Date().toISOString(),
        };
        result = await db.from("prediction_delivery_events").upsert({
          ...identity, ...event, request_id: item.request_id,
        }, { onConflict: "request_id", ignoreDuplicates: true });
        if (!result.error && item.delivery_status === "recovered") {
          result = await db.from("prediction_delivery_events").update(event)
            .eq("request_id", item.request_id).match(identity).eq("delivery_status", "failed");
        }
      } else {
        const { bucket_label, label_col, level_percentages, original_predictions } = item;
        const justification = item.justification ?? "";
        const activityType = currentSession.activity_type || "without_edit";
        if (activityType === "without_edit") return json({ error: "Editing is disabled for this session." }, 403, origin);
        if (!validPause || typeof bucket_label !== "string" || !bucket_label || bucket_label.length > 200 ||
            !EMOTIONS.includes(label_col) || !isPercentagePair(level_percentages) ||
            !isPercentagePair(original_predictions) || typeof justification !== "string" || justification.length > 8000) {
          return json({ error: "Manual edit is invalid." }, 400, origin);
        }
        const wordsEdited = justification.trim() ? justification.trim().split(/\s+/).length : 0;
        if (activityType !== "with_edit" && wordsEdited < 5) {
          return json({ error: "An edit requires at least five words of explanation." }, 400, origin);
        }
        const major = level_percentages.some((value, index) => Math.abs(value - original_predictions[index]) > 20);
        result = await db.rpc("save_oelm_manual_override", {
          p_session_id: identity.session_id,
          p_payload: {
            pause_and_reflect_number: pause, bucket_label, label_col, level_percentages, original_predictions,
            justification: justification || null, is_major_change: major, is_minor_change: !major,
            words_edited: wordsEdited,
          },
        });
      }
      if (result.error?.message.includes("SESSION_LOCKED")) {
        return json({ error: "This class has ended and the session is locked.", code: "SESSION_LOCKED" }, 423, origin);
      }
      if (result.error) {
        console.error("Participant data save failed", input.action, result.error.code);
        return json({ error: "Participant data could not be saved." }, 500, origin);
      }
      return json({ saved: true }, 200, origin);
    }

    if (input?.action === "save_prediction") {
      const prediction = input?.prediction;
      const requestId = prediction?.request_id;
      if (prediction?.session_id !== currentSession.session_id) {
        return json({ error: "Prediction belongs to another session." }, 403, origin);
      }
      if (typeof requestId !== "string" || !/^[a-zA-Z0-9-]{1,128}$/.test(requestId) ||
          prediction.model_version !== ACTIVE_MODEL_VERSION) {
        return json({ error: "Prediction ID or model version is invalid." }, 400, origin);
      }
      const labels = normalizeStoredLabel(prediction.label);
      const probabilities = prediction.probabilities;
      const rawData = prediction.raw_data;
      const validOutputs = EMOTIONS.every(emotion =>
        (labels?.[emotion] === 0 || labels?.[emotion] === 1) &&
        isUnitNumber(probabilities?.[emotion]?.[0]) && isUnitNumber(probabilities?.[emotion]?.[1])
      );
      if (!validOutputs || !rawData || Object.keys(rawData).length !== PREDICTION_FEATURES.length ||
          !PREDICTION_FEATURES.every(feature => isUnitNumber(rawData[feature]))) {
        return json({ error: "Prediction outputs or model features are invalid." }, 400, origin);
      }
      const { active_elapsed_ms, segment_id, pause_and_reflect_number, segment_start_ts, delivery_attempts } = prediction;
      const validTiming = (active_elapsed_ms == null || Number.isSafeInteger(active_elapsed_ms) && active_elapsed_ms >= 0) &&
        [segment_id, pause_and_reflect_number].every(value =>
          value == null || Number.isInteger(value) && value > 0 && value <= 2147483647
        ) &&
        (segment_start_ts == null || typeof segment_start_ts === "string" && Number.isFinite(Date.parse(segment_start_ts)));
      if (!validTiming || !Number.isInteger(delivery_attempts) || delivery_attempts < 1 || delivery_attempts > 2147483647) {
        return json({ error: "Prediction timing or delivery metadata is invalid." }, 400, origin);
      }
      const row = {
        request_id: requestId,
        session_id: currentSession.session_id,
        participant_id: participant.participant_id,
        cohort_id: participant.cohort_id,
        activity_type: currentSession.activity_type,
        feedback_mode: feedbackMode,
        label: JSON.stringify(Object.fromEntries(EMOTIONS.map(emotion => [emotion, labels[emotion]]))),
        probabilities: Object.fromEntries(EMOTIONS.map(emotion => [
          emotion, { 0: probabilities[emotion][0], 1: probabilities[emotion][1] },
        ])),
        confidence: Number(Math.max(...EMOTIONS.map(emotion => probabilities[emotion][labels[emotion]])).toFixed(5)),
        raw_data: rawData,
        model_version: ACTIVE_MODEL_VERSION,
        active_elapsed_ms,
        segment_id,
        pause_and_reflect_number,
        segment_start_ts,
        delivery_status: delivery_attempts === 1 ? "saved" : "recovered",
        delivery_attempts,
      };
      const { data: inserted, error } = await db.from("emotion_predictions")
        .upsert(row, { onConflict: "request_id", ignoreDuplicates: true })
        .select("request_id");
      if (error?.message.includes("SESSION_LOCKED")) {
        return json({ error: "This class has ended and the session is locked.", code: "SESSION_LOCKED" }, 423, origin);
      }
      if (error) {
        console.error("Prediction save failed", error.code);
        return json({ error: "Prediction could not be saved." }, 500, origin);
      }
      if (!inserted?.length) {
        const { data: existing, error: lookupError } = await db.from("emotion_predictions")
          .select("request_id")
          .eq("request_id", requestId)
          .eq("session_id", currentSession.session_id)
          .maybeSingle();
        if (lookupError) return json({ error: "Prediction save could not be confirmed." }, 500, origin);
        if (!existing) return json({ error: "Prediction ID is already in use." }, 409, origin);
      }
      return json({ saved: true, request_id: requestId }, 200, origin);
    }

    const values = input?.values;
    const expectedFeatureCount = 52;
    if (!Array.isArray(values) || values.length < 1 || values.length > 300) {
      return json({ error: "A batch must contain between 1 and 300 frames." }, 400, origin);
    }
    const validValues = values.every((frame: unknown) =>
      Array.isArray(frame) && frame.length === expectedFeatureCount &&
      frame.every(value => Number.isFinite(value) && Number(value) >= 0 && Number(value) <= 1)
    );
    if (!validValues) return json({ error: "Blendshape batch values are invalid." }, 400, origin);

    const startedAt = new Date(input?.started_at || "");
    const endedAt = new Date(input?.ended_at || "");
    if (!Number.isFinite(startedAt.getTime()) || !Number.isFinite(endedAt.getTime()) || endedAt < startedAt) {
      return json({ error: "Blendshape batch timestamps are invalid." }, 400, origin);
    }

    const batchId = String(input?.batch_id || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(batchId)) {
      return json({ error: "Blendshape batch ID is invalid." }, 400, origin);
    }

    const { error } = await db.from("raw_blendshape_batches").upsert({
      batch_id: batchId,
      session_id: participant.session_id,
      participant_id: participant.participant_id,
      cohort_id: participant.cohort_id,
      started_at: startedAt.toISOString(),
      ended_at: endedAt.toISOString(),
      capture_fps: Number(input?.capture_fps) || 5,
      frame_count: values.length,
      feature_count: expectedFeatureCount,
      values,
    }, { onConflict: "batch_id", ignoreDuplicates: true });
    if (error) return json({ error: error.message }, 500, origin);
    return json({ saved: true, frame_count: values.length }, 200, origin);
  }

  if (input?.action === "login") {
    if (!adminId || !adminPassword) return json({ error: "Administrator service is not configured." }, 503, origin);
    const validId = await safeEqual(String(input?.admin_id || ""), adminId);
    const validPassword = await safeEqual(String(input?.password || ""), adminPassword);
    if (!validId || !validPassword) return json({ error: "Invalid administrator credentials." }, 401, origin);
    return json({ token: await createAdminToken(sessionSecret), expires_in: 3600 }, 200, origin);
  }

  const bearer = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!(await verifyAdminToken(bearer, sessionSecret))) {
    return json({ error: "Administrator session is invalid or expired." }, 401, origin);
  }

  if (input?.action === "lock_cohort") {
    const cohortId = String(input?.cohort_id || "").trim();
    if (!cohortId) return json({ error: "Cohort ID is required." }, 400, origin);
    const { data, error } = await db.rpc("lock_oelm_cohort", {
      p_cohort_id: cohortId,
      p_locked_by: "administrator",
    });
    if (error) return json({ error: error.message }, 500, origin);
    return json({
      cohort_id: cohortId,
      active: false,
      locked_sessions: Number(data) || 0,
    }, 200, origin);
  }

  if (input?.action === "list_cohorts") {
    const { data, error } = await db.from("login_credentials")
      .select("cohort_id,access_code,created_at,activity_type,feedback_mode,task_description,active")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) return json({ error: error.message }, 500, origin);
    return json({ cohorts: data || [] }, 200, origin);
  }

  if (input?.action === "create_cohort" || input?.action === "create_cohort_with_feedback") {
    const cohort = input?.cohort || {};
    if (!String(cohort.id || "").trim() || !String(cohort.access_code || "").trim()) {
      return json({ error: "Cohort ID and access code are required." }, 400, origin);
    }
    const activityType = cohort.activity_type ?? "without_edit";
    const feedbackMode = cohort.feedback_mode ?? null;
    const legacyRequest = input.action === "create_cohort" && feedbackMode === null;
    if (!ACTIVITY_TYPES.has(activityType) || (!legacyRequest && !FEEDBACK_MODES.has(feedbackMode))) {
      return json({ error: "Activity type or prediction feedback is invalid." }, 400, origin);
    }
    const { data, error } = await db.from("login_credentials").insert({
      cohort_id: String(cohort.id).trim(),
      access_code: String(cohort.access_code).trim(),
      created_at: cohort.created_at || new Date().toISOString(),
      activity_type: activityType,
      feedback_mode: feedbackMode,
      task_description: String(cohort.description || "").trim(),
      active: true,
    }).select("cohort_id,access_code,created_at,activity_type,feedback_mode,task_description,active").single();
    if (error) return json({ error: error.message }, 500, origin);
    return json({ cohort: data }, 200, origin);
  }

  if (input?.action === "overview") {
    const [sessions, predictions, overrides, aoi] = await Promise.all([
      db.from("sessions").select(SESSION_COLUMNS).order("created_at", { ascending: false }).limit(500),
      db.from("emotion_predictions").select("session_id,participant_id,cohort_id,activity_type,feedback_mode,pause_and_reflect_number,predicted_at").eq("model_version", ACTIVE_MODEL_VERSION).order("predicted_at", { ascending: false }).limit(20000),
      db.from("manual_overrides").select("session_id,cohort_id,participant_id,feedback_mode,pause_and_reflect_number,bucket_label,label_col,is_minor_change,is_major_change,words_edited,justification,overridden_at,status").order("overridden_at", { ascending: false }).limit(10000),
      db.from("pause_reflection_aoi").select("session_id,cohort_id,participant_id,pause_and_reflect_number,total_pause_ms,inside_aoi_ms,aoi_percent,valid_gaze_frames,total_gaze_frames,paused_at,resumed_at").order("paused_at", { ascending: false }).limit(10000),
    ]);
    const failure = sessions.error || predictions.error || overrides.error;
    if (failure) return json({ error: failure.message }, 500, origin);
    return json({
      sessions: sessions.data || [],
      predictions: predictions.data || [],
      overrides: overrides.data || [],
      aoi: aoi.error ? [] : (aoi.data || []),
    }, 200, origin);
  }

  return json({ error: "Unknown administrator action." }, 400, origin);
});
