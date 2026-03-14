import type { ExportedHandler, Queue } from "@cloudflare/workers-types";

export interface EmailQueueMessage {
  /**
   * 收件人 email，實際內容為 creator_email。
   */
  recipientsEmail: string;
  /**
   * 可用來傳遞顯示名稱，目前同樣使用 creator_email。
   */
  name: string;
}

interface Env {
  EMAIL_QUEUE: Queue<EmailQueueMessage>;
  WEBHOOK_SECRET: string;
  BACKEND_URL: string;
  INTERNAL_SECRET: string;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") {
      return new Response(
        JSON.stringify({ ok: false, error: "Method Not Allowed" }),
        {
          status: 405,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const webhookSecret = request.headers.get("x-webhook-secret");

    if (
      !env.WEBHOOK_SECRET ||
      webhookSecret === null ||
      webhookSecret !== env.WEBHOOK_SECRET
    ) {
      console.log(`[Producer] 401 Unauthorized`);
      return new Response(
        JSON.stringify({ ok: false, error: "Unauthorized" }),
        {
          status: 401,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    let bodyJson: unknown;
    try {
      const bodyText = await request.text();
      console.log(`[Producer] request.body: ${bodyText}`);
      bodyJson = JSON.parse(bodyText);
      console.log(`[Producer] bodyJson: ${JSON.stringify(bodyJson)}`);
    } catch (err) {
      console.error("[Producer] Failed to parse JSON body", err);
      return new Response(
        JSON.stringify({ ok: false, error: "Invalid JSON body" }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const creatorEmail = (bodyJson as any)?.record?.creator_email;

    console.log(`[Producer] creator_email: ${creatorEmail}`);

    if (!isNonEmptyString(creatorEmail)) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Invalid or missing record.creator_email",
        }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const trimmedEmail = creatorEmail.trim();
    const localPart = trimmedEmail.split("@")[0] ?? trimmedEmail;
    const message: EmailQueueMessage = {
      recipientsEmail: trimmedEmail,
      // name 只取 email @ 符號前面的字串
      name: localPart,
    };

    const base = env.BACKEND_URL.replace(/\/$/, "");
    const creatorExistsEndpoint = `${base}/internal/email/creator-exists`;
    let creatorExistsRes: Response;
    try {
      creatorExistsRes = await fetch(creatorExistsEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-internal-secret": env.INTERNAL_SECRET,
        },
        body: JSON.stringify({ email: trimmedEmail }),
      });
      console.log(
        `[Producer] creatorExists request payload: ${JSON.stringify({ email: trimmedEmail })}`,
      );
    } catch (err) {
      console.error("[Producer] Creator exists check request error", err);
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Creator exists check failed",
          message: String(err),
        }),
        {
          status: 502,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    if (!creatorExistsRes.ok) {
      const text = await creatorExistsRes.text().then((t) => t.slice(0, 500));
      console.error(
        "[Producer] Creator exists check failed",
        creatorExistsRes.status,
        text,
      );
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Creator exists check failed",
          status: creatorExistsRes.status,
        }),
        {
          status: 502,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    let creatorExistsBody: { exists?: boolean; count?: number };
    try {
      creatorExistsBody = (await creatorExistsRes.json()) as {
        exists?: boolean;
        count?: number;
      };
    } catch (err) {
      console.error("[Producer] Creator exists check invalid JSON", err);
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Creator exists check invalid response",
        }),
        {
          status: 502,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    console.log(
      `[Producer] creatorExistsBody: ${JSON.stringify(creatorExistsBody)}`,
    );

    const shouldEnqueue =
      creatorExistsBody.exists === false ||
      (creatorExistsBody.exists === true &&
        creatorExistsBody.count === 1);
    if (!shouldEnqueue) {
      // 僅在 exists 為 false，或 exists 為 true 且 count 為 1 時 enqueue；其餘跳過（觸發前已同步一筆書籤，至少會有一筆）
      console.log(`[Producer] Skip enqueue (exists=${creatorExistsBody.exists}, count=${creatorExistsBody.count})`);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    try {
      await env.EMAIL_QUEUE.send(message);
    } catch (err) {
      console.error("[Producer] Failed to enqueue message", err);
      return new Response(
        JSON.stringify({ ok: false, error: "Failed to enqueue message" }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    console.log(`[Producer] Enqueued`);

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  },
} satisfies ExportedHandler<Env>;
