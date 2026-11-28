import { after, NextRequest, NextResponse } from "next/server";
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
import {
  processLineGroupJoin,
  processLineGroupLeave,
  processLineGroupMessage,
  processLinePlanPostback,
  processLineStaffCopilotMessage,
  type IncomingLineWebhookEvent,
} from "@/lib/ai-agent/line-ingestion";

export async function GET() {
  return NextResponse.json({ ok: true, service: "SB CRM LINE Webhook (Dual-Mode)" });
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

  let payload: { events?: IncomingLineWebhookEvent[] };
  try {
    payload = JSON.parse(rawBody || "{}") as { events?: IncomingLineWebhookEvent[] };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const events = Array.isArray(payload.events) ? payload.events : [];
  // LINE Developers Console "Verify" sends POST with empty events[] and expects HTTP 200
  if (events.length === 0) {
    return NextResponse.json({ ok: true });
  }

  const backgroundTasks: Array<() => Promise<void>> = [];

  for (const event of events) {
    try {
      const sourceType = event.source?.type;
      const lineUserId = event.source?.userId;
      const groupId = event.source?.groupId || event.source?.roomId;
      const replyToken = event.replyToken;

      // =====================================================================
      // MODE 1: LINE GROUP / ROOM SILENT OBSERVER (NEVER auto-reply to group)
      // =====================================================================
      if (sourceType === "group" || sourceType === "room") {
        if (event.type === "join" && groupId) {
          backgroundTasks.push(() => processLineGroupJoin(groupId));
          continue;
        }
        if (event.type === "leave" && groupId) {
          backgroundTasks.push(() => processLineGroupLeave(groupId));
          continue;
        }
        if (event.type === "message" && groupId) {
          backgroundTasks.push(() => processLineGroupMessage(event));
          continue;
        }
        continue;
      }

      // =====================================================================
      // MODE 2: 1:1 USER CHAT (Account Linking + Staff AI Copilot)
      // =====================================================================
      if (event.type === "follow" && lineUserId) {
        if (replyToken) {
          await replyLineText(
            replyToken,
            `ยินดีต้อนรับสู่ SB CRM ครับ\n\nวิธีเชื่อมต่อเพื่อรับแจ้งเตือนและใช้งาน AI Agent:\n1. เข้าหน้า Profile → Notifications ในระบบ CRM\n   ${appPublicUrl}/profile\n2. กดปุ่ม "สร้างรหัสเชื่อมต่อ 6 หลัก"\n3. ส่งรหัส 6 หลักนั้นมาในแชทนี้ได้เลยครับ`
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

      if (event.type === "postback" && lineUserId && event.postback?.data) {
        const linkedStaff = await prisma.user.findUnique({
          where: { lineUserId },
          select: {
            id: true,
            name: true,
            role: true,
            lineUserId: true,
            departments: { select: { id: true, name: true } },
          },
        });
        if (linkedStaff && linkedStaff.lineUserId) {
          const staffSnapshot = {
            ...linkedStaff,
            lineUserId: linkedStaff.lineUserId,
          };
          backgroundTasks.push(() =>
            processLinePlanPostback(event, staffSnapshot)
          );
        } else if (replyToken) {
          await replyLineText(
            replyToken,
            `กรุณาเชื่อมต่อบัญชี SB CRM ที่หน้า Profile ก่อนกดอนุมัติครับ:\n${appPublicUrl}/profile`
          );
        }
        continue;
      }

      if (event.type === "message" && lineUserId) {
        // 1. Always check 6-digit account linking code first (text messages)
        if (event.message?.type === "text") {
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
                }\n\nนอกจากแจ้งเตือน Production Flow แล้ว คุณสามารถส่งข้อความหรือภาพแคปแชทมาในแชทนี้เพื่อให้ AI Agent อัปเดตการ์ดงานใน Pipeline และกดอนุมัติแผนงานใน 1 คลิกได้ทันทีครับ`
              );
            }
            continue;
          }
        }

        // 2. Check if sender is a linked CRM staff -> Staff AI Copilot (text / audio / image)
        const linkedStaff = await prisma.user.findUnique({
          where: { lineUserId },
          select: {
            id: true,
            name: true,
            role: true,
            lineUserId: true,
            departments: { select: { id: true, name: true } },
          },
        });

        if (linkedStaff && linkedStaff.lineUserId) {
          const msgType = event.message?.type;
          // Text & image only (voice notes disabled per user preference)
          if (msgType === "text" || msgType === "image") {
            const staffSnapshot = {
              ...linkedStaff,
              lineUserId: linkedStaff.lineUserId,
            };
            backgroundTasks.push(() =>
              processLineStaffCopilotMessage(event, staffSnapshot)
            );
          }
          continue;
        }

        // Unlinked 1:1 user: guide to link account (FREE Reply API)
        if (replyToken && event.message?.type === "text") {
          await replyLineText(
            replyToken,
            `ยังไม่ได้เชื่อมต่อบัญชี SB CRM ครับ\n\nกรุณาไปที่หน้า Profile → Notifications เพื่อสร้างรหัสเชื่อมต่อ 6 หลัก แล้วส่งตัวเลข 6 หลักมาในแชทนี้:\n${appPublicUrl}/profile`
          );
        }
      }
    } catch (err) {
      console.error("[LINE-WEBHOOK-EVENT-ERROR]", err);
    }
  }

  // Execute heavy Gemini / LINE media / debounced batch tasks after returning HTTP 200
  if (backgroundTasks.length > 0) {
    after(async () => {
      await Promise.allSettled(
        backgroundTasks.map((fn) =>
          fn().catch((err) => {
            console.error("[LINE-WEBHOOK-AFTER-ERROR]", err);
          })
        )
      );
    });
  }

  return NextResponse.json({ ok: true });
}
