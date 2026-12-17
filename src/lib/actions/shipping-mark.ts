"use server";

import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import {
  actionFail,
  actionOk,
  type ActionResult,
} from "@/lib/contact/action-result";

export interface CompanyShippingMarkDTO {
  id: string;
  companyId: string;
  mark: string;
  isDefault: boolean;
  usageCount: number;
  lastUsedAt: string;
  createdAt: string;
}

const MAX_SHIPPING_MARK_LENGTH = 240;

async function requireShippingMarkActor() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  await requireAnyMenuPermission(session.user.id, session.user.role, [
    "contact",
    "quotation",
    "product",
    "pipeline",
    "pipeline.information",
    "pipeline.quotation",
  ]);
  return session.user;
}

function mapShippingMark(row: {
  id: string;
  companyId: string;
  mark: string;
  isDefault: boolean;
  usageCount: number;
  lastUsedAt: Date;
  createdAt: Date;
}): CompanyShippingMarkDTO {
  return {
    id: row.id,
    companyId: row.companyId,
    mark: row.mark,
    isDefault: row.isDefault,
    usageCount: row.usageCount,
    lastUsedAt: row.lastUsedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getCompanyShippingMarks(
  companyId: string
): Promise<CompanyShippingMarkDTO[]> {
  await requireShippingMarkActor();
  if (!companyId?.trim()) return [];
  const rows = await prisma.companyShippingMark.findMany({
    where: { companyId },
    orderBy: [{ isDefault: "desc" }, { lastUsedAt: "desc" }, { createdAt: "desc" }],
  });
  return rows.map(mapShippingMark);
}

export async function saveCompanyShippingMarkSafe(
  companyId: string,
  rawMark: string,
  options?: { isDefault?: boolean }
): Promise<ActionResult<CompanyShippingMarkDTO>> {
  try {
    const actor = await requireShippingMarkActor();
    const mark = (rawMark || "").trim();
    if (!companyId?.trim()) {
      return actionFail("Account is required", "VALIDATION");
    }
    if (!mark) {
      return actionFail("Shipping mark cannot be empty", "VALIDATION");
    }
    if (mark.length > MAX_SHIPPING_MARK_LENGTH) {
      return actionFail(
        `Shipping mark must be ${MAX_SHIPPING_MARK_LENGTH} characters or less`,
        "VALIDATION"
      );
    }

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      return actionFail("Account not found", "NOT_FOUND");
    }

    const existing = await prisma.companyShippingMark.findFirst({
      where: {
        companyId,
        mark: { equals: mark, mode: "insensitive" },
      },
    });

    const now = new Date();
    const saved = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      if (options?.isDefault) {
        await tx.companyShippingMark.updateMany({
          where: { companyId },
          data: { isDefault: false },
        });
      }

      if (existing) {
        const updated = await tx.companyShippingMark.update({
          where: { id: existing.id },
          data: {
            mark,
            lastUsedAt: now,
            ...(options?.isDefault !== undefined
              ? { isDefault: options.isDefault }
              : {}),
          },
        });
        return updated;
      }

      const existingCount = await tx.companyShippingMark.count({
        where: { companyId },
      });
      const created = await tx.companyShippingMark.create({
        data: {
          companyId,
          mark,
          isDefault: options?.isDefault ?? existingCount === 0,
          usageCount: 1,
          lastUsedAt: now,
        },
      });
      await tx.companyLog.create({
        data: {
          companyId,
          userId: actor.id,
          action: "UPDATE",
          summary: `Added shipping mark "${mark}"`,
        },
      });
      return created;
    });

    return actionOk(mapShippingMark(saved));
  } catch (err) {
    console.error("[saveCompanyShippingMarkSafe] error:", err);
    return actionFail(
      err instanceof Error ? err.message : "Failed to save shipping mark"
    );
  }
}

export async function setDefaultCompanyShippingMarkSafe(
  companyId: string,
  shippingMarkId: string
): Promise<ActionResult<{ success: true }>> {
  try {
    const actor = await requireShippingMarkActor();
    const target = await prisma.companyShippingMark.findUnique({
      where: { id: shippingMarkId },
    });
    if (!target || target.companyId !== companyId) {
      return actionFail("Shipping mark not found", "NOT_FOUND");
    }

    await prisma.$transaction([
      prisma.companyShippingMark.updateMany({
        where: { companyId },
        data: { isDefault: false },
      }),
      prisma.companyShippingMark.update({
        where: { id: shippingMarkId },
        data: { isDefault: true },
      }),
      prisma.companyLog.create({
        data: {
          companyId,
          userId: actor.id,
          action: "UPDATE",
          summary: `Set default shipping mark "${target.mark}"`,
        },
      }),
    ]);

    return actionOk({ success: true });
  } catch (err) {
    console.error("[setDefaultCompanyShippingMarkSafe] error:", err);
    return actionFail(
      err instanceof Error ? err.message : "Failed to set default shipping mark"
    );
  }
}

export async function deleteCompanyShippingMarkSafe(
  shippingMarkId: string
): Promise<ActionResult<{ success: true }>> {
  try {
    const actor = await requireShippingMarkActor();
    const existing = await prisma.companyShippingMark.findUnique({
      where: { id: shippingMarkId },
    });
    if (!existing) {
      return actionFail("Shipping mark not found", "NOT_FOUND");
    }

    await prisma.$transaction([
      prisma.companyShippingMark.delete({
        where: { id: shippingMarkId },
      }),
      prisma.companyLog.create({
        data: {
          companyId: existing.companyId,
          userId: actor.id,
          action: "UPDATE",
          summary: `Removed shipping mark "${existing.mark}"`,
        },
      }),
    ]);

    return actionOk({ success: true });
  } catch (err) {
    console.error("[deleteCompanyShippingMarkSafe] error:", err);
    return actionFail(
      err instanceof Error ? err.message : "Failed to delete shipping mark"
    );
  }
}
