"use client";

import React, { useEffect, useState } from "react";
import { Reply, ThumbsDown, ThumbsUp } from "lucide-react";
import { getCsrfHeaders } from "@/lib/csrf-client";

type ReactionType = "like" | "dislike";

interface CommentDto {
  id: string;
  movieId: string;
  parentId: string | null;
  author: string;
  avatar: string;
  text: string;
  likes: number;
  dislikes: number;
  isLiked: boolean;
  isDisliked: boolean;
  replyCount: number;
  isDeleted: boolean;
  createdAt: string;
  createdAtRelative: string;
  isOwnComment: boolean;
}

interface CommentsApiResponse {
  comments?: CommentDto[];
  comment?: CommentDto;
  message?: string;
}

interface MovieCommentsProps {
  // Keep movieId for existing movie-detail callers.
  movieId?: number;
  contentId?: string | number;
  mediaType?: "movie" | "tv";
  title?: string;
}

async function readApiResponse(
  response: Response,
  fallbackMessage: string
): Promise<CommentsApiResponse> {
  const payload = (await response.json().catch(() => null)) as CommentsApiResponse | null;

  if (!response.ok) {
    throw new Error(payload?.message || fallbackMessage);
  }

  return payload || {};
}

function getErrorMessage(error: unknown, fallbackMessage: string): string {
  return error instanceof Error && error.message ? error.message : fallbackMessage;
}

function getCommentTime(comment: CommentDto): string {
  return comment.createdAtRelative || new Date(comment.createdAt).toLocaleDateString();
}

function toggleReaction(comment: CommentDto, type: ReactionType): CommentDto {
  if (type === "like") {
    if (comment.isLiked) {
      return { ...comment, isLiked: false, likes: Math.max(0, comment.likes - 1) };
    }

    return {
      ...comment,
      isLiked: true,
      isDisliked: false,
      likes: comment.likes + 1,
      dislikes: comment.isDisliked ? Math.max(0, comment.dislikes - 1) : comment.dislikes,
    };
  }

  if (comment.isDisliked) {
    return { ...comment, isDisliked: false, dislikes: Math.max(0, comment.dislikes - 1) };
  }

  return {
    ...comment,
    isLiked: false,
    isDisliked: true,
    likes: comment.isLiked ? Math.max(0, comment.likes - 1) : comment.likes,
    dislikes: comment.dislikes + 1,
  };
}

const MovieComments: React.FC<MovieCommentsProps> = ({
  movieId,
  contentId,
  mediaType = "movie",
  title = "Comments",
}) => {
  const resolvedContentId = contentId ?? movieId;
  // The comments API accepts contentId only. Namespace TV identifiers so a
  // movie and series with the same TMDB numeric ID cannot share a thread.
  const apiContentId =
    resolvedContentId === undefined
      ? ""
      : mediaType === "tv"
        ? "tv:" + String(resolvedContentId)
        : String(resolvedContentId);

  const [comments, setComments] = useState<CommentDto[]>([]);
  const [repliesByParent, setRepliesByParent] = useState<Record<string, CommentDto[]>>({});
  const [loadedReplyIds, setLoadedReplyIds] = useState<string[]>([]);
  const [expandedCommentIds, setExpandedCommentIds] = useState<string[]>([]);
  const [loadingReplyIds, setLoadingReplyIds] = useState<string[]>([]);
  const [pendingReactionIds, setPendingReactionIds] = useState<string[]>([]);
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [newComment, setNewComment] = useState("");
  const [sort, setSort] = useState<"newest" | "top" | "oldest">("newest");
  const [isLoading, setIsLoading] = useState(true);
  const [isPosting, setIsPosting] = useState(false);
  const [postingReplyTo, setPostingReplyTo] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let isCurrentRequest = true;

    const fetchComments = async () => {
      setIsLoading(true);
      setErrorMessage(null);
      setRepliesByParent({});
      setLoadedReplyIds([]);
      setExpandedCommentIds([]);

      if (!apiContentId) {
        setComments([]);
        setErrorMessage("Comments are unavailable for this item.");
        setIsLoading(false);
        return;
      }

      try {
        const params = new URLSearchParams({
          contentId: apiContentId,
          sort,
        });
        const response = await fetch("/api/comments?" + params.toString());
        const payload = await readApiResponse(response, "Failed to load comments.");

        if (isCurrentRequest) {
          setComments(Array.isArray(payload.comments) ? payload.comments : []);
        }
      } catch (error) {
        if (isCurrentRequest) {
          setComments([]);
          setErrorMessage(getErrorMessage(error, "Failed to load comments."));
        }
      } finally {
        if (isCurrentRequest) {
          setIsLoading(false);
        }
      }
    };

    void fetchComments();

    return () => {
      isCurrentRequest = false;
    };
  }, [apiContentId, sort]);

  const updateComment = (commentId: string, updatedComment: CommentDto) => {
    setComments((current) =>
      current.map((comment) => (comment.id === commentId ? updatedComment : comment))
    );

    setRepliesByParent((current) => {
      let didUpdate = false;
      const next: Record<string, CommentDto[]> = {};

      Object.entries(current).forEach(([parentId, replies]) => {
        next[parentId] = replies.map((reply) => {
          if (reply.id === commentId) {
            didUpdate = true;
            return updatedComment;
          }
          return reply;
        });
      });

      return didUpdate ? next : current;
    });
  };

  const handlePostComment = async () => {
    const text = newComment.trim();
    if (!text || !apiContentId || isPosting) return;

    setIsPosting(true);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/comments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getCsrfHeaders(),
        },
        body: JSON.stringify({
          contentId: apiContentId,
          text,
        }),
      });
      const payload = await readApiResponse(response, "Failed to post comment.");
      const createdComment = payload.comment;

      if (!createdComment?.id) {
        throw new Error("The server returned an invalid comment response.");
      }

      setComments((current) =>
        sort === "oldest" ? [...current, createdComment] : [createdComment, ...current]
      );
      setNewComment("");
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Failed to post comment."));
    } finally {
      setIsPosting(false);
    }
  };

  const handleToggleReplies = async (parentId: string) => {
    const isExpanded = expandedCommentIds.includes(parentId);

    if (isExpanded) {
      setExpandedCommentIds((current) => current.filter((id) => id !== parentId));
      return;
    }

    setExpandedCommentIds((current) => [...current, parentId]);

    if (loadedReplyIds.includes(parentId) || loadingReplyIds.includes(parentId)) {
      return;
    }

    setLoadingReplyIds((current) => [...current, parentId]);
    setErrorMessage(null);

    try {
      const params = new URLSearchParams({
        contentId: apiContentId,
        parentId,
        sort: "newest",
      });
      const response = await fetch("/api/comments?" + params.toString());
      const payload = await readApiResponse(response, "Failed to load replies.");

      setRepliesByParent((current) => ({
        ...current,
        [parentId]: Array.isArray(payload.comments) ? payload.comments : [],
      }));
      setLoadedReplyIds((current) => [...current, parentId]);
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Failed to load replies."));
    } finally {
      setLoadingReplyIds((current) => current.filter((id) => id !== parentId));
    }
  };

  const handlePostReply = async (parentId: string) => {
    const text = (replyText[parentId] || "").trim();
    if (!text || !apiContentId || postingReplyTo) return;

    setPostingReplyTo(parentId);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/comments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getCsrfHeaders(),
        },
        body: JSON.stringify({
          contentId: apiContentId,
          text,
          parentId,
        }),
      });
      const payload = await readApiResponse(response, "Failed to post reply.");
      const createdReply = payload.comment;

      if (!createdReply?.id) {
        throw new Error("The server returned an invalid reply response.");
      }

      setRepliesByParent((current) => ({
        ...current,
        [parentId]: [...(current[parentId] || []), createdReply],
      }));
      setLoadedReplyIds((current) =>
        current.includes(parentId) ? current : [...current, parentId]
      );
      setComments((current) =>
        current.map((comment) =>
          comment.id === parentId
            ? { ...comment, replyCount: comment.replyCount + 1 }
            : comment
        )
      );
      setExpandedCommentIds((current) =>
        current.includes(parentId) ? current : [...current, parentId]
      );
      setReplyText((current) => ({ ...current, [parentId]: "" }));
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Failed to post reply."));
    } finally {
      setPostingReplyTo(null);
    }
  };

  const handleReaction = async (commentId: string, type: ReactionType) => {
    if (pendingReactionIds.includes(commentId)) return;

    const existingComment =
      comments.find((comment) => comment.id === commentId) ||
      Object.values(repliesByParent).flat().find((comment) => comment.id === commentId);

    if (!existingComment) return;

    const optimisticComment = toggleReaction(existingComment, type);
    updateComment(commentId, optimisticComment);
    setPendingReactionIds((current) => [...current, commentId]);
    setErrorMessage(null);

    try {
      const response = await fetch(
        "/api/comments/" + encodeURIComponent(commentId) + "/reaction",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getCsrfHeaders(),
          },
          body: JSON.stringify({ type }),
        }
      );

      await readApiResponse(response, "Failed to update reaction.");
    } catch (error) {
      updateComment(commentId, existingComment);
      setErrorMessage(getErrorMessage(error, "Failed to update reaction."));
    } finally {
      setPendingReactionIds((current) => current.filter((id) => id !== commentId));
    }
  };

  const placeholder =
    mediaType === "tv"
      ? "Share your thoughts about this series..."
      : "Share your thoughts about this movie...";

  return (
    <section className="space-y-5" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">{title}</h2>
          <p className="text-sm text-gray-400">
            {comments.length} {comments.length === 1 ? "discussion" : "discussions"}
          </p>
        </div>
        <select
          value={sort}
          onChange={(event) => setSort(event.target.value as "newest" | "top" | "oldest")}
          className="rounded-lg border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-red-500/50"
          aria-label="Sort comments"
        >
          <option value="newest">Newest first</option>
          <option value="top">Most liked</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>

      {errorMessage && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {errorMessage}
        </p>
      )}

      <div className="rounded-xl border border-white/10 bg-white/5 p-4">
        <textarea
          value={newComment}
          onChange={(event) => setNewComment(event.target.value)}
          placeholder={placeholder}
          className="w-full resize-none bg-transparent text-white placeholder-gray-500 focus:outline-none"
          rows={3}
          maxLength={1000}
        />
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={handlePostComment}
            disabled={!newComment.trim() || isPosting}
            className="rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
          >
            {isPosting ? "Posting..." : "Post comment"}
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4" aria-label="Loading comments">
          {[0, 1, 2].map((item) => (
            <div key={item} className="animate-pulse rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="mb-3 h-4 w-36 rounded bg-zinc-700" />
              <div className="h-12 rounded bg-zinc-800" />
            </div>
          ))}
        </div>
      ) : comments.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-400">
          No comments yet. Be the first to share your thoughts.
        </p>
      ) : (
        <div className="space-y-5">
          {comments.map((comment) => (
            <article key={comment.id} className="border-b border-white/10 pb-5 last:border-b-0">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-purple-700 text-sm font-bold text-white">
                  {comment.avatar || comment.author.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">{comment.author}</span>
                    <span className="text-xs text-gray-500">{getCommentTime(comment)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-300">
                    {comment.text}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => handleReaction(comment.id, "like")}
                      disabled={pendingReactionIds.includes(comment.id)}
                      aria-pressed={comment.isLiked}
                      className={"flex items-center gap-1.5 text-xs transition-colors disabled:opacity-50 " + (comment.isLiked ? "text-blue-400" : "text-gray-400 hover:text-white")}
                    >
                      <ThumbsUp className="h-4 w-4" />
                      <span>{comment.likes}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReaction(comment.id, "dislike")}
                      disabled={pendingReactionIds.includes(comment.id)}
                      aria-pressed={comment.isDisliked}
                      className={"flex items-center gap-1.5 text-xs transition-colors disabled:opacity-50 " + (comment.isDisliked ? "text-red-400" : "text-gray-400 hover:text-white")}
                    >
                      <ThumbsDown className="h-4 w-4" />
                      <span>{comment.dislikes}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleReplies(comment.id)}
                      aria-expanded={expandedCommentIds.includes(comment.id)}
                      className="flex items-center gap-1.5 text-xs text-gray-400 transition-colors hover:text-white"
                    >
                      <Reply className="h-4 w-4" />
                      {expandedCommentIds.includes(comment.id)
                        ? "Hide replies"
                        : comment.replyCount > 0
                          ? "View " + comment.replyCount + (comment.replyCount === 1 ? " reply" : " replies")
                          : "Reply"}
                    </button>
                  </div>

                  {expandedCommentIds.includes(comment.id) && (
                    <div className="mt-4 space-y-4 border-l-2 border-white/10 pl-4">
                      <div className="flex gap-2">
                        <input
                          value={replyText[comment.id] || ""}
                          onChange={(event) =>
                            setReplyText((current) => ({
                              ...current,
                              [comment.id]: event.target.value,
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey) {
                              event.preventDefault();
                              void handlePostReply(comment.id);
                            }
                          }}
                          placeholder="Write a reply..."
                          maxLength={1000}
                          className="min-w-0 flex-1 border-b border-white/20 bg-transparent py-2 text-sm text-white placeholder-gray-500 focus:border-red-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handlePostReply(comment.id)}
                          disabled={!(replyText[comment.id] || "").trim() || postingReplyTo === comment.id}
                          className="rounded-full bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-zinc-700"
                        >
                          {postingReplyTo === comment.id ? "Sending..." : "Reply"}
                        </button>
                      </div>

                      {loadingReplyIds.includes(comment.id) ? (
                        <p className="text-xs text-gray-500">Loading replies...</p>
                      ) : (repliesByParent[comment.id] || []).length === 0 ? (
                        <p className="text-xs text-gray-500">No replies yet.</p>
                      ) : (
                        <div className="space-y-3">
                          {(repliesByParent[comment.id] || []).map((reply) => (
                            <div key={reply.id} className="flex items-start gap-2">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-bold text-gray-300">
                                {reply.avatar || reply.author.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="mb-1 flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-semibold text-white">{reply.author}</span>
                                  <span className="text-[11px] text-gray-500">{getCommentTime(reply)}</span>
                                </div>
                                <p className="whitespace-pre-wrap break-words text-sm text-gray-400">
                                  {reply.text}
                                </p>
                                <div className="mt-2 flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => handleReaction(reply.id, "like")}
                                    disabled={pendingReactionIds.includes(reply.id)}
                                    aria-pressed={reply.isLiked}
                                    className={"flex items-center gap-1 text-[11px] transition-colors disabled:opacity-50 " + (reply.isLiked ? "text-blue-400" : "text-gray-500 hover:text-white")}
                                  >
                                    <ThumbsUp className="h-3.5 w-3.5" />
                                    <span>{reply.likes}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleReaction(reply.id, "dislike")}
                                    disabled={pendingReactionIds.includes(reply.id)}
                                    aria-pressed={reply.isDisliked}
                                    className={"flex items-center gap-1 text-[11px] transition-colors disabled:opacity-50 " + (reply.isDisliked ? "text-red-400" : "text-gray-500 hover:text-white")}
                                  >
                                    <ThumbsDown className="h-3.5 w-3.5" />
                                    <span>{reply.dislikes}</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};

export default MovieComments;
