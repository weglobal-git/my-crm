"use client";

import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import useSWR, { useSWRConfig } from "swr";
import { useDropzone } from "react-dropzone";
import imageCompression from "browser-image-compression";
import type { Session } from "next-auth";
import {
  MessagesSquare,
  Send,
  Loader2,
  X,
  Paperclip,
  Download,
  MoreHorizontal,
  Reply,
  Pencil,
  Trash2,
  Check,
  ThumbsUp,
} from "lucide-react";
import type { OpportunityWithRelations } from "@/components/pipeline/KanbanCard";
import {
  getDealTeamChatMessages,
  addDealTeamChatMessage,
  editDealTeamChatMessage,
  deleteDealTeamChatMessage,
  toggleDealTeamChatLike,
  markDealTeamChatMentionsRead,
  type DealTeamChatLikeDTO,
  type DealTeamChatMessageDTO,
  type DealTeamChatUserDTO,
} from "@/lib/actions/team-chat";
import { parseLogContent, teamChatKey } from "@/lib/pipeline-activity-cache";
import { useDealDraft } from "@/lib/deal-draft-store";
import { isSameBangkokCalendarDay } from "@/lib/business-days";
import { ChatAttachmentButton } from "./ChatAttachmentButton";
import { ImageGrid } from "./ActivityCommentItem";
import { renderCommentText } from "@/components/ui/HighlightText";
import {
  parseMentionSegments,
  splitMessageAttachments,
  stripMentionMarkupForPreview,
} from "@/lib/team-chat-mentions";
import {
  TeamChatMentionInput,
  type TeamChatMentionInputHandle,
} from "./TeamChatMentionInput";
import {
  DepartmentGlyph,
  resolveProgressDeptKind,
} from "@/components/pipeline/ProgressDepartmentIcon";

export interface DealTeamChatTabProps {
  deal: OpportunityWithRelations;
  session: Session | null;
  searchQuery?: string;
  onOpenPreview?: (url: string, index?: number, allUrls?: string[]) => void;
  toast: (options: {
    title: string;
    description: string;
    type: "success" | "error" | "warning" | "info";
  }) => void;
}

export function applyTeamChatEvent<
  T extends {
    data: DealTeamChatMessageDTO[];
    nextCursor?: string;
    roomMembers?: DealTeamChatUserDTO[];
  }
>(
  current: T | undefined,
  event: {
    action?: string;
    message?: DealTeamChatMessageDTO;
    messageId?: string;
    clientMessageId?: string;
    likes?: DealTeamChatLikeDTO[];
  }
): T | undefined {
  if (!current) return current;
  const msg = event.message;

  if (event.action === "TEAM_CHAT_ADDED" && msg) {
    const incomingClientId = event.clientMessageId || msg.clientMessageId;
    if (current.data.some((m) => m.id === msg.id)) return current;
    const withoutOptimistic = incomingClientId
      ? current.data.filter((m) => m.clientMessageId !== incomingClientId)
      : current.data;
    return {
      ...current,
      data: [msg, ...withoutOptimistic],
    };
  }

  if (event.action === "TEAM_CHAT_UPDATED" && msg) {
    return {
      ...current,
      data: current.data.map((m) => (m.id === msg.id ? msg : m)),
    };
  }

  if (
    event.action === "TEAM_CHAT_LIKED" &&
    event.messageId &&
    Array.isArray(event.likes)
  ) {
    return {
      ...current,
      data: current.data.map((m) =>
        m.id === event.messageId ? { ...m, likes: event.likes! } : m
      ),
    };
  }

  if (event.action === "TEAM_CHAT_DELETED" && event.messageId) {
    return {
      ...current,
      data: current.data.filter(
        (m) => m.id !== event.messageId && m.parentId !== event.messageId
      ),
    };
  }

  return current;
}

function formatLineTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

function getBangkokDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

function formatLineDateDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  if (isSameBangkokCalendarDay(d, now)) return "วันนี้";
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (isSameBangkokCalendarDay(d, yesterday)) return "เมื่อวาน";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

function getReplySnippet(content: string): string {
  const clean = stripMentionMarkupForPreview(content)
    .replace(/\[ATTACHMENT:[^\]]+\]/g, "[ไฟล์แนบ]")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "[ไฟล์แนบ]";
  return clean.length > 72 ? `${clean.slice(0, 72)}…` : clean;
}

export function DealTeamChatTab({
  deal,
  session,
  searchQuery = "",
  onOpenPreview,
  toast,
}: DealTeamChatTabProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const swrKey = teamChatKey(deal.id, "teamChat", true);

  const {
    data: chatData,
    mutate: mutateChat,
    isLoading,
  } = useSWR(swrKey, ([, id]) => getDealTeamChatMessages(id, 60), {
    revalidateOnFocus: false,
    dedupingInterval: 5000,
  });

  // In-memory draft preservation across tab unmounting
  const { draft, updateDraft, syncDraftSilent, clearCurrentDraft } =
    useDealDraft(deal.id, "teamChat");

  const [newMessage, setNewMessage] = useState(draft.text || "");
  const [pendingAttachments, setPendingAttachments] = useState<File[]>(
    draft.pendingAttachments || []
  );
  const [attachmentPreviewUrls, setAttachmentPreviewUrls] = useState<
    (string | null)[]
  >([]);
  const [isSending, setIsSending] = useState(false);

  // LINE-style quoted reply target (sent through the main bottom composer)
  const [replyingTo, setReplyingTo] = useState<DealTeamChatMessageDTO | null>(
    null
  );
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [editingAttachmentSuffix, setEditingAttachmentSuffix] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const inputRef = useRef<TeamChatMentionInputHandle>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);
  const isSendingRef = useRef(false);
  const prevNewestIdRef = useRef<string | null>(null);
  const lastMarkedMentionMsgIdRef = useRef<string | null>(null);

  const currentUserId = session?.user?.id;
  const sessionUser = session?.user as
    | {
        id?: string;
        name?: string | null;
        image?: string | null;
        role?: string;
        departmentIds?: string[];
        departments?: string[];
      }
    | undefined;
  const currentUserDeptIds = useMemo(
    () => new Set(sessionUser?.departmentIds || []),
    [sessionUser?.departmentIds]
  );

  const roomMembers: DealTeamChatUserDTO[] = useMemo(() => {
    if (chatData?.roomMembers && chatData.roomMembers.length > 0) {
      return chatData.roomMembers;
    }
    const map = new Map<string, DealTeamChatUserDTO>();
    if (deal.owner) {
      map.set(deal.owner.id, {
        id: deal.owner.id,
        name: deal.owner.name ?? null,
        image: deal.owner.image ?? null,
        role: "GENERAL",
        departments: deal.owner.departments || [],
      });
    }
    for (const tm of deal.teamMembers || []) {
      if (!map.has(tm.id)) {
        map.set(tm.id, {
          id: tm.id,
          name: tm.name ?? null,
          image: tm.image ?? null,
          role: "GENERAL",
          departments: [],
        });
      }
    }
    return Array.from(map.values());
  }, [chatData?.roomMembers, deal.owner, deal.teamMembers]);

  // Mark unread @mentions as read on initial room open, and again only if a newly arriving message mentions me
  const clearUnreadMentionBadge = useCallback(() => {
    void globalMutate(
      (key) => Array.isArray(key) && key[0] === "team-chat-unread-mentions",
      (prev: Record<string, number> | undefined) => {
        if (!prev || !prev[deal.id]) return prev;
        const next = { ...prev };
        delete next[deal.id];
        return next;
      },
      { revalidate: false }
    );
  }, [deal.id, globalMutate]);

  useEffect(() => {
    if (!deal.id || !currentUserId) return;
    lastMarkedMentionMsgIdRef.current = null;
    void markDealTeamChatMentionsRead(deal.id)
      .then(clearUnreadMentionBadge)
      .catch(() => {});
  }, [deal.id, currentUserId, clearUnreadMentionBadge]);

  const newestRawMsg = chatData?.data?.[0];
  useEffect(() => {
    if (!deal.id || !currentUserId || !newestRawMsg) return;
    if (newestRawMsg.id.startsWith("temp-tc-")) return;
    if (lastMarkedMentionMsgIdRef.current === newestRawMsg.id) return;
    if (newestRawMsg.mentionedUserIds?.includes(currentUserId)) {
      lastMarkedMentionMsgIdRef.current = newestRawMsg.id;
      void markDealTeamChatMentionsRead(deal.id)
        .then(clearUnreadMentionBadge)
        .catch(() => {});
    }
  }, [deal.id, currentUserId, newestRawMsg, clearUnreadMentionBadge]);

  useEffect(() => {
    queueMicrotask(() => {
      setDockEl(document.getElementById("deal-panel-teamchat-dock"));
    });
  }, []);

  useEffect(() => {
    const closeMenu = () => setOpenMenuId(null);
    if (openMenuId) {
      window.addEventListener("click", closeMenu);
      return () => window.removeEventListener("click", closeMenu);
    }
  }, [openMenuId]);

  useEffect(() => {
    if (pendingAttachments.length === 0) {
      setAttachmentPreviewUrls([]);
      return;
    }
    const urls = pendingAttachments.map((file) =>
      file.type.startsWith("image/") &&
      typeof URL !== "undefined" &&
      URL.createObjectURL
        ? URL.createObjectURL(file)
        : null
    );
    setAttachmentPreviewUrls(urls);
    return () => {
      urls.forEach((url) => {
        if (url && typeof URL !== "undefined" && URL.revokeObjectURL) {
          URL.revokeObjectURL(url);
        }
      });
    };
  }, [pendingAttachments]);

  const isAdmin = sessionUser?.role === "ADMIN";

  // Chronological oldest -> newest (LINE style: newest message sits at bottom!)
  const chronologicalMessages = useMemo(() => {
    const raw = chatData?.data || [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? raw.filter(
          (msg) =>
            stripMentionMarkupForPreview(msg.content)
              .toLowerCase()
              .includes(q) ||
            (msg.user.name || "").toLowerCase().includes(q) ||
            (msg.replyTo &&
              stripMentionMarkupForPreview(msg.replyTo.content)
                .toLowerCase()
                .includes(q))
        )
      : raw;
    return [...filtered].reverse();
  }, [chatData?.data, searchQuery]);

  // Auto-scroll to bottom on initial load & when a new message arrives at the bottom
  const newestMessageId =
    chronologicalMessages.length > 0
      ? chronologicalMessages[chronologicalMessages.length - 1].id
      : null;

  useEffect(() => {
    if (!newestMessageId) return;
    if (prevNewestIdRef.current !== newestMessageId) {
      const isInitial = prevNewestIdRef.current === null;
      prevNewestIdRef.current = newestMessageId;
      feedEndRef.current?.scrollIntoView({
        behavior: isInitial ? "auto" : "smooth",
      });
    }
  }, [newestMessageId]);

  const jumpToMessage = (targetId: string) => {
    const el = document.getElementById(`tc-msg-${targetId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMsgId(targetId);
    setTimeout(() => {
      setHighlightedMsgId((prev) => (prev === targetId ? null : prev));
    }, 1500);
  };

  const handleLoadOlder = async () => {
    if (!chatData?.nextCursor || isLoadingOlder) return;
    setIsLoadingOlder(true);
    try {
      const older = await getDealTeamChatMessages(
        deal.id,
        40,
        chatData.nextCursor
      );
      void mutateChat(
        (prev) => {
          if (!prev) return older;
          const seen = new Set(prev.data.map((m) => m.id));
          const uniqueOlder = older.data.filter((m) => !seen.has(m.id));
          return {
            ...prev,
            data: [...prev.data, ...uniqueOlder],
            nextCursor: older.nextCursor,
          };
        },
        { revalidate: false }
      );
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      const valid = acceptedFiles.filter((file) => {
        const isVideo =
          file.type.startsWith("video/") ||
          Boolean(
            file.name.match(/\.(mp4|mov|avi|mkv|webm|wmv|flv|m4v|3gp)$/i)
          );
        if (isVideo) {
          toast({
            title: "ไม่รองรับไฟล์วิดีโอ",
            description: `"${file.name}" เป็นไฟล์วิดีโอ กรุณาอัปโหลดขึ้น Google Drive แล้วส่งลิงก์แทน`,
            type: "warning",
          });
          return false;
        }
        if (file.size > 4.5 * 1024 * 1024 && !file.type.startsWith("image/")) {
          toast({
            title: "ไฟล์ใหญ่เกินกำหนด",
            description: `"${file.name}" มีขนาดเกิน 4.5MB`,
            type: "warning",
          });
          return false;
        }
        return true;
      });
      if (valid.length === 0) return;
      setPendingAttachments((prev) => {
        const next = [...prev, ...valid];
        updateDraft({ pendingAttachments: next });
        return next;
      });
      setTimeout(() => inputRef.current?.focus(), 50);
    },
    [toast, updateDraft]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    noClick: true,
    noKeyboard: true,
  });

  const handleSendMessage = async () => {
    if (isSendingRef.current) return;
    const text = newMessage.trim();
    const files = [...pendingAttachments];
    if (!text && files.length === 0) return;

    isSendingRef.current = true;
    setIsSending(true);

    const replyTarget = replyingTo;
    const tempId = `temp-tc-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    const clientMessageId = tempId;
    const optimisticBlobUrls: string[] = [];
    const optimisticAttachmentBlocks = files
      .map((f) => {
        const isImg = f.type.startsWith("image/");
        const previewUrl =
          isImg && typeof URL !== "undefined" && URL.createObjectURL
            ? URL.createObjectURL(f)
            : "";
        if (previewUrl) optimisticBlobUrls.push(previewUrl);
        return previewUrl
          ? `\n[ATTACHMENT:${previewUrl}|${f.name}|${f.type}]`
          : "";
      })
      .join("");

    const sessionDepts = Array.isArray(sessionUser?.departments)
      ? sessionUser.departments.map((name, idx) => ({
          id: sessionUser.departmentIds?.[idx] || `local-${idx}`,
          name,
        }))
      : [];

    const optimisticMsg: DealTeamChatMessageDTO = {
      id: tempId,
      clientMessageId,
      content: (text + optimisticAttachmentBlocks).trim() || "Attachment",
      opportunityId: deal.id,
      userId: currentUserId || "",
      parentId: replyTarget?.id ?? null,
      isEdited: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      user: {
        id: currentUserId || "",
        name: sessionUser?.name || "You",
        image: sessionUser?.image || null,
        role: String(sessionUser?.role || "GENERAL"),
        departments: sessionDepts,
      },
      replyTo: replyTarget
        ? {
            id: replyTarget.id,
            content: replyTarget.content,
            userId: replyTarget.userId,
            userName: replyTarget.user.name,
          }
        : null,
      likes: [],
      replies: [],
    };

    // Optimistic insert
    setNewMessage("");
    setPendingAttachments([]);
    setReplyingTo(null);
    clearCurrentDraft();
    inputRef.current?.clear();

    void mutateChat(
      (prev) => ({
        data: [optimisticMsg, ...(prev?.data || [])],
        nextCursor: prev?.nextCursor,
        roomMembers: prev?.roomMembers || roomMembers,
      }),
      { revalidate: false }
    );

    try {
      let attachmentText = "";
      if (files.length > 0) {
        const uploadedBlocks = await Promise.all(
          files.map(async (file) => {
            const isImage = file.type.startsWith("image/");
            const isCompressible =
              file.type === "image/png" ||
              file.type === "image/jpeg" ||
              file.type === "image/jpg" ||
              file.type === "image/webp";

            let fileToUpload: File | Blob = file;
            let uploadFileName = file.name;
            let uploadFileType = file.type;

            if (isCompressible) {
              try {
                fileToUpload = await imageCompression(file, {
                  maxSizeMB: 0.35,
                  maxWidthOrHeight: 1600,
                  fileType: "image/webp",
                  initialQuality: 0.82,
                  useWebWorker: true,
                });
                uploadFileName =
                  file.name.replace(/\.(png|jpe?g|webp)$/i, "") + ".webp";
                uploadFileType = fileToUpload.type || "image/webp";
              } catch {
                fileToUpload = file;
              }
            }

            const fileBase64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.readAsDataURL(fileToUpload);
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = (err) => reject(err);
            });

            const res = await fetch("/api/upload/opportunity", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                opportunityId: deal.id,
                fileBase64,
                fileName: uploadFileName,
                fileType: uploadFileType,
                size: fileToUpload.size,
                isRaw: !isImage,
                scope: "TEAM_CHAT",
              }),
            });

            const uploadData = await res.json();
            if (uploadData.success && uploadData.attachment?.cloudinaryUrl) {
              return `\n[ATTACHMENT:${uploadData.attachment.cloudinaryUrl}|${uploadFileName}|${uploadFileType}]`;
            }
            return "";
          })
        );
        attachmentText = uploadedBlocks.join("");
      }

      const finalContent = (text + attachmentText).trim();
      if (!finalContent) {
        throw new Error("Attachment upload failed");
      }

      const persisted = await addDealTeamChatMessage(
        deal.id,
        finalContent,
        replyTarget?.id,
        clientMessageId
      );

      void mutateChat(
        (prev) => {
          if (!prev) return { data: [persisted], roomMembers };
          const withoutDup = prev.data.filter(
            (m) =>
              m.id !== persisted.id &&
              m.id !== tempId &&
              m.clientMessageId !== clientMessageId
          );
          return {
            ...prev,
            data: [persisted, ...withoutDup],
          };
        },
        { revalidate: false }
      );

      if (files.length > 0 || finalContent.includes("http")) {
        void globalMutate(["opportunity-shared-media", deal.id]);
      }
    } catch (err) {
      setNewMessage(text);
      inputRef.current?.setFromCanonicalText(text);
      setPendingAttachments(files);
      setReplyingTo(replyTarget);
      updateDraft({ text, pendingAttachments: files });
      void mutateChat(
        (prev) =>
          prev
            ? { ...prev, data: prev.data.filter((m) => m.id !== tempId) }
            : prev,
        { revalidate: false }
      );
      toast({
        title: "ส่งข้อความไม่สำเร็จ",
        description: err instanceof Error ? err.message : "กรุณาลองใหม่อีกครั้ง",
        type: "error",
      });
    } finally {
      optimisticBlobUrls.forEach((url) => {
        if (typeof URL !== "undefined" && URL.revokeObjectURL) {
          URL.revokeObjectURL(url);
        }
      });
      setIsSending(false);
      isSendingRef.current = false;
    }
  };

  const handleToggleLike = async (msg: DealTeamChatMessageDTO) => {
    if (!currentUserId || msg.id.startsWith("temp-tc-")) return;
    const prevLikes = msg.likes || [];
    const alreadyLiked = prevLikes.some((l) => l.userId === currentUserId);
    const optimisticLikes: DealTeamChatLikeDTO[] = alreadyLiked
      ? prevLikes.filter((l) => l.userId !== currentUserId)
      : [
          ...prevLikes,
          { userId: currentUserId, userName: sessionUser?.name || "You" },
        ];

    void mutateChat(
      (prev) =>
        applyTeamChatEvent(prev, {
          action: "TEAM_CHAT_LIKED",
          messageId: msg.id,
          likes: optimisticLikes,
        }),
      { revalidate: false }
    );

    try {
      const res = await toggleDealTeamChatLike(msg.id);
      void mutateChat(
        (prev) =>
          applyTeamChatEvent(prev, {
            action: "TEAM_CHAT_LIKED",
            messageId: msg.id,
            likes: res.likes,
          }),
        { revalidate: false }
      );
    } catch {
      // Rollback on failure
      void mutateChat(
        (prev) =>
          applyTeamChatEvent(prev, {
            action: "TEAM_CHAT_LIKED",
            messageId: msg.id,
            likes: prevLikes,
          }),
        { revalidate: false }
      );
    }
  };

  const handleSaveEdit = async (messageId: string) => {
    const trimmed = editingText.trim();
    const combinedContent = `${trimmed}${editingAttachmentSuffix}`.trim();
    if (!combinedContent || isSavingEdit) return;

    setIsSavingEdit(true);
    try {
      const updated = await editDealTeamChatMessage(messageId, combinedContent);
      void mutateChat(
        (prev) =>
          applyTeamChatEvent(prev, {
            action: "TEAM_CHAT_UPDATED",
            message: updated,
          }),
        { revalidate: false }
      );
      setEditingId(null);
      setEditingText("");
      setEditingAttachmentSuffix("");
    } catch (err) {
      toast({
        title: "แก้ไขข้อความไม่สำเร็จ",
        description: err instanceof Error ? err.message : "กรุณาลองใหม่อีกครั้ง",
        type: "error",
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDelete = async (messageId: string) => {
    const previous = chatData;
    void mutateChat(
      (prev) =>
        applyTeamChatEvent(prev, { action: "TEAM_CHAT_DELETED", messageId }),
      { revalidate: false }
    );
    try {
      await deleteDealTeamChatMessage(messageId);
    } catch (err) {
      if (previous) void mutateChat(previous, { revalidate: false });
      toast({
        title: "ลบข้อความไม่สำเร็จ",
        description: err instanceof Error ? err.message : "กรุณาลองใหม่อีกครั้ง",
        type: "error",
      });
    }
  };

  const renderMessageContentWithMentions = (
    cleanText: string,
    isMe: boolean
  ) => {
    const segments = parseMentionSegments(cleanText);
    return segments.map((seg, idx) => {
      if (seg.type === "dept_mention") {
        const isMyDept = currentUserDeptIds.has(seg.departmentId);
        const deptKind = resolveProgressDeptKind({ departmentName: seg.name });
        return (
          <span
            key={`dm-${idx}-${seg.departmentId}`}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md text-xs font-semibold align-baseline border ${
              isMe
                ? "bg-black/15 text-[#1C1C1D] border-black/20"
                : isMyDept
                ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                : "bg-white/15 text-white border-white/30"
            }`}
          >
            <DepartmentGlyph kind={deptKind} className="w-3 h-3 shrink-0" />
            <span>@{seg.name}</span>
          </span>
        );
      }
      if (seg.type === "mention") {
        const isMentioningMe = Boolean(
          currentUserId && seg.userId === currentUserId
        );
        return (
          <span
            key={`m-${idx}-${seg.userId}`}
            className={`inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md text-xs font-semibold align-baseline border ${
              isMe
                ? "bg-black/15 text-[#1C1C1D] border-black/20"
                : isMentioningMe
                ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                : "bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/40"
            }`}
          >
            @{seg.name}
          </span>
        );
      }
      if (isMe) {
        return (
          <React.Fragment key={`t-${idx}`}>
            {renderCommentText(
              seg.value,
              searchQuery,
              "text-[#1C1C1D] underline decoration-black/60 hover:decoration-black font-semibold break-all cursor-pointer",
              "bg-[#1C1C1D] text-[#C7F33C] font-bold px-1 rounded-sm",
              "font-bold text-[#1C1C1D] bg-black/15 px-1.5 py-0.5 rounded-md text-xs mx-0.5 inline-block"
            )}
          </React.Fragment>
        );
      }
      return (
        <React.Fragment key={`t-${idx}`}>
          {renderCommentText(seg.value, searchQuery)}
        </React.Fragment>
      );
    });
  };

  const hasSubmitContent =
    newMessage.trim().length > 0 || pendingAttachments.length > 0;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Scrollable LINE-Style Feed */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-2 custom-scrollbar">
        {/* Load Earlier Messages Button at Top */}
        {chatData?.nextCursor && !searchQuery.trim() && (
          <div className="pb-2 flex justify-center">
            <button
              type="button"
              disabled={isLoadingOlder}
              onClick={() => void handleLoadOlder()}
              className="px-3.5 py-1 rounded-full border border-[#4E4F50] text-[11px] font-medium text-slate-300 hover:border-white hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {isLoadingOlder && <Loader2 className="w-3 h-3 animate-spin" />}
              โหลดข้อความก่อนหน้า
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
            <span>กำลังโหลด Team Chat...</span>
          </div>
        ) : chronologicalMessages.length === 0 ? (
          <div className="py-14 text-center px-4">
            <MessagesSquare className="w-8 h-8 text-slate-600 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-300">
              {searchQuery.trim()
                ? "ไม่พบข้อความที่ค้นหา"
                : "ยังไม่มีข้อความใน Team Chat"}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              พิมพ์ @ เพื่อแท็กแผนก (เช่น @Factory, @Warehouse) หรือสมาชิกในห้อง
            </p>
          </div>
        ) : (
          <div className="space-y-1.5 pb-1">
            {chronologicalMessages.map((msg, idx) => {
              const prevMsg = idx > 0 ? chronologicalMessages[idx - 1] : null;
              const isMe = Boolean(currentUserId && msg.userId === currentUserId);
              const dayKey = getBangkokDayKey(msg.createdAt);
              const prevDayKey = prevMsg
                ? getBangkokDayKey(prevMsg.createdAt)
                : null;
              const showDateDivider = dayKey !== prevDayKey;

              // Group consecutive bubbles from the same sender within 3 minutes (LINE style)
              const sameSenderAsPrev =
                !showDateDivider &&
                Boolean(prevMsg && prevMsg.userId === msg.userId) &&
                Math.abs(
                  new Date(msg.createdAt).getTime() -
                    new Date(prevMsg!.createdAt).getTime()
                ) <
                  3 * 60 * 1000;

              const parsed = parseLogContent(msg.content);
              const canModify = Boolean(
                (isAdmin || isMe) && !msg.id.startsWith("temp-tc-")
              );
              const isEditing = editingId === msg.id;
              const likes = msg.likes || [];
              const likedByMe = Boolean(
                currentUserId && likes.some((l) => l.userId === currentUserId)
              );
              const likerNames = likes
                .map((l) => l.userName || "Member")
                .join(", ");
              const isHighlighted = highlightedMsgId === msg.id;

              const primaryDept = msg.user.departments?.[0]?.name || null;
              const primaryDeptKind = primaryDept
                ? resolveProgressDeptKind({ departmentName: primaryDept })
                : null;

              return (
                <React.Fragment key={msg.id}>
                  {/* Centered LINE Date Pill */}
                  {showDateDivider && (
                    <div className="py-2.5 flex justify-center">
                      <span className="px-3 py-0.5 rounded-full bg-[#3A3B3C] text-[11px] font-medium text-slate-300">
                        {formatLineDateDivider(msg.createdAt)}
                      </span>
                    </div>
                  )}

                  {/* Message Row */}
                  <div
                    id={`tc-msg-${msg.id}`}
                    className={`group flex items-end gap-2 transition-colors rounded-xl px-1 py-0.5 ${
                      isMe ? "justify-end" : "justify-start"
                    } ${!sameSenderAsPrev && idx > 0 && !showDateDivider ? "mt-2.5" : ""} ${
                      isHighlighted ? "bg-[#C7F33C]/10" : ""
                    }`}
                  >
                    {/* LEFT SIDE AVATAR (Other Team Members) */}
                    {!isMe && (
                      <div className="w-8 shrink-0 self-start mt-0.5">
                        {!sameSenderAsPrev && (
                          <div className="w-8 h-8 rounded-full bg-[#3A3B3C] border border-[#4E4F50] overflow-hidden flex items-center justify-center text-xs font-bold text-slate-200">
                            {msg.user.image ? (
                              <img
                                src={msg.user.image}
                                alt={msg.user.name || "User"}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              (msg.user.name?.charAt(0) || "?").toUpperCase()
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* MY MESSAGE LEFT-SIDE METADATA & ACTIONS (LINE style: time & buttons left of green bubble) */}
                    {isMe && !isEditing && (
                      <div className="flex flex-col items-end gap-1 shrink-0 pb-0.5 select-none">
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => void handleToggleLike(msg)}
                            className={`p-1 rounded-full transition-colors cursor-pointer ${
                              likedByMe
                                ? "text-[#C7F33C] bg-[#3A3B3C]"
                                : "text-slate-400 hover:text-white hover:bg-[#3A3B3C]"
                            }`}
                            title={likedByMe ? "เลิกถูกใจ" : "ถูกใจ"}
                          >
                            <ThumbsUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingTo(msg);
                              setTimeout(() => inputRef.current?.focus(), 30);
                            }}
                            className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                            title="ตอบกลับ"
                          >
                            <Reply className="w-3 h-3" />
                          </button>
                          {canModify && (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuId((prev) =>
                                    prev === msg.id ? null : msg.id
                                  );
                                }}
                                className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                                title="เพิ่มเติม"
                              >
                                <MoreHorizontal className="w-3 h-3" />
                              </button>
                              {openMenuId === msg.id && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="absolute right-0 bottom-full mb-1 w-28 rounded-xl bg-[#252728] border border-[#4E4F50] py-1 z-30"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const split = splitMessageAttachments(
                                        msg.content
                                      );
                                      setEditingId(msg.id);
                                      setEditingText(split.textBody);
                                      setEditingAttachmentSuffix(
                                        split.attachmentSuffix
                                      );
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-[#3A3B3C] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" /> แก้ไข
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      void handleDelete(msg.id);
                                    }}
                                    className="w-full px-3 py-1.5 text-left text-xs text-red-400 hover:bg-[#3A3B3C] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" /> ลบ
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums leading-none text-right">
                          {msg.isEdited && (
                            <span className="text-slate-500 mr-1">แก้ไข</span>
                          )}
                          {formatLineTime(msg.createdAt)}
                        </div>
                      </div>
                    )}

                    {/* BUBBLE COLUMN (Width capped at max-w-[78%] for crisp LINE readability) */}
                    <div
                      className={`flex flex-col max-w-[78%] min-w-0 ${
                        isMe ? "items-end" : "items-start"
                      }`}
                    >
                      {/* Sender Name + Compact Dept Icon (Only on first bubble of others' group) */}
                      {!isMe && !sameSenderAsPrev && (
                        <div className="flex items-center gap-1.5 mb-1 pl-1">
                          <span className="text-[11px] font-semibold text-slate-200 truncate">
                            {msg.user.name || "Team Member"}
                          </span>
                          {primaryDept && primaryDeptKind && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                              <DepartmentGlyph
                                kind={primaryDeptKind}
                                className="w-2.5 h-2.5"
                              />
                              <span>{primaryDept}</span>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Chat Bubble */}
                      {isEditing ? (
                        <div className="w-full min-w-[220px] rounded-2xl border border-[#4E4F50] bg-[#3A3B3C] p-2.5 space-y-2">
                          <textarea
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            rows={2}
                            className="w-full bg-[#252728] border border-[#4E4F50] rounded-xl px-2.5 py-1.5 text-sm text-white focus:outline-none focus:border-[#C7F33C]"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setEditingText("");
                                setEditingAttachmentSuffix("");
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs text-slate-300 hover:bg-[#4E4F50] cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                            <button
                              type="button"
                              disabled={
                                isSavingEdit ||
                                (!editingText.trim() && !editingAttachmentSuffix)
                              }
                              onClick={() => void handleSaveEdit(msg.id)}
                              className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-[#C7F33C] text-black hover:bg-[#b8e234] disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {isSavingEdit ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Check className="w-3 h-3" />
                              )}
                              บันทึก
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`px-3.5 py-2 text-[13.5px] leading-relaxed break-words ${
                            isMe
                              ? "rounded-2xl rounded-tr-sm bg-[#C7F33C] text-[#1C1C1D]"
                              : "rounded-2xl rounded-tl-sm bg-[#3A3B3C] text-slate-100"
                          }`}
                        >
                          {/* Quoted Reply Card inside Bubble */}
                          {msg.replyTo && (
                            <button
                              type="button"
                              onClick={() => jumpToMessage(msg.replyTo!.id)}
                              className={`w-full text-left rounded-lg px-2 py-1 mb-1.5 border-l-2 transition-colors cursor-pointer ${
                                isMe
                                  ? "bg-black/10 hover:bg-black/15 border-black/45 text-[#1C1C1D]"
                                  : "bg-[#252728]/80 hover:bg-[#252728] border-[#C7F33C] text-slate-200"
                              }`}
                            >
                              <div className="text-[10px] font-semibold opacity-80 truncate">
                                {msg.replyTo.userName || "Team Member"}
                              </div>
                              <div className="text-[11px] opacity-75 truncate">
                                {getReplySnippet(msg.replyTo.content)}
                              </div>
                            </button>
                          )}

                          {parsed.cleanText && (
                            <div className="whitespace-pre-wrap break-words">
                              {renderMessageContentWithMentions(
                                parsed.cleanText,
                                isMe
                              )}
                            </div>
                          )}

                          <ImageGrid
                            images={parsed.images}
                            onImageClick={onOpenPreview}
                          />

                          {parsed.otherFiles.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {parsed.otherFiles.map((file, fIdx) => (
                                <a
                                  key={`${file.url}-${fIdx}`}
                                  href={file.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-colors ${
                                    isMe
                                      ? "bg-black/10 border-black/20 text-[#1C1C1D] hover:bg-black/15"
                                      : "bg-[#252728] border-[#4E4F50] text-slate-200 hover:border-[#C7F33C]"
                                  }`}
                                >
                                  <Paperclip className="w-3 h-3 shrink-0" />
                                  <span className="max-w-[150px] truncate">
                                    {file.filename}
                                  </span>
                                  <Download className="w-3 h-3 shrink-0" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Like Reaction Pill beneath Bubble */}
                      {likes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleToggleLike(msg)}
                          title={likerNames}
                          className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                            likedByMe
                              ? "bg-[#C7F33C]/15 border-[#C7F33C]/60 text-[#C7F33C]"
                              : "bg-[#3A3B3C] border-[#4E4F50] text-slate-300 hover:border-slate-300"
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" />
                          <span className="tabular-nums">{likes.length}</span>
                        </button>
                      )}
                    </div>

                    {/* OTHER MEMBER RIGHT-SIDE METADATA & ACTIONS (LINE style: time & buttons right of gray bubble) */}
                    {!isMe && !isEditing && (
                      <div className="flex flex-col items-start gap-1 shrink-0 pb-0.5 select-none">
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => void handleToggleLike(msg)}
                            className={`p-1 rounded-full transition-colors cursor-pointer ${
                              likedByMe
                                ? "text-[#C7F33C] bg-[#3A3B3C]"
                                : "text-slate-400 hover:text-white hover:bg-[#3A3B3C]"
                            }`}
                            title={likedByMe ? "เลิกถูกใจ" : "ถูกใจ"}
                          >
                            <ThumbsUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingTo(msg);
                              setTimeout(() => inputRef.current?.focus(), 30);
                            }}
                            className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                            title="ตอบกลับ"
                          >
                            <Reply className="w-3 h-3" />
                          </button>
                          {canModify && (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuId((prev) =>
                                    prev === msg.id ? null : msg.id
                                  );
                                }}
                                className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                                title="เพิ่มเติม"
                              >
                                <MoreHorizontal className="w-3 h-3" />
                              </button>
                              {openMenuId === msg.id && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="absolute left-0 bottom-full mb-1 w-28 rounded-xl bg-[#252728] border border-[#4E4F50] py-1 z-30"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const split = splitMessageAttachments(
                                        msg.content
                                      );
                                      setEditingId(msg.id);
                                      setEditingText(split.textBody);
                                      setEditingAttachmentSuffix(
                                        split.attachmentSuffix
                                      );
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-[#3A3B3C] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" /> แก้ไข
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      void handleDelete(msg.id);
                                    }}
                                    className="w-full px-3 py-1.5 text-left text-xs text-red-400 hover:bg-[#3A3B3C] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" /> ลบ
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums leading-none">
                          {formatLineTime(msg.createdAt)}
                          {msg.isEdited && (
                            <span className="text-slate-500 ml-1">แก้ไข</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}
            <div ref={feedEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Composer Bar (Portaled to #deal-panel-teamchat-dock) */}
      {(() => {
        const composer = (
          <div className="p-2.5 border-t border-[#1C1C1D] bg-[#252728] space-y-2">
            {/* LINE-Style Quoted Reply Preview Bar */}
            {replyingTo && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#3A3B3C] border-l-2 border-[#C7F33C]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C]">
                    <Reply className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      ตอบกลับ {replyingTo.user.name || "Team Member"}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">
                    {getReplySnippet(replyingTo.content)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-[#4E4F50] shrink-0 cursor-pointer"
                  title="ยกเลิกการตอบกลับ"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Pending File Attachments Preview */}
            {pendingAttachments.length > 0 && (
              <div className="px-1 flex flex-wrap gap-2 items-center">
                {pendingAttachments.map((file, idx) => {
                  const isImg = file.type.startsWith("image/");
                  const previewUrl = attachmentPreviewUrls[idx] ?? null;
                  return (
                    <div
                      key={`${file.name}-${idx}`}
                      className="relative group rounded-lg overflow-hidden border border-[#4E4F50] bg-[#3A3B3C] flex items-center justify-center"
                    >
                      {isImg && previewUrl ? (
                        <img
                          src={previewUrl}
                          alt={file.name}
                          className="h-10 w-10 object-cover"
                        />
                      ) : (
                        <div className="h-10 px-2 flex items-center gap-1 text-xs text-slate-300 max-w-[120px]">
                          <Paperclip className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{file.name}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPendingAttachments((prev) => {
                            const next = prev.filter((_, i) => i !== idx);
                            updateDraft({ pendingAttachments: next });
                            return next;
                          });
                        }}
                        className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full p-0.5 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Main Composer Input */}
            <div
              {...getRootProps()}
              className={`flex items-end gap-1.5 bg-[#3A3B3C] px-2.5 py-1.5 border rounded-xl transition-colors ${
                isDragActive
                  ? "border-[#C7F33C] bg-[#4E4F50]"
                  : "border-[#4E4F50]"
              }`}
            >
              <input {...getInputProps()} />
              <div className="flex items-center shrink-0 h-7 self-end">
                <ChatAttachmentButton
                  onFileSelect={(files) => {
                    setPendingAttachments((prev) => {
                      const next = [...prev, ...files];
                      updateDraft({ pendingAttachments: next });
                      return next;
                    });
                  }}
                />
              </div>
              <TeamChatMentionInput
                ref={inputRef}
                initialCanonicalValue={newMessage}
                roomMembers={roomMembers}
                currentUserId={currentUserId}
                placeholder={
                  isDragActive
                    ? "วางไฟล์ที่นี่..."
                    : replyingTo
                    ? `ตอบกลับ ${replyingTo.user.name || ""}...`
                    : "พิมพ์ข้อความ... พิมพ์ @ แท็กแผนกหรือคน"
                }
                onChangeCanonical={(canonical) => {
                  setNewMessage(canonical);
                  syncDraftSilent({ text: canonical });
                }}
                onSubmit={() => void handleSendMessage()}
                onPasteImages={(pastedImages) => {
                  setPendingAttachments((prev) => {
                    const next = [...prev, ...pastedImages];
                    updateDraft({ pendingAttachments: next });
                    return next;
                  });
                }}
              />
              {isSending ? (
                <div className="w-7 h-7 flex items-center justify-center shrink-0 self-end">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
                </div>
              ) : hasSubmitContent ? (
                <button
                  type="button"
                  onClick={() => void handleSendMessage()}
                  className="w-7 h-7 flex items-center justify-center shrink-0 rounded-full bg-[#C7F33C] text-black hover:bg-[#b8e234] transition-colors cursor-pointer self-end"
                  title="ส่ง (Enter)"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>
          </div>
        );
        return dockEl ? createPortal(composer, dockEl) : composer;
      })()}
    </div>
  );
}
