"use server";

import { after } from "next/server";
import prisma from "@/lib/prisma";
import { notifyPrivatePipelineUpdate, requireOpportunityAccess, requirePipelineActor } from "@/lib/pipeline-security";
import { hasAnyMenuPermission, requireAnyMenuPermission } from "@/lib/access/menu-guard";

function runBackgroundJob(task: () => Promise<unknown>) {
  try {
    after(async () => {
      try {
        await task();
      } catch (err) {
        console.error("[NotesBackgroundJob] Error:", err);
      }
    });
  } catch {
    void task().catch((err) => {
      console.error("[NotesBackgroundJob] Fallback error:", err);
    });
  }
}

export async function getNotes(opportunityId: string) {
  try {
    const { actor } = await requireOpportunityAccess(opportunityId, { capability: 'deal:view' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.notes']);
    const notes = await prisma.note.findMany({
      where: { opportunityId },
      include: {
        author: {
          select: { name: true, image: true, email: true },
        },
      },
      orderBy: [
        { isPinned: "desc" },
        { createdAt: "desc" },
      ],
    });

    return notes;
  } catch (error) {
    console.error("Failed to fetch notes:", error);
    throw new Error("Failed to fetch notes");
  }
}

export async function createNote(opportunityId: string, content: string, color?: string) {
  try {
    const { actor } = await requireOpportunityAccess(opportunityId, { capability: 'deal:interact' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.notes']);

    const note = await prisma.note.create({
      data: {
        content,
        color,
        opportunityId,
        authorId: actor.id,
      },
      include: {
        author: {
          select: { name: true, image: true, email: true },
        },
      },
    });

    // Creating a To-Do counts as real human handling — clear unread AI red border if active
    const aiCleared = await prisma.opportunity
      .updateMany({
        where: { id: opportunityId, hasPendingAiPlan: true },
        data: { hasPendingAiPlan: false },
      })
      .then((r) => r.count > 0)
      .catch(() => false);

    runBackgroundJob(async () => {
      await notifyPrivatePipelineUpdate(opportunityId, {
        action: 'NOTE_ADDED',
        dealId: opportunityId,
        note,
      });
      if (aiCleared) {
        await notifyPrivatePipelineUpdate(opportunityId, {
          action: 'AI_ACTION_PLAN_UPDATED',
          dealId: opportunityId,
          hasPendingAiPlan: false,
          actorId: actor.id,
        }).catch(() => {});
      }
    });

    return note;
  } catch (error) {
    console.error("Failed to create note:", error);
    throw new Error("Failed to create note");
  }
}

export async function deleteNote(noteId: string) {
  try {
    const note = await prisma.note.findUnique({
      where: { id: noteId },
      select: { id: true, opportunityId: true, authorId: true },
    });
    if (!note) throw new Error("Note not found");
    const { actor } = await requireOpportunityAccess(note.opportunityId, { capability: 'deal:interact' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.notes']);

    if (note.authorId !== actor.id && actor.role !== "ADMIN") {
      throw new Error("Unauthorized to delete this note");
    }

    await prisma.note.delete({ where: { id: noteId } });
    runBackgroundJob(() =>
      notifyPrivatePipelineUpdate(note.opportunityId, { action: 'NOTE_DELETED', dealId: note.opportunityId, noteId })
    );
    
    return true;
  } catch (error) {
    console.error("Failed to delete note:", error);
    throw new Error("Failed to delete note");
  }
}

export async function togglePinNote(noteId: string, isPinned: boolean) {
  try {
    const existingNote = await prisma.note.findUnique({
      where: { id: noteId },
      select: { id: true, opportunityId: true },
    });
    if (!existingNote) throw new Error("Note not found");
    const { actor } = await requireOpportunityAccess(existingNote.opportunityId, { capability: 'deal:interact' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.notes']);

    const note = await prisma.note.update({
      where: { id: noteId },
      data: { isPinned },
      include: { author: { select: { name: true, image: true, email: true } } },
    });
    
    runBackgroundJob(() =>
      notifyPrivatePipelineUpdate(existingNote.opportunityId, { action: 'NOTE_UPDATED', dealId: existingNote.opportunityId, noteId, note })
    );
    
    return note;
  } catch (error) {
    console.error("Failed to pin note:", error);
    throw new Error("Failed to pin note");
  }
}

export async function toggleCompleteNote(noteId: string, isCompleted: boolean) {
  try {
    const existingNote = await prisma.note.findUnique({
      where: { id: noteId },
      select: { id: true, opportunityId: true },
    });
    if (!existingNote) throw new Error("Note not found");
    const { actor } = await requireOpportunityAccess(existingNote.opportunityId, { capability: 'deal:interact' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.notes']);

    const note = await prisma.note.update({
      where: { id: noteId },
      data: { isCompleted },
      include: { author: { select: { name: true, image: true, email: true } } },
    });

    runBackgroundJob(() =>
      notifyPrivatePipelineUpdate(existingNote.opportunityId, { action: 'NOTE_UPDATED', dealId: existingNote.opportunityId, noteId, note })
    );

    return note;
  } catch (error) {
    console.error("Failed to toggle complete note:", error);
    throw new Error("Failed to update note completion status");
  }
}

export async function togglePriorityNote(noteId: string, isPinned: boolean) {
  return togglePinNote(noteId, isPinned);
}

export interface DealTodoItem {
  id: string;
  content: string;
  isPinned: boolean;
  isCompleted?: boolean;
}

export async function getPendingTodosMap(
  dealIds: string[]
): Promise<Record<string, DealTodoItem[]>> {
  if (!dealIds || dealIds.length === 0) return {};

  try {
    const actor = await requirePipelineActor();
    const canViewNotes = await hasAnyMenuPermission(actor.id, actor.role, ['pipeline.notes']);
    if (!canViewNotes) return {};

    const notes = await prisma.note.findMany({
      where: {
        opportunityId: { in: dealIds },
        isCompleted: false,
      },
      select: {
        id: true,
        content: true,
        isPinned: true,
        opportunityId: true,
      },
      orderBy: [
        { isPinned: "desc" },
        { createdAt: "desc" },
      ],
    });

    const map: Record<string, DealTodoItem[]> = {};
    for (const note of notes) {
      if (!map[note.opportunityId]) {
        map[note.opportunityId] = [];
      }
      map[note.opportunityId].push({
        id: note.id,
        content: note.content,
        isPinned: note.isPinned,
        isCompleted: false,
      });
    }

    return map;
  } catch (error) {
    console.error("Failed to fetch pending todos map:", error);
    return {};
  }
}
