import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { invalidateCrmExportMocTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { parseTradeOrbitCsvToMocRecords, syncMocExportStats } from "@/lib/plan/moc-client";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      mode?: "api" | "csv";
      year?: number;
      month?: number;
      hsCodes?: string[];
      csvText?: string;
    };

    if (body.mode === "csv" && typeof body.csvText === "string" && body.csvText.trim()) {
      const records = parseTradeOrbitCsvToMocRecords(body.csvText);
      const chunkSize = 40;
      for (let i = 0; i < records.length; i += chunkSize) {
        const chunk = records.slice(i, i + chunkSize);
        await prisma.$transaction(
          chunk.map((r) =>
            prisma.exportMocStat.upsert({
              where: {
                year_month_hsCode_countryCode: {
                  year: r.year,
                  month: r.month,
                  hsCode: r.hsCode,
                  countryCode: r.countryCode,
                },
              },
              create: r,
              update: {
                countryNameTh: r.countryNameTh,
                monthQty: r.monthQty,
                accQty: r.accQty,
                monthValueUsd: r.monthValueUsd,
                accValueUsd: r.accValueUsd,
                monthValueThb: r.monthValueThb,
                accValueThb: r.accValueThb,
                syncedAt: new Date(),
              },
            })
          )
        );
      }
      invalidateCrmExportMocTags();
      return NextResponse.json({ success: true, mode: "csv", rowsUpserted: records.length });
    }

    const result = await syncMocExportStats({
      year: body.year,
      month: body.month,
      hsCodes: body.hsCodes,
    });
    invalidateCrmExportMocTags();
    return NextResponse.json({ success: true, mode: "api", ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "MOC sync failed";
    const status = msg.includes("Forbidden") ? 403 : msg.includes("Unauthorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
