import { redirect } from "next/navigation";
import { PipelineView } from "@/components/pipeline/PipelineView";
import type { OpportunityWithRelations } from "@/components/pipeline/KanbanCard";
import { requirePipelineActor } from '@/lib/pipeline-security';
import { getPipelineOpportunitiesListForActor } from '@/lib/pipeline-opportunities';
import { getPipelineStageTitleContext, getCachedPipelineStages } from '@/lib/pipeline-stage-titles';
import { getStoredPinnedDealIdsServer } from "@/lib/user-pinned-deals";
import { getStoredPipelineCardDensityServer } from "@/lib/pipeline-card-density-server";
import { getCompanyHolidaysAction, getUserLeavesAction } from "@/lib/actions/holiday";
import { hasAnyMenuPermission } from "@/lib/access/menu-guard";

export const dynamic = 'force-dynamic';

export default async function PipelinePage({
  searchParams,
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const resolvedSearchParams = await searchParams;
  const tab = resolvedSearchParams?.tab === 'completed' ? 'completed' : 'workspace';
  const search = typeof resolvedSearchParams?.search === 'string' ? resolvedSearchParams.search : '';
  const actor = await requirePipelineActor().catch(error => {
    if (error instanceof Error && ['Unauthorized', 'Forbidden'].includes(error.message)) {
      redirect('/');
    }
    throw error;
  });

  const isOperationsOnly =
    actor.role !== 'ADMIN' &&
    !(await hasAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']));

  // Fetch the first board snapshot + cached holidays/leaves on the server in parallel
  // so KanbanBoard / OperationsBoard renders accurate state at 0ms without extra mount queries.
  const [stages, opportunitiesResult, stageTitleContext, userPinnedSet, initialCardDensity, initialHolidays, initialLeaves] = await Promise.all([
    isOperationsOnly ? Promise.resolve([]) : getCachedPipelineStages(),
    getPipelineOpportunitiesListForActor(actor, tab, search || undefined, undefined, { operationsOnly: isOperationsOnly }),
    isOperationsOnly
      ? Promise.resolve({ departments: [], titlesByDepartment: {}, canEdit: false })
      : getPipelineStageTitleContext(actor),
    isOperationsOnly ? Promise.resolve(new Set<string>()) : getStoredPinnedDealIdsServer(actor.id),
    isOperationsOnly ? Promise.resolve('compact' as const) : getStoredPipelineCardDensityServer(actor.id),
    getCompanyHolidaysAction(),
    isOperationsOnly ? Promise.resolve([]) : getUserLeavesAction(),
  ]);
  const rawOpportunities = opportunitiesResult.data as OpportunityWithRelations[];
  const initialOpportunities = isOperationsOnly
    ? rawOpportunities
    : rawOpportunities.map((opp) => ({
        ...opp,
        isPinned: userPinnedSet.has(opp.id),
      }));

  return (
    <PipelineView 
      userId={actor.id}
      role={actor.role}
      isOperationsOnly={isOperationsOnly}
      stages={stages}
      initialOpportunities={initialOpportunities}
      initialPinnedDealIds={Array.from(userPinnedSet)}
      initialCardDensity={initialCardDensity}
      initialHolidays={initialHolidays}
      initialLeaves={initialLeaves}
      stageTitleDepartments={stageTitleContext.departments}
      initialStageTitlesByDepartment={stageTitleContext.titlesByDepartment}
      canEditStageTitles={stageTitleContext.canEdit}
      initialTab={tab}
    />
  );
}

