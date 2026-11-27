import { NextResponse } from "next/server";
import { AttachmentScope } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireOpportunityAccess } from "@/lib/pipeline-security";
import { hasAnyMenuPermission, requireAnyMenuPermission } from "@/lib/access/menu-guard";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: opportunityId } = await params;
    const { actor } = await requireOpportunityAccess(opportunityId, { capability: 'deal:view' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.sharedMedia', 'pipeline.activity', 'pipeline.teamChat']);

    const [canSeeActivity, canSeeTeamChat] = await Promise.all([
      hasAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']),
      hasAnyMenuPermission(actor.id, actor.role, ['pipeline.teamChat']),
    ]);

    const allowedScopes: AttachmentScope[] = [];
    if (canSeeActivity) allowedScopes.push(AttachmentScope.ACTIVITY);
    if (canSeeTeamChat) allowedScopes.push(AttachmentScope.TEAM_CHAT);

    if (allowedScopes.length === 0) {
      return NextResponse.json({ success: true, attachments: [] });
    }

    const attachments = await prisma.attachment.findMany({
      where: {
        opportunityId,
        scope: { in: allowedScopes },
      },
      orderBy: { createdAt: 'desc' }
    });

    return NextResponse.json({ success: true, attachments });
  } catch (error: unknown) {
    console.error("Failed to fetch attachments:", error);
    const message = error instanceof Error ? error.message : "Failed to fetch attachments";
    const status = message === "Unauthorized" ? 401 : message === "Forbidden" ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
