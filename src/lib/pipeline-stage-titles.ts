import 'server-only';

import { cache } from 'react';
import prisma from '@/lib/prisma';
import type { PipelineActor } from '@/lib/pipeline-security';
import type { PipelineStage } from '@prisma/client';
import {
  CRM_CACHE_TAGS,
  cachedQuery,
  invalidateCrmPipelineMetaTags,
} from '@/lib/cache/crm-cache';

export type PipelineDepartmentOption = {
  id: string;
  name: string;
  hasSalesAccess?: boolean;
};

export type PipelineStageTitlesByDepartment = Record<string, Record<string, string>>;

export type StageTitleContextResult = {
  departments: PipelineDepartmentOption[];
  titlesByDepartment: PipelineStageTitlesByDepartment;
  canEdit: boolean;
};

// Per-request React.cache + cross-instance Next.js Data Cache (1 hour, tag-invalidated)
const getCachedPipelineStagesRequestCached = cache(async (): Promise<PipelineStage[]> => {
  return cachedQuery(
    () => prisma.pipelineStage.findMany({ orderBy: { order: 'asc' } }),
    ['crm-pipeline-stages-v1'],
    { revalidate: 3600, tags: [CRM_CACHE_TAGS.pipelineStages] },
  );
});

export async function getCachedPipelineStages(): Promise<PipelineStage[]> {
  return getCachedPipelineStagesRequestCached();
}

export function clearCachedPipelineStages() {
  invalidateCrmPipelineMetaTags();
}

// Per-request React.cache + cross-instance Next.js Data Cache (5 minutes, tag-invalidated)
const getPipelineStageTitleContextRequestCached = cache(
  async (actorId: string, actorRole: PipelineActor['role']): Promise<StageTitleContextResult> => {
    return cachedQuery(
      async () => {
        const departments = await prisma.department.findMany({
          where: actorRole === 'ADMIN' ? undefined : { users: { some: { id: actorId } } },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        });

        const departmentIds = departments.map((department) => department.id);
        const [overrides, deptPerms] = await Promise.all([
          departmentIds.length === 0
            ? []
            : prisma.pipelineStageTitleOverride.findMany({
                where: { departmentId: { in: departmentIds } },
                select: { departmentId: true, pipelineStageId: true, title: true },
              }),
          departmentIds.length === 0
            ? []
            : prisma.departmentMenuPermission.findMany({
                where: {
                  departmentId: { in: departmentIds },
                  visible: true,
                  menuItem: { key: 'pipeline.information' },
                },
                select: { departmentId: true },
              }),
        ]);

        const salesDeptIds = new Set(deptPerms.map((dp) => dp.departmentId));
        const departmentsWithOptions: PipelineDepartmentOption[] = departments.map((dept) => ({
          id: dept.id,
          name: dept.name,
          hasSalesAccess: salesDeptIds.has(dept.id),
        }));

        const titlesByDepartment: PipelineStageTitlesByDepartment = {};
        for (const override of overrides) {
          (titlesByDepartment[override.departmentId] ??= {})[override.pipelineStageId] = override.title;
        }

        return {
          departments: departmentsWithOptions,
          titlesByDepartment,
          canEdit: actorRole === 'ADMIN' || actorRole === 'MANAGEMENT',
        } satisfies StageTitleContextResult;
      },
      ['crm-pipeline-stage-titles-v1', actorId, actorRole],
      {
        revalidate: 300,
        tags: [CRM_CACHE_TAGS.pipelineStageTitles, CRM_CACHE_TAGS.permissions],
      },
    );
  }
);

export async function getPipelineStageTitleContext(actor: PipelineActor): Promise<StageTitleContextResult> {
  return getPipelineStageTitleContextRequestCached(actor.id, actor.role);
}

export function clearPipelineStageTitleContextCache(_actorId?: string) {
  invalidateCrmPipelineMetaTags();
}

