import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { v2 as cloudinary } from "cloudinary";
import { getDriveService } from "@/lib/google";
import { readGoogleDriveRefreshToken } from "@/lib/google-drive-token";
import { requireOpportunityAccess } from "@/lib/pipeline-security";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string, attachmentId: string }> }) {
  try {
    const { id: opportunityId, attachmentId } = await params;
    const { actor } = await requireOpportunityAccess(opportunityId, { capability: 'deal:interact' });

    const attachment = await prisma.attachment.findUnique({
      where: { id: attachmentId, opportunityId }
    });

    if (!attachment) {
      return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
    }

    await requireAnyMenuPermission(actor.id, actor.role, [
      attachment.scope === 'TEAM_CHAT' ? 'pipeline.teamChat' : 'pipeline.activity',
    ]);
    if (
      actor.role !== 'ADMIN' &&
      attachment.uploaderId &&
      attachment.uploaderId !== actor.id
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Delete from Cloudinary if it exists there
    if (attachment.cloudinaryPublicId) {
      try {
        const primaryType = attachment.cloudinaryUrl?.includes("/raw/upload/") ? "raw" : "image";
        const destroyRes = await cloudinary.uploader.destroy(attachment.cloudinaryPublicId, {
          resource_type: primaryType,
          invalidate: true,
        });
        if (destroyRes?.result === "not found" && primaryType === "image") {
          await cloudinary.uploader.destroy(attachment.cloudinaryPublicId, {
            resource_type: "raw",
            invalidate: true,
          });
        }
      } catch (err) {
        console.error("Cloudinary delete error:", err);
      }
    }

    // Delete from Google Drive if archived
    if (attachment.googleDriveFileId) {
      try {
        const refreshToken = await readGoogleDriveRefreshToken();
        if (refreshToken) {
          const drive = getDriveService(refreshToken);
          await drive.files.delete({ fileId: attachment.googleDriveFileId });
        }
      } catch (err) {
        console.error("Google Drive delete error:", err);
      }
    }

    // Delete from database
    await prisma.attachment.delete({
      where: { id: attachmentId }
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("Failed to delete attachment:", error);
    const message = error instanceof Error ? error.message : "Failed to delete attachment";
    const status = message === "Unauthorized" ? 401 : message === "Forbidden" ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
