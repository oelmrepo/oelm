import postgres from "npm:postgres@3.4.7";

const secret = Deno.env.get("OELM_SHAP_WORKER_TOKEN") || "";
const databaseUrl = Deno.env.get("SUPABASE_DB_URL") || "";
const db = databaseUrl ? postgres(databaseUrl, {
  prepare: false, max: 1, idle_timeout: 20, connect_timeout: 10,
}) : null;
const encoder = new TextEncoder();
const emotions = ["Boredom", "Engagement", "Confusion", "Frustration"];
const queue = "shap_explanations";

async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function authorized(header: string) {
  if (!secret || header.length > 512) return false;
  const [actual, expected] = await Promise.all([digest(header), digest(`Bearer ${secret}`)]);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= actual[i] ^ expected[i];
  return difference === 0;
}

function validResults(value: unknown): value is Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length !== emotions.length) return false;
  const names = new Set(value.map(result => result?.emotion));
  return emotions.every(emotion => names.has(emotion)) && value.every(result =>
    [0, 1].includes(result.predicted_label) &&
    Number.isFinite(result.base_value) && Number.isFinite(result.output_margin) &&
    result.explainer_version === "xgboost-tree-shap-v1" &&
    Array.isArray(result.feature_contributions) && result.feature_contributions.length === 52 &&
    Array.isArray(result.top_features) && result.top_features.length === 5
  );
}

Deno.serve(async request => {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed." }, { status: 405 });
  if (!await authorized(request.headers.get("authorization") || "")) {
    return Response.json({ error: "Worker authorization required." }, { status: 401 });
  }
  if (!db) return Response.json({ error: "Queue database unavailable." }, { status: 503 });

  const body = await request.json().catch(() => null);
  if (!body || !["claim", "complete", "fail"].includes(body.action)) {
    return Response.json({ error: "Invalid worker action." }, { status: 400 });
  }

  try {
    if (body.action === "claim") {
      const [job] = await db`
        select claimed.msg_id::text as id, claimed.read_ct as attempt,
               prediction.raw_data, prediction.label, prediction.model_version
          from pgmq.read(${queue}::text, 120, 1) as claimed
          left join public.emotion_predictions as prediction
            on prediction.request_id = claimed.message->>'request_id'
      `;
      return Response.json({ job: job ?? null });
    }

    const { id, attempt, action, explanations } = body;
    if (typeof id !== "string" || !/^[1-9][0-9]{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n || !Number.isInteger(attempt) || attempt < 1 ||
        attempt > 2147483647 || (action === "complete" && !validResults(explanations))) {
      return Response.json({ error: "Invalid job result." }, { status: 400 });
    }

    const settled = await db.begin(async sql => {
      // Lock the queue row and fence results from older delivery attempts.
      const [lease] = await sql`
        select message->>'request_id' as request_id
          from pgmq.q_shap_explanations
         where msg_id = ${id}::bigint and read_ct = ${attempt}
           and vt > clock_timestamp()
         for update
      `;
      if (!lease) return false;

      if (action === "complete") {
        const updated = await sql`
          update public.prediction_explanations as e
             set status = 'ready', attempt_count = ${attempt}, last_error = null,
                 predicted_label = r.predicted_label, base_value = r.base_value,
                 output_margin = r.output_margin, explainer_version = r.explainer_version,
                 feature_contributions = r.feature_contributions, top_features = r.top_features,
                 completed_at = now(), updated_at = now()
            from jsonb_to_recordset(${sql.json(explanations)}::jsonb) as r(
              emotion text, predicted_label smallint, base_value double precision,
              output_margin double precision, explainer_version text, feature_contributions jsonb, top_features jsonb
            )
           where e.request_id = ${lease.request_id} and e.emotion = r.emotion
           returning e.emotion
        `;
        if (updated.length !== emotions.length) throw new Error("Missing explanation rows");
      } else {
        const terminal = body.permanent === true || attempt >= 5;
        await sql`
          update public.prediction_explanations
             set status = ${terminal ? "failed" : "pending"}, attempt_count = ${attempt},
                 last_error = 'Worker could not calculate the explanation.', updated_at = now()
           where request_id = ${lease.request_id} and status <> 'ready'
        `;
        if (!terminal) return true;
      }

      const [result] = await sql`select pgmq.archive(${queue}::text, ${id}::bigint) as archived`;
      if (!result.archived) throw new Error("Queue archive failed");
      return true;
    });
    return settled ? Response.json({ saved: true }) :
      Response.json({ error: "Job lease is no longer active." }, { status: 409 });
  } catch (error) {
    console.error("SHAP queue request failed", body.action, error instanceof Error ? error.name : "UnknownError");
    return Response.json({ error: "Queue request failed." }, { status: 503 });
  }
});
