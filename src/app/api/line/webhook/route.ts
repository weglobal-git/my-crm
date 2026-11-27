import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  extractSixDigitLinkCode,
  verifyLineWebhookSignature,
} from "@/lib/line/line-flex";
import {
  getLineConfig,
  getLineUserProfile,
  replyLineText,
} from "@/lib/line/line-messaging";

interface LineWebhookEvent {
  type: string;
  replyToken?: string;
  source?: {
    type?: string;
    userId?: string;
  };
  message?: {
    type?: string;
    text?: string;
  };
}

export async function GET() {
  return NextResponse.json({ ok: true, service: "SB CRM LINE Webhook" });
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-line-signature");
  const { channelSecret, appPublicUrl } = getLineConfig();

  if (!channelSecret) {
    console.error("[LINE-WEBHOOK] LINE_CHANNEL_SECRET is not configured");
    return NextResponse.json(
      { error: "LINE webhook is not configured" },
      { status: 500 }
    );
  }

  if (!verifyLineWebhookSignature(rawBody, signature, channelSecret)) {
    console.warn("[LINE-WEBHOOK] 401 Invalid x-line-signature");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let payload: { events?: LineWebhookEvent[] };
  try {
    payload = JSON.parse(rawBody || "{}") as { events?: LineWebhookEvent[] };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const events = Array.isArray(payload.events) ? payload.events : [];
  // LINE Developers Console "Verify" sends POST with empty events[] and expects HTTP 200
  if (events.length === 0) {
    return NextResponse.json({ ok: true });
  }

  for (const event of events) {
    try {
      const lineUserId = event.source?.userId;
      const replyToken = event.replyToken;

      if (event.type === "follow" && lineUserId) {
        if (replyToken) {
          await replyLineText(
            replyToken,
            `ยินดีต้อนรับสู่ SB CRM ครับ\n\nวิธีเชื่อมต่อเพื่อรับแจ้งเตือน Production Flow:\n1. เข้าหน้า Profile → Notifications ในระบบ CRM\n   ${appPublicUrl}/profile\n2. กดปุ่ม "สร้างรหัสเชื่อมต่อ 6 หลัก"\n3. ส่งรหัส 6 หลักนั้นมาในแชทนี้ได้เลยครับ`
          );
        }
        continue;
      }

      if (event.type === "unfollow" && lineUserId) {
        await prisma.user.updateMany({
          where: { lineUserId },
          data: {
            lineUserId: null,
            lineDisplayName: null,
          },
        });
        continue;
      }

      if (
        event.type === "message" &&
        event.message?.type === "text" &&
        lineUserId
      ) {
        const text = (event.message.text || "").trim();
        const code = extractSixDigitLinkCode(text);

        if (code) {
          const matchedUser = await prisma.user.findUnique({
            where: { lineLinkCode: code },
            select: {
              id: true,
              name: true,
              email: true,
              lineLinkCodeExpiresAt: true,
            },
          });

          if (
            !matchedUser ||
            !matchedUser.lineLinkCodeExpiresAt ||
            matchedUser.lineLinkCodeExpiresAt.getTime() < Date.now()
          ) {
            if (replyToken) {
              await replyLineText(
                replyToken,
                `รหัสเชื่อมต่อ "${code}" ไม่ถูกต้องหรือหมดอายุแล้วครับ\n\nกรุณากดสร้างรหัส 6 หลักใหม่ที่หน้า Profile → Notifications แล้วส่งเข้ามาอีกครั้งภายใน 10 นาที:\n${appPublicUrl}/profile`
              );
            }
            continue;
          }

          const profile = await getLineUserProfile(lineUserId);

          await prisma.$transaction(async (tx) => {
            // Release lineUserId if previously bound to another CRM account
            await tx.user.updateMany({
              where: {
                lineUserId,
                id: { not: matchedUser.id },
              },
              data: {
                lineUserId: null,
                lineDisplayName: null,
              },
            });

            await tx.user.update({
              where: { id: matchedUser.id },
              data: {
                lineUserId,
                lineDisplayName: profile.displayName || null,
                lineNotifyEnabled: true,
                lineLinkCode: null,
                lineLinkCodeExpiresAt: null,
              },
            });
          });

          if (replyToken) {
            await replyLineText(
              replyToken,
              `เชื่อมต่อบัญชี SB CRM สำเร็จแล้วครับ!\n\nบัญชี CRM: ${
                matchedUser.name || matchedUser.email || "User"
              }\n\nระบบจะส่งแจ้งเตือนความคืบหน้า Production Flow (เปิดใบจอง / ลงแผนผลิต / ยืนยันวันเข้าคลัง / รอบขอแก้ไข) ให้คุณทันทีผ่านช่องทางนี้ครับ`
            );
          }
          continue;
        }

        // Plain non-code text message (FREE Reply API)
        if (replyToken) {
          const linked = await prisma.user.findUnique({
            where: { lineUserId },
            select: { name: true },
          });
          if (linked) {
            await replyLineText(
              replyToken,
              `บัญชีของคุณ (${linked.name || "SB CRM User"}) เชื่อมต่ออยู่แล้วครับ\n\nเปิดดูงาน Pipeline ได้ที่:\n${appPublicUrl}/pipeline`
            );
          } else {
            await replyLineText(
              replyToken,
              `ยังไม่ได้เชื่อมต่อบัญชี SB CRM ครับ\n\nกรุณาไปที่หน้า Profile → Notifications เพื่อสร้างรหัสเชื่อมต่อ 6 หลัก แล้วส่งตัวเลข 6 หลักมาในแชทนี้:\n${appPublicUrl}/profile`
            );
          }
        }
      }
    } catch (err) {
      console.error("[LINE-WEBHOOK-EVENT-ERROR]", err);
    }
  }

  return NextResponse.json({ ok: true });
}
