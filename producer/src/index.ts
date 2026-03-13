import type { ExportedHandler, Queue } from "@cloudflare/workers-types";

export interface EmailQueueMessage {
  url: string;
  name: string;
}

interface Env {
  EMAIL_QUEUE: Queue<EmailQueueMessage>;
}

function isValidUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    // eslint-disable-next-line no-new
    new URL(value);
    return true;
  } catch {
    return false;
  }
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

    console.log(`[Producer], request: ${request}`);
    console.log(`[Producer], request.body: ${await request.text()}`);
    console.log(`[Producer], request.json: ${await request.json()}`);

    let bodyJson: unknown;
    try {
      bodyJson = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ ok: false, error: "Invalid JSON body" }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const url = (bodyJson as any)?.url;
    const name = (bodyJson as any)?.name;

    console.log(`[Producer], url: ${url}, name: ${name}`);

    if (!isValidUrl(url)) {
      return new Response(
        JSON.stringify({ ok: false, error: "Invalid or missing url" }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    if (!isNonEmptyString(name)) {
      return new Response(
        JSON.stringify({ ok: false, error: "Invalid or missing name" }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const message: EmailQueueMessage = {
      url,
      name: name.trim(),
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
