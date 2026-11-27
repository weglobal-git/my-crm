import { NextResponse } from "next/server";
import { v2 as cloudinary } from "cloudinary";
import { AttachmentScope } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireOpportunityAccess } from "@/lib/pipeline-security";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { fileBase64, fileName, fileType, size, opportunityId, scope: rawScope } = body;

    if (!fileBase64 || !opportunityId) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const scope: AttachmentScope = rawScope === "TEAM_CHAT" ? AttachmentScope.TEAM_CHAT : AttachmentScope.ACTIVITY;

    // Server-side Video Policy: Reject any video uploads to preserve Cloudinary credits
    if (fileType?.startsWith("video/") || Boolean(fileName?.match(/\.(mp4|mov|avi|mkv|webm|wmv|flv|m4v|3gp)$/i))) {
      return NextResponse.json(
        { error: "ไม่อนุญาตให้อัปโหลดไฟล์วิดีโอ กรุณาอัปโหลดเข้า Google Drive หรือ YouTube แล้วนำลิงก์มาแนบแทนครับ" },
        { status: 400 }
      );
    }

    const { actor } = await requireOpportunityAccess(opportunityId, { capability: 'deal:interact' });
    await requireAnyMenuPermission(actor.id, actor.role, [
      scope === AttachmentScope.TEAM_CHAT ? 'pipeline.teamChat' : 'pipeline.activity',
    ]);

    // Use auto to let Cloudinary determine the best resource type (treats PDF as image)
    const resourceType = "auto";
    
    // Generate a unique identifier to prevent overwriting
    const uniqueSuffix = Date.now().toString(36) + Math.random().toString(36).substring(2, 5);
    const safeFileName = fileName.replace(/\.[^/.]+$/, ""); // strip extension
    const publicId = `${safeFileName}_${uniqueSuffix}`;

    // Upload to Cloudinary
    const uploadResponse = await cloudinary.uploader.upload(fileBase64, {
      folder: `weglobal/opportunities/${opportunityId}`,
      resource_type: resourceType,
      public_id: publicId,
    });

    // Save to Database
    const attachment = await prisma.attachment.create({
      data: {
        fileName,
        fileType,
        size,
        cloudinaryUrl: uploadResponse.secure_url,
        cloudinaryPublicId: uploadResponse.public_id,
        scope,
        opportunityId,
        uploaderId: actor.id,
      }
    });

    return NextResponse.json({ 
      success: true, 
      attachment
    });

  } catch (error: unknown) {
    console.error("Cloudinary upload error:", error);
    const message = error instanceof Error ? error.message : "Upload failed";
    const status = message === "Unauthorized" ? 401 : message === "Forbidden" ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
