import 'server-only';

import prisma from '@/lib/prisma';
import { getLineConfig, multicastLineFlex } from '@/lib/line/line-messaging';
import { buildAiActionPlanFlexMessage } from '@/lib/line/line-flex';
import type { AgentActionPlanDTO } from './types';

/**
 * Sends a Mobile 1-Click Approve Flex Card via LINE OA (@694nilze) to the deal's linked owner
 * (or linked members of aiInboxDepartmentId when the card is an unclaimed AI Agent lead).
 */
export async function dispatchMobileLineOneClickApproval(params: {
  dealId: string;
  dealTopic: string;
  companyName: string | null;
  ownerId: string;
  isUnclaimedAiLead: boolean;
  plan: AgentActionPlanDTO;
  channelLabel: string;
}) {
  try {
    let lineUserIds: string[] = [];

    if (params.isUnclaimedAiLead) {
      const opp = await prisma.opportunity.findUnique({
        where: { id: params.dealId },
        select: { aiInboxDepartmentId: true },
      });
      if (opp?.aiInboxDepartmentId) {
        const deptUsers = await prisma.user.findMany({
          where: {
            lineUserId: { not: null },
            lineNotifyEnabled: true,
            isAiSystemUser: false,
            departments: { some: { id: opp.aiInboxDepartmentId } },
          },
          select: { lineUserId: true },
          take: 15,
        });
        lineUserIds = deptUsers
          .map((u) => u.lineUserId)
          .filter((id): id is string => Boolean(id));
      }
    } else {
      const owner = await prisma.user.findUnique({
        where: { id: params.ownerId },
        select: { lineUserId: true, lineNotifyEnabled: true },
      });
      if (owner?.lineUserId && owner.lineNotifyEnabled) {
        lineUserIds = [owner.lineUserId];
      }
    }

    if (lineUserIds.length === 0) return;

    const { appPublicUrl } = getLineConfig();
    const stepPreviews = params.plan.steps.map((s) => {
      const p = s.proposedPayload;
      if (s.actionType === 'SEND_EXTERNAL_REPLY') {
        const ch = p.channel === 'WHATSAPP_COEX' ? 'WhatsApp' : 'LINE กลุ่ม';
        return { label: ch, text: `ตอบลูกค้าว่า "${String(p.replyText || '')}"` };
      }
      if (s.actionType === 'LOG_ACTIVITY') {
        return { label: 'Activity', text: String(p.summaryText || '') };
      }
      if (s.actionType === 'SET_DUE_DATE') {
        return { label: 'Due Date', text: `${String(p.dueDateIso || '')} (${String(p.reason || '')})` };
      }
      if (s.actionType === 'DRAFT_QUOTATION') {
        return { label: 'Quotation', text: String(p.rawOrderText || '') };
      }
      if (s.actionType === 'MOVE_STAGE') {
        return { label: 'Stage', text: `ย้ายไป ${String(p.targetStageName || '')}` };
      }
      return { label: 'To-Do', text: String(p.content || s.title) };
    });

    const latestPreview =
      params.plan.sourcePreviews.length > 0
        ? params.plan.sourcePreviews[params.plan.sourcePreviews.length - 1].text
        : null;

    const flex = buildAiActionPlanFlexMessage({
      planId: params.plan.id,
      opportunityId: params.dealId,
      dealTopic: params.dealTopic,
      companyName: params.companyName,
      channelLabel: params.channelLabel,
      headline: params.plan.summaryHeadline,
      customerPreview: latestPreview,
      stepPreviews,
      isUnclaimedAiLead: params.isUnclaimedAiLead,
      appBaseUrl: appPublicUrl,
    });

    await multicastLineFlex(lineUserIds, flex.altText, flex.contents);
  } catch (err) {
    console.error('[AI-AGENT-LINE-FLEX-ERROR]', err);
  }
}
