import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  GripVertical,
  Loader2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  createGeneratedPost,
  deleteGeneratedPost,
  deleteGeneratedVideo,
  updateGeneratedPost,
  updateGeneratedVideo,
} from '../lib/firestoreService';
import {
  mapAICalendarItemToPostInput,
  toIsoDate,
  type RawAICalendarItem,
} from '../lib/calendarUtils';
import {
  APPROVAL_STATUS_LABELS,
  PLATFORM_META,
  type AutomationSettings,
  type Business,
  type ClientBrandProfile,
  type GeneratedPost,
  type GeneratedVideo,
  type SocialPlatform,
} from '../types';

const ALL_PLATFORMS: SocialPlatform[] = ['instagram', 'facebook', 'linkedin', 'x', 'tiktok', 'youtube'];

const VIDEO_STATUS_LABELS: Record<GeneratedVideo['status'], string> = {
  queued: 'Queued',
  generating_script: 'Scripting',
  rendering: 'Rendering',
  draft: 'Draft',
  ready_for_review: 'Ready for Review',
  approved: 'Approved',
  scheduled: 'Scheduled',
  published: 'Published',
  failed: 'Failed',
};

interface ContentCalendarViewProps {
  business: Business;
  ownerId: string;
  canEdit: boolean;
  brandProfile: ClientBrandProfile | null;
  generatedPosts: GeneratedPost[];
  generatedVideos?: GeneratedVideo[];
  automationSettings: AutomationSettings;
  onPostsAdded: (posts: GeneratedPost[]) => void;
  onPostUpdated: (postId: string, patch: Partial<GeneratedPost>) => void;
  onPostDeleted: (postId: string) => void;
  onVideoUpdated?: (videoId: string, patch: Partial<GeneratedVideo>) => void;
  onVideoDeleted?: (videoId: string) => void;
  onOpenApprovals?: () => void;
}

type DragItem = { kind: 'post' | 'video'; id: string };
type SelectedCalendarItem =
  | { kind: 'post'; post: GeneratedPost }
  | { kind: 'video'; video: GeneratedVideo };

export function ContentCalendarView({
  business,
  ownerId,
  canEdit,
  brandProfile,
  generatedPosts,
  generatedVideos = [],
  automationSettings,
  onPostsAdded,
  onPostUpdated,
  onPostDeleted,
  onVideoUpdated,
  onVideoDeleted,
  onOpenApprovals,
}: ContentCalendarViewProps) {
  const today = new Date();
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [durationDays, setDurationDays] = useState<number>(15);
  const [customDays, setCustomDays] = useState<number>(10);
  const [selectedPlatforms, setSelectedPlatforms] = useState<SocialPlatform[]>([
    'instagram',
    'linkedin',
    'facebook',
  ]);
  const [objective, setObjective] = useState(
    business.marketingObjectives?.[0] || 'Increase engagement & brand awareness',
  );
  const [generating, setGenerating] = useState(false);
  const [draggingItem, setDraggingItem] = useState<DragItem | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<SelectedCalendarItem | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const monthCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ dateStr: string; dayNum: number; inMonth: boolean }> = [];

    for (let i = startWeekday - 1; i >= 0; i--) {
      const prev = new Date(viewYear, viewMonth, -i);
      cells.push({ dateStr: toIsoDate(prev), dayNum: prev.getDate(), inMonth: false });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const cur = new Date(viewYear, viewMonth, day);
      cells.push({ dateStr: toIsoDate(cur), dayNum: day, inMonth: true });
    }
    while (cells.length % 7 !== 0) {
      const next = new Date(viewYear, viewMonth + 1, cells.length - (startWeekday + daysInMonth) + 1);
      cells.push({ dateStr: toIsoDate(next), dayNum: next.getDate(), inMonth: false });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const itemsByDate = useMemo(() => {
    const map = new Map<string, SelectedCalendarItem[]>();
    for (const p of generatedPosts) {
      if (!p.scheduledDate) continue;
      const list = map.get(p.scheduledDate) || [];
      list.push({ kind: 'post', post: p });
      map.set(p.scheduledDate, list);
    }
    for (const v of generatedVideos) {
      if (!v.scheduledDate) continue;
      const list = map.get(v.scheduledDate) || [];
      list.push({ kind: 'video', video: v });
      map.set(v.scheduledDate, list);
    }
    return map;
  }, [generatedPosts, generatedVideos]);

  const unscheduledPosts = useMemo(
    () => generatedPosts.filter((p) => !p.scheduledDate),
    [generatedPosts],
  );

  const unscheduledVideos = useMemo(
    () => generatedVideos.filter((v) => !v.scheduledDate),
    [generatedVideos],
  );

  const togglePlatform = (p: SocialPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? (prev.length > 1 ? prev.filter((x) => x !== p) : prev) : [...prev, p],
    );
  };

  const handleGenerateCalendar = async () => {
    if (!canEdit) return;
    setGenerating(true);
    setError(null);
    setStatusMsg(null);
    const days = durationDays === 0 ? Math.min(60, Math.max(3, customDays)) : durationDays;
    const startDate = toIsoDate(new Date());
    try {
      const res = await authFetch('/api/ai/calendar-plan', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            description: business.description,
            productsAndServices: business.productsAndServices,
            targetAudience: business.targetAudience,
            brandTone: business.brandTone,
            primaryColor: business.primaryColor,
            secondaryColor: business.secondaryColor,
          },
          brandProfile,
          durationDays: days,
          startDate,
          platforms: selectedPlatforms,
          objective,
          language: automationSettings.defaultLanguage || 'English',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to generate content calendar.');

      const items: RawAICalendarItem[] = Array.isArray(json.items) ? json.items.slice(0, 24) : [];
      const createdList: GeneratedPost[] = [];

      for (let idx = 0; idx < items.length; idx++) {
        const mapped = mapAICalendarItemToPostInput({
          item: items[idx],
          index: idx,
          totalItems: items.length,
          startDate,
          durationDays: days,
          selectedPlatforms,
          objective,
          language: automationSettings.defaultLanguage || 'English',
          business,
          ownerId,
        });
        const created = await createGeneratedPost(business.id, mapped);
        createdList.push(created);
      }

      onPostsAdded(createdList);
      const uniqueDates = new Set(createdList.map((p) => p.scheduledDate).filter(Boolean)).size;
      setStatusMsg(
        `Generated ${createdList.length} scheduled posts distributed across ${uniqueDates} date(s) in your ${days}-day plan. Drag any card to reschedule.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI calendar.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDropOnDate = async (targetDate: string) => {
    setDragOverDate(null);
    if (!draggingItem || !canEdit) return;
    const dropped = draggingItem;
    setDraggingItem(null);
    try {
      if (dropped.kind === 'post') {
        await updateGeneratedPost(business.id, dropped.id, { scheduledDate: targetDate });
        onPostUpdated(dropped.id, { scheduledDate: targetDate });
        if (selectedItem?.kind === 'post' && selectedItem.post.id === dropped.id) {
          setSelectedItem({
            kind: 'post',
            post: { ...selectedItem.post, scheduledDate: targetDate },
          });
        }
        setStatusMsg(`Rescheduled post to ${targetDate}.`);
      } else {
        await updateGeneratedVideo(business.id, dropped.id, { scheduledDate: targetDate });
        onVideoUpdated?.(dropped.id, { scheduledDate: targetDate });
        if (selectedItem?.kind === 'video' && selectedItem.video.id === dropped.id) {
          setSelectedItem({
            kind: 'video',
            video: { ...selectedItem.video, scheduledDate: targetDate },
          });
        }
        setStatusMsg(`Rescheduled video to ${targetDate}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reschedule item.');
    }
  };

  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Intelligent Content Calendar
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Auto-plan 7, 15, or 30-day multi-platform calendars for {business.name}. Drag and drop
            any post or video onto another date cell to reschedule.
          </p>
        </div>
        {onOpenApprovals && (
          <button
            type="button"
            onClick={onOpenApprovals}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Review in Approval Center
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* AI Calendar Generator Strip */}
      {canEdit && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {[7, 15, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDurationDays(d)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                    durationDays === d
                      ? 'border-violet-600 bg-violet-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {d}-Day Plan
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDurationDays(0)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  durationDays === 0
                    ? 'border-violet-600 bg-violet-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                Custom
              </button>
              {durationDays === 0 && (
                <input
                  type="number"
                  min={3}
                  max={60}
                  value={customDays}
                  onChange={(e) => setCustomDays(Number(e.target.value) || 10)}
                  className="w-20 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              )}
            </div>

            <button
              type="button"
              onClick={handleGenerateCalendar}
              disabled={generating}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
            >
              {generating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {generating ? 'Building Schedule...' : 'Generate AI Calendar'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {ALL_PLATFORMS.map((p) => {
                const active = selectedPlatforms.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => togglePlatform(p)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border capitalize transition-colors ${
                      active
                        ? 'border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {PLATFORM_META[p].name}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="Calendar campaign objective..."
              className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      )}

      {/* Calendar Header & Month Grid */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-violet-600 dark:text-violet-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{monthLabel}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const d = new Date(viewYear, viewMonth - 1, 1);
                setViewYear(d.getFullYear());
                setViewMonth(d.getMonth());
              }}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setViewYear(today.getFullYear());
                setViewMonth(today.getMonth());
              }}
              className="px-3 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                const d = new Date(viewYear, viewMonth + 1, 1);
                setViewYear(d.getFullYear());
                setViewMonth(d.getMonth());
              }}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Day-of-Week Header */}
        <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
            <div key={day} className="px-3 py-2 text-center">
              {day}
            </div>
          ))}
        </div>

        {/* Interactive Drag-and-Drop Calendar Cells */}
        <div className="grid grid-cols-7 divide-x divide-y divide-slate-200 dark:divide-slate-800">
          {monthCells.map((cell) => {
            const items = itemsByDate.get(cell.dateStr) || [];
            const isToday = cell.dateStr === toIsoDate(today);
            const isOver = dragOverDate === cell.dateStr;
            return (
              <div
                key={cell.dateStr}
                onDragOver={(e) => {
                  if (!canEdit) return;
                  e.preventDefault();
                  setDragOverDate(cell.dateStr);
                }}
                onDragLeave={() => {
                  if (dragOverDate === cell.dateStr) setDragOverDate(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDropOnDate(cell.dateStr);
                }}
                className={`min-h-[116px] p-2 transition-colors ${
                  !cell.inMonth ? 'bg-slate-50/70 dark:bg-slate-950/60 opacity-60' : ''
                } ${isOver ? 'bg-violet-50 dark:bg-violet-950/40 ring-2 ring-inset ring-violet-500' : ''}`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span
                    className={`text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded ${
                      isToday
                        ? 'bg-violet-600 text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  {items.length > 0 && (
                    <span className="text-[10px] text-slate-400 tabular-nums">{items.length}</span>
                  )}
                </div>

                <div className="space-y-1.5">
                  {items.map((entry) => {
                    if (entry.kind === 'post') {
                      const post = entry.post;
                      return (
                        <div
                          key={`post-${post.id}`}
                          draggable={canEdit}
                          onDragStart={() => setDraggingItem({ kind: 'post', id: post.id })}
                          onDragEnd={() => {
                            setDraggingItem(null);
                            setDragOverDate(null);
                          }}
                          onClick={() => setSelectedItem({ kind: 'post', post })}
                          className="group p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-violet-400 cursor-pointer text-left shadow-xs"
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] font-semibold">
                            <span
                              className="truncate capitalize"
                              style={{ color: PLATFORM_META[post.platform]?.color || '#6D28D9' }}
                            >
                              {post.platform}
                            </span>
                            {canEdit && (
                              <GripVertical className="w-3 h-3 text-slate-400 shrink-0 opacity-60 group-hover:opacity-100" />
                            )}
                          </div>
                          <p className="text-[11px] font-medium text-slate-900 dark:text-slate-100 line-clamp-2 leading-tight mt-0.5">
                            {post.title}
                          </p>
                          <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1">
                            <span>{post.scheduledTime || '10:00'}</span>
                            <span className="truncate">{APPROVAL_STATUS_LABELS[post.status]}</span>
                          </div>
                        </div>
                      );
                    }

                    const video = entry.video;
                    return (
                      <div
                        key={`video-${video.id}`}
                        draggable={canEdit}
                        onDragStart={() => setDraggingItem({ kind: 'video', id: video.id })}
                        onDragEnd={() => {
                          setDraggingItem(null);
                          setDragOverDate(null);
                        }}
                        onClick={() => setSelectedItem({ kind: 'video', video })}
                        className="group p-1.5 rounded-md border border-violet-300/80 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 hover:border-violet-500 cursor-pointer text-left shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-1 text-[10px] font-semibold">
                          <span className="inline-flex items-center gap-1 truncate capitalize text-violet-700 dark:text-violet-300">
                            <Film className="w-2.5 h-2.5 shrink-0" />
                            {video.platform}
                          </span>
                          {canEdit && (
                            <GripVertical className="w-3 h-3 text-violet-400 shrink-0 opacity-60 group-hover:opacity-100" />
                          )}
                        </div>
                        <p className="text-[11px] font-medium text-slate-900 dark:text-slate-100 line-clamp-2 leading-tight mt-0.5">
                          {video.title}
                        </p>
                        <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                          <span>{video.scheduledTime || `${video.durationSeconds}s`}</span>
                          <span className="truncate">
                            {VIDEO_STATUS_LABELS[video.status] || video.status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unscheduled Drafts & Videos Tray (Drag onto Calendar!) */}
      {(unscheduledPosts.length > 0 || unscheduledVideos.length > 0) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-3">
            Unscheduled Content ({unscheduledPosts.length + unscheduledVideos.length}) — Drag onto
            any calendar date above
          </h3>
          <div className="flex flex-wrap gap-2.5">
            {unscheduledPosts.map((post) => (
              <div
                key={`unsched-post-${post.id}`}
                draggable={canEdit}
                onDragStart={() => setDraggingItem({ kind: 'post', id: post.id })}
                onClick={() => setSelectedItem({ kind: 'post', post })}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center gap-2 cursor-grab text-xs"
              >
                <GripVertical className="w-3.5 h-3.5 text-slate-400" />
                <span className="font-semibold text-slate-900 dark:text-white">{post.title}</span>
                <span className="text-[11px] text-slate-400 capitalize">({post.platform})</span>
              </div>
            ))}
            {unscheduledVideos.map((video) => (
              <div
                key={`unsched-video-${video.id}`}
                draggable={canEdit}
                onDragStart={() => setDraggingItem({ kind: 'video', id: video.id })}
                onClick={() => setSelectedItem({ kind: 'video', video })}
                className="px-3 py-2 rounded-lg border border-violet-300 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 flex items-center gap-2 cursor-grab text-xs"
              >
                <GripVertical className="w-3.5 h-3.5 text-violet-400" />
                <Film className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span className="font-semibold text-slate-900 dark:text-white">{video.title}</span>
                <span className="text-[11px] text-slate-500 capitalize">
                  ({video.platform} • {video.durationSeconds}s)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Selected Scheduled Item Inspector */}
      {selectedItem?.kind === 'post' && (
        <div className="bg-white dark:bg-slate-900 border border-violet-300 dark:border-violet-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-violet-600 dark:text-violet-400 uppercase">
                {PLATFORM_META[selectedItem.post.platform]?.name} •{' '}
                {APPROVAL_STATUS_LABELS[selectedItem.post.status]}
              </p>
              <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {selectedItem.post.title}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {canEdit && (
                <button
                  type="button"
                  onClick={async () => {
                    await deleteGeneratedPost(business.id, selectedItem.post.id);
                    onPostDeleted(selectedItem.post.id);
                    setSelectedItem(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg"
                  title="Remove from calendar"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
            {selectedItem.post.captions?.[selectedItem.post.activeCaptionVariant] ||
              selectedItem.post.captions?.primary ||
              selectedItem.post.hook}
          </p>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="date"
                  value={selectedItem.post.scheduledDate || ''}
                  onChange={async (e) => {
                    const val = e.target.value;
                    await updateGeneratedPost(business.id, selectedItem.post.id, {
                      scheduledDate: val,
                    });
                    onPostUpdated(selectedItem.post.id, { scheduledDate: val });
                    setSelectedItem({
                      kind: 'post',
                      post: { ...selectedItem.post, scheduledDate: val },
                    });
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="time"
                  value={selectedItem.post.scheduledTime || '10:00'}
                  onChange={async (e) => {
                    const val = e.target.value;
                    await updateGeneratedPost(business.id, selectedItem.post.id, {
                      scheduledTime: val,
                    });
                    onPostUpdated(selectedItem.post.id, { scheduledTime: val });
                    setSelectedItem({
                      kind: 'post',
                      post: { ...selectedItem.post, scheduledTime: val },
                    });
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {selectedItem?.kind === 'video' && (
        <div className="bg-white dark:bg-slate-900 border border-violet-300 dark:border-violet-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-violet-600 dark:text-violet-400 uppercase flex items-center gap-1.5">
                <Film className="w-3.5 h-3.5" />
                Video • {PLATFORM_META[selectedItem.video.platform]?.name} •{' '}
                {VIDEO_STATUS_LABELS[selectedItem.video.status] || selectedItem.video.status} •{' '}
                {selectedItem.video.durationSeconds}s ({selectedItem.video.aspectRatio})
              </p>
              <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {selectedItem.video.title}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {canEdit && onVideoDeleted && (
                <button
                  type="button"
                  onClick={async () => {
                    await deleteGeneratedVideo(business.id, selectedItem.video.id);
                    onVideoDeleted(selectedItem.video.id);
                    setSelectedItem(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg"
                  title="Delete video"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
            {selectedItem.video.captions?.primary || selectedItem.video.openingHook}
          </p>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="date"
                  value={selectedItem.video.scheduledDate || ''}
                  onChange={async (e) => {
                    const val = e.target.value;
                    await updateGeneratedVideo(business.id, selectedItem.video.id, {
                      scheduledDate: val,
                    });
                    onVideoUpdated?.(selectedItem.video.id, { scheduledDate: val });
                    setSelectedItem({
                      kind: 'video',
                      video: { ...selectedItem.video, scheduledDate: val },
                    });
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="time"
                  value={selectedItem.video.scheduledTime || '10:00'}
                  onChange={async (e) => {
                    const val = e.target.value;
                    await updateGeneratedVideo(business.id, selectedItem.video.id, {
                      scheduledTime: val,
                    });
                    onVideoUpdated?.(selectedItem.video.id, { scheduledTime: val });
                    setSelectedItem({
                      kind: 'video',
                      video: { ...selectedItem.video, scheduledTime: val },
                    });
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

