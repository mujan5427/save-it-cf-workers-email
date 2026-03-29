import type { ExportedHandler, MessageBatch } from "@cloudflare/workers-types";

type EmailType = "first-bookmark" | "participant-notification-email";

export interface EmailQueueMessage {
  recipientsEmail: string;
  name: string;
  /** 未帶時視為 first-bookmark（相容舊 queue 訊息） */
  emailType?: EmailType;
}

interface Env {
  BACKEND_URL: string;
  INTERNAL_SECRET: string;
  EMAIL_TEMPLATE_ID_FIRST_BOOKMARK: string;
  EMAIL_TEMPLATE_ID_PARTICIPANT_NOTIFICATION_EMAIL: string;
}

function templateIdForEmailType(env: Env, emailType: EmailType | undefined): string {
  if (emailType === "participant-notification-email") {
    return env.EMAIL_TEMPLATE_ID_PARTICIPANT_NOTIFICATION_EMAIL;
  }
  return env.EMAIL_TEMPLATE_ID_FIRST_BOOKMARK;
}

export default {
  async fetch(_request: Request, _env: Env): Promise<Response> {
    return new Response(
      JSON.stringify({
        ok: true,
        message: "Queue consumer only; send messages to the queue.",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  },

  async queue(batch: MessageBatch<EmailQueueMessage>, env: Env): Promise<void> {
    const base = env.BACKEND_URL.replace(/\/$/, "");
    const endpoint = `${base}/internal/email/send-template`;

    for (const message of batch.messages) {
      const body = message.body as EmailQueueMessage | null;
      const recipientsEmail = body?.recipientsEmail;
      const name = body?.name;

      console.log(`[Email Consumer] body: ${JSON.stringify(body)}`);
      console.log(`[Email Consumer] recipientsEmail: ${recipientsEmail}`);
      console.log(`[Email Consumer] name: ${name}`);

      if (typeof recipientsEmail !== "string" || typeof name !== "string") {
        console.warn("[Email Consumer] Invalid message body", body);
        message.ack();
        continue;
      }

      console.log("[Email Consumer] Processing message", {
        recipientsEmail,
        name,
      });

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-internal-secret": env.INTERNAL_SECRET,
          },
          body: JSON.stringify({
            toEmail: recipientsEmail,
            templateId: templateIdForEmailType(env, body?.emailType),
            dynamicTemplateData: {
              name,
            },
            fromEmail: "noreply@sys.vvee.it",
            fromName: "Save It",
          }),
        });

        if (res.ok) {
          console.log(
            "[Email Consumer] Email API success",
            res.status,
            await res.text().then((t) => t.slice(0, 200)),
          );
          message.ack();
          continue;
        }

        const text = await res.text().then((t) => t.slice(0, 500));
        console.error(
          "[Email Consumer] Email API failed",
          res.status,
          res.statusText,
          text,
        );

        if (res.status >= 500) {
          // 伺服器錯誤，允許重試
          message.retry();
        } else {
          // 4xx 或不可重試錯誤，避免死循環
          message.ack();
        }
      } catch (err) {
        console.error("[Email Consumer] Request error", err);
        // 網路或暫時性錯誤，讓 Queue 之後重試
        message.retry();
      }
    }
  },
} satisfies ExportedHandler<Env>;
