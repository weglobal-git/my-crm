import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import {
  invalidateOpportunityReadAccess,
  invalidatePipelineRecipientCache,
  notifyPrivatePipelineUpdate,
  type PipelineActor,
} from '@/lib/pipeline-security';
import { dispatchDashboardInvalidation } from '@/lib/dashboard/dashboard-realtime-server';
import { pipelineCardSelect } from '@/lib/pipeline-card-dto';
import {
  formatBangkokDueDateDisplay,
  isDueDateFulfilled,
  parseDueDateString,
} from '@/lib/business-days';
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-client';
import { createAccountGmailDraft } from '@/lib/gmail/account-gmail-draft';
import {
  buildAiVerifiedActivityContent,
  computeStepFeedbackScore,
  type AgentStepDecisionInput,
  type AiActionPlanStatus,
  type AiActionStepType,
} from './types';
import { parseJsonObject, runBackgroundJob } from './plan-serialization';
import { recordStepLearningFeedback } from './learning-rules';

/**
 * Approves selected steps of a PENDING AgentActionPlan atomically:
 * - Optimistic status lock (PENDING -> EXECUTING) prevents double execution
 * - Auto-Claims deal from AI Agent virtual owner if currently unclaimed
 * - Executes each approved internal step & records verified external reply confirmation
 * - Records implicit self-learning scores (+2 / +1 diff / -2)
 */
export async function approveAiActionPlanForActor(
  actor: PipelineActor,
  input: {
    planId: string;
    decisions: AgentStepDecisionInput[];
  }
): Promise<{
  success: boolean;
  claimedFromAi?: boolean;
  approvedCount?: number;
  skippedCount?: number;
  createdActivityLog?: unknown;
  updatedDeal?: unknown;
  error?: string;
}> {
  const existingPlan = await prisma.agentActionPlan.findUnique({
    where: { id: input.planId },
    include: {
      steps: { orderBy: { stepOrder: 'asc' } },
      opportunity: {
        select: {
          id: true,
          topic: true,
          ownerId: true,
          companyId: true,
          dueDate: true,
          pipelineStageId: true,
          aiInboxDepartmentId: true,
          owner: { select: { id: true, name: true, isAiSystemUser: true } },
        },
      },
    },
  });

  if (!existingPlan) {
    return { success: false, error: 'ไม่พบแผนงาน AI นี้' };
  }

  // Atomic idempotency claim lock: PENDING -> EXECUTING
  const lockRes = await prisma.agentActionPlan.updateMany({
    where: { id: input.planId, status: 'PENDING' },
    data: { status: 'EXECUTING' },
  });
  if (lockRes.count === 0) {
    return { success: false, error: 'แผนงานนี้ถูกดำเนินการไปแล้วโดยผู้ใช้งานอื่น' };
  }

  const deal = existingPlan.opportunity;
  const dealId = deal.id;
  const decisionByStepId = new Map(input.decisions.map((d) => [d.stepId, d]));
  const primaryDeptId = actor.departmentIds?.[0] ?? deal.aiInboxDepartmentId ?? null;

  let claimedFromAi = false;
  let approvedCount = 0;
  let skippedCount = 0;
  let createdActivityLog: unknown = null;
  let createdNote: unknown = null;
  let boardDealChanged = false;

  try {
    // 1. Auto-claim if card is currently held by virtual AI Agent owner
    if (deal.owner?.isAiSystemUser) {
      const claimRes = await prisma.opportunity.updateMany({
        where: { id: dealId, ownerId: deal.ownerId },
        data: { ownerId: actor.id, aiInboxDepartmentId: null },
      });
      if (claimRes.count > 0) {
        claimedFromAi = true;
        boardDealChanged = true;
        await prisma.activityLog.create({
          data: {
            opportunityId: dealId,
            userId: actor.id,
            type: 'SYSTEM_UPDATE',
            content: `Ownership claimed from AI Agent by ${actor.name || 'User'}`,
          },
        });
        invalidateOpportunityReadAccess(dealId);
        invalidatePipelineRecipientCache(dealId);
      }
    }

    // 2. Execute each step in stepOrder
    for (const step of existingPlan.steps) {
      // Never re-execute or overwrite steps already auto-executed in Tier 1
      if (step.status !== 'PENDING') {
        if (step.status === 'APPROVED' || step.status === 'EDITED_APPROVED') {
          approvedCount += 1;
        }
        continue;
      }

      const decision = decisionByStepId.get(step.id);
      const isApproved = decision ? decision.approved : false;
      const proposed = parseJsonObject(step.proposedPayloadJson);
      const edited = decision?.editedPayload ? parseJsonObject(decision.editedPayload) : null;
      const wasEdited = Boolean(
        isApproved && edited && JSON.stringify(edited) !== JSON.stringify(proposed)
      );
      const finalPayload = isApproved ? (edited ?? proposed) : null;
      const score = computeStepFeedbackScore(isApproved, wasEdited);

      if (!isApproved) {
        skippedCount += 1;
        await prisma.agentActionStep.update({
          where: { id: step.id },
          data: {
            status: 'SKIPPED',
            feedbackScore: score,
          },
        });
        await recordStepLearningFeedback({
          companyId: deal.companyId,
          departmentId: primaryDeptId,
          actorId: actor.id,
          actionType: step.actionType as AiActionStepType,
          proposedPayload: proposed,
          finalPayload: null,
          approved: false,
          wasEdited: false,
          appliedRuleIds: step.appliedRuleIds || [],
        });
        continue;
      }

      let executedResult: Record<string, unknown> = { ok: true };
      let stepError: string | null = null;

      try {
        switch (step.actionType) {
          case 'LOG_ACTIVITY': {
            const summaryText = String(finalPayload?.summaryText || '').trim();
            const grade =
              finalPayload?.grade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H';
            const sourceTag =
              typeof finalPayload?.sourceChannel === 'string'
                ? finalPayload.sourceChannel
                : existingPlan.triggerSource;
            if (summaryText) {
              const content = buildAiVerifiedActivityContent({
                summaryText,
                grade,
                sourceTag,
              });
              const log = await prisma.activityLog.create({
                data: {
                  opportunityId: dealId,
                  userId: actor.id,
                  type: 'COMMENT',
                  content,
                },
                include: { user: true },
              });
              createdActivityLog = { ...log, replies: [] };
              if (deal.dueDate && isDueDateFulfilled(deal.dueDate, log.createdAt)) {
                await prisma.opportunity.updateMany({
                  where: { id: dealId, dueDate: deal.dueDate },
                  data: { dueDate: null },
                });
                boardDealChanged = true;
              }
              executedResult = { activityLogId: log.id, grade };
            }
            break;
          }

          case 'SET_DUE_DATE': {
            const rawDate = String(finalPayload?.dueDateIso || '').trim();
            const reason = String(finalPayload?.reason || 'AI Approved Due Date').trim();
            const parsedDate = parseDueDateString(rawDate);
            if (parsedDate) {
              await prisma.opportunity.update({
                where: { id: dealId },
                data: { dueDate: parsedDate },
              });
              const formattedDisplay = formatBangkokDueDateDisplay(parsedDate);
              const dueLog = await prisma.activityLog.create({
                data: {
                  opportunityId: dealId,
                  userId: actor.id,
                  type: 'COMMENT',
                  content: `[DUE DATE: ${formattedDisplay}]\nReason: [PROGRESS_VERIFIED] ${reason}`,
                },
                include: { user: true },
              });
              if (!createdActivityLog) {
                createdActivityLog = { ...dueLog, replies: [] };
              }
              boardDealChanged = true;
              executedResult = { dueDate: parsedDate.toISOString(), dueLogId: dueLog.id };
            }
            break;
          }

          case 'CREATE_TODO': {
            const todoText = String(finalPayload?.content || '').trim();
            if (todoText) {
              const note = await prisma.note.create({
                data: {
                  opportunityId: dealId,
                  authorId: actor.id,
                  content: todoText,
                  isPinned: Boolean(finalPayload?.isPinned),
                  isCompleted: false,
                },
              });
              createdNote = note;
              executedResult = { noteId: note.id };
            }
            break;
          }

          case 'MOVE_STAGE': {
            const targetStageId = String(finalPayload?.targetStageId || '').trim();
            if (targetStageId) {
              const stageExists = await prisma.pipelineStage.findUnique({
                where: { id: targetStageId },
                select: { id: true, name: true },
              });
              if (stageExists) {
                await prisma.opportunity.update({
                  where: { id: dealId },
                  data: { pipelineStageId: stageExists.id },
                });
                await prisma.activityLog.create({
                  data: {
                    opportunityId: dealId,
                    userId: actor.id,
                    type: 'SYSTEM_UPDATE',
                    content: `Stage moved to "${stageExists.name}" (AI Plan approved by ${actor.name || 'User'})`,
                  },
                });
                boardDealChanged = true;
                executedResult = { stageId: stageExists.id, stageName: stageExists.name };
              }
            }
            break;
          }

          case 'DRAFT_QUOTATION': {
            const rawOrderText = String(finalPayload?.rawOrderText || '').trim();
            if (rawOrderText) {
              const note = await prisma.note.create({
                data: {
                  opportunityId: dealId,
                  authorId: actor.id,
                  content: `[AI Quote Order Draft]\n${rawOrderText}`,
                  isPinned: true,
                  isCompleted: false,
                },
              });
              if (!createdNote) createdNote = note;
              executedResult = { draftNoteId: note.id };
            }
            break;
          }

          case 'SEND_EXTERNAL_REPLY': {
            const replyText = String(finalPayload?.replyText || '').trim();
            const channel = String(finalPayload?.channel || 'LINE_GROUP');
            let deliveryStatus = 'CONFIRMED_COPY_READY';
            let deliveryError: string | undefined;
            let draftMeta: Record<string, unknown> = {};

            if (replyText && (channel === 'EMAIL_DRAFT' || channel === 'EMAIL')) {
              const toAddr = String(finalPayload?.to || '').trim();
              const subjectLine = String(finalPayload?.subject || `Follow up: ${deal.topic}`).trim();
              const slot = finalPayload?.mailboxSlot === 'secondary' ? 'secondary' : 'primary';
              if (toAddr) {
                const draftRes = await createAccountGmailDraft({
                  senderUserId: actor.id,
                  mailboxSlot: slot,
                  to: toAddr,
                  cc: typeof finalPayload?.cc === 'string' ? finalPayload.cc : null,
                  subject: subjectLine,
                  body: replyText,
                  threadId: typeof finalPayload?.threadId === 'string' ? finalPayload.threadId : null,
                });
                deliveryStatus = draftRes.savedToGmail
                  ? 'SAVED_TO_GMAIL_DRAFTS'
                  : draftRes.scopeMissing
                  ? 'CRM_DRAFT_READY_SCOPE_NEEDED'
                  : 'CRM_DRAFT_READY_NOT_CONNECTED';
                if (draftRes.warning) deliveryError = draftRes.warning;
                draftMeta = {
                  gmailDraftId: draftRes.draftId,
                  fromEmail: draftRes.fromEmail,
                  to: draftRes.to,
                  subject: draftRes.subject,
                };
              } else {
                deliveryStatus = 'CONFIRMED_COPY_READY';
                deliveryError = 'Missing recipient email address for Gmail Draft.';
              }
            } else if (replyText) {
              const targetThread = existingPlan.threadId
                ? await prisma.channelThread.findUnique({
                    where: { id: existingPlan.threadId },
                    select: { id: true, platform: true, externalThreadId: true, phoneE164: true, status: true },
                  })
                : await prisma.channelThread.findFirst({
                    where: {
                      pinnedOpportunityId: dealId,
                      platform: channel === 'WHATSAPP_COEX' ? 'WHATSAPP_COEX' : 'LINE_GROUP',
                      status: 'ACTIVE',
                    },
                    select: { id: true, platform: true, externalThreadId: true, phoneE164: true, status: true },
                  });

              if (
                targetThread &&
                targetThread.status === 'ACTIVE' &&
                targetThread.platform === 'LINE_GROUP'
              ) {
                deliveryStatus = 'READY_TO_COPY_LINE';
              } else if (targetThread && targetThread.platform === 'WHATSAPP_COEX') {
                const targetPhone = targetThread.phoneE164 || targetThread.externalThreadId;
                const waRes = await sendWhatsAppTextMessage(targetPhone, replyText);
                if (waRes.ok) {
                  deliveryStatus = 'SENT_VIA_WHATSAPP';
                  const nowTs = new Date();
                  await prisma.externalMessage.create({
                    data: {
                      threadId: targetThread.id,
                      externalMessageId: waRes.messageId || `crm_wa_${step.id}_${Date.now()}`,
                      direction: 'OUTBOUND_CRM',
                      senderType: 'STAFF',
                      senderUserId: actor.id,
                      senderDisplayName: actor.name || 'Sales',
                      messageType: 'TEXT',
                      textContent: replyText,
                      opportunityId: dealId,
                      batchStatus: 'PROCESSED',
                      occurredAt: nowTs,
                    },
                  });
                  await prisma.channelThread.update({
                    where: { id: targetThread.id },
                    data: { lastMessageAt: nowTs, lastStaffMessageAt: nowTs },
                  });
                } else {
                  deliveryStatus = 'CONFIRMED_COPY_READY';
                  deliveryError = waRes.error;
                }
              }
            }

            executedResult = {
              deliveryStatus,
              ...(deliveryError ? { deliveryError } : {}),
              ...draftMeta,
              channel,
              replyText,
              confirmedById: actor.id,
              confirmedAt: new Date().toISOString(),
            };
            break;
          }

          default:
            break;
        }
      } catch (stepErr) {
        stepError = stepErr instanceof Error ? stepErr.message : 'Step execution failed';
      }

      approvedCount += 1;
      await prisma.agentActionStep.update({
        where: { id: step.id },
        data: {
          status: stepError ? 'FAILED' : wasEdited ? 'EDITED_APPROVED' : 'APPROVED',
          finalPayloadJson: finalPayload as unknown as Prisma.InputJsonValue,
          feedbackScore: score,
          executedResultJson: executedResult as unknown as Prisma.InputJsonValue,
          errorMessage: stepError,
        },
      });

      await recordStepLearningFeedback({
        companyId: deal.companyId,
        departmentId: primaryDeptId,
        actorId: actor.id,
        actionType: step.actionType as AiActionStepType,
        proposedPayload: proposed,
        finalPayload,
        approved: true,
        wasEdited,
        appliedRuleIds: step.appliedRuleIds || [],
      });
    }

    const finalPlanStatus: AiActionPlanStatus =
      approvedCount === 0
        ? 'CANCELLED'
        : skippedCount > 0
        ? 'PARTIALLY_APPROVED'
        : 'APPROVED';

    await prisma.agentActionPlan.update({
      where: { id: input.planId },
      data: {
        status: finalPlanStatus,
        decidedById: actor.id,
        decidedAt: new Date(),
      },
    });

    const remainingPending = await prisma.agentActionPlan.count({
      where: { opportunityId: dealId, status: 'PENDING' },
    });

    const updatedDeal = await prisma.opportunity.update({
      where: { id: dealId },
      data: { hasPendingAiPlan: remainingPending > 0 },
      select: pipelineCardSelect,
    });

    runBackgroundJob(async () => {
      try {
        await notifyPrivatePipelineUpdate(dealId, {
          action: 'AI_ACTION_PLAN_UPDATED',
          dealId,
          hasPendingAiPlan: remainingPending > 0,
          plan: null,
          actorId: actor.id,
        });
        if (createdActivityLog) {
          await notifyPrivatePipelineUpdate(dealId, {
            action: 'ACTIVITY_ADDED',
            dealId,
            activityLog: createdActivityLog,
          });
        }
        if (createdNote) {
          await notifyPrivatePipelineUpdate(dealId, {
            action: 'NOTE_ADDED',
            dealId,
            note: createdNote,
          });
        }
        if (boardDealChanged || remainingPending === 0) {
          await notifyPrivatePipelineUpdate(dealId, {
            action: 'OPPORTUNITY_UPDATED',
            deal: updatedDeal,
            dealId,
            revision: updatedDeal.updatedAt ? new Date(updatedDeal.updatedAt).getTime() : Date.now(),
          });
        }
        void dispatchDashboardInvalidation({ resources: ['leaderboard'] }).catch(() => {});
      } catch (err) {
        console.error('[AI-AGENT-APPROVE-PUSHER-ERROR]', err);
      }
    });

    return {
      success: true,
      claimedFromAi,
      approvedCount,
      skippedCount,
      createdActivityLog,
      updatedDeal,
    };
  } catch (err) {
    await prisma.agentActionPlan
      .updateMany({
        where: { id: input.planId, status: 'EXECUTING' },
        data: { status: 'PENDING' },
      })
      .catch(() => {});
    const msg = err instanceof Error ? err.message : 'Failed to execute AI Action Plan';
    return { success: false, error: msg };
  }
}
