import 'server-only';

import prisma from '@/lib/prisma';
import {
  invalidateOpportunityReadAccess,
  invalidatePipelineRecipientCache,
  notifyPrivatePipelineUpdate,
  type PipelineActor,
} from '@/lib/pipeline-security';
import { dispatchDashboardInvalidation } from '@/lib/dashboard/dashboard-realtime-server';
import {
  formatBangkokDueDateDisplay,
  isDueDateFulfilled,
  parseDueDateString,
} from '@/lib/business-days';
import { pipelineCardSelect } from '@/lib/pipeline-card-dto';
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-client';
import { sendAccountGmailMessage } from '@/lib/gmail/account-gmail';
import { createAccountGmailDraft } from '@/lib/gmail/account-gmail-draft';
import type { GmailOutgoingAttachment } from '@/lib/gmail/gmail-mime-core';
import {
  buildAiVerifiedActivityContent,
  computeStepFeedbackScore,
  type AiAdvisorActionType,
} from '../types';
import { runOverviewBackgroundJob } from './advisor-ask';

/**
 * Executes a single Advisor-drafted action ONLY after explicit human Approve.
 */
export async function executeDealAiAdvisorActionForActor(
  actor: PipelineActor,
  input: {
    dealId: string;
    actionType: AiAdvisorActionType;
    draftText: string;
    originalDraftText?: string;
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
    emailTo?: string | null;
    emailCc?: string | null;
    emailBcc?: string | null;
    emailSubject?: string | null;
    emailMailboxSlot?: 'primary' | 'secondary' | null;
    emailSenderMode?: 'team' | 'personal' | null;
    emailThreadId?: string | null;
    emailInReplyTo?: string | null;
    emailReferences?: string | null;
    signatureHtml?: string | null;
    signatureText?: string | null;
    attachments?: GmailOutgoingAttachment[] | null;
    saveAsGmailDraft?: boolean;
    grade?: 'PROGRESS_27H' | 'OUTREACH_27H';
    dueDateIso?: string | null;
    dueDateReason?: string | null;
  }
): Promise<{
  success: boolean;
  deliveryNote?: string;
  createdActivityLog?: unknown;
  createdNote?: unknown;
  updatedDeal?: unknown;
  error?: string;
}> {
  const cleanText = (input.draftText || '').trim();
  if (!cleanText) {
    return { success: false, error: 'Draft text cannot be empty.' };
  }

  const deal = await prisma.opportunity.findUnique({
    where: { id: input.dealId },
    select: {
      id: true,
      topic: true,
      ownerId: true,
      companyId: true,
      dueDate: true,
      owner: { select: { id: true, isAiSystemUser: true } },
    },
  });
  if (!deal) return { success: false, error: 'Deal not found.' };

  let createdActivityLog: unknown = null;
  let createdNote: unknown = null;
  let boardDealChanged = false;
  let deliveryNote = 'Completed';

  if (deal.owner?.isAiSystemUser) {
    const claimRes = await prisma.opportunity.updateMany({
      where: { id: deal.id, ownerId: deal.ownerId },
      data: { ownerId: actor.id, aiInboxDepartmentId: null },
    });
    if (claimRes.count > 0) {
      boardDealChanged = true;
      await prisma.activityLog.create({
        data: {
          opportunityId: deal.id,
          userId: actor.id,
          type: 'SYSTEM_UPDATE',
          content: `Ownership claimed from AI Agent by ${actor.name || 'User'}`,
        },
      });
      invalidateOpportunityReadAccess(deal.id);
      invalidatePipelineRecipientCache(deal.id);
    }
  }

  if (input.actionType === 'LOG_ACTIVITY') {
    const content = buildAiVerifiedActivityContent({
      summaryText: cleanText,
      grade: input.grade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H',
      sourceTag: 'ADVISOR',
    });
    const log = await prisma.activityLog.create({
      data: {
        opportunityId: deal.id,
        userId: actor.id,
        type: 'COMMENT',
        content,
      },
      include: { user: true },
    });
    createdActivityLog = { ...log, replies: [] };
    if (deal.dueDate && isDueDateFulfilled(deal.dueDate, log.createdAt)) {
      await prisma.opportunity.updateMany({
        where: { id: deal.id, dueDate: deal.dueDate },
        data: { dueDate: null },
      });
      boardDealChanged = true;
    }
    deliveryNote = 'Posted to Activity';
  } else if (input.actionType === 'CREATE_TODO') {
    const note = await prisma.note.create({
      data: {
        opportunityId: deal.id,
        authorId: actor.id,
        content: cleanText,
        isPinned: false,
        isCompleted: false,
      },
    });
    createdNote = note;
    deliveryNote = 'Saved to To-Do';
  } else if (input.actionType === 'SET_DUE_DATE') {
    const parsedDate = parseDueDateString((input.dueDateIso || '').trim());
    if (!parsedDate) {
      return { success: false, error: 'Invalid future due date.' };
    }
    await prisma.opportunity.update({
      where: { id: deal.id },
      data: { dueDate: parsedDate },
    });
    const formattedDisplay = formatBangkokDueDateDisplay(parsedDate);
    const dueLog = await prisma.activityLog.create({
      data: {
        opportunityId: deal.id,
        userId: actor.id,
        type: 'COMMENT',
        content: `[DUE DATE: ${formattedDisplay}]\nReason: [PROGRESS_VERIFIED] ${(
          input.dueDateReason || cleanText
        ).trim()}`,
      },
      include: { user: true },
    });
    createdActivityLog = { ...dueLog, replies: [] };
    boardDealChanged = true;
    deliveryNote = `Due date set to ${formattedDisplay}`;
  } else if (input.actionType === 'SEND_EXTERNAL_REPLY') {
    if (input.channel === 'EMAIL') {
      const toAddr = (input.emailTo || '').trim();
      const subjectLine = (input.emailSubject || `Re: ${deal.topic}`).trim();
      if (!toAddr) {
        return { success: false, error: 'Recipient email (To) is required for Gmail.' };
      }
      const slot = input.emailMailboxSlot === 'secondary' ? 'secondary' : 'primary';
      if (input.saveAsGmailDraft) {
        const draft = await createAccountGmailDraft({
          senderUserId: actor.id,
          senderMode: input.emailSenderMode ?? null,
          mailboxSlot: slot,
          to: toAddr,
          cc: input.emailCc?.trim() || null,
          bcc: input.emailBcc?.trim() || null,
          subject: subjectLine,
          body: cleanText,
          signatureHtml: input.signatureHtml ?? null,
          signatureText: input.signatureText ?? null,
          attachments: input.attachments ?? null,
          threadId: input.emailThreadId || null,
          inReplyTo: input.emailInReplyTo || null,
          references: input.emailReferences || null,
        });
        deliveryNote = draft.savedToGmail
          ? `Saved to Gmail Drafts (${draft.fromEmail})`
          : draft.scopeMissing
          ? 'Draft ready in CRM (reconnect Gmail once in Profile to sync to Gmail Drafts)'
          : draft.warning || 'Connect your @carebeau-enjoy.com Gmail in Profile → My Gmail to save drafts';
      } else {
        const sent = await sendAccountGmailMessage({
          senderUserId: actor.id,
          senderMode: input.emailSenderMode ?? null,
          mailboxSlot: slot,
          to: toAddr,
          cc: input.emailCc?.trim() || null,
          bcc: input.emailBcc?.trim() || null,
          subject: subjectLine,
          body: cleanText,
          signatureHtml: input.signatureHtml ?? null,
          signatureText: input.signatureText ?? null,
          attachments: input.attachments ?? null,
          threadId: input.emailThreadId || null,
          inReplyTo: input.emailInReplyTo || null,
          references: input.emailReferences || null,
        });
        deliveryNote = `Sent via Gmail (${sent.fromEmail})`;
      }
    } else {
      const threadScopeOr = [
        { pinnedOpportunityId: deal.id },
        ...(deal.companyId ? [{ companyId: deal.companyId }] : []),
      ];
      const targetThread = input.channel
        ? await prisma.channelThread.findFirst({
            where: {
              OR: threadScopeOr,
              platform: input.channel,
              status: 'ACTIVE',
            },
            orderBy: [{ lastMessageAt: 'desc' }],
            select: { id: true, platform: true, externalThreadId: true, phoneE164: true },
          })
        : await prisma.channelThread.findFirst({
            where: {
              OR: threadScopeOr,
              platform: { in: ['WHATSAPP_COEX', 'LINE_GROUP'] },
              status: 'ACTIVE',
            },
            orderBy: [{ lastMessageAt: 'desc' }],
            select: { id: true, platform: true, externalThreadId: true, phoneE164: true },
          });

      if (targetThread?.platform === 'LINE_GROUP' || input.channel === 'LINE_GROUP') {
        deliveryNote = 'Copied for LINE (read-only — paste in LINE app to save quota)';
      } else if (targetThread?.platform === 'WHATSAPP_COEX') {
        const targetPhone = targetThread.phoneE164 || targetThread.externalThreadId;
        const waRes = await sendWhatsAppTextMessage(targetPhone, cleanText);
        if (!waRes.ok) {
          return { success: false, error: waRes.error || 'Failed to send WhatsApp message.' };
        }
        const nowTs = new Date();
        await prisma.externalMessage.create({
          data: {
            threadId: targetThread.id,
            externalMessageId: waRes.messageId || `crm_adv_wa_${Date.now()}`,
            direction: 'OUTBOUND_CRM',
            senderType: 'STAFF',
            senderUserId: actor.id,
            senderDisplayName: actor.name || 'Sales',
            messageType: 'TEXT',
            textContent: cleanText,
            opportunityId: deal.id,
            batchStatus: 'PROCESSED',
            occurredAt: nowTs,
          },
        });
        await prisma.channelThread.update({
          where: { id: targetThread.id },
          data: { lastMessageAt: nowTs, lastStaffMessageAt: nowTs },
        });
        deliveryNote = 'Sent to WhatsApp';
      } else {
        deliveryNote = 'Confirmed — ready to copy & send';
      }
    }
  }

  const original = (input.originalDraftText || cleanText).trim();
  const wasEdited = Boolean(original && original !== cleanText);
  const payloadKey =
    input.actionType === 'SEND_EXTERNAL_REPLY'
      ? 'replyText'
      : input.actionType === 'LOG_ACTIVITY'
      ? 'summaryText'
      : input.actionType === 'SET_DUE_DATE'
      ? 'dueDateIso'
      : 'content';
  const proposedVal =
    input.actionType === 'SET_DUE_DATE' ? (input.dueDateIso || original) : original;
  const finalVal =
    input.actionType === 'SET_DUE_DATE' ? (input.dueDateIso || cleanText) : cleanText;

  await prisma.agentActionPlan
    .create({
      data: {
        opportunityId: deal.id,
        triggerSource: 'AI_ADVISOR_CHAT',
        summaryHeadline: `Advisor ${input.actionType}`,
        status: 'APPROVED',
        decidedById: actor.id,
        decidedAt: new Date(),
        steps: {
          create: [
            {
              stepOrder: 1,
              actionType: input.actionType,
              requiresHumanConfirm: true,
              title: `Advisor ${input.actionType}`,
              proposedPayloadJson: { [payloadKey]: proposedVal },
              finalPayloadJson: { [payloadKey]: finalVal },
              status: wasEdited ? 'EDITED_APPROVED' : 'APPROVED',
              feedbackScore: computeStepFeedbackScore(true, wasEdited),
            },
          ],
        },
      },
    })
    .catch((err) => console.warn('[AI-ADVISOR-TRACE-WARN]', err));

  const aiCleared = await prisma.opportunity
    .updateMany({
      where: { id: deal.id, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    })
    .then((r) => r.count > 0)
    .catch(() => false);

  const updatedDeal = boardDealChanged
    ? await prisma.opportunity.findUnique({
        where: { id: deal.id },
        select: pipelineCardSelect,
      })
    : undefined;

  runOverviewBackgroundJob(async () => {
    try {
      if (aiCleared) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'AI_ACTION_PLAN_UPDATED',
          dealId: deal.id,
          hasPendingAiPlan: false,
          actorId: actor.id,
        }).catch(() => {});
      }
      if (createdActivityLog) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'ACTIVITY_ADDED',
          dealId: deal.id,
          activityLog: createdActivityLog,
        });
      }
      if (createdNote) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'NOTE_ADDED',
          dealId: deal.id,
          note: createdNote,
        });
      }
      if (updatedDeal) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'OPPORTUNITY_UPDATED',
          deal: updatedDeal,
          dealId: deal.id,
          revision: updatedDeal.updatedAt ? new Date(updatedDeal.updatedAt).getTime() : Date.now(),
        });
      }
      if (input.actionType === 'LOG_ACTIVITY') {
        void dispatchDashboardInvalidation({ resources: ['leaderboard'] }).catch(() => {});
      }
    } catch (err) {
      console.error('[AI-ADVISOR-PUSHER-ERROR]', err);
    }
  });

  return {
    success: true,
    deliveryNote,
    createdActivityLog,
    createdNote,
    updatedDeal,
  };
}

export async function markDealAiHandledForActor(
  actor: PipelineActor,
  dealId: string
): Promise<{ success: boolean; error?: string }> {
  const deal = await prisma.opportunity.findUnique({
    where: { id: dealId },
    select: { id: true },
  });
  if (!deal) return { success: false, error: 'Deal not found.' };

  const boundThreads = await prisma.channelThread.findMany({
    where: { pinnedOpportunityId: dealId, status: 'ACTIVE' },
    select: { id: true },
  });
  const boundThreadIds = boundThreads.map((t) => t.id);

  await prisma.$transaction(async (tx) => {
    await tx.opportunity.updateMany({
      where: { id: dealId, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    });

    await tx.externalMessage.updateMany({
      where: {
        batchStatus: 'PENDING',
        ...(boundThreadIds.length > 0
          ? { OR: [{ opportunityId: dealId }, { threadId: { in: boundThreadIds } }] }
          : { opportunityId: dealId }),
      },
      data: { batchStatus: 'PROCESSED', opportunityId: dealId },
    });
  });

  runOverviewBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(dealId, {
      action: 'AI_ACTION_PLAN_UPDATED',
      dealId,
      hasPendingAiPlan: false,
      actorId: actor.id,
    }).catch(() => {});
  });

  return { success: true };
}
