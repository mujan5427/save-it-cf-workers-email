import type { ExportedHandler, Queue } from "@cloudflare/workers-types";

export interface EmailQueueMessage {
  /**
   * 這裡沿用欄位名稱 url，但實際內容是 creator_email。
   */
  url: string;
  /**
   * 可用來傳遞顯示名稱，目前同樣使用 creator_email。
   */
  name: string;
}

interface Env {
  EMAIL_QUEUE: Queue<EmailQueueMessage>;
  WEBHOOK_SECRET: string;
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

    console.log(
      `[Producer] request.headers: ${JSON.stringify(request.headers.get("x-webhook-secret"))}`,
    );
    console.log(`[Producer] env.WEBHOOK_SECRET: ${!env.WEBHOOK_SECRET}`);
    console.log(`[Producer] webhookSecret === null: ${webhookSecret === null}`);
    console.log(
      `[Producer] webhookSecret !== env.WEBHOOK_SECRET: ${webhookSecret !== env.WEBHOOK_SECRET}`,
    );

    if (
      !env.WEBHOOK_SECRET ||
      webhookSecret === null ||
      webhookSecret !== env.WEBHOOK_SECRET
    ) {
      return new Response(
        JSON.stringify({ ok: false, error: "Unauthorized" }),
        {
          status: 401,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    console.log(`[Producer] webhookSecret: ${webhookSecret}`);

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
      // 將 creator_email 當成 url 欄位內容
      url: trimmedEmail,
      // name 只取 email @ 符號前面的字串
      name: localPart,
    };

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

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  },
} satisfies ExportedHandler<Env>;
